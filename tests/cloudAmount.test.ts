// 雲の量のスライダー（地球型・凍結の岩石惑星、ADR 0027 追記）
import { describe, expect, it } from 'vitest';
import { CLOUD_AMOUNT_DEFAULT, cloudCoverWithAmount, cloudMarchSteps, interleavedGradientNoise } from '../src/render/rocky/cloudAmount';

describe('cloudCoverWithAmount', () => {
  it('既定（0.5）は気候の雲の量のまま、0 で快晴、1 で全天の雲', () => {
    expect(CLOUD_AMOUNT_DEFAULT).toBe(0.5);
    for (const c of [0, 0.2, 0.7, 1]) {
      expect(cloudCoverWithAmount(c, 0.5)).toBeCloseTo(c, 12);
      expect(cloudCoverWithAmount(c, 0)).toBe(0);
      expect(cloudCoverWithAmount(c, 1)).toBeCloseTo(1, 12);
    }
  });
  it('量に対して単調、0〜1 の範囲', () => {
    for (const c of [0, 0.3, 0.9]) {
      let prev = -1;
      for (let a = 0; a <= 1.0001; a += 0.05) {
        const v = cloudCoverWithAmount(c, a);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
  });
});

describe('雲のレイマーチの標本', () => {
  it('歩数は雲の層の中の道のり / 0.35 km（16〜64）', () => {
    expect(cloudMarchSteps(3)).toBe(16);
    expect(cloudMarchSteps(14)).toBe(40);
    expect(cloudMarchSteps(70)).toBe(64);
  });
  it('ずらし方（interleaved gradient noise、Jimenez 2014）は 0〜1 で、隣の画素と偏らない', () => {
    let sum = 0;
    let n = 0;
    let adj = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const v = interleavedGradientNoise(x + 0.5, y + 0.5);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        sum += v;
        n++;
        adj += Math.abs(v - interleavedGradientNoise(x + 1.5, y + 0.5));
      }
    }
    expect(sum / n).toBeGreaterThan(0.45);
    expect(sum / n).toBeLessThan(0.55);
    // 隣どうしは十分に違う（白色雑音の平均差 1/3 より大きい＝高い周波数に寄っている）
    expect(adj / n).toBeGreaterThan(0.3);
  });
});
