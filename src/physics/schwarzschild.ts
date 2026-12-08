/**
 * シュワルツシルト時空の物理（Phase 1, CPU float64）。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 単位系：R_s = 2GM/c² = 1, c = 1（SPEC §7）。したがって M = GM/c² = 1/2。
 *   時間の単位は R_s/c、加速度の単位は c²/R_s。SI への換算は下の *SI 関数を使う。
 *
 * 座標系：Painlevé–Gullstrand（PG）座標のデカルト形式 (T, x, y, z)。
 *     ds² = −dT² + Σ_i (dx^i − v^i dT)²,     v = −√(R_s/r) r̂ = −r^{−3/2} x   （「川」の速度）
 *   空間断面は平坦（γ_ij = δ_ij）、ラプス N = 1、シフト β^i = −v^i。
 *   r = 1（地平面）で正則なので、地平面の内外を 1 つの座標で連続的に扱える（Milestone 1B の落下にそのまま拡張可能）。
 *   T = t + 2√r + ln|(√r − 1)/(√r + 1)|（t はシュワルツシルト座標時）。r 一定の世界線では dT = dt。
 *
 * 出典：
 *   - A. J. S. Hamilton & J. P. Lisle, "The river model of black holes", Am. J. Phys. 76, 519 (2008)
 *     （PG 計量、川の速度、雨滴＝自由落下系のテトラッド、ローレンツブーストによる他の観測者の構成）
 *   - C. W. Misner, K. S. Thorne, J. A. Wheeler, "Gravitation" (1973) §25（静止観測者、円軌道、光子球、ISCO）, §31.4
 *   - J. B. Hartle, "Gravity" (2003) §9（円軌道、時間の遅れ、ISCO）, §12（地平面内部の固有時間）
 *   - R. M. Wald, "General Relativity" (1984) §6.3（シュワルツシルト測地線）, §12.5（静止観測者の加速度）
 *   - J. D. Jackson, "Classical Electrodynamics" 3rd ed. §11.3（一般方向のローレンツブースト）
 *   - G. B. Rybicki & A. P. Lightman, "Radiative Processes in Astrophysics" (1979) §4（光行差・ドップラー・I_ν/ν³ 不変量）
 *
 * テトラッド（正規直交基底）の表現：
 *   Vec4 = [T, x, y, z] の反変成分（座標基底）。Tetrad.u は観測者の 4 元速度、Tetrad.e[i] は
 *   空間基底。e[i] には「静止系（あるいは雨滴系）の x, y, z 方向」というラベルを付けたまま
 *   ブーストで移す（純ブーストなので回転を含まない）。GPU レイトレーサーはこの 4 本を uniform で受け取り、
 *   観測者系の方向 d から光子の 4 元運動量 k = u − d^i e_i（E_obs = 1）を作る。
 * ─────────────────────────────────────────────────────────────────────────────
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import { CRITICAL_IMPACT_PARAMETER, PHOTON_SPHERE_RADIUS, circularOrbitAngularVelocity } from './schwarzschildPhoton';

export { CRITICAL_IMPACT_PARAMETER, PHOTON_SPHERE_RADIUS, circularOrbitAngularVelocity };

export type Vec4 = [number, number, number, number];

export interface Tetrad {
  /** 観測者の 4 元速度 u^μ（PG デカルト座標基底） */
  u: Vec4;
  /** 空間基底 e_x, e_y, e_z（静止系・雨滴系の x,y,z ラベルを保持） */
  e: [Vec4, Vec4, Vec4];
}

/** M = GM/c² [R_s] */
export const M_GEOM = 0.5;

/** 最内安定円軌道 r_isco = 6M = 3 R_s（MTW §25.6, Hartle §9.3） */
export const ISCO_RADIUS = 3;

// ───────────────────────────── 時計・速度・加速度（§10.1） ─────────────────────────────

/** 静止観測者の時計の進み dτ/dt = √(1 − 1/r)（MTW §25.2）。r < 1 では静止不能（NaN）、r = 1 で 0。 */
export function staticClockRate(r: number): number {
  if (r < 1) return Number.NaN;
  return Math.sqrt(1 - 1 / r);
}

/** 円軌道の時計の進み dτ/dt = √(1 − 3M/r) = √(1 − 1.5/r)（Hartle 式 (9.40)）。r ≤ 1.5 では NaN。 */
export function circularOrbitClockRate(r: number): number {
  if (r <= PHOTON_SPHERE_RADIUS) return Number.NaN;
  return Math.sqrt(1 - 1.5 / r);
}

/**
 * 静止観測者が測る円軌道の局所速度 β = √(M/(r − 2M)) = √(1/(2(r − 1)))。
 * 導出：静止系の固有距離と固有時間で β = r Ω / √(1 − 2M/r)、Ω = √(M/r³)（MTW §25.6, Hartle §9.3）。
 * r = 3（ISCO）で 0.5、r = 1.5（光子球）で 1。
 */
export function circularOrbitLocalSpeed(r: number): number {
  if (r < PHOTON_SPHERE_RADIUS) return Number.NaN;
  return Math.sqrt(1 / (2 * (r - 1)));
}

/** 静止に必要な固有加速度 a = M / (r² √(1 − 2M/r)) = 1/(2r²√(1 − 1/r))（Wald §12.5; Hamilton & Lisle 2008 §IV）[c²/R_s] */
export function staticProperAcceleration(r: number): number {
  if (r <= 1) return Number.NaN;
  return 1 / (2 * r * r * Math.sqrt(1 - 1 / r));
}

/**
 * 動径方向の潮汐加速度（単位長さあたり）2M/r³ = 1/r³ [c²/R_s²]。
 * リーマンテンソルの静止系成分 R^r̂_{t̂r̂t̂} = −2M/r³（MTW §31.2）。自由落下系でも同じ値（ブースト不変）。
 */
export function radialTidalAccelerationPerLength(r: number): number {
  return 1 / (r * r * r);
}

/** 横方向（θ̂, φ̂）の潮汐加速度（単位長さあたり）−M/r³ = −1/(2r³) [c²/R_s²]（圧縮）。R^θ̂_{t̂θ̂t̂} = +M/r³（MTW 式 (31.4b)） */
export function transverseTidalAccelerationPerLength(r: number): number {
  return -1 / (2 * r * r * r);
}

