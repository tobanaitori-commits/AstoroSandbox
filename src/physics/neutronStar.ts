/**
 * 中性子星の表面重力レンズとパルサー灯台モデル（Milestone 2C, CPU float64 参照実装）。
 *
 * ── 単位系・座標系 ─────────────────────────────────────────────────────────────
 * 外部時空はシュワルツシルト（球対称・自転の時空への影響は無視）。コンパクト度 u = R_s/R（無次元）、角度は rad。
 *   α：星表面の静止観測者が測る、光の射出方向と局所鉛直のなす角
 *   ψ：星の中心から見た「射出点」と「無限遠の観測者」のなす角
 * 灯台モデルの座標系：星の中心が原点、自転軸 +y。観測者は方位角 0（+z 側）、仰角（赤道面から）observerElevRad。
 *   磁軸 m(φ) = (sin χ sin φ, cos χ, sin χ cos φ)（χ：磁軸の傾き、φ：自転位相）。GLSL（neutronStarRaytracer.ts）と同一。
 *
 * ── 出典 ──────────────────────────────────────────────────────────────────────
 *   - K. R. Pechenick, C. Ftaclas & J. M. Cohen, ApJ 274, 846 (1983)（厳密な曲げ角の積分）
 *   - A. M. Beloborodov, ApJ 566, L85 (2002)（近似 1 − cos α = (1 − u)(1 − cos ψ)）
 *   - V. Radhakrishnan & D. J. Cooke, Astrophys. Lett. 3, 225 (1969)（回転する双極磁場の灯台幾何）
 */
import { C_SI, schwarzschildRadiusKm } from './schwarzschild';

/** u = R_s / R */
export function compactness(massSolar: number, radiusKm: number): number {
  return schwarzschildRadiusKm(massSolar) / radiusKm;
}

/**
 * 遠方から見える星の円盤の半径（臨界光線の衝突パラメータ）R/√(1 − u)。
 * R ≥ 1.5 R_s（u ≤ 2/3）で成り立つ。
 */
export function apparentRadiusKm(radiusKm: number, u: number): number {
  return radiusKm / Math.sqrt(1 - u);
}

/** 表面の静止点から無限遠への重力赤方偏移 z：1 + z = 1/√(1 − u) */
export function surfaceRedshift(u: number): number {
  return 1 / Math.sqrt(1 - u) - 1;
}

/** α → 90° では置換後の上端付近が急になる。2048 分割で ψ の誤差は 1e-7 rad 未満 */
const SIMPSON_PANELS = 2048;

function simpson(f: (x: number) => number, a: number, b: number): number {
  const h = (b - a) / SIMPSON_PANELS;
  let s = f(a) + f(b);
  for (let i = 1; i < SIMPSON_PANELS; i++) s += (i % 2 === 1 ? 4 : 2) * f(a + i * h);
  return (s * h) / 3;
}

/**
 * 厳密な曲げ角 ψ(α)（0 ≤ α ≤ π/2, 0 ≤ u < 2/3）。
 *   ψ = ∫_0^1 σ dx / √(1 − σ² x² (1 − u x)),   x = R/r,   σ = b/R = sin α / √(1 − u)
 * x = 1 − t² と置くと根号内は cos²α + σ² t² h(x)、h = (1 + x) − u (1 + x + x²) > 0。
 * α → π/2 の端点特異性と t ~ cos α/σ の急な立ち上がりは t = (cos α/σ) sinh s の置換で除く。
 * u ≥ 2/3（表面が光子球の内側）は定義域外で NaN。
 */
export function exactBendingAngle(alpha: number, u: number): number {
  if (!(u >= 0 && u < 2 / 3)) return Number.NaN;
  if (!(alpha > 0)) return 0;
  const a = Math.min(alpha, Math.PI / 2);
  const sigma = Math.sin(a) / Math.sqrt(1 - u);
  const h = (t: number) => {
    const x = 1 - t * t;
    return 1 + x - u * (1 + x + x * x);
  };
  const k = Math.cos(a) / sigma;
  if (k < 1e-9) return simpson((t) => 2 / Math.sqrt(h(t)), 0, 1);
  return simpson((s) => {
    const sh = Math.sinh(s);
    const t = Math.min(k * sh, 1);
    return (2 * k * sh * Math.cosh(s)) / Math.sqrt(1 + h(t) * sh * sh);
  }, 0, Math.asinh(1 / k));
}

