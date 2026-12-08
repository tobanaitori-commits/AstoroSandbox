/**
 * カー時空の物理（Phase 2 / Milestone 2A, CPU float64 参照実装）。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 単位系（ADR 0006）：G = c = M = 1。長さ r_g = GM/c²（R_s = 2）、時間 r_g/c = GM/c³。
 *   無次元スピン χ = a/M = cJ/(GM²) ∈ [0, 0.998]（加速度 a との衝突を避けて χ と書く）。
 *   Phase 1（schwarzschild.ts, R_s = 1）とは r_M = 2 r_{R_s} で換算する（tests/kerrPhysics.test.ts で χ = 0 の一致を確認）。
 *
 * 座標系：Kerr–Schild デカルト (t, x, y, z)、BH 中心が原点、**スピン軸 +y**（Phase 1 の円盤の回転軸と同じ）。
 *   標準形（スピン軸 +Z, Visser 2007 式 (30)–(32)）を右手系の巡回置換 (X, Y, Z) → (z, x, y) で写したもの：
 *     g_μν = η_μν + 2H l_μ l_ν,      g^μν = η^μν − 2H l^μ l^ν,      η = diag(−1, 1, 1, 1)
 *     r² = ½[(R² − χ²) + √((R² − χ²)² + 4χ²y²)],  R² = x² + y² + z²
 *     H  = r³ / (r⁴ + χ²y²)
 *     l_μ = (1, (r x − χ z)/(r² + χ²), y/r, (r z + χ x)/(r² + χ²)),   l^μ = (−1, l_x, l_y, l_z)
 *   l は η と g の両方について null。内向き（未来地平面で正則）の形なので地平面を連続に扱える。
 *   χ = 0 で内向き Eddington–Finkelstein 座標（空間座標は Phase 1 の PG と同じ面積半径のデカルト座標）。
 *   回転の生成子（+y 周り右ねじ）：ξ_φ = (0, z, 0, −x)。ZAMO の ω = −g(ξ_t, ξ_φ)/g(ξ_φ, ξ_φ) > 0、
 *   すなわち BH は +y 周りに右ねじ回転する（ADR 0006 §3：作業指示の式 (rx + χz, …) は左手系の置換で −y 回転になるため不採用）。
 *   BL 極角：cos θ = y / r、sin²θ = (x² + z²)/(r² + χ²)。
 *
 * 出典：
 *   - R. P. Kerr, PRL 11, 237 (1963)；MTW "Gravitation" (1973) §33；M. Visser, arXiv:0706.0622 (2007)
 *   - J. M. Bardeen, W. H. Press, S. A. Teukolsky, ApJ 178, 347 (1972)（ISCO 式 (2.21)、円軌道 E, L, Ω 式 (2.12)–(2.16)、ZAMO）
 *   - D. N. Page & K. S. Thorne, ApJ 191, 499 (1974)（放射流束 式 (11b), (15n)）
 *   - K. S. Thorne, ApJ 191, 507 (1974)（スピンの平衡上限 χ ≈ 0.998）
 *   - E. Teo, Gen. Rel. Grav. 35, 1909 (2003)（光子軌道）
 *   - J. Lense & H. Thirring (1918)；Bardeen & Petterson, ApJ 195, L65 (1975)（歳差）
 * ─────────────────────────────────────────────────────────────────────────────
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import { C_SI, GM_SUN_SI, PROTON_MASS_SI, SIGMA_SB_SI, THOMSON_SI } from './schwarzschild';

/** [t, x, y, z] の反変または共変成分 */
export type Vec4 = [number, number, number, number];

export interface KerrTetrad {
  /** 観測者の 4 元速度 u^μ（KS デカルト座標基底） */
  u: Vec4;
  /** 空間基底 e_x, e_y, e_z（座標軸を Gram–Schmidt で正規直交化。x, y, z のラベルを保持） */
  e: [Vec4, Vec4, Vec4];
}

