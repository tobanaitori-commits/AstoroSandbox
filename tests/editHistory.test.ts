/**
 * ADR 0014 §2.3「元に戻す」と「巻き戻し」は別物。実装：src/core/editHistory.ts（配置・編集の取り消し履歴）。
 */
import { describe, expect, it } from 'vitest';
import { EditHistory } from '../src/core/editHistory';

interface S {
  items: { id: number; r: number }[];
}

const s = (...rs: number[]): S => ({ items: rs.map((r, i) => ({ id: i, r })) });

describe('EditHistory', () => {
  it('元に戻す／やり直しで状態がそのまま（深いコピー）で戻る', () => {
    const h = new EditHistory<S>();
    expect(h.canUndo).toBe(false);
    let cur = s(1);
    h.record(cur);
    cur = s(1, 2);
    h.record(cur);
    cur = s(1, 2, 3);
    const u1 = h.undo(cur);
    expect(u1).toEqual(s(1, 2));
    const u2 = h.undo(u1!);
    expect(u2).toEqual(s(1));
    expect(h.undo(u2!)).toBeNull();
    const r1 = h.redo(u2!);
    expect(r1).toEqual(s(1, 2));
    const r2 = h.redo(r1!);
    expect(r2).toEqual(s(1, 2, 3));
    expect(h.redo(r2!)).toBeNull();
  });

  it('記録した状態を後で書き換えても履歴は変わらない', () => {
    const h = new EditHistory<S>();
    const before = s(1);
    h.record(before);
    before.items[0].r = 99;
    expect(h.undo(s(5))).toEqual(s(1));
  });

  it('新しい編集を記録するとやり直しの履歴は消える', () => {
    const h = new EditHistory<S>();
    h.record(s(1));
    const back = h.undo(s(1, 2))!;
    expect(h.canRedo).toBe(true);
    h.record(back);
    expect(h.canRedo).toBe(false);
  });

  it('同じキーの連続した変更（スライダー）は 1 つにまとめ、間があけば分ける', () => {
    const h = new EditHistory<S>({ coalesceMs: 800 });
    h.record(s(1), { key: 'radius:0', time: 0 });
    h.record(s(2), { key: 'radius:0', time: 100 });
    h.record(s(3), { key: 'radius:0', time: 300 });
    // まとめた 1 つ：元に戻すと最初の変更の前（1）に戻る
    expect(h.undo(s(4))).toEqual(s(1));
    expect(h.canUndo).toBe(false);

    const h2 = new EditHistory<S>({ coalesceMs: 800 });
    h2.record(s(1), { key: 'radius:0', time: 0 });
    h2.record(s(2), { key: 'radius:0', time: 2000 });
    h2.record(s(3), { key: 'radius:1', time: 2100 });
    expect(h2.undo(s(4))).toEqual(s(3));
    expect(h2.undo(s(3))).toEqual(s(2));
    expect(h2.undo(s(2))).toEqual(s(1));
  });

  it('元に戻したあとの同じキーの変更はまとめない', () => {
    const h = new EditHistory<S>({ coalesceMs: 800 });
    h.record(s(1), { key: 'k', time: 0 });
    const back = h.undo(s(2))!;
    h.record(back, { key: 'k', time: 10 });
    expect(h.canUndo).toBe(true);
    expect(h.undo(s(3))).toEqual(s(1));
  });

  it('上限を超えた古い履歴は捨てる', () => {
    const h = new EditHistory<S>({ limit: 3 });
    for (let i = 0; i < 5; i++) h.record(s(i));
    let cur: S | null = s(5);
    const seen: S[] = [];
    while ((cur = h.undo(cur!))) seen.push(cur);
    expect(seen).toEqual([s(4), s(3), s(2)]);
  });

  it('clear で空になる', () => {
    const h = new EditHistory<S>();
    h.record(s(1));
    h.clear();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });
});
