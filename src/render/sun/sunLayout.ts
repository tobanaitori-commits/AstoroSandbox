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
/** スピキュールの束を置く正方形の一辺 [rad]（半分 0.22 が地平線 約 0.18 の外。折り返す縁が見えない） */
export const SPICULE_TILE = 0.44;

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
  /**
   * 種類（ADR 0083）：active は活動領域の低く小さいループ（活動帯だけ）、quiescent は静穏型（コロナホールの外ならどこでも）、
   * crown は極冠フィラメントの列（緯度 60° 前後）。強さは solarSurfaceZones の重み
   */
  kind: 'active' | 'quiescent' | 'crown';
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
}

function buildArch(
  theta: number,
  phi: number,
  heading: number,
  halfSpan: number,
  height: number,
  width: number,
  seed: number,
  kind: ProminenceArch['kind'],
): ProminenceArch {
  const up = localNormal(theta, phi);
  // 接平面内の向き：heading = 0 は画面の左右方向
  const raw: Vec3 = [Math.cos(heading + phi), 0, Math.sin(heading + phi)];
  const d = raw[0] * up[0] + raw[1] * up[1] + raw[2] * up[2];
  const tangent = normalize([raw[0] - d * up[0], raw[1] - d * up[1], raw[2] - d * up[2]]);
  const normal = cross(tangent, up);
  // 足元は表面より少し下に埋める
  const origin: Vec3 = [up[0] * 0.998, up[1] * 0.998 - 1, up[2] * 0.998];
  return { origin, tangent, up, normal, halfSpan, height, width, seed, kind };
}

/**
 * 磁気双極子のアーチを半楕円で近似 [APPROXIMATION]。
 * 活動領域のプロミネンスは低く小さい（高さ約 1〜3 万 km）、静穏型は高く大きい（約 5〜7 万 km）。
 */
export const PROMINENCES: readonly ProminenceArch[] = (
  [
    // θ, φ, 面の向き, 半間隔, 高さ, 太さ, 種類
    [0.16, -0.22, 0.25, 0.03, 0.04, 0.005, 'active'],
    [0.22, 0.42, -0.5, 0.062, 0.1, 0.008, 'quiescent'],
    [0.12, 0.95, 1.1, 0.022, 0.03, 0.0035, 'active'],
    [0.2, -1.35, 0.9, 0.05, 0.075, 0.007, 'quiescent'],
    [0.18, 2.6, 0.4, 0.028, 0.035, 0.0045, 'active'],
  ] as const
).map(([theta, phi, heading, halfSpan, height, width, kind], i) =>
  buildArch(theta, phi, heading, halfSpan, height, width, 0.173 * (i + 1), kind),
);

/**
 * 足元の座標系での鉛直 up（太陽中心からの単位ベクトル）と、足元どうしを結ぶおおよその向き along から
 * アーチを作る（along は接平面へ落として正規化する）
 */
export function archFromDirs(
  up: Vec3,
  along: Vec3,
  halfSpan: number,
  height: number,
  width: number,
  seed: number,
  kind: ProminenceArch['kind'],
): ProminenceArch {
  const d = along[0] * up[0] + along[1] * up[1] + along[2] * up[2];
  const tangent = normalize([along[0] - d * up[0], along[1] - d * up[1], along[2] - d * up[2]]);
  const normal = cross(tangent, up);
  const origin: Vec3 = [up[0] * 0.998, up[1] * 0.998 - 1, up[2] * 0.998];
  return { origin, tangent, up, normal, halfSpan, height, width, seed, kind };
}

/** 太陽の表面に固定したプロミネンス（日面の向き：+y が北極、fromLatLon と同じ。長さ [R_sun]） */
export interface SurfaceArch {
  dir: Vec3;
  /** 足元どうしを結ぶ向き（その地点の東から北へ測った角 [rad]） */
  heading: number;
  halfSpan: number;
  height: number;
  width: number;
  seed: number;
  kind: ProminenceArch['kind'];
}

export interface SurfaceSpot {
  dir: Vec3;
  /** 半影の角半径 [rad] */
  radius: number;
}

/** その地点の東と北（日面の向き、単位ベクトル）。極の上では東を +x とする */
export function eastNorthAt(dir: Vec3): { east: Vec3; north: Vec3 } {
  const h = Math.hypot(dir[0], dir[2]);
  const east: Vec3 = h > 1e-9 ? [dir[2] / h, 0, -dir[0] / h] : [1, 0, 0];
  return { east, north: cross(dir, east) };
}

/** 目録の数：活動領域・静穏型プロミネンス・極冠フィラメントの経度の刻み [rad] */
export const ACTIVE_REGION_COUNT = 80;
export const QUIESCENT_COUNT = 110;
/** 極冠フィラメントのアーチの東西の間隔 [rad]（約 4 万 km） */
export const CROWN_SPACING = 0.062;

