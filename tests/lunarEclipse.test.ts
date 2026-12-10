// 立っている惑星の影が空の天体に落ちる（月食、ADR 0038）
import { describe, expect, it } from 'vitest';
import { SHADOW_ENLARGEMENT, UMBRA_CENTER_LIGHT, planetShadowLight } from '../src/physics/eclipse';

// 月の距離（地球半径の 60.3 倍）、太陽の見かけの半径 0.267°
const R_MOON = 60.3;
const SUN = (0.267 * Math.PI) / 180;
const deg = (d: number) => (d * Math.PI) / 180;

describe('planetShadowLight（月食）', () => {
  it('影の外は全部の光', () => {
    expect(planetShadowLight(R_MOON, deg(5), SUN, true)).toEqual({ white: 1, red: 0 });
  });
  it('本影の中心は恒星が見えず、大気で屈折した赤い光だけ（満月の約 1×10⁻⁴）', () => {
    const l = planetShadowLight(R_MOON, 0, SUN, true);
    expect(l.white).toBe(0);
    expect(l.red).toBeCloseTo(UMBRA_CENTER_LIGHT, 8);
  });
  it('本影の半径は月の距離で約 0.70°（地球の見かけの半径 0.95° × 1.02 − 太陽 0.267°）、半影は約 1.24°', () => {
    const beta = Math.asin(1 / R_MOON) * SHADOW_ENLARGEMENT;
    expect(((beta - SUN) * 180) / Math.PI).toBeCloseTo(0.7, 1);
    expect(((beta + SUN) * 180) / Math.PI).toBeCloseTo(1.24, 1);
    expect(planetShadowLight(R_MOON, beta - SUN - 1e-4, SUN, true).white).toBe(0);
    expect(planetShadowLight(R_MOON, beta + SUN + 1e-4, SUN, true).white).toBe(1);
  });
  it('半影の中は外へ向かって単調に明るく、本影の縁の赤い光は中心より明るい', () => {
    const beta = Math.asin(1 / R_MOON) * SHADOW_ENLARGEMENT;
    let prev = -1;
    for (let s = beta - SUN; s <= beta + SUN; s += SUN / 10) {
      const w = planetShadowLight(R_MOON, s, SUN, true).white;
      expect(w).toBeGreaterThanOrEqual(prev);
      prev = w;
    }
    expect(planetShadowLight(R_MOON, beta - SUN - 1e-4, SUN, true).red).toBeGreaterThan(20 * UMBRA_CENTER_LIGHT);
  });
  it('大気のない惑星は屈折の光がなく、影も大きくしない', () => {
    const l = planetShadowLight(R_MOON, 0, SUN, false);
    expect(l).toEqual({ white: 0, red: 0 });
    const beta = Math.asin(1 / R_MOON);
    expect(planetShadowLight(R_MOON, beta + SUN + 1e-5, SUN, false).white).toBe(1);
  });
});

describe('プリセット total-lunar-eclipse', () => {
  it('始めは部分食、4,000 秒後は皆既（月の中心が本影の中で、恒星が見えない）', async () => {
    const { sandboxPresetScene } = await import('../src/experiments/sandbox/params');
    const { World } = await import('../src/world/world');
    const { T0_SECONDS } = await import('../src/world/units');
    const w = new World();
    w.load(sandboxPresetScene('total-lunar-eclipse'));
    const at = () => {
      const s = w.position(1), e = w.position(2), m = w.position(3);
      const R = w.body(2)!.derived.radius;
      const dm = [m[0] - e[0], m[1] - e[1], m[2] - e[2]];
      const r = Math.hypot(dm[0], dm[1], dm[2]);
      const toE = [-dm[0] / r, -dm[1] / r, -dm[2] / r];
      const ds = [s[0] - m[0], s[1] - m[1], s[2] - m[2]];
      const ls = Math.hypot(ds[0], ds[1], ds[2]);
      const sep = Math.acos((toE[0] * ds[0] + toE[1] * ds[1] + toE[2] * ds[2]) / ls);
      return planetShadowLight(r / R, sep, Math.asin(w.body(1)!.derived.radius / ls), true);
    };
    expect(at().white).toBe(0);
    w.advance(4000 / T0_SECONDS);
    const mid = at();
    expect(mid.white).toBe(0);
    // 影の軸から 1,500 km（本影の半径の約 1/3）なので中心より少し明るい
    expect(mid.red).toBeLessThan(5e-4);
  });
});
