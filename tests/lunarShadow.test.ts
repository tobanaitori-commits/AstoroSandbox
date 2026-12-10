import { describe, expect, it } from 'vitest';
import { MOON_RADIUS_KM, SHADOW_DMAX_KM, SHADOW_D0_KM, SHADOW_STEPS, horizonTan, shadowDistances, sunVisibility } from '../src/physics/lunarShadow';

const DEG = Math.PI / 180;
const SUN_R = 0.2666 * DEG;

describe('月の地形の影（地平線の高さ、ADR 0043）', () => {
  it('調べる距離は D0 から DMAX まで等比で STEPS 個', () => {
    const d = shadowDistances();
    expect(d.length).toBe(SHADOW_STEPS);
    expect(d[0]).toBeCloseTo(SHADOW_D0_KM, 9);
    expect(d[d.length - 1]).toBeCloseTo(SHADOW_DMAX_KM, 6);
    for (let i = 1; i < d.length; i++) expect(d[i] / d[i - 1]).toBeCloseTo(d[1] / d[0], 9);
  });

  it('平らな球：明暗の境は太陽の高さ 0° で、太陽の半径の幅でぼける', () => {
    const m = horizonTan(() => 0, 0);
    // 球の丸みで地平線は少し下がる（−d/2R）
    expect(m).toBeCloseTo(-SHADOW_D0_KM / (2 * MOON_RADIUS_KM), 9);
    expect(sunVisibility(0, m, SUN_R)).toBeGreaterThan(0.45);
    expect(sunVisibility(0, m, SUN_R)).toBeLessThan(0.7);
    expect(sunVisibility(0.6 * DEG, m, SUN_R)).toBe(1);
    expect(sunVisibility(-0.6 * DEG, m, SUN_R)).toBe(0);
  });

  it('高さ 3 km の縁の影：太陽の高さ 1° で長さ約 76 km（丸みを入れて H − x²/2R = x tan e）', () => {
    const H = 3;
    const e = 1 * DEG;
    const xs = MOON_RADIUS_KM * (-Math.tan(e) + Math.sqrt(Math.tan(e) ** 2 + (2 * H) / MOON_RADIUS_KM));
    expect(xs).toBeGreaterThan(70);
    expect(xs).toBeLessThan(80);
    // 太陽の方向に x から幅 25 km の台地（クレーターの縁）
    const wall = (x: number) => (d: number) => (d >= x && d <= x + 25 ? H : 0);
    expect(sunVisibility(e, horizonTan(wall(55), 0), SUN_R)).toBe(0);
    expect(sunVisibility(e, horizonTan(wall(100), 0), SUN_R)).toBe(1);
    // 丸みを入れないと影は 172 km まで伸びるはず：100 km で日が当たるのは丸みのおかげ
    expect(H / 100).toBeGreaterThan(Math.tan(e));
  });

  it('明暗の境の外の峰：高さ 5 km の峰は太陽が 2° 沈んでも照らされ、5° では暗い（地平線の伏角 √(2H/R) ≈ 4.3°）', () => {
    const peak = (d: number) => (d < 1 ? 5 : 0);
    const m = horizonTan(peak, 5);
    expect(sunVisibility(-2 * DEG, m, SUN_R)).toBe(1);
    expect(sunVisibility(-5 * DEG, m, SUN_R)).toBe(0);
  });

  it('太陽が高いと影はない', () => {
    const wall = (d: number) => (d >= 10 && d <= 30 ? 3 : 0);
    expect(sunVisibility(30 * DEG, horizonTan(wall, 0), SUN_R)).toBe(1);
  });
});

describe('月の標高の画像（R 上位・G 下位）', async () => {
  const { decodeMoonHeight, halveHeights } = await import('../src/render/rocky/moonTexture');
  it('標高 [m] = R·256 + G − 32768 を km に', () => {
    const u = (m: number) => {
      const v = m + 32768;
      return [v >> 8, v & 255, 0, 255];
    };
    const h = decodeMoonHeight([...u(-8993), ...u(0), ...u(10614)], 3);
    expect(Array.from(h)).toEqual([-8.993, 0, 10.614].map((x) => Math.fround(x)));
  });
  it('縮めた段は 2×2 の平均、奇数の幅は切り捨て、最後は 1×1', () => {
    const a = halveHeights(Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), 3, 3);
    expect(a.width).toBe(1);
    expect(a.height).toBe(1);
    expect(a.data[0]).toBe(3);
    let w = 2304;
    let hh = 1152;
    let n = 1;
    while (w > 1 || hh > 1) {
      w = Math.max(1, w >> 1);
      hh = Math.max(1, hh >> 1);
      n++;
    }
    expect(n).toBe(12);
  });
});
