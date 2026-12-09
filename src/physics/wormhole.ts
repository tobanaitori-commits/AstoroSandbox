/**
 * 通過可能ワームホールの空間形状と光線（ヌル測地線）。SPEC §11 Phase 5（理論ラボ）。
 *
 * 計量（静的・球対称の Morris–Thorne 形式、赤方偏移関数 Φ = 0）：
 *   ds² = −c²dt² + dℓ² + r(ℓ)² (dθ² + sin²θ dφ²)
 *   ℓ ∈ (−∞, ∞) は固有動径距離。ℓ > 0 が「こちら側（A）」、ℓ < 0 が「向こう側（B）」。喉は ℓ = 0（r = ρ が最小）。
 *   出典：M. S. Morris & K. S. Thorne, Am. J. Phys. 56, 395 (1988)。
 *
 * 形状 r(ℓ)（単位系：喉の半径 ρ = 1。長さはすべて ρ 単位）：
 *   - 'ellis'：r = √(ρ² + ℓ²)（H. G. Ellis, J. Math. Phys. 14, 104 (1973)）。
 *   - 'dneg' ：|ℓ| ≤ a で r = ρ（長さ 2a の円筒）、|ℓ| > a で
 *              r = ρ + M [x arctan x − ½ ln(1 + x²)],  x = 2(|ℓ| − a)/(πM)
 *              （O. James, E. von Tunzelmann, P. Franklin, K. S. Thorne, "Visualizing Interstellar's Wormhole",
 *               Am. J. Phys. 83, 486 (2015), 式 (5)–(6)）。M は外側のレンズ効果の幅を決める長さ（"質量" に相当）。
 *              dr/dℓ = sign(ℓ)·(2/π) arctan x。M → 0 で円錐 r = ρ + |ℓ| − a。
 *   どちらも g_tt = −1 なので重力赤方偏移も潮汐的な時間の遅れもない（静止観測者の時計は遠方と同じ速さ）。
 *
 * 光線（James et al. 2015 付録 A。球対称なので光線は 1 平面内を進む）：
 *   保存量 b = p_φ（衝突係数）、規格化 p_ℓ² + b²/r² = 1（ヌル条件）。
 *   dℓ/dλ = p_ℓ,  dφ/dλ = b/r²,  dp_ℓ/dλ = b² r′/r³。
 *   r(ℓ) は |ℓ| について単調増加なので、光子球は喉 r = ρ にしかない：
 *     喉へ向かう光線は b < ρ なら喉を抜けて向こう側へ、b > ρ なら r(ℓ_t) = b で折り返してこちら側へ戻る。
 *   掃引角（φ の総変化）は求積：Φ = ∫ b dℓ / (r √(r² − b²))（ℓ について単調な区間ごと）。
 *   終端の遠方（|ℓ| = S）より外側は平坦とみなし asin(b/r(S)) を足す。
 *
 * カメラの記法：s = |ℓ_cam| ≥ 0、ψ = 光線方向と「喉へ向かう方向」のなす角（0 = 喉の中心, π = 真後ろ）。
 *   b = r(s) sin ψ、臨界角 ψ_c = asin(ρ / r(s))（喉の見かけの角半径）。ψ < ψ_c の光線は喉を抜ける。
 */

export type WormholeShape = 'ellis' | 'dneg';
export const WORMHOLE_SHAPES: readonly WormholeShape[] = ['ellis', 'dneg'];

/** 形状パラメータ（ρ = 1 単位）。ellis では a, M は使わない */
export interface WormholeGeometry {
  shape: WormholeShape;
  /** 円筒部の半長 a [ρ] */
  a: number;
  /** レンズ幅 M [ρ]（> 0） */
  M: number;
}

/** dneg の M の下限（M → 0 は円錐の角になり数値的に扱いにくい） */
export const DNEG_MIN_M = 1e-6;

