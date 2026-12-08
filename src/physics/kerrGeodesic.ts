/**
 * Kerr–Schild デカルト座標での null 測地線の逆追跡（CPU float64 参照実装, Milestone 2A）。
 * GPU レイトレーサー（src/render/raytracer/kerrRaytracer.ts の kerrDeriv）はこの kerrRayDerivatives と同じ式を使う。
 *
 * 単位系：G = c = M = 1（ADR 0006）。座標系：KS デカルト (t, x, y, z)、スピン軸 +y（式は src/physics/kerr.ts 冒頭）。
 *
 * ── ハミルトン形式（MTW §25.6 の一般形、逆計量 g^μν = η^μν − 2H l^μ l^ν）─────────────────────
 * 状態：位置 x^i と「過去向き」の共変運動量 P_μ = −p_μ（p は観測者に届く未来向きの光子の運動量）。
 *   逆追跡のアフィンパラメータ λ に対して (x(λ), P(λ)) は通常のハミルトン方程式に従う（2𝓗 は P について 2 次なので、
 *   p → −P, λ → −λ の置換で同じ光線を逆向きにたどる）。P_t = E（無限遠の静止観測者が測る光子エネルギー E_∞）は保存。
 *   2𝓗 = g^μν P_μ P_ν = −E² + |P|² − 2H σ²,   σ = l^μ P_μ = −E + l_i P_i
 *   dx^i/dλ = ∂𝓗/∂P_i = P_i − 2Hσ l_i
 *   dt/dλ   = ∂𝓗/∂P_t = −E + 2Hσ            （逆追跡なので負：座標時を遡る）
 *   dP_i/dλ = −∂𝓗/∂x^i = σ² ∂_i H + 2Hσ (∂_i l_j) P_j
 * 解析微分（D = r⁴ + χ²y², S = r² + χ²）：
 *   ∂r/∂x = H x,  ∂r/∂y = H y S/r²,  ∂r/∂z = H z
 *   ∂_i H = r²(3χ²y² − r⁴)/D² · ∂_i r − δ_iy 2χ² r³ y/D²
 *   (∂_i l_j) P_j = (∂_i r) A + B_i
 *     A = (x P_x + z P_z)/S − 2r (l_x P_x + l_z P_z)/S − y P_y / r²
 *     B = ((r P_x + χ P_z)/S, P_y/r, (r P_z − χ P_x)/S)
 *   （導出：l_x = (rx − χz)/S, l_z = (rz + χx)/S, l_y = y/r を r(x) を通して微分。ADR 0006 §4）
 *
 * ── 保存量（テストで相対誤差 < 1e-6 を確認）──────────────────────────────────────
 *   E = P_t（状態から null 条件で復元した値と比較）
 *   L = p(ξ_φ) = p_x z − p_z x（+y 周りの角運動量。BL の L_z に相当）
 *   Q = p_θ² + cos²θ (L²/sin²θ − χ²E²)、p_θ = (cos θ/sin θ)(x p_x + z p_z) − r sin θ p_y（Carter 1968）
 *   K = Q + (L − χE)² ≥ 0
 *
 * 光線の運命（逆追跡）：E > 0 で無限遠へ脱出 → 星空。地平面へ漸近する光線は、内向き KS 座標では過去地平面へ近づくにつれ
 *   |P| が発散する（順方向には無限の赤方偏移＝白色穴/崩壊天体の表面に相当）→ 捕獲（暗黒）として扱う（Phase 1 の PG と同じ扱い）。
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import {
  horizonRadius,
  kerrLowerIndex,
  kerrSchildH,
  kerrSchildNullCovector,
  kerrSchildRadius,
  photonOrbitRadius,
  type KerrTetrad,
} from './kerr';

export interface KerrDerivative {
  dx: Float64Vec3;
  dP: Float64Vec3;
  /** dt/dλ（逆追跡なので通常は負） */
  dt: number;
}

