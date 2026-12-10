import { describe, expect, it } from 'vitest';
import { CLOCK_TIME_REL_UNC, clockTimeUncertainty, formatPreciseSeconds, preciseDifference } from '../src/ui/preciseTime';
import { watchHandAngles } from '../src/ui/pocketWatch';

describe('clockTimeUncertainty（倍精度と世界線の数値解法から決まる計算の不確かさ）', () => {
  it('値の大きさに比例し、下限がある', () => {
    expect(clockTimeUncertainty(1)).toBeCloseTo(CLOCK_TIME_REL_UNC, 30);
    expect(clockTimeUncertainty(-1000)).toBeCloseTo(1000 * CLOCK_TIME_REL_UNC, 25);
    expect(clockTimeUncertainty(0)).toBeGreaterThan(0);
    expect(Number.isNaN(clockTimeUncertainty(Number.NaN))).toBe(true);
  });
});

describe('formatPreciseSeconds', () => {
  it('1 s 以上は秒で、不確かさより細かい桁は出さない（3 桁ごとに区切る）', () => {
    // 3600 s × 1e-14 = 3.6e-11 s → 小数 10 桁（1e-10 s）まで
    const r = formatPreciseSeconds(3600.123456789012345, clockTimeUncertainty(3600));
    expect(r.unit).toBe('s');
    expect(r.text).toBe('3 600.123 456 789 0');
  });

  it('1 s 未満は ms・μs・ns・ps・fs のうち整数部が 1 以上になる単位を選ぶ', () => {
    expect(formatPreciseSeconds(2.5e-9, 1e-15).unit).toBe('ns');
    expect(formatPreciseSeconds(2.5e-9, 1e-15).text).toBe('2.500 000');
    expect(formatPreciseSeconds(-3.25e-12, 1e-16).unit).toBe('ps');
    expect(formatPreciseSeconds(-3.25e-12, 1e-16).text).toBe('−3.250 0');
    expect(formatPreciseSeconds(0.0123, 1e-12).unit).toBe('ms');
  });

  it('不確かさが値より大きければ数字を出さない（計算できる範囲を超えた）', () => {
    const r = formatPreciseSeconds(1e-15, 1e-13);
    expect(r.unit).toBe('');
    expect(r.text).toBe('');
    expect(r.belowPrecision).toBe(true);
  });

  it('小数の桁は最大 15 桁', () => {
    const r = formatPreciseSeconds(1.5, 1e-30);
    expect(r.text.replace(/\s/g, '').split('.')[1]).toHaveLength(15);
  });

  it('0 は不確かさの単位で 0', () => {
    const r = formatPreciseSeconds(0, 1e-12);
    expect(r.unit).toBe('ps');
    expect(r.text).toBe('0');
  });

  it('NaN は空', () => {
    expect(formatPreciseSeconds(Number.NaN, 1e-12).text).toBe('');
  });
});

describe('preciseDifference', () => {
  it('差の不確かさは両方の不確かさの和', () => {
    const d = preciseDifference(100 + 2e-9, 100);
    expect(d.value).toBeCloseTo(2e-9, 12);
    expect(d.unc / (2 * clockTimeUncertainty(100))).toBeCloseTo(1, 6);
  });
});

describe('watchHandAngles（懐中時計の針：目盛 1 つ = tick）', () => {
  it('秒針は 60 tick で 1 周、分針 3600、時針 43200', () => {
    const h = watchHandAngles(15, 1);
    expect(h.second).toBeCloseTo(90, 9);
    expect(h.minute).toBeCloseTo(1.5, 9);
    expect(h.hour).toBeCloseTo(0.125, 9);
    expect(watchHandAngles(3600 * 3, 1).hour).toBeCloseTo(90, 9);
  });
  it('負の τ（解放前）でも 0〜360°、tick ≤ 0 は 0', () => {
    expect(watchHandAngles(-15, 1).second).toBeCloseTo(270, 9);
    expect(watchHandAngles(10, 0).second).toBe(0);
  });
});
