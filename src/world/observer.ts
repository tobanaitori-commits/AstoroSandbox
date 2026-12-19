/**
 * sandbox の観測者（ADR 0022）：基準の天体 1 つの時空で厳密に決める運動（ホバリング・周回・自由落下）。three.js 非依存。
 *
 * 単位：半径は基準の天体の r_s = 2GM/c²、時間は r_s/c。
 * 座標系：基準の天体が原点、y が上（カーのスピン軸 +y）。レイトレーサーへ渡す位置は
 *   シュワルツシルト・中性子星：PG デカルト座標 [r_s]、カー：Kerr–Schild デカルト座標 [r_g = r_s/2]。
 * 向き：yawDeg・elevationDeg は OrbitCameraRig と同じ（天体からの向き = (cos e sin y, sin e, cos e cos y)）。
 *   周回では yawDeg が始めの位相、elevationDeg が軌道の傾き。
 * 出典：
 *   - 静止解放の自由落下（サイクロイド）：Misner, Thorne & Wheeler, Gravitation §25.5（schwarzschild.ts の実装）
 *   - シュワルツシルトの円軌道 Ω = √(M/r³)、カーの順行円軌道 Ω = 1/(r^{3/2} + χ)：Bardeen, Press & Teukolsky, ApJ 178, 347 (1972)
 * 他の天体の重力は観測者に効かない [APPROXIMATION]（ADR 0022 §2.1）。
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import {
  circularOrbitClockRate,
  circularOrbitOmega,
  horizonRadius,
  iscoRadius,
  kerrAxisymmetricTetrad,
  kerrCircularOrbitTetrad,
  kerrZamoTetrad,
  rotateAboutSpinAxis,
} from '../physics/kerr';
import { PLANET_RADIUS, SURFACE_ANGLE, SURFACE_HEIGHT } from '../experiments/bh-showcase/params';
import {
  aberrateSourceDirection,
  advanceFreeFallFromRest,
  boostedTetrad,
  circularOrbitLocalSpeed,
  circularOrbitAngularVelocity,
  circularOrbitTetrad,
  createFreeFallFromRest,
  freeFallFromRestTetrad,
  staticClockRate,
  staticTetrad,
  type FreeFallState,
  type Tetrad,
} from '../physics/schwarzschild';

export const OBSERVER_MODES = ['free', 'hover', 'orbit', 'fall'] as const;
export type ObserverMode = (typeof OBSERVER_MODES)[number];
/** 観測者を置ける天体の描き方（ADR 0021 の厳密に描く種類と同じ） */
export type ObserverBodyKind = 'schwarzschild' | 'kerr' | 'neutron_star';

export interface SceneObserver {
  mode: Exclude<ObserverMode, 'free'>;
  /** 基準の天体の id */
  body: number;
  /** 半径（落下では開始の半径）[r_s] */
  radiusRs: number;
  yawDeg: number;
  elevationDeg: number;
  /** 落下だけ：画面を左右に分け、左に開始の半径でホバリングする観測者を出す（ADR 0022 §2.4） */
  split?: boolean;
  /** 周回だけ：始めの位相 [deg]（yawDeg の向き = 昇交点から軌道に沿って） */
  phaseDeg?: number;
  /** 周回だけ（シュワルツシルト）：その円軌道を回る惑星の地表に立つ（bh-showcase の planet-surface、ADR 0022 §2.4） */
  surface?: boolean;
}