/**
 * 静止系に対して局所速度 β（静止系の正規直交軸 [r̂, θ̂, φ̂] 成分）で動く観測者が測る潮汐テンソル
 *   T_îĵ = −R_{î 0̂′ ĵ 0̂′}（測地線偏差 D²ξ^î/dτ² = T^î_ĵ ξ^ĵ。正 = 引き伸ばし）。
 * 返り値の軸は、ブーストした観測者の空間基底 e′_i（静止系の r̂, θ̂, φ̂ ラベルを保った純ブースト、Jackson 式 (11.98)）。
 * 静止正規直交系でのリーマンテンソル（MTW 式 (31.4b)、M = 1/2）：
 *   R_t̂r̂t̂r̂ = −2M/r³, R_t̂θ̂t̂θ̂ = R_t̂φ̂t̂φ̂ = M/r³, R_θ̂φ̂θ̂φ̂ = 2M/r³, R_r̂θ̂r̂θ̂ = R_r̂φ̂r̂φ̂ = −M/r³
 * 動径方向のブーストでは不変（自由落下者・雨滴も静止観測者と同じ潮汐を感じる）。横方向のブーストでは変化する。
 * 静止観測者は r > 1 にのみ存在するが、テンソルの成分自体は r > 0 で正則（雨滴系の値として地平面内でも有効）。
 */
export function tidalTensorInBoostedStaticFrame(r: number, beta: Float64Vec3): number[][] {
  const m = M_GEOM / (r * r * r);
  // 4 次元の正規直交成分 R_abcd（a,b,c,d ∈ {0: t̂, 1: r̂, 2: θ̂, 3: φ̂}）
  const R = new Float64Array(256);
  const idx = (a: number, b: number, c: number, d: number) => ((a * 4 + b) * 4 + c) * 4 + d;
  const setPair = (a: number, b: number, v: number) => {
    // R_abab = v と反対称の組（R_abcd = −R_bacd = −R_abdc）
    R[idx(a, b, a, b)] = v;
    R[idx(b, a, b, a)] = v;
    R[idx(a, b, b, a)] = -v;
    R[idx(b, a, a, b)] = -v;
  };
  setPair(0, 1, -2 * m);
  setPair(0, 2, m);
  setPair(0, 3, m);
  setPair(2, 3, 2 * m);
  setPair(1, 2, -m);
  setPair(1, 3, -m);
  // ブースト行列 Λ^a_{b′}（新基底 e′_b を旧基底で展開した列）。Jackson 式 (11.98)
  const b2 = beta[0] ** 2 + beta[1] ** 2 + beta[2] ** 2;
  if (b2 >= 1) throw new RangeError('boost speed must be < 1');
  const g = 1 / Math.sqrt(1 - b2);
  const L: number[][] = [
    [g, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    L[i + 1][0] = g * beta[i];
    L[0][i + 1] = g * beta[i];
    for (let j = 0; j < 3; j++) {
      L[i + 1][j + 1] = (i === j ? 1 : 0) + (b2 > 0 ? ((g - 1) * beta[i] * beta[j]) / b2 : 0);
    }
  }
  // R′_{i0j0} = Λ^a_i Λ^b_0 Λ^c_j Λ^d_0 R_abcd（正規直交基底。空間添字の上下で符号は変わらない）
  const T: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let a = 0; a < 4; a++) {
        for (let b = 0; b < 4; b++) {
          for (let c = 0; c < 4; c++) {
            for (let d = 0; d < 4; d++) {
              const v = R[idx(a, b, c, d)];
              if (v !== 0) s += L[a][i + 1] * L[b][0] * L[c][j + 1] * L[d][0] * v;
            }
          }
        }
      }
      T[i][j] = -s;
    }
  }
  return T;
}

// ───────────────────────────── 静止落下（サイクロイド） ─────────────────────────────

/**
 * 半径 r₀ から静止状態で動径方向に自由落下する粒子のサイクロイド解（MTW 式 (31.10), Hartle §12.3）。
 *   r(η) = (r₀/2)(1 + cos η),   τ(η) = √(r₀³/(8M)) (η + sin η) = (r₀^{3/2}/2)(η + sin η)   （M = 1/2）
 * η = 0 で r = r₀、η = π で r = 0（特異点）。r₀ = 1 では地平面 → 特異点の固有時間 π/2（最大値）。
 * 単位：r [R_s]、τ [R_s/c]。
 */
export function dropFromRestRadius(r0: number, eta: number): number {
  return 0.5 * r0 * (1 + Math.cos(eta));
}

export function dropFromRestProperTime(r0: number, eta: number): number {
  return 0.5 * r0 ** 1.5 * (eta + Math.sin(eta));
}

// ───────────────────────────── 影・重力赤方偏移 ─────────────────────────────

/**
 * 静止観測者から見た BH の影の角半径 α（Synge 1966, MNRAS 131, 463; MTW §25.6 の射出角の関係 sin α = (b_c/r)√(1 − 1/r)）。
 *   sin α = (3√3/2) √(1 − 1/r) / r
 * r > 1.5 では α < π/2、r < 1.5（光子球の内側）では影が半天球を超えるので α = π − arcsin(…)。
 */
export function shadowAngularRadiusRad(r: number): number {
  if (r <= 1) return Number.NaN;
  const s = Math.min(1, (CRITICAL_IMPACT_PARAMETER * Math.sqrt(1 - 1 / r)) / r);
  const a = Math.asin(s);
  return r < PHOTON_SPHERE_RADIUS ? Math.PI - a : a;
}

/** 静止光源（半径 r）から無限遠の静止観測者への周波数比 g = ν_∞/ν_emit = √(1 − 1/r)（MTW §25.2 / Hartle 式 (9.17)） */
export function staticSourceRedshift(r: number): number {
  if (r < 1) return Number.NaN;
  return Math.sqrt(1 - 1 / r);
}

// ───────────────────────────── 光の曲がり角 ─────────────────────────────

/**
 * 衝突パラメータ b（≥ b_c）の光線の近点半径 P：b² = P³/(P − 2M) = P³/(P − 1) の最大実根。
 * 三次方程式 P³ − b²P + b² = 0 の三角関数解：P = (2b/√3) cos[(1/3) arccos(−3√3 M / b)]（M = 1/2）。
 */
export function periapsisFromImpactParameter(b: number): number {
  const c = Math.max(-1, Math.min(1, (-3 * Math.sqrt(3) * M_GEOM) / b));
  return ((2 * b) / Math.sqrt(3)) * Math.cos(Math.acos(c) / 3);
}

