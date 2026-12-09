/**
 * nbody-lab の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：cOverV = c / √(μ/a)（強場の度合い。小さいほど相対論的）、massRatio = m₂/m₁（≤ 1）、
 * bhMassSolar [M☉]、penetration β = r_t / r_p。
 * カメラ距離の単位は binary_bh が GM/c²（全質量）、precession が軌道長半径、tde が潮汐半径 r_t、
 * three_body が系の長さ単位（G = 1）。
 * プリセットは JSON（src/data/presets/nbody-lab.json）で定義し、ここで検証してから使う（不正な値は例外）。
 * パルス音と同じく、チャープ音の ON/OFF はプリセットにも URL にも含めない。
 */
import presetsJson from '../../data/presets/nbody-lab.json';
import type { PresetConfig } from '../../core/types';
import { INTEGRATOR_KINDS, type IntegratorKind } from '../../physics/nbodyIntegrators';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

export type NbodyViewId = 'binary_bh' | 'precession' | 'tde' | 'three_body';
export const NBODY_VIEWS: readonly NbodyViewId[] = ['binary_bh', 'precession', 'tde', 'three_body'];

export type NbodySystemId = 'figure8' | 'pythagorean';
export const NBODY_SYSTEMS: readonly NbodySystemId[] = ['figure8', 'pythagorean'];

export type NbodyPresetId = 'binary-bh-gw-chirp' | 'mercury-1pn-precession' | 'tde-swift-j1644' | 'three-body-choreography';
export const NBODY_PRESET_IDS: readonly NbodyPresetId[] = [
  'binary-bh-gw-chirp',
  'mercury-1pn-precession',
  'tde-swift-j1644',
  'three-body-choreography',
];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

export const C_OVER_V_RANGE: NumberRange = { min: 6, max: 60, default: 9 };
export const MASS_RATIO_RANGE: NumberRange = { min: 0.1, max: 1, default: 1 };
export const BH_MASS_RANGE: NumberRange = { min: 1e6, max: 1e9, default: 1e6 };
export const PENETRATION_RANGE: NumberRange = { min: 1, max: 3, default: 1.5 };
export const VOLUME_RANGE: NumberRange = { min: 0, max: 1, default: 0.4 };
export const DISTANCE_RANGES: Record<NbodyViewId, NumberRange> = {
  binary_bh: { min: 20, max: 160, default: 55 },
  precession: { min: 2, max: 14, default: 4.8 },
  tde: { min: 5, max: 60, default: 16 },
  three_body: { min: 2, max: 40, default: 4.8 },
};
/** ピタゴラス 3 体を表示するときのカメラ距離 */
export const PYTHAGOREAN_CAMERA_DISTANCE = 18;

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface NbodyPresetParams {
  view: NbodyViewId;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  integrator: IntegratorKind;
  onePN: boolean;
  cOverV: number;
  massRatio: number;
  bhMassSolar: number;
  penetration: number;
  jet: boolean;
  system: NbodySystemId;
  cameraDistance: number;
  elevationDeg: number;
  yawDeg: number;
}

export interface NbodyPreset {
  id: NbodyPresetId;
  titleKey: string;
  descKey: string;
  params: NbodyPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid nbody-lab preset JSON: ${msg}`);
}

export function parseNbodyPresets(json: unknown): { defaultPreset: NbodyPresetId; presets: NbodyPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'nbody-lab') fail('experiment must be "nbody-lab"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: NbodyPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(NBODY_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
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
    if (!isOneOf(NBODY_VIEWS, view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (!isOneOf(INTEGRATOR_KINDS, pr.integrator)) fail(`presets[${i}].params.integrator`);
    if (!isOneOf(NBODY_SYSTEMS, pr.system)) fail(`presets[${i}].params.system`);
    const params: NbodyPresetParams = {
      view,
      band: pr.band,
      toneMapping: pr.toneMapping,
      integrator: pr.integrator,
      onePN: bool('onePN'),
      cOverV: inRange('cOverV', C_OVER_V_RANGE),
      massRatio: inRange('massRatio', MASS_RATIO_RANGE),
      bhMassSolar: inRange('bhMassSolar', BH_MASS_RANGE),
      penetration: inRange('penetration', PENETRATION_RANGE),
      jet: bool('jet'),
      system: pr.system,
      cameraDistance: inRange('cameraDistance', DISTANCE_RANGES[view]),
      elevationDeg: num('elevationDeg', -89, 89),
      yawDeg: num('yawDeg', -180, 180),
    };
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(NBODY_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseNbodyPresets(presetsJson);
export const NBODY_PRESETS: readonly NbodyPreset[] = PARSED.presets;
export const DEFAULT_NBODY_PRESET_ID: NbodyPresetId = PARSED.defaultPreset;

export function nbodyPresetById(id: string): NbodyPreset | undefined {
  return NBODY_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function nbodyPresetToConfig(p: NbodyPreset): PresetConfig {
  return { preset: p.id, ...p.params };
}
