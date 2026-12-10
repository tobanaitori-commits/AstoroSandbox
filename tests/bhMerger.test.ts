import { describe, expect, it } from 'vitest';
import { petersMergeTime, remnantMass, remnantSpin, symmetricMassRatio } from '../src/physics/bhMerger';

describe('BH の合体の残り（ADR 0044 §3）', () => {
  it('等質量：質量の 4.8 % を放射、スピン 0.687（数値相対論 GW150914 型 0.67〜0.69）', () => {
    expect(symmetricMassRatio(1, 1)).toBe(0.25);
    expect(remnantMass(1, 1)).toBeCloseTo(2 * 0.952, 12);
    expect(remnantSpin(1, 1)).toBeCloseTo(0.687, 3);
  });
  it('質量の差が大きいほど放射もスピンも小さい（試験粒子の極限で 0）', () => {
    expect(remnantSpin(1, 0.1)).toBeLessThan(remnantSpin(1, 1));
    expect(remnantSpin(1, 1e-6)).toBeCloseTo(0, 4);
    expect(remnantMass(1, 1e-6) / (1 + 1e-6)).toBeCloseTo(1, 9);
  });
  it('Peters の合体時間：等質量 M = 1・r = 14 で (5/256)·14⁴/(0.25) ≈ 3001', () => {
    expect(petersMergeTime(1, 1, 0.5, 0.5, 14)).toBeCloseTo((5 / 256) * 14 ** 4 * 4, 6);
  });
});
