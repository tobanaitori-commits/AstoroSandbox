/**
 * kerr-bh の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：G = c = M = 1（ADR 0006）。半径・距離は r_g = GM/c²、スピンは無次元 χ ∈ [0, 0.998]。
 * プリセットは JSON（src/data/presets/kerr-bh.json）で定義し、ここで検証してから使う（不正な値は例外）。
 */
import presetsJson from '../../data/presets/kerr-bh.json';
import type { PresetConfig } from '../../core/types';
import { KERR_SPIN_MAX, clampSpin, iscoRadius } from '../../physics/kerr';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, MASSES, TONE_MAPS, type MassPreset, type RadiusRange } from '../bh-showcase/params';

/** zamo：局所非回転観測者（カメラで位置を操作）／ prograde：赤道面の順行円軌道（半径スライダー） */
export type KerrObserverMode = 'zamo' | 'prograde';
export const KERR_OBSERVER_MODES: readonly KerrObserverMode[] = ['zamo', 'prograde'];
/** 再生速度 [r_g/c（座標時）/ 実時間 s]（演出値。HUD に倍率を表示）。sandbox のプリセットの手動の速さもこれから決める */
export const SIM_SPEED: Record<KerrObserverMode, number> = { zamo: 4, prograde: 1.5 };

export type KerrPresetId = 'high-spin-shadow' | 'relativistic-jet' | 'extreme-time-dilation';
export const KERR_PRESET_IDS: readonly KerrPresetId[] = ['high-spin-shadow', 'relativistic-jet', 'extreme-time-dilation'];

export const SPIN_DEFAULT = KERR_SPIN_MAX;
/** 円盤の傾斜角 [deg] */
export const TILT_RANGE = { min: 0, max: 25, default: 0 } as const;
/** ZAMO のカメラ距離 [r_g]（下限 3 は全スピンで地平面の外） */
export const CAMERA_DISTANCE_RANGE = { min: 3, max: 200, default: 30 } as const;
/** 視野角 [deg] */
export const FOV_RANGE = { min: 20, max: 120 } as const;
export const ORBIT_RADIUS_MAX = 30;
/** 順行軌道の下限 = ISCO × この係数 */
export const ORBIT_ISCO_MARGIN = 1.01;

export function orbitRadiusRange(chi: number): RadiusRange {
  const min = iscoRadius(clampSpin(chi)) * ORBIT_ISCO_MARGIN;
  return { min, max: ORBIT_RADIUS_MAX, default: Math.max(min, 1.3) };
}

export function clampOrbitRadius(chi: number, r: number): number {
  const range = orbitRadiusRange(chi);
  if (!Number.isFinite(r)) return range.default;
  return Math.min(range.max, Math.max(range.min, r));
}

export function clampTiltDeg(t: number): number {
  if (!Number.isFinite(t)) return TILT_RANGE.default;
  return Math.min(TILT_RANGE.max, Math.max(TILT_RANGE.min, t));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface KerrPresetParams {
  observer: KerrObserverMode;
  spin: number;
  tiltDeg: number;
  jet: boolean;
  disk: boolean;
  mass: MassPreset;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  /** 順行軌道の半径 [r_g] */
  orbitRadius?: number;
  /** カメラ（ZAMO：距離 [r_g]・仰角・方位角／順行：視線の仰角・方位角） */
  cameraDistance?: number;
  elevationDeg?: number;
  yawDeg?: number;
  fovDeg?: number;
}

export interface KerrPreset {
  id: KerrPresetId;
  titleKey: string;
  descKey: string;
  params: KerrPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid kerr-bh preset JSON: ${msg}`);
}

export function parseKerrPresets(json: unknown): { defaultPreset: KerrPresetId; presets: KerrPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'kerr-bh') fail('experiment must be "kerr-bh"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: KerrPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(KERR_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    if (!isOneOf(KERR_OBSERVER_MODES, pr.observer)) fail(`presets[${i}].params.observer`);
    if (!isOneOf(MASSES, pr.mass)) fail(`presets[${i}].params.mass`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.jet !== 'boolean' || typeof pr.disk !== 'boolean') fail(`presets[${i}].params jet/disk`);
    const spin = num('spin', 0, KERR_SPIN_MAX);
    const params: KerrPresetParams = {
      observer: pr.observer,
      spin,
      tiltDeg: num('tiltDeg', TILT_RANGE.min, TILT_RANGE.max),
      jet: pr.jet,
      disk: pr.disk,
      mass: pr.mass,
      band: pr.band,
      toneMapping: pr.toneMapping,
    };
    if (pr.observer === 'prograde') {
      const range = orbitRadiusRange(spin);
      params.orbitRadius = num('orbitRadius', range.min, range.max);
    }
    if (pr.cameraDistance !== undefined) params.cameraDistance = num('cameraDistance', CAMERA_DISTANCE_RANGE.min, CAMERA_DISTANCE_RANGE.max);
    if (pr.elevationDeg !== undefined) params.elevationDeg = num('elevationDeg', -89, 89);
    if (pr.yawDeg !== undefined) params.yawDeg = num('yawDeg', -180, 180);
    if (pr.fovDeg !== undefined) params.fovDeg = num('fovDeg', FOV_RANGE.min, FOV_RANGE.max);
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(KERR_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseKerrPresets(presetsJson);
export const KERR_PRESETS: readonly KerrPreset[] = PARSED.presets;
export const DEFAULT_KERR_PRESET_ID: KerrPresetId = PARSED.defaultPreset;

export function kerrPresetById(id: string): KerrPreset | undefined {
  return KERR_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー。観測者モードは 'view'） */
export function kerrPresetToConfig(p: KerrPreset): PresetConfig {
  const { observer, orbitRadius, cameraDistance, elevationDeg, yawDeg, fovDeg, ...rest } = p.params;
  const c: Record<string, string | number | boolean> = { preset: p.id, view: observer, ...rest };
  const optional = { orbitRadius, cameraDistance, elevationDeg, yawDeg, fovDeg };
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) c[k] = v;
  return c;
}

/** 降着円盤の外縁 [r_g]（内縁は ISCO）。sandbox のカーの BH の円盤も同じ値（ADR 0021 §5） */
export const KERR_DISK_OUTER = 17;
/** 表示用の円盤最高温度 [K]（演出値 [ILLUSTRATIVE]） */
export const DISK_DISPLAY_TEMP = 10000;
/** 歳差の代表半径 [r_g]：Ω_p = Ω_LT(r_p) = 2χ/r_p³（見える速さになるよう選んだ値） */
export const PRECESSION_RADIUS = 4;
/** ジェットの速さ β = v/c と描画する長さ [r_g] */
export const JET_BETA = 0.9;
export const JET_LENGTH = 40;
/** χ = 1 でのジェット放射係数（演出値） */
export const JET_EMISSION = 5;