/** 弱場の曲がり角（2 次まで）：Δφ ≈ 4M/b + 15πM²/(4b²) = 2/b + 15π/(16b²)（R_s = 1）。Keeton & Petters, PRD 72, 104006 (2005) */
export function weakFieldDeflection(b: number): number {
  return 2 / b + (15 * Math.PI) / (16 * b * b);
}

/** Carlson の対称楕円積分 R_F(x, y, z)（B. C. Carlson, Numer. Algorithms 10, 13 (1995) の複製定理による反復） */
function carlsonRF(x: number, y: number, z: number): number {
  let xn = x;
  let yn = y;
  let zn = z;
  for (let i = 0; i < 200; i++) {
    const mu = (xn + yn + zn) / 3;
    const dx = 1 - xn / mu;
    const dy = 1 - yn / mu;
    const dz = 1 - zn / mu;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < 1e-4) {
      // 5 次までの級数（誤差 ~ε⁶ ≈ 1e-24）
      const e2 = dx * dy - dz * dz;
      const e3 = dx * dy * dz;
      return (1 - e2 / 10 + e3 / 14 + (e2 * e2) / 24 - (3 * e2 * e3) / 44) / Math.sqrt(mu);
    }
    const lam = Math.sqrt(xn * yn) + Math.sqrt(yn * zn) + Math.sqrt(zn * xn);
    xn = 0.25 * (xn + lam);
    yn = 0.25 * (yn + lam);
    zn = 0.25 * (zn + lam);
  }
  return Number.NaN;
}

/** 第 1 種不完全楕円積分 F(φ, k) = sin φ · R_F(cos²φ, 1 − k² sin²φ, 1)（0 ≤ φ ≤ π/2） */
function ellipticF(phi: number, k: number): number {
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  return s * carlsonRF(c * c, 1 - k * k * s * s, 1);
}

/**
 * シュワルツシルト時空での光の曲がり角の厳密値（無限遠 → 無限遠）。b > b_c。
 * Darwin (1959, Proc. R. Soc. A 249, 180) / Chandrasekhar "The Mathematical Theory of Black Holes" §20：
 *   Q² = (P − 2M)(P + 6M),  k² = (Q − P + 6M)/(2Q),  sin² ζ_∞ = (Q − P + 2M)/(Q − P + 6M)
 *   Δφ = −π + 4√(P/Q) [K(k) − F(ζ_∞, k)]
 * 単位：b, P [R_s]、M = 1/2。
 */
export function exactDeflectionAngle(b: number): number {
  if (!(b > CRITICAL_IMPACT_PARAMETER)) return Number.POSITIVE_INFINITY;
  const M = M_GEOM;
  const P = periapsisFromImpactParameter(b);
  const Q = Math.sqrt((P - 2 * M) * (P + 6 * M));
  const k = Math.sqrt((Q - P + 6 * M) / (2 * Q));
  const zeta = Math.asin(Math.sqrt((Q - P + 2 * M) / (Q - P + 6 * M)));
  return -Math.PI + 4 * Math.sqrt(P / Q) * (ellipticF(Math.PI / 2, k) - ellipticF(zeta, k));
}

/** 雨滴（無限遠から静止状態で落下）の固有時間 r₁ → r₂：dr/dτ = −√(1/r) より τ = (2/3)(r₁^{3/2} − r₂^{3/2}) */
export function rainProperTimeBetween(r1: number, r2: number): number {
  return (2 / 3) * (r1 ** 1.5 - r2 ** 1.5);
}

/** 雨滴の地平面 → 特異点の固有時間 τ = 4M/3 = 2/3 R_s/c */
export function rainHorizonToSingularityProperTime(): number {
  return rainProperTimeBetween(1, 0);
}

/** 地平面 → 特異点の最大固有時間 τ = πM = π/2 R_s/c（E = 0 の測地線、Hartle §12.3 / MTW 演習 31.4） */
export function maxHorizonToSingularityProperTime(): number {
  return Math.PI * M_GEOM;
}

// ───────────────────────────── 物理単位への換算（§10.3） ─────────────────────────────

/** 光速 c [m/s]（SI 定義値） */
export const C_SI = 299_792_458;
/** 太陽の重力定数 GM☉ [m³/s²]（IAU 2015 Resolution B3, nominal solar mass parameter） */
export const GM_SUN_SI = 1.3271244e20;
const H_SI = 6.62607015e-34; // プランク定数（SI 定義値）
const KB_SI = 1.380649e-23; // ボルツマン定数（SI 定義値）
/** シュテファン＝ボルツマン定数（CODATA 2018）。カー時空モジュール（kerr.ts）と共有 */
export const SIGMA_SB_SI = 5.670374419e-8;
/** 陽子質量（CODATA 2018） */
export const PROTON_MASS_SI = 1.67262192369e-27;
/** トムソン散乱断面積（CODATA 2018） */
export const THOMSON_SI = 6.6524587321e-29;

/** R_s = 2GM/c² [km] */
export function schwarzschildRadiusKm(massSolar: number): number {
  return (2 * GM_SUN_SI * massSolar) / (C_SI * C_SI) / 1000;
}

/** 時間の基準単位 R_s/c [s] */
export function geometricTimeUnitSeconds(massSolar: number): number {
  return (2 * GM_SUN_SI * massSolar) / C_SI ** 3;
}

/** 地平面 → 特異点の最大固有時間 πGM/c³ [s] */
export function maxInteriorProperTimeSeconds(massSolar: number): number {
  return maxHorizonToSingularityProperTime() * geometricTimeUnitSeconds(massSolar);
}

/** 加速度 [c²/R_s] → [m/s²] */
export function accelerationToSI(aGeom: number, massSolar: number): number {
  return (aGeom * C_SI * C_SI) / (schwarzschildRadiusKm(massSolar) * 1000);
}

/** 潮汐加速度の勾配 [c²/R_s²] → [1/s²]（長さ L [m] の物体の両端の加速度差 = 値 × L） */
export function tidalGradientToSI(perLengthGeom: number, massSolar: number): number {
  const rs = schwarzschildRadiusKm(massSolar) * 1000;
  return (perLengthGeom * C_SI * C_SI) / (rs * rs);
}

// ───────────────────────────── 特殊相対論（§10.5） ─────────────────────────────

export function lorentzFactor(beta: number): number {
  return 1 / Math.sqrt(1 - beta * beta);
}

/**
 * 光行差：系 S で光子の「伝播方向」が速度 β の方向となす角 θ のとき、速度 β で動く系 S′ での角 θ′。
 *   cos θ′ = (cos θ − β) / (1 − β cos θ)（Rybicki & Lightman, "Radiative Processes in Astrophysics" §4.3）
 * 観測者から見た「光源の方向」で書くと cos θ′_src = (cos θ_src + β)/(1 + β cos θ_src)（前方への集中）。
 */
