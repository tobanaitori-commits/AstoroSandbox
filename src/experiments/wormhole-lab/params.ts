/**
 * wormhole-lab の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：
 *   - 空間形状・カメラ：喉の半径 ρ = 1（ℓ は固有動径距離。ℓ > 0 がこちら側 A、ℓ < 0 が向こう側 B）。
 *   - タイムマシン：年・光年（c = 1 ly/yr）。
 * プリセットは JSON（src/data/presets/wormhole-lab.json）で定義し、ここで検証してから使う（不正な値は例外）。
 */
import presetsJson from '../../data/presets/wormhole-lab.json';
import type { PresetConfig } from '../../core/types';
import { WORMHOLE_SHAPES, type WormholeShape } from '../../physics/wormhole';
import { chronologyHorizonYears, type TimeMachineParams } from '../../physics/wormholeTimeMachine';
import type { ToneMappingMode } from '../../render/post/postMath';
import { TONE_MAPS } from '../bh-showcase/params';

/** traverse：喉を眺める・通り抜ける／ time_machine：口 B を往復させて時計をずらす */
export type WormholeViewId = 'traverse' | 'time_machine';
export const WORMHOLE_VIEWS: readonly WormholeViewId[] = ['traverse', 'time_machine'];

export type WormholePresetId = 'ellis-throat' | 'dneg-lensing' | 'long-tunnel' | 'twin-time-machine';
export const WORMHOLE_PRESET_IDS: readonly WormholePresetId[] = ['ellis-throat', 'dneg-lensing', 'long-tunnel', 'twin-time-machine'];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

/** カメラの |ℓ| [ρ]（リグの距離。0 は喉のちょうど中） */
export const CAMERA_ELL_RANGE: NumberRange = { min: 0.02, max: 60, default: 6 };
/** dneg：円筒部の半長 a [ρ] */
export const DNEG_A_RANGE: NumberRange = { min: 0, max: 3, default: 1 };
/** dneg：レンズ幅 M [ρ] */
export const DNEG_M_RANGE: NumberRange = { min: 0.02, max: 1.5, default: 0.3 };
/** タイムマシン：口 B の速さ β */
export const BETA_RANGE: NumberRange = { min: 0.1, max: 0.99, default: 0.8 };
/** タイムマシン：往復の時間 T [yr]（口 A の静止系） */
export const TRIP_RANGE: NumberRange = { min: 1, max: 40, default: 10 };
/** タイムマシン：口の距離 D [ly] */
export const SEPARATION_RANGE: NumberRange = { min: 0.1, max: 10, default: 1 };
/** 視野角 [deg] */
export const WORMHOLE_FOV_DEG = 60;

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

/** 符号付き ℓ のクランプ（|ℓ| を CAMERA_ELL_RANGE に。符号 = 喉のどちら側か） */
export function clampSignedEll(l: number): number {
  if (!Number.isFinite(l)) return CAMERA_ELL_RANGE.default;
  const side = l < 0 ? -1 : 1;
  return side * clampTo(CAMERA_ELL_RANGE, Math.abs(l));
}

// ───────────────────────────── 通り抜け・タイムマシン再生 ─────────────────────────────

/** 通り抜けにかかる画面上の秒数 */
export const TRAVEL_SECONDS = 9;

/** 通り抜けの軌道：u ∈ [0, 1] で ℓ = ℓ0 cos(πu)（始点・終点で止まり、喉で最も速い）。u > 1 は終点 */
export function travelEll(l0: number, u: number): number {
  return l0 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
}

/** タイムマシンの再生にかかる画面上の秒数 */
export const TIME_MACHINE_PLAY_SECONDS = 24;