/** スピンの上限（Thorne 1974：降着円盤の放射が穴に捕獲されることによる平衡値） */
export const KERR_SPIN_MAX = 0.998;

export function clampSpin(chi: number): number {
  if (!Number.isFinite(chi)) return 0;
  return Math.min(KERR_SPIN_MAX, Math.max(0, chi));
}

// ───────────────────────────── 地平面・エルゴ球 ─────────────────────────────

/** 外側の事象の地平面 r_+ = M + √(M² − a²) = 1 + √(1 − χ²)（MTW 式 (33.3)） */
export function horizonRadius(chi: number): number {
  return 1 + Math.sqrt(Math.max(0, 1 - chi * chi));
}

/** 内側の地平面（コーシー地平面）r_− = 1 − √(1 − χ²) */
export function innerHorizonRadius(chi: number): number {
  return 1 - Math.sqrt(Math.max(0, 1 - chi * chi));
}

/** エルゴ球（静止限界）r_erg(θ) = 1 + √(1 − χ² cos²θ)（g_tt = 0。赤道で 2M、極で r_+） */
export function ergosphereRadius(chi: number, theta: number): number {
  const c = Math.cos(theta);
  return 1 + Math.sqrt(Math.max(0, 1 - chi * chi * c * c));
}

// ───────────────────────────── 円軌道（赤道面, BPT 1972） ─────────────────────────────

/**
 * 最内安定円軌道（Bardeen, Press & Teukolsky 1972 式 (2.21)）：
 *   Z₁ = 1 + (1 − χ²)^{1/3}[(1 + χ)^{1/3} + (1 − χ)^{1/3}],  Z₂ = √(3χ² + Z₁²)
 *   r_isco = 3 + Z₂ ∓ √((3 − Z₁)(3 + Z₁ + 2Z₂))   （− 順行, + 逆行）
 * χ = 0 → 6, χ = 0.998 → 1.2369（順行）/ 8.9944（逆行）。
 */
export function iscoRadius(chi: number, prograde = true): number {
  const a = Math.abs(chi);
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
  const z2 = Math.sqrt(3 * a * a + z1 * z1);
  const s = Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return prograde ? 3 + z2 - s : 3 + z2 + s;
}

/** 赤道面の円光子軌道 r_ph = 2[1 + cos((2/3) arccos(∓χ))]（− 順行, BPT 1972 式 (2.18)） */
export function photonOrbitRadius(chi: number, prograde = true): number {
  return 2 * (1 + Math.cos((2 / 3) * Math.acos(prograde ? -chi : chi)));
}

/**
 * 赤道面の円光子軌道の L/E（符号付き、遠方観測者から見た影の赤道方向の端）。
 *   順行 b = 3√r_ph − χ（> 0）, 逆行 b = −(3√r_ph + χ)（< 0）
 *   （Teo 2003 の ξ = [r²(3 − r) − χ²(r + 1)] / [χ(r − 1)] と同値。χ = 0 で ±3√3、χ = 1 で 2 / −7）
 */
export function photonOrbitImpactParameter(chi: number, prograde = true): number {
  const r = photonOrbitRadius(chi, prograde);
  return prograde ? 3 * Math.sqrt(r) - chi : -(3 * Math.sqrt(r) + chi);
}

/** 円軌道の角速度（BL 座標時 t = 無限遠の時計）Ω = ±1/(r^{3/2} ± χ)（BPT 式 (2.16)） */
export function circularOrbitOmega(r: number, chi: number, prograde = true): number {
  return prograde ? 1 / (r ** 1.5 + chi) : -1 / (r ** 1.5 - chi);
}