export function aberrationCos(cosTheta: number, beta: number): number {
  return (cosTheta - beta) / (1 - beta * cosTheta);
}

/**
 * ドップラー因子 g = ν_obs / ν_emit = 1 / (γ (1 − β cos θ))。
 * θ：観測者の静止系で測った「光源の速度」と「光子の伝播方向（光源→観測者）」のなす角。
 * （Rybicki & Lightman 式 (4.12)。θ = 0 で接近 → 青方偏移 √((1+β)/(1−β))）
 * 輝度変換：比輝度 I_ν ∝ g³、ボロメトリック輝度 I ∝ g⁴（I_ν/ν³ が不変量、R&L §4.9）。
 */
export function dopplerFactor(beta: number, cosTheta: number): number {
  return 1 / (lorentzFactor(beta) * (1 - beta * cosTheta));
}

/**
 * ミンコフスキー空間での 4 元ベクトルの純ブースト（S → 速度 β で動く S′）。
 *   k′⁰ = γ(k⁰ − β·k),  k′ = k + [(γ − 1)(β̂·k) − γ k⁰ β]·β̂ … を一般形で計算（Jackson §11.3 式 (11.19)）。
 */
export function boostFourVector(k: Vec4, beta: Float64Vec3): Vec4 {
  const b2 = beta[0] ** 2 + beta[1] ** 2 + beta[2] ** 2;
  if (b2 === 0) return [...k] as Vec4;
  const g = 1 / Math.sqrt(1 - b2);
  const bk = beta[0] * k[1] + beta[1] * k[2] + beta[2] * k[3];
  const t = g * (k[0] - bk);
  const f = ((g - 1) * bk) / b2 - g * k[0];
  return [t, k[1] + f * beta[0], k[2] + f * beta[1], k[3] + f * beta[2]];
}

/**
 * 光源の見かけの方向（光行差）。系 S で光源方向 d（単位ベクトル）にある光源を、S に対して速度 β で動く観測者が見る方向。
 * 光子の運動量 k = (1, −d) をブーストして d′ = −k′/k′⁰ とする（R&L §4.3）。
 */
export function aberrateSourceDirection(d: Float64Vec3, beta: Float64Vec3): Float64Vec3 {
  const kp = boostFourVector([1, -d[0], -d[1], -d[2]], beta);
  return [-kp[1] / kp[0], -kp[2] / kp[0], -kp[3] / kp[0]];
}

// ───────────────────────────── PG 計量とテトラッド ─────────────────────────────

/** 川の速度 v = −r^{−3/2} x（= −√(R_s/r) r̂） */
export function riverVelocity(x: Float64Vec3): Float64Vec3 {
  const r = Math.hypot(x[0], x[1], x[2]);
  const k = -1 / (r * Math.sqrt(r));
  return [k * x[0], k * x[1], k * x[2]];
}

/** PG デカルト計量 g_μν（共変）。g_TT = −1 + v², g_Ti = −v_i, g_ij = δ_ij */
export function pgMetric(x: Float64Vec3): number[][] {
  const v = riverVelocity(x);
  const v2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
  return [
    [-1 + v2, -v[0], -v[1], -v[2]],
    [-v[0], 1, 0, 0],
    [-v[1], 0, 1, 0],
    [-v[2], 0, 0, 1],
  ];
}

/** g_μν a^μ b^ν */
export function metricDot(x: Float64Vec3, a: Vec4, b: Vec4): number {
  const g = pgMetric(x);
  let s = 0;
  for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) s += g[m][n] * a[m] * b[n];
  return s;
}

/** 添字を下げる：k_μ = g_μν k^ν */
export function lowerIndex(x: Float64Vec3, k: Vec4): Vec4 {
  const v = riverVelocity(x);
  const v2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
  const vk = v[0] * k[1] + v[1] * k[2] + v[2] * k[3];
  return [(-1 + v2) * k[0] - vk, -v[0] * k[0] + k[1], -v[1] * k[0] + k[2], -v[2] * k[0] + k[3]];
}

/**
 * 雨滴（無限遠から静止状態で自由落下する観測者）の局所正規直交系（Hamilton & Lisle 2008 式 (8)）。
 *   u = ∂_T + v^i ∂_i,  e_i = ∂_i。全ての r > 0 で正則（地平面の内側も含む）。
 */
export function raindropTetrad(x: Float64Vec3): Tetrad {
  const v = riverVelocity(x);
  return {
    u: [1, v[0], v[1], v[2]],
    e: [
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ],
  };
}

/**
 * 基準系 base から、base の空間軸で表した速度 β だけ純ブーストした観測者のテトラッド。
 *   u′ = γ(u + β^j e_j),  e′_i = γβ_i u + Σ_j [δ_ij + (γ − 1) β̂_i β̂_j] e_j（Jackson 式 (11.98) の列ベクトル）
 * ブーストの合成でトーマス回転が生じないよう、常に「静止系 → 観測者」の 1 回の純ブーストで作る。
 */
export function boostedTetrad(base: Tetrad, beta: Float64Vec3): Tetrad {
  const b2 = beta[0] ** 2 + beta[1] ** 2 + beta[2] ** 2;
  if (b2 >= 1) throw new RangeError('boost speed must be < 1');
  const g = 1 / Math.sqrt(1 - b2);
  const comb = (cu: number, ce: Float64Vec3): Vec4 => {
    const out: Vec4 = [0, 0, 0, 0];
    for (let m = 0; m < 4; m++) {
      out[m] = cu * base.u[m] + ce[0] * base.e[0][m] + ce[1] * base.e[1][m] + ce[2] * base.e[2][m];
    }
    return out;
  };
  const u = comb(g, [g * beta[0], g * beta[1], g * beta[2]]);
  const e = [0, 1, 2].map((i) => {
    const ce: Float64Vec3 = [0, 0, 0];
    for (let j = 0; j < 3; j++) ce[j] = (i === j ? 1 : 0) + (b2 > 0 ? ((g - 1) * beta[i] * beta[j]) / b2 : 0);
    return comb(g * beta[i], ce);
  }) as [Vec4, Vec4, Vec4];
  return { u, e };
}

/**
 * 静止観測者（r > 1）：雨滴系から見ると外向きに速さ √(1/r) で動く（Hamilton & Lisle 2008 §IV）。
 * 得られる 4 元速度は u = (1/√(1 − 1/r)) ∂_T（PG 座標で空間成分 0）。
 */
