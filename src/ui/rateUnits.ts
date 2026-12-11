/**
 * 時間の速さを単位つきで入れる（ユーザーの要望 2026-12-11「時間の進め方を y/d/m/s 単位で調整したい」）。
 * 速さは「実時間 1 秒あたりに進む時間 [s]」。1 年 = 365.25 日（ユリウス年）
 */
export type RateUnit = 's' | 'min' | 'h' | 'd' | 'yr';

export const RATE_UNITS: readonly { key: RateUnit; sec: number }[] = [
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
