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

export function partsFromMs(ms: number, utc: boolean): DateParts {
  const d = new Date(ms);
  return utc
    ? { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() }
    : { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() };
}

/** 年を足す（月・日・時刻はそのまま。2 月 29 日は 3 月 1 日になる） */
export function addYearsMs(ms: number, years: number, utc: boolean): number {
  const p = partsFromMs(ms, utc);
  return msFromParts({ ...p, year: p.year + years }, utc);
}