/** ハミルトン方程式の右辺（GLSL の kerrDeriv と同一式） */
export function kerrRayDerivatives(chi: number, x: Float64Vec3, P: Float64Vec3, E: number): KerrDerivative {
  const a = chi;
  const a2 = a * a;
  const r = kerrSchildRadius(x, chi);
  const r2 = r * r;
  const S = r2 + a2;
  const D = r2 * r2 + a2 * x[1] * x[1];
  const H = (r2 * r) / D;
  const lx = (r * x[0] - a * x[2]) / S;
  const ly = x[1] / r;
  const lz = (r * x[2] + a * x[0]) / S;
  const lP = lx * P[0] + ly * P[1] + lz * P[2];
  const sig = -E + lP;
  const k = 2 * H * sig;
  // ∂r/∂x^i
  const drx = H * x[0];
  const dry = (H * x[1] * S) / r2;
  const drz = H * x[2];
  // ∂H/∂x^i
  const dHdr = (r2 * (3 * a2 * x[1] * x[1] - r2 * r2)) / (D * D);
  const dHyExplicit = (-2 * a2 * r2 * r * x[1]) / (D * D);
  // (∂_i l_j) P_j = (∂_i r) A + B_i
  const A = (x[0] * P[0] + x[2] * P[2]) / S - (2 * r * (lx * P[0] + lz * P[2])) / S - (x[1] * P[1]) / r2;
  const Bx = (r * P[0] + a * P[2]) / S;
  const By = P[1] / r;
  const Bz = (r * P[2] - a * P[0]) / S;
  const s2 = sig * sig;
  return {
    dx: [P[0] - k * lx, P[1] - k * ly, P[2] - k * lz],
    dP: [
      s2 * dHdr * drx + k * (drx * A + Bx),
      s2 * (dHdr * dry + dHyExplicit) + k * (dry * A + By),
      s2 * dHdr * drz + k * (drz * A + Bz),
    ],
    dt: -E + k,
  };
}

/** g^μν P_μ P_ν（P_t = E） */
export function kerrHamiltonian(chi: number, x: Float64Vec3, P: Float64Vec3, E: number): number {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const sig = -E + l[1] * P[0] + l[2] * P[1] + l[3] * P[2];
  return -E * E + P[0] * P[0] + P[1] * P[1] + P[2] * P[2] - 2 * H * sig * sig;
}

/** null 条件の相対誤差 g^μν P_μ P_ν / (E² + |P|²) */
export function kerrConstraintError(chi: number, x: Float64Vec3, P: Float64Vec3, E: number): number {
  return kerrHamiltonian(chi, x, P, E) / (E * E + P[0] * P[0] + P[1] * P[1] + P[2] * P[2]);
}

/**
 * 状態 (x, P) から null 条件で復元した E（= P_t）：(1 + 2H)E² − 4H s E − (|P|² − 2H s²) = 0、s = l_i P_i。
 *   E = [2H s + √((1 + 2H)|P|² − 2H s²)] / (1 + 2H)（未来向き光子の大きい根）
 */
export function kerrEnergyFromNull(chi: number, x: Float64Vec3, P: Float64Vec3): number {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const s = l[1] * P[0] + l[2] * P[1] + l[3] * P[2];
  const p2 = P[0] * P[0] + P[1] * P[1] + P[2] * P[2];
  return (2 * H * s + Math.sqrt(Math.max(0, (1 + 2 * H) * p2 - 2 * H * s * s))) / (1 + 2 * H);
}

/**
 * 逆追跡の方向 n（単位ベクトル、λ が増える向きの座標上の進行方向）と E から null 条件を満たす P = λ n を作る：
 *   λ²(1 − 2H (l·n)²) + λ (4H E l·n) − E²(1 + 2H) = 0 の正根。
 */
export function kerrNullCovector(chi: number, x: Float64Vec3, n: Float64Vec3, E = 1): Float64Vec3 {
  const len = Math.hypot(n[0], n[1], n[2]);
  const d: Float64Vec3 = [n[0] / len, n[1] / len, n[2] / len];
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const ln = l[1] * d[0] + l[2] * d[1] + l[3] * d[2];
  const qa = 1 - 2 * H * ln * ln;
  const qb = 4 * H * E * ln;
  const qc = -E * E * (1 + 2 * H);
  const disc = Math.sqrt(qb * qb - 4 * qa * qc);
  // 正根（桁落ちしない形）
  const lam = qb >= 0 ? (2 * -qc) / (qb + disc) : (-qb + disc) / (2 * qa);
  return [lam * d[0], lam * d[1], lam * d[2]];
}

