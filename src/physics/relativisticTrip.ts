/**
 * 宇宙船の往復とウラシマ効果（双子のパラドックス、ADR 0102）。three.js 非依存。
 *
 * 単位系：SI（m・s・m/s²）。座標系：出発した天体（地球）の静止系の慣性系で、目的地へ向かう直線の上の 1 次元 [APPROXIMATION]
 * （地球の公転・自転と重力、目的地の固有運動は無視する）。
 *
 * 動き方：固有加速度 a（船の中で感じる加速度）一定で加速 → 最高の速さ β_max に達したら慣性飛行 → 同じ a で減速して目的地で止まる。
 * 帰りも同じ。距離の半分までに β_max に届かなければ慣性飛行はなく、半分で加速から減速へ切り替える。
 *
 * 出典（双曲線運動、ラピディティ φ = a τ / c）[ESTABLISHED]：
 *   t = (c/a) sinh φ、x = (c²/a)(cosh φ − 1)、β = tanh φ、γ = cosh φ、τ = (c/a) φ
 *   Misner, Thorne & Wheeler, Gravitation (1973) §6.2。Rindler, Relativity: Special, General, and Cosmological (2006) §3.8。
 * 慣性飛行の区間は dτ = dt / γ（特殊相対論の時計の遅れ）。
 */

export const C_SI = 299792458;
/** 標準重力加速度 [m/s²]（CGPM 1901） */
export const G0 = 9.80665;
/** 光年 [m]（IAU：c × ユリウス年） */
export const LIGHT_YEAR_M = C_SI * 365.25 * 86400;
export const JULIAN_YEAR_S = 365.25 * 86400;

export interface TripProfile {
  /** 目的地までの距離 [m] */
  distanceM: number;
  /** 固有加速度 [m/s²] */
  accel: number;
  /** 最高の速さ β（0 < β_max < 1。1 以上は上限なし） */
  betaMax: number;
}

export interface TripPlan {
  profile: TripProfile;
  /** 加速の終わりのラピディティ */
  phiPeak: number;
  /** 加速の区間の地球の時間・距離・船の時間 [s, m, s] */
  accelT: number;
  accelX: number;
  accelTau: number;
  /** 慣性飛行の区間の地球の時間・船の時間 [s] */
  coastT: number;
  coastTau: number;
  /** 片道の地球の時間・船の時間 [s] */
  legT: number;
  legTau: number;
  /** 往復の地球の時間・船の時間 [s] */
  totalT: number;
  totalTau: number;
  /** 最高の速さ β と γ */
  peakBeta: number;
  peakGamma: number;
}

export type TripPhase = 'before' | 'accel' | 'coast' | 'decel' | 'home';

export interface TripState {
  /** 出発点からの距離 [m]（目的地の向きが正） */
  x: number;
  /** 速度 β = v/c（目的地の向きが正、帰りは負） */
  beta: number;
  /** γ = 1/√(1 − β²) */
  gamma: number;
  /** 出発からの船の時間 [s]（出発前は地球の時間と同じ。負もある） */
  tau: number;
  /** 地球の時間 − 船の時間 [s]（出発からの遅れ。出発前は 0） */
  lag: number;
  phase: TripPhase;
  /** 'out'：行き、'back'：帰り（before・home では null） */
  leg: 'out' | 'back' | null;
}

/** 片道の計画（距離・加速度・β_max の不正な値は収める） */
export function planTrip(p: TripProfile): TripPlan {
  const D = Math.max(0, Number.isFinite(p.distanceM) ? p.distanceM : 0);
  const a = Math.max(1e-6, Number.isFinite(p.accel) ? p.accel : G0);
  const betaMax = Number.isFinite(p.betaMax) ? p.betaMax : 1;
  const c = C_SI;
  // 距離の半分で切り替えるときのラピディティ：x = D/2 → cosh φ = 1 + a D / (2c²)
  const phiHalf = Math.acosh(1 + (a * D) / (2 * c * c));
  const phiCap = betaMax >= 1 ? Infinity : betaMax <= 0 ? 0 : Math.atanh(betaMax);
  const phiPeak = Math.min(phiHalf, phiCap);
  const accelT = (c / a) * Math.sinh(phiPeak);
  // cosh φ − 1 = 2 sinh²(φ/2)（小さい φ で桁落ちしない）
  const accelX = ((c * c) / a) * 2 * Math.sinh(phiPeak / 2) ** 2;
  const accelTau = (c / a) * phiPeak;
  const peakBeta = Math.tanh(phiPeak);
  const peakGamma = Math.cosh(phiPeak);
  const coastX = Math.max(0, D - 2 * accelX);
  const coastT = coastX > 0 && peakBeta > 0 ? coastX / (peakBeta * c) : 0;
  const coastTau = coastT / peakGamma;
  const legT = 2 * accelT + coastT;
  const legTau = 2 * accelTau + coastTau;
  return {
    profile: { distanceM: D, accel: a, betaMax },
    phiPeak,
    accelT,
    accelX,
    accelTau,
    coastT,
    coastTau,
    legT,
    legTau,
    totalT: 2 * legT,
    totalTau: 2 * legTau,
    peakBeta,
    peakGamma,
  };
}