/** r(ℓ) [ρ] */
export function wormholeRadius(l: number, g: WormholeGeometry): number {
  const s = Math.abs(l);
  if (g.shape === 'ellis') return Math.sqrt(1 + s * s);
  if (s <= g.a) return 1;
  const M = Math.max(g.M, DNEG_MIN_M);
  const x = (2 * (s - g.a)) / (Math.PI * M);
  return 1 + M * (x * Math.atan(x) - 0.5 * Math.log1p(x * x));
}

/** dr/dℓ */
export function wormholeRadiusSlope(l: number, g: WormholeGeometry): number {
  const sign = l < 0 ? -1 : 1;
  const s = Math.abs(l);
  if (g.shape === 'ellis') return l / Math.sqrt(1 + s * s);
  if (s <= g.a) return 0;
  const M = Math.max(g.M, DNEG_MIN_M);
  const x = (2 * (s - g.a)) / (Math.PI * M);
  return sign * (2 / Math.PI) * Math.atan(x);
}

/** d²r/dℓ²（ellis：1/r³、dneg：円筒部 0、外側 (4/(π²M)) / (1 + x²)） */
export function wormholeRadiusCurvature(l: number, g: WormholeGeometry): number {
  const s = Math.abs(l);
  if (g.shape === 'ellis') return 1 / Math.pow(1 + s * s, 1.5);
  if (s <= g.a) return 0;
  const M = Math.max(g.M, DNEG_MIN_M);
  const x = (2 * (s - g.a)) / (Math.PI * M);
  return 4 / (Math.PI * Math.PI * M * (1 + x * x));
}

/**
 * アインシュタイン方程式 G = 8πG T/c⁴ が要求する物質（正規直交基底・静止観測者）。幾何単位（ρ = 1, c = G = 1 の 8π T）：
 *   8π ρ_E = G_t̂t̂ = (1 − r′² − 2 r r″)/r²,  8π p_ℓ = G_ℓ̂ℓ̂ = (r′² − 1)/r²,  8π p_⊥ = G_θ̂θ̂ = r″/r。
 *   ρ_E + p_ℓ = −2r″/(8π r)：喉が外へ広がる（flare-out, r″ > 0）所では必ず負 ＝ ヌルエネルギー条件の破れ（"エキゾチック物質"）。
 *   出典：Morris & Thorne (1988) 式 (14)、Visser, "Lorentzian Wormholes" (1995) §11。
 * 戻り値は 8πT の成分（単位 1/ρ²）。
 */
export function wormholeStress(l: number, g: WormholeGeometry): { energyDensity: number; radialPressure: number; tangentialPressure: number } {
  const r = wormholeRadius(l, g);
  const r1 = wormholeRadiusSlope(l, g);
  const r2 = wormholeRadiusCurvature(l, g);
  return {
    energyDensity: (1 - r1 * r1 - 2 * r * r2) / (r * r),
    radialPressure: (r1 * r1 - 1) / (r * r),
    tangentialPressure: r2 / r,
  };
}

const C_M_S = 299_792_458;
const G_SI = 6.674_30e-11;

/** wormholeStress を SI に換算（喉の半径 ρ [m]）：エネルギー密度 [J/m³]・圧力 [Pa] = 成分 × c⁴/(8πG ρ²) */
export function wormholeStressSI(l: number, g: WormholeGeometry, throatRadiusM: number): {
  energyDensityJm3: number;
  radialPressurePa: number;
  tangentialPressurePa: number;
} {
  const k = C_M_S ** 4 / (8 * Math.PI * G_SI * throatRadiusM * throatRadiusM);
  const st = wormholeStress(l, g);
  return { energyDensityJm3: k * st.energyDensity, radialPressurePa: k * st.radialPressure, tangentialPressurePa: k * st.tangentialPressure };
}

