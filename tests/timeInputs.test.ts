// 時間の速さを単位つきで入れる・日時を年の数で入れる（ユーザーの要望 2026-12-11）
import { describe, expect, it } from 'vitest';
import { NICE_RATES, RATE_UNITS, nearestNiceRate, rateFromInput, rateToInput } from '../src/ui/rateUnits';
import { RATE_LOG10_RANGE } from '../src/core/timeControl';
import {
  addYearsMs,
  fullPartsFromMs,
  jumpToSolarHourMs,
  localSolarHourMinute,
  msFromFullParts,
  msFromParts,
  partsFromMs,
  updateDatePartMs,
  updateDateTimePartMs,
} from '../src/ui/dateParts';
import { EPOCH_YEAR_RANGE, parseEpoch } from '../src/world/scene';

describe('時間の速さ（1 秒あたり）', () => {
  it('値と単位 → 秒', () => {
    expect(rateFromInput(1, 'd')).toBe(86400);
    expect(rateFromInput(2.5, 'h')).toBe(9000);
    expect(rateFromInput(1, 'yr')).toBeCloseTo(365.25 * 86400, 6);
    expect(rateFromInput(0, 's')).toBeNull();
    expect(rateFromInput(-1, 's')).toBeNull();
    expect(rateFromInput(Number.NaN, 's')).toBeNull();
  });

  it('秒 → 読みやすい単位（その単位で 1 以上になるいちばん大きい単位）', () => {
    expect(rateToInput(86400)).toEqual({ value: 1, unit: 'd' });
    expect(rateToInput(3 * 3600)).toEqual({ value: 3, unit: 'h' });
    expect(rateToInput(0.5)).toEqual({ value: 500, unit: 'ms' });
    expect(rateToInput(5e-6)).toEqual({ value: 5, unit: 'us' });
    expect(rateToInput(1e-6)).toEqual({ value: 1, unit: 'us' });
    expect(RATE_UNITS[0].key).toBe('us');
    expect(RATE_UNITS.some((u) => (u.key as string) === 'ns')).toBe(false);
    expect(rateToInput(10 * 365.25 * 86400).unit).toBe('yr');
    for (const u of RATE_UNITS) {
      const expected = 7 * u.sec;
      const back = rateToInput(expected);
      const actual = back.value * RATE_UNITS.find((x) => x.key === back.unit)!.sec;
      expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-3);
    }
  });
});

describe('日時を年の数で（天文学の年の数え方：0 年 = 紀元前 1 年）', () => {
  it('部品 ↔ ms（UTC）が往復する。紀元前も', () => {
    for (const p of [
      { year: 2026, month: 12, day: 11, hour: 23, minute: 5 },
      { year: -500, month: 3, day: 21, hour: 6, minute: 0 },
      { year: 0, month: 1, day: 1, hour: 0, minute: 0 },
      { year: 99, month: 7, day: 4, hour: 12, minute: 30 },
    ]) {
      const ms = msFromParts(p, true);
      expect(Number.isFinite(ms)).toBe(true);
      expect(partsFromMs(ms, true)).toEqual(p);
    }
  });

  it('0〜99 年を 1900 年代と読み違えない', () => {
    expect(new Date(msFromParts({ year: 50, month: 1, day: 1, hour: 0, minute: 0 }, true)).getUTCFullYear()).toBe(50);
  });

  it('年を足す：月・日・時刻はそのまま', () => {
    const ms = msFromParts({ year: 2000, month: 6, day: 15, hour: 9, minute: 0 }, true);
    expect(partsFromMs(addYearsMs(ms, -1000, true), true)).toEqual({ year: 1000, month: 6, day: 15, hour: 9, minute: 0 });
  });

  it('シーンの日時は数千年の範囲を受け付ける（範囲の外は null）', () => {
    expect(EPOCH_YEAR_RANGE.min).toBeLessThanOrEqual(-2999);
    expect(EPOCH_YEAR_RANGE.max).toBeGreaterThanOrEqual(5000);
    const bc = new Date(msFromParts({ year: -1500, month: 1, day: 1, hour: 0, minute: 0 }, true)).toISOString();
    expect(parseEpoch(bc)).toBe(bc);
    const far = new Date(msFromParts({ year: EPOCH_YEAR_RANGE.max + 1, month: 1, day: 1, hour: 0, minute: 0 }, true)).toISOString();
    expect(parseEpoch(far)).toBeNull();
  });
});