/**
 * 円軌道の時計の進み dτ/dt = 1/u^t = r^{3/4}√(r^{3/2} − 3r^{1/2} ± 2χ)/(r^{3/2} ± χ)
 *   = √(r(r² − 3r ± 2χ√r)) / (r^{3/2} ± χ)（BPT 式 (2.12) の u^t の逆数）。光子軌道の内側では NaN。
 * χ = 0 で √(1 − 3/r)（Phase 1：√(1 − 1.5/r_{R_s})）。
 */
export function circularOrbitClockRate(r: number, chi: number, prograde = true): number {
  const s = prograde ? chi : -chi;
  const rad = r * (r * r - 3 * r + 2 * s * Math.sqrt(r));
  if (!(rad > 0)) return Number.NaN;
  return Math.sqrt(rad) / (r ** 1.5 + s);
}

/** 順行円軌道の比エネルギー Ẽ = (r^{3/2} − 2r^{1/2} + χ)/(r^{3/4}√(r^{3/2} − 3r^{1/2} + 2χ))（BPT 式 (2.12)） */
export function circularOrbitEnergy(r: number, chi: number): number {
  const sr = Math.sqrt(r);
  return (r * sr - 2 * sr + chi) / (r ** 0.75 * Math.sqrt(r * sr - 3 * sr + 2 * chi));
}

/** 順行円軌道の比角運動量 L̃ = (r² − 2χr^{1/2} + χ²)/(r^{3/4}√(r^{3/2} − 3r^{1/2} + 2χ))（BPT 式 (2.13)） */
export function circularOrbitAngularMomentum(r: number, chi: number): number {
  const sr = Math.sqrt(r);
  return (r * r - 2 * chi * sr + chi * chi) / (r ** 0.75 * Math.sqrt(r * sr - 3 * sr + 2 * chi));
}

/** 放射効率 η = 1 − Ẽ(r_isco)（χ = 0：1 − √(8/9) ≈ 5.7%、χ = 0.998：≈ 32%） */
export function radiativeEfficiency(chi: number): number {
  return 1 - circularOrbitEnergy(iscoRadius(chi), chi);
}

// ───────────────────────────── BL 計量関数・ZAMO ─────────────────────────────

/** Σ = r² + χ² cos²θ */
export function kerrSigma(r: number, theta: number, chi: number): number {
  const c = Math.cos(theta);
  return r * r + chi * chi * c * c;
}
/** Δ = r² − 2r + χ² */
export function kerrDelta(r: number, chi: number): number {
  return r * r - 2 * r + chi * chi;
}
/** A = (r² + χ²)² − χ² Δ sin²θ */
export function kerrA(r: number, theta: number, chi: number): number {
  const s = Math.sin(theta);
  const q = r * r + chi * chi;
  return q * q - chi * chi * kerrDelta(r, chi) * s * s;
}

/** ZAMO（局所非回転観測者）の角速度 ω = −g_tφ/g_φφ = 2χr/A（Bardeen et al. 1972 式 (3.3)） */
export function frameDraggingOmega(r: number, theta: number, chi: number): number {
  return (2 * chi * r) / kerrA(r, theta, chi);
}

/** ZAMO のラプス α = √(ΣΔ/A) = ZAMO の時計の進み dτ/dt（r > r_+） */
export function zamoLapse(r: number, theta: number, chi: number): number {
  const v = (kerrSigma(r, theta, chi) * kerrDelta(r, chi)) / kerrA(r, theta, chi);
  return v > 0 ? Math.sqrt(v) : Number.NaN;
}

/**
 * Lense–Thirring 歳差の角速度（弱場, 軌道面の節の歳差）Ω_LT = 2J/r³ = 2χ/r³（M = 1）。
 * 傾いた円盤の剛体歳差の目安（Bardeen & Petterson 1975；Fragile et al. 2007）。[APPROXIMATION]
 */
export function lenseThirringPrecessionRate(r: number, chi: number): number {
  return (2 * chi) / (r * r * r);
}

// ───────────────────────────── Page & Thorne (1974) 完全版 ─────────────────────────────

