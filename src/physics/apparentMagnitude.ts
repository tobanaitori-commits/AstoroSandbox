/**
 * 太陽の光を反射して光る天体の見かけの等級（ADR 0042 追記）。単位：距離は au、角は rad。
 *
 * - 絶対等級 H（r = Δ = 1 au、位相角 0）：H = 5 log₁₀(1329 km / (D √p))（D は直径、p は幾何アルベド。Pravec & Harris 2007, Icarus 190, 250）。
 * - 位相：大気のある天体・ガス惑星はランベルト球 Φ(α) = ((π − α) cos α + sin α) / π（Russell 1916）、大気のない天体は H, G 系
 *   （Bowell et al. 1989、G = 0.15）[APPROXIMATION：金星・水星の実測の位相曲線（Mallama & Hilton 2018）とは ±0.3 等ほど違う、土星の環は入れない]。
 * - 人工衛星：標準等級 m₁₀₀₀（距離 1000 km・位相角 90°）から m = m₁₀₀₀ + 5 log₁₀(Δ / 1000 km) − 2.5 log₁₀(Φ(α) / Φ(90°))（ランベルト球）[APPROXIMATION]。
 */

/** H [mag]：直径 [km]・幾何アルベド */
export function absoluteMagnitude(diameterKm: number, albedo: number): number {
  return 5 * Math.log10(1329 / (diameterKm * Math.sqrt(Math.max(albedo, 1e-4))));
}

/** ランベルト球の位相関数（Φ(0) = 1） */
export function lambertPhase(alpha: number): number {
  const a = Math.min(Math.max(alpha, 0), Math.PI);
  return ((Math.PI - a) * Math.cos(a) + Math.sin(a)) / Math.PI;
}

/** H, G 系の位相関数（Φ(0) = 1） */
export function hgPhase(alpha: number, G = 0.15): number {
  const t = Math.tan(Math.min(Math.max(alpha, 0), Math.PI * 0.999) / 2);
  const p1 = Math.exp(-3.33 * t ** 0.63);
  const p2 = Math.exp(-1.87 * t ** 1.22);
  return (1 - G) * p1 + G * p2;
}

export type PhaseLaw = 'lambert' | 'hg';

/** 見かけの等級：H、太陽からの距離 r・観測者からの距離 Δ [au]、位相角 α */
export function reflectedMagnitude(H: number, rAu: number, deltaAu: number, alpha: number, law: PhaseLaw): number {
  const phi = law === 'lambert' ? lambertPhase(alpha) : hgPhase(alpha);
  return H + 5 * Math.log10(rAu * deltaAu) - 2.5 * Math.log10(Math.max(phi, 1e-12));
}

/** 人工衛星の見かけの等級：標準等級 m₁₀₀₀、距離 [km]、位相角 */
export function satelliteMagnitude(std1000: number, rangeKm: number, alpha: number): number {
  return std1000 + 5 * Math.log10(rangeKm / 1000) - 2.5 * Math.log10(Math.max(lambertPhase(alpha), 1e-12) / lambertPhase(Math.PI / 2));
}

/** 人工衛星の標準等級（名前から。Heavens-Above・McCants の値の目安）[APPROXIMATION]。ないものは小さな探査機の目安 */
export const SATELLITE_STD_MAG: Record<string, number> = { ISS: -1.3, Hubble: 2.2, Tiangong: 0, 'Himawari-9': 4 };
export const DEFAULT_PROBE_STD_MAG = 5;
