/**
 * 遅延時刻（光の到達時間）の共通ユーティリティ（SPEC §1.2 軸 2, §11 Milestone 4A）。
 *
 * 単位系：呼び出し側が長さ・時間・速さを矛盾なく選ぶ（SI でも、ly・年・c = 1 でもよい）。
 * 座標系：平坦な時空の慣性系。位置は 3 次元デカルト座標。重力による遅れ（シャピロ遅延）は含まない。
 *
 * 出典：
 *   - 遅延時刻の方程式 |x_src(t_e) − x_obs| = c (t_obs − t_e)：J. D. Jackson, Classical Electrodynamics, §14.1
 *   - 光エコーの幾何（等遅延面は回転放物面）：P. Couderc (1939), Ann. d'Astrophys. 2, 271
 */
import type { Float64Vec3 } from './floatingOrigin';

/** 静止した光源：t_emit = t_obs − d / c */
export function retardedTimeStatic(tObs: number, distance: number, speed: number): number {
  return tObs - distance / speed;
}

/**
 * 動く光源の遅延時刻方程式 t_e = t_obs − |x_src(t_e) − x_obs| / c を解く。
 *
 * f(t) = |x_src(t) − x_obs| − c (t_obs − t) は、光源が光より遅ければ単調増加なので解はただ 1 つ。
 * 下限を倍々に広げて符号の変わる区間を作り、Illinois 法（挟み撃ち法の改良）で縮める。
 * 解けない場合（非有限な入力、区間が作れない）は NaN。
 */
export function solveRetardedTime(
  tObs: number,
  obsPos: Float64Vec3,
  emitterPosAt: (t: number) => Float64Vec3,
  speed: number,
  maxIter = 128,
): number {
  if (!(speed > 0) || !Number.isFinite(tObs)) return Number.NaN;
  const f = (t: number): number => {
    const p = emitterPosAt(t);
    return Math.hypot(p[0] - obsPos[0], p[1] - obsPos[1], p[2] - obsPos[2]) - speed * (tObs - t);
  };

  let hi = tObs;
  let fHi = f(hi);
  if (!Number.isFinite(fHi)) return Number.NaN;
  if (fHi === 0) return hi;

  // f(t_obs) = 現在の距離 > 0。f ≤ 0 になる過去を探す
  let step = fHi / speed;
  let lo = tObs - step;
  let fLo = f(lo);
  for (let i = 0; fLo > 0 && i < 200; i++) {
    hi = lo;
    fHi = fLo;
    step *= 2;
    lo -= step;
    fLo = f(lo);
  }
  if (!Number.isFinite(fLo) || fLo > 0) return Number.NaN;
  if (fLo === 0) return lo;

  let side = 0;
  let t = lo;
  for (let i = 0; i < maxIter; i++) {
    t = hi - (fHi * (hi - lo)) / (fHi - fLo);
    if (!(t > lo && t < hi)) t = 0.5 * (lo + hi);
    const ft = f(t);
    if (!Number.isFinite(ft)) return Number.NaN;
    if (Math.abs(ft) <= 1e-13 * speed * Math.max(1, tObs - t)) return t;
    if (ft < 0) {
      lo = t;
      fLo = ft;
      if (side === -1) fHi /= 2;
      side = -1;
    } else {
      hi = t;
      fHi = ft;
      if (side === 1) fLo /= 2;
      side = 1;
    }
    if (hi - lo <= 4 * Number.EPSILON * Math.max(1, Math.abs(t))) return t;
  }
  return t;
}

/**
 * 光源から距離 r の点が散乱・再放射した光は、直接光より Δt = (r / c)(1 − cos θ) 遅れて届く。
 * θ は「光源 → その点」と「光源 → 観測者」のなす角（観測者は十分遠方）。
 * 手前（cos θ > 0）が先に光り、反対側（cos θ < 0）は大きく遅れる。
 */
export function lightEchoRingDelay(radius: number, cosTheta: number, c: number): number {
  return (radius / c) * (1 - Math.min(1, Math.max(-1, cosTheta)));
}

