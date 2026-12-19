/**
 * sandbox の近接描画の振り分けと値（ADR 0024）。three.js 非依存。
 *
 * カメラが白色矮星・褐色矮星・ガス惑星（10 地球質量以上の惑星）の赤道半径の 30 倍以内に入ったら、
 * いちばん近い（距離 / 半径が最小の）天体を compact-objects と同じシェーダー（src/render/compact/）で描く。
 * 単位系：位置・半径は R☉（太陽単位）。シェーダーの長さの単位は描く天体の赤道半径、時間は compact-objects の表示時間。
 */
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { GAS_GIANT_TIME_SCALE, type CompactSceneView } from '../compact/compactScene';
import { AURORA_MODE_CODE, AURORA_PALETTE_CODE } from '../../physics/aurora';
import { deriveBody, hasRing, planetRingParams, type BodySpec, type DerivedBody } from '../../world/bodies';
import { EARTH_MASS, EARTH_RADIUS, GM_SUN_SI, KM } from '../../world/units';
import { AIRLESS_FRACTION, planetClimate, type PlanetClimate, type PlanetRegime } from '../../physics/planetClimate';
import type { KnownMoon } from './skyBodies';
import { moonById, moonByMassRadius, type MoonLook } from './moonLooks';
import { SMALL_BODY_LOOKS } from './bodyLooks';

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
export type PlanetMap = 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';
const PLANET_MAPS: readonly { map: PlanetMap; earthMasses: number; radiusKm: number }[] = [
  { map: 'mars', earthMasses: 0.107448, radiusKm: 3389.5 },
  { map: 'jupiter', earthMasses: 317.83, radiusKm: 71492 },
  { map: 'saturn', earthMasses: 95.18, radiusKm: 60268 },
  // 天王星・海王星（ADR 0058）：地図はなく、色と雲の特徴をシェーダーで描く（NSSDCA の質量・1 bar の赤道半径）
  { map: 'uranus', earthMasses: 14.536, radiusKm: 25559 },
  { map: 'neptune', earthMasses: 17.147, radiusKm: 24764 },
];

/**
 * 氷惑星（天王星型）とみなす質量の上限（地球 = 1）。天王星 14.5・海王星 17.1 と土星 95 のあいだ [ILLUSTRATIVE]。
 * これ未満のガス惑星は、大気のメタンが赤を吸う青緑の色で描き、立つときの大気も氷惑星のものにする（ADR 0058）
 */
export const ICE_GIANT_MAX_EARTH_MASSES = 40;
export function isIceGiant(d: DerivedBody): boolean {
  return d.mass / EARTH_MASS < ICE_GIANT_MAX_EARTH_MASSES;
}
export function planetMapOf(spec: BodySpec, d: DerivedBody): PlanetMap | null {
  if (spec.class !== 'planet') return null;
  for (const m of PLANET_MAPS) {
    if (Math.abs(d.mass / (m.earthMasses * EARTH_MASS) - 1) < 0.05 && Math.abs(d.radius / KM / m.radiusKm - 1) < 0.05) return m.map;
  }
  return null;
}

/** 見分けられる衛星（ADR 0051・0058）：質量と半径で衛星の見た目の表（moonLooks.ts）を引く。岩石の惑星の種類（planet）だけ */
export function knownMoonOf(spec: BodySpec, d: DerivedBody): KnownMoon | null {
  if (spec.class !== 'planet') return null;
  return moonByMassRadius(d.mass / EARTH_MASS, d.radius / KM)?.id ?? null;
}

/** 近接描画の種類：compact-objects の 3 種と、太陽（sun-showcase の SunScene、ADR 0025）、岩石惑星（RockyScene、ADR 0027 V4） */
export type CloseKind = CompactSceneView | 'sun' | 'rocky';

/** 太陽の模型で描く恒星：初期質量 1 M☉ の主系列（ADR 0025 §2.1） */
export function isSunLike(spec: BodySpec): boolean {
  return spec.class === 'star' && spec.initialMass === 1 && deriveBody(spec).phase === 'ms';
}

