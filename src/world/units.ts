/**
 * サンドボックスの単位系（ADR 0016 §2.1）：太陽単位、G = 1。
 *
 *   質量 M☉、長さ R☉ = 6.957 × 10⁸ m（IAU 2015 B3 の名目値）、
 *   時間 t₀ = √(R☉³ / GM☉)（GM☉ = 1.32712440018 × 10²⁰ m³/s²、IAU 2015 B3）≈ 1592.9 s、
 *   光速 c = c_SI · t₀ / R☉ ≈ 686.4。
 *
 * 座標系：慣性系のデカルト座標（右手系、y が上）。
 */

export const GM_SUN_SI = 1.32712440018e20;
export const R_SUN_M = 6.957e8;
export const C_SI = 299792458;

/** 時間の単位 t₀ [s] */
export const T0_SECONDS = Math.sqrt((R_SUN_M * R_SUN_M * R_SUN_M) / GM_SUN_SI);
/** 光速（太陽単位） */
export const C = (C_SI * T0_SECONDS) / R_SUN_M;
/** 1 km（R☉ 単位） */
export const KM = 1000 / R_SUN_M;
/** 1 au（R☉ 単位） */
export const AU = 1.495978707e11 / R_SUN_M;
/** 1 年（ユリウス年、t₀ 単位） */
export const YEAR = (365.25 * 86400) / T0_SECONDS;
/** 速度 1（R☉/t₀）を km/s に */
export const KM_PER_S_PER_UNIT = R_SUN_M / 1000 / T0_SECONDS;
/** 地球・木星の質量（M☉）と半径（R☉） */
export const EARTH_MASS = 3.003489e-6;
export const EARTH_RADIUS = 6371 * KM;
export const JUPITER_MASS = 9.547919e-4;
export const JUPITER_RADIUS = 71492 * KM;

/** シュワルツシルト半径 2GM/c²（R☉） */
export function schwarzschildRadius(massSolar: number): number {
  return (2 * massSolar) / (C * C);
}
