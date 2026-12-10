/**
 * 日食の幾何（ADR 0029）
 *
 * - discOverlapFraction：角半径 α の太陽円盤のうち、角半径 β・中心離角 θ の月円盤に隠される面積の割合。
 *   小角近似の平面円 2 つの交わり（レンズ形）の面積公式。[ESTABLISHED]
 * - eclipseVisibility：観測点から見た太陽円盤の見えている割合（周辺減光は無視）。limbDarkenedVisibility は周縁減光を入れた明るさの割合。
 * - umbraRadiusAt：月の後方 x の位置での本影の半径（負なら本影が届かない＝金環）。相似三角形。[ESTABLISHED]
 * - baumbachCorona：K+F コロナの面輝度（太陽円盤中心に対する比）。r は太陽半径単位の天球面上の距離。
 *   出典 Baumbach (1937), Astron. Nachr. 263, 121：B(r)/B☉ = 1e-6 (0.0532 r^-2.5 + 1.425 r^-7 + 2.565 r^-17)。
 *   本来は円盤の平均輝度に対する比だが、ここでは中心輝度との差（周辺減光 ~0.8 倍）を無視する。[APPROXIMATE]
 *
 * 単位：角度はラジアン、距離は同じ単位ならなんでもよい（テストでは km）。
 */

export type Vec3 = readonly [number, number, number];

/** 太陽円盤（α）のうち月円盤（β、離角 θ）に覆われる面積の割合 0..1 */
export function discOverlapFraction(alpha: number, beta: number, theta: number): number {
  if (alpha <= 0) return 0;
  const d = Math.abs(theta);
  if (d >= alpha + beta) return 0;
  if (d <= beta - alpha) return 1; // 月が太陽を完全に覆う
  if (d <= alpha - beta) return (beta * beta) / (alpha * alpha); // 月が太陽の内側
  // レンズ形の面積
  const a2 = alpha * alpha, b2 = beta * beta;
  const ca = Math.min(1, Math.max(-1, (d * d + a2 - b2) / (2 * d * alpha)));
  const cb = Math.min(1, Math.max(-1, (d * d + b2 - a2) / (2 * d * beta)));
  const k = Math.sqrt(Math.max(0, (-d + alpha + beta) * (d + alpha - beta) * (d - alpha + beta) * (d + alpha + beta)));
  const area = a2 * Math.acos(ca) + b2 * Math.acos(cb) - 0.5 * k;
  return Math.min(1, Math.max(0, area / (Math.PI * a2)));
}

/** 太陽の周縁減光の係数（線形則 I(μ) = 1 − u(1 − μ)、可視光 550 nm で u ≈ 0.6。Neckel & Labs 1994, Sol. Phys. 153, 91 の目安）[APPROXIMATION] */
export const SUN_LIMB_DARKENING_U = 0.6;

// 4 点のガウス・ルジャンドル（[−1, 1]）
const GL4_X = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
const GL4_W = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];

/**
 * 周縁減光のある太陽円盤（α）のうち、月円盤（β、離角 θ）に隠されずに見えている明るさの割合 0..1（小角の平面近似）。
 * 太陽の中心から x = ρ/α の輪のうち月に隠される弧の割合 c(x) = acos((ρ² + θ² − β²)/(2ρθ))/π を、
 * ∫ I(x)(1 − c(x)) x dx / ∫ I(x) x dx で積分する。c の折れ目 x = |β − θ|/α・(β + θ)/α で区間を分け、
 * 各区間を μ = √(1 − x²) で 4 点のガウス・ルジャンドル（縁の √ の急な変化を避ける）。皆既の直前に残る細い縁は暗いので、
 * 面積の割合（discOverlapFraction）より暗くなる。
 */