/** 再生の範囲（口 A の時刻 [yr]）：出発の少し前から、往復の後（地平面を含む）まで */
function playRange(p: TimeMachineParams): { t0: number; t1: number } {
  const t0 = -0.1 * p.tripYears;
  const horizon = chronologyHorizonYears(p);
  const t1 = Math.max(p.tripYears * 1.25, p.tripYears + p.separationLy, horizon !== null ? horizon * 1.1 : 0);
  return { t0, t1 };
}

/** 画面上の経過秒 → 口 A の時刻 [yr]（等速。再生秒を超えたら終点で止まる） */
export function timeMachineYearsAt(p: TimeMachineParams, elapsedS: number): number {
  const { t0, t1 } = playRange(p);
  const u = Math.min(1, Math.max(0, elapsedS / TIME_MACHINE_PLAY_SECONDS));
  return t0 + (t1 - t0) * u;
}

/** 時空図（横 x [ly]・縦 t [yr]）の表示範囲 */
export function spacetimeDiagramExtent(p: TimeMachineParams): { xMin: number; xMax: number; tMin: number; tMax: number } {
  const { t0, t1 } = playRange(p);
  const xFar = p.separationLy + (p.beta * p.tripYears) / 2;
  return { xMin: -0.12 * xFar, xMax: 1.08 * xFar, tMin: t0, tMax: t1 };
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface WormholePresetParams {
  view: WormholeViewId;
  shape: WormholeShape;
  dnegA: number;
  dnegM: number;
  /** 符号付きのカメラ位置 ℓ [ρ] */
  cameraEll: number;
  beta: number;
  tripYears: number;
  separationLy: number;
  grid: boolean;
  toneMapping: ToneMappingMode;
  elevationDeg?: number;
  yawDeg?: number;
}

export interface WormholePreset {
  id: WormholePresetId;
  titleKey: string;
  descKey: string;
  params: WormholePresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid wormhole-lab preset JSON: ${msg}`);
}

export function parseWormholePresets(json: unknown): { defaultPreset: WormholePresetId; presets: WormholePreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'wormhole-lab') fail('experiment must be "wormhole-lab"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: WormholePreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(WORMHOLE_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    const inRange = (key: string, r: NumberRange) => num(key, r.min, r.max);
    if (!isOneOf(WORMHOLE_VIEWS, pr.view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(WORMHOLE_SHAPES, pr.shape)) fail(`presets[${i}].params.shape`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.grid !== 'boolean') fail(`presets[${i}].params.grid`);
    const ell = num('cameraEll', -CAMERA_ELL_RANGE.max, CAMERA_ELL_RANGE.max);
    if (Math.abs(ell) < CAMERA_ELL_RANGE.min) fail(`presets[${i}].params.cameraEll`);
    const params: WormholePresetParams = {
      view: pr.view,
      shape: pr.shape,
      dnegA: inRange('dnegA', DNEG_A_RANGE),
      dnegM: inRange('dnegM', DNEG_M_RANGE),
      cameraEll: ell,
      beta: inRange('beta', BETA_RANGE),
      tripYears: inRange('tripYears', TRIP_RANGE),
      separationLy: inRange('separationLy', SEPARATION_RANGE),
      grid: pr.grid,
      toneMapping: pr.toneMapping,
    };
    if (pr.elevationDeg !== undefined) params.elevationDeg = num('elevationDeg', -89, 89);
    if (pr.yawDeg !== undefined) params.yawDeg = num('yawDeg', -180, 180);
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(WORMHOLE_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseWormholePresets(presetsJson);
export const WORMHOLE_PRESETS: readonly WormholePreset[] = PARSED.presets;
export const DEFAULT_WORMHOLE_PRESET_ID: WormholePresetId = PARSED.defaultPreset;

export function wormholePresetById(id: string): WormholePreset | undefined {
  return WORMHOLE_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function wormholePresetToConfig(p: WormholePreset): PresetConfig {
  const c: Record<string, string | number | boolean> = { preset: p.id };
  for (const [k, v] of Object.entries(p.params)) if (v !== undefined) c[k] = v;
  return c;
}
