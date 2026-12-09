/**
 * compact-objects の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：中性子星の質量 [M☉]・半径 [km]・自転 [Hz]。カメラ距離は各天体の半径（ガス惑星は赤道半径）を 1 とする。
 * プリセットは JSON（src/data/presets/compact-objects.json）で定義し、ここで検証してから使う（不正な値は例外）。
 * パルス音の ON/OFF はプリセット・URL に含めない（常に OFF から始める）。
 */
import presetsJson from '../../data/presets/compact-objects.json';
import type { PresetConfig } from '../../core/types';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

export type CompactBodyId = 'neutron_star' | 'white_dwarf' | 'brown_dwarf' | 'gas_giant';
export const COMPACT_BODIES: readonly CompactBodyId[] = ['neutron_star', 'white_dwarf', 'brown_dwarf', 'gas_giant'];

export type CompactPresetId = 'pulsar-lensing' | 'white-dwarf' | 'brown-dwarf' | 'gas-giant-ring';
export const COMPACT_PRESET_IDS: readonly CompactPresetId[] = ['pulsar-lensing', 'white-dwarf', 'brown-dwarf', 'gas-giant-ring'];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

export const NS_MASS_RANGE: NumberRange = { min: 1.2, max: 2.1, default: 1.4 };
export const NS_RADIUS_RANGE: NumberRange = { min: 10, max: 14, default: 12 };
/** 自転周波数 [Hz]。上限は観測されている最速のパルサー（約 716 Hz） */
export const SPIN_RANGE: NumberRange = { min: 0.5, max: 716, default: 30 };
export const MAGNETIC_TILT_RANGE: NumberRange = { min: 0, max: 90, default: 80 };
export const VOLUME_RANGE: NumberRange = { min: 0, max: 1, default: 0.4 };
export const DISTANCE_RANGES: Record<CompactBodyId, NumberRange> = {
  neutron_star: { min: 2.5, max: 20, default: 5.5 },
  white_dwarf: { min: 1.8, max: 14, default: 4.2 },
  brown_dwarf: { min: 1.8, max: 14, default: 3.8 },
  gas_giant: { min: 2.6, max: 20, default: 6.8 },
};

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface CompactPresetParams {
  view: CompactBodyId;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  nsMass: number;
  nsRadiusKm: number;
  spinHz: number;
  magneticTiltDeg: number;
  grid: boolean;
  earthCompare: boolean;
  ringParticles: boolean;
  cameraDistance: number;
  elevationDeg: number;
  yawDeg: number;
}

export interface CompactPreset {
  id: CompactPresetId;
  titleKey: string;
  descKey: string;
  params: CompactPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid compact-objects preset JSON: ${msg}`);
}

export function parseCompactPresets(json: unknown): { defaultPreset: CompactPresetId; presets: CompactPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'compact-objects') fail('experiment must be "compact-objects"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: CompactPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(COMPACT_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    const bool = (key: string): boolean => {
      const v = pr[key];
      if (typeof v !== 'boolean') fail(`presets[${i}].params.${key}`);
      return v;
    };
    const view = pr.view;
    if (!isOneOf(COMPACT_BODIES, view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    const params: CompactPresetParams = {
      view,
      band: pr.band,
      toneMapping: pr.toneMapping,
      nsMass: num('nsMass', NS_MASS_RANGE.min, NS_MASS_RANGE.max),
      nsRadiusKm: num('nsRadiusKm', NS_RADIUS_RANGE.min, NS_RADIUS_RANGE.max),
      spinHz: num('spinHz', SPIN_RANGE.min, SPIN_RANGE.max),
      magneticTiltDeg: num('magneticTiltDeg', MAGNETIC_TILT_RANGE.min, MAGNETIC_TILT_RANGE.max),
      grid: bool('grid'),
      earthCompare: bool('earthCompare'),
      ringParticles: bool('ringParticles'),
      cameraDistance: num('cameraDistance', DISTANCE_RANGES[view].min, DISTANCE_RANGES[view].max),
      elevationDeg: num('elevationDeg', -89, 89),
      yawDeg: num('yawDeg', -180, 180),
    };
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(COMPACT_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseCompactPresets(presetsJson);
export const COMPACT_PRESETS: readonly CompactPreset[] = PARSED.presets;
export const DEFAULT_COMPACT_PRESET_ID: CompactPresetId = PARSED.defaultPreset;

export function compactPresetById(id: string): CompactPreset | undefined {
  return COMPACT_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function compactPresetToConfig(p: CompactPreset): PresetConfig {
  return { preset: p.id, ...p.params };
}

/** パルサービームの半値半幅 [rad]（12°）。sandbox の中性子星も同じ値（ADR 0021 §5） */
export const BEAM_HALF_ANGLE = (12 * Math.PI) / 180;
/** ビームを描く長さ [星の半径] */
export const BEAM_LENGTH_RADII = 8;