describe('速さのつまみはきりのよい値だけ（ユーザーの指摘 2026-12-12「小数点付きの進め方は不要」）', () => {
  it('値は増えていき、つまみの範囲に収まり、それぞれの単位で整数（1 秒未満は 1・2・5 の 10 のべき）', () => {
    for (let i = 1; i < NICE_RATES.length; i++) expect(NICE_RATES[i]).toBeGreaterThan(NICE_RATES[i - 1]);
    expect(Math.log10(NICE_RATES[0])).toBeGreaterThanOrEqual(RATE_LOG10_RANGE.min - 1e-9);
    expect(Math.log10(NICE_RATES[NICE_RATES.length - 1])).toBeLessThanOrEqual(RATE_LOG10_RANGE.max + 1e-9);
    for (const r of NICE_RATES) {
      const { value } = rateToInput(r);
      if (r >= 1) expect(Number.isInteger(value)).toBe(true);
    }
    expect(NICE_RATES).toContain(86400);
    expect(NICE_RATES).toContain(365.25 * 86400);
  });

  it('いちばん近い値の番号（対数で）', () => {
    expect(NICE_RATES[nearestNiceRate(1000)]).toBe(900);
    expect(NICE_RATES[nearestNiceRate(86400 * 1.1)]).toBe(86400);
    expect(nearestNiceRate(1e-9)).toBe(0);
    expect(nearestNiceRate(1e12)).toBe(NICE_RATES.length - 1);
  });
});

describe('平均地方太陽時と時間帯ジャンプ', () => {
  it('経度に応じた現地太陽時を求める（東経 135° は UTC+9、西経 150° は UTC-10）', () => {
    const ms = msFromParts({ year: 2026, month: 12, day: 13, hour: 0, minute: 30 }, true);
    expect(localSolarHourMinute(ms, 0)).toEqual({ hour: 0, minute: 30 });
    expect(localSolarHourMinute(ms, 135)).toEqual({ hour: 9, minute: 30 });
    expect(localSolarHourMinute(ms, -150)).toEqual({ hour: 14, minute: 30 });
  });

  it('同じ太陽日の指定時刻へジャンプし、現地太陽時が一致する', () => {
    const ms = msFromParts({ year: 2026, month: 12, day: 13, hour: 2, minute: 45 }, true);
    const noonTokyo = jumpToSolarHourMs(ms, 12, 135);
    expect(localSolarHourMinute(noonTokyo, 135)).toEqual({ hour: 12, minute: 0 });
    const morningHawaii = jumpToSolarHourMs(ms, 6, -150);
    expect(localSolarHourMinute(morningHawaii, -150)).toEqual({ hour: 6, minute: 0 });
    // lonDeg が null のときは端末のローカル時刻で時刻指定
    const localNight = jumpToSolarHourMs(ms, 21, null);
    expect(partsFromMs(localNight, false).hour).toBe(21);
    expect(partsFromMs(localNight, false).minute).toBe(0);
  });
});

