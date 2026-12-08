/**
 * URL パーマリンク共有（SPEC §2「UI・共有・授業モード」, Milestone 1B）。
 *
 *   ?exp=bh-showcase&preset=hover-vs-fall&view=split&mass=supermassive&band=visible&tm=cinematic&r0=2.2&disk=1&grid=0
 *
 * - exp   ：実験 ID（'bh-showcase' | 'phase0-spike'）。不正・欠落は 'bh-showcase'。
 * - preset：JSON プリセット ID（src/data/presets/bh-showcase.json）。明示したパラメータがプリセットを上書きする。
 * - view / mass / band / tm：列挙値。不正値は捨てる（プリセット／既定値へフォールバック）。
 * - r0    ：自由落下の開始半径 [R_s]（単位系 R_s = 1）。視点の範囲（落下 1.5〜15、分割 1.05〜6）へクランプ。
 *           非有限値は捨てる。r0 が意味を持たない視点（俯瞰・地表）では捨てる。
 * - disk / grid：'1' | '0' | 'true' | 'false'。
 * 例外は投げない（共有 URL は外部入力なので、どんな文字列でも安全な状態に落とす）。
 * 個人情報・操作ログは含めない（SPEC §2 プライバシー）。
 */
import type { PresetConfig, TelemetryValue } from './types';
import {
  BANDS,
  DEFAULT_PRESET_ID,
  MASSES,
  PRESET_IDS,
  TONE_MAPS,
  VIEWS,
  clampStartRadius,
  presetById,
  presetToConfig,
  startRadiusRange,
  type BhPresetId,
  type MassPreset,
  type ViewMode,
} from '../experiments/bh-showcase/params';
import type { ObservationBand } from '../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../render/post/postMath';

export type PermalinkExperiment = 'bh-showcase' | 'phase0-spike';
export const PERMALINK_EXPERIMENTS: readonly PermalinkExperiment[] = ['bh-showcase', 'phase0-spike'];

export interface PermalinkState {
  exp: PermalinkExperiment;
  preset?: BhPresetId;
  view?: ViewMode;
  mass?: MassPreset;
  band?: ObservationBand;
  tm?: ToneMappingMode;
  /** 開始半径 [R_s] */
  r0?: number;
  disk?: boolean;
  grid?: boolean;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): T | undefined {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined;
}

function parseBool(v: string | null): boolean | undefined {
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

/** r0 の表記（小数 3 桁まで、末尾の 0 は省く） */
function roundRadius(r: number): number {
  return Number(r.toFixed(3));
}

/** 状態 → クエリ文字列（'?exp=…'）。キーの順序は固定。 */
export function encodePermalink(s: PermalinkState): string {
  const parts: [string, string][] = [['exp', s.exp]];
  if (s.exp === 'bh-showcase') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.mass) parts.push(['mass', s.mass]);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
    if (s.r0 !== undefined && Number.isFinite(s.r0)) parts.push(['r0', String(roundRadius(s.r0))]);
    if (s.disk !== undefined) parts.push(['disk', s.disk ? '1' : '0']);
    if (s.grid !== undefined) parts.push(['grid', s.grid ? '1' : '0']);
  }
  return `?${parts.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/** 共有用の絶対 URL（base は origin + pathname） */
export function buildShareUrl(base: string, s: PermalinkState): string {
  return `${base}${encodePermalink(s)}`;
}

/** クエリ文字列 → 状態（不正値は捨てる。例外を投げない） */
export function decodePermalink(search: string): PermalinkState {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return { exp: 'bh-showcase' };
  }
  const exp = oneOf(PERMALINK_EXPERIMENTS, params.get('exp')) ?? 'bh-showcase';
  const out: PermalinkState = { exp };
  if (exp !== 'bh-showcase') return out;

  const preset = oneOf(PRESET_IDS, params.get('preset'));
  const view = oneOf(VIEWS, params.get('view'));
  const mass = oneOf(MASSES, params.get('mass'));
  const band = oneOf(BANDS, params.get('band'));
  const tm = oneOf(TONE_MAPS, params.get('tm'));
  const disk = parseBool(params.get('disk'));
  const grid = parseBool(params.get('grid'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (mass) out.mass = mass;
  if (band) out.band = band;
  if (tm) out.tm = tm;

  const r0Raw = params.get('r0');
  if (r0Raw !== null && r0Raw.trim() !== '') {
    const r0 = Number(r0Raw);
    const effectiveView = view ?? (preset ? presetById(preset)?.params.view : undefined);
    if (Number.isFinite(r0) && effectiveView && startRadiusRange(effectiveView)) {
      out.r0 = roundRadius(clampStartRadius(effectiveView, r0));
    }
  }
  if (disk !== undefined) out.disk = disk;
  if (grid !== undefined) out.grid = grid;
  return out;
}

/**
 * パーマリンク → 実験の setup に渡す PresetConfig。
 * JSON プリセット（指定なしは既定プリセット）を土台に、明示パラメータで上書きする。phase0-spike は undefined（実験側の既定）。
 */
export function permalinkToPresetConfig(s: PermalinkState): PresetConfig | undefined {
  if (s.exp !== 'bh-showcase') return undefined;
  const base = presetById(s.preset ?? DEFAULT_PRESET_ID) ?? presetById(DEFAULT_PRESET_ID);
  const c: Record<string, string | number | boolean> = base ? { ...presetToConfig(base) } : {};
  if (s.view) c.view = s.view;
  if (s.mass) c.mass = s.mass;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  if (s.disk !== undefined) c.disk = s.disk;
  if (s.grid !== undefined) c.showGrid = s.grid;
  const view = oneOf(VIEWS, c.view);
  const range = view ? startRadiusRange(view) : null;
  if (view && range) {
    const r = s.r0 ?? (typeof c.startRadius === 'number' ? c.startRadius : range.default);
    c.startRadius = clampStartRadius(view, r);
  } else {
    delete c.startRadius;
  }
  return c;
}

/** 実験が telemetry().state に出している状態から、共有用のパーマリンク状態を作る */
export function permalinkFromState(exp: PermalinkExperiment, state: Record<string, TelemetryValue>): PermalinkState {
  if (exp !== 'bh-showcase') return { exp };
  const out: PermalinkState = { exp };
  const preset = oneOf(PRESET_IDS, state.preset);
  const view = oneOf(VIEWS, state.view);
  const mass = oneOf(MASSES, state.mass);
  const band = oneOf(BANDS, state.band);
  const tm = oneOf(TONE_MAPS, state.toneMapping);
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (mass) out.mass = mass;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  if (view && startRadiusRange(view) && typeof state.startRadius === 'number' && Number.isFinite(state.startRadius)) {
    out.r0 = roundRadius(clampStartRadius(view, state.startRadius));
  }
  if (typeof state.disk === 'boolean') out.disk = state.disk;
  if (typeof state.showGrid === 'boolean') out.grid = state.showGrid;
  return out;
}
