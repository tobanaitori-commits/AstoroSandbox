/**
 * 白色矮星・褐色矮星・ガス惑星と環の諸元と解析式（Milestone 2C）。
 *
 * ── 単位系・座標系 ─────────────────────────────────────────────────────────────
 * 入力は M☉ / M_J / M⊕, km, K。戻り値の物理量は SI（kg/m³, m/s², s, rad/s）。
 * 環の半径は惑星の赤道半径 R_p を単位とする。惑星中心が原点、自転軸と環の法線が +y。
 *
 * ── 出典 ──────────────────────────────────────────────────────────────────────
 *   - 公称値 GM☉, GM_J, GM⊕, R_J, R⊕：IAU 2015 Resolution B3
 *   - Sirius B：H. E. Bond et al., ApJ 840, 70 (2017)（1.018 M☉, 0.0081 R☉, 約 25,370 K）。表示は丸めた代表値
 *   - Chandrasekhar 限界：S. Chandrasekhar, ApJ 74, 81 (1931)（C/O 組成で約 1.44 M☉）
 *   - 褐色矮星の質量範囲：A. Burrows et al., Rev. Mod. Phys. 73, 719 (2001)（境界は組成に依存する概数）
 *   - 土星と環の半径：NASA Saturn Fact Sheet / Saturnian Rings Fact Sheet
 *   - 流体ロッシュ限界：E. Roche (1849)；C. D. Murray & S. F. Dermott, "Solar System Dynamics" §4.8
 */
import { C_SI, GM_SUN_SI, schwarzschildRadiusKm } from './schwarzschild';

const G_SI = 6.6743e-11;
/** 公称 GM [m³/s²]（IAU 2015 B3） */
const GM_JUPITER_SI = 1.2668653e17;
const GM_EARTH_SI = 3.986004e14;
export const JUPITER_RADIUS_KM = 71492;
export const EARTH_RADIUS_KM = 6371;

/** 平均密度 [kg/m³]。扁平率 f の回転楕円体（体積 4π/3 R_eq³ (1 − f)） */
function meanDensity(gm: number, equatorialRadiusKm: number, flattening = 0): number {
  const r = equatorialRadiusKm * 1000;
  return gm / G_SI / (((4 * Math.PI) / 3) * r ** 3 * (1 - flattening));
}

function surfaceGravity(gm: number, radiusKm: number): number {
  return gm / (radiusKm * 1000) ** 2;
}

// ───────────────────────────── 白色矮星 ─────────────────────────────

export const CHANDRASEKHAR_LIMIT_SOLAR = 1.44;

export const WHITE_DWARF = { massSolar: 1.02, radiusKm: 5840, tempK: 25200 } as const;

export function whiteDwarfProperties() {
  const { massSolar, radiusKm } = WHITE_DWARF;
  const gm = GM_SUN_SI * massSolar;
  const redshiftZ = 1 / Math.sqrt(1 - schwarzschildRadiusKm(massSolar) / radiusKm) - 1;
  return {
    densityKgM3: meanDensity(gm, radiusKm),
    surfaceGravity: surfaceGravity(gm, radiusKm),
    redshiftZ,
    /** 分光で「視線速度」として測られる量 c·z [km/s] */
    redshiftVelocityKmS: (C_SI * redshiftZ) / 1000,
    radiusEarth: radiusKm / EARTH_RADIUS_KM,
  };
}

// ───────────────────────────── 褐色矮星 ─────────────────────────────

export const DEUTERIUM_BURNING_MIN_MJ = 13;
export const HYDROGEN_BURNING_MIN_MJ = 80;

export const BROWN_DWARF = { massJupiter: 47, radiusJupiter: 0.95, tempK: 1300 } as const;

export type SubstellarRegime = 'planet' | 'deuterium' | 'star';

