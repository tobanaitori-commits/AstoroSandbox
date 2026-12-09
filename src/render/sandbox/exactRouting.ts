import type { Float64Vec3 } from '../../core/floatingOrigin';
import { horizonRadius, kerrAxisymmetricTetrad, kerrSchildRadius, kerrZamoTetrad } from '../../physics/kerr';
import { boostedTetrad, raindropTetrad, staticTetrad, type Tetrad } from '../../physics/schwarzschild';
import type { BodyClass } from '../../world/bodies';

/**
 * sandbox の描画の振り分けとカメラの観測者（ADR 0021 §2.1・§2.2、Phase 6 / 6C-1）。three.js 非依存の純粋な関数。
 *
 * 単位系：入力の位置は sandbox の太陽単位（R☉）、r_s はシュワルツシルト半径 2GM/c²（R☉）。
 * 観測者のテトラッドは BH を原点にした PG デカルト座標（R_s = 1, c = 1、src/physics/schwarzschild.ts と同じ基底）。
 */

/** この d / r_s 以下になったら厳密に描き始める */
export const EXACT_ENTER_RS = 1000;
/** いったん選んだら、この d / r_s を超えるまで続ける（境目のちらつきを防ぐ） */
export const EXACT_LEAVE_RS = 1300;
/** 選んでいる BH より、別の BH がこの割合より強く効けば切り替える（d/r_s の比） */
const SWITCH_RATIO = 0.5;
/** この半径 [R_s] より内側では、カメラの観測者を静止から雨滴（無限遠から自由落下）に切り替える */
export const RAINDROP_BELOW_RS = 1.05;

export interface ExactCandidate {
  id: number;
  /** 位置（R☉） */
  pos: Float64Vec3;
  /** シュワルツシルト半径（R☉） */
  rs: number;
}

/** どの BH を厳密に描くか（なければ null）。prevId は前のフレームで選んでいた BH */
export function chooseExactBody(bodies: readonly ExactCandidate[], camPos: Float64Vec3, prevId: number | null): number | null {
  let best: { id: number; k: number } | null = null;
  let prev: { id: number; k: number } | null = null;
  for (const b of bodies) {
    if (!(b.rs > 0)) continue;
    const d = Math.hypot(camPos[0] - b.pos[0], camPos[1] - b.pos[1], camPos[2] - b.pos[2]);
    const k = d / b.rs;
    if (!best || k < best.k) best = { id: b.id, k };
    if (b.id === prevId) prev = { id: b.id, k };
  }
  if (!best) return null;
  if (prev && prev.k <= EXACT_LEAVE_RS) {
    // 続ける。ただし別の BH が入る条件を満たし、ずっと強く効くなら切り替える
    if (best.id !== prev.id && best.k <= EXACT_ENTER_RS && best.k < SWITCH_RATIO * prev.k) return best.id;
    return prev.id;
  }
  return best.k <= EXACT_ENTER_RS ? best.id : null;
}

/** どのレイトレーサーで描くか（ADR 0021 §3 6C-2） */
export type ExactKind = 'schwarzschild' | 'kerr' | 'neutron_star';

/** 天体の種類とスピンから、厳密に描くレイトレーサー（描かない天体は null） */
export function exactKindOf(cls: BodyClass, spin: number): ExactKind | null {
  if (cls === 'black_hole') return spin > 0 ? 'kerr' : 'schwarzschild';
  if (cls === 'neutron_star') return 'neutron_star';
  return null;
}

/** hover・orbit・fall はシーンの観測者（ADR 0022） */
export type CameraObserverKind = 'static' | 'raindrop' | 'zamo' | 'uncomputed' | 'hover' | 'orbit' | 'fall';

/**
 * カメラの観測者（ADR 0021 §2.2）。
 *   posRs ：BH の静止系でのカメラの位置（R_s 単位）
 *   betaBh：ワールドでの BH の速度 / c。BH の静止系では観測者が −betaBh で動く（boostedTetrad、光行差・ドップラー）
 */
export function cameraObserver(posRs: Float64Vec3, betaBh: Float64Vec3): { kind: CameraObserverKind; tetrad: Tetrad } {
  const r = Math.hypot(posRs[0], posRs[1], posRs[2]);
  if (r < RAINDROP_BELOW_RS) return { kind: 'raindrop', tetrad: raindropTetrad(posRs) };
  const base = staticTetrad(posRs);
  const b2 = betaBh[0] ** 2 + betaBh[1] ** 2 + betaBh[2] ** 2;
  if (!(b2 > 0)) return { kind: 'static', tetrad: base };
  // 光速を超えないように（sandbox の天体の速さは通常 ≪ c）
  const s = b2 < 0.98 ? 1 : Math.sqrt(0.98 / b2);
  return { kind: 'static', tetrad: boostedTetrad(base, [-betaBh[0] * s, -betaBh[1] * s, -betaBh[2] * s]) };
}

/** 太陽単位 → レイトレーサーの単位（BH が原点、R_s = 1, c = 1）。time は座標時 t（t₀ 単位）、c は太陽単位の光速 */
export function toRaytracerUnits(o: { camPos: Float64Vec3; bhPos: Float64Vec3; rs: number; c: number; time: number }): {
  pos: Float64Vec3;
  time: number;
} {
  return {
    pos: [(o.camPos[0] - o.bhPos[0]) / o.rs, (o.camPos[1] - o.bhPos[1]) / o.rs, (o.camPos[2] - o.bhPos[2]) / o.rs],
    time: (o.time * o.c) / o.rs,
  };
}

/** カーの地平面のこの倍率より内側は未計算（カー BH の内部は 6E、ADR 0012 (b)） */
export const KERR_UNCOMPUTED_BELOW = 1.03;

/**
 * カーの BH のまわりのカメラの観測者（ADR 0021 §3 6C-2）。Kerr–Schild デカルト座標、M = 1（r_g 単位）、スピン軸 +y。
 *   地平面の外：ZAMO（局所非回転の観測者、Bardeen et al. 1972。エルゴ球の中でも存在する）。BH が動いていれば −β でブースト。
 *   地平面のすぐ外より内側：未計算（tetrad = null）。
 */
export function kerrCameraObserver(
  posRg: Float64Vec3,
  chi: number,
  betaBh: Float64Vec3,
): { kind: CameraObserverKind; tetrad: Tetrad | null } {
  const r = kerrSchildRadius(posRg, chi);
  if (!(r > KERR_UNCOMPUTED_BELOW * horizonRadius(chi))) return { kind: 'uncomputed', tetrad: null };
  // kerr-bh と同じ軸対称な空間の向き（R̂・ŷ・φ̂ から作る）。像が方位で回らない（ADR 0021 §6）
  const base = kerrAxisymmetricTetrad(posRg, chi, kerrZamoTetrad(posRg, chi).u);
  const b2 = betaBh[0] ** 2 + betaBh[1] ** 2 + betaBh[2] ** 2;
  if (!(b2 > 0)) return { kind: 'zamo', tetrad: base };
  const s = b2 < 0.98 ? 1 : Math.sqrt(0.98 / b2);
  // boostedTetrad はテトラッドの線形結合だけで書かれているので、カーの正規直交テトラッドにもそのまま使える
  return { kind: 'zamo', tetrad: boostedTetrad(base, [-betaBh[0] * s, -betaBh[1] * s, -betaBh[2] * s]) };
}
