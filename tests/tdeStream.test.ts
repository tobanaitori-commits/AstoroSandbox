/**
 * ADR 0044 §4：潮汐破壊の破片の流れ。単位：太陽単位（G = 1）。
 */
import { describe, expect, it } from 'vitest';
import { energySpread, fallbackTimeSec, tidalRadiusM, SOLAR_RADIUS_M } from '../src/physics/tde';
import { makeStream, periapsisOf, streamBoundFraction, streamFallbackRate, streamPositions, tidalRadius } from '../src/world/tdeStream';
import { T0_SECONDS } from '../src/world/units';

/** 放物線軌道で近点 rp、BH からの距離 r の入ってくる側の位置・速度（xz 面、近点は +x） */
function parabolic(mu: number, rp: number, r: number): { x: [number, number, number]; v: [number, number, number] } {
  const nu = -Math.acos((2 * rp) / r - 1);
  const x: [number, number, number] = [r * Math.cos(nu), 0, r * Math.sin(nu)];
  const h = Math.sqrt(2 * mu * rp);
  const vr = (mu / h) * Math.sin(nu);
  const vt = (mu / h) * (1 + Math.cos(nu));
  const v: [number, number, number] = [vr * Math.cos(nu) - vt * Math.sin(nu), 0, vr * Math.sin(nu) + vt * Math.cos(nu)];
  return { x, v };
}

describe('潮汐破壊の破片の流れ（ADR 0044 §4）', () => {
  const M = 1e6;
  const rt = tidalRadius(1, 1, M);

  it('r_t は tde.ts と同じ（2.44 R (M/m)^(1/3)）', () => {
    expect(rt * SOLAR_RADIUS_M).toBeCloseTo(tidalRadiusM(1, 1, M), 0);
  });

  it('近点と近点までの時間：放物線（Barker の式）', () => {
    const rp = rt / 1.5;
    const { x, v } = parabolic(M, rp, rt);
    const p = periapsisOf(M, x, v);
    expect(p.rp / rp).toBeCloseTo(1, 9);
    expect(p.eps).toBeCloseTo(0, 6);
    const D = Math.tan(Math.acos((2 * rp) / rt - 1) / 2);
    expect(p.tPeri).toBeCloseTo(Math.sqrt((2 * rp ** 3) / M) * (D + D ** 3 / 3), 6);
  });

  it('t_fb・Δε・束縛の割合が tde.ts（nbody-lab の TdeSim）と同じ', () => {
    const rp = rt / 1.5;
    const { x, v } = parabolic(M, rp, rt);
    const s = makeStream({ id: 1, hostId: 1, starId: 2, t0: 0, bhMass: M, starMass: 1, starRadius: 1, x0: x, v0: v });
    // 太陽単位の G M☉ と tde.ts の G·M☉（SI の定数）の違い 1.5 × 10⁻⁵ まで
    expect((s.tfb * T0_SECONDS) / fallbackTimeSec(M, energySpread(M, 1, rp * SOLAR_RADIUS_M))).toBeCloseTo(1, 4);
    expect(streamBoundFraction(s)).toBeCloseTo(0.5, 2);
    // 降着率の積分は恒星の半分
    let mass = 0;
    const dt = s.tfb / 200;
    for (let t = s.tPeri; t < s.tPeri + 2000 * s.tfb; t += dt * Math.max(1, (t - s.tPeri) / s.tfb)) {
      const h = dt * Math.max(1, (t - s.tPeri) / s.tfb);
      mass += streamFallbackRate(s, t + h / 2) * h;
    }
    expect(mass).toBeCloseTo(0.5, 1);
  });

  it('破片の位置：壊れた直後は恒星のまわり、束縛されない破片は遠くへ、束縛された破片は 2 回目の近点で消える', () => {
    const rp = rt / 1.5;
    const { x, v } = parabolic(M, rp, rt);
    const s = makeStream({ id: 1, hostId: 1, starId: 2, t0: 0, bhMass: M, starMass: 1, starRadius: 1, x0: x, v0: v, count: 400 });
    const out = new Float64Array(400 * 3);
    expect(streamPositions(s, 0, out)).toBe(400);
    for (let k = 0; k < 400; k++) expect(Math.hypot(out[3 * k] - x[0], out[3 * k + 1] - x[1], out[3 * k + 2] - x[2])).toBeLessThanOrEqual(1 + 1e-9);
    // 近点通過から 3 t_fb の後：周期が 3 t_fb より短い（|ε| > 3^(−2/3) Δε）束縛された破片は降着している。
    // 束縛 200 個のうち 52% が消え、残りは 200（束縛されない）+ 96 ≈ 296 個
    const n = streamPositions(s, s.tPeri + 3 * s.tfb, out);
    expect(n).toBeGreaterThan(285);
    expect(n).toBeLessThan(305);
  });
});