/**
 * カー時空の Page & Thorne (1974) 放射流束（式 (15n)、M = 1）：
 *   F(r) = (3Ṁ / 8πM²) · 1/(x⁴(x³ − 3x + 2χ)) · [ x − x₀ − (3/2)χ ln(x/x₀)
 *          − Σ_{i=1..3} 3(x_i − χ)² / (x_i (x_i − x_j)(x_i − x_k)) · ln((x − x_i)/(x₀ − x_i)) ]
 *   x = √(r/M)、x₀ = √(r_isco)、x_i は x³ − 3x + 2χ = 0 の根：
 *     x₁ = 2cos(⅓ arccos χ − π/3), x₂ = 2cos(⅓ arccos χ + π/3), x₃ = −2cos(⅓ arccos χ)
 * 戻り値：F / (3Ṁ/(8π M²))（共動系での流束、r ≤ r_isco で 0：ゼロトルク内縁）。
 * χ = 0 で Phase 1 の pageThorneFluxFactor(r/2) の 1/8（R_s³ = 8M³）に一致。χ = 0 では x₂ = 0 となり
 *   i = 2 の項は (x₂ − χ)²/x₂ → 0 の極限で消える（数値的には 0/0 を避けて 0 とする）。
 * GLSL 版：src/render/raytracer/kerrRaytracer.ts の kerrPageThorneFlux()（同一式）。
 */
export function kerrPageThorneFlux(r: number, chi: number): number {
  const rIn = iscoRadius(chi);
  if (!(r > rIn)) return 0;
  const x = Math.sqrt(r);
  const x0 = Math.sqrt(rIn);
  const ac = Math.acos(Math.max(-1, Math.min(1, chi))) / 3;
  const x1 = 2 * Math.cos(ac - Math.PI / 3);
  const x2 = 2 * Math.cos(ac + Math.PI / 3);
  const x3 = -2 * Math.cos(ac);
  const term = (xi: number, xj: number, xk: number) => {
    if (Math.abs(xi) < 1e-12) return 0;
    return ((3 * (xi - chi) ** 2) / (xi * (xi - xj) * (xi - xk))) * Math.log((x - xi) / (x0 - xi));
  };
  const B =
    x - x0 - 1.5 * chi * Math.log(x / x0) - term(x1, x2, x3) - term(x2, x1, x3) - term(x3, x1, x2);
  return Math.max(0, B) / (x ** 4 * (x * x * x - 3 * x + 2 * chi));
}

/** 流束の最大位置と最大値（黄金分割探索。χ = 0：r ≈ 9.551 M、χ = 0.998：r ≈ 1.6 M） */
export function kerrPageThorneFluxPeak(chi: number): { radius: number; flux: number } {
  const rIn = iscoRadius(chi);
  let a = rIn * 1.0001;
  let b = rIn * 6;
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  for (let i = 0; i < 200; i++) {
    if (kerrPageThorneFlux(c, chi) > kerrPageThorneFlux(d, chi)) b = d;
    else a = c;
    c = b - gr * (b - a);
    d = a + gr * (b - a);
  }
  const radius = 0.5 * (a + b);
  return { radius, flux: kerrPageThorneFlux(radius, chi) };
}

/**
 * カー Page & Thorne 円盤の有効温度 [K]（共動系、色補正なし）。
 *   σT⁴ = (3GMṀ / 8π r_g³) · kerrPageThorneFlux(r, χ)
 *   Ṁ = λ L_Edd / (η c²),  L_Edd = 4πGM m_p c / σ_T,  η = 1 − Ẽ_isco(χ)（スピンに依存する放射効率）
 * 単位：r [r_g = GM/c²]、質量 [M☉]、λ = L/L_Edd。
 */