export function substellarRegime(massJupiter: number): SubstellarRegime {
  if (massJupiter < DEUTERIUM_BURNING_MIN_MJ) return 'planet';
  return massJupiter < HYDROGEN_BURNING_MIN_MJ ? 'deuterium' : 'star';
}

export function brownDwarfProperties() {
  const gm = GM_JUPITER_SI * BROWN_DWARF.massJupiter;
  const radiusKm = BROWN_DWARF.radiusJupiter * JUPITER_RADIUS_KM;
  return {
    radiusKm,
    densityKgM3: meanDensity(gm, radiusKm),
    surfaceGravity: surfaceGravity(gm, radiusKm),
    regime: substellarRegime(BROWN_DWARF.massJupiter),
  };
}

// ───────────────────────────── ガス惑星と環 ─────────────────────────────

export const GAS_GIANT = {
  massEarth: 95.2,
  equatorialRadiusKm: 60268,
  flattening: 0.098,
  /** 自転周期 [s]（約 10 時間 39 分） */
  rotationPeriodS: 38360,
  /** 環の粒子の実効密度 [kg/m³]（隙間の多い氷の塊の代表値。氷そのものは約 917）[APPROXIMATION] */
  ringParticleDensity: 600,
} as const;

/** 流体天体のロッシュ限界 r = 2.44 R_p (ρ_p/ρ_s)^(1/3)（戻り値は planetRadius と同じ単位） */
export function fluidRocheLimit(planetRadius: number, planetDensity: number, satelliteDensity: number): number {
  return 2.44 * planetRadius * Math.cbrt(planetDensity / satelliteDensity);
}

/** ケプラー角速度 Ω = √(GM/r³) [rad/s]。rKm は軌道半径、gm は [m³/s²]。扁平による項（J2）は無視する */
export function keplerAngularVelocity(rKm: number, gm: number): number {
  const r = rKm * 1000;
  return Math.sqrt(gm / (r * r * r));
}

export function keplerPeriodSeconds(rKm: number, gm: number): number {
  return (2 * Math.PI) / keplerAngularVelocity(rKm, gm);
}

export const RING_INNER_RP = 1.24;
export const RING_OUTER_RP = 2.32;

/**
 * 主な環と空隙（内縁, 外縁 [R_p], 代表的な光学的厚み）。境界の半径は観測値 [OBSERVED]、
 * 厚みの値は代表値 [APPROXIMATION]。GLSL（compactShaders.ts）はこの表から生成する。
 */
export const RING_SEGMENTS: readonly { inner: number; outer: number; tau: number }[] = [
  { inner: 1.24, outer: 1.527, tau: 0.12 }, // C 環
  { inner: 1.527, outer: 1.951, tau: 1.6 }, // B 環
  { inner: 1.951, outer: 2.027, tau: 0.1 }, // カッシーニの空隙
  { inner: 2.027, outer: 2.214, tau: 0.65 }, // A 環
  { inner: 2.214, outer: 2.2195, tau: 0.01 }, // エンケの空隙
  { inner: 2.2195, outer: 2.27, tau: 0.55 }, // A 環の外側
  { inner: 2.27, outer: 2.32, tau: 0.04 }, // 外縁の淡い部分
];

export function ringOpticalDepth(rRp: number): number {
  for (const s of RING_SEGMENTS) if (rRp >= s.inner && rRp < s.outer) return s.tau;
  return 0;
}

export function gasGiantProperties() {
  const gm = GM_EARTH_SI * GAS_GIANT.massEarth;
  const { equatorialRadiusKm, flattening } = GAS_GIANT;
  const densityKgM3 = meanDensity(gm, equatorialRadiusKm, flattening);
  return {
    gm,
    densityKgM3,
    polarRadiusKm: equatorialRadiusKm * (1 - flattening),
    surfaceGravity: surfaceGravity(gm, equatorialRadiusKm),
    rocheLimitRp: fluidRocheLimit(1, densityKgM3, GAS_GIANT.ringParticleDensity),
  };
}
