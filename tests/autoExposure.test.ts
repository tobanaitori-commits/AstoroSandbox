import { describe, expect, it } from 'vitest';
import {
  AUTO_EXPOSURE,
  adaptLog2Luminance,
  autoExposureFactor,
  maxFlashRateHz,
} from '../src/render/post/autoExposure';

describe('adaptLog2Luminance（目の順応：対数輝度を一次遅れで追う）', () => {
  it('時定数 τ たつと差の 1 − 1/e だけ近づく（明るくなるときは τ_up）', () => {
    const next = adaptLog2Luminance(0, 4, AUTO_EXPOSURE.tauUpS, false);
    expect(next).toBeCloseTo(4 * (1 - Math.exp(-1)), 9);
  });
  it('暗くなるときは遅い τ_down（明るさへの順応より遅い）', () => {
    expect(AUTO_EXPOSURE.tauDownS).toBeGreaterThan(AUTO_EXPOSURE.tauUpS);
    const next = adaptLog2Luminance(4, 0, AUTO_EXPOSURE.tauUpS, false);
    expect(next).toBeGreaterThan(4 - 4 * (1 - Math.exp(-1)));
  });
  it('リセット時と、前の値が無いときは測った値そのもの', () => {
    expect(adaptLog2Luminance(0, 3, 0.016, true)).toBe(3);
    expect(adaptLog2Luminance(Number.NaN, 3, 0.016, false)).toBe(3);
  });
  it('dt ≤ 0 は動かない', () => {
    expect(adaptLog2Luminance(1, 3, 0, false)).toBe(1);
  });
});

describe('autoExposureFactor', () => {
  it('順応した輝度が基準なら 1、EV 補正は 2^EV 倍', () => {
    expect(autoExposureFactor(Math.log2(AUTO_EXPOSURE.key), 0)).toBeCloseTo(1, 12);
    expect(autoExposureFactor(Math.log2(AUTO_EXPOSURE.key), 1)).toBeCloseTo(2, 12);
  });
  it('暗い画面は最大 2^maxBoostEv まで、明るい画面は最小 2^−maxCutEv まで', () => {
    expect(autoExposureFactor(-40, 0)).toBeCloseTo(2 ** AUTO_EXPOSURE.maxBoostEv, 12);
    expect(autoExposureFactor(40, 0)).toBeCloseTo(2 ** -AUTO_EXPOSURE.maxCutEv, 12);
  });
});

describe('閃光の上限（WCAG 2.3.1）', () => {
  it('順応だけで画面全体の明るさが 1 秒に 3 回以上の山と谷を作らない', () => {
    expect(maxFlashRateHz()).toBeLessThan(3);
  });
});
