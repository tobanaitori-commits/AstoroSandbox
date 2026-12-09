/**
 * ワームホール・タイムマシン（M. S. Morris, K. S. Thorne & U. Yurtsever, Phys. Rev. Lett. 61, 1446 (1988)）。
 *
 * 単位系：時間 年、長さ 光年（c = 1 ly/yr）。1 次元（口 A と口 B を結ぶ直線）の特殊相対論。
 * 座標系：口 A の静止系（慣性系）。口 A は x = 0 に静止、口 B は最初 x = D（離れた距離）に静止。
 *
 * [ESTABLISHED]（特殊相対論の時計の遅れ = 双子のパラドックス）：
 *   口 B は t ∈ [0, T/2] に速さ β で遠ざかり、t ∈ [T/2, T] に同じ速さで戻る（折り返しは瞬間的とみなす理想化）。
 *   口 B の固有時 τ_B = ∫ dt/γ,  γ = 1/√(1 − β²)。往復後の時計の差 Δτ = T(1 − 1/γ)。
 *
 * [THEORETICAL]（ワームホールの内部での同一視）：
 *   喉は短く内部の幾何は運動で変わらないので、口 A の時刻 t_A と口 B の固有時 τ_B = t_A の事象が喉を通して隣り合う。
 *   口 B（A 系の時刻 t、固有時 τ_B(t)）に入ると、口 A の時刻 τ_B(t) に出てくる。
 *   光の速さで A → B と移動し（D の距離）、B から喉を通って A へ戻ると、出発時刻より
 *     gain(t_A) = t_A − τ_B(t_arr(t_A))
 *   だけ過去に着く。gain ≥ 0 になる最初の t_A が「時間順序の地平面（chronology horizon）」で、以後は閉じた時間的曲線（CTC）ができる。
 *   往復後は gain = Δτ − D なので、Δτ > D ならタイムマシンが成立する（ただし Δτ より前へは戻れない）。
 *   ホーキングの時間順序保護仮説（S. W. Hawking, Phys. Rev. D 46, 603 (1992)）では、地平面付近で真空の量子揺らぎが発散して
 *   それを阻むと予想されている（未解決）。
 */

export interface TimeMachineParams {
  /** 口 B の移動の速さ β = v/c */
  beta: number;
  /** 往復にかかる時間 T [yr]（口 A の静止系） */
  tripYears: number;
  /** 2 つの口の距離 D [ly]（静止時） */
  separationLy: number;
}

export function lorentzFactor(beta: number): number {
  return 1 / Math.sqrt(1 - beta * beta);
}

/** 口 B の位置 x_B(t) [ly] */
export function mouthBPosition(p: TimeMachineParams, t: number): number {
  const T = p.tripYears;
  if (t <= 0 || t >= T) return p.separationLy;
  return p.separationLy + p.beta * (t <= T / 2 ? t : T - t);
}

/** 口 B の時計の読み（固有時）τ_B(t) [yr]。t ≤ 0 では口 A の時計と一致 */
export function mouthBProperTime(p: TimeMachineParams, t: number): number {
  if (t <= 0) return t;
  const T = p.tripYears;
  const gi = 1 / lorentzFactor(p.beta);
  if (t <= T) return t * gi;
  return T * gi + (t - T);
}

/** 口 A の時計 − 口 B の時計（A 系の同時刻）[yr] */
export function mouthClockLag(p: TimeMachineParams, t: number): number {
  return t - mouthBProperTime(p, t);
}

/** 往復後の時計の差 Δτ = T(1 − 1/γ) [yr] */
export function totalClockLag(p: TimeMachineParams): number {
  return p.tripYears * (1 - 1 / lorentzFactor(p.beta));
}

/** 口 B の時計が τ を指す事象（喉の向こうで口 A の時刻 τ とつながる事象）{t, x} */
export function mouthBEventAtProperTime(p: TimeMachineParams, tau: number): { t: number; x: number } {
  const T = p.tripYears;
  const g = lorentzFactor(p.beta);
  let t: number;
  if (tau <= 0) t = tau;
  else if (tau <= T / g) t = tau * g;
  else t = tau + T * (1 - 1 / g);
  return { t, x: mouthBPosition(p, t) };
}

/** 時刻 t_A に口 A を出た光が口 B に着く時刻 [yr]（口 B の世界線は折れ線なので区間ごとに解く） */
export function lightArrivalAtMouthB(p: TimeMachineParams, tA: number): number {
  const T = p.tripYears;
  const D = p.separationLy;
  const b = p.beta;
  // 区間 [t0, t1] で x = x0 + v (t − t0)
  const segments: [number, number, number, number][] = [
    [-Infinity, 0, D, 0],
    [0, T / 2, D, b],
    [T / 2, T, D + (b * T) / 2, -b],
    [T, Infinity, D, 0],
  ];
  for (const [t0, t1, x0, v] of segments) {
    const ref = Number.isFinite(t0) ? t0 : 0;
    const t = (tA + x0 - v * ref) / (1 - v);
    if (t >= t0 - 1e-12 && t <= t1 + 1e-12 && t >= tA) return t;
  }
  return tA + D;
}

/** 光速で A → B、喉で B → A と一周したとき、出発より何年過去に戻るか（負なら未来に着く）[yr] */
export function loopTimeGain(p: TimeMachineParams, tA: number): number {
  return tA - mouthBProperTime(p, lightArrivalAtMouthB(p, tA));
}

/** 時間順序の地平面：gain = 0 になる最初の口 A の時刻 [yr]。成立しなければ null */
export function chronologyHorizonYears(p: TimeMachineParams): number | null {
  if (!(totalClockLag(p) > p.separationLy)) return null;
  const t0 = 0;
  const t1 = p.tripYears + p.separationLy;
  const n = 4000;
  let prevT = t0;
  let prevG = loopTimeGain(p, t0);
  for (let i = 1; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const g = loopTimeGain(p, t);
    if (prevG < 0 && g >= 0) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 80; k++) {
        const mid = 0.5 * (lo + hi);
        if (loopTimeGain(p, mid) < 0) lo = mid;
        else hi = mid;
      }
      return 0.5 * (lo + hi);
    }
    prevT = t;
    prevG = g;
  }
  return null;
}

/** タイムマシン（CTC）ができるか：Δτ > D */
export function timeMachineForms(p: TimeMachineParams): boolean {
  return chronologyHorizonYears(p) !== null;
}
