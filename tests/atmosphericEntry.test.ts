import { describe, expect, it } from 'vitest';
import { CHELYABINSK, simulateEntry } from '../src/physics/cometImpact';
import { MT_TNT_J, entrySummary } from '../src/physics/atmosphericEntry';

const chelyabinsk = () => {
  const d = CHELYABINSK.diameterM;
  const m = (CHELYABINSK.densityKgM3 * Math.PI * d ** 3) / 6;
  return { speedKmS: CHELYABINSK.speedKmS, angleDeg: CHELYABINSK.entryAngleDeg, diameterM: d, densityKgM3: CHELYABINSK.densityKgM3, massKg: m, regime: 'temperate' };
};

describe('大気突入の知らせ（ADR 0044 §6）', () => {
  it('チェリャビンスクの値なら comet-showcase の突入の計算と同じ高度で爆発する', () => {
    const s = entrySummary(chelyabinsk(), false);
    const ref = simulateEntry();
    expect(s.computed).toBe(true);
    expect(s.reachedGround).toBe(false);
    expect(s.airburstKm).toBeCloseTo(ref.peakAltitudeKm, 9);
    // 運動エネルギー 約 0.5 Mt（観測 0.44〜0.5 Mt）
    expect(s.energyMt).toBeCloseTo(ref.initialEnergyKt / 1000, 6);
  });

  it('直径 2 km の彗星は地表に届く。エネルギーは ½mv²', () => {
    const d = 2000;
    const m = (500 * Math.PI * d ** 3) / 6;
    const s = entrySummary({ speedKmS: 40, angleDeg: 45, diameterM: d, densityKgM3: 500, massKg: m, regime: 'temperate' }, true);
    expect(s.reachedGround).toBe(true);
    expect(s.airburstKm).toBeNull();
    expect(s.energyMt).toBeCloseTo((0.5 * m * 4e4 ** 2) / MT_TNT_J, 6);
  });

  it('地球に似ていない大気（巨大惑星など）は高度を計算しない', () => {
    const s = entrySummary({ ...chelyabinsk(), regime: 'icy' }, false);
    expect(s.computed).toBe(false);
    expect(s.energyMt).toBeGreaterThan(0);
  });
});
