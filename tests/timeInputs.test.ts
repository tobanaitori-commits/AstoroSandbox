// 時間の速さを単位つきで入れる・日時を年の数で入れる（ユーザーの要望 2026-12-11）
import { describe, expect, it } from 'vitest';
import { NICE_RATES, RATE_UNITS, nearestNiceRate, rateFromInput, rateToInput } from '../src/ui/rateUnits';
import { RATE_LOG10_RANGE } from '../src/core/timeControl';
import { addYearsMs, msFromParts, partsFromMs } from '../src/ui/dateParts';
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
    expect(rateToInput(0.5)).toEqual({ value: 0.5, unit: 's' });
    expect(rateToInput(10 * 365.25 * 86400).unit).toBe('yr');
    for (const u of RATE_UNITS) {
      const back = rateToInput(rateFromInput(7, u.key)!);
      expect(back.value * RATE_UNITS.find((x) => x.key === back.unit)!.sec).toBeCloseTo(7 * u.sec, 6);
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