/**
 * ヌルエネルギー条件の破れが最も強い所：min_ℓ (ρc² + p_ℓ) とその位置 |ℓ|（SI、喉の半径 ρ [m]）。
 * ellis は喉、dneg は円筒の縁 |ℓ| = a のすぐ外（r″ が最大）。走査は 0 ≤ |ℓ| ≤ a + 20 + 10M を 400 分割。
 */
export function wormholeNecMinimumSI(g: WormholeGeometry, throatRadiusM: number): { valueJm3: number; ell: number } {
  const end = (g.shape === 'dneg' ? g.a + 10 * g.M : 0) + 20;
  let best = { valueJm3: Infinity, ell: 0 };
  // dneg の最初の点は円筒の縁のすぐ外（r″ が不連続に最大になる所）
  const edge = g.shape === 'dneg' ? g.a + 1e-9 : 0;
  for (let i = 0; i <= 400; i++) {
    const l = i === 0 ? edge : (end * i) / 400;
    const st = wormholeStressSI(l, g, throatRadiusM);
    const v = st.energyDensityJm3 + st.radialPressurePa;
    if (v < best.valueJm3) best = { valueJm3: v, ell: l };
  }
  return best;
}

/** r(s_t) = b となる s_t ≥ 0（b ≤ ρ なら折り返さないので null） */
export function wormholeTurningPoint(b: number, g: WormholeGeometry): number | null {
  if (!(b > 1)) return null;
  if (g.shape === 'ellis') return Math.sqrt(b * b - 1);
  let lo = g.a;
  let hi = g.a + 1;
  while (wormholeRadius(hi, g) < b) hi = g.a + 2 * (hi - g.a);
  for (let i = 0; i < 200 && hi - lo > 1e-15 * (1 + hi); i++) {
    const mid = 0.5 * (lo + hi);
    if (wormholeRadius(mid, g) < b) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** 第 1 種完全楕円積分 K(k)（母数 k、算術幾何平均） */
export function ellipticK(k: number): number {
  let a = 1;
  let b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 40 && Math.abs(a - b) > 1e-16 * a; i++) {
    const an = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = an;
  }
  return Math.PI / (2 * a);
}

/** 臨界角 ψ_c = asin(ρ / r(s))（カメラから見た喉の角半径） */
export function criticalPsi(s: number, g: WormholeGeometry): number {
  return Math.asin(Math.min(1, 1 / wormholeRadius(s, g)));
}

/** 求積の遠方カットオフ [ρ]（これより外は平坦とみなす） */
function farCutoff(s: number): number {
  return Math.max(1e5, 100 * s);
}

/** 対数刻み Simpson の区間数（参照値） */
export const QUAD_INTERVALS = 160;
/** LUT（毎フレーム作り直しうる）で使う区間数。参照値との差は 10⁻³ rad 未満（テストで確認） */
export const LUT_QUAD_INTERVALS = 64;
/** s − s0 の下限（端点特異性の回避。切り捨て分は O(√ε) で無視できる） */
const QUAD_EPS = 1e-11;

/**
 * I(s0, s1) = ∫_{s0}^{s1} b ds / (r √(r² − b²))。
 * dneg の円筒部 |ℓ| ≤ a では r = ρ = 1 で被積分関数が定数 b/√(1 − b²) なので解析的に足し、
 * 残り（s ≥ a）は円筒の縁 s = a を起点に対数写像する（臨界付近の縁の急な変化を解像するため）。
 */
function sweepIntegral(s0: number, s1: number, b: number, g: WormholeGeometry, intervals: number): number {
  if (g.shape === 'dneg' && s0 < g.a) {
    const end = Math.min(s1, g.a);
    const cyl = b < 1 ? ((end - s0) * b) / Math.sqrt((1 - b) * (1 + b)) : Infinity;
    return cyl + (s1 > g.a ? logSimpson(g.a, s1, b, g, intervals) : 0);
  }
  return logSimpson(s0, s1, b, g, intervals);
}

/** s = s0 + e^q と置いて q について Simpson 則（端点 s0 が折り返し点でも被積分関数が滑らかになる） */
function logSimpson(s0: number, s1: number, b: number, g: WormholeGeometry, intervals: number): number {
  const span = s1 - s0;
  if (!(span > 0) || b === 0) return 0;
  const eps = QUAD_EPS * (1 + s0);
  const q0 = Math.log(eps);
  const q1 = Math.log(span);
  if (q1 <= q0) return 0;
  const n = 2 * Math.ceil(intervals / 2);
  const h = (q1 - q0) / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const e = Math.exp(q0 + i * h);
    const r = wormholeRadius(s0 + e, g);
    const d = (r - b) * (r + b);
    const f = d > 0 ? (b * e) / (r * Math.sqrt(d)) : 0;
    sum += (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2) * f;
  }
  // 端点 s0 が折り返し点（r(s0) = b）なら、切り捨てた [s0, s0 + ε] の寄与 ≈ 2b√ε / (r √(2 r r′)) を足す
  const r0 = wormholeRadius(s0, g);
  let endpoint = 0;
  if ((r0 - b) * (r0 + b) <= 1e-9 * b * b) {
    const slope = wormholeRadiusSlope(s0 + eps, g);
    if (slope > 0) endpoint = (2 * b * Math.sqrt(eps)) / (r0 * Math.sqrt(2 * r0 * slope));
  }
  return (sum * h) / 3 + endpoint;
}