/** Beloborodov (2002) の近似：1 − cos ψ = (1 − cos α)/(1 − u) */
export function beloborodovBendingAngle(alpha: number, u: number): number {
  return Math.acos(Math.max(-1, 1 - (1 - Math.cos(alpha)) / (1 - u)));
}

/** 遠方の観測者から見える最大の中心角 ψ_max = ψ(π/2) */
export function maxVisibleAngle(u: number): number {
  return exactBendingAngle(Math.PI / 2, u);
}

/** 遠方の観測者に見える表面積の割合 (1 − cos ψ_max)/2。ψ_max ≥ π なら全表面（1） */
export function visibleSurfaceFraction(u: number): number {
  const psi = maxVisibleAngle(u);
  if (psi >= Math.PI) return 1;
  return (1 - Math.cos(psi)) / 2;
}

// ───────────────────────────── パルサーの灯台モデル ─────────────────────────────

export function pulsarMagneticAxis(phaseRad: number, magneticTiltRad: number): [number, number, number] {
  const s = Math.sin(magneticTiltRad);
  return [s * Math.sin(phaseRad), Math.cos(magneticTiltRad), s * Math.cos(phaseRad)];
}

/**
 * 観測者が受ける相対フラックス [0, 1]。両極のビームを、磁軸と視線のなす角 θ のガウス分布で表す
 * （beamHalfAngleRad が半値半幅）。星の近くでのビームの重力レンズと光の到達時間差は無視する [APPROXIMATION]。
 */
export function pulsarBeamFlux(phaseRad: number, observerElevRad: number, magneticTiltRad: number, beamHalfAngleRad: number): number {
  const m = pulsarMagneticAxis(phaseRad, magneticTiltRad);
  const cos = m[1] * Math.sin(observerElevRad) + m[2] * Math.cos(observerElevRad);
  const beam = (c: number) => {
    const theta = Math.acos(Math.min(1, Math.max(-1, c)));
    return Math.exp(-Math.LN2 * (theta / beamHalfAngleRad) ** 2);
  };
  return Math.min(1, beam(cos) + beam(-cos));
}

/** パルス音の音量。同じ瞬間のフラックスだけで決まる（記憶を持たない）ので、映像との位相差はない */
export function pulsarAudioGainFromFlux(flux: number, volume: number): number {
  const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
  return clamp01(flux) * clamp01(volume);
}

/** 画面上の自転の上限 [Hz]。1 回転に最大 2 パルスなので、点滅は毎秒 3 回以下（WCAG 2.3.1） */
export const DISPLAY_SPIN_MAX_HZ = 1.5;
const DISPLAY_SPIN_MIN_HZ = 0.25;
const PHYSICAL_SPIN_MIN_HZ = 0.5;
const PHYSICAL_SPIN_MAX_HZ = 716;

/** 実際の自転周波数 [Hz] → 画面の自転周波数 [Hz]（対数的に圧縮したスローモーション [ILLUSTRATIVE]） */
export function displaySpinHz(spinHz: number): number {
  const f = Math.min(PHYSICAL_SPIN_MAX_HZ, Math.max(PHYSICAL_SPIN_MIN_HZ, spinHz));
  const s = Math.log(f / PHYSICAL_SPIN_MIN_HZ) / Math.log(PHYSICAL_SPIN_MAX_HZ / PHYSICAL_SPIN_MIN_HZ);
  return Math.min(spinHz, DISPLAY_SPIN_MIN_HZ * (DISPLAY_SPIN_MAX_HZ / DISPLAY_SPIN_MIN_HZ) ** s);
}