/** ガス惑星・氷惑星の雲頂に浮かぶ高さ [m]（ADR 0058）：地平線まで約 1200 km（木星）の雲の海を見渡す [ILLUSTRATIVE] */
export const GAS_FLOAT_M = 10_000;

/** ガス惑星（10 地球質量以上の惑星） */
export function isGasGiant(spec: BodySpec): boolean {
  return spec.class === 'planet' && spec.mass >= GAS_GIANT_MIN_MASS;
}

/** 天体の近接描画の見え方（宇宙から・地表に立って）：描き方、岩石の区分、地表の風景の番号 */
export interface CloseViewKey {
  view: string;
  regime: string | null;
  land: number;
}

/** 裏で先回りしてコンパイルする 1 つ分（ADR 0053 追記 2・ADR 0054 追記 3） */
export type PrewarmItem =
  | { kind: 'rockySpace'; regime: PlanetRegime }
  | { kind: 'rockyStand'; regime: PlanetRegime; land: number }
  | { kind: 'compact'; view: CompactSceneView }
  | { kind: 'sun' };

/**
 * 近接描画のシェーダーを裏で先回りしてコンパイルする計画（ADR 0053 追記 2・ADR 0054 追記 3）。
 * 順は、地球に似た惑星（実際の地表の画像を貼る）→ ほかの岩石惑星 → ガス惑星（宇宙から → 雲の上）→ そのほか（矮星・太陽など）。
 * 同じ段の中は世界に並ぶ順で、天体ごとに宇宙から → 地表に立って。同じプログラムは 1 度だけ。
 * ガス惑星を宇宙から見るときはガス惑星のシェーダーなので、岩石の宇宙からの面は作らない
 */
export function prewarmPlan(
  bodies: readonly { cls: string; earth: boolean; space: CloseViewKey | null; stand: CloseViewKey | null }[],
): PrewarmItem[] {
  const tier = (b: (typeof bodies)[number]) =>
    b.space?.view === 'rocky' && b.cls === 'planet' ? (b.earth ? 0 : 1) : b.space?.view === 'gas_giant' ? 2 : 3;
  const itemOf = (v: CloseViewKey | null, standing: boolean): PrewarmItem | null => {
    if (!v) return null;
    if (v.view === 'rocky' && v.regime) {
      const regime = v.regime as PlanetRegime;
      return standing ? { kind: 'rockyStand', regime, land: v.land } : { kind: 'rockySpace', regime };
    }
    if (v.view === 'gas_giant' || v.view === 'white_dwarf' || v.view === 'brown_dwarf') return { kind: 'compact', view: v.view };
    if (v.view === 'sun') return { kind: 'sun' };
    return null;
  };
  const out: PrewarmItem[] = [];
  const seen = new Set<string>();
  for (let t = 0; t <= 3; t++) {
    for (const b of bodies) {
      if (tier(b) !== t) continue;
      for (const it of [itemOf(b.space, false), itemOf(b.stand, true)]) {
        if (!it) continue;
        const key = JSON.stringify(it);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(it);
      }
    }
  }
  return out;
}

/**
 * standing：その天体に立っているか。ガス惑星に立つあいだ（ADR 0058）は雲頂を地面として岩石の描画（区分 gas・ice）で描く。
 * 外から見るときは今までどおり compact-objects のガス惑星のシェーダー
 */