export function limbDarkenedVisibility(alpha: number, beta: number, theta: number, u = SUN_LIMB_DARKENING_U): number {
  if (!(alpha > 0)) return 1;
  const d = Math.abs(theta);
  if (d >= alpha + beta) return 1;
  if (d <= beta - alpha) return 0;
  const cov = (x: number) => {
    const rho = x * alpha;
    if (d < 1e-12 * alpha || rho <= 0) return rho < beta ? 1 : 0;
    const X = (rho * rho + d * d - beta * beta) / (2 * rho * d);
    return Math.acos(Math.min(1, Math.max(-1, X))) / Math.PI;
  };
  const cuts = [0, Math.min(1, Math.abs(beta - d) / alpha), Math.min(1, (beta + d) / alpha), 1].sort((p, q) => p - q);
  let num = 0;
  for (let k = 0; k < 3; k++) {
    // x ∈ [x0, x1] → μ ∈ [μ1, μ0]、x dx = −μ dμ
    const m0 = Math.sqrt(1 - cuts[k] * cuts[k]);
    const m1 = Math.sqrt(1 - cuts[k + 1] * cuts[k + 1]);
    const half = (m0 - m1) / 2;
    if (half <= 0) continue;
    for (let j = 0; j < 4; j++) {
      const mu = m1 + half * (1 + GL4_X[j]);
      const x = Math.sqrt(Math.max(0, 1 - mu * mu));
      num += GL4_W[j] * half * (1 - u * (1 - mu)) * (1 - cov(x)) * mu;
    }
  }
  const den = (1 - u) / 2 + u / 3;
  return Math.min(1, Math.max(0, num / den));
}

