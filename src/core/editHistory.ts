/**
 * 配置・編集の「元に戻す／やり直し」の履歴（ADR 0014 §2.3、three.js 非依存の純粋ロジック）。
 *
 * 時刻を戻す「巻き戻し」（ADR 0012 (a)、timeControl.ts の SnapshotRing）とは別物で、こちらは配置と編集だけを扱う。
 * 使い方：編集を適用する直前の状態を record() に渡す。undo(現在の状態) は 1 つ前の状態を返し、現在の状態をやり直し側へ積む。
 * スライダーのように同じ対象を続けて変えるときは、同じ key と時刻を渡すと coalesceMs 以内の変更を 1 つにまとめる。
 */

export interface EditHistoryOptions {
  /** 残す履歴の数（古いものから捨てる） */
  limit?: number;
  /** 同じ key の変更をまとめる間隔 [ms] */
  coalesceMs?: number;
}

export interface RecordOptions {
  key?: string;
  /** 時刻 [ms]（省略時は performance.now() / Date.now()） */
  time?: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export class EditHistory<T> {
  private readonly limit: number;
  private readonly coalesceMs: number;
  private undoStack: T[] = [];
  private redoStack: T[] = [];
  private lastKey: string | null = null;
  private lastTime = -Infinity;

  constructor(options: EditHistoryOptions = {}) {
    this.limit = Math.max(1, options.limit ?? 100);
    this.coalesceMs = options.coalesceMs ?? 800;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** 編集を適用する直前の状態を記録する（同じ key の連続した変更はまとめる） */
  record(before: T, options: RecordOptions = {}): void {
    const time = options.time ?? nowMs();
    const key = options.key ?? null;
    const merge = key !== null && key === this.lastKey && time - this.lastTime <= this.coalesceMs && this.undoStack.length > 0;
    this.lastKey = key;
    this.lastTime = time;
    this.redoStack = [];
    if (merge) return;
    this.undoStack.push(structuredClone(before));
    if (this.undoStack.length > this.limit) this.undoStack.splice(0, this.undoStack.length - this.limit);
  }

  /** 1 つ前の状態（なければ null）。current はやり直し側へ積む */
  undo(current: T): T | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(structuredClone(current));
    this.lastKey = null;
    return structuredClone(prev);
  }

  /** やり直し（なければ null）。current は元に戻す側へ積む */
  redo(current: T): T | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(structuredClone(current));
    this.lastKey = null;
    return structuredClone(next);
  }

  /** 次の undo で返る状態（取り出さない、複製しない。読むだけ） */
  peekUndo(): Readonly<T> | null {
    return this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
  }

  /** 次の redo で返る状態（取り出さない、複製しない。読むだけ） */
  peekRedo(): Readonly<T> | null {
    return this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1] : null;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastKey = null;
  }
}