export function kerrPageThorneTemperatureK(r: number, chi: number, massSolar: number, eddingtonRatio = 0.1): number {
  const gm = GM_SUN_SI * massSolar;
  const eta = radiativeEfficiency(chi);
  const lEdd = (4 * Math.PI * gm * PROTON_MASS_SI * C_SI) / THOMSON_SI;
  const mdot = (eddingtonRatio * lEdd) / (eta * C_SI * C_SI);
  const rg = gm / (C_SI * C_SI);
  const t4 = ((3 * gm * mdot) / (8 * Math.PI * SIGMA_SB_SI * rg ** 3)) * kerrPageThorneFlux(r, chi);
  return t4 ** 0.25;
}

// ───────────────────────────── Kerr–Schild デカルト計量（スピン軸 +y） ─────────────────────────────

/**
 * Kerr–Schild 半径 r（回転楕円体座標の動径）：r⁴ − (R² − χ²) r² − χ² y² = 0 の正根。
 * R² − χ² < 0（リング特異点付近の内部）では桁落ちを避けた同値な形を使う。
 */
export function kerrSchildRadius(x: Float64Vec3, chi: number): number {
  const a2 = chi * chi;
  const b = x[0] * x[0] + x[1] * x[1] + x[2] * x[2] - a2;
  const c = 4 * a2 * x[1] * x[1];
  const s = Math.sqrt(b * b + c);
  const r2 = b >= 0 ? 0.5 * (b + s) : c / (2 * (s - b));
  return Math.sqrt(Math.max(r2, 0));
}

/** H = r³/(r⁴ + χ²y²)（g = η + 2H l l） */
export function kerrSchildH(x: Float64Vec3, chi: number, r = kerrSchildRadius(x, chi)): number {
  return (r * r * r) / (r ** 4 + chi * chi * x[1] * x[1]);
}

/** 共変 null ベクトル l_μ = (1, (r x − χ z)/(r² + χ²), y/r, (r z + χ x)/(r² + χ²)) */
export function kerrSchildNullCovector(x: Float64Vec3, chi: number, r = kerrSchildRadius(x, chi)): Vec4 {
  const s = r * r + chi * chi;
  return [1, (r * x[0] - chi * x[2]) / s, x[1] / r, (r * x[2] + chi * x[0]) / s];
}

const ETA = [-1, 1, 1, 1];

/** 共変計量 g_μν = η_μν + 2H l_μ l_ν */
export function kerrMetric(x: Float64Vec3, chi: number): number[][] {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const g: number[][] = [];
  for (let m = 0; m < 4; m++) {
    g.push([]);
    for (let n = 0; n < 4; n++) g[m].push((m === n ? ETA[m] : 0) + 2 * H * l[m] * l[n]);
  }
  return g;
}

/** 反変計量 g^μν = η^μν − 2H l^μ l^ν（l^μ = (−1, l_x, l_y, l_z)） */
export function kerrInverseMetric(x: Float64Vec3, chi: number): number[][] {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const lu = [-l[0], l[1], l[2], l[3]];
  const g: number[][] = [];
  for (let m = 0; m < 4; m++) {
    g.push([]);
    for (let n = 0; n < 4; n++) g[m].push((m === n ? ETA[m] : 0) - 2 * H * lu[m] * lu[n]);
  }
  return g;
}

/** 添字を下げる：v_μ = η_μν v^ν + 2H l_μ (l_ν v^ν) */
export function kerrLowerIndex(x: Float64Vec3, chi: number, v: Vec4): Vec4 {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const lv = l[0] * v[0] + l[1] * v[1] + l[2] * v[2] + l[3] * v[3];
  return [-v[0] + 2 * H * l[0] * lv, v[1] + 2 * H * l[1] * lv, v[2] + 2 * H * l[2] * lv, v[3] + 2 * H * l[3] * lv];
}

/** g_μν a^μ b^ν */
export function kerrMetricDot(x: Float64Vec3, chi: number, a: Vec4, b: Vec4): number {
  const al = kerrLowerIndex(x, chi, a);
  return al[0] * b[0] + al[1] * b[1] + al[2] * b[2] + al[3] * b[3];
}

