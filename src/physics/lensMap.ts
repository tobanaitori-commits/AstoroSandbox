/**
 * Mode C 用：シュワルツシルト重力レンズ写像の事前計算 LUT と、その逆写像（像の方向）ソルバー。
 *
 * 単位系：R_s = 1, c = 1。座標系：BH 中心のシュワルツシルト座標、光線の軌道面内の極座標 (u = 1/r, φ)。
 * φ = 0 が観測者の方向（BH から見て）。
 *
 * LUT の定義：
 *   半径 ro の静止観測者が、BH 方向から角 α で放った光線（逆追跡）について、
 *   軌道面内の角度 φ = ψ における u(α, ψ) = 1/r を格納する（Binet 方程式の RK4 積分、
 *   schwarzschildPhoton.ts と同じ式。出典: MTW §25.6 / Chandrasekhar §20）。
 *     - 地平面に到達済み（捕獲）→ u = 1
 *     - 無限遠へ脱出済み → u = 0
 *   行（y）: s ∈ [0, 1], α = π s²（BH 近傍の小さな α に分解能を集中させる非一様サンプリング）
 *   列（x）: ψ ∈ [0, π]
 *
 * 逆写像：光源が BH から見て (r_s, ψ) にあるとき、u(α, ψ) = 1/r_s となる α を二分法で求める。
 * これは「主像（primary image）」のみを返す。二次像（反対側を回る光線, ψ' = 2π − ψ）や
 * より高次の像は扱わない。これが Mode C の本質的な制約（ADR 0001 参照）。[APPROXIMATION]
 */

export const LENS_LUT_ALPHA_SAMPLES = 256;
export const LENS_LUT_PSI_SAMPLES = 256;

export interface LensLut {
  /** 観測者の半径 [R_s] */
  ro: number;
  nS: number;
  nPsi: number;
  /** row-major: data[i * nPsi + j] = u(α_i, ψ_j) */
  data: Float32Array;
}

const rhs = (u: number) => -u + 1.5 * u * u;

export function alphaFromS(s: number): number {
  return Math.PI * s * s;
}

export function buildLensLut(
  ro: number,
  nS: number = LENS_LUT_ALPHA_SAMPLES,
  nPsi: number = LENS_LUT_PSI_SAMPLES,
  subSteps = 8,
): LensLut {
  const data = new Float32Array(nS * nPsi);
  const dPsi = Math.PI / (nPsi - 1);
  const h = dPsi / subSteps;
  const u0 = 1 / ro;

  for (let i = 0; i < nS; i++) {
    const alpha = Math.min(Math.max(alphaFromS(i / (nS - 1)), 1e-6), Math.PI - 1e-6);
    let u = u0;
    let w = u0 * Math.sqrt(1 - u0) * (Math.cos(alpha) / Math.sin(alpha));
    let state: 0 | 1 | 2 = 0; // 0: 飛行中, 1: 捕獲, 2: 脱出
    const row = i * nPsi;
    data[row] = u0;
    for (let j = 1; j < nPsi; j++) {
      if (state === 0) {
        for (let k = 0; k < subSteps; k++) {
          const k1u = w;
          const k1w = rhs(u);
          const k2u = w + 0.5 * h * k1w;
          const k2w = rhs(u + 0.5 * h * k1u);
          const k3u = w + 0.5 * h * k2w;
          const k3w = rhs(u + 0.5 * h * k2u);
          const k4u = w + h * k3w;
          const k4w = rhs(u + h * k3u);
          u += (h / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
          w += (h / 6) * (k1w + 2 * k2w + 2 * k3w + k4w);
          if (u >= 1) {
            state = 1;
            break;
          }
          if (u <= 0) {
            state = 2;
            break;
          }
        }
      }
      data[row + j] = state === 1 ? 1 : state === 2 ? 0 : u;
    }
  }
  return { ro, nS, nPsi, data };
}

/** LUT の双線形補間（GLSL 側 lensSampleU() と同一の実装） */
export function sampleLut(lut: LensLut, s: number, psi: number): number {
  const x = Math.min(Math.max(psi / Math.PI, 0), 1) * (lut.nPsi - 1);
  const y = Math.min(Math.max(s, 0), 1) * (lut.nS - 1);
  const x0 = Math.min(Math.floor(x), lut.nPsi - 2);
  const y0 = Math.min(Math.floor(y), lut.nS - 2);
  const fx = x - x0;
  const fy = y - y0;
  const d = lut.data;
  const n = lut.nPsi;
  const a = d[y0 * n + x0] * (1 - fx) + d[y0 * n + x0 + 1] * fx;
  const b = d[(y0 + 1) * n + x0] * (1 - fx) + d[(y0 + 1) * n + x0 + 1] * fx;
  return a * (1 - fy) + b * fy;
}

export const LENS_BISECTION_ITERATIONS = 24;

/**
 * 主像の射出角 α [rad]（観測者から見た BH 方向と像の方向のなす角）を返す。
 * 解の区間が見つからない場合 null。
 */
export function solveImageAngle(lut: LensLut, rs: number, psi: number): number | null {
  const target = 1 / rs;
  let lo = 0;
  let hi = 1;
  if (sampleLut(lut, lo, psi) - target < 0 || sampleLut(lut, hi, psi) - target > 0) return null;
  for (let k = 0; k < LENS_BISECTION_ITERATIONS; k++) {
    const mid = 0.5 * (lo + hi);
    if (sampleLut(lut, mid, psi) > target) lo = mid;
    else hi = mid;
  }
  return alphaFromS(0.5 * (lo + hi));
}
