/**
 * 惑星の大気の散乱（ADR 0027 V3、映像品質トラック）。GLSL 側（src/render/atmosphere/atmosphereGlsl.ts）と同じ式。
 *
 * 単位：SI（m）。RGB は代表波長 (680, 550, 440) nm。
 * 出典：
 *   - レイリー・ミーの係数と高さの尺度：Bruneton & Neyret (2008) "Precomputed Atmospheric Scattering"、
 *     Hillaire (2020) "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"（地球の標準値）[ESTABLISHED]
 *   - オゾンの吸収：Hillaire (2020) の層（高さ 25 km を中心に幅 30 km の三角形）[APPROXIMATION]
 *   - ミーの位相関数：Cornette & Shanks (1992) [APPROXIMATION]
 *   - 地平線の光学的厚さ：チャップマン関数の漸近形 √(πR/(2H)) [ESTABLISHED]
 */
export type Rgb = [number, number, number];

export interface AtmosphereParams {
  planetRadiusM: number;
  /** 大気の上端の高さ [m] */
  topM: number;
  rayleighScatteringPerM: Rgb;
  rayleighScaleHeightM: number;
  mieScatteringPerM: number;
  mieExtinctionPerM: number;
  mieScaleHeightM: number;
  mieG: number;
  /** オゾンの吸収 [1/m]（層の中心での値）。層の中心の高さと半幅 [m] */
  ozoneAbsorptionPerM: Rgb;
  ozoneCenterM: number;
  ozoneHalfWidthM: number;
  /** ミーの粒子（塵）の色ごとの吸収 [1/m]（地表の値、ミーと同じ高さの尺度）。火星の塵が青を吸う */
  mieAbsorptionPerM?: Rgb;
  /** 地面のアルベド（多重散乱の表の地面の反射。既定 0.3） */
  groundAlbedo?: number;
}

export const EARTH_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 6_371_000,
  topM: 100_000,
  rayleighScatteringPerM: [5.802e-6, 13.558e-6, 33.1e-6],
  rayleighScaleHeightM: 8000,
  mieScatteringPerM: 3.996e-6,
  mieExtinctionPerM: 4.44e-6,
  mieScaleHeightM: 1200,
  mieG: 0.8,
  ozoneAbsorptionPerM: [0.65e-6, 1.881e-6, 0.085e-6],
  ozoneCenterM: 25_000,
  ozoneHalfWidthM: 15_000,
};

/**
 * 火星の大気（ADR 0027 V4）[APPROXIMATION]：
 *   - レイリー：地表 610 Pa・210 K の数密度（地球の海面の 0.83 %）× CO₂ の断面積（空気の 2.45 倍、Sneep & Ubachs 2005）
 *   - 塵：可視の光学的厚さ 0.5（Lemmon et al. 2015 のふつうの値）、高さの尺度 11 km（よく混ざる）、
 *     単一散乱アルベド (0.98, 0.95, 0.80)（Wolff et al. 2009）、非対称因子 0.63（Tomasko et al. 1999）
 */
const MARS_RAYLEIGH_SCALE = 0.0083 * 2.45;
const MARS_DUST_EXT = 0.5 / 11_100;
export const MARS_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 3_389_500,
  topM: 80_000,
  rayleighScatteringPerM: EARTH_ATMOSPHERE.rayleighScatteringPerM.map((k) => k * MARS_RAYLEIGH_SCALE) as Rgb,
  rayleighScaleHeightM: 11_100,
  mieScatteringPerM: MARS_DUST_EXT * 0.95,
  mieExtinctionPerM: MARS_DUST_EXT * 0.95,
  mieScaleHeightM: 11_100,
  mieG: 0.63,
  ozoneAbsorptionPerM: [0, 0, 0],
  ozoneCenterM: 25_000,
  ozoneHalfWidthM: 15_000,
  mieAbsorptionPerM: [0.02, 0.05, 0.2].map((a) => MARS_DUST_EXT * a) as Rgb,
  groundAlbedo: 0.25,
};

/**
 * 金星の雲頂（高度 70 km、約 3.7 kPa・230 K）より上の大気（ADR 0027 V4）[APPROXIMATION]。雲頂を「地面」とする。
 *   - レイリー：数密度は地球の海面の 4.6 % × CO₂ の断面積 2.45 倍、高さの尺度 4.9 km（kT/mg）
 *   - 上層のもや：光学的厚さ約 0.15、高さの尺度 4 km、非対称因子 0.7（硫酸の微粒子）
 * 大気の下層（92 bar）と雲の層の多重散乱は描かない（雲頂の明るさはアルベドで決める）。
 */
export const VENUS_CLOUD_TOP_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 6_122_000,
  topM: 60_000,
  rayleighScatteringPerM: EARTH_ATMOSPHERE.rayleighScatteringPerM.map((k) => k * 0.046 * 2.45) as Rgb,
  rayleighScaleHeightM: 4_900,
  mieScatteringPerM: 0.15 / 4_000,
  mieExtinctionPerM: 0.15 / 4_000,
  mieScaleHeightM: 4_000,
  mieG: 0.7,
  ozoneAbsorptionPerM: [0, 0, 0],
  ozoneCenterM: 25_000,
  ozoneHalfWidthM: 15_000,
  mieAbsorptionPerM: [0, 0.02, 0.1].map((a) => (0.15 / 4_000) * a) as Rgb,
  // 雲頂（硫酸の雲）のアルベド
  groundAlbedo: 0.75,
};

