// 時間の速さを単位つきで入れる・日時を年の数で入れる（ユーザーの要望 2026-12-11）
import { describe, expect, it } from 'vitest';
import { RATE_UNITS, rateFromInput, rateToInput } from '../src/ui/rateUnits';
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
