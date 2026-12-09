/**
 * ADR 0017 §2.2〜2.3：サンドボックスのドラッグ移動（面の上を動かす・Shift で 1 軸・Ctrl で吸い付き）と視線に垂直な置く面。
 * 実装：src/experiments/sandbox/drag.ts（three.js 非依存）。座標系：ワールドのデカルト座標（y が上）、長さ R☉。
 */
import { describe, expect, it } from 'vitest';
import { DragSession, planeBasis, rayPlane } from '../src/experiments/sandbox/drag';

type V = [number, number, number];

describe('直線と面', () => {
  it('交点・平行・後ろ', () => {
    expect(rayPlane([0, 10, 0], [0, -1, 0], [0, 0, 0], [0, 1, 0])).toEqual([0, 0, 0]);
    expect(rayPlane([0, 10, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeNull();
    expect(rayPlane([0, 10, 0], [0, 1, 0], [0, 0, 0], [0, 1, 0])).toBeNull();
  });

  it('面の中の 2 軸：xz → x と z、xy → x と y、yz → y と z、それ以外は直交する単位ベクトル', () => {
    expect(planeBasis([0, 1, 0])).toEqual({ u: [1, 0, 0], v: [0, 0, 1] });
    expect(planeBasis([0, 0, 1])).toEqual({ u: [1, 0, 0], v: [0, 1, 0] });
    expect(planeBasis([1, 0, 0])).toEqual({ u: [0, 1, 0], v: [0, 0, 1] });
    const n: V = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
    const { u, v } = planeBasis(n);
    const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(dot(u, n)).toBeCloseTo(0, 12);
    expect(dot(v, n)).toBeCloseTo(0, 12);
    expect(dot(u, v)).toBeCloseTo(0, 12);
    expect(dot(u, u)).toBeCloseTo(1, 12);
  });
});

describe('DragSession', () => {
  // カメラは真上（y = 100）から見下ろす。天体は (10, 0, 0)、つかんだ点は天体の中心から少しずれた (11, 0, 1)
  const cam: V = [0, 100, 0];
  const toward = (p: V): V => {
    const d: V = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
    const l = Math.hypot(...d);
    return [d[0] / l, d[1] / l, d[2] / l];
  };

  it('面の上を動かす：つかんだ点と天体の中心のずれを保つ', () => {
    const s = DragSession.begin({ body: [10, 0, 0], origin: cam, dir: toward([11, 0, 1]), normal: [0, 1, 0], viewDir: [0, -1, 0] })!;
    const p = s.move(cam, toward([21, 0, -4]), { shift: false, snap: 0 })!;
    expect(p[0]).toBeCloseTo(20, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[2]).toBeCloseTo(-5, 9);
  });

  it('Shift：大きく動いた 1 軸だけ', () => {
    const s = DragSession.begin({ body: [10, 0, 0], origin: cam, dir: toward([10, 0, 0]), normal: [0, 1, 0], viewDir: [0, -1, 0] })!;
    const p = s.move(cam, toward([13, 0, 7]), { shift: true, snap: 0 })!;
    expect(p[0]).toBeCloseTo(10, 9);
    expect(p[2]).toBeCloseTo(7, 9);
  });

  it('Ctrl（snap > 0）：面の中の座標を目盛りの倍数に丸める（基準は格子の中心）', () => {
    const s = DragSession.begin({
      body: [10, 0, 0],
      origin: cam,
      dir: toward([10, 0, 0]),
      normal: [0, 1, 0],
      viewDir: [0, -1, 0],
      gridCenter: [1, 0, 0],
    })!;
    const p = s.move(cam, toward([13.4, 0, 2.6]), { shift: false, snap: 2 })!;
    expect(p[0]).toBeCloseTo(13, 9);
    expect(p[2]).toBeCloseTo(2, 9);
  });

  it('面の法線の向きは保つ：xz 面で動かすと高さ y はつかんだときのまま', () => {
    const s = DragSession.begin({ body: [10, 5, 0], origin: cam, dir: toward([10, 5, 0]), normal: [0, 1, 0], viewDir: [0, -1, 0] })!;
    const p = s.move(cam, toward([0, 5, 0]), { shift: false, snap: 0 })!;
    expect(p[1]).toBeCloseTo(5, 9);
    expect(p[0]).toBeCloseTo(0, 6);
  });

  it('視線が面とほぼ平行なら、視線に垂直な面に切り替える', () => {
    // 横（z の正の側）から xz 面を真横に見る
    const eye: V = [10, 0, 50];
    const s = DragSession.begin({ body: [10, 0, 0], origin: eye, dir: [0, 0, -1], normal: [0, 1, 0], viewDir: [0, 0, -1] })!;
    expect(s.normal).toEqual([0, 0, -1]);
    const d: V = [0, 3, -50];
    const l = Math.hypot(...d);
    const p = s.move(eye, [d[0] / l, d[1] / l, d[2] / l], { shift: false, snap: 0 })!;
    expect(p[1]).toBeCloseTo(3, 9);
    expect(p[2]).toBeCloseTo(0, 9);
  });

  it('面の後ろを指したら null（直前の位置に留める）', () => {
    const s = DragSession.begin({ body: [10, 0, 0], origin: cam, dir: toward([10, 0, 0]), normal: [0, 1, 0], viewDir: [0, -1, 0] })!;
    expect(s.move(cam, [0, 1, 0], { shift: false, snap: 0 })).toBeNull();
  });
});