/** Boyer–Lindquist 極角 θ（cos θ = y/r、スピン軸 +y から測る） */
export function boyerLindquistTheta(x: Float64Vec3, chi: number): number {
  const r = kerrSchildRadius(x, chi);
  return Math.acos(Math.max(-1, Math.min(1, r > 0 ? x[1] / r : 0)));
}

/** 時間並進のキリングベクトル ξ_t = ∂_t（KS と BL で同一） */
export const TIME_KILLING: Readonly<Vec4> = [1, 0, 0, 0];

/** 軸対称のキリングベクトル ξ_φ = ∂_φ（+y 周り右ねじ）= (0, z, 0, −x) */
export function axialKillingVector(x: Float64Vec3): Vec4 {
  return [0, x[2], 0, -x[0]];
}

// ───────────────────────────── 観測者（テトラッド） ─────────────────────────────

const COORDINATE_AXES: readonly Float64Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** 空間方向 seeds（既定は座標軸 ∂_x, ∂_y, ∂_z）を u に直交化し Gram–Schmidt で正規直交化した空間基底 */
function spatialTriad(x: Float64Vec3, chi: number, u: Vec4, seeds = COORDINATE_AXES): [Vec4, Vec4, Vec4] {
  const out: Vec4[] = [];
  for (let i = 0; i < 3; i++) {
    let c: Vec4 = [0, seeds[i][0], seeds[i][1], seeds[i][2]];
    const cu = kerrMetricDot(x, chi, c, u);
    c = [c[0] + cu * u[0], c[1] + cu * u[1], c[2] + cu * u[2], c[3] + cu * u[3]];
    for (const e of out) {
      const ce = kerrMetricDot(x, chi, c, e);
      c = [c[0] - ce * e[0], c[1] - ce * e[1], c[2] - ce * e[2], c[3] - ce * e[3]];
    }
    const n = Math.sqrt(kerrMetricDot(x, chi, c, c));
    out.push([c[0] / n, c[1] / n, c[2] / n, c[3] / n]);
  }
  return out as [Vec4, Vec4, Vec4];
}

/** 剛体回転の 4 元速度 u = N(ξ_t + Ω ξ_φ)。時間的でない（光速以上の回転）なら例外 */
function rigidRotationVelocity(x: Float64Vec3, chi: number, omega: number): Vec4 {
  const xp = axialKillingVector(x);
  const w: Vec4 = [1, omega * xp[1], 0, omega * xp[3]];
  const n2 = -kerrMetricDot(x, chi, w, w);
  if (!(n2 > 0)) throw new RangeError('rotation with this angular velocity is not timelike here');
  const N = 1 / Math.sqrt(n2);
  return [N * w[0], N * w[1], N * w[2], N * w[3]];
}

/**
 * ZAMO（局所非回転観測者, Bardeen et al. 1972）：u = (ξ_t + ω ξ_φ)/α。
 * ω と正規化は KS の計量から直接計算（解析式 2χr/A・√(ΣΔ/A) とはテストで照合）。r > r_+ ならエルゴ球内でも存在する。
 */
export function kerrZamoTetrad(x: Float64Vec3, chi: number): KerrTetrad {
  const r = kerrSchildRadius(x, chi);
  if (!(r > horizonRadius(chi))) throw new RangeError('ZAMOs exist only outside the horizon');
  const xp = axialKillingVector(x);
  const gpp = kerrMetricDot(x, chi, xp, xp);
  const omega = gpp > 1e-300 ? -kerrMetricDot(x, chi, [1, 0, 0, 0], xp) / gpp : 0;
  const u = rigidRotationVelocity(x, chi, omega);
  return { u, e: spatialTriad(x, chi, u) };
}

