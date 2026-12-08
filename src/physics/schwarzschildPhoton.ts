/**
 * シュワルツシルト時空における光子（null 測地線）の軌道。
 *
 * 単位系：R_s = 2GM/c² = 1, c = 1（SPEC §7）。したがって M = GM/c² = 1/2。
 * 座標系：シュワルツシルト座標 (t, r, θ, φ)。軌道は赤道面 θ = π/2 に取る（球対称性より一般性を失わない）。
 *
 * 軌道方程式（Binet 形式, u = 1/r）:
 *     d²u/dφ² + u = 3 M u²  →  (M = 1/2)  u″ = −u + 1.5 u²
 *   第一積分: (du/dφ)² = 1/b² − u²(1 − u)   （b = L/E: 衝突パラメータ）
 *   出典: C. W. Misner, K. S. Thorne, J. A. Wheeler, "Gravitation" (1973) §25.6;
 *         S. Chandrasekhar, "The Mathematical Theory of Black Holes" (1983) §20;
 *         R. M. Wald, "General Relativity" (1984) §6.3.
 *
 * 静止観測者が測る射出角 α（BH 中心方向から測る）と b の関係:
 *     sin α = (b / r) √(1 − 1/r)
 *   出典: MTW §25.6（局所静止系での光線の方向）, Chandrasekhar §20 も参照。
 *   これと第一積分から du/dφ = u √(1 − u) · cot α （α < π/2 で内向き = u 増加）。
 *
 * これらの関係は Phase 0 ではシュワルツシルト座標（地平面の外側のみ有効）で扱う。
 * 地平面を貫通する Painlevé–Gullstrand 座標での実装は Phase 1 の範囲。
 */

/** 光子球の半径 r = 3M = 1.5 R_s（MTW §25.6） */
export const PHOTON_SPHERE_RADIUS = 1.5;

/** BH の影の臨界衝突パラメータ b_c = 3√3 M = 3√3/2 R_s（MTW §25.6） */
export const CRITICAL_IMPACT_PARAMETER = (3 * Math.sqrt(3)) / 2;

/** 静止観測者 (半径 r) の射出角 α [rad, BH 方向から] → 衝突パラメータ b [R_s] */
export function impactParameterFromEmissionAngle(r: number, alpha: number): number {
  return (r * Math.sin(alpha)) / Math.sqrt(1 - 1 / r);
}

/** 衝突パラメータ b → 射出角 α（内向き分岐、α ∈ [0, π/2]） */
export function emissionAngleFromImpactParameter(r: number, b: number): number {
  const s = (b / r) * Math.sqrt(1 - 1 / r);
  return Math.asin(Math.min(1, s));
}

/**
 * 円軌道（時間的測地線）の座標角速度 Ω = dφ/dt = √(M / r³)。
 * シュワルツシルト座標時 t に対してはケプラーの第3法則と同形になる（厳密）。
 * 出典: MTW §25.5 / J. B. Hartle, "Gravity" (2003) §9.3。
 * 単位: R_s = 1, c = 1 → Ω [c / R_s], M = 1/2。
 */
export function circularOrbitAngularVelocity(r: number): number {
  return Math.sqrt(0.5 / (r * r * r));
}

export type PhotonFate = 'captured' | 'escaped';

export interface PhotonOrbitResult {
  fate: PhotonFate;
  /** 観測者から脱出（u → 0）または捕獲（u → 1）までに掃いた角度 φ [rad] */
  deltaPhi: number;
  /** 軌道上の最小半径 [R_s] */
  rMin: number;
  /** options.samplePhi を指定した場合、その φ での半径（到達しなければ undefined） */
  rAtSample?: number;
}

export interface PhotonOrbitOptions {
  /** 積分刻み dφ [rad]（RK4） */
  dPhi?: number;
  /** これを超えて周回したら捕獲扱い（光子球付近の多重周回の打ち切り） */
  maxPhi?: number;
  samplePhi?: number;
}

/** Binet 方程式の右辺: (u, w = du/dφ) → (w, −u + 1.5u²) */
function rhs(u: number): number {
  return -u + 1.5 * u * u;
}

/**
 * 半径 ro の静止観測者から射出角 alpha で放った光線を、Binet 方程式で RK4 積分する（CPU, float64）。
 * u ≥ 1 で地平面到達（捕獲）、u ≤ 0 で無限遠へ脱出。
 */
export function integratePhotonOrbit(
  ro: number,
  alpha: number,
  options: PhotonOrbitOptions = {},
): PhotonOrbitResult {
  const h = options.dPhi ?? 1e-3;
  const maxPhi = options.maxPhi ?? 8 * Math.PI;
  const a = Math.min(Math.max(alpha, 1e-9), Math.PI - 1e-9);
  let u = 1 / ro;
  let w = u * Math.sqrt(1 - u) * (Math.cos(a) / Math.sin(a));
  let phi = 0;
  let uMax = u;
  let rAtSample: number | undefined;
  const sample = options.samplePhi;

  while (phi < maxPhi) {
    const step = sample !== undefined && rAtSample === undefined && phi < sample && phi + h > sample ? sample - phi : h;
    // RK4（2階常微分方程式を 1 階連立に）
    const k1u = w;
    const k1w = rhs(u);
    const k2u = w + 0.5 * step * k1w;
    const k2w = rhs(u + 0.5 * step * k1u);
    const k3u = w + 0.5 * step * k2w;
    const k3w = rhs(u + 0.5 * step * k2u);
    const k4u = w + step * k3w;
    const k4w = rhs(u + step * k3u);
    const uNext = u + (step / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
    const wNext = w + (step / 6) * (k1w + 2 * k2w + 2 * k3w + k4w);

    if (uNext <= 0) {
      // 線形補間で u = 0 となる φ を求める
      const frac = u / (u - uNext);
      return { fate: 'escaped', deltaPhi: phi + frac * step, rMin: 1 / uMax, rAtSample };
    }
    if (uNext >= 1) {
      return { fate: 'captured', deltaPhi: phi + step, rMin: 1, rAtSample };
    }
    u = uNext;
    w = wNext;
    phi += step;
    if (u > uMax) uMax = u;
    if (sample !== undefined && rAtSample === undefined && Math.abs(phi - sample) < 1e-12) {
      rAtSample = 1 / u;
    }
  }
  return { fate: 'captured', deltaPhi: phi, rMin: 1 / uMax, rAtSample };
}
