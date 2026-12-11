import { describe, expect, it } from 'vitest';
import { STRONG_CLOCK_RATE, clockLagPerDay, hasStrongClocks, lagParts, sortByLag } from '../src/ui/clockRate';

describe('時計の進みの読み（ADR 0055 追記 3）', () => {
  it('1 日あたりの遅れ [s] = −(dτ/dt − 1) × 86400', () => {
    // 水星の軌道の上：dτ/dt − 1 ≈ −2.99×10⁻⁸ → 1 日で約 2.58 ms 遅れる
    expect(clockLagPerDay(-2.99e-8)).toBeCloseTo(2.583e-3, 6);
    // 進む時計は負の遅れ
    expect(clockLagPerDay(1e-9)).toBeCloseTo(-8.64e-5, 12);
    expect(Number.isNaN(clockLagPerDay(Number.NaN))).toBe(true);
  });

  it('強い重力の時計があるときだけ表を出す（|dτ/dt − 1| > 10⁻⁶）', () => {
    expect(STRONG_CLOCK_RATE).toBe(1e-6);
    // 太陽系：いちばん大きい太陽の表面でも 2×10⁻⁶ 程度だが、天体の位置（中心）での値は小さい
    expect(hasStrongClocks([{ rateMinus1: -2.99e-8 }, { rateMinus1: -1.5e-8 }])).toBe(false);
    // 中性子星の近く・ブラックホールの近く
    expect(hasStrongClocks([{ rateMinus1: -2.99e-8 }, { rateMinus1: -0.2 }])).toBe(true);
    expect(hasStrongClocks([{ rateMinus1: Number.NaN }])).toBe(false);
    expect(hasStrongClocks([])).toBe(false);
  });

  it('遅れの大きい順に並べる（NaN は後ろ）', () => {
    const rows = [
      { id: 1, rateMinus1: -1e-8 },
      { id: 2, rateMinus1: Number.NaN },
      { id: 3, rateMinus1: -0.3 },
      { id: 4, rateMinus1: -2e-6 },
    ];
    expect(sortByLag(rows).map((r) => r.id)).toEqual([3, 4, 1, 2]);
    // 元の配列は変えない
    expect(rows[0].id).toBe(1);
  });
});

describe('遅れの単位', () => {
  it('1 以上になるいちばん大きい単位、有効数字 3 桁', () => {
    expect(lagParts(2.583e-3)).toEqual({ value: 2.58, unit: 'ms' });
    expect(lagParts(-8.64e-5)).toEqual({ value: 86.4, unit: 'us' });
    expect(lagParts(86400 * 0.2)).toEqual({ value: 4.8, unit: 'h' });
    expect(lagParts(1.3e-10)).toEqual({ value: 0.13, unit: 'ns' });
    expect(lagParts(0)).toEqual({ value: 0, unit: 'ns' });
  });
});
