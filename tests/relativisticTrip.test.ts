// ウラシマ効果（ユーザーの要望 2026-12-19「宇宙船で行って返ってきた時に起こるウラシマ効果を再現するようなプリセット」、ADR 0102）：
// 固有加速度一定の往復（双曲線運動、MTW §6.2）と、船の時計の遅れ
import { describe, expect, it } from 'vitest';
import { C_SI, G0, JULIAN_YEAR_S, LIGHT_YEAR_M, observerBoost, planTrip, raDecToUnit, restDirectionAndDoppler, tripState } from '../src/physics/relativisticTrip';

const yr = (s: number) => s / JULIAN_YEAR_S;

describe('planTrip', () => {
  it('プロキシマ・ケンタウリ（4.2465 光年）を 1g で往復：地球 11.745 年・船 7.084 年', () => {
    const p = planTrip({ distanceM: 4.2465 * LIGHT_YEAR_M, accel: G0, betaMax: 1 });
    // 片道の半分：cosh φ = 1 + aD/(2c²)、τ = (c/a) φ、t = (c/a) sinh φ を 4 倍
    const phi = Math.acosh(1 + (G0 * 4.2465 * LIGHT_YEAR_M) / (2 * C_SI * C_SI));
    expect(p.phiPeak).toBeCloseTo(phi, 12);
    expect(p.totalTau).toBeCloseTo((4 * C_SI * phi) / G0, 3);
    expect(p.totalT).toBeCloseTo((4 * C_SI * Math.sinh(phi)) / G0, 3);
    expect(yr(p.totalT)).toBeCloseTo(11.745, 2);
    expect(yr(p.totalTau)).toBeCloseTo(7.084, 2);
    expect(p.coastT).toBe(0);
    expect(p.peakBeta).toBeCloseTo(0.94965, 4);
  });

  it('銀河中心（26000 光年）を 1g で往復：船は約 40 年、地球は約 5 万 2 千年', () => {
    const p = planTrip({ distanceM: 26000 * LIGHT_YEAR_M, accel: G0, betaMax: 1 });
    expect(yr(p.totalTau)).toBeGreaterThan(39);
    expect(yr(p.totalTau)).toBeLessThan(40);
    expect(yr(p.totalT)).toBeGreaterThan(52000);
    expect(yr(p.totalT)).toBeLessThan(52010);
  });

  it('β_max = 0.9 の上限：慣性飛行の区間ができ、そこでは dτ = dt/γ', () => {
    const p = planTrip({ distanceM: 4.2465 * LIGHT_YEAR_M, accel: G0, betaMax: 0.9 });
    expect(p.peakBeta).toBeCloseTo(0.9, 12);
    expect(p.peakGamma).toBeCloseTo(1 / Math.sqrt(1 - 0.81), 12);
    expect(p.coastT).toBeGreaterThan(0);
    expect(p.coastTau).toBeCloseTo(p.coastT / p.peakGamma, 6);
    // 距離の合計 = D
    expect(2 * p.accelX + p.peakBeta * C_SI * p.coastT).toBeCloseTo(4.2465 * LIGHT_YEAR_M, -3);
  });

  it('遅い旅（1 万分の 1 g、短い距離）は時計の遅れが v²/(2c²) の近似に合う', () => {
    const p = planTrip({ distanceM: 1e9, accel: 1e-4 * G0, betaMax: 1 });
    // 加速の区間だけ：Δ ≈ ∫ v²/(2c²) dt = a² t³ / (6c²)、4 区間
    const t = p.accelT;
    const approx = (4 * G0 * G0 * 1e-8 * t ** 3) / (6 * C_SI * C_SI);
    // 差は全体の 10⁻¹² ほどなので、倍精度の引き算の誤差で 10⁻⁴ 程度までしか合わない
    expect((p.totalT - p.totalTau) / approx).toBeCloseTo(1, 3);
  });

  it('不正な値：距離 0 は動かない', () => {
    const p = planTrip({ distanceM: 0, accel: G0, betaMax: 1 });
    expect(p.totalT).toBe(0);
    const s = tripState(p, 100);
    expect(s.x).toBe(0);
    expect(s.lag).toBe(0);
  });
});