/**
 * 座標上の「速度」方向 d（dx/dλ ∝ d, 単位ベクトル）から null の P を作る（PG 光線との比較・初期条件用）。
 *   P = μ d + 2Hσ l,  σ = (μ (l·d) − E)/(1 − 2H) を null 条件へ代入すると
 *   μ² (1 + 2H(l·d)²/(1 − 2H)) = E²/(1 − 2H)  ⇒  μ = E / √(1 − 2H(1 − (l·d)²))
 * （|l| = 1 を使用。1 − 2H = 0 となるエルゴ面上の点では使えない）
 */
export function kerrNullCovectorFromVelocity(chi: number, x: Float64Vec3, d0: Float64Vec3, E = 1): Float64Vec3 {
  const len = Math.hypot(d0[0], d0[1], d0[2]);
  const d: Float64Vec3 = [d0[0] / len, d0[1] / len, d0[2] / len];
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const ld = l[1] * d[0] + l[2] * d[1] + l[3] * d[2];
  const mu = E / Math.sqrt(1 - 2 * H * (1 - ld * ld));
  const k = (2 * H * (mu * ld - E)) / (1 - 2 * H);
  return [mu * d[0] + k * l[1], mu * d[1] + k * l[2], mu * d[2] + k * l[3]];
}

export interface KerrConstants {
  /** E = P_t = −p_t（無限遠の静止観測者が測るエネルギー） */
  E: number;
  /** L = p(ξ_φ) = p_x z − p_z x（+y 周り。BL の L_z） */
  Lz: number;
  /** カーター定数 Q */
  Q: number;
  /** K = Q + (L − χE)² */
  K: number;
  /** sin θ（極軸の近傍では Q の評価を避けるための目安） */
  sinTheta: number;
}

/** 状態から保存量を計算（P は過去向き共変運動量 = −p。いずれも p について偶関数か、符号を戻して評価） */
export function kerrConstantsOfMotion(chi: number, x: Float64Vec3, P: Float64Vec3, E: number): KerrConstants {
  const px = -P[0];
  const py = -P[1];
  const pz = -P[2];
  const Lz = px * x[2] - pz * x[0];
  const r = kerrSchildRadius(x, chi);
  const cos = r > 0 ? x[1] / r : 0;
  const sin2 = (x[0] * x[0] + x[2] * x[2]) / (r * r + chi * chi);
  const sin = Math.sqrt(Math.max(sin2, 0));
  let Q = 0;
  if (sin > 1e-12) {
    const pth = (cos / sin) * (x[0] * px + x[2] * pz) - r * sin * py;
    Q = pth * pth + cos * cos * ((Lz * Lz) / sin2 - chi * chi * E * E);
  }
  return { E, Lz, Q, K: Q + (Lz - chi * E) ** 2, sinTheta: sin };
}

/**
 * 観測者テトラッドと観測者系の「光源の方向」dir（テトラッドの x, y, z ラベル）から、
 * 光子の未来向き運動量 p^μ = E_obs (u − dir^i e_i)（E_obs = energy）を作り、過去向き共変運動量 P = −p_μ に変換する。
 * E = P_t = E_∞、gObs = E_obs / E_∞（無限遠の静止光源＝星に対する周波数比）。GPU は lowered tetrad で同じ計算をする。
 */
export function kerrPhotonFromTetrad(
  chi: number,
  x: Float64Vec3,
  t: KerrTetrad,
  dir: Float64Vec3,
  energy = 1,
): { P: Float64Vec3; E: number; gObs: number } {
  const p: [number, number, number, number] = [0, 0, 0, 0];
  for (let m = 0; m < 4; m++) p[m] = energy * (t.u[m] - dir[0] * t.e[0][m] - dir[1] * t.e[1][m] - dir[2] * t.e[2][m]);
  const pl = kerrLowerIndex(x, chi, p);
  const E = -pl[0];
  return { P: [-pl[1], -pl[2], -pl[3]], E, gObs: energy / Math.max(E, 1e-9) };
}

export interface KerrGeodesicOptions {
  /** 刻み：|Δx| ≈ stepScale · max(r − 0.6 r_+, 0.12)（地平面の 1.2 M 以内ではさらに縮小） */
  stepScale?: number;
  maxSteps?: number;
  escapeRadius?: number;
  /** P0 を直接与える場合の E（= P_t）。既定 1 */
  energy?: number;
  /** 捕獲判定の半径の余裕：r < r_+ + captureMargin（既定 kerrCaptureMargin(χ)） */
  captureMargin?: number;
  tetrad?: KerrTetrad;
  localDirection?: Float64Vec3;
}

