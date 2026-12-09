/**
 * 潮汐破壊事象 TDE（Milestone 3B, SPEC §8.3, §10.5）。
 *
 * 単位系：SI（質量の引数は M☉、恒星半径は R☉）。座標系：BH 中心が原点、軌道面は xy、近点は +x。
 *
 * 式と出典：
 *   - 流体ロッシュ限界（潮汐破壊半径）r_t = 2.44 R_* (M_BH/M_*)^(1/3)（SPEC §8.3 の係数）[ESTABLISHED]
 *   - 地平面 r_+ = (1 + √(1 − χ²)) GM/c²（Kerr）[ESTABLISHED]
 *   - Hills 条件：r_t ≤ r_+ なら壊れる前に呑み込まれる（Hills 1975, Nature 254, 295）[ESTABLISHED]
 *   - 破片の比エネルギー幅 Δε = ±G M_BH R_* / r_p²（凍結近似：Lacy, Townes & Hollenbach 1982）[APPROXIMATION]
 *     ※ 数値計算では幅は r_p よりも r_t で決まるという結果がある（Stone et al. 2013；
 *       Guillochon & Ramirez-Ruiz 2013）。ここは SPEC の指定どおり r_p を使う。
 *   - フォールバック率 dM/dt ∝ t^(−5/3)（Rees 1988；Phinney 1989）。比エネルギー分布を一様と仮定 [APPROXIMATION]
 */
import { mulberry32 } from '../core/timeController';

export const G_SI = 6.6743e-11;
export const C_SI = 299792458;
export const SOLAR_MASS_KG = 1.98847e30;
export const SOLAR_RADIUS_M = 6.957e8;
export const ROCHE_COEFFICIENT = 2.44;
export const TDE_DEBRIS_COUNT = 3500;

export type TdeOutcome = 'disrupted' | 'swallowed';

export function tidalRadiusM(starMassSolar: number, starRadiusSolar: number, bhMassSolar: number): number {
  return ROCHE_COEFFICIENT * starRadiusSolar * SOLAR_RADIUS_M * Math.cbrt(bhMassSolar / starMassSolar);
}

export function horizonRadiusM(bhMassSolar: number, spin: number): number {
  const chi = Math.min(1, Math.max(0, Math.abs(spin)));
  return ((1 + Math.sqrt(1 - chi * chi)) * G_SI * bhMassSolar * SOLAR_MASS_KG) / (C_SI * C_SI);
}

export function tdeOutcome(starMassSolar: number, starRadiusSolar: number, bhMassSolar: number, spin: number): TdeOutcome {
  return tidalRadiusM(starMassSolar, starRadiusSolar, bhMassSolar) > horizonRadiusM(bhMassSolar, spin) ? 'disrupted' : 'swallowed';
}

/** r_t = r_+ となる BH 質量 [M☉] */
export function hillsMassSolar(starMassSolar: number, starRadiusSolar: number, spin: number): number {
  const perSolar = horizonRadiusM(1, spin);
  const k = (ROCHE_COEFFICIENT * starRadiusSolar * SOLAR_RADIUS_M) / (Math.cbrt(starMassSolar) * perSolar);
  return k ** 1.5;
}

/** 比エネルギー幅 Δε [J/kg] */
export function energySpread(bhMassSolar: number, starRadiusSolar: number, periapsisM: number): number {
  return (G_SI * bhMassSolar * SOLAR_MASS_KG * starRadiusSolar * SOLAR_RADIUS_M) / (periapsisM * periapsisM);
}

/** 最も強く束縛された破片（ε = −Δε）が戻るまでの時間 t_fb = 2π GM / (2Δε)^(3/2) [s] */
export function fallbackTimeSec(bhMassSolar: number, deltaE: number): number {
  return (2 * Math.PI * G_SI * bhMassSolar * SOLAR_MASS_KG) / (2 * deltaE) ** 1.5;
}