describe('tripState', () => {
  const plans = [
    planTrip({ distanceM: 4.2465 * LIGHT_YEAR_M, accel: G0, betaMax: 1 }),
    planTrip({ distanceM: 25.04 * LIGHT_YEAR_M, accel: G0, betaMax: 0.99 }),
  ];

  it('出発前は地球にいて時計は地球と同じ、帰ったあとは遅れが一定', () => {
    for (const p of plans) {
      const before = tripState(p, -1000);
      expect(before.phase).toBe('before');
      expect(before.tau).toBe(-1000);
      expect(before.lag).toBe(0);
      const home = tripState(p, p.totalT + 5000);
      expect(home.phase).toBe('home');
      expect(home.x).toBe(0);
      expect(home.lag).toBeCloseTo(p.totalT - p.totalTau, 3);
      expect(home.tau).toBeCloseTo(p.totalTau + 5000, 3);
    }
  });

  it('位置と船の時間は区間の境で連続、目的地で x = D・β = 0', () => {
    for (const p of plans) {
      const D = p.profile.distanceM;
      const marks = [p.accelT, p.accelT + p.coastT, p.legT, p.legT + p.accelT, p.legT + p.accelT + p.coastT];
      for (const m of marks) {
        const a = tripState(p, m * (1 - 1e-12));
        const b = tripState(p, m * (1 + 1e-12));
        expect(Math.abs(a.x - b.x) / D).toBeLessThan(1e-9);
        expect(Math.abs(a.tau - b.tau) / p.totalTau).toBeLessThan(1e-9);
      }
      const mid = tripState(p, p.legT);
      expect(mid.x / D).toBeCloseTo(1, 12);
      expect(Math.abs(mid.beta)).toBeLessThan(1e-9);
    }
  });

  it('速度と時計の進み：dx/dt = βc、dτ/dt = 1/γ（数値微分）、β は |β| < 1', () => {
    for (const p of plans) {
      for (const f of [0.03, 0.2, 0.37, 0.49, 0.61, 0.8, 0.97]) {
        const t = f * p.totalT;
        const h = 1e-6 * p.totalT;
        const s0 = tripState(p, t - h);
        const s1 = tripState(p, t + h);
        const s = tripState(p, t);
        expect(Math.abs(s.beta)).toBeLessThan(1);
        expect(s.gamma).toBeCloseTo(1 / Math.sqrt(1 - s.beta * s.beta), 6);
        expect((s1.x - s0.x) / (2 * h) / (s.beta * C_SI)).toBeCloseTo(1, 5);
        expect(((s1.tau - s0.tau) / (2 * h)) * s.gamma).toBeCloseTo(1, 5);
        expect(s.leg).toBe(f < 0.5 ? 'out' : 'back');
        expect(Math.sign(s.beta)).toBe(f < 0.5 ? 1 : -1);
      }
    }
  });

  it('行きと帰りは対称：x(t) = x(2T_leg − t)', () => {
    const p = plans[0];
    for (const f of [0.1, 0.3, 0.45]) {
      const a = tripState(p, f * p.totalT);
      const b = tripState(p, (1 - f) * p.totalT);
      expect(a.x / b.x).toBeCloseTo(1, 9);
      expect(a.beta).toBeCloseTo(-b.beta, 9);
    }
  });
});

describe('raDecToUnit', () => {
  it('赤経 0・赤緯 0 は x、赤緯 90° は z', () => {
    const a = raDecToUnit(0, 0);
    expect(a[0]).toBeCloseTo(1, 12);
    const b = raDecToUnit(123, 90);
    expect(b[2]).toBeCloseTo(1, 12);
  });
});