describe('日時の各欄の繰り上がり・繰り下がり (updateDatePartMs)', () => {
  it('時が 24 や -1 になると日付へ繰り上がり・繰り下がりする', () => {
    const base = { year: 2026, month: 12, day: 31, hour: 23, minute: 45 };
    const next = updateDatePartMs(base, 'hour', 24, true, EPOCH_YEAR_RANGE);
    expect(next?.rolled).toBe(true);
    expect(next?.parts).toEqual({ year: 2027, month: 1, day: 1, hour: 0, minute: 45 });

    const prevBase = { year: 2026, month: 1, day: 1, hour: 0, minute: 15 };
    const prev = updateDatePartMs(prevBase, 'hour', -1, true, EPOCH_YEAR_RANGE);
    expect(prev?.rolled).toBe(true);
    expect(prev?.parts).toEqual({ year: 2025, month: 12, day: 31, hour: 23, minute: 15 });
  });

  it('分が 60 や -1 になると時や日付へ繰り上がり・繰り下がりする', () => {
    const base = { year: 2026, month: 6, day: 15, hour: 23, minute: 59 };
    const next = updateDatePartMs(base, 'minute', 60, true, EPOCH_YEAR_RANGE);
    expect(next?.rolled).toBe(true);
    expect(next?.parts).toEqual({ year: 2026, month: 6, day: 16, hour: 0, minute: 0 });

    const prevBase = { year: 2026, month: 6, day: 16, hour: 0, minute: 0 };
    const prev = updateDatePartMs(prevBase, 'minute', -1, true, EPOCH_YEAR_RANGE);
    expect(prev?.rolled).toBe(true);
    expect(prev?.parts).toEqual({ year: 2026, month: 6, day: 15, hour: 23, minute: 59 });
  });

  it('日が 0 や月末超えで前月・翌月へ繰り下がり・繰り上がりする（うるう年も考慮）', () => {
    const marNonLeap = { year: 2025, month: 3, day: 1, hour: 12, minute: 0 };
    const backNonLeap = updateDatePartMs(marNonLeap, 'day', 0, true, EPOCH_YEAR_RANGE);
    expect(backNonLeap?.rolled).toBe(true);
    expect(backNonLeap?.parts).toEqual({ year: 2025, month: 2, day: 28, hour: 12, minute: 0 });

    const marLeap = { year: 2024, month: 3, day: 1, hour: 12, minute: 0 };
    const backLeap = updateDatePartMs(marLeap, 'day', 0, true, EPOCH_YEAR_RANGE);
    expect(backLeap?.rolled).toBe(true);
    expect(backLeap?.parts).toEqual({ year: 2024, month: 2, day: 29, hour: 12, minute: 0 });

    const febNonLeap = { year: 2025, month: 2, day: 28, hour: 12, minute: 0 };
    const fwd = updateDatePartMs(febNonLeap, 'day', 29, true, EPOCH_YEAR_RANGE);
    expect(fwd?.rolled).toBe(true);
    expect(fwd?.parts).toEqual({ year: 2025, month: 3, day: 1, hour: 12, minute: 0 });
  });

  it('月が 13 や 0 で年をまたぐ', () => {
    const base = { year: 2026, month: 12, day: 10, hour: 9, minute: 0 };
    const next = updateDatePartMs(base, 'month', 13, true, EPOCH_YEAR_RANGE);
    expect(next?.rolled).toBe(true);
    expect(next?.parts).toEqual({ year: 2027, month: 1, day: 10, hour: 9, minute: 0 });

    const prevBase = { year: 2026, month: 1, day: 10, hour: 9, minute: 0 };
    const prev = updateDatePartMs(prevBase, 'month', 0, true, EPOCH_YEAR_RANGE);
    expect(prev?.rolled).toBe(true);
    expect(prev?.parts).toEqual({ year: 2025, month: 12, day: 10, hour: 9, minute: 0 });
  });

  it('有効範囲内の通常値は rolled が false で、年の範囲外に繰り上がると null になる', () => {
    const normal = updateDatePartMs({ year: 2026, month: 5, day: 10, hour: 8, minute: 30 }, 'hour', 14, true, EPOCH_YEAR_RANGE);
    expect(normal?.rolled).toBe(false);
    expect(normal?.parts.hour).toBe(14);

    const minEdge = { year: EPOCH_YEAR_RANGE.min, month: 1, day: 1, hour: 0, minute: 0 };
    expect(updateDatePartMs(minEdge, 'hour', -1, true, EPOCH_YEAR_RANGE)).toBeNull();

    const maxEdge = { year: EPOCH_YEAR_RANGE.max, month: 12, day: 31, hour: 23, minute: 59 };
    expect(updateDatePartMs(maxEdge, 'minute', 60, true, EPOCH_YEAR_RANGE)).toBeNull();
  });
});

describe('秒まで含む日時の往復と繰り上がり・繰り下がり (updateDateTimePartMs)', () => {
  it('fullPartsFromMs と msFromFullParts が秒まで往復する', () => {
    const p = { year: 2026, month: 12, day: 17, hour: 21, minute: 33, second: 13 };
    const ms = msFromFullParts(p, true);
    expect(fullPartsFromMs(ms, true)).toEqual(p);
  });

  it('秒が 60 や -1 で分・時・日・年へ繰り上がり・繰り下がりする', () => {
    const yearEnd = { year: 2026, month: 12, day: 31, hour: 23, minute: 59, second: 59 };
    const next = updateDateTimePartMs(yearEnd, 'second', 60, true, EPOCH_YEAR_RANGE);
    expect(next?.rolled).toBe(true);
    expect(next?.parts).toEqual({ year: 2027, month: 1, day: 1, hour: 0, minute: 0, second: 0 });

    const yearStart = { year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    const prev = updateDateTimePartMs(yearStart, 'second', -1, true, EPOCH_YEAR_RANGE);
    expect(prev?.rolled).toBe(true);
    expect(prev?.parts).toEqual({ year: 2025, month: 12, day: 31, hour: 23, minute: 59, second: 59 });
  });

  it('秒の繰り上がり・繰り下がりで年の範囲外に出ると null を返す', () => {
    const minEdge = { year: EPOCH_YEAR_RANGE.min, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    expect(updateDateTimePartMs(minEdge, 'second', -1, true, EPOCH_YEAR_RANGE)).toBeNull();

    const maxEdge = { year: EPOCH_YEAR_RANGE.max, month: 12, day: 31, hour: 23, minute: 59, second: 59 };
    expect(updateDateTimePartMs(maxEdge, 'second', 60, true, EPOCH_YEAR_RANGE)).toBeNull();
  });
});