/** 片道の中の状態（s：片道の出発からの地球の時間 [s]、0 ≤ s ≤ legT） */
function legState(plan: TripPlan, s: number): { x: number; beta: number; gamma: number; tau: number; phase: 'accel' | 'coast' | 'decel' } {
  const { accel: a, distanceM: D } = plan.profile;
  const c = C_SI;
  if (s < plan.accelT) {
    const phi = Math.asinh((a * s) / c);
    return { x: ((c * c) / a) * 2 * Math.sinh(phi / 2) ** 2, beta: Math.tanh(phi), gamma: Math.cosh(phi), tau: (c / a) * phi, phase: 'accel' };
  }
  if (s < plan.accelT + plan.coastT) {
    const u = s - plan.accelT;
    return {
      x: plan.accelX + plan.peakBeta * c * u,
      beta: plan.peakBeta,
      gamma: plan.peakGamma,
      tau: plan.accelTau + u / plan.peakGamma,
      phase: 'coast',
    };
  }
  // 減速：着くまでの残りの地球の時間 u から、加速の逆回し
  const u = Math.max(0, plan.legT - s);
  const phi = Math.asinh((a * u) / c);
  return {
    x: D - ((c * c) / a) * 2 * Math.sinh(phi / 2) ** 2,
    beta: Math.tanh(phi),
    gamma: Math.cosh(phi),
    tau: plan.legTau - (c / a) * phi,
    phase: 'decel',
  };
}

/** 出発からの地球の時間 t [s] での船の状態（出発は t = 0、t < 0 は出発前で地球にいる） */
export function tripState(plan: TripPlan, t: number): TripState {
  if (!(t > 0) || plan.legT <= 0) {
    if (plan.legT <= 0 && t > 0) return { x: 0, beta: 0, gamma: 1, tau: t, lag: 0, phase: 'home', leg: null };
    return { x: 0, beta: 0, gamma: 1, tau: Number.isFinite(t) ? t : 0, lag: 0, phase: 'before', leg: null };
  }
  if (t >= plan.totalT) {
    const tau = plan.totalTau + (t - plan.totalT);
    return { x: 0, beta: 0, gamma: 1, tau, lag: plan.totalT - plan.totalTau, phase: 'home', leg: null };
  }
  if (t < plan.legT) {
    const l = legState(plan, t);
    return { x: l.x, beta: l.beta, gamma: l.gamma, tau: l.tau, lag: t - l.tau, phase: l.phase, leg: 'out' };
  }
  const l = legState(plan, t - plan.legT);
  const tau = plan.legTau + l.tau;
  return { x: plan.profile.distanceM - l.x, beta: -l.beta, gamma: l.gamma, tau, lag: t - tau, phase: l.phase, leg: 'back' };
}

/** 赤経・赤緯 [deg]（赤道 J2000）→ 単位ベクトル（赤道 J2000 の直交座標） */
export function raDecToUnit(raDeg: number, decDeg: number): [number, number, number] {
  const ra = (raDeg * Math.PI) / 180;
  const dec = (decDeg * Math.PI) / 180;
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
}

// ── 動く観測者から見た星空（光行差とドップラー効果、ADR 0102 追記） ──

export interface ObserverBoost {
  /** 速度の向き（単位ベクトル） */
  dir: readonly [number, number, number];
  /** β = v/c（0 ≤ β < 1） */
  beta: number;
  /** γ（β が 1 に近いと 1/√(1 − β²) が桁落ちするので別に持つ） */
  gamma: number;
  /** 1 − β（同じ理由で別に持つ） */
  oneMinusBeta: number;
}