/**
 * 赤道面の順行円軌道（測地線）の観測者：u = u^t(ξ_t + Ω ξ_φ)、Ω = 1/(r^{3/2} + χ)。
 * x は赤道面（y ≈ 0）にあること。u^t = 1/circularOrbitClockRate（テストで照合）。
 */
export function kerrCircularOrbitTetrad(x: Float64Vec3, chi: number, prograde = true): KerrTetrad {
  const r = kerrSchildRadius(x, chi);
  const u = rigidRotationVelocity(x, chi, circularOrbitOmega(r, chi, prograde));
  return { u, e: spatialTriad(x, chi, u) };
}

/**
 * KS 時間面の法線観測者 n^μ = α(1 + 2H, −2H l_x, −2H l_y, −2H l_z)、α = 1/√(1 + 2H)（n_μ = (−α, 0, 0, 0)）。
 * 地平面の内外で正則（PG の雨滴観測者に相当する「落ちていく」基準系）。
 */
export function kerrNormalObserver(x: Float64Vec3, chi: number): Vec4 {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const a = 1 / Math.sqrt(1 + 2 * H);
  return [a * (1 + 2 * H), -2 * H * a * l[1], -2 * H * a * l[2], -2 * H * a * l[3]];
}

/**
 * ジェット物質の 4 元速度（[APPROXIMATION]）：KS 法線観測者 n に対して、空間方向 dir（単位ベクトル）へ速さ β で運動。
 *   e = (0, dir)/√(γ_ij dir^i dir^j),  γ_ij = δ_ij + 2H l_i l_j,  u = Γ(n + β e),  Γ = 1/√(1 − β²)
 * 遠方では特殊相対論のドップラー因子 g = 1/(Γ(1 − β cos θ)) に一致（テストで照合）。GLSL の jetEmitEnergy と同一式。
 */
export function jetFourVelocity(x: Float64Vec3, chi: number, dir: Float64Vec3, beta: number): Vec4 {
  const r = kerrSchildRadius(x, chi);
  const H = kerrSchildH(x, chi, r);
  const l = kerrSchildNullCovector(x, chi, r);
  const n = kerrNormalObserver(x, chi);
  const ld = l[1] * dir[0] + l[2] * dir[1] + l[3] * dir[2];
  const s = 1 / Math.sqrt(1 + 2 * H * ld * ld);
  const G = 1 / Math.sqrt(1 - beta * beta);
  return [G * n[0], G * (n[1] + beta * s * dir[0]), G * (n[2] + beta * s * dir[1]), G * (n[3] + beta * s * dir[2])];
}

// ───────────────────────────── レイトレーサー・実験が使う補助式 ─────────────────────────────

/** スピン軸 +y まわりの右ねじ回転（ξ_φ = (z, 0, −x) の向き。角 atan2(z, x) は減る） */
export function rotateAboutSpinAxis(v: Float64Vec3, angle: number): Float64Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}

/**
 * 軸対称性を保つ観測者テトラッド。円筒基底（動径 R̂、ŷ、R̂ × ŷ）の順に Gram–Schmidt してから x, y, z のラベルへ回し戻す。
 * 座標軸の順の Gram–Schmidt と違い、観測者が公転しても共回転系で基底が変わらないので視界が揺れない。
 * 基底の選び方はカメラの向きの規約で、物理量は変わらない（ADR 0006 §5）。
 */
export function kerrAxisymmetricTetrad(x: Float64Vec3, chi: number, u: Vec4): KerrTetrad {
  const rho = Math.hypot(x[0], x[2]);
  const c = rho > 1e-12 ? x[0] / rho : 1;
  const s = rho > 1e-12 ? x[2] / rho : 0;
  // R̂ = (c, 0, s), ŷ, B̂ = R̂ × ŷ = (−s, 0, c)（右手系）
  const [eR, eY, eB] = spatialTriad(x, chi, u, [
    [c, 0, s],
    [0, 1, 0],
    [-s, 0, c],
  ]);
  const mix = (a: number, b: number): Vec4 => [a * eR[0] + b * eB[0], a * eR[1] + b * eB[1], a * eR[2] + b * eB[2], a * eR[3] + b * eB[3]];
  return { u, e: [mix(c, -s), eY, mix(s, c)] };
}