/** 落下を止める半径（特異点の手前、bh-showcase の SINGULARITY_STOP_RADIUS と同じ） */
export const FALL_STOP_RADIUS_RS = 0.12;
/** 落下の自動の速さ dT/dt_real = FALL_PLAYBACK · r^{3/2}（bh-showcase と同じ） */
export const FALL_PLAYBACK = 0.55;
/** 周回の自動の速さ：1 周をこの実秒で */
export const ORBIT_SECONDS_PER_TURN = 20;
/** 半径の上限 [r_s] */
export const OBSERVER_RADIUS_MAX_RS = 1000;
/** 中性子星の表面からわずかに外（カメラが表面に埋まらないように） */
const SURFACE_MARGIN = 1.001;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** シーン JSON の observer を読む。free・壊れたもの・ない天体は undefined（範囲に収めるのは天体の種類が分かる使う側） */
export function parseObserver(raw: unknown, ids: ReadonlySet<number>): SceneObserver | undefined {
  if (!isRecord(raw)) return undefined;
  const mode = raw.mode;
  if (mode !== 'hover' && mode !== 'orbit' && mode !== 'fall') return undefined;
  if (!finite(raw.body) || !ids.has(raw.body)) return undefined;
  if (!finite(raw.radiusRs) || !(raw.radiusRs > 0)) return undefined;
  const obs: SceneObserver = {
    mode,
    body: raw.body,
    radiusRs: raw.radiusRs,
    yawDeg: finite(raw.yawDeg) ? raw.yawDeg : 0,
    elevationDeg: finite(raw.elevationDeg) ? Math.max(-89, Math.min(89, raw.elevationDeg)) : 0,
  };
  if (mode === 'fall' && raw.split === true) obs.split = true;
  if (mode === 'orbit' && finite(raw.phaseDeg) && raw.phaseDeg !== 0) obs.phaseDeg = raw.phaseDeg;
  if ((mode === 'orbit' || mode === 'hover') && raw.surface === true) obs.surface = true;
  return obs;
}

/** 半径の範囲 [r_s]。starRadiusRs は中性子星の半径 [r_s]（他は 0） */
export function observerRadiusRange(mode: SceneObserver['mode'], kind: ObserverBodyKind, chi: number, starRadiusRs: number): { min: number; max: number } {
  const max = OBSERVER_RADIUS_MAX_RS;
  const surface = kind === 'neutron_star' ? starRadiusRs * SURFACE_MARGIN : 0;
  if (mode === 'orbit') {
    const isco = kind === 'kerr' ? iscoRadius(chi) / 2 : 3;
    return { min: Math.max(isco * 1.01, surface), max };
  }
  if (kind === 'kerr') return { min: (1.03 * horizonRadius(chi)) / 2, max };
  return { min: Math.max(1.05, surface), max };
}

export function clampObserverRadius(obs: SceneObserver, kind: ObserverBodyKind, chi: number, starRadiusRs: number): number {
  if (obs.mode === 'hover' && obs.surface && kind === 'neutron_star' && starRadiusRs > 0) {
    return starRadiusRs * SURFACE_MARGIN;
  }
  const r = observerRadiusRange(obs.mode, kind, chi, starRadiusRs);
  return Math.max(r.min, Math.min(r.max, obs.radiusRs));
}

/** 観測者の時々刻々の状態（巻き戻しのスナップショットに入れる） */
export interface ObserverRuntime {
  /** 観測者を置いてからの座標時 [r_s/c] */
  T: number;
  /** 固有時間 [r_s/c] */
  properTime: number;
  /** 落下の状態（落下のときだけ。半径は r_s） */
  fall: FreeFallState | null;
}

function fallStop(kind: ObserverBodyKind, starRadiusRs: number): number {
  return kind === 'neutron_star' ? starRadiusRs * SURFACE_MARGIN : FALL_STOP_RADIUS_RS;
}

export function startObserver(obs: SceneObserver, kind: ObserverBodyKind, chi: number, starRadiusRs: number): ObserverRuntime {
  const r = clampObserverRadius(obs, kind, chi, starRadiusRs);
  return { T: 0, properTime: 0, fall: obs.mode === 'fall' ? createFreeFallFromRest(r) : null };
}

const deg = (d: number) => (d * Math.PI) / 180;

/** 天体からの向き（OrbitCameraRig と同じ） */
export function directionFromAngles(yawDeg: number, elevationDeg: number): Float64Vec3 {
  const y = deg(yawDeg);
  const e = deg(elevationDeg);
  return [Math.cos(e) * Math.sin(y), Math.sin(e), Math.cos(e) * Math.cos(y)];
}