export function staticTetrad(x: Float64Vec3): Tetrad {
  const r = Math.hypot(x[0], x[1], x[2]);
  if (r <= 1) throw new RangeError('static observers exist only outside the horizon (r > 1)');
  const s = 1 / Math.sqrt(r);
  return boostedTetrad(raindropTetrad(x), [(s * x[0]) / r, (s * x[1]) / r, (s * x[2]) / r]);
}

/**
 * 円軌道観測者：静止系から、軌道の接線方向 t̂ = (n × x)/|n × x| へ局所速度 β = √(1/(2(r−1))) でブースト。
 * normal は軌道角運動量の向き（単位ベクトル、x と直交していること）。r > 1.5 が必要（r ≥ 3 で安定）。
 */
export function circularOrbitTetrad(x: Float64Vec3, normal: Float64Vec3): Tetrad {
  const r = Math.hypot(x[0], x[1], x[2]);
  const beta = circularOrbitLocalSpeed(r);
  if (!(beta < 1)) throw new RangeError('circular orbits require r > 1.5');
  const t: Float64Vec3 = [
    normal[1] * x[2] - normal[2] * x[1],
    normal[2] * x[0] - normal[0] * x[2],
    normal[0] * x[1] - normal[1] * x[0],
  ];
  const tl = Math.hypot(t[0], t[1], t[2]);
  return boostedTetrad(staticTetrad(x), [(beta * t[0]) / tl, (beta * t[1]) / tl, (beta * t[2]) / tl]);
}

// ───────────────────────────── Milestone 1B：静止解放落下（サイクロイド）の観測者 ─────────────────────────────

/**
 * 半径 r₀ から静止状態で動径方向に自由落下する観測者の比エネルギー ẽ = −u_T = √(1 − 1/r₀)（保存量）。
 * r₀ → ∞ で 1（雨滴）。シュワルツシルトの ẽ = (1 − 1/r) dt/dτ と同じ値（T と t は ∂_T = ∂_t で同じキリングベクトル）。
 */
export function freeFallFromRestEnergy(r0: number): number {
  return Number.isFinite(r0) ? Math.sqrt(1 - 1 / r0) : 1;
}

/**
 * 静止解放落下の 4 元速度の PG 時間成分 u^T = dT/dτ（PG デカルト座標、R_s = 1）。
 * 導出：u_T = −ẽ, u^r = −√(1/r − 1/r₀)（動径の測地線方程式の第一積分、MTW 式 (25.16) の (dr/dτ)² = ẽ² − (1 − 1/r)）。
 *   PG 計量から u_T = −(1 − 1/r) u^T + √(1/r) u^r なので u^T = [ẽ − √((1/r)(1/r − 1/r₀))] / (1 − 1/r)。
 *   r = 1 で 0/0 になるため分子・分母に [ẽ + √(…)] を掛けて約分した正則形（分子 = (1 − 1/r)(1 + 1/r − 1/r₀)）：
 *     u^T = (1 + 1/r − 1/r₀) / (√(1 − 1/r₀) + √((1/r)(1/r − 1/r₀)))
 *   r = 1（地平面）・r < 1（内部）・r₀ → ∞（雨滴：u^T = 1）のすべてで有限。r₀ > 1、0 < r ≤ r₀ が定義域。
 */
export function freeFallFromRestFourVelocityT(r: number, r0: number): number {
  const ir0 = Number.isFinite(r0) ? 1 / r0 : 0;
  const ir = 1 / r;
  return (1 + ir - ir0) / (Math.sqrt(1 - ir0) + Math.sqrt(ir * Math.max(0, ir - ir0)));
}

/**
 * 静止解放落下の観測者が、同じ事象の雨滴観測者に対して持つ動径方向の局所速度（外向きが正）。
 *   v_rel = (√(1/r) u^T − √(1/r − 1/r₀)) / u^T
 * 導出：u を雨滴の正規直交系 (u_R = ∂_T + v·∇, e_i = ∂_i) で分解すると、時間成分 γ = u^T、
 *   動径成分 γβ = u^r − v_r u^T = −√(1/r − 1/r₀) + √(1/r) u^T（Hamilton & Lisle 2008 の「川」の描像）。
 * r = r₀ で √(1/r₀)（＝静止観測者）、r₀ → ∞ で 0（＝雨滴）。地平面内でも |v_rel| < 1 で正則。
 */
export function freeFallFromRestRelativeSpeed(r: number, r0: number): number {
  const ir0 = Number.isFinite(r0) ? 1 / r0 : 0;
  const ut = freeFallFromRestFourVelocityT(r, r0);
  return (Math.sqrt(1 / r) * ut - Math.sqrt(Math.max(0, 1 / r - ir0))) / ut;
}

/**
 * 静止解放落下の観測者のテトラッド：雨滴テトラッドから動径方向へ v_rel だけ純ブースト（トーマス回転なし）。
 * 空間基底は雨滴系（＝静止系）の x, y, z ラベルを保つので、カメラの向きは大域の x, y, z で指定できる。
 * r = r₀ で staticTetrad と一致、r₀ = ∞ で raindropTetrad と一致（tests/schwarzschildPhysics.test.ts）。
 */
export function freeFallFromRestTetrad(x: Float64Vec3, r0: number): Tetrad {
  const r = Math.hypot(x[0], x[1], x[2]);
  const b = freeFallFromRestRelativeSpeed(r, r0);
  return boostedTetrad(raindropTetrad(x), [(b * x[0]) / r, (b * x[1]) / r, (b * x[2]) / r]);
}

/**
 * 落下者の時計を、静的観測者の座標時 t（シュワルツシルト時間）と比べた進み dτ/dt = (1 − 1/r)/ẽ（r > 1 のみ）。
 * r ≤ 1 では静的な時計（t 一定の基準）が存在しないので NaN（HUD では「定義不可」と表示, SPEC §5.2）。
 */
export function freeFallSchwarzschildClockRate(r: number, r0: number): number {
  if (!(r > 1)) return Number.NaN;
  return (1 - 1 / r) / freeFallFromRestEnergy(r0);
}

/** サイクロイドのパラメータ η：r = (r₀/2)(1 + cos η) を η ∈ [0, π] について解く */
export function freeFallEtaAtRadius(r0: number, r: number): number {
  return Math.acos(Math.min(1, Math.max(-1, (2 * r) / r0 - 1)));
}

