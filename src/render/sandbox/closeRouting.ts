/**
 * sandbox の近接描画の振り分けと値（ADR 0024）。three.js 非依存。
 *
 * カメラが白色矮星・褐色矮星・ガス惑星（10 地球質量以上の惑星）の赤道半径の 30 倍以内に入ったら、
 * いちばん近い（距離 / 半径が最小の）天体を compact-objects と同じシェーダー（src/render/compact/）で描く。
 * 単位系：位置・半径は R☉（太陽単位）。シェーダーの長さの単位は描く天体の赤道半径、時間は compact-objects の表示時間。
 */
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { GAS_GIANT_TIME_SCALE, type CompactSceneView } from '../compact/compactScene';
import { deriveBody, type BodySpec, type DerivedBody } from '../../world/bodies';
import { EARTH_MASS, EARTH_RADIUS, GM_SUN_SI, KM } from '../../world/units';
import { planetClimate, type PlanetClimate } from '../../physics/planetClimate';

/** この 距離 / 赤道半径 以下で近接描画を始める */
export const CLOSE_ENTER_RADII = 30;
/** いったん選んだら、この 距離 / 赤道半径 を超えるまで続ける（境目のちらつきを防ぐ） */
export const CLOSE_LEAVE_RADII = 40;
/** これ以上の質量の惑星をガス惑星として描く（約 10 地球質量：コア降着でガスをまとい始める目安、Pollack et al. 1996）[APPROXIMATION] */
export const GAS_GIANT_MIN_MASS = 10 * EARTH_MASS;

/** 近接描画の種類：compact-objects の 3 種と、太陽（sun-showcase の SunScene、ADR 0025）、岩石惑星（RockyScene、ADR 0027 V4） */
export type CloseKind = CompactSceneView | 'sun' | 'rocky';

/** 太陽の模型で描く恒星：初期質量 1 M☉ の主系列（ADR 0025 §2.1） */
export function isSunLike(spec: BodySpec): boolean {
  return spec.class === 'star' && spec.initialMass === 1 && deriveBody(spec).phase === 'ms';
}

export function closeKindOf(spec: BodySpec): CloseKind | null {
  if (isSunLike(spec)) return 'sun';
  if (spec.class === 'white_dwarf') return 'white_dwarf';
  if (spec.class === 'brown_dwarf') return 'brown_dwarf';
  if (spec.class === 'planet') return spec.mass >= GAS_GIANT_MIN_MASS ? 'gas_giant' : 'rocky';
  return null;
}

export interface CloseCandidate {
  id: number;
  /** 位置（R☉） */
  pos: Float64Vec3;
  /** 赤道半径（R☉） */
  radius: number;
}

/** どの天体を近接描画するか（なければ null）。prevId は前のフレームで選んでいた天体 */
export function chooseCloseBody(bodies: readonly CloseCandidate[], camPos: Float64Vec3, prevId: number | null): number | null {
  let best: { id: number; k: number } | null = null;
  let prev: { id: number; k: number } | null = null;
  for (const b of bodies) {
    if (!(b.radius > 0)) continue;
    const k = Math.hypot(camPos[0] - b.pos[0], camPos[1] - b.pos[1], camPos[2] - b.pos[2]) / b.radius;
    if (!best || k < best.k) best = { id: b.id, k };
    if (b.id === prevId) prev = { id: b.id, k };
  }
  if (!best) return null;
  if (prev && prev.k <= CLOSE_LEAVE_RADII) return best.k <= CLOSE_ENTER_RADII && best.k < 0.5 * prev.k ? best.id : prev.id;
  return best.k <= CLOSE_ENTER_RADII ? best.id : null;
}