/** 座標時を dT [r_s/c] だけ進める */
export function advanceObserver(
  rt: ObserverRuntime,
  obs: SceneObserver,
  kind: ObserverBodyKind,
  chi: number,
  starRadiusRs: number,
  dT: number,
): ObserverRuntime {
  if (!(dT > 0)) return rt;
  if (obs.mode === 'fall') {
    if (kind === 'kerr' || !rt.fall) return { ...rt, T: rt.T + dT };
    const fall = advanceFreeFallFromRest(rt.fall, dT, fallStop(kind, starRadiusRs));
    return { T: rt.T + dT, properTime: fall.tau, fall };
  }
  // ホバリング・周回は半径一定：dτ = (dτ/dT) dT（PG の T と静止系の t は r 一定の観測者で同じ）
  const rate = observerPose(rt, obs, kind, chi, starRadiusRs).clockRate;
  return { ...rt, T: rt.T + dT, properTime: rt.properTime + (Number.isFinite(rate) ? rate * dT : 0) };
}

export interface ObserverPose {
  /** レイトレーサーの単位での位置（基準の天体が原点。カーは r_g、他は r_s） */
  pos: Float64Vec3;
  /** 観測者のテトラッド（カーの落下など未計算なら null） */
  tetrad: Tetrad | null;
  /** 天体から観測者への単位ベクトル（視線の基準） */
  dir: Float64Vec3;
  radiusRs: number;
  /** 時計の進み dτ/dT */
  clockRate: number;
  insideHorizon: boolean;
  /** 落下が止まった（特異点の手前・中性子星の表面） */
  stopped: boolean;
}

/** 周回の軌道面の基底：始めの向き d0 と進む向き t（傾き 0 で t = ŷ × d0、カーの順行と同じ向き） */
function orbitBasis(obs: SceneObserver): { d0: Float64Vec3; t: Float64Vec3; n: Float64Vec3 } {
  const d0 = directionFromAngles(obs.yawDeg, 0);
  const t0: Float64Vec3 = [d0[2], 0, -d0[0]]; // ŷ × d0
  const i = deg(obs.elevationDeg);
  const t: Float64Vec3 = [Math.cos(i) * t0[0], Math.sin(i), Math.cos(i) * t0[2]];
  const n: Float64Vec3 = [d0[1] * t[2] - d0[2] * t[1], d0[2] * t[0] - d0[0] * t[2], d0[0] * t[1] - d0[1] * t[0]];
  return { d0, t, n };
}

