/**
 * 実験モジュール読み込みの進捗通知と、UI 描画を挟むためのユーティリティ。
 */

export type LoadPhase = 'module' | 'resources' | 'setup' | 'render' | 'done';

export interface LoadProgress {
  readonly phase: LoadPhase;
  /** 0〜1 の単調非減少の進捗率 */
  readonly progress: number;
  /** 現在の工程を表す i18n キー */
  readonly detailKey: string;
}

export type LoadProgressCallback = (progress: LoadProgress) => void;
export type ModuleLoadProgressCallback = (subProgress: number, detailKey?: string) => void;

export const DEFAULT_LOAD_DETAIL_KEYS: Record<LoadPhase, string> = {
  module: 'app.loadingStages.module',
  resources: 'app.loadingStages.resources',
  setup: 'app.loadingStages.setup',
  render: 'app.loadingStages.render',
  done: 'app.loadingStages.done',
};

/** 進捗値を [0, 1] に収める（NaN・非有限値は 0） */
export function clampProgress(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/** 0〜1 の進捗率を整数のパーセント（0〜100）へ丸める */
export function formatLoadPercent(progress: number): number {
  return Math.round(clampProgress(progress) * 100);
}

/** 単調非減少を保ちつつ進捗を通知するトラッカー */
export function createLoadProgressTracker(onProgress?: LoadProgressCallback) {
  let last = 0;

  const report = (phase: LoadPhase, progress: number, detailKey?: string): void => {
    const next = Math.max(last, clampProgress(progress));
    last = next;
    onProgress?.({
      phase,
      progress: next,
      detailKey: detailKey ?? DEFAULT_LOAD_DETAIL_KEYS[phase],
    });
  };

  const reportSub = (phase: LoadPhase, start: number, end: number, subProgress: number, detailKey?: string): void => {
    const s = clampProgress(start);
    const e = Math.max(s, clampProgress(end));
    const sub = clampProgress(subProgress);
    report(phase, s + (e - s) * sub, detailKey);
  };

  return { report, reportSub };
}

/**
 * 次の描画フレームまでメインスレッドを譲る（React の再描画とブラウザのペイントを挟むため）。
 * バックグラウンドタブ等で requestAnimationFrame が止まっても固まらないよう fallbackMs で確実に返す。
 */
export function yieldToPaint(fallbackMs = 50): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    let settled = false;
    let rafId = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (rafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      resolve();
    };
    const timer = setTimeout(finish, fallbackMs);
    rafId = requestAnimationFrame(() => {
      clearTimeout(timer);
      setTimeout(finish, 0);
    });
  });
}

export interface ShaderCompileProgress {
  readonly active: boolean;
  readonly done: number;
  readonly total: number;
}

export interface ShaderCompileTrackerOptions {
  /** 同時に走らせるコンパイル本数の上限（省略時・非有限は無制限） */
  maxConcurrent?: number;
  /** 各コンパイル投入の直前に挟む待機（フレーム分散用。省略時は同期投入） */
  yieldBeforeLaunch?: () => Promise<void>;
}

export interface CompileEntriesOptions {
  /** 'front' で待機列の先頭に積む（画面表示に必要な材質を優先） */
  priority?: 'front' | 'back';
  /** 同時実行数の上限を更新する */
  maxConcurrent?: number;
}

/**
 * KHR_parallel_shader_compile の有無と論理コア数から同時コンパイル数の目安を決める。
 * 並列拡張が無ければ同期コンパイルになるため 1 本ずつに抑える。
 */
export function recommendedShaderConcurrency(parallelSupported: boolean, hardwareConcurrency?: number): number {
  if (!parallelSupported) return 1;
  const cores =
    typeof hardwareConcurrency === 'number' && Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0
      ? hardwareConcurrency
      : 4;
  if (cores >= 8) return 3;
  if (cores >= 4) return 2;
  return 1;
}

function normalizeConcurrency(v: number | undefined): number {
  if (v === undefined || !Number.isFinite(v)) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor(v));
}

/**
 * 複数のマテリアルの非同期シェーダーコンパイルを並列数上限・フレーム分散つきで進め、
 * 完了済み数 / 合計数の進捗を管理する（Three.js 非依存）。
 */
export class ShaderCompileTracker<M extends object> {
  private readonly compiled = new WeakSet<M>();
  private readonly pending = new WeakSet<M>();
  private readonly queue: { mat: M; run: () => Promise<unknown> }[] = [];
  private maxConcurrent: number;
  private readonly yieldBeforeLaunch: (() => Promise<void>) | null;
  private done = 0;
  private total = 0;
  private inFlight = 0;
  /** 投入済みでまだ済んでいない材質（進捗バーの「何を」） */
  private readonly running = new Set<M>();
  private pumping = false;
  private disposed = false;

