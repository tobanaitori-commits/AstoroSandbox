// カーソルの位置を中心にしたズームと、Shift＋ドラッグの平行移動（src/core/cameraZoom.ts）
import { describe, expect, it } from 'vitest';
import { DRAG_RADIANS_PER_PX, cursorRay, dragRotateScale, panTarget, zoomAboutCursor } from '../src/core/cameraZoom';

const sub = (a: readonly number[], b: readonly number[]) => a.map((x, i) => x - b[i]);
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const norm = (a: readonly number[]) => Math.hypot(...a);

/** カメラ（位置 C、注視点 T、上 +y）で点 P が画面のどこに見えるか（NDC） */
function project(C: readonly number[], T: readonly number[], P: readonly number[], fovYDeg: number, aspect: number) {
  const f = sub(T, C).map((x) => x / norm(sub(T, C)));
  const r0 = [-f[2], 0, f[0]]; // f × y
  const r = r0.map((x) => x / norm(r0));
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const d = sub(P, C);
  const z = dot(d, f);
  const ty = Math.tan((fovYDeg * Math.PI) / 360);
  return [dot(d, r) / z / (ty * aspect), dot(d, u) / z / ty];
}

describe('zoomAboutCursor', () => {
  const T = [1, 2, 3] as const;
  const offsetDir = [0.3, 0.4, Math.sqrt(1 - 0.25)] as const; // 注視点 → カメラの向き（単位）
  const d = 10;
  const C = T.map((x, i) => x + offsetDir[i] * d);
  const fov = 40;
  const aspect = 16 / 9;

  it('カーソルの下の点（注視点を通り視線に垂直な面の上）は画面上で動かない', () => {
    const ndc: [number, number] = [0.5, -0.3];
    const ray = cursorRay(C, T, ndc, fov, aspect);
    const P = C.map((x, i) => x + ray.dir[i] * ray.t);
    const z = zoomAboutCursor(T, d, offsetDir, ndc, fov, aspect, 0.5);
    expect(z.distance).toBeCloseTo(5, 12);
    const C2 = z.target.map((x, i) => x + offsetDir[i] * z.distance);
    const q = project(C2, z.target, P, fov, aspect);
    expect(q[0]).toBeCloseTo(ndc[0], 9);
    expect(q[1]).toBeCloseTo(ndc[1], 9);
  });
  it('画面の中央なら注視点は変わらない', () => {
    const z = zoomAboutCursor(T, d, offsetDir, [0, 0], fov, aspect, 2);
    z.target.forEach((x, i) => expect(x).toBeCloseTo(T[i], 12));
    expect(z.distance).toBeCloseTo(20, 12);
  });
});

describe('panTarget', () => {
  it('右へ px 動かすと注視点は画面の左へ、量は 2 d tan(fov/2) / 高さ', () => {
    const T = [0, 0, 0] as const;
    const off = [0, 0, 1] as const; // カメラは +z、-z を向く。右は +x
    const p = panTarget(T, 10, off, 100, 0, 40, 800);
    const k = (2 * 10 * Math.tan((40 * Math.PI) / 360)) / 800;
    expect(p[0]).toBeCloseTo(-100 * k, 12);
    expect(p[1]).toBeCloseTo(0, 12);
    const q = panTarget(T, 10, off, 0, 50, 40, 800); // 下へ動かすと注視点は上へ
    expect(q[1]).toBeCloseTo(50 * k, 12);
  });
});

describe('dragRotateScale（視野が狭いときのドラッグの回転）', () => {
  it('視野角 40° 以上では 1（今までどおり）、狭いほど小さく、8° で 1 px が画面の 2〜3 px 分', () => {
    expect(dragRotateScale(60)).toBe(1);
    expect(dragRotateScale(40)).toBe(1);
    const s8 = dragRotateScale(8);
    const pxAngle8 = ((8 * Math.PI) / 180) / 800;
    const screenPx = (s8 * DRAG_RADIANS_PER_PX) / pxAngle8;
    expect(screenPx).toBeGreaterThan(2);
    expect(screenPx).toBeLessThan(3);
    expect(dragRotateScale(1)).toBeLessThan(s8);
    expect(dragRotateScale(1)).toBeGreaterThan(0);
  });
});