export function observerPose(rt: ObserverRuntime, obs: SceneObserver, kind: ObserverBodyKind, chi: number, starRadiusRs: number): ObserverPose {
  const r = clampObserverRadius(obs, kind, chi, starRadiusRs);
  if (obs.mode === 'fall') {
    const dir = directionFromAngles(obs.yawDeg, obs.elevationDeg);
    if (kind === 'kerr' || !rt.fall) {
      const s = kind === 'kerr' ? 2 * r : r;
      return { pos: [dir[0] * s, dir[1] * s, dir[2] * s], tetrad: null, dir, radiusRs: r, clockRate: Number.NaN, insideHorizon: false, stopped: true };
    }
    const f = rt.fall;
    const pos: Float64Vec3 = [dir[0] * f.r, dir[1] * f.r, dir[2] * f.r];
    const stop = fallStop(kind, starRadiusRs);
    return {
      pos,
      tetrad: freeFallFromRestTetrad(pos, f.r0),
      dir,
      radiusRs: f.r,
      clockRate: Number.NaN,
      insideHorizon: f.r < 1,
      stopped: f.r <= stop * (1 + 1e-9),
    };
  }
  if (obs.mode === 'hover') {
    const dir = directionFromAngles(obs.yawDeg, obs.elevationDeg);
    if (kind === 'kerr') {
      const pos: Float64Vec3 = [dir[0] * 2 * r, dir[1] * 2 * r, dir[2] * 2 * r];
      const tetrad = kerrAxisymmetricTetrad(pos, chi, kerrZamoTetrad(pos, chi).u);
      return { pos, tetrad, dir, radiusRs: r, clockRate: 1 / tetrad.u[0], insideHorizon: false, stopped: false };
    }
    const pos: Float64Vec3 = [dir[0] * r, dir[1] * r, dir[2] * r];
    return { pos, tetrad: staticTetrad(pos), dir, radiusRs: r, clockRate: staticClockRate(r), insideHorizon: false, stopped: false };
  }
  // 周回
  if (kind === 'kerr') {
    // kerr-bh の順行の観測者：赤道面、+x から rotateAboutSpinAxis で回す。始めの向き (sin y, 0, cos y) = rotate(+x, y − π/2)
    const rg = 2 * r;
    const omega = circularOrbitOmega(rg, chi);
    const phi = deg(obs.yawDeg) - Math.PI / 2 + deg(obs.phaseDeg ?? 0) + omega * 2 * rt.T;
    const pos = rotateAboutSpinAxis([Math.hypot(rg, chi), 0, 0], phi);
    const tetrad = kerrAxisymmetricTetrad(pos, chi, kerrCircularOrbitTetrad(pos, chi).u);
    const dir = rotateAboutSpinAxis([1, 0, 0], phi);
    return { pos, tetrad, dir, radiusRs: r, clockRate: circularOrbitClockRate(rg, chi), insideHorizon: false, stopped: false };
  }
  if (obs.surface && kind === 'schwarzschild') return surfacePose(rt, obs)!;
  const { d0, t, n } = orbitBasis(obs);
  const th = deg(obs.phaseDeg ?? 0) + circularOrbitAngularVelocity(r) * rt.T;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const dir: Float64Vec3 = [c * d0[0] + s * t[0], c * d0[1] + s * t[1], c * d0[2] + s * t[2]];
  const pos: Float64Vec3 = [dir[0] * r, dir[1] * r, dir[2] * r];
  const tetrad = circularOrbitTetrad(pos, n);
  return { pos, tetrad, dir, radiusRs: r, clockRate: 1 / tetrad.u[0], insideHorizon: false, stopped: false };
}

/** 地表の観測者の姿勢と、局所の向き（上・北・東）・光行差で見える BH の向き・地平線の下がり（レイトレーサーの地表モード用） */
export interface SurfacePose extends ObserverPose {
  up: Float64Vec3;
  north: Float64Vec3;
  east: Float64Vec3;
  /** 観測者の系で見える BH の向き（光行差込み） */
  bhApparent: Float64Vec3;
  /** 見かけの地平線の下がり [rad] */
  horizonDip: number;
}

/**
 * 円軌道を回る惑星の地表に立つ観測者（bh-showcase の planet-surface と同じ式。シュワルツシルト、半径 r_s）。
 *   惑星の中心 x_p は半径 radiusRs の円軌道（周回の観測者と同じ軌道面・位相）。地表の点は BH の直下点から軌道の法線の側へ
 *   SURFACE_ANGLE（65°）の位置、高さ SURFACE_HEIGHT。惑星の半径 PLANET_RADIUS（0.28 r_s、誇張 [ILLUSTRATIVE]）。
 *   テトラッド：静止系から公転方向へ、地表の点の半径での局所円軌道速度でブースト
 *   [APPROXIMATION]（地表の点は測地線ではないが、惑星の半径 ≪ 軌道半径なので中心の円軌道で代表させる。bh-showcase と同じ）。
 * surface でない観測者では null。
 */