/**
 * 太陽の表面の目録（ADR 0083）：プロミネンスと黒点を日面の緯度・経度に固定して置く。立つ地点を動かすと景色の中を流れていく。
 * 帯の緯度は solarSurfaceZones の出典のとおり（活動帯 ±5〜30°、極冠フィラメント 60° 前後、静穏型は極のコロナホールの外）。
 * 数は実際の太陽よりずっと多い（実際は地平線 約 10° の内に活動領域があることはまれ）。どこに立っても何かが見えるように
 * 密にした演出 [ILLUSTRATIVE]。固定の種で決定的。
 *   - 活動領域：先行・後続の黒点の対（東西に並ぶ）と、その間の中性線（ほぼ南北）に沿う低いプロミネンス
 *   - 静穏型：高く大きいアーチ、向きはばらばら
 *   - 極冠フィラメント：緯度 ±60° の輪に沿って東西に連なる低いアーチの列（ところどころ切れる）
 */
export function buildSurfaceCatalog(seed = 1859): { arches: SurfaceArch[]; spots: SurfaceSpot[] } {
  const rnd = mulberry32(seed);
  const arches: SurfaceArch[] = [];
  const spots: SurfaceSpot[] = [];
  const deg = Math.PI / 180;
  const at = (latDeg: number, lon: number): Vec3 => fromLatLon(latDeg, lon / deg);
  let k = 0;
  for (let i = 0; i < ACTIVE_REGION_COUNT; i++) {
    const sg = rnd() < 0.5 ? -1 : 1;
    const lat = sg * (16 + 10 * (rnd() + rnd() - 1));
    const lon = 2 * Math.PI * rnd();
    const sep = (0.04 + 0.04 * rnd()) / Math.cos(lat * deg);
    spots.push({ dir: at(lat, lon - sep / 2), radius: 0.012 + 0.012 * rnd() });
    if (rnd() < 0.7) spots.push({ dir: at(lat + sg * 0.6, lon + sep / 2), radius: 0.008 + 0.008 * rnd() });
    const n = rnd() < 0.5 ? 1 : 2;
    for (let j = 0; j < n; j++) {
      const off = (rnd() - 0.5) * 0.04;
      arches.push({
        dir: at(lat + (rnd() - 0.5) * 2.5, lon + off / Math.cos(lat * deg)),
        heading: Math.PI / 2 + (rnd() - 0.5) * 1.0,
        halfSpan: 0.02 + 0.012 * rnd(),
        height: 0.026 + 0.016 * rnd(),
        width: 0.0035 + 0.0015 * rnd(),
        seed: 0.173 * ++k,
        kind: 'active',
      });
    }
  }
  const sMax = Math.sin(60 * deg);
  for (let i = 0; i < QUIESCENT_COUNT; i++) {
    const lat = Math.asin((2 * rnd() - 1) * sMax) / deg;
    arches.push({
      dir: at(lat, 2 * Math.PI * rnd()),
      heading: Math.PI * rnd(),
      halfSpan: 0.045 + 0.02 * rnd(),
      height: 0.06 + 0.04 * rnd(),
      width: 0.006 + 0.002 * rnd(),
      seed: 0.173 * ++k,
      kind: 'quiescent',
    });
  }
  for (const sg of [1, -1]) {
    const dLon = CROWN_SPACING / Math.cos(60 * deg);
    for (let lon = 0; lon < 2 * Math.PI - 1e-9; lon += dLon) {
      if (rnd() > 0.72) continue;
      arches.push({
        dir: at(sg * (60 + 3 * (rnd() - 0.5)), lon),
        heading: (rnd() - 0.5) * 0.25,
        halfSpan: 0.03,
        height: 0.035 + 0.021 * rnd(),
        width: 0.007,
        seed: 0.173 * ++k,
        kind: 'crown',
      });
    }
  }
  return { arches, spots };
}

export const SURFACE_CATALOG = buildSurfaceCatalog();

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
      // 束の中心は一辺 SPICULE_TILE の正方形（接平面の心射図法の座標）に一様に置く。立つ地点を動かすと折り返して流れる（ADR 0083）
      center = normalize([(rnd() - 0.5) * SPICULE_TILE, 1, (rnd() - 0.5) * SPICULE_TILE]);
      lean = [(rnd() - 0.5) * 0.5, 0, (rnd() - 0.5) * 0.5];
    }
    const n = normalize([center[0] + (rnd() - 0.5) * 0.006, center[1], center[2] + (rnd() - 0.5) * 0.006]);
    base.set([n[0], n[1] - 1, n[2]], i * 3);
    dir.set(normalize([n[0] + lean[0] + (rnd() - 0.5) * 0.3, n[1], n[2] + lean[2] + (rnd() - 0.5) * 0.3]), i * 3);
    shape.set([0.004 + 0.008 * rnd() ** 1.5, 0.00025 + 0.00025 * rnd(), rnd(), 5 + 7 * rnd()], i * 4);
  }
  return { base, dir, shape };
}
