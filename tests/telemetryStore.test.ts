import { describe, expect, it } from 'vitest';
import { TelemetryStore, type TimerScheduler } from '../src/core/telemetryStore';

/** 注入クロック＋手動タイマー。advance() で時刻を進め、期限到来したタイマーを実行する。 */
function createFakeClock() {
  let t = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const scheduler: TimerScheduler = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id as number);
    },
  };
  const advanceTo = (target: number) => {
    for (;;) {
      let dueId = -1;
      let dueAt = Infinity;
      for (const [id, tm] of timers) {
        if (tm.at <= target && tm.at < dueAt) {
          dueAt = tm.at;
          dueId = id;
        }
      }
      if (dueId < 0) break;
      const tm = timers.get(dueId)!;
      timers.delete(dueId);
      t = tm.at;
      tm.fn();
    }
    t = target;
  };
  return { now: () => t, scheduler, advanceTo, pendingTimers: () => timers.size };
}

interface Frame {
  seq: number;
}

describe('TelemetryStore throttling', () => {
  it('throttles 60 Hz publishes down to 10–15 Hz listener notifications', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: -1 }, { now: clock.now, scheduler: clock.scheduler });
    let notifications = 0;
    store.subscribe(() => notifications++);

    const frameMs = 1000 / 60;
    const durationMs = 3000;
    let seq = 0;
    for (let t = 0; t < durationMs; t += frameMs) {
      clock.advanceTo(t);
      store.publish({ seq: seq++ });
    }
    clock.advanceTo(durationMs);

    const hz = notifications / (durationMs / 1000);
    expect(hz).toBeGreaterThanOrEqual(10);
    expect(hz).toBeLessThanOrEqual(15);
    expect(seq / (durationMs / 1000)).toBeGreaterThanOrEqual(59);
  });

  it('never notifies faster than the interval (default 80 ms)', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: -1 }, { now: clock.now, scheduler: clock.scheduler });
    const times: number[] = [];
    store.subscribe(() => times.push(clock.now()));
    for (let t = 0; t < 2000; t += 5) {
      // 200 Hz の過負荷でも
      clock.advanceTo(t);
      store.publish({ seq: t });
    }
    for (let i = 1; i < times.length; i++) {
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(80 - 1e-9);
    }
  });

  it('reports publishCountPerSec and notifyCountPerSec accurately', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: -1 }, { now: clock.now, scheduler: clock.scheduler });
    store.subscribe(() => {});
    const frameMs = 1000 / 60;
    for (let t = 0; t < 3000; t += frameMs) {
      clock.advanceTo(t);
      store.publish({ seq: Math.round(t) });
    }
    expect(store.publishCountPerSec).toBeGreaterThan(57);
    expect(store.publishCountPerSec).toBeLessThan(63);
    expect(store.notifyCountPerSec).toBeGreaterThanOrEqual(10);
    expect(store.notifyCountPerSec).toBeLessThanOrEqual(15);
  });

  it('delivers the last value via trailing flush (no dropped final update)', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: -1 }, { now: clock.now, scheduler: clock.scheduler });
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().seq));

    clock.advanceTo(0);
    store.publish({ seq: 1 }); // 即時通知
    clock.advanceTo(10);
    store.publish({ seq: 2 }); // 間引き対象
    clock.advanceTo(20);
    store.publish({ seq: 3 }); // 間引き対象（最後の値）
    expect(seen).toEqual([1]);
    expect(store.getSnapshot().seq).toBe(1); // 通知前のスナップショットは安定
    expect(store.getLatest().seq).toBe(3); // 最新値は常に取得可能

    clock.advanceTo(200); // 以降 publish なし → trailing タイマーが最後の値を届ける
    expect(seen).toEqual([1, 3]);
    expect(store.getSnapshot().seq).toBe(3);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('getSnapshot returns a referentially stable value between notifications', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: 0 }, { now: clock.now, scheduler: clock.scheduler });
    store.publish({ seq: 1 });
    const a = store.getSnapshot();
    clock.advanceTo(5);
    store.publish({ seq: 2 });
    expect(store.getSnapshot()).toBe(a);
  });

  it('subscribe / unsubscribe work and unsubscribe stops notifications', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: 0 }, { now: clock.now, scheduler: clock.scheduler });
    let a = 0;
    let b = 0;
    const unA = store.subscribe(() => a++);
    store.subscribe(() => b++);
    store.publish({ seq: 1 });
    expect([a, b]).toEqual([1, 1]);
    unA();
    clock.advanceTo(100);
    store.publish({ seq: 2 });
    expect([a, b]).toEqual([1, 2]);
    expect(store.listenerCount).toBe(1);
  });

  it('dispose cancels pending trailing timers', () => {
    const clock = createFakeClock();
    const store = new TelemetryStore<Frame>({ seq: 0 }, { now: clock.now, scheduler: clock.scheduler });
    let n = 0;
    store.subscribe(() => n++);
    store.publish({ seq: 1 });
    clock.advanceTo(10);
    store.publish({ seq: 2 });
    expect(clock.pendingTimers()).toBe(1);
    store.dispose();
    expect(clock.pendingTimers()).toBe(0);
    clock.advanceTo(500);
    expect(n).toBe(1);
  });
});