/** 速度 β・γ から ObserverBoost を作る（1 − β は γ から桁落ちなしに：1 − β = 1 / (γ² (1 + β))） */
export function observerBoost(dir: readonly [number, number, number], beta: number, gamma: number): ObserverBoost {
  const b = Math.min(Math.abs(beta), 1);
  const l = Math.hypot(dir[0], dir[1], dir[2]);
  const s = beta < 0 ? -1 : 1;
  const n: [number, number, number] = l > 0 ? [(s * dir[0]) / l, (s * dir[1]) / l, (s * dir[2]) / l] : [1, 0, 0];
  const g = Math.max(1, gamma);
  return { dir: n, beta: b, gamma: g, oneMinusBeta: 1 / (g * g * (1 + b)) };
}

/**
 * 観測者の系で見かけの向き dObs（光源の方向、単位ベクトル）に見える光が、星の静止系ではどの向きから来たか（光行差の逆）と、
 * ドップラー因子 D = ν_obs / ν_emit。
 *   cos θ = (cos θ′ − β) / (1 − β cos θ′)、D = 1 / (γ (1 − β cos θ′))（θ′ は観測者の系の光源の方向と速度のなす角、
 *   Rybicki & Lightman (1979) §4.3・式 (4.12)）[ESTABLISHED]。
 * 前方（cos θ′ = 1）は D = √((1 + β)/(1 − β)) で青く、星の静止系の広い範囲が前方へ集まって見える。
 * GLSL（nbodyShaders.ts の lensSkyFragment）と同じ式。1 − β cos θ′ = (1 − β) + β (1 − cos θ′) で桁落ちを避ける
 */
export function restDirectionAndDoppler(dObs: readonly [number, number, number], b: ObserverBoost): { dir: [number, number, number]; doppler: number } {
  const n = b.dir;
  const cp = dObs[0] * n[0] + dObs[1] * n[1] + dObs[2] * n[2];
  const oneMinusCp = Math.max(0, 1 - cp);
  const denom = b.oneMinusBeta + b.beta * oneMinusCp;
  if (b.beta <= 0) return { dir: [dObs[0], dObs[1], dObs[2]], doppler: 1 };
  // cos θ = (cos θ′ − β)/(1 − β cos θ′)、分子 = (1 − β) − (1 − cos θ′)
  const c0 = Math.max(-1, Math.min(1, (b.oneMinusBeta - oneMinusCp) / denom));
  const perp = [dObs[0] - n[0] * cp, dObs[1] - n[1] * cp, dObs[2] - n[2] * cp];
  const pl = Math.hypot(perp[0], perp[1], perp[2]);
  const s0 = Math.sqrt(Math.max(0, 1 - c0 * c0));
  const dir: [number, number, number] =
    pl > 1e-15 ? [n[0] * c0 + (perp[0] / pl) * s0, n[1] * c0 + (perp[1] / pl) * s0, n[2] * c0 + (perp[2] / pl) * s0] : [n[0] * Math.sign(c0), n[1] * Math.sign(c0), n[2] * Math.sign(c0)];
  return { dir, doppler: 1 / (b.gamma * denom) };
}

/**
 * 光行差（restDirectionAndDoppler の逆）：星の静止系で向き dRest にある光源が、動く観測者にどの向きに見えるか。
 *   cos θ′ = (cos θ + β) / (1 + β cos θ)（前方へ寄る）。1 + β cos θ = (1 + cos θ) − (1 − β) cos θ で桁落ちを避ける
 */
export function apparentDirection(dRest: readonly number[], b: ObserverBoost): [number, number, number] {
  const l = Math.hypot(dRest[0], dRest[1], dRest[2]);
  const d = [dRest[0] / l, dRest[1] / l, dRest[2] / l];
  if (b.beta <= 0) return [d[0], d[1], d[2]];
  const n = b.dir;
  const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  const onePlusC = Math.max(0, 1 + c);
  const denom = onePlusC - b.oneMinusBeta * c;
  const cp = Math.max(-1, Math.min(1, (c + b.beta) / Math.max(denom, 1e-300)));
  const perp = [d[0] - n[0] * c, d[1] - n[1] * c, d[2] - n[2] * c];
  const pl = Math.hypot(perp[0], perp[1], perp[2]);
  const sp = Math.sqrt(Math.max(0, 1 - cp * cp));
  if (pl < 1e-15) return [n[0] * Math.sign(cp || 1), n[1] * Math.sign(cp || 1), n[2] * Math.sign(cp || 1)];
  return [n[0] * cp + (perp[0] / pl) * sp, n[1] * cp + (perp[1] / pl) * sp, n[2] * cp + (perp[2] / pl) * sp];
}