/**
 * ガス惑星の雲頂（1 bar）より上の大気（ADR 0058）[APPROXIMATION]。木星の値で、土星もこれで描く（雲頂を「地面」とする、金星と同じ考え）。
 *   - レイリー：1 bar・165 K の数密度は地球の海面の 1.72 倍、H₂・He の散乱断面積は空気の約 0.23 倍
 *     （H₂ の分極率から、Dalgarno & Williams 1962 の目安）→ 地球の係数の 0.40 倍。高さの尺度 kT/(μ m_u g) = 24 km（μ = 2.3、g = 24.8 m/s²）。
 *     鉛直の光学的厚さ（550 nm）は約 0.13（土星は H = 52 km で約 0.3 だが、半径の単位で焼き込むので木星の値で代表させる）
 *   - 上層のもや：光学的厚さ約 0.2、高さの尺度 30 km、非対称因子 0.65、青をわずかに吸う（黄色みのもや）
 *   - 雲頂（アンモニアの氷の雲）のアルベド 0.5
 */
export const GAS_GIANT_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 71_492_000,
  topM: 300_000,
  rayleighScatteringPerM: EARTH_ATMOSPHERE.rayleighScatteringPerM.map((k) => k * 0.4) as Rgb,
  rayleighScaleHeightM: 24_000,
  mieScatteringPerM: 0.2 / 30_000,
  mieExtinctionPerM: 0.2 / 30_000,
  mieScaleHeightM: 30_000,
  mieG: 0.65,
  ozoneAbsorptionPerM: [0, 0, 0],
  ozoneCenterM: 25_000,
  ozoneHalfWidthM: 15_000,
  mieAbsorptionPerM: [0.01, 0.03, 0.08].map((a) => (0.2 / 30_000) * a) as Rgb,
  groundAlbedo: 0.5,
};

/** 氷惑星のメタンの吸収の層の半幅 [m]（3 H）。三角形の分布の鉛直の柱は 半幅 / 2 */
const ICE_CH4_HALF_WIDTH_M = 82_500;
/** 雲頂から上のメタンの鉛直の吸収の光学的厚さ（赤・緑・青の代表波長） */
export const ICE_CH4_TAU: Rgb = [1.2, 0.2, 0.03];

/**
 * 氷惑星（天王星・海王星）の雲頂（1 bar）より上の大気（ADR 0058）[APPROXIMATION]。天王星の値で、海王星もこれで描く。
 *   - レイリー：1 bar・76 K の数密度は地球の海面の 3.7 倍 × H₂・He の断面積 0.23 倍 → 地球の係数の 0.86 倍。
 *     高さの尺度 27.5 km（μ = 2.64、g = 8.69 m/s²）。鉛直の光学的厚さ（550 nm）は約 0.3
 *   - メタン（体積比 2.3 %）：赤（619・727 nm の帯）を強く吸い、青緑の色になる。吸収の層（オゾンの項を流用）を雲頂から 3 H まで
 *     三角形の分布で置き、鉛直の光学的厚さを赤 1.2・緑 0.2・青 0.03 にする（Irwin et al. 2024 の色を目安に合わせた値）
 *   - 上層のもや：光学的厚さ約 0.1
 *   - 雲頂（硫化水素の氷の雲）のアルベド 0.55
 */
export const ICE_GIANT_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 25_559_000,
  topM: 300_000,
  rayleighScatteringPerM: EARTH_ATMOSPHERE.rayleighScatteringPerM.map((k) => k * 0.86) as Rgb,
  rayleighScaleHeightM: 27_500,
  mieScatteringPerM: 0.1 / 30_000,
  mieExtinctionPerM: 0.1 / 30_000,
  mieScaleHeightM: 30_000,
  mieG: 0.65,
  ozoneAbsorptionPerM: ICE_CH4_TAU.map((t) => t / (ICE_CH4_HALF_WIDTH_M / 2)) as Rgb,
  ozoneCenterM: 0,
  ozoneHalfWidthM: ICE_CH4_HALF_WIDTH_M,
  groundAlbedo: 0.55,
};

/** タイタン型の濃い有機もや大気 [APPROXIMATION] */
export const TITAN_HAZE_ATMOSPHERE: AtmosphereParams = {
  planetRadiusM: 2_575_000,
  topM: 250_000,
  rayleighScatteringPerM: EARTH_ATMOSPHERE.rayleighScatteringPerM.map((k) => k * 1.5) as Rgb,
  rayleighScaleHeightM: 40_000,
  mieScatteringPerM: 3.5e-5,
  mieExtinctionPerM: 4.0e-5,
  mieScaleHeightM: 45_000,
  mieG: 0.72,
  ozoneAbsorptionPerM: [0, 0, 0],
  ozoneCenterM: 25_000,
  ozoneHalfWidthM: 15_000,
  mieAbsorptionPerM: [0.3e-5, 1.4e-5, 3.8e-5],
  groundAlbedo: 0.22,
};