export interface CloseViewParams {
  view: CloseKind;
  /** 表面の有効温度 [K]（白色矮星・褐色矮星） */
  tempK: number;
  /** 地球の半径 / 天体の赤道半径（白色矮星の大きさの比較） */
  earthScale: number;
  /** 極半径 / 赤道半径（ガス惑星） */
  oblate: number;
  /** 自転の角速度 [rad / 表示秒]（ガス惑星。compact-objects と同じく表示 1 秒 = 1200 秒） */
  spinRate: number;
  /** 赤道半径でのケプラー角速度 [rad / 表示秒]（環の粒子） */
  ringOmega1: number;
  ring: boolean;
  /** シェーダーの表示時間 [s]。ガス惑星は世界の秒 / 1200、白色矮星・褐色矮星は null（実時間の演出 [ILLUSTRATIVE]） */
  displayTime: number | null;
  /** 自転軸（慣性系、単位ベクトル）。惑星は (sin ε, cos ε, 0)、ほかは +y */
  spinAxis: [number, number, number];
  /** 岩石惑星だけ：気候の区分、自転角 [rad]（世界の時刻の実際の自転）、恒星の有効温度 [K]、希釈係数 S S₀ / (σ T⋆⁴) */
  rocky?: { climate: PlanetClimate; spin: number; starTeffK: number; dilution: number; sunAngularRadius: number };
}

/** 岩石惑星を照らす光：放射照度（地球 = 1）と、いちばん明るく照らす恒星の有効温度 [K] */
export interface PlanetLight {
  insolation: number;
  starTeffK: number;
  /** その恒星の円盤の見かけの半径 [rad]（省略時は 1 au から見た太陽） */
  starAngularRadius?: number;
}

const SOLAR_CONSTANT = 1361;
/** 1 au から見た太陽の見かけの半径 [rad]（R☉ / 1 au） */
const SUN_ANGULAR_RADIUS_1AU = 6.957e8 / 1.495978707e11;
const SIGMA = 5.670374419e-8;

/** compact-objects のシェーダーに渡す値。worldSeconds は世界の時刻 [s] */
export function closeViewParams(spec: BodySpec, d: DerivedBody, worldSeconds: number, light?: PlanetLight): CloseViewParams {
  const view = closeKindOf(spec) ?? 'white_dwarf';
  const out: CloseViewParams = {
    view,
    tempK: d.teffK ?? 0,
    earthScale: EARTH_RADIUS / d.radius,
    oblate: 1,
    spinRate: 0,
    ringOmega1: 0,
    ring: false,
    displayTime: null,
    spinAxis: [0, 1, 0],
  };
  if (spec.class === 'planet' && spec.obliquityDeg !== 0) {
    const e = (spec.obliquityDeg * Math.PI) / 180;
    out.spinAxis = [Math.sin(e), Math.cos(e), 0];
  }
  if (view === 'rocky' && spec.class === 'planet') {
    const s = light?.insolation ?? 0;
    const starTeffK = light?.starTeffK ?? 5772;
    const periodS = Math.max(spec.rotationHours, 1e-6) * 3600;
    out.rocky = {
      climate: planetClimate(d.mass / EARTH_MASS, d.radius / KM, s),
      spin: ((2 * Math.PI * worldSeconds) / periodS) % (2 * Math.PI),
      starTeffK,
      dilution: s > 0 ? (s * SOLAR_CONSTANT) / (SIGMA * starTeffK ** 4) : 0,
      sunAngularRadius: light?.starAngularRadius ?? SUN_ANGULAR_RADIUS_1AU,
    };
    return out;
  }
  if (spec.class === 'planet') {
    const periodS = spec.rotationHours * 3600;
    const rM = (d.radius / KM) * 1000;
    out.oblate = 1 - spec.flattening;
    out.spinRate = (2 * Math.PI * GAS_GIANT_TIME_SCALE) / periodS;
    out.ringOmega1 = Math.sqrt((GM_SUN_SI * d.mass) / rM ** 3) * GAS_GIANT_TIME_SCALE;
    out.ring = spec.ring === 1;
    out.displayTime = worldSeconds / GAS_GIANT_TIME_SCALE;
  }
  return out;
}

/** 太陽の近接描画の見え方（ADR 0025 §2.2）：光球に立っていれば photosphere、断面を開いていれば interior、ほかは overview */
export function sunCloseMode(standing: boolean, interior: boolean): 'overview' | 'photosphere' | 'interior' {
  return standing ? 'photosphere' : interior ? 'interior' : 'overview';
}

/** 断面はモデル図なので常に可視光の配色（sun-showcase の effectiveBand と同じ） */
export function sunCloseBand<B extends string>(mode: 'overview' | 'photosphere' | 'interior', band: B): B | 'visible' {
  return mode === 'interior' ? 'visible' : band;
}