export interface KerrGeodesicResult {
  fate: 'captured' | 'escaped';
  /** 最終の座標上の進行方向（脱出時は星空を引く方向） */
  finalDirection: Float64Vec3;
  rMin: number;
  sweptAngle: number;
  /** 逆追跡で遡った KS 座標時 Δt [r_g/c] */
  coordinateTimeBack: number;
  maxConstraintError: number;
  /** 状態から null 条件で復元した E の最大相対誤差 */
  maxEnergyError: number;
  maxLzError: number;
  /** K = Q + (L − χE)² の最大相対誤差 */
  maxCarterKError: number;
  /** Q の最大相対誤差（|Q₀| が小さい赤道面の光線では意味を持たない） */
  maxCarterQError: number;
  E: number;
  Lz: number;
  Q: number;
  K: number;
  gObs: number;
  steps: number;
}

/**
 * 捕獲判定の余裕 ½(r_ph,pro − r_+)（GLSL の uCaptureRadius と同一）。
 * 無限遠へ逃げる光線の近点は、順行赤道光子軌道 r_ph,pro（球面光子軌道の最内）より内側に入れない（Teo 2003）。
 * したがって r < r_+ + ½(r_ph,pro − r_+) に達した光線は必ず地平面側へ落ちる（逆追跡では過去地平面へ漸近）。
 * 内向き KS 座標ではこの漸近の間に φ̃ が無限に巻き付き、地平面ぎりぎりまで追うとステップ数が爆発するため早めに打ち切る。
 * χ = 0：0.5 M（r < 2.5 M）、χ = 0.998：0.0057 M（r < 1.069 M）。
 */
export function kerrCaptureMargin(chi: number): number {
  return 0.5 * (photonOrbitRadius(chi, true) - horizonRadius(chi));
}

/**
 * |P|² がこの倍数 × max(E², 1) を超えたら過去地平面へ漸近したとみなす（GLSL と同一）。
 * 内向き KS では地平面近傍を回る光子の P_r ≈ [(r² + χ²)E − χL]/Δ が大きくなる：χ = 0.998 の順行光子軌道（r = 1.0746,
 * Δ ≈ 0.0016）で |P| ≈ 27。PG の 625（|P| = 25）では誤って捕獲と判定するため、10⁴（|P| = 100）とする。
 */
export const KERR_P_BLOWUP_FACTOR = 1e4;

/**
 * RK4 で逆追跡。P0 を与えた場合は E = options.energy（既定 1）とみなす（null 条件は呼び出し側で満たすこと：kerrNullCovector）。
 * P0 = null の場合は options.tetrad と options.localDirection から (P, E) を作る。
 */
