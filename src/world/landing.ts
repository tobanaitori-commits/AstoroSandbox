/**
 * 天体に降りるアニメーション（ADR 0035）：宇宙から見ているカメラ（軌道カメラ：注視点のまわりの距離・方位 yaw・仰角 pitch）を、
 * 降りる天体の、立つ地点の真上（距離は半径の少し外）まで動かす。距離は対数で補間（遠くは速く、近くはゆっくり）、
 * 角度は近い側を回る。時間の進みは ease-in-out（3t² − 2t³）。three.js 非依存。
 */
export interface OrbitPose {
  distance: number;
  yaw: number;
  pitch: number;
}

/** 降りるのにかける時間 [s]（表示の時間） */
export const LANDING_SECONDS = 3;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function landingPose(tSec: number, from: OrbitPose, to: OrbitPose, durationS = LANDING_SECONDS): OrbitPose & { done: boolean } {
  const x = Math.min(1, Math.max(0, tSec / durationS));
  const s = x * x * (3 - 2 * x);
  const ld = Math.log(from.distance) + (Math.log(to.distance) - Math.log(from.distance)) * s;
  return {
    distance: Math.exp(ld),
    yaw: from.yaw + wrap(to.yaw - from.yaw) * s,
    pitch: from.pitch + (to.pitch - from.pitch) * s,
    done: x >= 1,
  };
}

/** 注視点からカメラへの向き v（単位ベクトル）の軌道カメラの角（OrbitCameraRig のオフセット (cos e sin y, sin e, cos e cos y)） */
export function orbitAnglesOf(v: readonly number[]): { yaw: number; pitch: number } {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return { yaw: Math.atan2(v[0], v[2]), pitch: Math.asin(Math.max(-1, Math.min(1, v[1] / l))) };
}

/** 光線（原点 o・単位の向き d）と球（中心 c・半径 r）の手前の交点。当たらなければ null */
export function raySphereHit(o: readonly number[], d: readonly number[], c: readonly number[], r: number): [number, number, number] | null {
  const oc = [o[0] - c[0], o[1] - c[1], o[2] - c[2]];
  const b = oc[0] * d[0] + oc[1] * d[1] + oc[2] * d[2];
  const q = oc[0] * oc[0] + oc[1] * oc[1] + oc[2] * oc[2] - r * r;
  const D = b * b - q;
  if (D < 0) return null;
  const t = -b - Math.sqrt(D);
  if (!(t > 0)) return null;
  return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
}