/** 遠方 S から無限遠までの残り（平坦近似）：asin(b / r(S)) */
function farTail(S: number, b: number, g: WormholeGeometry): number {
  return Math.asin(Math.min(1, b / wormholeRadius(S, g)));
}

export interface WormholeRayResult {
  /** 喉を抜けて向こう側の空へ出たか */
  crosses: boolean;
  /** 掃引角 Φ [rad]（カメラの角度位置から、光線が届く遠方の天球上の位置までの角度。光線の接線方向に測る） */
  phi: number;
}

/**
 * カメラ（|ℓ| = s）から角度 ψ で出した光線の行き先（求積。シェーダの LUT はこの値）。
 * 光線の向きは過去向きに辿っても同じ（静的計量）なので、「その方向に見える空の位置」を与える。
 */
export function wormholeDeflection(s: number, psi: number, g: WormholeGeometry, intervals = QUAD_INTERVALS): WormholeRayResult {
  const I = (s0: number, s1: number, b: number) => sweepIntegral(s0, s1, b, g, intervals);
  const rc = wormholeRadius(s, g);
  const b = rc * Math.sin(psi);
  const S = farCutoff(s);
  const tail = farTail(S, b, g);
  if (psi > Math.PI / 2) {
    // 外向き：そのまま遠方へ
    return { crosses: false, phi: I(s, S, b) + tail };
  }
  const st = wormholeTurningPoint(b, g);
  if (st === null) {
    // 喉を抜ける：s → 0 → 向こう側の ∞
    return { crosses: true, phi: I(0, s, b) + I(0, S, b) + tail };
  }
  // 折り返し：s → s_t → こちら側の ∞
  const t = Math.min(st, s);
  return { crosses: false, phi: I(t, s, b) + I(t, S, b) + tail };
}

/** ヌル条件 H = p_ℓ² + b²/r²（= 1 に保たれる）。state = [ℓ, φ, p_ℓ] */
export function wormholeHamiltonian(state: readonly [number, number, number], b: number, g: WormholeGeometry): number {
  const r = wormholeRadius(state[0], g);
  return state[2] * state[2] + (b * b) / (r * r);
}

function rayDerivatives(l: number, p: number, b: number, g: WormholeGeometry): [number, number, number] {
  const r = wormholeRadius(l, g);
  const r2 = r * r;
  return [p, b / r2, (b * b * wormholeRadiusSlope(l, g)) / (r2 * r)];
}

export interface WormholeRayTrace extends WormholeRayResult {
  /** 積分中の |H − 1| の最大値 */
  maxNullError: number;
  steps: number;
}

