/**
 * ADR 0076 追記 4：連星の質量移動の長い時間の変化。単位：M☉・R☉・年。
 */
import { describe, expect, it } from 'vitest';
import { eddingtonRate, evolveStep, forecast, periodDays, rappaportPeriodDays, type BinaryState } from '../src/physics/binaryEvolution';
import { rocheLobeRadius } from '../src/physics/rocheLobe';
import { stellarStateAt, trackByMass } from '../src/physics/stellarEvolution';

const track = trackByMass(1)!;
const maxAge = track.points[track.points.length - 1].ageYr;

/** 1 M☉ の線で半径 R になる年齢（赤色巨星枝） */
function ageAt(R: number): number {
  let lo = 11e9;
  let hi = 12.3e9;
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    if (stellarStateAt(track, m).radiusSolar < R) lo = m;
    else hi = m;
  }
  return lo;
}

/** 半径 R の巨星がちょうどロッシュ・ローブを満たす間隔 */
function start(R: number, ma: number, accR = 1e-5): BinaryState {
  const age = ageAt(R);
  const md = stellarStateAt(track, age).massSolar;
  return { ageYr: age, massLost: 0, accretorMass: ma, accretorRadius: accR, a: R / rocheLobeRadius(md / ma) };
}

describe('長い時間の質量移動（ADR 0076 追記 4）', () => {
  it('エディントン限界：BH 10 M☉ で 約 2.2×10⁻⁷ M☉/年（η = 0.1）、恒星は限りなし', () => {
    expect(eddingtonRate('black_hole', 10, 0)).toBeGreaterThan(2.0e-7);
    expect(eddingtonRate('black_hole', 10, 0)).toBeLessThan(2.4e-7);
    expect(eddingtonRate('other', 5, 3)).toBe(Infinity);
  });

  it('1 刻み進めると、あふれる側はローブをちょうど満たし、軽い側から移ると間隔が広がる', () => {
    const s = start(20, 12.4);
    const r = evolveStep(track, s, 1e5, 'black_hole');
    expect(r.mdot).toBeGreaterThan(0);
    const R = stellarStateAt(track, r.state.ageYr).radiusSolar;
    expect(rocheLobeRadius(r.donorMass / r.state.accretorMass) * r.state.a).toBeCloseTo(R, 3);
    expect(r.state.a).toBeGreaterThan(s.a);
    expect(r.state.accretorMass).toBeGreaterThan(s.accretorMass);
  });

  it('保存的（恒星が受け取る側）なら全質量と角運動量が保たれる', () => {
    const s = start(10, 3, 2);
    const md0 = stellarStateAt(track, s.ageYr).massSolar;
    const r = evolveStep(track, s, 2e5, 'other');
    const md1 = r.donorMass;
    const wind = md0 - stellarStateAt(track, r.state.ageYr).massSolar;
    expect(md1 + r.state.accretorMass + wind).toBeCloseTo(md0 + s.accretorMass, 9);
    const J = (md: number, ma: number, a: number) => md * ma * Math.sqrt(a / (md + ma));
    expect(J(md1, r.state.accretorMass, r.state.a) / J(md0 - wind, s.accretorMass, s.a)).toBeCloseTo(1, 3);
    expect(r.beta).toBe(1);
  });

  it('流れの速さは 10⁻⁹〜10⁻⁷ M☉/年（核の時間で膨らむ巨星）、外層がなくなるのは 1,000 万〜10 億年後', () => {
    const f = forecast(track, start(20, 12.4), 'black_hole', maxAge);
    expect(f.mdotNow).toBeGreaterThan(1e-9);
    expect(f.mdotNow).toBeLessThan(1e-7);
    expect(f.yearsToEnd).toBeGreaterThan(1e7);
    expect(f.yearsToEnd).toBeLessThan(1e9);
  });

  it('終わりに残るヘリウムの白色矮星の質量と周期は Rappaport et al. (1995) の関係と 20% 以内', () => {
    for (const [R, ma] of [
      [20, 12.4],
      [8, 1.4],
      [40, 10],
    ] as const) {
      const f = forecast(track, start(R, ma), ma > 3 ? 'black_hole' : 'neutron_star', maxAge);
      expect(Number.isFinite(f.yearsToEnd)).toBe(true);
      expect(f.finalDonorMass).toBeGreaterThan(0.15);
      expect(f.finalDonorMass).toBeLessThan(0.5);
      expect(Math.abs(f.finalPeriodDays / rappaportPeriodDays(f.finalDonorMass) - 1)).toBeLessThan(0.2);
    }
  });

  it('ローブより小さければ流れはなく、年齢だけ進む', () => {
    const s = { ...start(20, 12.4), a: 1000 };
    const r = evolveStep(track, s, 1e5, 'black_hole');
    expect(r.mdot).toBe(0);
    expect(r.state.massLost).toBe(0);
    expect(r.state.ageYr).toBe(s.ageYr + 1e5);
  });

  it('周期：太陽と地球（1 au = 215.03 R☉、1 M☉）で 365.25 日', () => {
    expect(periodDays(215.032, 1 + 3.003e-6)).toBeCloseTo(365.25, 0);
  });
});
