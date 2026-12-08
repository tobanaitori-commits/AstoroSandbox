import { describe, expect, it } from 'vitest';
import {
  SCINT_SIGMA_SAT,
  SCINT_SIGMA_ZENITH,
  airmassKastenYoung,
  besselI0Series,
  chromaticCorrelation,
  scintillationFactor,
  scintillationIndex,
  scintillationLogSigma,
  scintillationNoise,
  type ScintTerms,
} from '../src/physics/scintillation';

const deg = (d: number) => (d * Math.PI) / 180;

/** 互いに通約しない周波数・位相の項（GLSL 側ではハッシュで星ごとに決める） */
const termsA: ScintTerms = { freqs: [1.7320508, 3.1415926, 5.4365636], phases: [0.3, 2.1, 4.4] };
const termsR: ScintTerms = { freqs: [2.2360679, 4.1231056, 6.3245553], phases: [1.1, 0.2, 3.3] };
const termsG: ScintTerms = { freqs: [1.9148542, 3.6055512, 5.0990195], phases: [2.7, 5.0, 0.9] };
const termsB: ScintTerms = { freqs: [2.6457513, 4.5825757, 6.7823300], phases: [0.6, 3.9, 1.8] };

/** 長時間の時間平均（細かい刻みで数値積分） */
function timeStats(f: (t: number) => number, T = 1500, dt = 0.0097): { mean: number; std: number } {
  let s1 = 0;
  let s2 = 0;
  let n = 0;
  for (let t = 0; t < T; t += dt) {
    const v = f(t);
    s1 += v;
    s2 += v * v;
    n++;
  }
  const mean = s1 / n;
  return { mean, std: Math.sqrt(Math.max(s2 / n - mean * mean, 0)) };
}

describe('airmass (Kasten & Young 1989)', () => {
  it('is ~1 at the zenith and ~37.92 at the horizon', () => {
    expect(airmassKastenYoung(deg(90))).toBeCloseTo(1, 3);
    expect(airmassKastenYoung(0)).toBeCloseTo(37.92, 2);
  });
  it('is close to the plane-parallel sec z at moderate altitudes', () => {
    expect(airmassKastenYoung(deg(30))).toBeCloseTo(2, 1);
  });
  it('clamps negative altitudes to the horizon value', () => {
    expect(airmassKastenYoung(deg(-3))).toBeCloseTo(airmassKastenYoung(0), 10);
  });
});

describe('scintillation index σ_I(X)', () => {
  it('is ≈ the zenith value at X = 1 and grows monotonically toward saturation', () => {
    expect(scintillationIndex(1)).toBeCloseTo(SCINT_SIGMA_ZENITH, 2);
    let prev = 0;
    for (let X = 1; X <= 40; X += 0.5) {
      const s = scintillationIndex(X);
      if (X <= 8) expect(s).toBeGreaterThan(prev);
      else expect(s).toBeGreaterThanOrEqual(prev);
      expect(s).toBeLessThanOrEqual(SCINT_SIGMA_SAT);
      prev = s;
    }
    expect(scintillationIndex(38)).toBeGreaterThan(0.95 * SCINT_SIGMA_SAT);
  });
  it('follows the X^1.75 law in the weak regime (Young 1967)', () => {
    const r = scintillationIndex(1.2) / scintillationIndex(1);
    expect(r).toBeCloseTo(1.2 ** 1.75, 1);
  });
  it('log-normal width satisfies σ_I² = exp(s²) − 1', () => {
    for (const sI of [0.1, 0.4, 0.9]) {
      const s = scintillationLogSigma(sI);
      expect(Math.exp(s * s) - 1).toBeCloseTo(sI * sI, 10);
    }
  });
});

describe('chromatic correlation ρ(X)', () => {
  it('is 1 at the zenith and decays toward 0 near the horizon', () => {
    expect(chromaticCorrelation(1)).toBe(1);
    expect(chromaticCorrelation(2)).toBeGreaterThan(0.9);
    expect(chromaticCorrelation(38)).toBeLessThan(0.01);
    let prev = 1;
    for (let X = 1.5; X <= 20; X += 0.5) {
      const r = chromaticCorrelation(X);
      expect(r).toBeLessThan(prev);
      prev = r;
    }
  });
});

describe('Bessel I0 series', () => {
  it('matches reference values', () => {
    expect(besselI0Series(0)).toBe(1);
    expect(besselI0Series(0.5)).toBeCloseTo(1.0634834, 6);
    expect(besselI0Series(1)).toBeCloseTo(1.2660659, 5);
  });
});

describe('temporal noise', () => {
  it('has zero mean and unit variance', () => {
    const st = timeStats((t) => scintillationNoise(t, termsA));
    expect(st.mean).toBeCloseTo(0, 2);
    expect(st.std).toBeCloseTo(1, 2);
  });
});

describe('scintillation factor', () => {
  it('conserves the mean flux (time average = 1) for every channel', () => {
    for (const X of [1, 3, 8, 30]) {
      const s = scintillationLogSigma(scintillationIndex(X));
      const rho = chromaticCorrelation(X);
      for (const ch of [termsR, termsG, termsB]) {
        const st = timeStats((t) => scintillationFactor(t, s, rho, termsA, ch));
        expect(Math.abs(st.mean - 1)).toBeLessThan(5e-3);
      }
    }
  });
  it('has a standard deviation close to the target σ_I', () => {
    for (const X of [1, 2, 4, 10]) {
      const sI = scintillationIndex(X);
      const s = scintillationLogSigma(sI);
      const st = timeStats((t) => scintillationFactor(t, s, 1, termsA, termsR));
      expect(st.std / sI).toBeGreaterThan(0.8);
      expect(st.std / sI).toBeLessThan(1.2);
    }
  });
  it('is achromatic at ρ = 1 and chromatic at ρ < 1', () => {
    const s = 0.5;
    for (const t of [0.1, 1.3, 7.7]) {
      expect(scintillationFactor(t, s, 1, termsA, termsR)).toBeCloseTo(scintillationFactor(t, s, 1, termsA, termsB), 12);
    }
    const diff = timeStats((t) => scintillationFactor(t, s, 0.2, termsA, termsR) - scintillationFactor(t, s, 0.2, termsA, termsB));
    expect(diff.std).toBeGreaterThan(0.2);
  });
  it('is exactly 1 when s = 0', () => {
    expect(scintillationFactor(3.3, 0, 0.5, termsA, termsG)).toBe(1);
  });
});