function sub(a: Vec3, b: Vec3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** 観測点 p から見た太陽（中心 s・半径 rs）の、遮蔽天体（中心 m・半径 rm）に隠されずに見える割合 */
export function eclipseVisibility(p: Vec3, s: Vec3, rs: number, m: Vec3, rm: number): number {
  const ds = sub(s, p), dm = sub(m, p);
  const ls = len(ds), lm = len(dm);
  if (lm >= ls || lm <= rm) return lm <= rm ? 0 : 1; // 遮蔽天体が太陽より遠い／観測点が内部
  const alpha = Math.asin(Math.min(1, rs / ls));
  const beta = Math.asin(Math.min(1, rm / lm));
  const c = (ds[0] * dm[0] + ds[1] * dm[1] + ds[2] * dm[2]) / (ls * lm);
  const theta = Math.acos(Math.min(1, Math.max(-1, c)));
  return 1 - discOverlapFraction(alpha, beta, theta);
}

/** 太陽–月の距離 D、半径 rs・rm、月の後方 x での本影の半径（負なら本影が届かない） */
export function umbraRadiusAt(D: number, rs: number, rm: number, x: number): number {
  return rm - (x * (rs - rm)) / D;
}

/** Baumbach のコロナ面輝度（太陽円盤の面輝度に対する比）。r は太陽半径単位（r ≥ 1） */
export function baumbachCorona(r: number): number {
  const x = Math.max(1, r);
  return 1e-6 * (0.0532 * x ** -2.5 + 1.425 * x ** -7 + 2.565 * x ** -17);
}

/**
 * 太陽のまわりの光暈（大気の塵・水滴の前方への回折、circumsolar aureole）の定数 K [sr⁻¹ rad²]：放射輝度 L(θ) = K E / θ²
 * （E は太陽の放射照度、θ は太陽の中心からの角）。θ⁻² の落ち方と、澄んだ空の周辺光比（CSR、0.27〜3.5° の積分 / 円盤）約 0.5% から
 * K ≈ 3×10⁻⁴（Buie, Monger & Dey 2003, Solar Energy 74, 381 の CSR の範囲の澄んだ側）[APPROXIMATION]。
 * 分子の散乱（空の青）とミー散乱の滑らかな位相関数では太陽のすぐそばの明るさが 2〜3 桁足りず、部分日食でコロナが見えてしまう。
 */
export const AUREOLE_K = 3e-4;

/** 光暈の面輝度（太陽円盤の面輝度に対する比）：v π K θs² / θ²。v は見えている円盤の割合、θs は太陽の見かけの半径 [rad] */
export function aureoleRatio(theta: number, thetaSun: number, visible: number): number {
  return (visible * Math.PI * AUREOLE_K * thetaSun * thetaSun) / Math.max(theta * theta, thetaSun * thetaSun);
}

/** 日食の遮蔽天体の最大数（シェーダーの uOcc の数と同じ） */
export const ECLIPSE_MAX_OCCLUDERS = 2;

/**
 * 惑星（中心 planet・半径 rp）のどこかから見て恒星の円盤に掛かりうる天体を、見かけの大きい順に最大 2 個。
 * 位置は惑星の中心から、惑星の半径の単位で返す。条件は惑星の中心から見た離角 ≤ α + β + 視差（rp / 距離）。
 */
export function eclipseOccluders(
  planet: Vec3,
  rp: number,
  star: { pos: Vec3; radius: number },
  bodies: readonly { pos: Vec3; radius: number; id?: number }[],
): { pos: [number, number, number]; radius: number; id?: number }[] {
  const ds = sub(star.pos, planet);
  const ls = len(ds);
  if (!(ls > 0) || !(rp > 0)) return [];
  const alpha = Math.asin(Math.min(1, star.radius / ls));
  const out: { pos: [number, number, number]; radius: number; beta: number; id?: number }[] = [];
  for (const b of bodies) {
    const dm = sub(b.pos, planet);
    const lm = len(dm);
    if (!(lm > rp) || lm >= ls) continue;
    const along = (dm[0] * ds[0] + dm[1] * ds[1] + dm[2] * ds[2]) / ls;
    if (along <= 0) continue;
    const beta = Math.asin(Math.min(1, b.radius / lm));
    const theta = Math.acos(Math.min(1, Math.max(-1, along / lm)));
    if (theta > alpha + beta + Math.asin(Math.min(1, rp / lm))) continue;
    out.push({ pos: [dm[0] / rp, dm[1] / rp, dm[2] / rp], radius: b.radius / rp, beta, ...(b.id !== undefined ? { id: b.id } : {}) });
  }
  out.sort((a, b) => b.beta - a.beta);
  return out.slice(0, ECLIPSE_MAX_OCCLUDERS).map(({ beta: _b, ...o }) => o);
}

// ── 立っている惑星の影が空の天体に落ちる（月食、ADR 0038）──────────────────

/** 大気による地球の影の拡大（本影・半影の半径を 2% 大きく。Chauvenet の 1/50、Explanatory Supplement 1961）[APPROXIMATION] */
export const SHADOW_ENLARGEMENT = 1.02;
/** 本影の中心の明るさ（大気で屈折した光、満月に対する比）。Danjon L ≈ 2〜3 の皆既月食で中心が 1×10⁻⁴、縁で約 4×10⁻³ [APPROXIMATION] */
export const UMBRA_CENTER_LIGHT = 1e-4;
export const UMBRA_EDGE_GAIN = 3.6;

/**
 * 惑星（半径 1、原点）の影の中の点 P（原点からの距離 r、半径の単位）が受ける光の割合。
 * sep：P から見た恒星の中心と惑星の中心の離角 [rad]（P から恒星と反対向きに惑星があれば 0）、sunRadius：恒星の見かけの半径 [rad]。
 * white：恒星の円盤の見えている面積の割合（discOverlapFraction、周縁減光は無視）、red：大気で屈折した赤い光（大気のある惑星だけ、満月に対する比）。
 */
export function planetShadowLight(r: number, sep: number, sunRadius: number, atmosphere: boolean): { white: number; red: number } {
  const beta = Math.asin(Math.min(1, 1 / Math.max(r, 1))) * (atmosphere ? SHADOW_ENLARGEMENT : 1);
  const white = 1 - discOverlapFraction(sunRadius, beta, sep);
  // 屈折の光：本影（恒星を完全に隠す所）の中心から縁へ指数で明るく、影の外では white に埋もれる
  const umbra = Math.max(beta - sunRadius, 1e-9);
  const u = Math.min(sep / umbra, 1.2);
  const red = atmosphere ? UMBRA_CENTER_LIGHT * Math.exp(UMBRA_EDGE_GAIN * u) * (1 - white) : 0;
  return { white, red };
}