/** dT/dη = u^T(r(η)) · dτ/dη,  dτ/dη = (r₀^{3/2}/2)(1 + cos η)  （PG 座標時 T、R_s/c 単位） */
function freeFallDTdEta(r0: number, eta: number): number {
  const c = 1 + Math.cos(eta);
  const r = 0.5 * r0 * c;
  if (!(r > 0)) return 0;
  return freeFallFromRestFourVelocityT(r, r0) * 0.5 * r0 ** 1.5 * c;
}

// 20 点ガウス・ルジャンドル則の節点と重み（[−1, 1]、正の半分。Abramowitz & Stegun 表 25.4）
const GL_X = [
  0.0765265211334973, 0.2277858511416451, 0.3737060887154195, 0.5108670019508271, 0.636053680726515, 0.7463319064601508,
  0.8391169718222188, 0.9122344282513259, 0.9639719272779138, 0.9931285991850949,
];
const GL_W = [
  0.1527533871307258, 0.1491729864726037, 0.1420961093183820, 0.1316886384491766, 0.1181945319615184, 0.1019301198172404,
  0.0832767415767048, 0.0626720483341091, 0.0406014298003869, 0.0176140071391521,
];

/**
 * 静止解放から η までに経過した PG 座標時 T(η) − T(0) [R_s/c]（複合ガウス・ルジャンドル求積、相対誤差 ~1e-12）。
 * 地平面通過でも被積分関数は正則（シュワルツシルト時間 t は r → 1 で発散するが、PG の T は有限）。
 * 外部では MTW 式 (31.10) の t(η) に T − t = 2√r + ln|(√r − 1)/(√r + 1)| を足したものと一致する（テストで照合）。
 */
export function freeFallCoordinateTimeAtEta(r0: number, eta: number, panels = 32): number {
  return freeFallCoordinateTimeBetween(r0, 0, eta, panels);
}

/** T(η_b) − T(η_a)（同じ複合ガウス・ルジャンドル求積） */
function freeFallCoordinateTimeBetween(r0: number, etaA: number, etaB: number, panels: number): number {
  const h = (etaB - etaA) / panels;
  let s = 0;
  for (let p = 0; p < panels; p++) {
    const mid = etaA + (p + 0.5) * h;
    for (let i = 0; i < GL_X.length; i++) {
      const dx = 0.5 * h * GL_X[i];
      s += GL_W[i] * (freeFallDTdEta(r0, mid - dx) + freeFallDTdEta(r0, mid + dx));
    }
  }
  return 0.5 * h * s;
}

/** 静止解放落下の状態（η を基本変数にし、r と τ はサイクロイドの閉形式から厳密に求める） */
export interface FreeFallState {
  /** 開始半径 [R_s] */
  r0: number;
  /** サイクロイドのパラメータ η ∈ [0, π) */
  eta: number;
  /** 解放からの PG 座標時 [R_s/c] */
  T: number;
  /** 固有時間 τ = (r₀^{3/2}/2)(η + sin η) [R_s/c] */
  tau: number;
  /** 現在の半径 r = (r₀/2)(1 + cos η) [R_s] */
  r: number;
}

export function createFreeFallFromRest(r0: number): FreeFallState {
  return { r0, eta: 0, T: 0, tau: 0, r: r0 };
}

/**
 * PG 座標時を dT だけ進める。dη/dT = 1 / (dT/dη) を RK4 で積分（Δη ≤ 2×10⁻³ の自動分割）。
 * r と τ は η から閉形式で求めるので、τ の誤差は η(T) の積分誤差だけ（テストで相対 1e-5 未満を確認）。
 * rStop を与えると r = rStop（η_stop）で止める（特異点手前の自動停止, SPEC §3）。dT ≤ 0 は何もしない。
 */
export function advanceFreeFallFromRest(state: FreeFallState, dT: number, rStop = 0): FreeFallState {
  if (!(dT > 0)) return state;
  const { r0 } = state;
  const etaStop = rStop > 0 ? freeFallEtaAtRadius(r0, rStop) : Math.PI - 1e-6;
  if (state.eta >= etaStop) return state;
  const f = (e: number) => 1 / Math.max(freeFallDTdEta(r0, Math.min(e, etaStop)), 1e-300);
  let eta = state.eta;
  let T = state.T;
  let remaining = dT;
  for (let iter = 0; iter < 1_000_000 && remaining > 0 && eta < etaStop; iter++) {
    const h = Math.min(remaining, 2e-3 * freeFallDTdEta(r0, eta));
    if (!(h > 0)) break;
    const k1 = f(eta);
    const k2 = f(eta + 0.5 * h * k1);
    const k3 = f(eta + 0.5 * h * k2);
    const k4 = f(eta + h * k3);
    const next = eta + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    if (next >= etaStop) {
      // 停止点までの座標時を求積で補正して打ち切る
      T += freeFallCoordinateTimeBetween(r0, eta, etaStop, 1);
      eta = etaStop;
      remaining = 0;
      break;
    }
    eta = next;
    T += h;
    remaining -= h;
  }
  return {
    r0,
    eta,
    T,
    tau: dropFromRestProperTime(r0, eta),
    r: dropFromRestRadius(r0, eta),
  };
}

// ───────────────────────────── Milestone 1B：ホバリング青方偏移・基準系の切替 ─────────────────────────────

/** ホバリング青方偏移の表示上限（SPEC §5.2：r → 1 で発散するため） */
export const HOVER_BLUESHIFT_DISPLAY_MAX = 1000;

export interface ClampedValue {
  /** 表示値（上限でクランプ済み、NaN にならない） */
  value: number;
  /** 上限を超えた（∞ へ発散する）か */
  diverged: boolean;
  /** 物理的に定義されるか（r ≤ 1 では静止観測者が存在しないので false） */
  defined: boolean;
}

/**
 * 静止（ホバリング）観測者が受ける、無限遠の静止光源の光の青方偏移倍率 1/√(1 − 1/r)（MTW §25.2 の逆数）。
 * r → 1 で発散するので maxDisplay でクランプし diverged を立てる。r ≤ 1 では定義されない（静止不能）。
 */
export function clampedHoverBlueshift(r: number, maxDisplay = HOVER_BLUESHIFT_DISPLAY_MAX): ClampedValue {
  if (!(r > 1)) return { value: maxDisplay, diverged: true, defined: false };
  const raw = 1 / Math.sqrt(1 - 1 / r);
  if (!(raw <= maxDisplay)) return { value: maxDisplay, diverged: true, defined: true };
  return { value: raw, diverged: false, defined: true };
}

