/**
 * 天体の時計の進みの読み（ADR 0055 追記 3、ユーザーの指摘 2026-12-12「天体と時計は見方が難しい・関係するのは強い重力のときくらい」）。
 * dτ/dt − 1 は座標時 t（遠くの静止した時計）に対する固有時間 τ の進みの差（無次元）。
 * 「1 日あたり何秒遅れるか」= −(dτ/dt − 1) × 86400 s（座標時の 1 日あたり。差が一定とみなした近似）。
 */

const DAY_S = 86400;

/**
 * 表を出す境 |dτ/dt − 1| [ILLUSTRATIVE]。太陽系の天体の中心での値は 10⁻⁸ 程度（日に ms）。
 * 白色矮星の表面は 10⁻⁴、中性子星は 0.1 以上、ブラックホールの近くは 1 に近い
 */
export const STRONG_CLOCK_RATE = 1e-6;

/** 座標時の 1 日あたりの遅れ [s]（正 = 遅れる、負 = 進む） */
export function clockLagPerDay(rateMinus1: number): number {
  return -rateMinus1 * DAY_S;
}

/** 強い重力の時計（|dτ/dt − 1| が境を超える）があるか */
export function hasStrongClocks(rows: readonly { rateMinus1: number }[]): boolean {
  return rows.some((r) => Number.isFinite(r.rateMinus1) && Math.abs(r.rateMinus1) > STRONG_CLOCK_RATE);
}

/** 遅れの大きい順（dτ/dt − 1 の小さい順、NaN は後ろ）。元の配列は変えない */
export function sortByLag<T extends { rateMinus1: number }>(rows: readonly T[]): T[] {
  const key = (r: T) => (Number.isFinite(r.rateMinus1) ? r.rateMinus1 : Number.POSITIVE_INFINITY);
  return rows.slice().sort((a, b) => key(a) - key(b));
}

export type LagUnit = 'ns' | 'us' | 'ms' | 's' | 'min' | 'h';
const LAG_UNITS: readonly [LagUnit, number][] = [
  ['h', 3600],
  ['min', 60],
  ['s', 1],
  ['ms', 1e-3],
  ['us', 1e-6],
  ['ns', 1e-9],
];

/** 遅れ [s] の大きさ → 1 以上になるいちばん大きい単位と値（有効数字 3 桁、符号は外す）。1 ns 未満も ns で */
export function lagParts(lagS: number): { value: number; unit: LagUnit } {
  const a = Math.abs(lagS);
  for (const [unit, size] of LAG_UNITS) if (a >= size) return { value: Number((a / size).toPrecision(3)), unit };
  return { value: Number((a / 1e-9).toPrecision(3)), unit: 'ns' };
}
