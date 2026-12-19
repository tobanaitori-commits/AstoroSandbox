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
 * 引き継ぎの高度は 30 km（立つ視点の高度の上限は 300 km で、それより高く立っているときは今の高度から宇宙へ出る、ADR 0091）。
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

/** 離脱時の上昇アニメーションの時間 [s] */
export const ASCENT_SECONDS = 1.8;
/** シームレス飛行の時間の下限・上限 [s] */
export const FLIGHT_MIN_SECONDS = 1.6;
export const FLIGHT_MAX_SECONDS = 2.8;

/** 地表（雲頂）視点と宇宙オービット視点を引き継ぐ境界高度 [m] */
export function handoffAltitudeM(radiusM: number, isGas: boolean): number {
  return isGas ? Math.min(250_000, Math.max(DESCENT_HANDOFF_M, radiusM * 0.004)) : DESCENT_HANDOFF_M;
}

/** 移動距離と出発側の局所尺度に応じた飛行時間 [s] */
export function flightDuration(dTravel: number, localScale: number): number {
  const ratio = Math.max(1, dTravel / Math.max(localScale, 1e-9));
  return Math.max(FLIGHT_MIN_SECONDS, Math.min(FLIGHT_MAX_SECONDS, FLIGHT_MIN_SECONDS + 0.18 * Math.log10(ratio)));
}

const smootherstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (6 * t - 15) + 10);
};

/** 異なるスケールの出発・到着両端を対数的に滑らかにつなぐ C¹ 進行曲線 */
export function flightProgress(x: number, epsStart: number, epsEnd: number): number {
  const xc = Math.min(1, Math.max(0, x));
  if (xc <= 0) return 0;
  if (xc >= 1) return 1;
  const s = smootherstep(xc);
  const e0 = Math.max(1e-6, Math.min(0.25, epsStart));
  const e1 = Math.max(1e-6, Math.min(0.25, epsEnd));
  const p = 0.5 + (e1 - e0) * 0.5;
  const A = Math.log(1 + p / e0);
  const B = Math.log(1 + (1 - p) / e1);
  const sMid = A / (A + B);
  if (s <= sMid) return e0 * (Math.exp(A * (s / sMid)) - 1);
  return 1 - e1 * (Math.exp(B * ((1 - s) / (1 - sMid))) - 1);
}

type Vec3Tuple = [number, number, number];
export type Quat = [number, number, number, number];

function norm3(v: readonly number[], fallback: Vec3Tuple = [0, 0, -1]): Vec3Tuple {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [...fallback];
}

function cross3(a: readonly number[], b: readonly number[]): Vec3Tuple {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** 視線 fwd と画面上向き up から単位クォータニオン (x, y, z, w) を作る（右手系カメラ：col0 = right, col1 = up, col2 = -fwd） */
export function basisToQuat(fwd: readonly number[], up: readonly number[]): Quat {
  const f = norm3(fwd, [0, 0, -1]);
  let r = cross3(f, up);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-8) {
    const fb: Vec3Tuple = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    r = cross3(f, fb);
  }
  r = norm3(r, [1, 0, 0]);
  const u = norm3(cross3(r, f), [0, 1, 0]);
  const m00 = r[0], m01 = u[0], m02 = -f[0];
  const m10 = r[1], m11 = u[1], m12 = -f[1];
  const m20 = r[2], m21 = u[2], m22 = -f[2];
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

/** 単位クォータニオンの最短弧球面線形補間 */
export function quatSlerp(q0: readonly number[], q1: readonly number[], t: number): Quat {
  const tc = Math.min(1, Math.max(0, t));
  let b0 = q1[0], b1 = q1[1], b2 = q1[2], b3 = q1[3];
  let dot = q0[0] * b0 + q0[1] * b1 + q0[2] * b2 + q0[3] * b3;
  if (dot < 0) {
    dot = -dot;
    b0 = -b0;
    b1 = -b1;
    b2 = -b2;
    b3 = -b3;
  }
  if (dot > 0.999995) {
    const x = q0[0] + (b0 - q0[0]) * tc;
    const y = q0[1] + (b1 - q0[1]) * tc;
    const z = q0[2] + (b2 - q0[2]) * tc;
    const w = q0[3] + (b3 - q0[3]) * tc;
    const l = Math.hypot(x, y, z, w) || 1;
    return [x / l, y / l, z / l, w / l];
  }
  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinT0 = Math.sin(theta0);
  const w0 = Math.sin((1 - tc) * theta0) / sinT0;
  const w1 = Math.sin(tc * theta0) / sinT0;
  return [q0[0] * w0 + b0 * w1, q0[1] * w0 + b1 * w1, q0[2] * w0 + b2 * w1, q0[3] * w0 + b3 * w1];
}

/** 単位クォータニオンからカメラの { fwd, up } を復元する */
export function quatToBasis(q: readonly number[]): { fwd: Vec3Tuple; up: Vec3Tuple } {
  const [x, y, z, w] = q;
  return {
    fwd: norm3([-(2 * (x * z + w * y)), -(2 * (y * z - w * x)), -(1 - 2 * (x * x + y * y))], [0, 0, -1]),
    up: norm3([2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)], [0, 1, 0]),
  };
}

