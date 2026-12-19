/**
 * 中性子星どうしの合体（ADR 0087、第 1 段階）。three.js 非依存。
 *
 * 単位系：質量 [M☉]、半径 [km]、スピン [無次元 χ = a/M]、自転周波数 [Hz]。座標系は持たない（スカラー残骸パラメータのみ）。
 *
 * ── モデルと出典（すべて [APPROXIMATION]）────────────────────────────────────
 * - 合体時の重力波放射＋放出物による質量欠損：等質量（4η = 1）で約 3 %、質量比に応じて (4η)² で外挿：
 *     M_f = (m₁ + m₂) · (1 − 0.03 · (4η)²)
 *   数値相対論の BNS 合体における全放射・放出エネルギー（約 2〜4 %）の代表値：
 *   Bernuzzi et al. (2016) PRD 93, 124074; Dietrich et al. (2017) PRD 95, 024029; Zappa et al. (2018) PRL 120, 111101。
 * - 非回転中性子星の最大質量（TOV 限界付近）：2.2 M☉（BODY_RANGES.neutron_star.mass.max、
 *   および phaseTransitions.json の neutronStarMax [2.2, 2.5] M☉ の下限と一致）：
 *   Rezzolla, Most & Weih (2018) ApJL 852, L25。
 * - 即座に BH へ崩壊する閾値：残骸質量 M_f ≥ 2.9 M☉（総質量 M_thresh ≈ 2.8〜3.4 M☉ に対応）：
 *   Bauswein, Baumgarte & Janka (2013) PRL 111, 131101; Köppel, Bovard & Rezzolla (2019) ApJL 872, L16。
 * - 状態方程式（EoS）の不確かさ領域：2.1 ≤ M_f ≤ 3.3 M☉（TOV 境界付近〜即時崩壊閾値の上限）。
 *   2.2 < M_f < 2.9 M☉ の「遅延崩壊（delayed_bh）」は超重・高質量中性子星（HMNS/SMNS）を経て崩壊する領域で常に不確か。
 * - BH 崩壊時の残骸スピン：Buonanno, Kidder & Lehner (2008) PRD 77, 026004 の近似 `remnantSpin(m1, m2)`
 *   （等質量で χ_f ≈ 0.687。BNS → BH 合体の数値相対論範囲 ~0.65〜0.80 に収まる近似として流用）。
 */
import { remnantSpin, symmetricMassRatio } from './bhMerger';
import { schwarzschildRadiusKm } from './schwarzschild';

/** 等質量 BNS 合体で重力波・放出物として失われる質量の割合 [APPROXIMATION] */
export const NS_MERGER_RADIATED_FRACTION = 0.03;

/** 中性子星として安定（長期生存）とみなす質量の上限 [M☉] [APPROXIMATION] */
export const NS_MAX_MASS_SOLAR = 2.2;

/** 即座にブラックホールへ崩壊するとみなす残骸質量の閾値 [M☉] [APPROXIMATION] */
export const NS_PROMPT_COLLAPSE_MASS_SOLAR = 2.9;

/** 状態方程式（EoS）の違いにより結果・経路が不確かになる残骸質量の下限・上限 [M☉] */
export const NS_UNCERTAIN_MIN_SOLAR = 2.1;
export const NS_UNCERTAIN_MAX_SOLAR = 3.3;

/** 重い中性子星として残った場合の高速自転の下限・上限 [Hz]、半径上限 [km] */
export const NS_MERGER_SPIN_FLOOR_HZ = 500;
export const NS_MAX_SPIN_HZ = 716;
export const NS_MAX_RADIUS_KM = 14;

export type NsMergerRegime = 'heavy_ns' | 'delayed_bh' | 'prompt_bh';

export interface NsMergerOutcome {
  remnantClass: 'neutron_star' | 'black_hole';
  regime: NsMergerRegime;
  remnantMassSolar: number;
  /** BH 崩壊時の無次元スピン χ（中性子星残留時は 0） */
  remnantSpin: number;
  /** 中性子星残留時の半径 [km]（BH 崩壊時は 0） */
  remnantRadiusKm: number;
  /** 中性子星残留時の自転周波数 [Hz]（BH 崩壊時は 0） */
  remnantSpinHz: number;
  /** 状態方程式により残骸や崩壊時間スケールが不確かな領域か */
  uncertain: boolean;
}

/** 合体後の残骸質量 [M☉]：M_f = (m₁ + m₂) (1 − 0.03 (4η)²) */
export function nsMergerRemnantMass(m1Solar: number, m2Solar: number): number {
  const eta = symmetricMassRatio(m1Solar, m2Solar);
  return (m1Solar + m2Solar) * (1 - NS_MERGER_RADIATED_FRACTION * (4 * eta) ** 2);
}

/** 中性子星どうしの合体の結果を評価する */
export function nsMergerOutcome(
  m1Solar: number,
  m2Solar: number,
  r1Km: number,
  r2Km: number,
  spin1Hz: number,
  spin2Hz: number,
): NsMergerOutcome {
  const remnantMassSolar = nsMergerRemnantMass(m1Solar, m2Solar);
  const uncertain = remnantMassSolar >= NS_UNCERTAIN_MIN_SOLAR && remnantMassSolar <= NS_UNCERTAIN_MAX_SOLAR;

  if (remnantMassSolar <= NS_MAX_MASS_SOLAR) {
    const minR = Math.max(3.1, Math.ceil(schwarzschildRadiusKm(remnantMassSolar) * 1.03 * 100) / 100);
    const remnantRadiusKm = Math.min(NS_MAX_RADIUS_KM, Math.max(minR, 0.5 * (r1Km + r2Km)));
    const remnantSpinHz = Math.min(NS_MAX_SPIN_HZ, Math.max(spin1Hz, spin2Hz, NS_MERGER_SPIN_FLOOR_HZ));
    return {
      remnantClass: 'neutron_star',
      regime: 'heavy_ns',
      remnantMassSolar,
      remnantSpin: 0,
      remnantRadiusKm,
      remnantSpinHz,
      uncertain,
    };
  }

  const regime: NsMergerRegime = remnantMassSolar >= NS_PROMPT_COLLAPSE_MASS_SOLAR ? 'prompt_bh' : 'delayed_bh';
  return {
    remnantClass: 'black_hole',
    regime,
    remnantMassSolar,
    remnantSpin: remnantSpin(m1Solar, m2Solar),
    remnantRadiusKm: 0,
    remnantSpinHz: 0,
    uncertain: regime === 'delayed_bh' ? true : uncertain,
  };
}