export function closeKindOf(spec: BodySpec, standing = false): CloseKind | null {
  if (spec.class === 'star') return standing || isSunLike(spec) ? 'sun' : null;
  if (spec.class === 'white_dwarf') return 'white_dwarf';
  if (spec.class === 'brown_dwarf') return 'brown_dwarf';
  if (spec.class === 'planet') return spec.mass >= GAS_GIANT_MIN_MASS && !standing ? 'gas_giant' : 'rocky';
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

/**
 * どの天体を近接描画するか（なければ null）。prevId は前のフレームで選んでいた天体、focusId は注視している天体。
 * zoom は距離 / 半径に掛ける係数（望遠鏡、scopeCloseZoom）：画面でふだんの 30 倍の距離と同じ大きさに見えるなら近接描画にする
 */
export function chooseCloseBody(
  bodies: readonly CloseCandidate[],
  camPos: Float64Vec3,
  prevId: number | null,
  focusId: number | null = null,
  zoom = 1,
): number | null {
  let best: { id: number; k: number } | null = null;
  let prev: { id: number; k: number } | null = null;
  let focused: { id: number; k: number } | null = null;
  for (const b of bodies) {
    if (!(b.radius > 0)) continue;
    const k = (Math.hypot(camPos[0] - b.pos[0], camPos[1] - b.pos[1], camPos[2] - b.pos[2]) / b.radius) * zoom;
    if (!best || k < best.k) best = { id: b.id, k };
    if (b.id === prevId) prev = { id: b.id, k };
    if (focusId !== null && b.id === focusId) focused = { id: b.id, k };
  }
  if (!best) return null;
  // 注視中の天体に寄っているとき（木星のすぐそばのイオ等）は、親惑星に負けないよう注視天体を優先
  if (focused && focused.k <= CLOSE_ENTER_RADII) return focused.id;
  if (prev && prev.k <= CLOSE_LEAVE_RADII) return best.k <= CLOSE_ENTER_RADII && best.k < 0.85 * prev.k ? best.id : prev.id;
  return best.k <= CLOSE_ENTER_RADII ? best.id : null;
}

export interface CloseAuroraParams {
  strength: number;
  tiltDeg: number;
  palette: number;
  mode: number;
  offset: [number, number, number];
  customField: boolean;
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
  /** 環の一般化パラメータ [内径比, 外径比, 光学的厚さ倍率, 氷の割合] */
  ringParams: [number, number, number, number];
  /** 一般化された大気パラメータ（comp 0..5, pressure, haze） */
  atmo: { comp: number; pressure: number; haze: number } | null;
  /** 惑星・衛星の磁場・オーロラ設定 */
  aurora: CloseAuroraParams;
  /** シェーダーの表示時間 [s]。ガス惑星は世界の秒 / 1200、白色矮星・褐色矮星は null（実時間の演出 [ILLUSTRATIVE]） */
  displayTime: number | null;
  /** 自転軸（慣性系、単位ベクトル）。惑星は (0, cos ε, −sin ε)（黄道 J2000 の座標系で、地球の ε で天の北極、ADR 0028）、ほかは +y */
  spinAxis: [number, number, number];
  /** 実際の地図を貼る惑星（ADR 0050）。null は作った模様 */
  map: PlanetMap | null;
  /** 見分けられる衛星（ADR 0051・0058）：空に見えるときのアルベドと色 */
  known: KnownMoon | null;
  /** 氷惑星（天王星型、ADR 0058）：ガス惑星のうち ICE_GIANT_MAX_EARTH_MASSES 未満 */
  ice: boolean;
  /** 衛星の地表の見た目（ADR 0058）。岩石の描画だけ */
  look: MoonLook | null;
  /** 岩石惑星だけ：気候の区分、自転角 [rad]（世界の時刻の実際の自転）、恒星の有効温度 [K]、希釈係数 S S₀ / (σ T⋆⁴) */
  /** earth：地球の実際の地表の画像（NASA Blue Marble）を貼るか（isEarthLike）。nucleus：彗星の核（暗い地表、ADR 0037） */
  rocky?: { climate: PlanetClimate; spin: number; starTeffK: number; dilution: number; sunAngularRadius: number; earth: boolean; nucleus: boolean; moon: boolean };
}

/** 岩石惑星を照らす光：放射照度（地球 = 1）と、いちばん明るく照らす恒星の有効温度 [K] */
export interface PlanetLight {
  insolation: number;
  /** それまでに受けたいちばん強い放射照度（地球 = 1、ADR 0085）。省略時は insolation */
  peakInsolation?: number;
  starTeffK: number;
  /** その恒星の円盤の見かけの半径 [rad]（省略時は 1 au から見た太陽） */
  starAngularRadius?: number;
}

const SOLAR_CONSTANT = 1361;
/** 1 au から見た太陽の見かけの半径 [rad]（R☉ / 1 au） */
const SUN_ANGULAR_RADIUS_1AU = 6.957e8 / 1.495978707e11;
const SIGMA = 5.670374419e-8;

export function defaultPlanetAurora(spec: BodySpec, d: DerivedBody = deriveBody(spec)): CloseAuroraParams {
  return defaultAurora(spec, d, planetMapOf(spec, d), null, knownMoonOf(spec, d));
}

function defaultAurora(spec: BodySpec, d: DerivedBody, map: PlanetMap | null, regime: string | null, known: KnownMoon | null = null): CloseAuroraParams {
  if (spec.class !== 'planet') {
    return { strength: 0, tiltDeg: 9.2, palette: AURORA_PALETTE_CODE.earth, mode: AURORA_MODE_CODE.dipole, offset: [0, 0, 0], customField: false };
  }
  let strength = 0;
  let tiltDeg = 10;
  let palette: number = regime === 'thin' || regime === 'runaway' ? AURORA_PALETTE_CODE.co2 : isGasGiant(spec) ? AURORA_PALETTE_CODE.hydrogen : AURORA_PALETTE_CODE.earth;
  let mode: number = AURORA_MODE_CODE.dipole;
  let offset: [number, number, number] = [0, 0, 0];
  if (map === 'jupiter') {
    strength = 6;
    tiltDeg = 9.6;
    palette = AURORA_PALETTE_CODE.hydrogen;
  } else if (map === 'saturn') {
    strength = 4;
    tiltDeg = 0.5;
    palette = AURORA_PALETTE_CODE.hydrogen;
  } else if (map === 'uranus') {
    strength = 3.5;
    tiltDeg = 59;
    palette = AURORA_PALETTE_CODE.iceGiant;
    mode = AURORA_MODE_CODE.offset;
    offset = [0.12, -0.28, 0.08];
  } else if (map === 'neptune') {
    strength = 3.2;
    tiltDeg = 47;
    palette = AURORA_PALETTE_CODE.iceGiant;
    mode = AURORA_MODE_CODE.offset;
    offset = [0.28, -0.36, 0.24];
  } else if (isGasGiant(spec)) {
    const ice = isIceGiant(d);
    strength = 3;
    tiltDeg = ice ? 45 : 10;
    palette = ice ? AURORA_PALETTE_CODE.iceGiant : AURORA_PALETTE_CODE.hydrogen;
    mode = ice ? AURORA_MODE_CODE.offset : AURORA_MODE_CODE.dipole;
    if (ice) offset = [0.18, -0.3, 0.12];
  } else if (map === 'mars') {
    strength = 2.4;
    tiltDeg = 0;
    palette = AURORA_PALETTE_CODE.co2;
    mode = AURORA_MODE_CODE.crustal;
  } else if (regime === 'runaway' || /^venus$/i.test(spec.name ?? '')) {
    strength = 2.2;
    tiltDeg = 0;
    palette = AURORA_PALETTE_CODE.co2;
    mode = AURORA_MODE_CODE.diffuse;
  } else if (known === 'ganymede') {
    strength = 3.0;
    tiltDeg = 10;
    palette = AURORA_PALETTE_CODE.earth;
    mode = AURORA_MODE_CODE.dipole;
  } else if (known === 'europa') {
    strength = 1.8;
    tiltDeg = 10;
    palette = AURORA_PALETTE_CODE.earth;
    mode = AURORA_MODE_CODE.diffuse;
  } else if (known === 'io') {
    strength = 3.4;
    tiltDeg = 10;
    palette = AURORA_PALETTE_CODE.volcanic;
    mode = AURORA_MODE_CODE.diffuse;
  } else if (spec.name === 'Earth' || (Math.abs(d.mass / EARTH_MASS - 1) < 0.05 && Math.abs(d.radius / EARTH_RADIUS - 1) < 0.05 && regime === 'temperate')) {
    strength = 2;
    tiltDeg = 9.2;
    palette = AURORA_PALETTE_CODE.earth;
  }
  const comp = spec.atmoComp ?? 0;
  if (comp === 1) palette = AURORA_PALETTE_CODE.earth;
  else if (comp === 2 || comp === 5) palette = AURORA_PALETTE_CODE.co2;
  else if (comp === 3) palette = AURORA_PALETTE_CODE.hydrogen;
  else if (comp === 4) palette = AURORA_PALETTE_CODE.iceGiant;

  const userMode = spec.magMode ?? 0;
  if (userMode >= 1 && userMode <= 4) {
    mode = userMode - 1;
    if (mode === AURORA_MODE_CODE.offset && offset[0] === 0 && offset[1] === 0 && offset[2] === 0) {
      offset = [0.18, -0.3, 0.12];
    } else if (mode !== AURORA_MODE_CODE.offset) {
      offset = [0, 0, 0];
    }
  }

  const customField = spec.magField !== undefined;
  return {
    strength: customField ? spec.magField! : strength,
    tiltDeg: spec.magTiltDeg !== undefined ? spec.magTiltDeg : tiltDeg,
    palette,
    mode,
    offset,
    customField,
  };
}

/** compact-objects のシェーダーに渡す値。worldSeconds は世界の時刻 [s] */
export function closeViewParams(spec: BodySpec, d: DerivedBody, worldSeconds: number, light?: PlanetLight, standing = false): CloseViewParams {
  const view = closeKindOf(spec, standing) ?? 'white_dwarf';
  const map = planetMapOf(spec, d);
  const atmoCfg =
    spec.class === 'planet'
      ? {
          comp: spec.atmoComp ?? 0,
          pressure: spec.atmoPressure ?? 1,
          haze: spec.atmoHaze ?? 1,
        }
      : null;
  const out: CloseViewParams = {
    view,
    tempK: d.teffK ?? 0,
    earthScale: EARTH_RADIUS / d.radius,
    oblate: 1,
    spinRate: 0,
    ringOmega1: 0,
    ring: hasRing(spec),
    ringParams: planetRingParams(spec),
    atmo: atmoCfg && atmoCfg.pressure === 0 && !isGasGiant(spec) ? null : atmoCfg,
    known: knownMoonOf(spec, d),
    aurora: defaultAurora(spec, d, map, null, knownMoonOf(spec, d)),
    displayTime: null,
    spinAxis: [0, 1, 0],
    map,
    ice: isGasGiant(spec) && isIceGiant(d),
    look: null,
  };
  if (spec.class === 'planet' && spec.obliquityDeg !== 0) out.spinAxis = spinAxisOf(spec.obliquityDeg, spec.poleLonDeg);
  if (view === 'rocky' && (spec.class === 'planet' || spec.class === 'comet')) {
    const s = light?.insolation ?? 0;
    const starTeffK = light?.starTeffK ?? 5772;
    const nucleus = spec.class === 'comet';
    const periodS = Math.max(nucleus ? COMET_NUCLEUS_ROTATION_H : spec.rotationHours, 1e-6) * 3600;
    const phase0 = nucleus ? 0 : (spec.spinPhaseDeg * Math.PI) / 180;
    const baseClimate = planetClimate(d.mass / EARTH_MASS, d.radius / KM, s, light?.peakInsolation ?? s);
    let climate = baseClimate;
    if (!nucleus && spec.class === 'planet') {
      if (spec.atmoPressure === 0 && !isGasGiant(spec)) {
        climate = { ...climate, regime: 'airless' };
      } else if (baseClimate.regime === 'airless' && ((spec.atmoPressure ?? 0) > 0 || (spec.atmoComp ?? 0) > 0)) {
        climate = { ...climate, regime: 'thin' };
      }
    }
    out.rocky = {
      climate,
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
    // 衛星（ADR 0058）：表の区分（大気の有無）と地表の見た目
    if (!nucleus && out.known) {
      const m = moonById(out.known);
      const forcedAtmo = spec.class === 'planet' && ((spec.atmoPressure ?? 0) > 0 || (spec.atmoComp ?? 0) > 0);
      const forcedAirless = spec.class === 'planet' && spec.atmoPressure === 0;
      const reg = forcedAirless ? 'airless' : m.regime === 'airless' && forcedAtmo ? 'thin' : m.regime;
      out.rocky.climate = { ...out.rocky.climate, regime: reg };
      out.look = m.look;
    } else if (!nucleus && spec.name && SMALL_BODY_LOOKS[spec.name]) {
      // 準惑星・小惑星：近接描画でも固有の色・模様と大気なしの描画を保つ（薄い大気や汎用灰色のままにしない）
      const forcedAtmo = spec.class === 'planet' && ((spec.atmoPressure ?? 0) > 0 || (spec.atmoComp ?? 0) > 0);
      out.rocky.climate = { ...out.rocky.climate, regime: forcedAtmo ? 'thin' : 'airless' };
      out.look = SMALL_BODY_LOOKS[spec.name].look;
    }
    // ガス惑星に立つ（ADR 0058）：雲頂（1 bar）を地面とする区分。氷惑星はメタンの大気
    if (isGasGiant(spec)) {
      out.rocky.climate = { ...out.rocky.climate, regime: out.ice ? 'ice' : 'gas', lava: false };
    }
    out.rocky.earth = !nucleus && isEarthLike(d, baseClimate);
    out.rocky.moon = !nucleus && isMoonLike(d, baseClimate);
    out.aurora = defaultAurora(spec, d, map, out.rocky.climate.regime, out.known);
    if (out.rocky.climate.regime === 'airless') out.atmo = null;
    // 大気を失う途中（ADR 0085）：区分（シェーダー）は保ったまま気圧の倍率を下げる。大気の表（LUT）を作り直す回数を抑えるため 1/32 刻み。
    // 気圧・組成をはっきり決めた惑星とガス惑星は減らさない
    const autoAtmo = spec.class === 'planet' && spec.atmoPressure === undefined && (spec.atmoComp ?? 0) === 0 && !isGasGiant(spec);
    const frac = out.rocky.climate.atmosphereFraction;
    if (out.atmo && autoAtmo && frac < 1) {
      out.atmo = { ...out.atmo, pressure: out.atmo.pressure * Math.max(AIRLESS_FRACTION, Math.round(frac * 32) / 32) };
    }
    return out;
  }
  if (spec.class === 'planet') {
    const periodS = spec.rotationHours * 3600;
    const rM = (d.radius / KM) * 1000;
    out.oblate = 1 - spec.flattening;
    out.spinRate = (2 * Math.PI * GAS_GIANT_TIME_SCALE) / periodS;
    out.ringOmega1 = Math.sqrt((GM_SUN_SI * d.mass) / rM ** 3) * GAS_GIANT_TIME_SCALE;
    out.ring = hasRing(spec);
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

/**
 * 立てる天体・視点の種類：太陽に似た恒星の光球（ADR 0025）、岩石惑星・彗星の核の地表（ADR 0027 V4・0037）・
 * ガス惑星の雲頂（ADR 0058、岩石の描画で描く）、または探査機からの視点。ほかは null
 */
export function standKindOf(spec: BodySpec): 'sun' | 'rocky' | 'probe' | null {
  if (spec.class === 'star') return 'sun';
  if (spec.class === 'probe') return 'probe';
  return closeKindOf(spec, true) === 'rocky' ? 'rocky' : null;
}

/** 目の高さ（惑星の半径の単位）。altitudeM は地表からの高度 [m] */
export function rockyEyeHeight(d: DerivedBody, altitudeM: number = ROCKY_EYE_M): number {
  return altitudeM / ((d.radius / KM) * 1000);
}

/**
 * 望遠鏡で近接描画に切り替える係数（ユーザーの要望 2026-12-19「望遠鏡で覗く時は近距離と同じ見え方に」）。
 * 見かけの半径は R/d に比例し、画面の画素数は tan(視野/2) に反比例するので、ふだんの視野 normalFovDeg で d/R に見える大きさは
 * 望遠鏡の視野 scopeFovDeg では d/R × (tan(scope/2) / tan(normal/2)) の距離と同じ。1 を超えない（広い視野で切り替えを遠ざけない）
 */
export function scopeCloseZoom(scopeFovDeg: number, normalFovDeg: number): number {
  const t = Math.tan((scopeFovDeg * Math.PI) / 360) / Math.tan((normalFovDeg * Math.PI) / 360);
  return Number.isFinite(t) && t > 0 ? Math.min(1, t) : 1;
}

/** 天体（中心 pos・半径 radius）が、カメラ camPos から向き fwd（単位ベクトル）の半角 halfAngle [rad] の円錐に少しでも入るか */
export function inViewCone(camPos: Float64Vec3, fwd: readonly [number, number, number], pos: Float64Vec3, radius: number, halfAngle: number): boolean {
  const dx = pos[0] - camPos[0];
  const dy = pos[1] - camPos[1];
  const dz = pos[2] - camPos[2];
  const d = Math.hypot(dx, dy, dz);
  if (d <= radius) return true;
  const c = Math.max(-1, Math.min(1, (dx * fwd[0] + dy * fwd[1] + dz * fwd[2]) / d));
  return Math.acos(c) <= halfAngle + Math.asin(radius / d);
}

/** 近接描画のカメラのふだんの far（天体の半径の単位、compact-objects と同じ）と全天の球の半径 */
export const CLOSE_CAMERA_FAR = 200;
const CLOSE_DOME_RADIUS = 50;

/**
 * 近接描画のカメラの near・far と全天の球の倍率（望遠鏡で遠くから見るとき、ユーザーの要望 2026-12-19）。
 * dist はカメラから天体の中心までの距離、bound は描くもの（大気の殻・環）を囲む半径（どちらも天体の半径の単位）。
 * ふだんの距離（far の 9 割に収まる）では今までどおり。遠くでは天体のまわりだけを near・far で挟み（深さの精度）、
 * 全天の球をその間（幾何平均）へ広げる（球の頂点はカメラからの向きなので、広げても見え方は同じ）
 */
export function closeCameraRange(dist: number, bound: number, baseNear: number): { near: number; far: number; domeScale: number } {
  if (!(dist + bound > CLOSE_CAMERA_FAR * 0.9)) return { near: baseNear, far: CLOSE_CAMERA_FAR, domeScale: 1 };
  const near = Math.max(baseNear, (dist - bound) * 0.5);
  const far = dist + 2 * bound;
  return { near, far, domeScale: Math.max(1, Math.sqrt(near * far) / CLOSE_DOME_RADIUS) };
}

/**
 * 近接描画を「ふだんの描画の上に重ねる」か（ADR 0092、追記 2）。重ねるときは背景の星・天の川・ほかの天体を画面の解像度で描き、
 * 近接描画の全天のキューブマップ（0.18〜0.35°/画素）を使わない。キューブマップに焼いたほかの天体は画面で数画素の四角に引き伸ばされ、
 * 光のにじみで四角い光に見えた（ユーザーの指摘 2026-12-19）。地表に立つとき（空のシェーダーが天体を描く）・恒星の近接描画・
 * 書き出し（撮影の帯に分けた描画）は今までどおりキューブマップの背景
 */
export function closeOverlayWanted(o: { standing: boolean; kind: CloseKind | string | null; capture: boolean }): boolean {
  return !o.standing && !o.capture && o.kind !== null && o.kind !== 'sun';
}
