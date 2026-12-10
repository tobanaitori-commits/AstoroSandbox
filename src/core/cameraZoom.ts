/**
 * カメラの操作の幾何（ADR 0031）：カーソルの位置を中心にしたズームと、Shift＋ドラッグの平行移動。
 * 座標系：実験のワールド座標（右手系、+Y 上）。カメラは注視点 target から向き offsetDir（単位ベクトル）へ距離 distance の位置にあり、
 * 注視点を向き、上は +Y（OrbitCameraRig と同じ）。NDC は x が右、y が上で −1〜1。fovYDeg は縦の視野角。
 */
type V3 = readonly [number, number, number] | readonly number[];

function basis(C: V3, T: V3) {
  const f = [T[0] - C[0], T[1] - C[1], T[2] - C[2]];
  const fl = Math.hypot(f[0], f[1], f[2]);
  const fw = [f[0] / fl, f[1] / fl, f[2] / fl];
  // 右 = 前 × 上(+Y)
  const r0 = [-fw[2], 0, fw[0]];
  const rl = Math.hypot(r0[0], r0[2]) || 1;
  const r = [r0[0] / rl, 0, r0[2] / rl];
  const u = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
  return { fw, r, u, dist: fl };
}

/** カーソルの光線：向き dir（単位）と、注視点を通り視線に垂直な面までの長さ t */
export function cursorRay(C: V3, T: V3, ndc: readonly [number, number], fovYDeg: number, aspect: number): { dir: number[]; t: number } {
  const { fw, r, u, dist } = basis(C, T);
  const ty = Math.tan((fovYDeg * Math.PI) / 360);
  const tx = ty * aspect;
  const d = [0, 1, 2].map((i) => fw[i] + ndc[0] * tx * r[i] + ndc[1] * ty * u[i]);
  const l = Math.hypot(d[0], d[1], d[2]);
  const dir = d.map((x) => x / l);
  const cosA = dir[0] * fw[0] + dir[1] * fw[1] + dir[2] * fw[2];
  return { dir, t: dist / cosA };
}

/**
 * カーソルの下の点 P を中心にカメラを相似に動かす（距離を factor 倍）。注視点は P + factor (T − P)、
 * カメラの位置も P + factor (C − P) になるので、P は画面の同じ所に見え続ける。
 */
export function zoomAboutCursor(
  target: V3,
  distance: number,
  offsetDir: V3,
  ndc: readonly [number, number],
  fovYDeg: number,
  aspect: number,
  factor: number,
): { target: [number, number, number]; distance: number } {
  const C = [0, 1, 2].map((i) => target[i] + offsetDir[i] * distance);
  const ray = cursorRay(C, target, ndc, fovYDeg, aspect);
  const P = [0, 1, 2].map((i) => C[i] + ray.dir[i] * ray.t);
  const t2 = [0, 1, 2].map((i) => P[i] + factor * (target[i] - P[i])) as [number, number, number];
  return { target: t2, distance: distance * factor };
}

/** Shift＋ドラッグ：画面の (dxPx, dyPx)（右・下が正）だけ景色をつかんで動かす。注視点の面の上で 1 px = 2 d tan(fov/2) / 高さ */
export function panTarget(target: V3, distance: number, offsetDir: V3, dxPx: number, dyPx: number, fovYDeg: number, heightPx: number): [number, number, number] {
  const C = [0, 1, 2].map((i) => target[i] + offsetDir[i] * distance);
  const { r, u } = basis(C, target);
  const k = (2 * distance * Math.tan((fovYDeg * Math.PI) / 360)) / Math.max(heightPx, 1);
  return [0, 1, 2].map((i) => target[i] - r[i] * dxPx * k + u[i] * dyPx * k) as [number, number, number];
}

/** OrbitCameraRig.rotate の 1 px あたりの回転 [rad] */
export const DRAG_RADIANS_PER_PX = 0.005;

/** これより広い視野では回転の量を変えない [deg] */
export const DRAG_FULL_SPEED_FOV_DEG = 40;

/**
 * ドラッグで視線を回す量の倍率：視野角 40° 以上は 1（今まで）、狭いと (fov / 40°)^1.5。
 * 視野角 8° で 1 px のドラッグが画面の約 2.5 px 分、1° でほぼ空をつかむ速さ（画面 800 px のとき）
 */
export function dragRotateScale(fovYDeg: number): number {
  return Math.min(1, Math.pow(Math.max(fovYDeg, 0) / DRAG_FULL_SPEED_FOV_DEG, 1.5));
}