/** フォールバック率 [M☉/s]。積分すると恒星の半分になる */
export function fallbackRate(tSec: number, tfbSec: number, starMassSolar: number): number {
  if (!(tSec >= tfbSec) || !(tfbSec > 0)) return 0;
  return (starMassSolar / (3 * tfbSec)) * (tSec / tfbSec) ** (-5 / 3);
}

export interface TdeDebris {
  /** 比エネルギー ε/Δε ∈ (−1, 1)。負は束縛 */
  energy: Float64Array;
  /** 単位球内の位置（恒星内部の初期配置）[x, y, z] × count */
  offset: Float32Array;
}

/** 決定的な破片の生成。エネルギーは一様分布を等間隔に取る（束縛と非束縛が半分ずつ） */
export function generateDebris(count: number, seed: number): TdeDebris {
  const energy = new Float64Array(count);
  const offset = new Float32Array(3 * count);
  const random = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    energy[i] = (2 * (i + 0.5)) / count - 1;
    const z = 2 * random() - 1;
    const phi = 2 * Math.PI * random();
    const r = Math.cbrt(random());
    const s = Math.sqrt(1 - z * z);
    offset.set([r * s * Math.cos(phi), r * s * Math.sin(phi), r * z], 3 * i);
  }
  return { energy, offset };
}

export function boundFraction(d: TdeDebris): number {
  let n = 0;
  for (const e of d.energy) if (e < 0) n++;
  return n / d.energy.length;
}

/** Stumpff 関数 C(z), S(z) */
function stumpff(z: number): [number, number] {
  if (z > 1e-2) {
    const s = Math.sqrt(z);
    return [(1 - Math.cos(s)) / z, (s - Math.sin(s)) / (z * s)];
  }
  if (z < -1e-2) {
    const s = Math.sqrt(-z);
    return [(Math.cosh(s) - 1) / -z, (Math.sinh(s) - s) / (-z * s)];
  }
  return [1 / 2 - z / 24 + (z * z) / 720 - (z * z * z) / 40320, 1 / 6 - z / 120 + (z * z) / 5040 - (z * z * z) / 362880];
}

/**
 * 近点 (r_p, 0) を t = 0 に通過するケプラー軌道の位置（普遍変数法：楕円・放物線・双曲線を 1 つの式で扱う。
 * Bate, Mueller & White "Fundamentals of Astrodynamics" §4）。energy は比エネルギー v²/2 − μ/r。
 */
export function keplerFromPeriapsis(mu: number, rp: number, energy: number, t: number): { x: number; y: number } {
  const alpha = (-2 * energy) / mu;
  const sqrtMu = Math.sqrt(mu);
  if (alpha > 0) {
    const period = (2 * Math.PI) / (sqrtMu * alpha ** 1.5);
    t -= period * Math.round(t / period);
  }
  const target = sqrtMu * Math.abs(t);
  const k = 1 - alpha * rp;
  // F(χ) = k χ³S + r_p χ は単調増加（F' = r > 0）。区間を保った Newton 法
  let lo = 0;
  let hi = target / rp;
  let chi = Math.min(hi, Math.cbrt((6 * target) / Math.max(k, 1e-12)));
  for (let i = 0; i < 100; i++) {
    const [c, s] = stumpff(alpha * chi * chi);
    const f = k * chi * chi * chi * s + rp * chi - target;
    if (f > 0) hi = chi;
    else lo = chi;
    let next = chi - f / (k * chi * chi * c + rp);
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    if (Math.abs(next - chi) <= 1e-14 * (1 + chi)) {
      chi = next;
      break;
    }
    chi = next;
  }
  const [c, s] = stumpff(alpha * chi * chi);
  const v0 = Math.sqrt(Math.max(2 * (energy + mu / rp), 0));
  const y = (Math.abs(t) - (chi * chi * chi * s) / sqrtMu) * v0;
  return { x: rp - chi * chi * c, y: t < 0 ? -y : y };
}
