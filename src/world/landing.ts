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

/**
 * 宇宙から地表へ切れ目なく降りる（ADR 0052）：軌道カメラで立つ地点の真上の高度 DESCENT_HANDOFF_M まで寄り（地面は宇宙から見る描画と
 * 地表に立つ描画で同じ shadeGround）、そこで真下を見下ろす立つ視点に引き継いで、高度を立つ高度まで対数で下げながら、後半で地平線へ起こす。
 * 引き継ぎの高度は立つ視点の高度の上限（30 km、standSite）と同じ。
 */
export const DESCENT_HANDOFF_M = 30000;
/** 引き継ぎの後に降りる時間 [s]（表示の時間） */
export const DESCENT_SECONDS = 4;
/** 真下を見下ろすピッチの大きさ [rad]（standLookBasis は真下でも画面の上向きが決まる） */
export const DESCENT_NADIR_PITCH = Math.PI / 2;

export function descentPose(
  tSec: number,
  fromAltM: number,
  toAltM: number,
  toPitch: number,
  durationS = DESCENT_SECONDS,
): { altitudeM: number; pitch: number; done: boolean } {
  const x = Math.min(1, Math.max(0, tSec / durationS));
  const s = x * x * (3 - 2 * x);
  // 視線は前半 30% は真下のまま、そこから起こす
  const y = Math.min(1, Math.max(0, (x - 0.3) / 0.7));
  const sp = y * y * (3 - 2 * y);
  const la = Math.log(fromAltM) + (Math.log(toAltM) - Math.log(fromAltM)) * s;
  return { altitudeM: Math.exp(la), pitch: -DESCENT_NADIR_PITCH + (toPitch + DESCENT_NADIR_PITCH) * sp, done: x >= 1 };
}

/**
 * 立つ視点の方位（北 0・東 π/2）：宇宙のカメラの画面の上向き screenUp の、その地点の水平面への射影の向き。
 * 真下を見下ろす立つ視点は、画面の上がその方位の水平の向きになるので、引き継いだ瞬間に画面が回らない
 */
export function yawFromScreenUp(screenUp: readonly number[], east: readonly number[], north: readonly number[], up: readonly number[]): number {
  const u = screenUp[0] * up[0] + screenUp[1] * up[1] + screenUp[2] * up[2];
  const h = [screenUp[0] - u * up[0], screenUp[1] - u * up[1], screenUp[2] - u * up[2]];
  return Math.atan2(h[0] * east[0] + h[1] * east[1] + h[2] * east[2], h[0] * north[0] + h[1] * north[1] + h[2] * north[2]);
}

/**
 * 地表に立つ視点の視線と画面の上向き（ADR 0052）：ヨー（北 0・東 π/2）・ピッチ（仰角）の視線 f = cos p (sin y E + cos y N) + sin p U、
 * 上向き = cos p U − sin p (sin y E + cos y N)（視線に直交）。lookAt に天頂を渡すのと同じだが、真下・真上でも決まる
 */
export function standLookBasis(
  yaw: number,
  pitch: number,
  east: readonly number[],
  north: readonly number[],
  up: readonly number[],
): { fwd: [number, number, number]; up: [number, number, number] } {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const h = [0, 1, 2].map((k) => Math.sin(yaw) * east[k] + Math.cos(yaw) * north[k]);
  return {
    fwd: [cp * h[0] + sp * up[0], cp * h[1] + sp * up[1], cp * h[2] + sp * up[2]],
    up: [cp * up[0] - sp * h[0], cp * up[1] - sp * h[1], cp * up[2] - sp * h[2]],
  };
}