/**
 * 平面状のダスト層にできる光エコーの見かけの半径 ρ(t) = √(2 c t d + (c t)²)。
 * 層は視線に垂直で、光源から観測者の側へ距離 d（光源と観測者の間）にある。
 * t は直接の閃光が観測者に届いてからの時間。
 */
export function planarLightEchoRadius(tSinceFlash: number, sheetDistance: number, c: number): number {
  if (!(tSinceFlash > 0)) return 0;
  const ct = c * tSinceFlash;
  return Math.sqrt(2 * ct * sheetDistance + ct * ct);
}

/**
 * 見かけの膨張速度 dρ/dt = c (d + c t) / ρ。d > 0 なら常に c より大きい（見かけの超光速）。
 * 何かが光より速く動くのではなく、別々の点が順に照らされて見える。t ≤ 0 では未定義（NaN）。
 */
export function planarLightEchoSpeed(tSinceFlash: number, sheetDistance: number, c: number): number {
  const rho = planarLightEchoRadius(tSinceFlash, sheetDistance, c);
  return rho > 0 ? (c * (sheetDistance + c * tSinceFlash)) / rho : Number.NaN;
}

/**
 * 光の到達時間の補正（光時間、ADR 0042）：観測者 obs に今届いている光が出た時の位置。等速の 1 次近似 x − v τ、
 * τ = |x − v τ − obs| / c を 2 回の代入で解く（v/c ≲ 10⁻⁴ なら誤差は τ (v/c)² 程度）[ESTABLISHED：1 次の光時間の補正]
 */
export function lightTimePosition(x: readonly number[], v: readonly number[], obs: readonly number[], c: number): Float64Vec3 {
  let tau = Math.hypot(x[0] - obs[0], x[1] - obs[1], x[2] - obs[2]) / c;
  for (let k = 0; k < 2; k++) {
    const px = x[0] - v[0] * tau - obs[0];
    const py = x[1] - v[1] * tau - obs[1];
    const pz = x[2] - v[2] * tau - obs[2];
    tau = Math.hypot(px, py, pz) / c;
  }
  return [x[0] - v[0] * tau, x[1] - v[1] * tau, x[2] - v[2] * tau];
}

/**
 * 観測者の速度 v による光行差（1 次、Bradley）：見かけの向き u' = u + β − (u·β) u（正規化）、β = v / c。
 * 向きは進む向き（向点）へ β sin θ だけ寄る（地球の公転で最大 20.5″）[ESTABLISHED]
 */
export function aberrate(u: readonly number[], v: readonly number[], c: number): Float64Vec3 {
  const l = Math.hypot(u[0], u[1], u[2]);
  const n = [u[0] / l, u[1] / l, u[2] / l];
  const b = [v[0] / c, v[1] / c, v[2] / c];
  const ub = n[0] * b[0] + n[1] * b[1] + n[2] * b[2];
  const w = [n[0] + b[0] - ub * n[0], n[1] + b[1] - ub * n[1], n[2] + b[2] - ub * n[2]];
  const wl = Math.hypot(w[0], w[1], w[2]);
  return [w[0] / wl, w[1] / wl, w[2] / wl];
}

/**
 * 光行差をカメラの向きの回転で表す：視線 fwd を向点と反対へ β⊥ だけ傾ける（fwd − (β − (fwd·β) fwd)）。中央の天体が
 * 向点の側へ β sin θ ずれて見える。視野の中の差（β (sin θ₁ − sin θ₂)）は画素より十分小さい [APPROXIMATION]
 */
export function aberrationCameraForward(fwd: readonly number[], v: readonly number[], c: number): Float64Vec3 {
  const l = Math.hypot(fwd[0], fwd[1], fwd[2]);
  const n = [fwd[0] / l, fwd[1] / l, fwd[2] / l];
  const b = [v[0] / c, v[1] / c, v[2] / c];
  const nb = n[0] * b[0] + n[1] * b[1] + n[2] * b[2];
  const w = [n[0] - (b[0] - nb * n[0]), n[1] - (b[1] - nb * n[1]), n[2] - (b[2] - nb * n[2])];
  const wl = Math.hypot(w[0], w[1], w[2]);
  return [(w[0] / wl) * l, (w[1] / wl) * l, (w[2] / wl) * l];
}