/** 局所速度 β の基準系：r > 1 は静止観測者、r ≤ 1 は静止観測者が存在しないので雨滴（自由落下）系（SPEC §5.2） */
export type BetaReferenceFrame = 'static' | 'raindrop';
export function betaReferenceFrame(r: number): BetaReferenceFrame {
  return r > 1 ? 'static' : 'raindrop';
}

/** 2 つの 4 元速度の相対速さ β = √(1 − 1/γ²)、γ = −u₁·u₂ */
function relativeSpeed(x: Float64Vec3, u1: Vec4, u2: Vec4): number {
  const g = -metricDot(x, u1, u2);
  return g > 1 ? Math.sqrt(1 - 1 / (g * g)) : 0;
}

/** 観測者が同じ事象の雨滴観測者に対して持つ局所速さ β（全ての r > 0 で定義） */
export function relativeSpeedToRaindrop(t: Tetrad, x: Float64Vec3): number {
  return relativeSpeed(x, t.u, raindropTetrad(x).u);
}

/** 観測者が同じ事象の静止観測者に対して持つ局所速さ β（r > 1 のみ。r ≤ 1 は NaN） */
export function relativeSpeedToStatic(t: Tetrad, x: Float64Vec3): number {
  const r = Math.hypot(x[0], x[1], x[2]);
  if (!(r > 1)) return Number.NaN;
  return relativeSpeed(x, t.u, staticTetrad(x).u);
}

/**
 * 観測者系で「光源の方向」dir（単位ベクトル、テトラッドの x,y,z ラベル）から届く光子の 4 元運動量 k^μ。
 * 観測者が測るエネルギー E_obs = −k·u = energy。光子は −dir の方向に伝播する：k = E (u − dir^i e_i)。
 */
export function photonMomentumFromLocalDirection(
  _x: Float64Vec3,
  t: Tetrad,
  dir: Float64Vec3,
  energy = 1,
): Vec4 {
  const out: Vec4 = [0, 0, 0, 0];
  for (let m = 0; m < 4; m++) {
    out[m] = energy * (t.u[m] - dir[0] * t.e[0][m] - dir[1] * t.e[1][m] - dir[2] * t.e[2][m]);
  }
  return out;
}

/** テトラッド成分 k^â = (−k·u, k·e_x, k·e_y, k·e_z) */
export function frameComponents(x: Float64Vec3, t: Tetrad, k: Vec4): Vec4 {
  return [-metricDot(x, k, t.u), metricDot(x, k, t.e[0]), metricDot(x, k, t.e[1]), metricDot(x, k, t.e[2])];
}

/** 周波数比 g = ν_obs/ν_emit = (k·u_obs)/(k·u_emit)（同一事象で評価、または保存量で接続した値） */
export function frequencyRatio(x: Float64Vec3, k: Vec4, uEmit: Vec4, uObs: Vec4): number {
  return metricDot(x, k, uObs) / metricDot(x, k, uEmit);
}

/**
 * 無限遠の静止光源（E_∞ = −k_T）に対する観測者の周波数比 g = E_obs/E_∞。
 * dir は観測者系での光源の方向。重力青方偏移＋ドップラー（光行差込み）を含む厳密値。
 */
export function skyFrequencyRatio(x: Float64Vec3, t: Tetrad, dir: Float64Vec3): number {
  const k = photonMomentumFromLocalDirection(x, t, dir);
  return 1 / -lowerIndex(x, k)[0];
}

// ───────────────────────────── 降着円盤の温度 ─────────────────────────────

/**
 * 温度プロファイルの形 f(r) = r^{−3/4} (1 − √(r_in/r))^{1/4}（Shakura & Sunyaev 1973; Novikov & Thorne 1973 の
 * ニュートン極限。Frank, King & Raine "Accretion Power in Astrophysics" 3rd ed. 式 (5.43)）。r ≤ r_in で 0。
 */
export function novikovThorneProfile(r: number, rIn = ISCO_RADIUS): number {
  if (r <= rIn) return 0;
  return r ** -0.75 * (1 - Math.sqrt(rIn / r)) ** 0.25;
}

/** f(r) の最大位置 r = (49/36) r_in（r_in = 3 で 49/12） */
export const DISK_PROFILE_PEAK_RADIUS = (49 / 36) * ISCO_RADIUS;

/**
 * 標準円盤（Shakura–Sunyaev）の有効温度 [K]。
 *   σT⁴ = 3GMṀ / (8π R³) · (1 − √(R_in/R)),  R = r·R_s
 *   Ṁ = λ L_Edd / (η c²),  L_Edd = 4πGM m_p c / σ_T,  η = 1 − √(8/9)（シュワルツシルトの ISCO 効率）
 * 単位：r [R_s]、質量 [M☉]、λ = L/L_Edd（無次元）。T ∝ M^{−1/4}。
 * 注意：色補正（f_col ≈ 1.7）・相対論的補正（Novikov–Thorne の完全形）は含まない [APPROXIMATION]。
 */
export function shakuraSunyaevTemperatureK(r: number, massSolar: number, eddingtonRatio = 0.1): number {
  const gm = GM_SUN_SI * massSolar;
  const eta = 1 - Math.sqrt(8 / 9);
  const lEdd = (4 * Math.PI * gm * PROTON_MASS_SI * C_SI) / THOMSON_SI;
  const mdot = (eddingtonRatio * lEdd) / (eta * C_SI * C_SI);
  const rs = (2 * gm) / (C_SI * C_SI);
  const R = r * rs;
  const f = r <= ISCO_RADIUS ? 0 : 1 - Math.sqrt(ISCO_RADIUS / r);
  const t4 = (3 * gm * mdot * f) / (8 * Math.PI * SIGMA_SB_SI * R ** 3);
  return t4 ** 0.25;
}