export function surfacePose(rt: ObserverRuntime, obs: SceneObserver): SurfacePose | null {
  if (obs.mode !== 'orbit' || !obs.surface) return null;
  const r = Math.max(obs.radiusRs, 3 * 1.01);
  const { d0, t, n } = orbitBasis(obs);
  const th = deg(obs.phaseDeg ?? 0) + circularOrbitAngularVelocity(r) * rt.T;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const rHat: Float64Vec3 = [c * d0[0] + s * t[0], c * d0[1] + s * t[1], c * d0[2] + s * t[2]];
  const xp: Float64Vec3 = [rHat[0] * r, rHat[1] * r, rHat[2] * r];
  const up = normalize([
    -Math.cos(SURFACE_ANGLE) * rHat[0] + Math.sin(SURFACE_ANGLE) * n[0],
    -Math.cos(SURFACE_ANGLE) * rHat[1] + Math.sin(SURFACE_ANGLE) * n[1],
    -Math.cos(SURFACE_ANGLE) * rHat[2] + Math.sin(SURFACE_ANGLE) * n[2],
  ]);
  const h = PLANET_RADIUS + SURFACE_HEIGHT;
  const pos: Float64Vec3 = [xp[0] + h * up[0], xp[1] + h * up[1], xp[2] + h * up[2]];
  const rPos = Math.hypot(pos[0], pos[1], pos[2]);
  const tHat = normalize(cross(n, xp));
  const beta = circularOrbitLocalSpeed(rPos);
  const betaVec: Float64Vec3 = [tHat[0] * beta, tHat[1] * beta, tHat[2] * beta];
  const tetrad = boostedTetrad(staticTetrad(pos), betaVec);
  const bhApparent = normalize(aberrateSourceDirection([-pos[0] / rPos, -pos[1] / rPos, -pos[2] / rPos], betaVec));
  const dot = bhApparent[0] * up[0] + bhApparent[1] * up[1] + bhApparent[2] * up[2];
  const north = normalize([bhApparent[0] - dot * up[0], bhApparent[1] - dot * up[1], bhApparent[2] - dot * up[2]]);
  const east = cross(north, up);
  return {
    pos,
    tetrad,
    dir: [pos[0] / rPos, pos[1] / rPos, pos[2] / rPos],
    radiusRs: rPos,
    clockRate: 1 / tetrad.u[0],
    insideHorizon: false,
    stopped: false,
    up,
    north,
    east,
    bhApparent,
    horizonDip: Math.acos(PLANET_RADIUS / h),
  };
}

/** 地表の視線の基底：yaw は北（BH の見える向き）から東へ、pitch は地平から上へ（bh-showcase の地表視点と同じ） */
export function surfaceLookBasis(sp: SurfacePose, yaw: number, pitch: number): { fwd: Float64Vec3; right: Float64Vec3; up: Float64Vec3 } {
  const ce = Math.cos(pitch);
  const se = Math.sin(pitch);
  const fwd = normalize([
    ce * (Math.cos(yaw) * sp.north[0] + Math.sin(yaw) * sp.east[0]) + se * sp.up[0],
    ce * (Math.cos(yaw) * sp.north[1] + Math.sin(yaw) * sp.east[1]) + se * sp.up[1],
    ce * (Math.cos(yaw) * sp.north[2] + Math.sin(yaw) * sp.east[2]) + se * sp.up[2],
  ]);
  const right = normalize(cross(fwd, sp.up));
  return { fwd, right, up: cross(right, fwd) };
}

/**
 * 画面の分割の左：落下の開始の半径・同じ向きでホバリングする静止観測者（bh-showcase の split と同じ）。
 * 固有時間は同じ PG 座標時 T で √(1 − 1/r₀) T（ホバリング側では T = t、同時刻の約束）。シュワルツシルトの落下で split のときだけ。
 */
export function splitHoverPose(
  rt: ObserverRuntime,
  obs: SceneObserver,
  kind: ObserverBodyKind,
  chi: number,
  starRadiusRs: number,
): (ObserverPose & { properTime: number }) | null {
  if (obs.mode !== 'fall' || !obs.split || kind !== 'schwarzschild' || !rt.fall) return null;
  const hover = observerPose(rt, { ...obs, mode: 'hover', radiusRs: rt.fall.r0 }, kind, chi, starRadiusRs);
  return { ...hover, properTime: hover.clockRate * rt.T };
}