/**
 * 大気成分コード（0=自動, 1=N₂/O₂, 2=CO₂+塵, 3=H₂/He, 4=H₂+CH₄, 5=N₂+有機もや）・気圧倍率・もや倍率から実効大気を組み立てる
 */
export function resolveAtmosphereParams(base: AtmosphereParams, comp: number, pressure: number, haze: number): AtmosphereParams {
  const tpl =
    comp === 1 ? EARTH_ATMOSPHERE
      : comp === 2 ? MARS_ATMOSPHERE
        : comp === 3 ? GAS_GIANT_ATMOSPHERE
          : comp === 4 ? ICE_GIANT_ATMOSPHERE
            : comp === 5 ? TITAN_HAZE_ATMOSPHERE
              : base;
  if (tpl === base && Math.abs(pressure - 1) < 1e-4 && Math.abs(haze - 1) < 1e-4) return base;
  const p = Math.max(0.02, Math.min(10, pressure));
  const hz = Math.max(0, Math.min(5, haze));
  const mAbs = tpl.mieAbsorptionPerM ?? [0, 0, 0];
  return {
    ...tpl,
    rayleighScatteringPerM: [tpl.rayleighScatteringPerM[0] * p, tpl.rayleighScatteringPerM[1] * p, tpl.rayleighScatteringPerM[2] * p],
    ozoneAbsorptionPerM: [tpl.ozoneAbsorptionPerM[0] * p, tpl.ozoneAbsorptionPerM[1] * p, tpl.ozoneAbsorptionPerM[2] * p],
    mieScatteringPerM: tpl.mieScatteringPerM * p * hz,
    mieExtinctionPerM: tpl.mieExtinctionPerM * p * hz,
    mieAbsorptionPerM: [mAbs[0] * p * hz, mAbs[1] * p * hz, mAbs[2] * p * hz],
  };
}

/** レイリーの位相関数 3/(16π)(1 + μ²) */
export function rayleighPhase(mu: number): number {
  return (3 / (16 * Math.PI)) * (1 + mu * mu);
}

/** Cornette–Shanks のミーの位相関数（規格化済み） */
export function miePhaseCornetteShanks(mu: number, g: number): number {
  const g2 = g * g;
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + mu * mu))) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * mu, 1.5));
}

function ozoneDensity(h: number, a: AtmosphereParams): number {
  return Math.max(0, 1 - Math.abs(h - a.ozoneCenterM) / a.ozoneHalfWidthM);
}

export interface OpticalDepth {
  rayleigh: Rgb;
  mie: number;
  ozone: Rgb;
  /** ミーの粒子の吸収（色ごと） */
  mieAbsorption: Rgb;
}

/** 点 origin から方向 dir（単位）へ大気の上端までの光学的厚さ（中点則、n 区間）。地面に当たれば地面まで */
export function opticalDepthAlongRay(
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  a: AtmosphereParams,
  n = 256,
): OpticalDepth {
  const top = a.planetRadiusM + a.topM;
  const b = origin[0] * dir[0] + origin[1] * dir[1] + origin[2] * dir[2];
  const c = origin[0] ** 2 + origin[1] ** 2 + origin[2] ** 2 - top * top;
  const tMax = -b + Math.sqrt(Math.max(b * b - c, 0));
  const dt = tMax / n;
  let dR = 0;
  let dM = 0;
  let dO = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * dt;
    const r = Math.hypot(origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t);
    const h = r - a.planetRadiusM;
    if (h < 0) break;
    dR += Math.exp(-h / a.rayleighScaleHeightM) * dt;
    dM += Math.exp(-h / a.mieScaleHeightM) * dt;
    dO += ozoneDensity(h, a) * dt;
  }
  return {
    rayleigh: a.rayleighScatteringPerM.map((k) => k * dR) as Rgb,
    mie: a.mieExtinctionPerM * dM,
    mieAbsorption: (a.mieAbsorptionPerM ?? [0, 0, 0]).map((k) => k * dM) as Rgb,
    ozone: a.ozoneAbsorptionPerM.map((k) => k * dO) as Rgb,
  };
}

/** 地面から天頂への透過率 exp(−τ)（RGB） */
export function zenithTransmittance(a: AtmosphereParams): Rgb {
  const R = a.planetRadiusM;
  const d = opticalDepthAlongRay([0, R, 0], [0, 1, 0], a, 2000);
  return [0, 1, 2].map((i) => Math.exp(-(d.rayleigh[i] + d.mie + d.ozone[i] + d.mieAbsorption[i]))) as Rgb;
}

/** 地平線方向の光学的厚さ / 天頂の光学的厚さ の漸近形 √(πR/(2H)) */
export function chapmanGrazingFactor(R: number, H: number): number {
  return Math.sqrt((Math.PI * R) / (2 * H));
}
