/**
 * 時間の速さを単位つきで入れる（ユーザーの要望 2026-12-11「時間の進め方を y/d/m/s 単位で調整したい」）。
 * 速さは「実時間 1 秒あたりに進む時間 [s]」。1 年 = 365.25 日（ユリウス年）
 */
export type RateUnit = 'us' | 'ms' | 's' | 'min' | 'h' | 'd' | 'yr';

export const RATE_UNITS: readonly { key: RateUnit; sec: number }[] = [
  { key: 'us', sec: 1e-6 },
  { key: 'ms', sec: 1e-3 },
  { key: 's', sec: 1 },
  { key: 'min', sec: 60 },
  { key: 'h', sec: 3600 },
  { key: 'd', sec: 86400 },
  { key: 'yr', sec: 365.25 * 86400 },
];

/** 値と単位 → 1 秒あたりの秒。正の有限の値でなければ null */
export function rateFromInput(value: number, unit: RateUnit): number | null {
  const u = RATE_UNITS.find((x) => x.key === unit);
  if (!u || !Number.isFinite(value) || value <= 0) return null;
  return value * u.sec;
}

/** 1 秒あたりの秒 → その単位で 1 以上になるいちばん大きい単位と値（有効数字 4 桁） */
export function rateToInput(sec: number): { value: number; unit: RateUnit } {
  let u = RATE_UNITS[0];
  for (const x of RATE_UNITS) if (sec >= x.sec) u = x;
  return { value: Number((sec / u.sec).toPrecision(4)), unit: u.key };
}

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;
const YEAR = 365.25 * DAY;

/**
 * 速さのつまみの値（1 秒あたりの秒）：きりのよい値だけ（ユーザーの指摘 2026-12-12「小数点付きの進め方は不要」）。
 * 1 秒未満は 1・2・5 × 10 のべき（ブラックホールの近くなど）、それより上は秒・分・時間・日・年のきりのよい数。上限は 30 年（つまみの 10⁹ 秒の手前）
 */
export const NICE_RATES: readonly number[] = [
  ...[-6, -5, -4, -3, -2, -1].flatMap((e) => [1, 2, 5].map((m) => m * 10 ** e)),
  1, 2, 5, 10, 15, 30,
  MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN,
  HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR,
  DAY, 2 * DAY, 5 * DAY, 10 * DAY, 20 * DAY,
  YEAR, 2 * YEAR, 5 * YEAR, 10 * YEAR, 20 * YEAR, 30 * YEAR,
];

/** 1 秒あたりの秒にいちばん近い（対数で）つまみの値の番号 */
export function nearestNiceRate(sec: number): number {
  const l = Math.log10(Math.max(sec, 1e-30));
  let best = 0;
  for (let i = 1; i < NICE_RATES.length; i++) if (Math.abs(Math.log10(NICE_RATES[i]) - l) < Math.abs(Math.log10(NICE_RATES[best]) - l)) best = i;
  return best;
}
