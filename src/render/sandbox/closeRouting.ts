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
import type { KnownMoon } from './skyBodies';

/** この 距離 / 赤道半径 以下で近接描画を始める */
export const CLOSE_ENTER_RADII = 30;
/** いったん選んだら、この 距離 / 赤道半径 を超えるまで続ける（境目のちらつきを防ぐ） */
export const CLOSE_LEAVE_RADII = 40;
/** これ以上の質量の惑星をガス惑星として描く（約 10 地球質量：コア降着でガスをまとい始める目安、Pollack et al. 1996）[APPROXIMATION] */
export const GAS_GIANT_MIN_MASS = 10 * EARTH_MASS;

/**
 * 地球の実際の地表の画像（NASA Blue Marble、2004 年 7 月）を貼る惑星：地球と同じ質量・赤道半径（±5%）で温暖な気候。
 * ほかの岩石惑星の模様は作ったもの [ILLUSTRATIVE] のまま。画像の経度 0 は観測地の経度（rockyStandPose）と同じ
 */
export function isEarthLike(d: DerivedBody, climate: PlanetClimate): boolean {
  return Math.abs(d.mass / EARTH_MASS - 1) < 0.05 && Math.abs(d.radius / EARTH_RADIUS - 1) < 0.05 && climate.regime === 'temperate';
}

/** 月の地図（ADR 0041）を貼る天体：月と同じ質量・半径（±5%）で大気のない天体 */
export const MOON_MASS = 0.0123000371 * EARTH_MASS;
export const MOON_RADIUS_KM = 1737.4;
export function isMoonLike(d: DerivedBody, climate: PlanetClimate): boolean {
  return Math.abs(d.mass / MOON_MASS - 1) < 0.05 && Math.abs(d.radius / KM / MOON_RADIUS_KM - 1) < 0.05 && climate.regime === 'airless';
}

/**
 * 実際の地図・色を貼る惑星（ADR 0050）：火星・木星・土星と同じ質量・赤道半径（±5%）の惑星。
 * 火星 = USGS Viking MDIM 2.1 のカラー、木星 = Cassini の全球地図（PIA07782）、土星 = Cassini の写真（PIA06193）の緯度ごとの色
 */
export type PlanetMap = 'mars' | 'jupiter' | 'saturn';
const PLANET_MAPS: readonly { map: PlanetMap; earthMasses: number; radiusKm: number }[] = [
  { map: 'mars', earthMasses: 0.107448, radiusKm: 3389.5 },
  { map: 'jupiter', earthMasses: 317.83, radiusKm: 71492 },
  { map: 'saturn', earthMasses: 95.18, radiusKm: 60268 },
];
export function planetMapOf(spec: BodySpec, d: DerivedBody): PlanetMap | null {
  if (spec.class !== 'planet') return null;
  for (const m of PLANET_MAPS) {
    if (Math.abs(d.mass / (m.earthMasses * EARTH_MASS) - 1) < 0.05 && Math.abs(d.radius / KM / m.radiusKm - 1) < 0.05) return m.map;
  }
  return null;
}

/** ガリレオ衛星（ADR 0051）：質量（地球 = 1）と半径 [km]（NSSDCA、GM は solarSystem.ts と同じ）。±5% で見分ける */
const KNOWN_MOONS: readonly { id: KnownMoon; earthMasses: number; radiusKm: number }[] = [
  { id: 'io', earthMasses: 0.014956, radiusKm: 1821.5 },
  { id: 'europa', earthMasses: 0.008037, radiusKm: 1560.8 },
  { id: 'ganymede', earthMasses: 0.024813, radiusKm: 2631.2 },
  { id: 'callisto', earthMasses: 0.018015, radiusKm: 2410.3 },
];
export function knownMoonOf(spec: BodySpec, d: DerivedBody): KnownMoon | null {
  if (spec.class !== 'planet') return null;
  for (const m of KNOWN_MOONS) {
    if (Math.abs(d.mass / (m.earthMasses * EARTH_MASS) - 1) < 0.05 && Math.abs(d.radius / KM / m.radiusKm - 1) < 0.05) return m.id;
  }
  return null;
}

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
  // 彗星の核（ADR 0037）：岩石の近接描画の大気なしの地表で、暗く（アルベド約 0.04）描く。形は球 [ILLUSTRATIVE]
  if (spec.class === 'comet') return 'rocky';
  return null;
}