describe('restDirectionAndDoppler（動く観測者の星空、ADR 0102 追記）', () => {
  const norm = (v: number[]) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l] as [number, number, number];
  };

  it('静止の向き → 光行差（aberrateSourceDirection）→ 戻すと元の向き、D は dopplerFactor と同じ', async () => {
    const { aberrateSourceDirection, dopplerFactor } = await import('../src/physics/schwarzschild');
    for (const beta of [0.1, 0.5, 0.9, 0.99]) {
      const nv = norm([0.3, -0.5, 0.8]);
      const b = observerBoost(nv, beta, 1 / Math.sqrt(1 - beta * beta));
      for (const d0 of [[1, 0, 0], [0, 1, 0], [0.2, 0.3, -0.9], norm([-0.3, 0.5, -0.8]), norm([0.31, -0.49, 0.81])]) {
        const dRest = norm(d0);
        const dObs = aberrateSourceDirection(dRest, [nv[0] * beta, nv[1] * beta, nv[2] * beta]);
        const back = restDirectionAndDoppler(dObs, b);
        for (let k = 0; k < 3; k++) expect(back.dir[k]).toBeCloseTo(dRest[k], 9);
        // 光子の伝播方向は −dObs。観測者の系では光源が −v で動くので、光源の速度と伝播方向の角の余弦は dObs·n̂
        const cp = dObs[0] * nv[0] + dObs[1] * nv[1] + dObs[2] * nv[2];
        expect(back.doppler).toBeCloseTo(dopplerFactor(beta, cp), 9);
      }
    }
  });

  it('前方は D = √((1+β)/(1−β))、後方は逆数、真横（観測者の系）は 1/γ', () => {
    const beta = 0.95;
    const g = 1 / Math.sqrt(1 - beta * beta);
    const b = observerBoost([0, 0, 1], beta, g);
    expect(restDirectionAndDoppler([0, 0, 1], b).doppler).toBeCloseTo(Math.sqrt((1 + beta) / (1 - beta)), 9);
    expect(restDirectionAndDoppler([0, 0, -1], b).doppler).toBeCloseTo(Math.sqrt((1 - beta) / (1 + beta)), 9);
    const side = restDirectionAndDoppler([1, 0, 0], b);
    expect(side.doppler).toBeCloseTo(1 / g, 9);
    // 真横に見える星は、静止系では後ろ寄り（cos θ = −β）
    expect(side.dir[2]).toBeCloseTo(-beta, 9);
  });

  it('β が 1 に非常に近い（銀河中心への往復、γ ≈ 1.3×10⁴）でも、前方の D は 2γ に近く有限', () => {
    const gamma = 13420.8;
    const beta = Math.sqrt(1 - 1 / (gamma * gamma));
    const b = observerBoost([1, 0, 0], beta, gamma);
    expect(b.oneMinusBeta).toBeGreaterThan(0);
    expect(restDirectionAndDoppler([1, 0, 0], b).doppler / (2 * gamma)).toBeCloseTo(1, 6);
    // 前方 1°の中に、静止系の前半球のほとんどが集まる
    const r = restDirectionAndDoppler([Math.cos(Math.PI / 180), Math.sin(Math.PI / 180), 0], b);
    expect(r.dir[0]).toBeLessThan(0);
  });

  it('負の β（帰り）は向きを反転して扱う', () => {
    const b = observerBoost([0, 0, 1], -0.5, 1 / Math.sqrt(0.75));
    expect(b.dir[2]).toBe(-1);
    expect(b.beta).toBe(0.5);
  });
});

describe('apparentDirection（光行差、重ね描き用）', () => {
  it('restDirectionAndDoppler の逆', async () => {
    const { apparentDirection } = await import('../src/physics/relativisticTrip');
    for (const beta of [0.3, 0.95, 0.9974]) {
      const b = observerBoost([0.6, 0, 0.8], beta, 1 / Math.sqrt(1 - beta * beta));
      for (const d of [[1, 0, 0], [0, 1, 0], [-0.6, 0.1, -0.79], [0.1, -0.2, 0.97]]) {
        const l = Math.hypot(...d);
        const dn = d.map((x) => x / l);
        const a = apparentDirection(dn, b);
        const r = restDirectionAndDoppler(a, b).dir;
        for (let k = 0; k < 3; k++) expect(r[k]).toBeCloseTo(dn[k], 8);
      }
    }
  });
});
