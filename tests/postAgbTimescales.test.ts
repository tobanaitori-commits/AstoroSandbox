/**
 * AGB の後から白色矮星までの時間（ADR 0085）：Miller Bertolami (2016, A&A 588, A25) Table 3 の
 * 初期 1.00 M☉・Z₀ = 0.02 の列（τ_tr = 9.14 kyr、τ_cross = 24.9 kyr）と、本文の
 * 「0.55 M☉ 以下は明るさが 2 桁落ちるのに 100 kyr を超える」に合わせる。
 * 単位：年齢 年、光度 L☉（log）、有効温度 K（log）。
 */
import { describe, expect, it } from 'vitest';
import { stellarStateAt, trackByMass, trackForMass } from '../src/physics/stellarEvolution';

const track = trackByMass(1)!;
const pts = track.points;
const tipIdx = pts.findIndex((p) => p.marker === 'agbTip');
const tip = pts[tipIdx];
const pnIdx = pts.findIndex((p) => p.marker === 'planetaryNebula');
const pn = pts[pnIdx];

/** 年齢 a0 から、条件を初めて満たす年齢（10 年刻み） */
function firstAge(a0: number, a1: number, ok: (age: number) => boolean): number {
  for (let a = a0; a <= a1; a += 10) if (ok(a)) return a;
  return Infinity;
}

describe('1 M☉ の AGB の後（Miller Bertolami 2016）', () => {
  it('AGB の頂点から log T_eff = 3.85 まで約 9.14 kyr（τ_tr）', () => {
    const t = firstAge(tip.ageYr, tip.ageYr + 1e5, (a) => Math.log10(stellarStateAt(track, a).teffK) >= 3.85 - 1e-9) - tip.ageYr;
    expect(t).toBeGreaterThan(9.14e3 * 0.9);
    expect(t).toBeLessThan(9.14e3 * 1.1);
  });
  it('log T_eff = 3.85 から最高温度（惑星状星雲の点）まで約 24.9 kyr（τ_cross）', () => {
    const t385 = firstAge(tip.ageYr, tip.ageYr + 1e5, (a) => Math.log10(stellarStateAt(track, a).teffK) >= 3.85 - 1e-9);
    const t = pn.ageYr - t385;
    expect(t).toBeGreaterThan(24.9e3 * 0.9);
    expect(t).toBeLessThan(24.9e3 * 1.1);
    // 最高温度はこの点
    const maxLogT = Math.max(...pts.slice(tipIdx).map((p) => p.logTeff));
    expect(pn.logTeff).toBe(maxLogT);
  });
  it('最高温度から明るさが 2 桁落ちるまで 100 kyr を超える（以前の表は 270 年）', () => {
    const t = firstAge(pn.ageYr, pn.ageYr + 1e6, (a) => stellarStateAt(track, a).logL <= pn.logL - 2) - pn.ageYr;
    expect(t).toBeGreaterThan(1e5);
    expect(t).toBeLessThan(3e5);
  });
  it('白色矮星の点は惑星状星雲の後', () => {
    const wd = pts.find((p) => p.marker === 'whiteDwarf')!;
    expect(wd.ageYr).toBeGreaterThan(pn.ageYr + 1e5);
  });
});

describe('ほかの質量の AGB の後の時間（重いほど速い）', () => {
  const span = (m: number) => {
    const t = trackForMass(m);
    const a = t.points.find((p) => p.marker === 'agbTip')!.ageYr;
    const b = t.points.find((p) => p.marker === 'planetaryNebula')!.ageYr;
    return b - a;
  };
  it('2 M☉ は τ_tr + τ_cross ≈ 4.3 kyr（Table 3：2.27 + 1.99）の数倍以内', () => {
    expect(span(2)).toBeGreaterThan(4.26e3 / 2);
    expect(span(2)).toBeLessThan(4.26e3 * 2);
  });
  it('質量とともに短くなる', () => {
    expect(span(0.8)).toBeGreaterThan(span(1.2));
    expect(span(1.2)).toBeGreaterThan(span(2));
  });
});
