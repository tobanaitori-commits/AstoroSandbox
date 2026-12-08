/**
 * 太陽シーンの配置データ（黒点・プロミネンス・スピキュール）。three.js 非依存・固定シードで決定的。
 * すべて観測に似せた配置の演出であり、実在の活動領域ではない [ILLUSTRATIVE]。
 *
 * 座標系・単位系：長さは R_sun = 695,700 km。
 *   - 俯瞰・断面：太陽中心が原点、+y が自転軸。
 *   - 光球視点：観測者の真下の光球面が原点、+y が鉛直上向き、−z が初期の正面。太陽中心は (0, −1, 0)。
 *     （原点を足元に置くことで float32 の桁落ちを避ける floating origin）
 */
import { mulberry32 } from '../../core/timeController';

export type Vec3 = [number, number, number];

/** 目の高さ [R_sun]（約 11,000 km。スピキュールより上から見渡す仮想の視点 [ILLUSTRATIVE]） */
export const EYE_HEIGHT = 0.016;
/** 光球の曲面パッチが覆う角半径 [rad]（地平線 acos(1/(1+h)) ≈ 0.18 より十分外） */
export const PATCH_ANGLE = 0.4;
export const SPOT_COUNT = 8;
export const SPICULE_MAX = 5000;

/** 地平線までの角距離 [rad] = 地平線の伏角 */
export const horizonAngle = (eyeHeight: number): number => Math.acos(1 / (1 + eyeHeight));

/** 緯度・経度 [deg] → 単位ベクトル（+y が北、経度 0 が +z） */
function fromLatLon(latDeg: number, lonDeg: number): Vec3 {
  const la = (latDeg * Math.PI) / 180;
  const lo = (lonDeg * Math.PI) / 180;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
}

/** 光球視点：足元からの角距離 θ と方位 φ（正面 −z から右 +x へ）の地点の法線 */
export function localNormal(theta: number, phi: number): Vec3 {
  return [Math.sin(theta) * Math.sin(phi), Math.cos(theta), -Math.sin(theta) * Math.cos(phi)];
}

/** 黒点：[x, y, z（中心からの単位ベクトル）, 半影の角半径 rad]。活動帯（緯度 ±8〜30°）に配置 */
export const GLOBAL_SPOTS: readonly (readonly [number, number, number, number])[] = (
  [
    [16, -22, 0.085],
    [13, -13, 0.045],
    [-19, 31, 0.065],
    [-23, 39, 0.032],
    [9, 78, 0.05],
    [-11, -105, 0.07],
    [27, 160, 0.055],
    [-8, 3, 0.022],
  ] as const
).map(([lat, lon, r]) => [...fromLatLon(lat, lon), r] as const);

export const LOCAL_SPOTS: readonly (readonly [number, number, number, number])[] = (
  [
    [0.095, -0.55, 0.024],
    [0.12, -0.42, 0.011],
    [0.14, 0.2, 0.009],
    [0.1, 2.4, 0.018],
    [0.2, 1.4, 0.014],
    [0.16, -2.2, 0.02],
    [0.3, 0.9, 0.012],
    [0.28, -1.0, 0.012],
  ] as const
).map(([theta, phi, r]) => [...localNormal(theta, phi), r] as const);

export interface ProminenceArch {
  /** 足元 2 点の中点（光球視点の座標） */
  origin: Vec3;
  /** 右手系の正規直交基底：足元を結ぶ向き・鉛直・面の法線 */
  tangent: Vec3;
  up: Vec3;
  normal: Vec3;
  /** 足元間隔の半分・高さ・管の半径 [R_sun] */
  halfSpan: number;
  height: number;
  width: number;
  seed: number;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
}

/** 磁気双極子のアーチを半楕円で近似 [APPROXIMATION] */
export const PROMINENCES: readonly ProminenceArch[] = (
  [
    // θ, φ, 面の向き, 半間隔, 高さ, 太さ
    [0.16, -0.22, 0.25, 0.045, 0.072, 0.0065],
    [0.22, 0.42, -0.5, 0.062, 0.1, 0.008],
    [0.12, 0.95, 1.1, 0.022, 0.03, 0.0035],
    [0.2, -1.35, 0.9, 0.05, 0.06, 0.007],
    [0.18, 2.6, 0.4, 0.04, 0.055, 0.006],
  ] as const
).map(([theta, phi, heading, halfSpan, height, width], i) => {
  const up = localNormal(theta, phi);
  // 接平面内の向き：heading = 0 は画面の左右方向
  const raw: Vec3 = [Math.cos(heading + phi), 0, Math.sin(heading + phi)];
  const d = raw[0] * up[0] + raw[1] * up[1] + raw[2] * up[2];
  const tangent = normalize([raw[0] - d * up[0], raw[1] - d * up[1], raw[2] - d * up[2]]);
  const normal = cross(tangent, up);
  // 足元は表面より少し下に埋める
  const origin: Vec3 = [up[0] * 0.998, up[1] * 0.998 - 1, up[2] * 0.998];
  return { origin, tangent, up, normal, halfSpan, height, width, seed: 0.173 * (i + 1) };
});

export interface SpiculeAttributes {
  base: Float32Array;
  dir: Float32Array;
  /** 高さ・半幅 [R_sun]・位相 [0,1)・寿命 [表示秒] */
  shape: Float32Array;
}

/**
 * スピキュール（彩層の噴き出し）。超粒状斑の境界に沿う「束」を模して束ごとに置く [ILLUSTRATIVE]。
 * 高さ 0.004〜0.012 R_sun（約 3,000〜8,000 km）は観測される典型値の範囲。
 */
export function buildSpicules(count = SPICULE_MAX, seed = 5772): SpiculeAttributes {
  const rnd = mulberry32(seed);
  const base = new Float32Array(count * 3);
  const dir = new Float32Array(count * 3);
  const shape = new Float32Array(count * 4);
  const perTuft = 18;
  let center = localNormal(0.05, 0);
  let lean: Vec3 = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    if (i % perTuft === 0) {
      center = localNormal(0.009 + 0.2 * rnd() ** 0.8, 2 * Math.PI * rnd());
      lean = [(rnd() - 0.5) * 0.5, 0, (rnd() - 0.5) * 0.5];
    }
    const n = normalize([center[0] + (rnd() - 0.5) * 0.006, center[1], center[2] + (rnd() - 0.5) * 0.006]);
    base.set([n[0], n[1] - 1, n[2]], i * 3);
    dir.set(normalize([n[0] + lean[0] + (rnd() - 0.5) * 0.3, n[1], n[2] + lean[2] + (rnd() - 0.5) * 0.3]), i * 3);
    shape.set([0.004 + 0.008 * rnd() ** 1.5, 0.00025 + 0.00025 * rnd(), rnd(), 5 + 7 * rnd()], i * 4);
  }
  return { base, dir, shape };
}
