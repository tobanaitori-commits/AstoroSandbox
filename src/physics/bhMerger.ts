/**
 * BH の合体の残り（ADR 0044 §3）。単位：質量は任意（比で使う）、スピンは無次元 χ = a/M。
 * - 合体の距離：調和座標の間隔 r ≤ 5 G(M₁+M₂)/c²（nbody-lab の BINARY_MERGE_SEPARATION と同じ）[APPROXIMATION]
 * - 放射されるエネルギー：非回転・等質量で約 4.8 %、質量比は η² で外挿：M_f = M (1 − 0.048 (4η)²)（nbody-lab と同じ）[APPROXIMATION]
 * - 残りのスピン：χ_f = 2√3 η − 3.871 η² + 4.028 η³（Buonanno, Kidder & Lehner 2008, PRD 77, 026004、スピンのない合体の当てはめ）[APPROXIMATION]
 * もとの BH のスピン・反跳（キック）は入れない。
 */
export const BH_MERGE_SEPARATION_GM = 5;

export function symmetricMassRatio(m1: number, m2: number): number {
  const M = m1 + m2;
  return M > 0 ? (m1 * m2) / (M * M) : 0;
}

export function remnantMass(m1: number, m2: number): number {
  const eta = symmetricMassRatio(m1, m2);
  return (m1 + m2) * (1 - 0.048 * (4 * eta) ** 2);
}

export function remnantSpin(m1: number, m2: number): number {
  const eta = symmetricMassRatio(m1, m2);
  return 2 * Math.sqrt(3) * eta - 3.871 * eta ** 2 + 4.028 * eta ** 3;
}

/** 円軌道の連星の重力波の振幅（四重極、向きで平均しない最大値）h = 4 G² m₁ m₂ / (c⁴ r D)。単位は G・c と同じ系 */
export function circularStrain(G: number, c: number, m1: number, m2: number, r: number, D: number): number {
  return (4 * G * G * m1 * m2) / (c ** 4 * r * D);
}

/** Peters (1964) の円軌道の合体までの時間 T = (5/256) c⁵ r⁴ / (G³ m₁ m₂ M) */
export function petersMergeTime(G: number, c: number, m1: number, m2: number, r: number): number {
  return ((5 / 256) * c ** 5 * r ** 4) / (G ** 3 * m1 * m2 * (m1 + m2));
}