  constructor(options?: ShaderCompileTrackerOptions) {
    this.maxConcurrent = normalizeConcurrency(options?.maxConcurrent);
    this.yieldBeforeLaunch = options?.yieldBeforeLaunch ?? null;
  }

  isCompiled(mat: M): boolean {
    return this.compiled.has(mat);
  }

  /**
   * 材質の組の準備の状態（天体ごとの印、ユーザーの要望 2026-12-19）：すべて済み → ready、どれかが待機・コンパイル中 → compiling、
   * それ以外（材質がない・まだ積んでいない）→ none
   */
  statusOf(mats: readonly M[]): 'ready' | 'compiling' | 'none' {
    if (mats.length === 0) return 'none';
    if (mats.every((m) => this.compiled.has(m))) return 'ready';
    return mats.some((m) => this.pending.has(m)) ? 'compiling' : 'none';
  }

  /** いまコンパイル中（投入済み）の材質。待機列のものは含めない */
  compilingNow(): M[] {
    return [...this.running];
  }

  get progress(): ShaderCompileProgress {
    const active = !this.disposed && (this.inFlight > 0 || this.queue.length > 0);
    return { active, done: active ? this.done : 0, total: active ? this.total : 0 };
  }

  compileEntries<T>(entries: readonly { item: T; mat: M }[], launch: (item: T) => Promise<unknown>, opts?: CompileEntriesOptions): void {
    if (this.disposed) return;
    if (opts?.maxConcurrent !== undefined) {
      this.maxConcurrent = normalizeConcurrency(opts.maxConcurrent);
    }
    const seen = new Set<M>();
    const fresh: { mat: M; run: () => Promise<unknown> }[] = [];
    const front = opts?.priority === 'front';
    for (const entry of entries) {
      if (seen.has(entry.mat) || this.compiled.has(entry.mat)) continue;
      if (this.pending.has(entry.mat)) {
        // 待機中（まだ投入していない）なら、'front' の要求で列の先頭へ移す。合計は数え直さない
        if (front) {
          const i = this.queue.findIndex((q) => q.mat === entry.mat);
          if (i >= 0) {
            seen.add(entry.mat);
            fresh.push(this.queue.splice(i, 1)[0]);
            this.total--;
          }
        }
        continue;
      }
      seen.add(entry.mat);
      this.pending.add(entry.mat);
      const item = entry.item;
      fresh.push({ mat: entry.mat, run: () => launch(item) });
    }
    if (fresh.length === 0) return;

    this.total += fresh.length;
    if (front) this.queue.unshift(...fresh);
    else this.queue.push(...fresh);
    this.schedulePump();
  }

  private schedulePump(): void {
    if (this.disposed || this.queue.length === 0 || this.inFlight >= this.maxConcurrent) return;
    if (!this.yieldBeforeLaunch) {
      while (!this.disposed && this.queue.length > 0 && this.inFlight < this.maxConcurrent) {
        const entry = this.queue.shift()!;
        this.startEntry(entry);
      }
      return;
    }
    if (this.pumping) return;
    this.pumping = true;
    void this.pumpAsync();
  }

  private async pumpAsync(): Promise<void> {
    try {
      while (!this.disposed && this.queue.length > 0 && this.inFlight < this.maxConcurrent) {
        await this.yieldBeforeLaunch!();
        if (this.disposed || this.queue.length === 0 || this.inFlight >= this.maxConcurrent) break;
        const entry = this.queue.shift()!;
        this.startEntry(entry);
      }
    } finally {
      this.pumping = false;
      if (!this.disposed && this.queue.length > 0 && this.inFlight < this.maxConcurrent) {
        this.schedulePump();
      }
    }
  }

  private startEntry(entry: { mat: M; run: () => Promise<unknown> }): void {
    this.inFlight++;
    this.running.add(entry.mat);
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(entry.run());
    } catch (err) {
      p = Promise.reject(err);
    }
    void p
      .then(() => {
        if (!this.disposed) this.compiled.add(entry.mat);
      })
      .catch(() => {})
      .finally(() => {
        this.pending.delete(entry.mat);
        this.running.delete(entry.mat);
        if (this.disposed) return;
        this.done++;
        this.inFlight--;
        if (this.inFlight <= 0 && this.queue.length === 0) {
          this.inFlight = 0;
          this.done = 0;
          this.total = 0;
        } else {
          this.schedulePump();
        }
      });
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.running.clear();
    this.inFlight = 0;
    this.done = 0;
    this.total = 0;
  }
}
