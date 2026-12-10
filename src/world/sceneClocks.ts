/**
 * sandbox のシーンの時計（ADR 0023 §2.2）。three.js に依らない。
 *
 * 単位系：R_s = 1, c = 1、時刻は PG 座標時 T [R_s/c]。座標系：基準の BH（シュワルツシルト）の静止系、y 軸が上。
 * 時計の世界線・配置は bh-showcase と同じもの（schwarzschildClocks.ts・clockBoard.ts）。他の天体の重力は考えない [APPROXIMATION]。
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import type { TelemetryValue } from '../core/types';
import { circularPlaneE2, orthogonalNormal, placedClockPosition } from '../experiments/bh-showcase/clockBoard';
import { CLOCK_KINDS, MAX_CLOCKS, SINGULARITY_STOP_RADIUS, clampClockRadius, type ClockKind } from '../experiments/bh-showcase/params';
import { createClockWorldline, seenByDistantObserver, type ClockEvent, type ClockWorldline, type SeenEmission } from '../physics/schwarzschildClocks';
import { FALL_PLAYBACK, directionFromAngles } from './observer';

export interface SceneClock {
  kind: ClockKind;
  /** 基準の天体（シュワルツシルトの BH）の ID */
  body: number;
  /** static / circular：半径、dropFromRest：解放半径、raindrop：T = 0 の半径 [r_s] */
  radiusRs: number;
  /** 天体から見た時計の向き（OrbitCameraRig と同じ：(cos e sin y, sin e, cos e cos y)） */
  yawDeg: number;
  elevationDeg: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 時計の一覧を読む。最初の時計の天体に揃わないもの・壊れたものは捨て、最大 MAX_CLOCKS 個。なければ undefined */
export function parseClocks(raw: unknown, ids: ReadonlySet<number>): SceneClock[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SceneClock[] = [];
  for (const c of raw) {
    if (out.length >= MAX_CLOCKS) break;
    if (!isRecord(c)) continue;
    const kind = c.kind;
    if (typeof kind !== 'string' || !(CLOCK_KINDS as readonly string[]).includes(kind)) continue;
    if (!finite(c.body) || !ids.has(c.body)) continue;
    if (out.length > 0 && c.body !== out[0].body) continue;
    if (!finite(c.radiusRs)) continue;
    out.push({
      kind: kind as ClockKind,
      body: c.body,
      radiusRs: clampClockRadius(kind as ClockKind, c.radiusRs),
      yawDeg: finite(c.yawDeg) ? c.yawDeg : 0,
      elevationDeg: finite(c.elevationDeg) ? Math.max(-89, Math.min(89, c.elevationDeg)) : 0,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** 置いた時計（bh-showcase の PlacedClock と同じ形。解放は T = 0） */
export interface SetClock {
  kind: ClockKind;
  radius: number;
  dir: Float64Vec3;
  normal: Float64Vec3;
  epoch: number;
}

export interface ClockSet {
  clocks: SetClock[];
  /** 円軌道の面の中で dir に直交する方向 */
  e2: Float64Vec3[];
  lines: ClockWorldline[];
}

/** 時計の世界線を作る（円軌道の面は xz 面を時計の向きに直交化したもの、bh-showcase と同じ） */
export function buildClockSet(clocks: readonly SceneClock[]): ClockSet {
  const set: ClockSet = { clocks: [], e2: [], lines: [] };
  for (const c of clocks) {
    const dir = directionFromAngles(c.yawDeg, c.elevationDeg);
    const normal = orthogonalNormal(dir, [0, 1, 0]);
    set.clocks.push({ kind: c.kind, radius: c.radiusRs, dir, normal, epoch: 0 });
    set.e2.push(circularPlaneE2(dir, normal));
    set.lines.push(createClockWorldline({ kind: c.kind, radius: c.radiusRs }, SINGULARITY_STOP_RADIUS));
  }
  return set;
}

export interface ClockNow {
  event: ClockEvent;
  pos: Float64Vec3;
  /** 半径 rd の遠方の静止観測者（同じ動径上の近似）がいま見ている放射（円軌道・rd ≤ 1 は null） */
  seen: SeenEmission | null;
}

/** 座標時 T での時計の状態。rd は遠方の観測者の半径 [r_s]（観測者がいなければ NaN） */
export function clocksNow(set: ClockSet, T: number, rd: number): ClockNow[] {
  return set.lines.map((wl, i) => {
    const local = T - set.clocks[i].epoch;
    const event = wl.at(local);
    return { event, pos: placedClockPosition(set.clocks[i], set.e2[i], event), seen: Number.isFinite(rd) ? seenByDistantObserver(wl, rd, local) : null };
  });
}

const isFalling = (k: ClockKind) => k === 'dropFromRest' || k === 'raindrop';

/** 自動の速さ [r_s/c 毎実秒]：落下中の時計の最小の半径 r で 0.55 · max(r, 0.3)^{3/2}（bh-showcase と同じ）。なければ null */
export function clocksAutoRate(set: ClockSet, now: readonly ClockNow[]): number | null {
  let r = Infinity;
  now.forEach((c, i) => {
    if (isFalling(set.clocks[i].kind) && !c.event.ended) r = Math.min(r, c.event.r);
  });
  return Number.isFinite(r) ? FALL_PLAYBACK * Math.max(r, 0.3) ** 1.5 : null;
}

/**
 * 時計表・時空図（BhClocksControls）の時計ごとの状態。時間は秒（tUnit = r_s/c [s]）、T は origin からの R_s/c。
 * bh-showcase と sandbox で同じキー（clock{i}Kind・…）。
 */
export function clockRowsState(
  clocks: readonly { kind: ClockKind; radius: number; epoch: number }[],
  now: readonly ClockNow[],
  origin: number,
  tUnit: number,
): Record<string, TelemetryValue> {
  const st: Record<string, TelemetryValue> = {};
  clocks.forEach((spec, i) => {
    st[`clock${i}Kind`] = spec.kind;
    st[`clock${i}Radius`] = spec.radius;
    // 解放時刻（origin から、R_s/c）。時空図で世界線を T − epoch で描く
    const epoch = spec.epoch - origin;
    st[`clock${i}Epoch`] = epoch;
    const c = now[i];
    if (!c) return;
    const ev = c.event;
    st[`clock${i}X`] = c.pos[0];
    st[`clock${i}Y`] = c.pos[1];
    st[`clock${i}Z`] = c.pos[2];
    st[`clock${i}R`] = ev.r;
    st[`clock${i}TauS`] = ev.tau * tUnit;
    st[`clock${i}Rate`] = 1 / ev.uT;
    st[`clock${i}Status`] = ev.ended ? 'ended' : ev.r <= 1 ? 'inside' : 'outside';
    if (c.seen) {
      st[`clock${i}SeenTauS`] = c.seen.tauEmit * tUnit;
      st[`clock${i}SeenRatio`] = c.seen.freqRatio;
      st[`clock${i}SeenT`] = c.seen.Temit + epoch;
      st[`clock${i}SeenR`] = c.seen.rEmit;
      if (c.seen.tauToHorizon !== null) st[`clock${i}SeenToHorizonS`] = c.seen.tauToHorizon * tUnit;
    }
  });
  return st;
}