/** 彗星の核の名目の自転周期 [h]（67P/チュリュモフ・ゲラシメンコは 12.4 時間、Mottola et al. 2014）[APPROXIMATION] */
export const COMET_NUCLEUS_ROTATION_H = 12;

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
  /** 自転軸（慣性系、単位ベクトル）。惑星は (0, cos ε, −sin ε)（黄道 J2000 の座標系で、地球の ε で天の北極、ADR 0028）、ほかは +y */
  spinAxis: [number, number, number];
  /** 実際の地図を貼る惑星（ADR 0050）。null は作った模様 */
  map: PlanetMap | null;
  /** ガリレオ衛星（ADR 0051）：空に見えるときのアルベドと色 */
  known: KnownMoon | null;
  /** 岩石惑星だけ：気候の区分、自転角 [rad]（世界の時刻の実際の自転）、恒星の有効温度 [K]、希釈係数 S S₀ / (σ T⋆⁴) */
  /** earth：地球の実際の地表の画像（NASA Blue Marble）を貼るか（isEarthLike）。nucleus：彗星の核（暗い地表、ADR 0037） */
  rocky?: { climate: PlanetClimate; spin: number; starTeffK: number; dilution: number; sunAngularRadius: number; earth: boolean; nucleus: boolean; moon: boolean };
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
    map: planetMapOf(spec, d),
    known: knownMoonOf(spec, d),
  };
  if (spec.class === 'planet' && spec.obliquityDeg !== 0) out.spinAxis = spinAxisOf(spec.obliquityDeg, spec.poleLonDeg);
  if (view === 'rocky' && (spec.class === 'planet' || spec.class === 'comet')) {
    const s = light?.insolation ?? 0;
    const starTeffK = light?.starTeffK ?? 5772;
    const nucleus = spec.class === 'comet';
    const periodS = Math.max(nucleus ? COMET_NUCLEUS_ROTATION_H : spec.rotationHours, 1e-6) * 3600;
    const phase0 = nucleus ? 0 : (spec.spinPhaseDeg * Math.PI) / 180;
    out.rocky = {
      climate: planetClimate(d.mass / EARTH_MASS, d.radius / KM, s),
      spin: ((2 * Math.PI * worldSeconds) / periodS + phase0) % (2 * Math.PI),
      starTeffK,
      dilution: s > 0 ? (s * SOLAR_CONSTANT) / (SIGMA * starTeffK ** 4) : 0,
      sunAngularRadius: light?.starAngularRadius ?? SUN_ANGULAR_RADIUS_1AU,
      earth: false,
      nucleus,
      moon: false,
    };
    // 核は脱出速度が数 m/s で大気を持てない（planetClimate も airless になる）。念のため区分を固定する
    if (nucleus) out.rocky.climate = { ...out.rocky.climate, regime: 'airless' };
    out.rocky.earth = !nucleus && isEarthLike(d, out.rocky.climate);
    out.rocky.moon = !nucleus && isMoonLike(d, out.rocky.climate);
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

/** 地表に立つ観測者の位置（天体の中心からの慣性系の変位、半径と同じ単位）と、その地点の東・北・上（単位ベクトル） */
export interface StandPose {
  pos: [number, number, number];
  up: [number, number, number];
  east: [number, number, number];
  north: [number, number, number];
}

/**
 * 自転軸の傾き：+y を自転軸へ向ける回転（ADR 0027 V4・0040）。ε = obliquityDeg は黄道の北極からの角度、
 * poleLonDeg は自転軸の北の黄経（90° なら x 軸まわりに −ε で (0, cos ε, −sin ε)：黄道 J2000 の地球の天の北極）。
 * 一般の向きは「黄道の北極（+y）まわりに θ = poleLonDeg − 90° 回した座標で x 軸まわりに −ε」、つまり Ry(θ) Rx(−ε) Ry(−θ)。
 * これは +y を自転軸へ向けるいちばん小さい回転で、closeView の tilt（setFromUnitVectors）と同じ。
 * sandbox の座標は (X, Z, −Y)（X が春分点、黄経は +x から −z の向きに増える）なので Ry(θ) は黄経を θ 増やす。
 */
function tiltFn(obliquityDeg: number, poleLonDeg: number, inverse: boolean): (v: readonly number[]) => [number, number, number] {
  const e = ((inverse ? -obliquityDeg : obliquityDeg) * Math.PI) / 180;
  const ce = Math.cos(e);
  const se = Math.sin(e);
  const th = ((poleLonDeg - 90) * Math.PI) / 180;
  const ct = Math.cos(th);
  const st = Math.sin(th);
  return (v) => {
    // Ry(−θ)
    const x0 = ct * v[0] - st * v[2];
    const z0 = st * v[0] + ct * v[2];
    // Rx(−ε)（逆は Rx(+ε)）
    const y1 = ce * v[1] + se * z0;
    const z1 = -se * v[1] + ce * z0;
    // Ry(θ)
    return [ct * x0 + st * z1, y1, -st * x0 + ct * z1];
  };
}

/** 自転軸（慣性系の単位ベクトル） */
export function spinAxisOf(obliquityDeg: number, poleLonDeg = 90): [number, number, number] {
  return tiltFn(obliquityDeg, poleLonDeg, false)([0, 1, 0]);
}

/**
 * 岩石惑星の地表（経度 0、緯度 latDeg）に立つ観測者の姿勢（ADR 0027 V4）。
 * 天体の座標系は自転軸 +y、自転角 spin で岩石のシェーダーと同じ向きに回る（rockyShaders の rotY(n, −uSpin) の逆）：
 * 体固定の点 q = (cos φ, sin φ, …) は n = (cos φ sin s, sin φ, cos φ cos s)。
 * 自転軸の傾き ε は +y を (0, cos ε, −sin ε) へ向ける回転（closeView の tilt と同じ、x 軸まわりに −ε）。
 * h は半径に対する目の高さ。経度 lonDeg（東が正、ADR 0033）は体固定の点を自転軸まわりに回すので、自転角に足すのと同じ。
 * poleLonDeg は自転軸の黄経（spinAxisOf、ADR 0040）。
 */
export function rockyStandPose(obliquityDeg: number, spin: number, latDeg: number, radius: number, h: number, lonDeg = 0, poleLonDeg = 90): StandPose {
  spin += (lonDeg * Math.PI) / 180;
  const tilt = tiltFn(obliquityDeg, poleLonDeg, false);
  const phi = (latDeg * Math.PI) / 180;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const cs = Math.cos(spin);
  const ss = Math.sin(spin);
  const up = tilt([cp * ss, sp, cp * cs]);
  const east = tilt([cs, 0, -ss]);
  const north = tilt([-sp * ss, cp, -sp * cs]);
  const r = radius * (1 + h);
  return { pos: [up[0] * r, up[1] * r, up[2] * r], up, east, north };
}

/** rockyStandPose の逆：慣性系の向き dir（天体の中心から）が上向きになる地点の緯度・経度 [deg]（ダブルクリックで降りる地点、ADR 0035） */
export function siteFromDirection(obliquityDeg: number, spin: number, dir: readonly number[], poleLonDeg = 90): { latDeg: number; lonDeg: number } {
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  // tilt の逆
  const v = tiltFn(obliquityDeg, poleLonDeg, true)([dir[0] / l, dir[1] / l, dir[2] / l]);
  const lat = Math.asin(Math.max(-1, Math.min(1, v[1])));
  let lon = Math.atan2(v[0], v[2]) - spin;
  lon = Math.atan2(Math.sin(lon), Math.cos(lon));
  return { latDeg: (lat * 180) / Math.PI, lonDeg: (lon * 180) / Math.PI };
}

/** 地表に立つ観測者の目の高さ [m]（小高い丘の上。float32 の位置の分解能 R × 1.2e-7 より十分高く）と緯度 [deg] */
export const ROCKY_EYE_M = 50;
export const ROCKY_STAND_LAT_DEG = 35;

/** 立てる天体の種類：太陽に似た恒星の光球（ADR 0025）か岩石惑星・彗星の核の地表（ADR 0027 V4・0037）。ほかは null */
export function standKindOf(spec: BodySpec): 'sun' | 'rocky' | null {
  if (isSunLike(spec)) return 'sun';
  return closeKindOf(spec) === 'rocky' ? 'rocky' : null;
}

/** 目の高さ（惑星の半径の単位）。altitudeM は地表からの高度 [m] */
export function rockyEyeHeight(d: DerivedBody, altitudeM: number = ROCKY_EYE_M): number {
  return altitudeM / ((d.radius / KM) * 1000);
}