/** 自動の速さ [r_s/c 毎実秒]。null ならシーンの既定（sandbox の自動）に任せる */
export function observerAutoRate(rt: ObserverRuntime, obs: SceneObserver, kind: ObserverBodyKind, chi: number, starRadiusRs: number): number | null {
  if (obs.mode === 'fall') {
    if (kind === 'kerr' || !rt.fall) return null;
    const pose = observerPose(rt, obs, kind, chi, starRadiusRs);
    return pose.stopped ? 0 : FALL_PLAYBACK * rt.fall.r ** 1.5;
  }
  if (obs.mode === 'orbit') {
    const r = clampObserverRadius(obs, kind, chi, starRadiusRs);
    const omega = kind === 'kerr' ? 2 * circularOrbitOmega(2 * r, chi) : circularOrbitAngularVelocity(r);
    return (2 * Math.PI) / omega / ORBIT_SECONDS_PER_TURN;
  }
  return null;
}

/**
 * 視線の基底（bh-showcase の fallCamera と同じ）：yaw = pitch = 0 で天体の方向（−dir）を向く。
 * yaw は −dir × ŷ の側（カーの順行の進む向き）へ、pitch は上へ。
 */
export function observerLookBasis(dir: Float64Vec3, yaw: number, pitch: number): { fwd: Float64Vec3; right: Float64Vec3; up: Float64Vec3 } {
  const f0: Float64Vec3 = [-dir[0], -dir[1], -dir[2]];
  const u0 = normalize([-f0[0] * f0[1], 1 - f0[1] * f0[1], -f0[2] * f0[1]]);
  const r0 = cross(f0, u0);
  const cp = Math.cos(pitch);
  const fwd = normalize([
    cp * (Math.cos(yaw) * f0[0] + Math.sin(yaw) * r0[0]) + Math.sin(pitch) * u0[0],
    cp * (Math.cos(yaw) * f0[1] + Math.sin(yaw) * r0[1]) + Math.sin(pitch) * u0[1],
    cp * (Math.cos(yaw) * f0[2] + Math.sin(yaw) * r0[2]) + Math.sin(pitch) * u0[2],
  ]);
  const right = normalize(cross(fwd, u0));
  return { fwd, right, up: cross(right, fwd) };
}

/**
 * 中性子星の表面に立つ一人称視線の基底：dir = 局所の天頂（+up）。
 * yaw = 0・pitch = 0 で北向き水平線（+y を接平面へ射影した向き、極付近は +x）を向き、
 * yaw が増えると東へ、pitch > 0 で天頂、pitch < 0 で足元の地殻を見下ろす。
 */
export function nsSurfaceLookBasis(dir: Float64Vec3, yaw: number, pitch: number): { fwd: Float64Vec3; right: Float64Vec3; up: Float64Vec3 } {
  const up = normalize(dir);
  const ref: Float64Vec3 = Math.abs(up[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
  const d = ref[0] * up[0] + ref[1] * up[1] + ref[2] * up[2];
  const north = normalize([ref[0] - d * up[0], ref[1] - d * up[1], ref[2] - d * up[2]]);
  const east = normalize(cross(north, up));
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const horiz: Float64Vec3 = [cy * north[0] + sy * east[0], cy * north[1] + sy * east[1], cy * north[2] + sy * east[2]];
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const fwd = normalize([cp * horiz[0] + sp * up[0], cp * horiz[1] + sp * up[1], cp * horiz[2] + sp * up[2]]);
  const right = normalize(cross(horiz, up));
  return { fwd, right, up: cross(right, fwd) };
}

function cross(a: Float64Vec3, b: Float64Vec3): Float64Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(v: Float64Vec3): Float64Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
