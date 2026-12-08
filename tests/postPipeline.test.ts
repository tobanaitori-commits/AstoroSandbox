import { describe, expect, it } from 'vitest';
import {
  acesFitted,
  halton,
  haltonJitterSequence,
  interleavedGradientNoise,
  khronosPbrNeutral,
} from '../src/render/post/postMath';
import {
  blackbodyLinearRgb,
  blackbodyRadianceRgb,
  blackbodyXyz,
} from '../src/physics/blackbody';

describe('Halton(2,3) sub-pixel jitter', () => {
  it('radical inverse matches known values', () => {
    expect(halton(1, 2)).toBeCloseTo(0.5, 15);
    expect(halton(2, 2)).toBeCloseTo(0.25, 15);
    expect(halton(3, 2)).toBeCloseTo(0.75, 15);
    expect(halton(1, 3)).toBeCloseTo(1 / 3, 15);
    expect(halton(2, 3)).toBeCloseTo(2 / 3, 15);
    expect(halton(3, 3)).toBeCloseTo(1 / 9, 15); // 3 = "10"₃ → 0.01₃
    expect(halton(4, 3)).toBeCloseTo(4 / 9, 15); // 4 = "11"₃ → 0.11₃
  });

  it('16-sample sequence lies in [−0.5, 0.5), is unique and evenly stratified', () => {
    const seq = haltonJitterSequence(16);
    expect(seq).toHaveLength(16);
    for (const [x, y] of seq) {
      expect(x).toBeGreaterThanOrEqual(-0.5);
      expect(x).toBeLessThan(0.5);
      expect(y).toBeGreaterThanOrEqual(-0.5);
      expect(y).toBeLessThan(0.5);
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
    const keys = new Set(seq.map(([x, y]) => `${x.toFixed(9)},${y.toFixed(9)}`));
    expect(keys.size).toBe(16);
    // 平均はほぼ 0（偏りがない）
    const mx = seq.reduce((s, p) => s + p[0], 0) / seq.length;
    const my = seq.reduce((s, p) => s + p[1], 0) / seq.length;
    expect(Math.abs(mx)).toBeLessThan(0.05);
    expect(Math.abs(my)).toBeLessThan(0.05);
    // x（基数 2）は 8 区間に 2 点ずつ、y（基数 3）は 3 区間に 5〜6 点ずつ
    const binsX = new Array(8).fill(0);
    const binsY = new Array(3).fill(0);
    for (const [x, y] of seq) {
      binsX[Math.floor((x + 0.5) * 8)]++;
      binsY[Math.floor((y + 0.5) * 3)]++;
    }
    for (const c of binsX) expect(c).toBe(2);
    for (const c of binsY) {
      expect(c).toBeGreaterThanOrEqual(5);
      expect(c).toBeLessThanOrEqual(6);
    }
  });

  it('8-sample sequence (Low preset) is also unique and centred', () => {
    const seq = haltonJitterSequence(8);
    expect(new Set(seq.map((p) => p.join(','))).size).toBe(8);
    const mx = seq.reduce((s, p) => s + p[0], 0) / seq.length;
    expect(Math.abs(mx)).toBeLessThan(0.07);
  });
});

describe('Blackbody colour (Planck × CIE 1931 → linear sRGB)', () => {
  const temps = [1000, 1500, 2500, 4000, 5500, 6500, 8000, 12000, 20000, 40000];

  it('never yields NaN or negative components', () => {
    for (const T of temps) {
      for (const c of [...blackbodyLinearRgb(T), ...blackbodyRadianceRgb(T), ...blackbodyXyz(T)]) {
        expect(Number.isNaN(c)).toBe(false);
        expect(c).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('1500 K is red-orange (R > G > B)', () => {
    const [r, g, b] = blackbodyLinearRgb(1500);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(r / Math.max(g, 1e-9)).toBeGreaterThan(2);
  });

  it('6500 K is close to white (D65)', () => {
    const [r, g, b] = blackbodyLinearRgb(6500);
    for (const c of [r, g, b]) {
      expect(c).toBeGreaterThan(0.85);
      expect(c).toBeLessThan(1.15);
    }
  });

  it('20000 K is blue-white (B > G > R)', () => {
    const [r, g, b] = blackbodyLinearRgb(20000);
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });

  it('chromaticity is normalised to luminance Y = 1', () => {
    for (const T of [3000, 6500, 15000]) {
      const [r, g, b] = blackbodyLinearRgb(T);
      // sRGB → Y（Rec.709 係数）
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 1);
    }
  });

  it('visible radiance increases monotonically with T and equals Y = 1 at 6500 K', () => {
    let prev = 0;
    for (const T of temps) {
      const [, Y] = blackbodyXyz(T);
      expect(Y).toBeGreaterThan(prev);
      prev = Y;
    }
    const [r, g, b] = blackbodyRadianceRgb(6500);
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 1);
  });
});

describe('Tone mapping & dithering helpers', () => {
  it('ACES fitted curve is monotonic, black-preserving and bounded', () => {
    let prev = -1;
    for (let i = 0; i <= 200; i++) {
      const x = (i / 200) ** 3 * 64;
      const [y] = acesFitted([x, x, x]);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(y).toBeLessThanOrEqual(1.0001);
      prev = y;
    }
    expect(acesFitted([0, 0, 0])[0]).toBeLessThan(0.002);
  });

  it('scientific tone map (Khronos PBR Neutral): [0, ∞) → [0, 1), monotonic, finite', () => {
    let prev = -1;
    for (let i = 0; i <= 400; i++) {
      const x = i === 0 ? 0 : 1e-4 * 10 ** (i / 50); // 1e-4 … 1e4
      const [y] = khronosPbrNeutral([x, x, x]);
      expect(Number.isFinite(y)).toBe(true);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(1);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = y;
    }
    expect(khronosPbrNeutral([0, 0, 0])).toEqual([0, 0, 0]);
    for (const big of [1e6, 1e12]) {
      for (const c of khronosPbrNeutral([big, 0.3 * big, 0.01 * big])) {
        expect(Number.isFinite(c)).toBe(true);
        expect(c).toBeLessThan(1);
      }
    }
    // 倍精度で 1 − d²/peak が丸められる極端値でも有限かつ ≤ 1
    for (const c of khronosPbrNeutral([1e30, 1e29, 1e28])) {
      expect(Number.isFinite(c)).toBe(true);
      expect(c).toBeLessThanOrEqual(1);
    }
    // 中間調は線形（ほぼ恒等）：0.5 → 0.5 − 0.04
    expect(khronosPbrNeutral([0.5, 0.5, 0.5])[0]).toBeCloseTo(0.46, 12);
  });

  it('scientific tone map keeps achromatic input achromatic (no hue shift)', () => {
    for (const x of [0, 0.01, 0.07, 0.3, 0.76, 1, 3, 50, 1e4]) {
      const [r, g, b] = khronosPbrNeutral([x, x, x]);
      expect(g).toBeCloseTo(r, 14);
      expect(b).toBeCloseTo(r, 14);
    }
  });

  it('scientific tone map preserves blackbody channel ordering (hue) at high exposure', () => {
    for (const T of [2500, 4000, 12000, 30000]) {
      const c = blackbodyLinearRgb(T);
      const order = [0, 1, 2].sort((i, j) => c[j] - c[i]).join();
      for (const exposure of [0.5, 4, 40]) {
        const o = khronosPbrNeutral([c[0] * exposure, c[1] * exposure, c[2] * exposure]);
        const oo = [0, 1, 2].sort((i, j) => o[j] - o[i]).join();
        expect(oo).toBe(order);
      }
    }
  });

  it('interleaved gradient noise is in [0, 1)', () => {
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const n = interleavedGradientNoise(x, y);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(1);
      }
    }
  });
});
