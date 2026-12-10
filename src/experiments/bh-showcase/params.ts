/**
 * bh-showcase の「パラメータ定義」（three.js 非依存。実験本体・URL パーマリンク・テストで共有）。
 *
 * 単位系：R_s = 1, c = 1（SPEC §7）。半径はすべて R_s 単位。
 * プリセットは JSON（src/data/presets/bh-showcase.json）で定義し、コードを変えずに追加できる（SPEC §6）。
 * ここで JSON を検証してから使う（不正な値は例外 → テストで検出）。
 */
import presetsJson from '../../data/presets/bh-showcase.json';
import type { PresetConfig } from '../../core/types';
import type { ObservationBand } from '../../render/post/hdrPostPipeline';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { CLOCK_KINDS, type ClockKind, type ClockSpec } from '../../physics/schwarzschildClocks';

/** 'clocks'（Phase 6 / 6A）：時計を置いて、BH の内と外の時間の進み方と見え方を比べる（ADR 0013） */
export type ViewMode = 'overview' | 'surface' | 'infall' | 'split' | 'clocks';
export const VIEWS: readonly ViewMode[] = ['overview', 'surface', 'infall', 'split', 'clocks'];

export type MassPreset = 'stellar' | 'sgrA' | 'supermassive';
export const MASSES: readonly MassPreset[] = ['stellar', 'sgrA', 'supermassive'];
/** 質量 [M☉]（10 M☉ / いて座 A* 4×10⁶ M☉ / 基準プリセット 10⁸ M☉, SPEC v3.1 §1.3） */
export const MASS_SOLAR: Record<MassPreset, number> = { stellar: 10, sgrA: 4e6, supermassive: 1e8 };
export const DEFAULT_MASS: MassPreset = 'supermassive';

/** hdrPostPipeline.OBSERVATION_BANDS と同じ並び（three.js を読み込まないよう値を複製し、型で一致を保証） */
export const BANDS: readonly ObservationBand[] = ['visible', 'h-alpha', 'uv', 'xray', 'ir'];
export const TONE_MAPS: readonly ToneMappingMode[] = TONE_MAPPING_MODES;

/** 惑星の軌道半径 [R_s]（SPEC v3.1 §1.3） */
export const PLANET_ORBIT = 10;

/** 自由落下の開始半径の範囲 [R_s]（スライダーは対数目盛り, SPEC §7） */
export interface RadiusRange {
  min: number;
  max: number;
  default: number;
}
export const INFALL_START_RANGE: RadiusRange = { min: 1.5, max: 15, default: 5 };
/** ホバリング vs 自由落下：r₀ → 1 でホバリング側の時計の遅れ・青方偏移・所要加速度が急増するのを体験する範囲 */
export const SPLIT_START_RANGE: RadiusRange = { min: 1.05, max: 6, default: 2.2 };

/** 特異点の手前で自動停止する半径 [R_s]（SPEC §3：既知の物理で記述できない領域に入らない） */
export const SINGULARITY_STOP_RADIUS = 0.12;

// ───────────────────────────── 時計（Phase 6 / 6A, ADR 0013） ─────────────────────────────

export { CLOCK_KINDS, type ClockKind, type ClockSpec };
/** 置ける時計の最大数（遠方の観測者は別） */
export const MAX_CLOCKS = 4;
/** 時計の種類ごとの半径の範囲 [R_s]（静止は地平面のすぐ外まで、円軌道は光子球 1.5 の外） */
export const CLOCK_RADIUS_RANGE: Record<ClockKind, RadiusRange> = {
  static: { min: 1.02, max: 20, default: 2 },
  dropFromRest: { min: 1.5, max: 20, default: 6 },
  raindrop: { min: 1.5, max: 20, default: 6 },
  circular: { min: 1.6, max: 20, default: 4 },
};
/** 遠方の観測者（静止）の半径 [R_s] */
export const DISTANT_RADIUS_RANGE: RadiusRange = { min: 10, max: 200, default: 40 };
export const DEFAULT_CLOCKS: readonly ClockSpec[] = [
  { kind: 'static', radius: 2 },
  { kind: 'dropFromRest', radius: 6 },
  { kind: 'raindrop', radius: 6 },
];

export function clampClockRadius(kind: ClockKind, r: number): number {
  const range = CLOCK_RADIUS_RANGE[kind];
  if (!Number.isFinite(r)) return range.default;
  return Math.min(range.max, Math.max(range.min, r));
}

