/**
 * 彗星の核の潮汐分裂（ADR 0044 §5、6D-4）。three.js 非依存。単位：太陽単位（質量 M☉、長さ R☉）。
 *
 * 分裂する距離（comet-showcase の SL9 と同じ判定、cometImpact.ts の sl9BreakupTimeSec）：
 * - 流体ロッシュ限界 r_R = 2.44 R_p (ρ_p/ρ_c)^(1/3) = 2.44 (3 M / (4π ρ_c))^(1/3)（主天体の半径によらない）[Roche]
 * - 潮汐応力 σ(r) = G M ρ_c R_c² / r³ が引張強度 S に等しくなる距離 r_S = (G M ρ_c R_c² / S)^(1/3)
 * - 分裂する距離 = min(r_R, r_S)（ロッシュ限界の内側で、かつ応力が強度を超えたとき）[APPROXIMATION]
 *
 * 破片（SL9 の 21 個に倣う）：同じ体積の N 個（半径 R_c / N^(1/3)）を、主天体の向きの直線の上に核の直径の幅で並べる。
 * 速度は分裂の直前の核と同じ（自転は入れない）。核の中の位置の差が比エネルギーの差 Δε ≈ G M δ / r² になり、
 * 列が軌道の上に伸びる（主天体に近い破片ほど束縛が強く、先に進む）[APPROXIMATION]。
 * 明るさは表面積に比例：破片の絶対等級 H_f = H + (5/3) log₁₀ N [APPROXIMATION]。
 */
import { GM_SUN_SI, R_SUN_M } from '../world/units';

/** 万有引力定数（CODATA 2018）と 1 M☉ [kg] */
const G_SI = 6.6743e-11;
const M_SUN_KG = GM_SUN_SI / G_SI;

/** 彗星の核の密度 [kg/m³]（bodies.ts と同じ、SL9 も 500） */
export const COMET_NUCLEUS_DENSITY = 500;

/** 流体ロッシュ限界 [R☉]（主天体の質量 M [M☉]、彗星の密度 ρ_c [kg/m³]） */
export function cometRocheLimit(primaryMass: number, density = COMET_NUCLEUS_DENSITY): number {
  const m = primaryMass * M_SUN_KG;
  return (2.44 * Math.cbrt((3 * m) / (4 * Math.PI * density))) / R_SUN_M;
}

/** 潮汐応力が強度 S [Pa] に等しくなる距離 [R☉]（核の半径 R_c [R☉]） */
export function cometStressRadius(primaryMass: number, cometRadius: number, strengthPa: number, density = COMET_NUCLEUS_DENSITY): number {
  const rc = cometRadius * R_SUN_M;
  return Math.cbrt((GM_SUN_SI * primaryMass * density * rc * rc) / strengthPa) / R_SUN_M;
}

/** 分裂する距離 min(r_R, r_S) [R☉] */
export function cometBreakupDistance(primaryMass: number, cometRadius: number, strengthPa: number, density = COMET_NUCLEUS_DENSITY): number {
  if (!(primaryMass > 0) || !(cometRadius > 0) || !(strengthPa > 0)) return 0;
  return Math.min(cometRocheLimit(primaryMass, density), cometStressRadius(primaryMass, cometRadius, strengthPa, density));
}

/** SL9 の破片の名前 A〜W（I と O を除く）[OBSERVED] */
const SL9_LABELS = 'ABCDEFGHJKLMNPQRSTUVW';

/** 破片 k の名前（21 個なら SL9 と同じ A〜W、それ以外は 1, 2, …） */
export function fragmentLabel(k: number, n: number): string {
  return n === SL9_LABELS.length ? SL9_LABELS[k] : String(k + 1);
}

export interface FragmentLayout {
  /** 破片の半径（核の半径と同じ単位） */
  radius: number;
  /** 破片 k の主天体の向きへのずれ（正 = 主天体に近い。核の半径と同じ単位）。k = 0 が最も近い（先頭） */
  offsets: number[];
  /** 破片の絶対等級の増分 ΔH */
  deltaMag: number;
}

export function fragmentLayout(n: number, parentRadius: number): FragmentLayout {
  const radius = parentRadius / Math.cbrt(n);
  const span = parentRadius - radius;
  const offsets = Array.from({ length: n }, (_, k) => (n > 1 ? span * (1 - (2 * k) / (n - 1)) : 0));
  return { radius, offsets, deltaMag: (5 / 3) * Math.log10(n) };
}