/**
 * 参照実装：測地線方程式を RK4 で直接積分（テスト用。求積 wormholeDeflection の独立な検証）。
 * 刻み h = 0.003 (1 + |ℓ|)、|ℓ| > farL で外向きになったら終了し、平坦近似の残り asin(b/r) を足す。
 */
export function traceWormholeRayRK4(s: number, psi: number, g: WormholeGeometry, farL = 2000): WormholeRayTrace {
  const b = wormholeRadius(s, g) * Math.sin(psi);
  let l = s;
  let phi = 0;
  let p = -Math.cos(psi);
  let maxNullError = 0;
  let steps = 0;
  for (; steps < 2_000_000; steps++) {
    if (Math.abs(l) > farL && l * p > 0) break;
    const h = 0.003 * (1 + Math.abs(l));
    const k1 = rayDerivatives(l, p, b, g);
    const k2 = rayDerivatives(l + 0.5 * h * k1[0], p + 0.5 * h * k1[2], b, g);
    const k3 = rayDerivatives(l + 0.5 * h * k2[0], p + 0.5 * h * k2[2], b, g);
    const k4 = rayDerivatives(l + h * k3[0], p + h * k3[2], b, g);
    l += (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    phi += (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    p += (h / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
    maxNullError = Math.max(maxNullError, Math.abs(wormholeHamiltonian([l, phi, p], b, g) - 1));
  }
  phi += farTail(l, b, g);
  return { crosses: l < 0, phi, maxNullError, steps };
}

// ───────────────────────────── シェーダ用の 1 次元 LUT ─────────────────────────────

/** LUT の片側のテクセル数（内側 = 喉を抜ける ψ < ψ_c、外側 = ψ > ψ_c） */
export const WORMHOLE_LUT_HALF = 320;

/**
 * テクセル番号 → ψ。両側とも ψ_c に向かって刻みが細かくなる（Φ が ψ_c で対数発散するため）：
 *   内側 i ∈ [0, n)：x = (i + ½)/n, ψ = ψ_c (1 − (1 − x)²)
 *   外側 i ∈ [n, 2n)：x = (i − n + ½)/n, ψ = ψ_c + (π − ψ_c) x²
 */
export function lutIndexToPsi(i: number, n: number, psiC: number): number {
  if (i < n) {
    const x = (i + 0.5) / n;
    return psiC * (1 - (1 - x) * (1 - x));
  }
  const x = (i - n + 0.5) / n;
  return psiC + (Math.PI - psiC) * x * x;
}

/** ψ → 連続的なテクセル位置（lutIndexToPsi の逆。シェーダと同じ式） */
export function psiToLutPosition(psi: number, n: number, psiC: number): number {
  if (psi < psiC) {
    const x = 1 - Math.sqrt(Math.max(0, 1 - psi / psiC));
    return x * n - 0.5;
  }
  const x = Math.sqrt(Math.max(0, (psi - psiC) / (Math.PI - psiC)));
  return n + x * n - 0.5;
}

export interface WormholeLut {
  /** RGBA float：R = Φ [rad], G = 喉を抜けるなら 1 */
  data: Float32Array;
  psiCrit: number;
  half: number;
}

/** カメラ |ℓ| = s での LUT（形状と s が変わったときだけ作り直す） */
export function buildWormholeLut(s: number, g: WormholeGeometry, half = WORMHOLE_LUT_HALF): WormholeLut {
  const psiCrit = criticalPsi(s, g);
  const data = new Float32Array(2 * half * 4);
  for (let i = 0; i < 2 * half; i++) {
    const r = wormholeDeflection(s, lutIndexToPsi(i, half, psiCrit), g, LUT_QUAD_INTERVALS);
    data[4 * i] = r.phi;
    data[4 * i + 1] = i < half ? 1 : 0;
  }
  return { data, psiCrit, half };
}
