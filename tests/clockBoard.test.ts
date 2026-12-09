/**
 * SPEC §10.7「途中で置いた時計」（ADR 0014 §2.3〜2.4）。実装：src/experiments/bh-showcase/clockBoard.ts。
 * 単位系：R_s = 1, c = 1。時刻は PG 座標時 T（R_s/c）。
 */
import { describe, expect, it } from 'vitest';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import {
  ClockBoard,
  circularPlaneE2,
  splitViewportNdc,
  clockLocalTime,
  nextClockDirection,
  placementIssue,
  rotateY,
} from '../src/experiments/bh-showcase/clockBoard';
import { CLOCK_RADIUS_RANGE, DEFAULT_CLOCKS, MAX_CLOCKS } from '../src/experiments/bh-showcase/params';
import { createClockWorldline } from '../src/physics/schwarzschildClocks';

const BASE: Float64Vec3 = [Math.sin(0.6) * Math.cos(0.4), Math.sin(0.4), Math.cos(0.6) * Math.cos(0.4)];
const SPACING = (11 * Math.PI) / 180;
const dot = (a: Float64Vec3, b: Float64Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('placementIssue（置けない理由）', () => {
  it('種類ごとの半径の範囲と上限', () => {
    expect(placementIssue('static', 1.01, 0)).toBe('staticInside');
    expect(placementIssue('static', 0.5, 0)).toBe('staticInside');
    expect(placementIssue('static', 1.02, 0)).toBeNull();
    expect(placementIssue('circular', 1.55, 0)).toBe('circularInside');
    expect(placementIssue('circular', 1.6, 0)).toBeNull();
    expect(placementIssue('dropFromRest', 1.2, 0)).toBe('releaseInside');
    expect(placementIssue('raindrop', 1.2, 0)).toBe('releaseInside');
    expect(placementIssue('raindrop', 25, 0)).toBe('tooFar');
    expect(placementIssue('static', 5, MAX_CLOCKS)).toBe('full');
    expect(placementIssue('static', Number.NaN, 0)).toBe('tooFar');
  });
});

describe('ClockBoard', () => {
  it('既定の 3 個は従来と同じ並び（基準方向から y 軸まわりに等間隔）で T = 0 に解放', () => {
    const b = new ClockBoard(BASE, SPACING);
    expect(b.clocks).toHaveLength(DEFAULT_CLOCKS.length);
    b.clocks.forEach((c, i) => {
      expect(c.kind).toBe(DEFAULT_CLOCKS[i].kind);
      expect(c.radius).toBe(DEFAULT_CLOCKS[i].radius);
      const want = rotateY(BASE, (i - 1) * SPACING);
      for (let j = 0; j < 3; j++) expect(c.dir[j]).toBeCloseTo(want[j], 12);
      expect(c.epoch).toBe(0);
    });
  });

  it('点を指定して置くと、その方向・半径・置いた時刻 T で解放され、円軌道は置く面の中を回る', () => {
    const b = new ClockBoard(BASE, SPACING);
    const p: Float64Vec3 = [3, 0, -4];
    const res = b.add('circular', 12.5, { point: p, normal: [0, 1, 0] });
    expect(res.ok).toBe(true);
    const c = b.clocks[b.clocks.length - 1];
    expect(c.radius).toBeCloseTo(5, 14);
    expect(c.dir).toEqual([0.6, 0, -0.8]);
    expect(c.epoch).toBe(12.5);
    const e2 = circularPlaneE2(c.dir, c.normal);
    expect(Math.abs(e2[1])).toBeLessThan(1e-15);
    expect(Math.abs(dot(e2, c.dir))).toBeLessThan(1e-15);
  });

  it('置けない点・上限では置かず、理由を返す', () => {
    const b = new ClockBoard(BASE, SPACING);
    expect(b.add('static', 0, { point: [0.5, 0, 0], normal: [0, 1, 0] })).toEqual({ ok: false, issue: 'staticInside' });
    expect(b.add('static', 0).ok).toBe(true);
    expect(b.add('static', 0)).toEqual({ ok: false, issue: 'full' });
    expect(b.clocks).toHaveLength(MAX_CLOCKS);
  });

  it('点を指定しないときは、既存の時計と重ならない方向に既定の半径で置く', () => {
    const b = new ClockBoard(BASE, SPACING);
    b.add('raindrop', 0);
    const c = b.clocks[3];
    expect(c.radius).toBe(CLOCK_RADIUS_RANGE.raindrop.default);
    for (const o of b.clocks.slice(0, 3)) expect(Math.acos(Math.min(1, dot(o.dir, c.dir)))).toBeGreaterThan(0.7 * SPACING);
    expect(nextClockDirection([], BASE, SPACING)).toEqual(BASE);
  });

  it('時計の状態は wl.at(T − T₀)（PG 座標時の平行移動不変性）', () => {
    const b = new ClockBoard(BASE, SPACING);
    b.add('dropFromRest', 30, { point: [0, 0, 6], normal: [0, 1, 0] });
    const c = b.clocks[3];
    const wl = createClockWorldline(c);
    expect(clockLocalTime(c, 30)).toBe(0);
    expect(clockLocalTime(c, 41.5)).toBe(11.5);
    expect(wl.at(clockLocalTime(c, 41.5))).toEqual(createClockWorldline({ kind: 'dropFromRest', radius: 6 }).at(11.5));
    // 置く前（巻き戻しで T < T₀）は解放前の姿：静止落下は r₀ で静止
    expect(wl.at(clockLocalTime(c, 20)).r).toBe(6);
  });

  it('元に戻す／やり直しで配置がビット単位で戻る（追加・種類・半径・削除・リスタート）', () => {
    const b = new ClockBoard(BASE, SPACING);
    const s0 = structuredClone(b.state);
    b.add('circular', 3, { point: [0, 0, -7], normal: [0, 1, 0] });
    const s1 = structuredClone(b.state);
    b.setKind(0, 'raindrop');
    const s2 = structuredClone(b.state);
    b.setRadius(1, 9, 0);
    const s3 = structuredClone(b.state);
    b.remove(2);
    const s4 = structuredClone(b.state);
    b.restart(50);
    expect(b.clocks.every((c) => c.epoch === 50)).toBe(true);
    for (const want of [s4, s3, s2, s1, s0]) {
      expect(b.undo()).toBe(true);
      expect(b.state).toEqual(want);
    }
    expect(b.undo()).toBe(false);
    b.redo();
    b.redo();
    expect(b.state).toEqual(s2);
  });

  it('半径のスライダーを動かし続けた変更は 1 回の「元に戻す」で戻る', () => {
    const b = new ClockBoard(BASE, SPACING);
    const s0 = structuredClone(b.state);
    b.setRadius(0, 3, 0);
    b.setRadius(0, 4, 100);
    b.setRadius(0, 5, 200);
    expect(b.clocks[0].radius).toBe(5);
    b.undo();
    expect(b.state).toEqual(s0);
  });

  it('種類を変えると半径はその種類の範囲に収める', () => {
    const b = new ClockBoard(BASE, SPACING);
    b.setKind(0, 'circular'); // 静止 r = 2 → 円軌道（≥ 1.6）はそのまま
    expect(b.clocks[0].radius).toBe(2);
    b.setRadius(0, 1.1, 0); // 円軌道の範囲に収まる
    expect(b.clocks[0].radius).toBe(1.6);
  });

  it('コピーと貼り付け：種類と半径を写し、貼り付けた時刻で解放する', () => {
    const b = new ClockBoard(BASE, SPACING);
    expect(b.canPaste).toBe(false);
    b.copy(1);
    expect(b.canPaste).toBe(true);
    expect(b.paste(7).ok).toBe(true);
    const c = b.clocks[3];
    expect(c.kind).toBe('dropFromRest');
    expect(c.radius).toBe(6);
    expect(c.epoch).toBe(7);
    expect(c.id).not.toBe(b.clocks[1].id);
  });

  it('ID は削除や元に戻すのあとも使い回さない', () => {
    const b = new ClockBoard(BASE, SPACING);
    const ids = b.clocks.map((c) => c.id);
    b.remove(0);
    b.add('static', 0);
    expect(ids).not.toContain(b.clocks[2].id);
    expect(b.indexOf(ids[1])).toBe(0);
    expect(b.indexOf(ids[0])).toBe(-1);
  });

  it('時計 0 個から始められ、最後の 1 個も外せる（全視点で置く。時計のないプリセット）', () => {
    const b = new ClockBoard(BASE, SPACING, []);
    expect(b.clocks).toHaveLength(0);
    expect(b.add('static', 0).ok).toBe(true);
    expect(b.remove(0)).toBe(true);
    expect(b.clocks).toHaveLength(0);
    expect(b.undo()).toBe(true);
    expect(b.clocks).toHaveLength(1);
  });

  it('reset：プリセットの時計に置き換え、元に戻すの履歴を消す（ID は使い回さない）', () => {
    const b = new ClockBoard(BASE, SPACING);
    const oldIds = b.clocks.map((c) => c.id);
    b.add('static', 0);
    b.copy(0);
    const v = b.version;
    b.reset([], 5);
    expect(b.clocks).toHaveLength(0);
    expect(b.state.origin).toBe(5);
    expect(b.canUndo).toBe(false);
    expect(b.canRedo).toBe(false);
    expect(b.canPaste).toBe(true); // クリップボードは残す
    expect(b.version).toBeGreaterThan(v);
    b.reset(DEFAULT_CLOCKS, 9);
    expect(b.clocks).toHaveLength(DEFAULT_CLOCKS.length);
    expect(b.clocks.every((c) => c.epoch === 9)).toBe(true);
    // 既定の並びはコンストラクタと同じ
    const fresh = new ClockBoard(BASE, SPACING);
    b.clocks.forEach((c, i) => expect(dot(c.dir, fresh.clocks[i].dir)).toBeCloseTo(1, 12));
    b.clocks.forEach((c) => expect(oldIds).not.toContain(c.id));
  });
});

describe('splitViewportNdc（画面分割の左右への割り当て、ADR 0014 §2.2）', () => {
  it('分割なしはそのまま', () => {
    expect(splitViewportNdc(0.3, null)).toEqual({ index: 0, ndcX: 0.3 });
  });

  it('左半分・右半分をそれぞれの NDC [−1, 1] に写す（描画と同じ floor(W/2) の境界）', () => {
    // 境界 = 0.5：左端 −1 → −1、中央の少し左 → ほぼ 1、右端 1 → 1
    expect(splitViewportNdc(-1, 0.5)).toEqual({ index: 0, ndcX: -1 });
    const l = splitViewportNdc(-0.5, 0.5);
    expect(l.index).toBe(0);
    expect(l.ndcX).toBeCloseTo(0, 12);
    const r = splitViewportNdc(0.5, 0.5);
    expect(r.index).toBe(1);
    expect(r.ndcX).toBeCloseTo(0, 12);
    expect(splitViewportNdc(1, 0.5).ndcX).toBeCloseTo(1, 12);
    // 奇数幅で境界が 0.5 からずれても、境界の両側で ±1 に写る
    const f = 400 / 801;
    expect(splitViewportNdc(2 * f - 1 - 1e-9, f).ndcX).toBeCloseTo(1, 6);
    expect(splitViewportNdc(2 * f - 1 + 1e-9, f).ndcX).toBeCloseTo(-1, 6);
  });
});