/** 2 つの単位ベクトルの球面線形補間 */
export function slerpUnit(u0: readonly number[], u1: readonly number[], t: number): Vec3Tuple {
  const tc = Math.min(1, Math.max(0, t));
  const a = norm3(u0, [0, 0, 1]);
  const b = norm3(u1, a);
  if (tc <= 0) return a;
  if (tc >= 1) return b;
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  if (dot > 0.999995) {
    return norm3([a[0] + (b[0] - a[0]) * tc, a[1] + (b[1] - a[1]) * tc, a[2] + (b[2] - a[2]) * tc], a);
  }
  if (dot < -0.999995) {
    const fb: Vec3Tuple = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const ax = norm3(cross3(a, fb), [1, 0, 0]);
    const orth = cross3(ax, a);
    const ang = Math.PI * tc;
    const c = Math.cos(ang), s = Math.sin(ang);
    return norm3([a[0] * c + orth[0] * s, a[1] * c + orth[1] * s, a[2] * c + orth[2] * s], a);
  }
  const omega = Math.acos(dot);
  const sinO = Math.sin(omega);
  const w0 = Math.sin((1 - tc) * omega) / sinO;
  const w1 = Math.sin(tc * omega) / sinO;
  return [a[0] * w0 + b[0] * w1, a[1] * w0 + b[1] * w1, a[2] * w0 + b[2] * w1];
}

export interface FlightSpec {
  fromPos: readonly [number, number, number];
  fromFwd: readonly [number, number, number];
  fromUp: readonly [number, number, number];
  targetCenter: readonly [number, number, number];
  toDir: readonly [number, number, number];
  toDistance: number;
  startLocalScale: number;
  bodyRadius: number;
  turnFraction?: number;
}

/** 現在のカメラ位置・姿勢から、目標天体のまわりの到着点へ向きも位置もスナップせずシームレスに移動する */
export function flightPose(
  tSec: number,
  durationS: number,
  opts: FlightSpec,
): { pos: Vec3Tuple; fwd: Vec3Tuple; up: Vec3Tuple; done: boolean } {
  const x = durationS > 0 ? Math.min(1, Math.max(0, tSec / durationS)) : 1;
  const { fromPos, fromFwd, fromUp, targetCenter, toDir, toDistance, startLocalScale, bodyRadius } = opts;
  const rel0: Vec3Tuple = [fromPos[0] - targetCenter[0], fromPos[1] - targetCenter[1], fromPos[2] - targetCenter[2]];
  const d0 = Math.hypot(rel0[0], rel0[1], rel0[2]);
  const u1 = norm3(toDir, [0, 0, 1]);
  const u0 = d0 > 1e-12 ? ([rel0[0] / d0, rel0[1] / d0, rel0[2] / d0] as Vec3Tuple) : u1;
  const dotU = Math.max(-1, Math.min(1, u0[0] * u1[0] + u0[1] * u1[1] + u0[2] * u1[2]));

  let r: number;
  let u: Vec3Tuple;
  if (dotU > 0.9999) {
    const L = Math.abs(d0 - toDistance);
    if (L < 1e-12) {
      r = toDistance;
    } else if (toDistance > d0) {
      const w = flightProgress(x, Math.max(d0 - bodyRadius, startLocalScale) / L, Math.max(toDistance - bodyRadius, startLocalScale) / L);
      r = d0 + (toDistance - d0) * w;
    } else {
      const w = flightProgress(x, startLocalScale / L, Math.max(toDistance, 1e-9) / L);
      r = d0 + (toDistance - d0) * w;
    }
    u = u0;
  } else if (d0 <= 30 * Math.max(bodyRadius, 1e-9)) {
    const s = smootherstep(x);
    const l0 = Math.log(Math.max(d0, 1e-12));
    const l1 = Math.log(Math.max(toDistance, 1e-12));
    r = Math.exp(l0 + (l1 - l0) * s);
    u = slerpUnit(u0, u1, s);
  } else {
    const w = flightProgress(x, startLocalScale / d0, Math.max(toDistance, 1e-9) / d0);
    const rBase = d0 + (toDistance - d0) * w;
    const sAng = smootherstep(Math.min(1, Math.max(0, (x - 0.55) / 0.43)));
    u = slerpUnit(u0, u1, sAng);
    const clearance = (1 - dotU) * 0.5 * 0.35 * bodyRadius * Math.sin(Math.PI * sAng);
    r = rBase + clearance;
  }

  const pos: Vec3Tuple = [targetCenter[0] + r * u[0], targetCenter[1] + r * u[1], targetCenter[2] + r * u[2]];
  const destFwd: Vec3Tuple = [-u[0], -u[1], -u[2]];
  const ang = orbitAnglesOf(u);
  const lim = Math.PI / 2 - 1e-3;
  const p = Math.max(-lim, Math.min(lim, ang.pitch));
  const sp = Math.sin(p);
  const destUp: Vec3Tuple = [-sp * Math.sin(ang.yaw), Math.cos(p), -sp * Math.cos(ang.yaw)];

  const turnS = smootherstep(Math.min(1, Math.max(0, x / (opts.turnFraction ?? 0.55))));
  const q = quatSlerp(basisToQuat(fromFwd, fromUp), basisToQuat(destFwd, destUp), turnS);
  const { fwd, up } = quatToBasis(q);
  return { pos, fwd, up, done: x >= 1 };
}

/** 地表（雲頂）から境界高度へ上昇しながら真下向きへ起こす */
export function ascentPose(
  tSec: number,
  fromAltM: number,
  toAltM: number,
  fromPitch: number,
  durationS = ASCENT_SECONDS,
): { altitudeM: number; pitch: number; done: boolean } {
  const x = durationS > 0 ? Math.min(1, Math.max(0, tSec / durationS)) : 1;
  const s = smootherstep(x);
  const sp = smootherstep(Math.min(1, Math.max(0, x / 0.85)));
  const la0 = Math.log(Math.max(fromAltM, 1));
  const la1 = Math.log(Math.max(toAltM, 1));
  return {
    altitudeM: Math.exp(la0 + (la1 - la0) * s),
    pitch: fromPitch + (-DESCENT_NADIR_PITCH - fromPitch) * sp,
    done: x >= 1,
  };
}
