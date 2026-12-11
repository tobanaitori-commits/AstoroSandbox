/**
 * 6D-5 の目標シーン comet-great-close（ADR 0044 §6）：最接近の距離・時刻、出来事が起きないこと、尾の見かけ（遠近法）。
 */
import { describe, expect, it } from 'vitest';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { cometBreakupDistance } from '../src/physics/cometBreakup';
import { GAUSS_K, ION_SCALE_KM, cometModel } from '../src/physics/cometTail';
import { tailView } from '../src/physics/tailPerspective';
import { AU, EARTH_MASS, KM, KM_PER_S_PER_UNIT, R_SUN_M, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

describe('comet-great-close（6D-5 の目標シーン）', () => {
  const doc = sandboxPresetScene('comet-great-close');
  const id = (name: string) => doc.bodies.find((b) => b.spec.name === name)!.spec.id;

  it('1.5 時間後に地球から 0.0151 au（レクセル彗星の距離）を通り、分裂も衝突もしない', () => {
    const w = new World();
    w.load(doc);
    const E = id('Earth');
    const Cm = id('Great Comet (fictional)');
    let best = { d: Infinity, t: 0 };
    const dt = 60 / T0_SECONDS;
    for (let k = 0; k < 6 * 60; k++) {
      w.advance(dt);
      const d = Math.hypot(...w.relative(Cm, E));
      if (d < best.d) best = { d, t: w.time };
    }
    expect(best.d / AU).toBeCloseTo(0.0151, 4);
    expect((best.t * T0_SECONDS) / 3600).toBeCloseTo(1.5, 1);
    expect(w.events).toHaveLength(0);
    // 地球のロッシュ限界（彗星の密度 500 kg/m³）は約 3.4 万 km：その 60 倍以上外
    expect(best.d / cometBreakupDistance(EARTH_MASS, 10 * KM, 30)).toBeGreaterThan(60);
  });

  it('最接近で、地表から見た尾は 40° 以上に伸び、先は反太陽点に近づく', () => {
    const w = new World();
    w.load(doc);
    w.advance((1.5 * 3600) / T0_SECONDS);
    const S = id('Sun');
    const E = id('Earth');
    const Cm = id('Great Comet (fictional)');
    const p = w.position(Cm);
    const s = w.position(S);
    const v = w.velocity(Cm);
    const sv = w.velocity(S);
    // 位置 R☉ → au、速度 R☉/t₀ → km/s → au/day
    const state = {
      position: [0, 1, 2].map((i) => (p[i] - s[i]) / AU) as [number, number, number],
      velocity: [0, 1, 2].map((i) => ((v[i] - sv[i]) * KM_PER_S_PER_UNIT * 86400) / (AU * (R_SUN_M / 1000))) as [number, number, number],
    };
    const m = cometModel({ H: 3, n: 4, dust: 0.6, rAu: Math.hypot(...state.position), state, mu: GAUSS_K * GAUSS_K, luminosity: 1, timeDays: 0 });
    const tv = tailView(w.position(E), p, m.ion.dir, (3 * ION_SCALE_KM) / (R_SUN_M / 1000), s);
    expect(tv.lengthDeg).toBeGreaterThan(40);
    expect(tv.tipToAntisolarDeg).toBeLessThan(tv.elongationDeg > 90 ? 90 : 180 - tv.elongationDeg);
    expect(tv.vanishingToAntisolarDeg).toBeLessThan(10);
  });
});
