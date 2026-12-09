/**
 * comet-showcase の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：太陽距離 [AU]、β = F_rad/F_grav（無次元）、SL9 の引張強度 [Pa]、突入体の強度 [MPa]、突入角 [deg]。
 * カメラ距離は earth_comet が地球半径、sl9 が木星半径、chelyabinsk が 10 km を 1 とし、surface_comet は視野角 [deg]。
 * プリセットは JSON（src/data/presets/comet-showcase.json）で定義し、ここで検証してから使う（不正な値は例外）。
 */
import presetsJson from '../../data/presets/comet-showcase.json';
import type { PresetConfig } from '../../core/types';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

export type CometViewId = 'earth_comet' | 'surface_comet' | 'sl9' | 'chelyabinsk';
export const COMET_VIEWS: readonly CometViewId[] = ['earth_comet', 'surface_comet', 'sl9', 'chelyabinsk'];

export type CometPresetId = 'earth-orbit-comet' | 'surface-comet-tail' | 'sl9-tidal-breakup' | 'chelyabinsk-airburst';
export const COMET_PRESET_IDS: readonly CometPresetId[] = [
  'earth-orbit-comet',
  'surface-comet-tail',
  'sl9-tidal-breakup',
  'chelyabinsk-airburst',
];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

export const DUST_BETA_RANGE: NumberRange = { min: 0.05, max: 0.8, default: 0.4 };
export const SUN_DISTANCE_RANGE: NumberRange = { min: 0.5, max: 3, default: 1 };
export const SL9_STRENGTH_RANGE: NumberRange = { min: 5, max: 1000, default: 30 };
export const CH_ANGLE_RANGE: NumberRange = { min: 5, max: 80, default: 18.3 };
export const CH_STRENGTH_RANGE: NumberRange = { min: 0.2, max: 300, default: 1.5 };
export const DISTANCE_RANGES: Record<CometViewId, NumberRange> = {
  earth_comet: { min: 2, max: 14, default: 5 },
  surface_comet: { min: 30, max: 100, default: 75 },
  sl9: { min: 3, max: 24, default: 9 },
  chelyabinsk: { min: 6, max: 80, default: 24 },
};

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface CometPresetParams {
  view: CometViewId;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  betaDust: number;
  sunDistanceAu: number;
  sl9StrengthPa: number;
  rocheGuide: boolean;
  entryAngleDeg: number;
  strengthMPa: number;
  autoTimeScale: boolean;
  cameraDistance: number;
  elevationDeg: number;
  yawDeg: number;
}

export interface CometPreset {
  id: CometPresetId;
  titleKey: string;
  descKey: string;
  params: CometPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid comet-showcase preset JSON: ${msg}`);
}

export function parseCometPresets(json: unknown): { defaultPreset: CometPresetId; presets: CometPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'comet-showcase') fail('experiment must be "comet-showcase"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: CometPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(COMET_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    const inRange = (key: string, r: NumberRange) => num(key, r.min, r.max);
    const bool = (key: string): boolean => {
      const v = pr[key];
      if (typeof v !== 'boolean') fail(`presets[${i}].params.${key}`);
      return v;
    };
    const view = pr.view;
    if (!isOneOf(COMET_VIEWS, view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    const params: CometPresetParams = {
      view,
      band: pr.band,
      toneMapping: pr.toneMapping,
      betaDust: inRange('betaDust', DUST_BETA_RANGE),
      sunDistanceAu: inRange('sunDistanceAu', SUN_DISTANCE_RANGE),
      sl9StrengthPa: inRange('sl9StrengthPa', SL9_STRENGTH_RANGE),
      rocheGuide: bool('rocheGuide'),
      entryAngleDeg: inRange('entryAngleDeg', CH_ANGLE_RANGE),
      strengthMPa: inRange('strengthMPa', CH_STRENGTH_RANGE),
      autoTimeScale: bool('autoTimeScale'),
      cameraDistance: inRange('cameraDistance', DISTANCE_RANGES[view]),
      elevationDeg: num('elevationDeg', -89, 89),
      yawDeg: num('yawDeg', -180, 180),
    };
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(COMET_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseCometPresets(presetsJson);
export const COMET_PRESETS: readonly CometPreset[] = PARSED.presets;
export const DEFAULT_COMET_PRESET_ID: CometPresetId = PARSED.defaultPreset;

export function cometPresetById(id: string): CometPreset | undefined {
  return COMET_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function cometPresetToConfig(p: CometPreset): PresetConfig {
  return { preset: p.id, ...p.params };
}