/**
 * Page & Thorne 流束の x₀・三次方程式の根 x_i と対数項の係数 c_i = 3(x_i − χ)²/(x_i (x_i − x_j)(x_i − x_k))。
 * GPU には float64 で計算したこの値を uniform で渡す（x_i → 0 の項は 0）。
 */
export function kerrPageThorneCoefficients(chi: number): { x0: number; roots: Float64Vec3; coeff: Float64Vec3 } {
  const ac = Math.acos(Math.max(-1, Math.min(1, chi))) / 3;
  const roots: Float64Vec3 = [2 * Math.cos(ac - Math.PI / 3), 2 * Math.cos(ac + Math.PI / 3), -2 * Math.cos(ac)];
  const c = (i: number, j: number, k: number) =>
    Math.abs(roots[i]) < 1e-12 ? 0 : (3 * (roots[i] - chi) ** 2) / (roots[i] * (roots[i] - roots[j]) * (roots[i] - roots[k]));
  return { x0: Math.sqrt(iscoRadius(chi)), roots, coeff: [c(0, 1, 2), c(1, 0, 2), c(2, 0, 1)] };
}

/**
 * 降着円盤のガスの 4 元速度：u ∝ (1, Ω n̂ × x)、Ω = 1/(r^{3/2} + χ)、n̂ は円盤の法線。GLSL の diskEmitEnergy と同一式。
 * n̂ = +y（傾きなし）では赤道面の順行円軌道に厳密に一致 [ESTABLISHED]。傾いた円盤では同じ式を使う近似 [APPROXIMATION]。
 * 時間的にならない場所（地平面近くの強く傾いた軌道）では null。
 */
export function kerrDiskGasVelocity(x: Float64Vec3, chi: number, normal: Float64Vec3): Vec4 | null {
  const om = circularOrbitOmega(kerrSchildRadius(x, chi), chi);
  const w: Vec4 = [
    1,
    om * (normal[1] * x[2] - normal[2] * x[1]),
    om * (normal[2] * x[0] - normal[0] * x[2]),
    om * (normal[0] * x[1] - normal[1] * x[0]),
  ];
  const n2 = -kerrMetricDot(x, chi, w, w);
  if (!(n2 > 1e-4)) return null;
  const N = 1 / Math.sqrt(n2);
  return [N * w[0], N * w[1], N * w[2], N * w[3]];
}

/** ジェット強度の相対値 χ²（Blandford & Znajek, MNRAS 179, 433 (1977) の P ∝ χ² の低スピン形）[APPROXIMATION] */
export function jetPowerScale(chi: number): number {
  return clampSpin(chi) ** 2;
}

/** ジェットの鞘の半径 ρ(h) = r_+ (1 + h/r_+)^p（h：軸に沿った距離, p = 1/2 の放物面）[ILLUSTRATIVE] */
export const JET_SHAPE_EXPONENT = 0.5;
export function jetSheathRadius(h: number, chi: number): number {
  const rp = horizonRadius(chi);
  return rp * (1 + Math.abs(h) / rp) ** JET_SHAPE_EXPONENT;
}

// ───────────────────────────── 物理単位への換算 ─────────────────────────────

/** 重力半径 r_g = GM/c² [km]（= R_s/2） */
export function gravitationalRadiusKm(massSolar: number): number {
  return (GM_SUN_SI * massSolar) / (C_SI * C_SI) / 1000;
}

/** 時間の基準単位 GM/c³ [s] */
export function gravitationalTimeSeconds(massSolar: number): number {
  return (GM_SUN_SI * massSolar) / C_SI ** 3;
}
