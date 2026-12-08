import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  JULIAN_YEAR_SECONDS,
  OFFSET_CARRY_QUANTUM,
  TimeController,
  differenceSeconds,
  mulberry32,
} from '../src/core/timeController';

/**
 * SPEC §5.2 / §9.2：TimeController の 2 段構成 (epoch, offset) と決定的キャプチャ時刻 t = k / fps。
 */
describe('TimeController: 2-level (epoch, offset) precision', () => {
  const EPOCH_1E9_YR = 1e9 * JULIAN_YEAR_SECONDS; // ≈ 3.15576e16 s

  it('a single float64 at 1e9 yr loses a 1 ms increment (motivation for the 2-level design)', () => {
    expect(EPOCH_1E9_YR).toBeCloseTo(3.15576e16, -12);
    // ulp(3.16e16) = 4 s → 1 ms は丸め落ちる
    expect(EPOCH_1E9_YR + 0.001 - EPOCH_1E9_YR).toBe(0);
  });

  it('keeps a 1 ms increment exactly at epoch = 1e9 yr', () => {
    const tc = new TimeController(EPOCH_1E9_YR, 0);
    const start = tc.snapshot();
    tc.addSeconds(0.001);
    expect(tc.offsetSeconds).toBe(0.001);
    expect(tc.epochSeconds).toBe(EPOCH_1E9_YR);
    expect(tc.secondsSince(start)).toBe(0.001);
    expect(differenceSeconds(tc.snapshot(), start)).toBe(0.001);
  });

  it('compares two instants 1 ms apart at 1e9 yr correctly', () => {
    const a = new TimeController(EPOCH_1E9_YR, 0);
    const b = new TimeController(EPOCH_1E9_YR, 0);
    b.addSeconds(0.001);
    expect(differenceSeconds(b.snapshot(), a.snapshot())).toBeGreaterThan(0);
    expect(differenceSeconds(a.snapshot(), b.snapshot())).toBe(-0.001);
  });

  it('accumulates 1000 × 1 ms to 1 s without drift', () => {
    const tc = new TimeController(EPOCH_1E9_YR, 0);
    const start = tc.snapshot();
    for (let i = 0; i < 1000; i++) tc.addSeconds(0.001);
    expect(Math.abs(tc.secondsSince(start) - 1)).toBeLessThan(1e-12);
  });

  it('carries whole quanta of the offset into the epoch while preserving ms resolution', () => {
    const tc = new TimeController(EPOCH_1E9_YR, 0);
    const start = tc.snapshot();
    tc.addSeconds(2 * OFFSET_CARRY_QUANTUM + 0.001);
    // offset は正規化され量子未満に収まり、epoch が繰り上がる
    expect(Math.abs(tc.offsetSeconds)).toBeLessThan(OFFSET_CARRY_QUANTUM);
    expect(tc.epochSeconds).toBeGreaterThan(EPOCH_1E9_YR);
    expect(Math.abs(tc.secondsSince(start) - (2 * OFFSET_CARRY_QUANTUM + 0.001))).toBeLessThan(1e-9);
    tc.addSeconds(0.001);
    expect(Math.abs(tc.secondsSince(start) - (2 * OFFSET_CARRY_QUANTUM + 0.002))).toBeLessThan(1e-9);
  });

  it('normalizes negative offsets too', () => {
    const tc = new TimeController(EPOCH_1E9_YR, 0);
    const start = tc.snapshot();
    tc.addSeconds(-3 * OFFSET_CARRY_QUANTUM - 0.25);
    expect(tc.offsetSeconds).toBeGreaterThanOrEqual(0);
    expect(tc.offsetSeconds).toBeLessThan(OFFSET_CARRY_QUANTUM);
    expect(Math.abs(tc.secondsSince(start) + 3 * OFFSET_CARRY_QUANTUM + 0.25)).toBeLessThan(1e-9);
  });

  it('realtime advance applies the playback rate (timeScale)', () => {
    const tc = new TimeController(0, 0);
    tc.timeScale = 8;
    tc.advanceRealtime(0.5);
    expect(tc.offsetSeconds).toBe(4);
    expect(tc.mode).toBe('realtime');
  });
});

describe('TimeController: deterministic capture mode (t = k / fps)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('frame k maps to exactly k / fps', () => {
    const tc = new TimeController();
    tc.setDeterministic(30, 1234);
    expect(tc.mode).toBe('deterministic');
    for (const k of [0, 1, 2, 29, 30, 31, 89, 1799]) expect(tc.frameTime(k)).toBe(k / 30);
    tc.setDeterministic(60, 1234);
    for (const k of [0, 1, 7, 59, 60, 3599]) expect(tc.frameTime(k)).toBe(k / 60);
  });

  it('does not depend on the wall clock at all', () => {
    const perf = vi.spyOn(performance, 'now');
    const date = vi.spyOn(Date, 'now');
    const tc = new TimeController();
    tc.setDeterministic(60, 7);
    for (let i = 0; i < 120; i++) tc.advanceFrame();
    tc.random();
    expect(tc.captureTimeSec).toBe(120 / 60);
    expect(perf).not.toHaveBeenCalled();
    expect(date).not.toHaveBeenCalled();
  });

  it('advanceFrame() is reproducible and recomputed from the origin (no accumulation)', () => {
    const run = () => {
      const tc = new TimeController(1e9 * JULIAN_YEAR_SECONDS, 12.5);
      tc.timeScale = 3;
      tc.setDeterministic(30, 42);
      const origin = tc.snapshot();
      const out: number[] = [];
      for (let i = 0; i < 90; i++) {
        tc.advanceFrame();
        out.push(tc.frameIndex, tc.captureTimeSec, tc.secondsSince(origin), tc.random());
      }
      return out;
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    // 90 フレーム後：映像時刻 3 s、シミュレーション時間は timeScale 倍
    expect(a[a.length - 3]).toBe(90 / 30);
    expect(Math.abs(a[a.length - 2] - 3 * (90 / 30))).toBeLessThan(1e-9);
  });

  it('setFrame(k) jumps deterministically', () => {
    const tc = new TimeController();
    tc.setDeterministic(30, 1);
    tc.setFrame(45);
    expect(tc.frameIndex).toBe(45);
    expect(tc.captureTimeSec).toBe(45 / 30);
  });

  it('rejects invalid fps', () => {
    const tc = new TimeController();
    expect(() => tc.setDeterministic(0, 1)).toThrow();
    expect(() => tc.setDeterministic(Number.NaN, 1)).toThrow();
  });

  it('returns to realtime mode', () => {
    const tc = new TimeController();
    tc.setDeterministic(30, 1);
    tc.setRealtime();
    expect(tc.mode).toBe('realtime');
  });
});

describe('mulberry32 seeded PRNG', () => {
  it('same seed → identical sequence', () => {
    const a = mulberry32(20261209);
    const b = mulberry32(20261209);
    for (let i = 0; i < 1000; i++) expect(a()).toBe(b());
  });

  it('different seeds → different sequences, values in [0, 1)', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    let same = 0;
    for (let i = 0; i < 100; i++) {
      const x = a();
      const y = b();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      if (x === y) same++;
    }
    expect(same).toBeLessThan(5);
  });

  it('TimeController.random() restarts from the seed on setDeterministic', () => {
    const tc = new TimeController();
    tc.setDeterministic(30, 99);
    const first = [tc.random(), tc.random(), tc.random()];
    tc.setDeterministic(30, 99);
    expect([tc.random(), tc.random(), tc.random()]).toEqual(first);
  });
});
