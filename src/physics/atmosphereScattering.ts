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
    ozone: a.ozoneAbsorptionPerM.map((k) => k * dO) as Rgb,
  };
}

/** 地面から天頂への透過率 exp(−τ)（RGB） */
export function zenithTransmittance(a: AtmosphereParams): Rgb {
  const R = a.planetRadiusM;
  const d = opticalDepthAlongRay([0, R, 0], [0, 1, 0], a, 2000);
  return [0, 1, 2].map((i) => Math.exp(-(d.rayleigh[i] + d.mie + d.ozone[i]))) as Rgb;
}

/** 地平線方向の光学的厚さ / 天頂の光学的厚さ の漸近形 √(πR/(2H)) */
export function chapmanGrazingFactor(R: number, H: number): number {
  return Math.sqrt((Math.PI * R) / (2 * H));
}