export function clampDistantRadius(r: number): number {
  if (!Number.isFinite(r)) return DISTANT_RADIUS_RANGE.default;
  return Math.min(DISTANT_RADIUS_RANGE.max, Math.max(DISTANT_RADIUS_RANGE.min, r));
}

export function startRadiusRange(view: ViewMode): RadiusRange | null {
  if (view === 'infall') return INFALL_START_RANGE;
  if (view === 'split') return SPLIT_START_RANGE;
  return null;
}

/** 範囲外は端にクランプ、非有限値は既定値（安全なフォールバック） */
export function clampStartRadius(view: ViewMode, r: number): number {
  const range = startRadiusRange(view) ?? INFALL_START_RANGE;
  if (!Number.isFinite(r)) return range.default;
  return Math.min(range.max, Math.max(range.min, r));
}

/** 対数スライダー：s ∈ [0, 1] ↔ r = min·(max/min)^s */
export function logSliderToRadius(range: RadiusRange, s: number): number {
  const c = Math.min(1, Math.max(0, s));
  return range.min * (range.max / range.min) ** c;
}
export function radiusToLogSlider(range: RadiusRange, r: number): number {
  const c = Math.min(range.max, Math.max(range.min, r));
  return Math.log(c / range.min) / Math.log(range.max / range.min);
}

// ───────────────────────────── JSON プリセット ─────────────────────────────

export type BhPresetId = 'planet-surface' | 'infall-comparison' | 'hover-vs-fall' | 'time-clocks';
export const PRESET_IDS: readonly BhPresetId[] = ['planet-surface', 'infall-comparison', 'hover-vs-fall', 'time-clocks'];

export interface BhPresetParams {
  view: ViewMode;
  mass: MassPreset;
  band: ObservationBand;
  toneMapping: ToneMappingMode;
  disk: boolean;
  showGrid: boolean;
  startRadius?: number;
  planetOrbitRs?: number;
}

