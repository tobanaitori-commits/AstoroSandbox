/**
 * サンドボックスのドラッグ移動（ADR 0017 §2.2〜2.3）。three.js 非依存の純粋ロジック。
 *
 * 座標系：ワールドのデカルト座標（y が上）、長さ R☉（太陽単位）。光線はカメラからの直線（俯瞰はレンズを描かないラスタ表示なので直線でよい）。
 * 動かす面：つかんだときの天体の位置を通り、法線が置く面の法線の平面。視線が面とほぼ平行なら視線に垂直な面に切り替える。
 * Shift：面の中の 2 軸のうち大きく動いた方だけ。snap > 0：面の中の座標（格子の中心が基準）を snap の倍数に丸める。
 */

export type Vec3 = [number, number, number];

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: readonly number[]): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 視線と面がこれより平行に近いと、面の上の点が定まりにくい（|cos| の下限） */
export const EDGE_ON_COS = 0.05;

/** 直線 origin + t·dir（t > 0）と、point を通り法線 normal の面の交点。平行・後ろなら null */
export function rayPlane(
  origin: readonly number[],
  dir: readonly number[],
  point: readonly number[],
  normal: readonly number[],
): Vec3 | null {
  const denom = dot(dir, normal);
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((point[0] - origin[0]) * normal[0] + (point[1] - origin[1]) * normal[1] + (point[2] - origin[2]) * normal[2]) / denom;
  if (!(t > 0) || !Number.isFinite(t)) return null;
  return [origin[0] + t * dir[0], origin[1] + t * dir[1], origin[2] + t * dir[2]];
}

/** 面の中の 2 軸。座標面（xz・xy・yz）はその座標軸、それ以外は直交する単位ベクトル */
export function planeBasis(normal: readonly number[], hintUp?: readonly number[]): { u: Vec3; v: Vec3 } {
  const [nx, ny, nz] = normal;
  if (nx === 0 && Math.abs(ny) === 1 && nz === 0) return { u: [1, 0, 0], v: [0, 0, 1] };
  if (nx === 0 && ny === 0 && Math.abs(nz) === 1) return { u: [1, 0, 0], v: [0, 1, 0] };
  if (Math.abs(nx) === 1 && ny === 0 && nz === 0) return { u: [0, 1, 0], v: [0, 0, 1] };
  const n = unit(normal);
  // 視線に垂直な面では、v を画面の上（hintUp を面へ射影）、u を画面の右にする
  let up: readonly number[] = hintUp ?? (Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  if (Math.abs(dot(up, n)) > 0.999) up = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const k = dot(up, n);
  const v = unit([up[0] - k * n[0], up[1] - k * n[1], up[2] - k * n[2]]);
  const u = cross(v, n);
  return { u, v };
}

export interface DragBegin {
  /** つかんだときの天体の位置 */
  body: Vec3;
  /** カメラの位置と、つかんだ画素の向き（単位ベクトル） */
  origin: readonly number[];
  dir: readonly number[];
  /** 置く面の法線 */
  normal: readonly number[];
  /** 視線の向き（注視点へ、単位ベクトル） */
  viewDir: readonly number[];
  /** 画面の上の向き（視線に垂直な面の 2 軸を画面に合わせる） */
  viewUp?: readonly number[];
  /** 吸い付きの基準（格子の中心）。省略時は原点 */
  gridCenter?: readonly number[];
}

export interface DragMods {
  shift: boolean;
  /** 吸い付きの目盛り（0 なら吸い付かない） */
  snap: number;
}

export class DragSession {
  private constructor(
    readonly body: Vec3,
    readonly normal: Vec3,
    private readonly u: Vec3,
    private readonly v: Vec3,
    /** 天体の中心 − つかんだ点 */
    private readonly offset: Vec3,
    private readonly gridCenter: Vec3,
  ) {}

  /** つかむ。面と交わらなければ null（その場合は呼び出し側で視線の回転にする） */
  static begin(b: DragBegin): DragSession | null {
    let n = unit(b.normal);
    if (Math.abs(dot(n, b.viewDir)) < EDGE_ON_COS) n = unit(b.viewDir);
    const grab = rayPlane(b.origin, b.dir, b.body, n);
    if (!grab) return null;
    const { u, v } = planeBasis(n, b.viewUp);
    const offset: Vec3 = [b.body[0] - grab[0], b.body[1] - grab[1], b.body[2] - grab[2]];
    const c = b.gridCenter ?? [0, 0, 0];
    return new DragSession([...b.body], n, u, v, offset, [c[0], c[1], c[2]]);
  }

  /** 今の画素の向きでの行き先。面の後ろ・平行なら null */
  move(origin: readonly number[], dir: readonly number[], mods: DragMods): Vec3 | null {
    const hit = rayPlane(origin, dir, this.body, this.normal);
    if (!hit) return null;
    const p0 = this.body;
    const d: Vec3 = [hit[0] + this.offset[0] - p0[0], hit[1] + this.offset[1] - p0[1], hit[2] + this.offset[2] - p0[2]];
    let du = dot(d, this.u);
    let dv = dot(d, this.v);
    if (mods.shift) {
      if (Math.abs(du) >= Math.abs(dv)) dv = 0;
      else du = 0;
    }
    const { u, v, normal: n, gridCenter: c } = this;
    // 面の中の座標（格子の中心が基準）と、法線の向きの高さ（つかんだときのまま）
    const rel: Vec3 = [p0[0] - c[0], p0[1] - c[1], p0[2] - c[2]];
    let a = dot(rel, u) + du;
    let bb = dot(rel, v) + dv;
    const h = dot(rel, n);
    if (mods.snap > 0) {
      if (!mods.shift || du !== 0) a = Math.round(a / mods.snap) * mods.snap;
      if (!mods.shift || dv !== 0) bb = Math.round(bb / mods.snap) * mods.snap;
    }
    return [c[0] + a * u[0] + bb * v[0] + h * n[0], c[1] + a * u[1] + bb * v[1] + h * n[1], c[2] + a * u[2] + bb * v[2] + h * n[2]];
  }
}
