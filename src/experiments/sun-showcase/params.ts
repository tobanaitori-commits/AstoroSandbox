/**
 * sun-showcase の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：長さは R_sun = 695,700 km、角度は度（JSON）／ラジアン（カメラリグ）。
 * プリセットは JSON（src/data/presets/sun-showcase.json）で定義し、ここで検証してから使う（不正な値は例外）。
 */
import presetsJson from '../../data/presets/sun-showcase.json';
import type { PresetConfig } from '../../core/types';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import type { QualityPreset } from '../../core/types';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

/** overview：俯瞰／photosphere：光球の上に立つ一人称／interior：切欠き断面 */
export type SunViewMode = 'overview' | 'photosphere' | 'interior';
export const SUN_VIEWS: readonly SunViewMode[] = ['overview', 'photosphere', 'interior'];

export type SunPresetId = 'solar-overview' | 'photosphere-halpha' | 'solar-interior-walk';
export const SUN_PRESET_IDS: readonly SunPresetId[] = ['solar-overview', 'photosphere-halpha', 'solar-interior-walk'];

/** 深さプローブの半径 [R_sun] */
export const PROBE_RANGE = { min: 0, max: 1, default: 0.5 } as const;
/** 俯瞰・断面のカメラ距離 [R_sun] */
export const OVERVIEW_DISTANCE_RANGE = { min: 1.5, max: 15, default: 3.8 } as const;
export const INTERIOR_DISTANCE_RANGE = { min: 2, max: 10, default: 3.6 } as const;
/** 光球視点の視野角 [deg] */
export const SUN_FOV_RANGE = { min: 30, max: 100, default: 75 } as const;

export function clampProbeRadius(r: number): number {
  if (!Number.isFinite(r)) return PROBE_RANGE.default;
  return Math.min(PROBE_RANGE.max, Math.max(PROBE_RANGE.min, r));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface SunPresetParams {
  view: SunViewMode;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  spots: boolean;
  corona: boolean;
  probeRadius: number;
  cameraDistance?: number;
  elevationDeg?: number;
  yawDeg?: number;
  fovDeg?: number;
}

export interface SunPreset {
  id: SunPresetId;
  titleKey: string;
  descKey: string;
  params: SunPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid sun-showcase preset JSON: ${msg}`);
}

export function parseSunPresets(json: unknown): { defaultPreset: SunPresetId; presets: SunPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'sun-showcase') fail('experiment must be "sun-showcase"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: SunPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(SUN_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    if (!isOneOf(SUN_VIEWS, pr.view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.spots !== 'boolean' || typeof pr.corona !== 'boolean') fail(`presets[${i}].params spots/corona`);
    const params: SunPresetParams = {
      view: pr.view,
      band: pr.band,
      toneMapping: pr.toneMapping,
      spots: pr.spots,
      corona: pr.corona,
      probeRadius: num('probeRadius', PROBE_RANGE.min, PROBE_RANGE.max),
    };
    const range = pr.view === 'interior' ? INTERIOR_DISTANCE_RANGE : OVERVIEW_DISTANCE_RANGE;
    if (pr.cameraDistance !== undefined) params.cameraDistance = num('cameraDistance', range.min, range.max);
    if (pr.elevationDeg !== undefined) params.elevationDeg = num('elevationDeg', -89, 89);
    if (pr.yawDeg !== undefined) params.yawDeg = num('yawDeg', -180, 180);
    if (pr.fovDeg !== undefined) params.fovDeg = num('fovDeg', SUN_FOV_RANGE.min, SUN_FOV_RANGE.max);
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(SUN_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseSunPresets(presetsJson);
export const SUN_PRESETS: readonly SunPreset[] = PARSED.presets;
export const DEFAULT_SUN_PRESET_ID: SunPresetId = PARSED.defaultPreset;

export function sunPresetById(id: string): SunPreset | undefined {
  return SUN_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function sunPresetToConfig(p: SunPreset): PresetConfig {
  const c: Record<string, string | number | boolean> = { preset: p.id };
  for (const [k, v] of Object.entries(p.params)) if (v !== undefined) c[k] = v;
  return c;
}

// ── 表示の定数（sun-showcase と sandbox の太陽の近接描画で共有、ADR 0025）──

/** 俯瞰・断面の視野角 [deg]（縦長の画面では水平方向がこの値になるよう広げる） */
export const ORBIT_FOV_DEG = 40;
/** 模様の自転の角速度 [rad/表示秒]（演出） */
export const ROTATION_RATE = 0.008;
export const WALK_BASE_SEED = 1905;
/** 表示用の歩幅 [R_sun]（実際の平均自由行程の約 10¹¹〜10¹² 倍の誇張） */
export const WALK_STEP_R = 0.05;
export const WALK_MAX_STEPS = 6000;
export const WALK_STEPS_PER_SEC = 40;
export interface SunQuality {
  spicules: number;
  prominenceSteps: number;
}
export const QUALITY: Record<QualityPreset, SunQuality> = {
  low: { spicules: 3000, prominenceSteps: 28 },
  medium: { spicules: 3500, prominenceSteps: 40 },
  high: { spicules: 4500, prominenceSteps: 56 },
  ultra: { spicules: 5000, prominenceSteps: 80 },
};
export const OFFLINE_QUALITY: SunQuality = { spicules: 5000, prominenceSteps: 112 };

/** 波長ごとの露出（sandbox の太陽の近接描画と共有、ADR 0025 §2.3） */
export const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 0.8, 'h-alpha': 1.05, uv: 1.0, xray: 1.0, ir: 0.9 };