export interface BhPreset {
  id: BhPresetId;
  titleKey: string;
  descKey: string;
  params: BhPresetParams;
  massChoices?: MassPreset[];
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function fail(msg: string): never {
  throw new Error(`invalid bh-showcase preset JSON: ${msg}`);
}

/** JSON を検証して型付きのプリセット一覧にする（不正なら例外） */
export function parseBhShowcasePresets(json: unknown): { defaultPreset: BhPresetId; presets: BhPreset[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  if (root.experiment !== 'bh-showcase') fail('experiment must be "bh-showcase"');
  if (!Array.isArray(root.presets)) fail('presets must be an array');
  const presets: BhPreset[] = root.presets.map((p: unknown, i: number) => {
    if (typeof p !== 'object' || p === null) fail(`presets[${i}] is not an object`);
    const o = p as Record<string, unknown>;
    if (!isOneOf(PRESET_IDS, o.id)) fail(`presets[${i}].id`);
    if (typeof o.titleKey !== 'string' || typeof o.descKey !== 'string') fail(`presets[${i}] keys`);
    const pr = o.params as Record<string, unknown> | undefined;
    if (typeof pr !== 'object' || pr === null) fail(`presets[${i}].params`);
    if (!isOneOf(VIEWS, pr.view)) fail(`presets[${i}].params.view`);
    if (!isOneOf(MASSES, pr.mass)) fail(`presets[${i}].params.mass`);
    if (!isOneOf(BANDS, pr.band)) fail(`presets[${i}].params.band`);
    if (!isOneOf(TONE_MAPS, pr.toneMapping)) fail(`presets[${i}].params.toneMapping`);
    if (typeof pr.disk !== 'boolean' || typeof pr.showGrid !== 'boolean') fail(`presets[${i}].params disk/showGrid`);
    const params: BhPresetParams = {
      view: pr.view,
      mass: pr.mass,
      band: pr.band,
      toneMapping: pr.toneMapping,
      disk: pr.disk,
      showGrid: pr.showGrid,
    };
    const range = startRadiusRange(pr.view);
    if (pr.startRadius !== undefined) {
      if (typeof pr.startRadius !== 'number' || !range || pr.startRadius < range.min || pr.startRadius > range.max) {
        fail(`presets[${i}].params.startRadius`);
      }
      params.startRadius = pr.startRadius;
    } else if (range) {
      fail(`presets[${i}].params.startRadius is required for view ${pr.view}`);
    }
    if (pr.planetOrbitRs !== undefined) {
      if (pr.planetOrbitRs !== PLANET_ORBIT) fail(`presets[${i}].params.planetOrbitRs must be ${PLANET_ORBIT}`);
      params.planetOrbitRs = pr.planetOrbitRs;
    }
    const preset: BhPreset = { id: o.id, titleKey: o.titleKey, descKey: o.descKey, params };
    if (o.massChoices !== undefined) {
      if (!Array.isArray(o.massChoices) || !o.massChoices.every((m) => isOneOf(MASSES, m))) fail(`presets[${i}].massChoices`);
      preset.massChoices = o.massChoices as MassPreset[];
    }
    return preset;
  });
  const ids = new Set(presets.map((p) => p.id));
  if (ids.size !== presets.length) fail('duplicate preset id');
  if (!isOneOf(PRESET_IDS, root.defaultPreset) || !ids.has(root.defaultPreset)) fail('defaultPreset');
  return { defaultPreset: root.defaultPreset, presets };
}

const PARSED = parseBhShowcasePresets(presetsJson);
export const BH_PRESETS: readonly BhPreset[] = PARSED.presets;
export const DEFAULT_PRESET_ID: BhPresetId = PARSED.defaultPreset;

export function presetById(id: string): BhPreset | undefined {
  return BH_PRESETS.find((p) => p.id === id);
}

/** エンジンへ渡す PresetConfig（実験の setup が解釈する平坦なキー） */
export function presetToConfig(p: BhPreset): PresetConfig {
  const c: Record<string, string | number | boolean> = {
    preset: p.id,
    view: p.params.view,
    mass: p.params.mass,
    band: p.params.band,
    toneMapping: p.params.toneMapping,
    disk: p.params.disk,
    showGrid: p.params.showGrid,
  };
  if (p.params.startRadius !== undefined) c.startRadius = p.params.startRadius;
  return c;
}

/** 降着円盤の外縁 [R_s]（内縁は ISCO r = 3）。sandbox の BH の円盤も同じ値（ADR 0021 §5） */
export const DISK_OUTER = 8.5;
/** 表示用の円盤最高温度 [K]（演出値 [ILLUSTRATIVE]。物理温度は帯域モードで使用） */
export const DISK_DISPLAY_TEMP = 9000;

/** 惑星半径 [R_s]（誇張表示 [ILLUSTRATIVE]：10⁸ M☉ で約 8×10⁷ km。実在の地球型惑星は ~2×10⁻⁵ R_s）。sandbox の地表の観測者と共有 */
export const PLANET_RADIUS = 0.28;
/** 惑星の軌道傾斜角（円盤面 y = 0 に対して） */
export const PLANET_INCLINATION = (10 * Math.PI) / 180;
/** 惑星の軌道の始めの位相 [rad] */
export const PLANET_PHASE0 = 2.2;
/** 地表観測者の位置：BH 直下点からの角距離（BH が地平線上 ~25° に見える） */
export const SURFACE_ANGLE = (65 * Math.PI) / 180;
/** 地表観測者の高さ [R_s] */
export const SURFACE_HEIGHT = 0.0006;

/**
 * 落下の動径方向（単位ベクトル、方位 0.6 rad・仰角 25°）。円盤面から 25° 上：円盤（r = 3〜8.5、半厚 ≤ 0.43）の上空 y = 0.42r を通るので
 * 円盤に突入しない。時計の並びの中心・遠方の観測者の方向も同じ。sandbox のプリセットと共有（ADR 0023）。
 */
export const FALL_AZIMUTH = 0.6;
export const FALL_ELEVATION = (25 * Math.PI) / 180;
export const FALL_DIR: [number, number, number] = [
  Math.sin(FALL_AZIMUTH) * Math.cos(FALL_ELEVATION),
  Math.sin(FALL_ELEVATION),
  Math.cos(FALL_AZIMUTH) * Math.cos(FALL_ELEVATION),
];
/** 時計どうしの方位の間隔（y 軸まわり、FALL_DIR を中心に並べる。仰角 25° を保つので円盤に突入しない） */
export const CLOCK_SPACING = (11 * Math.PI) / 180;
/** 時計視点の遠方の観測者の既定の視野角 [deg] */
export const CLOCKS_DISTANT_FOV = 22;