/**
 * Page & Thorne (1974, ApJ 191, 499) の放射流束 — シュワルツシルト（a_* = 0）極限の閉形式。
 *
 * ── 導出（M = 1 の幾何単位で書き、最後に R_s = 1 へ換算）──────────────────────────────
 * Page & Thorne 式 (11b)：F(r) = (Ṁ / 4π e^{ν+ψ+μ}) f,  f = −Ω_{,r} (E − ΩL)^{−2} ∫_{r_in}^{r} (E − ΩL) L_{,r} dr
 *   シュワルツシルトの赤道面では e^{ν+ψ+μ} = r。円軌道（MTW §25.5）：
 *     Ω = r^{−3/2},  E = (1 − 2/r)/√(1 − 3/r),  L = √r/√(1 − 3/r)
 *   ⇒ E − ΩL = √(1 − 3/r),  L_{,r} = ½ r^{−1/2} (1 − 6/r)(1 − 3/r)^{−3/2},  −Ω_{,r} = (3/2) r^{−5/2}
 *   x = √(r/M) と置くと（dr = 2x dx）：(E − ΩL) L_{,r} dr = (x² − 6)/(x² − 3) dx = [1 − 3/(x² − 3)] dx
 *     ∫_{x0}^{x} = x − x₀ − (√3/2) ln[ (x − √3)(x₀ + √3) / ((x + √3)(x₀ − √3)) ],   x₀ = √6（ISCO, r = 6M）
 *   これは Page & Thorne 式 (15n) の a_* = 0 極限そのもの：x³ − 3x + 2a_* = x(x² − 3) の根は x₁ = √3, x₂ = 0, x₃ = −√3。
 *     (3/2) a_* ln(x/x₀) 項と x₂ = 0 の項は a_* = 0 で消え、x₁, x₃ の 2 項が上の 1 本の対数にまとまる。
 *   前因子：−Ω_{,r}/(E − ΩL)² = (3/2) / (x³ (x² − 3))、F = Ṁ f/(4π x²) より
 *     F = (3Ṁ / 8π M²) · B(x) / (x⁵ (x² − 3)),   B(x) = x − x₀ − (√3/2) ln[…]
 *   （注意：前因子は x⁻⁵ であって x⁻⁴ ではない。x⁻⁴ だと遠方で F ∝ r^{−5/2} となりニュートン極限と矛盾する。）
 * ニュートン基準 F_N = 3GMṀ/(8πR³) = (3Ṁ/8πM²) x⁻⁶ で割ると、相対論補正因子
 *     Q(r) = F/F_N = x B(x) / (x² − 3) → 1 − O(r^{−1/2})   （r → ∞）
 * 単位系の換算：R_s = 1 では M = 1/2 なので x = √(r/M) = √(2r)、ISCO r = 3 ⇔ x₀ = √6。
 *
 * 本関数の戻り値：pageThorneFluxFactor(r) = r⁻³ · Q(r)  [R_s 単位の無次元流束形状]
 *   物理流束は F = (3GMṀ / 8π R_s³) · pageThorneFluxFactor(r)。r ≤ 3 で厳密に 0（ゼロトルク内縁境界）。
 * 局所静止系（共動系）での流束。観測者への変換（重力赤方偏移・ドップラー）はレイトレーサーで g により行う。
 * GLSL 版：src/render/raytracer/bhPhase1Raytracer.ts の p1PageThorneFlux()（同一式）。
 */
export function pageThorneFluxFactor(r: number): number {
  if (!(r > ISCO_RADIUS)) return 0;
  const s3 = Math.sqrt(3);
  const x = Math.sqrt(2 * r);
  const x0 = Math.sqrt(6);
  const B = x - x0 - 0.5 * s3 * Math.log(((x - s3) * (x0 + s3)) / ((x + s3) * (x0 - s3)));
  const Q = (x * B) / (x * x - 3);
  return Q / (r * r * r);
}

/**
 * 流束 F(r) が最大になる半径 [R_s]（黄金分割探索。r ≈ 4.7755 R_s = 9.55 M）。
 * 参考：遠方の SS 解 r⁻³(1 − √(3/r)) との相対差は r = 10³ で 3.3%、10⁴ で 1.1%、10⁵ で 0.34%（O(r^{−1/2}) で収束）。
 */
export const PAGE_THORNE_PEAK_RADIUS: number = (() => {
  let a = 3.2;
  let b = 8;
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  for (let i = 0; i < 200; i++) {
    if (pageThorneFluxFactor(c) > pageThorneFluxFactor(d)) b = d;
    else a = c;
    c = b - gr * (b - a);
    d = a + gr * (b - a);
  }
  return 0.5 * (a + b);
})();

/** F の最大値（温度比の正規化用） */
export const PAGE_THORNE_PEAK_FLUX: number = pageThorneFluxFactor(PAGE_THORNE_PEAK_RADIUS);

/**
 * 温度比 T(r)/T_peak = (F(r)/F_peak)^{1/4}（σT⁴ = F, 黒体の有効温度）。物理温度・GPU の表示温度の両方でこの形を使う。
 */
export function pageThorneTemperatureRatio(r: number): number {
  return (pageThorneFluxFactor(r) / PAGE_THORNE_PEAK_FLUX) ** 0.25;
}

/**
 * Page & Thorne 円盤の有効温度 [K]。σT⁴ = 3GMṀ/(8π R_s³) · pageThorneFluxFactor(r)。
 *   Ṁ = λ L_Edd / (η c²),  L_Edd = 4πGM m_p c / σ_T,  η = 1 − √(8/9)（シュワルツシルト ISCO の束縛エネルギー）
 * 単位：r [R_s]、質量 [M☉]、λ = L/L_Edd。T ∝ M^{−1/4}。色補正（f_col）は含まない。
 */
export function pageThorneTemperatureK(r: number, massSolar: number, eddingtonRatio = 0.1): number {
  const gm = GM_SUN_SI * massSolar;
  const eta = 1 - Math.sqrt(8 / 9);
  const lEdd = (4 * Math.PI * gm * PROTON_MASS_SI * C_SI) / THOMSON_SI;
  const mdot = (eddingtonRatio * lEdd) / (eta * C_SI * C_SI);
  const rs = (2 * gm) / (C_SI * C_SI);
  const t4 = ((3 * gm * mdot) / (8 * Math.PI * SIGMA_SB_SI * rs ** 3)) * pageThorneFluxFactor(r);
  return t4 ** 0.25;
}

/** プランク関数 B_ν(ν, T) [W m⁻² Hz⁻¹ sr⁻¹]（Rybicki & Lightman 式 (1.51)） */
export function planckNu(nu: number, T: number): number {
  const x = (H_SI * nu) / (KB_SI * T);
  return ((2 * H_SI * nu ** 3) / (C_SI * C_SI)) / Math.expm1(x);
}

/** hν/k [K]：波長 λ [m] の光子のエネルギーを温度換算した値（GPU の帯域放射計算用） */
export function photonTemperatureK(wavelengthM: number): number {
  return (H_SI * C_SI) / (wavelengthM * KB_SI);
}

/** hν/k [K]：光子エネルギー [keV] から */
export function photonTemperatureFromKeV(keV: number): number {
  return (keV * 1.602176634e-16) / KB_SI;
}