export function integrateKerrNullGeodesic(
  chi: number,
  x0: Float64Vec3,
  P0: Float64Vec3 | null,
  options: KerrGeodesicOptions = {},
): KerrGeodesicResult {
  const stepScale = options.stepScale ?? 0.01;
  const maxSteps = options.maxSteps ?? 400_000;
  let x: Float64Vec3 = [...x0];
  let P: Float64Vec3;
  let E = options.energy ?? 1;
  let gObs = 1;
  if (P0) {
    P = [...P0];
  } else {
    if (!options.tetrad || !options.localDirection) throw new Error('tetrad and localDirection are required');
    const init = kerrPhotonFromTetrad(chi, x, options.tetrad, options.localDirection);
    P = init.P;
    E = init.E;
    gObs = init.gObs;
  }
  const rPlus = horizonRadius(chi);
  const r0 = kerrSchildRadius(x, chi);
  const rCap = rPlus + (options.captureMargin ?? kerrCaptureMargin(chi));
  const rEsc = options.escapeRadius ?? Math.max(2 * r0, 400);
  const blow2 = KERR_P_BLOWUP_FACTOR * Math.max(E * E, 1);

  const c0 = kerrConstantsOfMotion(chi, x, P, E);
  const p0 = Math.hypot(...P);
  const eScale = Math.max(Math.abs(E), 1e-12);
  const lScale = Math.max(Math.abs(c0.Lz), 1e-4 * r0 * p0);
  const kScale = Math.max(c0.K, (1e-4 * r0 * p0) ** 2);
  const qScale = Math.max(Math.abs(c0.Q), 1e-6 * kScale);
  let maxC = Math.abs(kerrConstraintError(chi, x, P, E));
  let maxE = 0;
  let maxL = 0;
  let maxK = 0;
  let maxQ = 0;
  let rMin = r0;
  let swept = 0;
  let tBack = 0;

  const result = (fate: 'captured' | 'escaped', dir: Float64Vec3, steps: number): KerrGeodesicResult => ({
    fate,
    finalDirection: dir,
    rMin,
    sweptAngle: swept,
    coordinateTimeBack: tBack,
    maxConstraintError: maxC,
    maxEnergyError: maxE,
    maxLzError: maxL,
    maxCarterKError: maxK,
    maxCarterQError: maxQ,
    E,
    Lz: c0.Lz,
    Q: c0.Q,
    K: c0.K,
    gObs,
    steps,
  });

  // E ≤ 0：無限遠から来た光ではない（エルゴ球・地平面内側の負エネルギー方向）→ 暗黒（GLSL の steps = 0 と同一）
  if (!(E > 0)) return result('captured', [0, 0, 0], 0);

  const add = (a: Float64Vec3, b: Float64Vec3, s: number): Float64Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
  for (let i = 0; i < maxSteps; i++) {
    const r = kerrSchildRadius(x, chi);
    const k1 = kerrRayDerivatives(chi, x, P, E);
    if (r < rCap || P[0] * P[0] + P[1] * P[1] + P[2] * P[2] > blow2) return result('captured', k1.dx, i);
    if (r > rEsc && x[0] * k1.dx[0] + x[1] * k1.dx[1] + x[2] * k1.dx[2] > 0) {
      const l = Math.hypot(...k1.dx);
      return result('escaped', [k1.dx[0] / l, k1.dx[1] / l, k1.dx[2] / l], i);
    }
    let stepLen = stepScale * Math.max(r - 0.6 * rPlus, 0.12);
    // 過去地平面へ漸近する光線では P が (r − r_+) の尺度で変化するので、地平面近傍は刻みを縮める
    if (r < rPlus + 1.2) stepLen = Math.min(stepLen, Math.max(0.25 * (r - rPlus), 1e-5));
    const h = stepLen / Math.hypot(...k1.dx);
    const k2 = kerrRayDerivatives(chi, add(x, k1.dx, h / 2), add(P, k1.dP, h / 2), E);
    const k3 = kerrRayDerivatives(chi, add(x, k2.dx, h / 2), add(P, k2.dP, h / 2), E);
    const k4 = kerrRayDerivatives(chi, add(x, k3.dx, h), add(P, k3.dP, h), E);
    const xn: Float64Vec3 = [0, 0, 0];
    const Pn: Float64Vec3 = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      xn[j] = x[j] + (h / 6) * (k1.dx[j] + 2 * k2.dx[j] + 2 * k3.dx[j] + k4.dx[j]);
      Pn[j] = P[j] + (h / 6) * (k1.dP[j] + 2 * k2.dP[j] + 2 * k3.dP[j] + k4.dP[j]);
    }
    tBack -= (h / 6) * (k1.dt + 2 * k2.dt + 2 * k3.dt + k4.dt);
    const cx = x[1] * xn[2] - x[2] * xn[1];
    const cy = x[2] * xn[0] - x[0] * xn[2];
    const cz = x[0] * xn[1] - x[1] * xn[0];
    swept += Math.atan2(Math.hypot(cx, cy, cz), x[0] * xn[0] + x[1] * xn[1] + x[2] * xn[2]);
    x = xn;
    P = Pn;
    const rn = kerrSchildRadius(x, chi);
    if (rn < rMin) rMin = rn;
    if (rn > rCap && P[0] * P[0] + P[1] * P[1] + P[2] * P[2] <= blow2) {
      maxC = Math.max(maxC, Math.abs(kerrConstraintError(chi, x, P, E)));
      maxE = Math.max(maxE, Math.abs(kerrEnergyFromNull(chi, x, P) - E) / eScale);
      const c = kerrConstantsOfMotion(chi, x, P, E);
      maxL = Math.max(maxL, Math.abs(c.Lz - c0.Lz) / lScale);
      if (c.sinTheta > 1e-3 && c0.sinTheta > 1e-3) {
        maxK = Math.max(maxK, Math.abs(c.K - c0.K) / kScale);
        maxQ = Math.max(maxQ, Math.abs(c.Q - c0.Q) / qScale);
      }
    }
  }
  return result('captured', [0, 0, 0], maxSteps);
}
