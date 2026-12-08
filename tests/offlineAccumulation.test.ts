import { describe, expect, it } from 'vitest';
import { OFFLINE_RAY_QUALITY, offlineFrameSeed, offlineSampleJitter, onlineAverageWeight, stripTiles } from '../src/render/post/offlineAccumulation';
import { halton } from '../src/render/post/postMath';

/**
 * SPEC §9.1 / §9.2：撮影モードの決定的マルチサンプル蓄積（TAA 不使用）と TDR 対策のタイル分割。
 */
describe('offline multi-sample accumulation', () => {
  it('sample jitter is Halton(2,3), deterministic, inside the pixel', () => {
    for (const n of [2, 4, 8]) {
      for (let s = 0; s < n; s++) {
        const [x, y] = offlineSampleJitter(s);
        expect(x).toBe(halton(s + 1, 2) - 0.5);
        expect(y).toBe(halton(s + 1, 3) - 0.5);
        expect(Math.abs(x)).toBeLessThan(0.5);
        expect(Math.abs(y)).toBeLessThan(0.5);
      }
    }
  });

  it('jitter samples are well spread (mean near the pixel centre)', () => {
    let mx = 0;
    let my = 0;
    for (let s = 0; s < 8; s++) {
      const [x, y] = offlineSampleJitter(s);
      mx += x / 8;
      my += y / 8;
    }
    expect(Math.abs(mx)).toBeLessThan(0.1);
    expect(Math.abs(my)).toBeLessThan(0.1);
  });

  it('online running average with weight 1/(s+1) equals the arithmetic mean', () => {
    const samples = [3.5, 0.25, 12, 7, 1e-3, 40, 2, 9];
    let acc = 0;
    samples.forEach((v, s) => {
      const w = onlineAverageWeight(s);
      acc = acc * (1 - w) + v * w;
    });
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    expect(acc).toBeCloseTo(mean, 12);
    expect(onlineAverageWeight(0)).toBe(1);
  });

  it('frame seed is deterministic and unique per (frame, sample)', () => {
    const seen = new Set<number>();
    for (let k = 0; k < 10; k++) for (let s = 0; s < 4; s++) seen.add(offlineFrameSeed(17, k, 4, s));
    expect(seen.size).toBe(40);
    expect(offlineFrameSeed(17, 3, 4, 2)).toBe(offlineFrameSeed(17, 3, 4, 2));
  });

  it('strip tiles cover the image exactly once without overlap', () => {
    for (const [h, rows] of [
      [1080, 240],
      [1920, 240],
      [7, 3],
      [100, 1000],
    ] as const) {
      const tiles = stripTiles(h, rows);
      let y = 0;
      for (const t of tiles) {
        expect(t.y).toBe(y);
        expect(t.height).toBeGreaterThan(0);
        expect(t.height).toBeLessThanOrEqual(rows);
        y += t.height;
      }
      expect(y).toBe(h);
    }
    expect(stripTiles(1080, 240)).toHaveLength(5);
    expect(stripTiles(1920, 240)).toHaveLength(8);
  });

  it('offline ray quality is at least the Ultra realtime preset', () => {
    expect(OFFLINE_RAY_QUALITY).toEqual({ maxSteps: 420, stepScale: 0.048, volumeStep: 0.55, maxVolumeSamples: 64, fbmOctaves: 4 });
  });
});
