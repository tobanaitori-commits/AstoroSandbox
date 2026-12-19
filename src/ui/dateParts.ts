/**
 * 日時を年の数で入れる（ユーザーの要望 2026-12-11「過去〜未来数千年分の設定をしたいので、カレンダーでの選択はキツい」）。
 * 年は天文学の数え方（0 年 = 紀元前 1 年、−1 年 = 紀元前 2 年）。暦は JavaScript の Date と同じ先発グレゴリオ暦
 * （1582 年より前もグレゴリオ暦で数える。歴史の記録のユリウス暦の日付とは 1600 年ごろで 10 日、紀元前 500 年ごろで約 5 日ずれる）。
 * utc = false はブラウザの地方時
 */
export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface DateTimeParts extends DateParts {
  second: number;
}

/** 部品 → ms。setFullYear で年を入れるので 0〜99 年も 1900 年代にならない */
export function msFromParts(p: DateParts, utc: boolean): number {
  const d = new Date(0);
  if (utc) {
    d.setUTCFullYear(p.year, p.month - 1, p.day);
    d.setUTCHours(p.hour, p.minute, 0, 0);
  } else {
    d.setFullYear(p.year, p.month - 1, p.day);
    d.setHours(p.hour, p.minute, 0, 0);
  }
  return d.getTime();
}

export function msFromFullParts(p: DateTimeParts, utc: boolean): number {
  const d = new Date(0);
  if (utc) {
    d.setUTCFullYear(p.year, p.month - 1, p.day);
    d.setUTCHours(p.hour, p.minute, p.second, 0);
  } else {
    d.setFullYear(p.year, p.month - 1, p.day);
    d.setHours(p.hour, p.minute, p.second, 0);
  }
  return d.getTime();
}

export function partsFromMs(ms: number, utc: boolean): DateParts {
  const d = new Date(ms);
  return utc
    ? { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() }
    : { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() };
}

export function fullPartsFromMs(ms: number, utc: boolean): DateTimeParts {
  const d = new Date(ms);
  return utc
    ? {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
      }
    : {
        year: d.getFullYear(),
        month: d.getMonth() + 1,
        day: d.getDate(),
        hour: d.getHours(),
        minute: d.getMinutes(),
        second: d.getSeconds(),
      };
}

/** 年を足す（月・日・時刻はそのまま。2 月 29 日は 3 月 1 日になる） */
export function addYearsMs(ms: number, years: number, utc: boolean): number {
  const p = partsFromMs(ms, utc);
  return msFromParts({ ...p, year: p.year + years }, utc);
}

/** 経度 lonDeg [deg] に基づく平均地方太陽時（時・分） */
export function localSolarHourMinute(ms: number, lonDeg: number): { hour: number; minute: number } {
  const off = (lonDeg / 15) * 3_600_000;
  const d = new Date(ms + off);
  return { hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** 同じ日付の指定時刻（平均地方太陽時、lonDeg が null なら端末の地方時）の ms を返す */
export function jumpToSolarHourMs(ms: number, targetHour: number, lonDeg: number | null): number {
  if (lonDeg !== null && Number.isFinite(lonDeg)) {
    const off = (lonDeg / 15) * 3_600_000;
    const d = new Date(ms + off);
    d.setUTCHours(targetHour, 0, 0, 0);
    return d.getTime() - off;
  }
  const p = partsFromMs(ms, false);
  return msFromParts({ ...p, hour: targetHour, minute: 0 }, false);
}

/**
 * 日時の 1 要素を更新し、境界を越えた場合は Date の仕様どおり繰り上がり・繰り下がりさせる。
 * yearRange が指定されているとき、正規化後の年が範囲外なら null を返す。
 */
export function updateDatePartMs(
  base: DateParts,
  part: keyof DateParts,
  value: number,
  utc: boolean,
  yearRange?: { min: number; max: number },
): { ms: number; parts: DateParts; rolled: boolean } | null {
  if (!Number.isFinite(value)) return null;
  const v = Math.round(value);
  const ms = msFromParts({ ...base, [part]: v }, utc);
  if (!Number.isFinite(ms)) return null;
  const parts = partsFromMs(ms, utc);
  if (yearRange && (parts.year < yearRange.min || parts.year > yearRange.max)) return null;
  const rolled = parts[part] !== v;
  return { ms, parts, rolled };
}

/**
 * 秒まで含む日時の 1 要素を更新し、境界を越えた場合は Date の仕様どおり繰り上がり・繰り下がりさせる。
 * yearRange が指定されているとき、正規化後の年が範囲外なら null を返す。
 */
export function updateDateTimePartMs(
  base: DateTimeParts,
  part: keyof DateTimeParts,
  value: number,
  utc: boolean,
  yearRange?: { min: number; max: number },
): { ms: number; parts: DateTimeParts; rolled: boolean } | null {
  if (!Number.isFinite(value)) return null;
  const v = Math.round(value);
  const ms = msFromFullParts({ ...base, [part]: v }, utc);
  if (!Number.isFinite(ms)) return null;
  const parts = fullPartsFromMs(ms, utc);
  if (yearRange && (parts.year < yearRange.min || parts.year > yearRange.max)) return null;
  const rolled = parts[part] !== v;
  return { ms, parts, rolled };
}
