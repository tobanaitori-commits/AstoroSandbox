import { describe, expect, it } from 'vitest';
import { DynamicResolutionController } from '../src/core/dynamicResolution';

/** SPEC §2：統合 GPU Low 品質で p95 ≤ 33.3 ms を維持するための動的解像度 */
describe('DynamicResolutionController', () => {
  const make = (maxScale = 0.75) =>
    new DynamicResolutionController({ targetMs: 33.3, minScale: 0.4, maxScale, step: 0.1, downFrames: 20, upFrames: 60, headroom: 0.75 });

  it('starts at the quality preset maxScale and does not react to a single slow frame (hysteresis)', () => {
    const c = make();
    expect(c.scale).toBe(0.75);
    c.update(200);
    for (let i = 0; i < 5; i++) c.update(16);
    expect(c.scale).toBe(0.75);
    // 10 フレームだけ遅い → まだ下げない
    for (let i = 0; i < 10; i++) c.update(45);
    expect(c.scale).toBe(0.75);
  });

  it('steps down while frame time stays above the 33.3 ms target, never below 0.40x', () => {
    const c = make();
    const seen: number[] = [c.scale];
    for (let i = 0; i < 1000; i++) {
      c.update(50);
      if (c.scale !== seen[seen.length - 1]) seen.push(c.scale);
    }
    expect(c.scale).toBe(0.4);
    // 段階的（1 回に step 以下）で単調減少
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).toBeLessThan(seen[i - 1]);
      expect(seen[i - 1] - seen[i]).toBeLessThanOrEqual(0.1 + 1e-12);
    }
    expect(seen.length).toBeGreaterThanOrEqual(4);
  });

  it('recovers step by step up to maxScale (not beyond) when there is enough headroom', () => {
    const c = make();
    for (let i = 0; i < 1000; i++) c.update(60);
    expect(c.scale).toBe(0.4);
    let prev = c.scale;
    let ups = 0;
    for (let i = 0; i < 3000; i++) {
      c.update(12);
      if (c.scale > prev) {
        expect(c.scale - prev).toBeLessThanOrEqual(0.1 + 1e-12);
        ups++;
        prev = c.scale;
      }
    }
    expect(c.scale).toBe(0.75);
    expect(ups).toBeGreaterThanOrEqual(3);
  });

  it('holds the scale inside the dead band between headroom·target and target', () => {
    const c = make();
    for (let i = 0; i < 300; i++) c.update(60);
    const s = c.scale;
    for (let i = 0; i < 2000; i++) c.update(28); // 0.75·33.3 = 25 < 28 < 33.3
    expect(c.scale).toBe(s);
  });

  it('follows quality changes: setMaxScale clamps immediately and caps recovery; reset restores', () => {
    const c = make(1.0);
    c.setMaxScale(0.5);
    expect(c.scale).toBe(0.5);
    for (let i = 0; i < 2000; i++) c.update(10);
    expect(c.scale).toBe(0.5);
    c.setMaxScale(1.0);
    for (let i = 0; i < 4000; i++) c.update(10);
    expect(c.scale).toBe(1.0);
    for (let i = 0; i < 1000; i++) c.update(80);
    expect(c.scale).toBe(0.4);
    c.reset();
    expect(c.scale).toBe(1.0);
  });

  it('ignores invalid frame times (NaN, ≤ 0, Infinity)', () => {
    const c = make();
    for (let i = 0; i < 500; i++) {
      c.update(Number.NaN);
      c.update(-5);
      c.update(Infinity);
    }
    expect(c.scale).toBe(0.75);
    expect(Number.isFinite(c.averageFrameMs)).toBe(true);
  });

  it('a maxScale below minScale is respected as the only allowed scale', () => {
    const c = new DynamicResolutionController({ targetMs: 33.3, minScale: 0.4, maxScale: 0.3 });
    expect(c.scale).toBe(0.3);
    for (let i = 0; i < 1000; i++) c.update(100);
    expect(c.scale).toBe(0.3);
  });
});
