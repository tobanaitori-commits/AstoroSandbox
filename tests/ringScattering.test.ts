/**
 * 惑星の環の明るさ（ADR 0027 V4）：一様な薄い層の単散乱（Chandrasekhar 1960）。照らされた面の反射と、裏面の拡散透過。
 * I/F（太陽の放射照度 πF に対する放射輝度の比）。
 */
import { describe, expect, it } from 'vitest';
import { RING_DUST, RING_ICE, hgPhase, ringIF } from '../src/physics/ringScattering';

const P = 1; // ϖP = 1 にして式の形だけを確かめる

describe('ヘニー・グリーンスタインの位相関数（全立体角の平均が 1）', () => {
  it('規格化', () => {
    for (const g of [-0.3, 0, 0.7]) {
      let s = 0;
      const n = 4000;
      for (let i = 0; i < n; i++) s += hgPhase(-1 + (2 * (i + 0.5)) / n, g) / n;
      expect(s).toBeCloseTo(1, 3);
    }
  });
});

describe('薄い層の I/F', () => {
  it('光学的に薄い極限：両面とも ϖPτ/(4μ)', () => {
    const tau = 1e-4;
    const mu = 0.4;
    const mu0 = 0.7;
    expect(ringIF(tau, mu, mu0, true, P) / ((tau / (4 * mu)) * 1)).toBeCloseTo(1, 3);
    expect(ringIF(tau, mu, mu0, false, P) / ((tau / (4 * mu)) * 1)).toBeCloseTo(1, 3);
  });
  it('光学的に厚い極限：反射は ϖPμ₀/(4(μ+μ₀))、透過は 0', () => {
    expect(ringIF(50, 0.4, 0.7, true, P)).toBeCloseTo(0.7 / (4 * 1.1), 6);
    expect(ringIF(50, 0.4, 0.7, false, P)).toBeLessThan(1e-10);
  });
  it('透過は μ = μ₀ で連続', () => {
    const a = ringIF(0.5, 0.5, 0.5, false, P);
    const b = ringIF(0.5, 0.5 + 1e-6, 0.5, false, P);
    expect(a).toBeCloseTo(b, 6);
  });
  it('裏面の透過は中くらいの光学的厚さ（τ ≈ μ）で最大', () => {
    const mu = 0.3;
    const at = (t: number) => ringIF(t, mu, mu, false, P);
    expect(at(0.3)).toBeGreaterThan(at(0.05));
    expect(at(0.3)).toBeGreaterThan(at(2));
  });
});

describe('粒子の 2 種（氷の大きな粒：後方散乱、細かい塵：前方散乱）', () => {
  it('逆光（位相角 170°）では塵が明るく、順光（10°）では氷の粒が明るい', () => {
    const back = Math.cos((170 * Math.PI) / 180);
    const front = Math.cos((10 * Math.PI) / 180);
    // 位相角 α の余弦 → 散乱角の余弦は −cos α
    expect(hgPhase(-back, RING_DUST.g)).toBeGreaterThan(5 * hgPhase(-back, RING_ICE.g));
    expect(hgPhase(-front, RING_ICE.g)).toBeGreaterThan(hgPhase(-front, RING_DUST.g));
  });
});
