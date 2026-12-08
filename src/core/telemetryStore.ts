/**
 * Telemetry Store（SPEC §5.4）。
 *
 * - 描画・物理ループ（rAF, 60Hz 以上）は毎フレーム publish() で最新値を書き込む。
 * - React は useSyncExternalStore(subscribe, getSnapshot) で購読する。
 * - リスナー通知は intervalMs（既定 80ms ≒ 12.5Hz）に間引く。間引かれた最後の値は
 *   trailing タイマーで必ず届ける（取りこぼしなし）。
 * - getSnapshot() は「最後に通知した値」を返すため、通知と通知の間は参照が安定する
 *   （useSyncExternalStore の要件。React の再レンダリングもこのレートに律速される）。
 */

export interface TimerScheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface TelemetryStoreOptions {
  /** 通知の最小間隔 [ms]。既定 80ms（≒12.5Hz） */
  intervalMs?: number;
  /** 時刻関数 [ms]（テスト用に注入可能） */
  now?: () => number;
  /** タイマー（テスト用に注入可能） */
  scheduler?: TimerScheduler;
}

const defaultScheduler: TimerScheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
};

const RATE_WINDOW_MS = 1000;

export class TelemetryStore<T> {
  private latest: T;
  private snapshot: T;
  private readonly listeners = new Set<() => void>();
  private readonly intervalMs: number;
  private readonly now: () => number;
  private readonly scheduler: TimerScheduler;
  private lastNotifyAt = -Infinity;
  private trailingHandle: unknown = null;
  private dirty = false;

  // レート計測（1 秒窓）
  private windowStart: number;
  private publishInWindow = 0;
  private notifyInWindow = 0;
  /** 直近 1 秒窓での publish() 回数/秒（＝描画ループからの書き込みレート） */
  publishCountPerSec = 0;
  /** 直近 1 秒窓でのリスナー通知回数/秒（＝React 更新レート） */
  notifyCountPerSec = 0;

  constructor(initial: T, options: TelemetryStoreOptions = {}) {
    this.latest = initial;
    this.snapshot = initial;
    this.intervalMs = options.intervalMs ?? 80;
    this.now = options.now ?? (() => performance.now());
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.windowStart = this.now();
  }

  publish(frame: T): void {
    const t = this.now();
    this.latest = frame;
    this.dirty = true;
    this.publishInWindow++;
    this.rollWindow(t);

    if (t - this.lastNotifyAt >= this.intervalMs) {
      this.flush(t);
    } else if (this.trailingHandle === null) {
      const wait = this.lastNotifyAt + this.intervalMs - t;
      this.trailingHandle = this.scheduler.setTimeout(() => {
        this.trailingHandle = null;
        if (this.dirty) this.flush(this.now());
      }, wait);
    }
  }

  /** React 用：最後に通知したスナップショット（通知間で参照安定） */
  getSnapshot = (): T => this.snapshot;

  /** 物理ループ・デバッグ用：最新値（間引きなし） */
  getLatest(): T {
    return this.latest;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get listenerCount(): number {
    return this.listeners.size;
  }

  dispose(): void {
    if (this.trailingHandle !== null) {
      this.scheduler.clearTimeout(this.trailingHandle);
      this.trailingHandle = null;
    }
    this.listeners.clear();
  }

  private flush(t: number): void {
    if (this.trailingHandle !== null) {
      this.scheduler.clearTimeout(this.trailingHandle);
      this.trailingHandle = null;
    }
    this.lastNotifyAt = t;
    this.dirty = false;
    this.snapshot = this.latest;
    this.notifyInWindow++;
    this.rollWindow(t);
    for (const l of this.listeners) l();
  }

  private rollWindow(t: number): void {
    const elapsed = t - this.windowStart;
    if (elapsed >= RATE_WINDOW_MS) {
      this.publishCountPerSec = (this.publishInWindow * 1000) / elapsed;
      this.notifyCountPerSec = (this.notifyInWindow * 1000) / elapsed;
      this.publishInWindow = 0;
      this.notifyInWindow = 0;
      this.windowStart = t;
    }
  }
}
