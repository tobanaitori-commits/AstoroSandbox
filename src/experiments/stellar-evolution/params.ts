/**
 * stellar-evolution の「パラメータ定義」（three.js 非依存。実験本体・UI・URL パーマリンク・テストで共有）。
 *
 * 単位系：長さ AU（カメラ距離・軌道）、年齢 年、質量 M☉。時間倍率は「画面 1 秒あたりの年」。
 * プリセットは JSON（src/data/presets/stellar-evolution.json）で定義し、ここで検証してから使う（不正な値は例外）。
 * HR 図の座標（SVG の viewBox 単位）もここで定める：横は log T_eff（左ほど高温）、縦は log L（上ほど明るい）。
 */
import presetsJson from '../../data/presets/stellar-evolution.json';
import type { PresetConfig } from '../../core/types';
import { TRACK_MARKERS, TRACK_MASSES, trackByMass, type StellarTrack, type TrackMarkerId } from '../../physics/stellarEvolution';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../../render/post/postMath';
import { BANDS, TONE_MAPS } from '../bh-showcase/params';

export type StellarPresetId = 'sun-future' | 'intermediate-blue-loop' | 'massive-neutron-star' | 'very-massive-black-hole';
export const STELLAR_PRESET_IDS: readonly StellarPresetId[] = [
  'sun-future',
  'intermediate-blue-loop',
  'massive-neutron-star',
  'very-massive-black-hole',
];

/** 実スケール表示／誇張表示（SPEC §7） */
export type ScaleMode = 'exaggerated' | 'real';
export const SCALE_MODES: readonly ScaleMode[] = ['exaggerated', 'real'];

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

/** カメラ距離 [AU] */
export const DISTANCE_RANGE: NumberRange = { min: 0.03, max: 80, default: 4 };
/** 試しの惑星の最初の軌道長半径 [AU]（対数スライダー） */
export const TEST_PLANET_RANGE: NumberRange = { min: 0.1, max: 10, default: 1.2 };

/** 手動の時間倍率（画面 1 秒あたりの年）と i18n キーの対応 */
export const MANUAL_SCALES: readonly { id: string; scale: number }[] = [
  { id: 'kyr', scale: 1e3 },
  { id: 'hundredKyr', scale: 1e5 },
  { id: 'tenMyr', scale: 1e7 },
  { id: 'gyr', scale: 1e9 },
];

export function clampTo(range: NumberRange, v: number): number {
  if (!Number.isFinite(v)) return range.default;
  return Math.min(range.max, Math.max(range.min, v));
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export interface StellarPresetParams {
  initialMassSolar: number;
  scale: ScaleMode;
  testPlanetAU: number;
  autoTimeScale: boolean;
  startMarker: TrackMarkerId;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  cameraDistance: number;
  elevationDeg: number;
  yawDeg: number;
}

export interface StellarPreset {
  id: StellarPresetId;
  titleKey: string;
  descKey: string;
  params: StellarPresetParams;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid stellar-evolution preset JSON: ${msg}`);
}

export function parseStellarPresets(json: unknown): { defaultPreset: StellarPresetId; presets: StellarPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'stellar-evolution') fail('experiment must be "stellar-evolution"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: StellarPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(STELLAR_PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    const num = (key: string, min: number, max: number): number => {
      const v = pr[key];
      if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`presets[${i}].params.${key}`);
      return v;
    };
    const mass = pr.initialMassSolar;
    if (typeof mass !== 'number' || !TRACK_MASSES.includes(mass)) fail(`presets[${i}].params.initialMassSolar`);
    if (!isOneOf(SCALE_MODES, pr.scale)) fail(`presets[${i}].params.scale`);
    if (!isOneOf(TRACK_MARKERS, pr.startMarker)) fail(`presets[${i}].params.startMarker`);
    const startMarker = pr.startMarker;
    if (!trackByMass(mass)!.points.some((q) => q.marker === startMarker)) fail(`presets[${i}].params.startMarker not on the track`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.autoTimeScale !== 'boolean') fail(`presets[${i}].params.autoTimeScale`);
    const params: StellarPresetParams = {
      initialMassSolar: mass,
      scale: pr.scale,
      testPlanetAU: num('testPlanetAU', TEST_PLANET_RANGE.min, TEST_PLANET_RANGE.max),
      autoTimeScale: pr.autoTimeScale,
      startMarker,
      band: pr.band,
      toneMapping: pr.toneMapping,
      cameraDistance: num('cameraDistance', DISTANCE_RANGE.min, DISTANCE_RANGE.max),
      elevationDeg: num('elevationDeg', -89, 89),
      yawDeg: num('yawDeg', -180, 180),
    };
    return { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(STELLAR_PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseStellarPresets(presetsJson);
export const STELLAR_PRESETS: readonly StellarPreset[] = PARSED.presets;
export const DEFAULT_STELLAR_PRESET_ID: StellarPresetId = PARSED.defaultPreset;

export function stellarPresetById(id: string): StellarPreset | undefined {
  return STELLAR_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function stellarPresetToConfig(p: StellarPreset): PresetConfig {
  return { preset: p.id, ...p.params };
}

/** 質量ごとの既定のカメラ（その質量のプリセットから） */
export function defaultCameraForMass(initialMassSolar: number): { distance: number; elevationDeg: number; yawDeg: number } {
  const p = STELLAR_PRESETS.find((x) => x.params.initialMassSolar === initialMassSolar)?.params;
  return { distance: p?.cameraDistance ?? DISTANCE_RANGE.default, elevationDeg: p?.elevationDeg ?? 25, yawDeg: p?.yawDeg ?? 0 };
}

// ───────────────────────────── HR 図 ─────────────────────────────

export const HR_VIEW = {
  width: 260,
  height: 200,
  pad: 14,
  /** 左端・右端の log T_eff（左ほど高温） */
  logTeffLeft: 5.3,
  logTeffRight: 3.35,
  logLMin: -4.5,
  logLMax: 6,
} as const;

/** log T_eff, log L → SVG 座標 */
export function hrDiagramPoint(logTeff: number, logL: number): { x: number; y: number } {
  const v = HR_VIEW;
  const fx = (logTeff - v.logTeffLeft) / (v.logTeffRight - v.logTeffLeft);
  const fy = (logL - v.logLMin) / (v.logLMax - v.logLMin);
  return { x: v.pad + fx * (v.width - 2 * v.pad), y: v.height - v.pad - fy * (v.height - 2 * v.pad) };
}

/** トラックの SVG パス（点の間は log L と log T を年齢に線形補間するので HR 図上では直線） */
export function hrDiagramTrackPath(track: StellarTrack): string {
  return track.points
    .map((p, i) => {
      const { x, y } = hrDiagramPoint(p.logTeff, p.logL);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

/** HR 図上の点 (x, y) に最も近いトラック上の年齢（クリックで移動するため） */
export function nearestTrackAge(track: StellarTrack, x: number, y: number): number {
  const SUB = 40;
  let best = 0;
  let bestD = Infinity;
  const p = track.points;
  for (let i = 0; i < p.length - 1; i++) {
    const a = hrDiagramPoint(p[i].logTeff, p[i].logL);
    const b = hrDiagramPoint(p[i + 1].logTeff, p[i + 1].logL);
    for (let k = 0; k <= SUB; k++) {
      const f = k / SUB;
      const dx = a.x + (b.x - a.x) * f - x;
      const dy = a.y + (b.y - a.y) * f - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = p[i].ageYr + (p[i + 1].ageYr - p[i].ageYr) * f;
      }
    }
  }
  return best;
}