/** 赤道の自転速度 β（表面の静止観測者が測る値）= 2π f R / (c √(1 − u)) */
export function equatorialSurfaceSpeed(spinHz: number, radiusKm: number, u: number): number {
  return (2 * Math.PI * spinHz * radiusKm * 1000) / (C_SI * Math.sqrt(1 - u));
}

const GM_SUN_SI = 1.32712440018e20;
const EARTH_G_SI = 9.80665;

/**
 * 半径 r / R_s の静止観測者から見た「外の宇宙へ脱出できる円錐」の半頂角 α_crit [rad]（天頂から測る）。
 * 出典：MTW §25.6、Nemiroff, Am. J. Phys. 61, 619 (1993)（sin α_crit = (3√3/2) √(1 − R_s/r) / (r/R_s)）。
 * r ≥ 1.5 R_s（光子球の外）では水平面より上の全光線が脱出するため π/2。
 */
export function surfaceEscapeConeHalfAngleRad(rOverRs: number): number {
  if (!(rOverRs > 1)) return Number.NaN;
  if (rOverRs >= 1.5) return Math.PI / 2;
  const s = (1.5 * Math.sqrt(3) * Math.sqrt(1 - 1 / rOverRs)) / rOverRs;
  return Math.asin(Math.min(1, Math.max(0, s)));
}

/**
 * 中性子星の表面（半径 starRadiusRs [R_s]）またはその上空（observerRadiusRs [R_s]）で
 * 見かけの地平線が水平面からどれだけ上／下に見えるか θ_h [rad]（MTW §25.6、Nemiroff 1993）。
 *   - θ_h > 0：地平線が目の高さより上にせり上がり「すり鉢の底」にいるように見える（R < 1.5 R_s）
 *   - θ_h = 0：見かけの地平線がちょうど水平（R = 1.5 R_s）
 *   - θ_h < 0：水平より下に丸く沈んで見える（R > 1.5 R_s）
 */
export function surfaceApparentHorizonElevationRad(starRadiusRs: number, observerRadiusRs: number): number {
  if (!(starRadiusRs > 1) || !(observerRadiusRs >= starRadiusRs)) return Number.NaN;
  if (starRadiusRs < 1.5 && observerRadiusRs < 1.5) {
    return Math.PI / 2 - surfaceEscapeConeHalfAngleRad(observerRadiusRs);
  }
  if (starRadiusRs < 1.5) {
    const s = (1.5 * Math.sqrt(3) * Math.sqrt(1 - 1 / observerRadiusRs)) / observerRadiusRs;
    return -(Math.PI / 2 - Math.asin(Math.min(1, Math.max(0, s))));
  }
  const bStar = starRadiusRs / Math.sqrt(1 - 1 / starRadiusRs);
  const bObs = observerRadiusRs / Math.sqrt(1 - 1 / observerRadiusRs);
  return -(Math.PI / 2 - Math.asin(Math.min(1, Math.max(0, bStar / bObs))));
}

/**
 * 観測者の全天 4π steradian のうち「外の宇宙（星空）」が占める割合（0〜1）。
 * 立体角 Ω = 2π (1 − sin θ_h) → 割合 = (1 − sin θ_h) / 2。
 */
export function surfaceSkyFraction(starRadiusRs: number, observerRadiusRs: number): number {
  const th = surfaceApparentHorizonElevationRad(starRadiusRs, observerRadiusRs);
  if (!Number.isFinite(th)) return Number.NaN;
  return 0.5 * (1 - Math.sin(th));
}

/**
 * 中性子星表面での固有重力加速度 g_proper = GM / (R² √(1 − R_s/R))（地球重力 g₀ = 9.80665 m/s² 単位）。
 */
export function surfaceProperGravityG(massSolar: number, radiusKm: number): number {
  const u = compactness(massSolar, radiusKm);
  if (!(massSolar > 0) || !(radiusKm > 0) || !(u < 1)) return Number.NaN;
  const rM = radiusKm * 1000;
  return (GM_SUN_SI * massSolar) / (rM * rM * Math.sqrt(1 - u)) / EARTH_G_SI;
}
