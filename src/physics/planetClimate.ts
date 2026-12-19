/**
 * 岩石惑星の気候の区分（ADR 0027 V4）：sandbox の岩石惑星の近接描画で、どんな表面と大気で描くかを決める。
 *
 * 単位：放射照度 S は地球の値（太陽定数 1361 W/m²、IAU 2015 B3）を 1。質量 M⊕、半径 km、速度 km/s、温度 K。
 * 出典・区分：
 *   - 平衡温度 T = (S S₀ (1 − A) / (4σ))^(1/4)（全球で熱を再配分）[ESTABLISHED]
 *   - 直下点の温度 (S S₀ / σ)^(1/4)（アルベド 0・再配分なし）[ESTABLISHED]。昼側の各点は T_ss μ₀^(1/4)
 *   - 大気の有無：宇宙の海岸線 I ∝ v_esc⁴（Zahnle & Catling 2017, ApJ 843, 122）。比例の係数は
 *     火星（大気あり）と水星（なし）の間を通るように v_esc = 5 km/s で I = 1 とする [APPROXIMATION]
 *   - 暴走温室・最大温室の放射照度：Kopparapu et al. (2013, ApJ 765, 131) の太陽型星での値 [APPROXIMATION]
 *     （恒星の温度・惑星の質量による違いは無視）
 *   - 大気を失う途中（ADR 0085）：海岸線を越えてから放射照度が ATMOSPHERE_LOSS_WIDTH_DEX（0.5 dex）増えるあいだに
 *     大気の量を 1 → 0 へ smoothstep で減らす。海岸線は惑星の歴史をまとめた統計の境で、実際の流出（熱による流体力学的な
 *     散逸・恒星風による剥ぎ取り）は数百万年以上かかる。その時間は計算せず、幅で見せる [ILLUSTRATIVE]。
 *     判定にはそれまでに受けたいちばん強い光（peakInsolation）を使い、失った大気は戻らない [APPROXIMATION]
 *   - 薄い大気（火星型）と厚い大気の境 v_esc = 7 km/s、区分ごとのアルベド：演出のための目安 [ILLUSTRATIVE]
 *   - 岩の固相線 1400 K（玄武岩の溶け始め）[APPROXIMATION]
 */

const SOLAR_CONSTANT = 1361;
const SIGMA = 5.670374419e-8;
const G_SI = 6.6743e-11;
const EARTH_MASS_KG = 5.9722e24;

/** 暴走温室の放射照度（これ以上で金星型） */
export const RUNAWAY_GREENHOUSE_S = 1.06;
/** 最大温室の放射照度（これ未満で凍った惑星） */
export const MAX_GREENHOUSE_S = 0.35;
/** 岩の固相線 [K] */
export const ROCK_SOLIDUS_K = 1400;
/** 宇宙の海岸線の基準の脱出速度 [km/s]（放射照度 1 のとき） */
export const SHORELINE_VESC_KMS = 5;
/** 薄い大気（火星型）と厚い大気の境の脱出速度 [km/s] */
export const THIN_ATMOSPHERE_VESC_KMS = 7;

/**
 * gas・ice：ガス惑星・氷惑星の雲頂（ADR 0058）。planetClimate は返さない（立つときに closeRouting が置きかえる）
 */
export type PlanetRegime = 'airless' | 'thin' | 'temperate' | 'runaway' | 'icy' | 'gas' | 'ice';

/** 区分ごとのボンドアルベド（月・火星・地球・金星・氷の惑星・木星・天王星の目安） */
export const REGIME_ALBEDO: Record<PlanetRegime, number> = { airless: 0.12, thin: 0.25, temperate: 0.3, runaway: 0.75, icy: 0.6, gas: 0.34, ice: 0.3 };

export function equilibriumTemperatureK(s: number, albedo: number): number {
  return Math.pow((Math.max(s, 0) * SOLAR_CONSTANT * (1 - albedo)) / (4 * SIGMA), 0.25);
}

export function substellarTemperatureK(s: number): number {
  return Math.pow((Math.max(s, 0) * SOLAR_CONSTANT) / SIGMA, 0.25);
}

export function escapeVelocityKms(massEarth: number, radiusKm: number): number {
  return Math.sqrt((2 * G_SI * massEarth * EARTH_MASS_KG) / (radiusKm * 1000)) / 1000;
}

/** 宇宙の海岸線の内側（大気を保てる）か */
export function retainsAtmosphere(vEscKms: number, s: number): boolean {
  return s < Math.pow(vEscKms / SHORELINE_VESC_KMS, 4);
}

/** 海岸線を越えてから大気がなくなるまでの放射照度の幅 [dex]（ADR 0085）[ILLUSTRATIVE] */
export const ATMOSPHERE_LOSS_WIDTH_DEX = 0.5;
/** 大気の量がこれ以下なら大気なし（atmosphereScattering の気圧の倍率の下限 0.02 と同じ） */
export const AIRLESS_FRACTION = 0.02;

/** 残っている大気の量（0〜1）。sPeak はそれまでに受けたいちばん強い放射照度（地球 = 1） */
export function atmosphereFraction(vEscKms: number, sPeak: number): number {
  const shore = Math.pow(vEscKms / SHORELINE_VESC_KMS, 4);
  if (!(sPeak >= shore)) return 1;
  const x = Math.min(1, Math.log10(sPeak / shore) / ATMOSPHERE_LOSS_WIDTH_DEX);
  return 1 - x * x * (3 - 2 * x);
}

/** 恒星ごとの光度 L☉ と距離 au から、放射照度（地球 = 1） */
export function insolationEarth(stars: readonly { luminosity: number; distanceAu: number }[]): number {
  let s = 0;
  for (const st of stars) if (st.distanceAu > 0) s += st.luminosity / (st.distanceAu * st.distanceAu);
  return s;
}

export interface PlanetClimate {
  regime: PlanetRegime;
  /** 放射照度（地球 = 1） */
  insolation: number;
  albedo: number;
  equilibriumK: number;
  substellarK: number;
  escapeKms: number;
  /** 昼側の一部が岩の固相線を超える（溶岩の海） */
  lava: boolean;
  /** 残っている大気の量（0〜1、ADR 0085） */
  atmosphereFraction: number;
}

/** peakS：それまでに受けたいちばん強い放射照度（省略時は今の値）。温度と区分は今の s で、大気の量は peakS で決める */
export function planetClimate(massEarth: number, radiusKm: number, s: number, peakS = s): PlanetClimate {
  const escapeKms = escapeVelocityKms(massEarth, radiusKm);
  const fraction = atmosphereFraction(escapeKms, Math.max(s, peakS));
  let regime: PlanetRegime;
  if (fraction <= AIRLESS_FRACTION) regime = 'airless';
  else if (escapeKms < THIN_ATMOSPHERE_VESC_KMS) regime = 'thin';
  else if (s >= RUNAWAY_GREENHOUSE_S) regime = 'runaway';
  else if (s < MAX_GREENHOUSE_S) regime = 'icy';
  else regime = 'temperate';
  const albedo = REGIME_ALBEDO[regime];
  const substellarK = substellarTemperatureK(s);
  return {
    regime,
    insolation: s,
    albedo,
    equilibriumK: equilibriumTemperatureK(s, albedo),
    substellarK,
    escapeKms,
    lava: substellarK >= ROCK_SOLIDUS_K,
    atmosphereFraction: regime === 'airless' ? 0 : fraction,
  };
}
