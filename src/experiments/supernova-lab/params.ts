/**
 * supernova-lab の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：sheetDistanceLy = 光エコーの最初のダスト層までの距離 [ly]。時刻は秒。
 * カメラ距離の単位は sn1987a が赤道リングの半径（0.65 ly）、type_ia が表示単位（連星の間隔 = 3）、light_echo が ly。
 * プリセットは JSON（src/data/presets/supernova-lab.json）で定義し、ここで検証してから使う（不正な値は例外）。
 */
import presetsJson from '../../data/presets/supernova-lab.json';
import type { PresetConfig } from '../../core/types';
import { DAY_S, IA_ACCRETION_DISPLAY_S, SHOCK_BREAKOUT_S, TYPE_IA, YEAR_S, type SupernovaViewId } from '../../physics/supernova';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

export type { SupernovaViewId };
export const SUPERNOVA_VIEWS: readonly SupernovaViewId[] = ['sn1987a', 'type_ia', 'light_echo'];

export type SupernovaPresetId = 'sn1987a-neutrino' | 'type-ia-detonation' | 'light-echo-retarded';
export const SUPERNOVA_PRESET_IDS: readonly SupernovaPresetId[] = ['sn1987a-neutrino', 'type-ia-detonation', 'light-echo-retarded'];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

export const SHEET_DISTANCE_RANGE: NumberRange = { min: 0.5, max: 4, default: 1.5 };
export const DISTANCE_RANGES: Record<SupernovaViewId, NumberRange> = {
  sn1987a: { min: 1.5, max: 30, default: 10 },
  type_ia: { min: 4, max: 60, default: 15 },
  light_echo: { min: 8, max: 90, default: 30 },
};

/** 再生の開始と終了の時刻 [s] */
export const TIME_LIMITS: Record<SupernovaViewId, { start: number; end: number }> = {
  sn1987a: { start: -3, end: 1600 * DAY_S },
  type_ia: { start: -IA_ACCRETION_DISPLAY_S, end: 300 * DAY_S },
  light_echo: { start: -45 * DAY_S, end: 8 * YEAR_S },
};

/** 段階ジャンプの行き先 */
export const SUPERNOVA_STAGES: Record<SupernovaViewId, readonly { id: string; timeSec: number }[]> = {
  sn1987a: [
    { id: 'progenitor', timeSec: TIME_LIMITS.sn1987a.start },
    { id: 'neutrino', timeSec: 0 },
    { id: 'breakout', timeSec: SHOCK_BREAKOUT_S - 120 },
    { id: 'ring', timeSec: 70 * DAY_S },
    { id: 'tail', timeSec: 450 * DAY_S },
  ],
  type_ia: [
    { id: 'accretion', timeSec: TIME_LIMITS.type_ia.start },
    { id: 'detonation', timeSec: -0.5 },
    { id: 'peak', timeSec: TYPE_IA.peakDays * DAY_S },
    { id: 'decline', timeSec: 100 * DAY_S },
  ],
  light_echo: [
    { id: 'waiting', timeSec: TIME_LIMITS.light_echo.start },
    { id: 'firstEcho', timeSec: 0 },
    { id: 'spreading', timeSec: YEAR_S },
  ],
};

/** 手動の時間倍率（画面の 1 秒あたりの秒数）と i18n キーの対応 */
export const MANUAL_SCALES: readonly { id: string; scale: number }[] = [
  { id: 'realtime', scale: 1 },
  { id: 'halfHour', scale: 1800 },
  { id: 'day', scale: DAY_S },
  { id: 'tenDays', scale: 10 * DAY_S },
  { id: 'twoMonths', scale: 60 * DAY_S },
];

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface SupernovaPresetParams {
  view: SupernovaViewId;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  autoTimeScale: boolean;
  sheetDistanceLy: number;
  cameraDistance: number;
  elevationDeg: number;
  yawDeg: number;
}

export interface SupernovaPreset {
  id: SupernovaPresetId;
  titleKey: string;
  descKey: string;
  params: SupernovaPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid supernova-lab preset JSON: ${msg}`);
}

export function parseSupernovaPresets(json: unknown): { defaultPreset: SupernovaPresetId; presets: SupernovaPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'supernova-lab') fail('experiment must be "supernova-lab"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: SupernovaPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(SUPERNOVA_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    const view = pr.view;
    if (!isOneOf(SUPERNOVA_VIEWS, view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.autoTimeScale !== 'boolean') fail(`presets[${i}].params.autoTimeScale`);
    const params: SupernovaPresetParams = {
      view,
      band: pr.band,
      toneMapping: pr.toneMapping,
      autoTimeScale: pr.autoTimeScale,
      sheetDistanceLy: num('sheetDistanceLy', SHEET_DISTANCE_RANGE.min, SHEET_DISTANCE_RANGE.max),
      cameraDistance: num('cameraDistance', DISTANCE_RANGES[view].min, DISTANCE_RANGES[view].max),
      elevationDeg: num('elevationDeg', -89, 89),
      yawDeg: num('yawDeg', -180, 180),
    };
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(SUPERNOVA_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseSupernovaPresets(presetsJson);
export const SUPERNOVA_PRESETS: readonly SupernovaPreset[] = PARSED.presets;
export const DEFAULT_SUPERNOVA_PRESET_ID: SupernovaPresetId = PARSED.defaultPreset;

export function supernovaPresetById(id: string): SupernovaPreset | undefined {
  return SUPERNOVA_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function supernovaPresetToConfig(p: SupernovaPreset): PresetConfig {
  return { preset: p.id, ...p.params };
}
