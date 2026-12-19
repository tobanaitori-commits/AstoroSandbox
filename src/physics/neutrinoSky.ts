/**
 * ニュートリノで見る空（ADR 0089）：天体ごとのニュートリノの数と、観測点での流束。
 *
 * 単位：数の割合は 個/s、流束は 個/cm²/s、距離は R☉（サンドボックスの単位、ADR 0016）。
 *
 * 出典：
 *  - 太陽：4p → ⁴He + 2e⁺ + 2ν_e、Q = 26.731 MeV。反応 1 回で ν 2 個。L☉ = 3.828 × 10²⁶ W（IAU 2015 B3）。
 *    1 au の全流束 ≈ 6.5 × 10¹⁰ /cm²/s（Bahcall, Serenelli & Basu 2005, ApJ 621, L85）。
 *  - ν が持ち去るエネルギーの割合：pp 連鎖で約 2.3%（Bahcall 1989『Neutrino Astrophysics』表 6.1 の平均エネルギーから）、
 *    CNO 循環で ¹³N（平均 0.706 MeV）と ¹⁵O（0.996 MeV）の 1.70 MeV / 26.73 MeV ≈ 6.4%。
 *    1.0〜1.5 M☉ のあいだは線形でつなぐ（近似。実際は中心温度で決まる）。
 *  - 地球ニュートリノ（U・Th・K の反電子ニュートリノ）：地表の流束は U・Th で約 4 × 10⁶、K を足して約 2 × 10⁷ /cm²/s
 *    （Šrámek et al. 2013, EPSL 361, 356 / Borexino 2020, PRD 101, 012009）。地球全体で約 6 × 10²⁵ 個/s とおく。
 *    ほかの岩石惑星は質量に比例（重元素の量を質量で代える、図示）。ガス惑星は重元素の核を 20 M⊕ までで打ち切る。
 *  - 重力崩壊型超新星：結合エネルギー約 3 × 10⁴⁶ J を平均約 12 MeV の ν で約 10 秒に放つ → 約 1.6 × 10⁵⁸ 個
 *    （SN 1987A の観測、Hirata et al. 1987 / Bionta et al. 1987）。時間変化は時定数 3 秒の指数関数で近似。
 */

import { AU, EARTH_MASS, R_SUN_M } from '../world/units';

const MEV_J = 1.602176634e-13;
const L_SUN_W = 3.828e26;
const Q_HE_MEV = 26.731;

/** 太陽が出すニュートリノの数 [個/s]（4p → He で 2 個） */
export const SOLAR_NU_RATE = (2 * L_SUN_W) / (Q_HE_MEV * MEV_J);

/** 距離 [R☉] での流束 [個/cm²/s] */
export function neutrinoFluxAt(ratePerS: number, distanceRsun: number): number {
  if (!(ratePerS > 0) || !(distanceRsun > 0)) return 0;
  const dCm = distanceRsun * R_SUN_M * 100;
  return ratePerS / (4 * Math.PI * dCm * dCm);
}

/** 1 au での太陽ニュートリノの流束 [個/cm²/s]（表示の基準） */
export const SOLAR_NU_FLUX_1AU = neutrinoFluxAt(SOLAR_NU_RATE, AU);

/** 水素を燃やす星で ν が持ち去るエネルギーの割合（pp → CNO） */
export function stellarNeutrinoEnergyFraction(massSolar: number): number {
  const pp = 0.023;
  const cno = 0.064;
  if (!(massSolar > 1)) return pp;
  if (massSolar >= 1.5) return cno;
  return pp + ((cno - pp) * (massSolar - 1)) / 0.5;
}

/** 恒星のニュートリノの数 [個/s]。光度 [L☉] に比例（水素燃焼の反応の数で数える） */
export function stellarNeutrinoRate(luminositySolar: number): number {
  if (!(luminositySolar > 0)) return 0;
  return SOLAR_NU_RATE * luminositySolar;
}

/** 地球の地球ニュートリノの数 [個/s] */
export const GEO_NU_RATE_EARTH = 6e25;

/** 惑星の地球ニュートリノ [個/s]（質量 M☉。重元素の核の上限 20 M⊕、図示） */
export function geoNeutrinoRate(massSolar: number): number {
  if (!(massSolar > 0)) return 0;
  return (GEO_NU_RATE_EARTH * Math.min(massSolar, 20 * EARTH_MASS)) / EARTH_MASS;
}

/** 超新星で出るニュートリノの総数 */
export const SN_NU_TOTAL = 3e46 / (12 * MEV_J);
/** 超新星のニュートリノの時定数 [s] */
export const SN_NU_TAU_S = 3;

/** 崩壊からの経過 [s] での超新星ニュートリノの数 [個/s] */
export function supernovaNeutrinoRate(elapsedS: number): number {
  if (!(elapsedS >= 0)) return 0;
  return (SN_NU_TOTAL / SN_NU_TAU_S) * Math.exp(-elapsedS / SN_NU_TAU_S);
}

/** 表示の幅（桁） */
export const NU_DISPLAY_DECADES = 8;

/**
 * 画素に入る流束 → 表示の明るさ 0〜1（対数）。
 * 基準は 1 au の太陽（ゲイン 0 でほぼ 1）。ゲインは桁で、上げると暗い源が見える。
 */
export function neutrinoDisplayLevel(fluxPerCm2s: number, gainDecades: number): number {
  if (!(fluxPerCm2s > 0)) return 0;
  const v = (Math.log10(fluxPerCm2s / SOLAR_NU_FLUX_1AU) + gainDecades + NU_DISPLAY_DECADES) / NU_DISPLAY_DECADES;
  return Math.max(0, Math.min(1, v));
}
