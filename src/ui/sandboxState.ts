import type { TelemetryValue } from '../core/types';
import type { TranslateFn } from '../i18n';
import { BODY_CLASSES, MAX_BODIES, type BodyClass, type BodySpec } from '../world/bodies';
import { AU, EARTH_MASS, KM } from '../world/units';
import { formatNumber } from './format';
import { displayBodyName } from '../i18n/bodyNames';

/**
 * sandbox の telemetry().state の読み取りと表示用の書式（UI 共通）。
 * 状態の並び：b{i}Id・b{i}Spec（BodySpec の JSON）・b{i}Mass [M☉]・b{i}Radius [R☉]・b{i}Teff [K]（光らない天体は −1）・
 * b{i}Lum [L☉]・b{i}Phase・b{i}SpeedKmS・b{i}RefId・b{i}RefDist [R☉]・b{i}TauS [s]・b{i}RateMinus1（dτ/dt − 1）。
 */

export interface SandboxBodyRow {
  id: number;
  spec: BodySpec;
  mass: number;
  radius: number;
  teffK: number | null;
  luminosity: number | null;
  phase: string;
  speedKmS: number;
  refId: number | null;
  refDist: number | null;
  tauS: number;
  rateMinus1: number;
  /** 一覧の木の親（影響圏の入れ子）。なければ null */
  parentId: number | null;
  /** 一覧のチェックで隠している */
  hidden: boolean;
  /** 近接描画のシェーダーの準備（宇宙から・地表に立つとき）。近接描画のない天体は ''（ユーザーの要望 2026-12-19） */
  shader: ShaderMark;
  shaderStand: ShaderMark;
  /** 層ごとの準備（地面・大気・雲など、ADR 0093）。1 層だけの描き方は空 */
  shaderLayers: ShaderLayer[];
  shaderStandLayers: ShaderLayer[];
}

/** partial：必須の層は済んで描ける（大気・雲などは準備中、ADR 0093） */
export type ShaderMark = 'ready' | 'partial' | 'compiling' | 'none' | '';
const shaderMark = (v: TelemetryValue | undefined): ShaderMark => (v === 'ready' || v === 'partial' || v === 'compiling' || v === 'none' ? v : '');
export interface ShaderLayer {
  layer: string;
  mark: Exclude<ShaderMark, '' | 'partial'>;
}
/** "layer=status,…" を読む */
export function readShaderLayers(v: TelemetryValue | undefined): ShaderLayer[] {
  if (typeof v !== 'string' || v === '') return [];
  const out: ShaderLayer[] = [];
  for (const part of v.split(',')) {
    const [layer, st] = part.split('=');
    if (layer && (st === 'ready' || st === 'compiling' || st === 'none')) out.push({ layer, mark: st });
  }
  return out;
}

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);

export function readSandboxBodies(s: Record<string, TelemetryValue>): SandboxBodyRow[] {
  // 天体の上限まで読む（前は 64 個で切れ、今の太陽系の探査機・人工衛星が一覧から落ちていた）
  const n = Math.max(0, Math.min(MAX_BODIES, num(s.bodiesCount) || 0));
  const rows: SandboxBodyRow[] = [];
  for (let i = 0; i < n; i++) {
    let spec: BodySpec;
    try {
      spec = JSON.parse(String(s[`b${i}Spec`])) as BodySpec;
    } catch {
      continue;
    }
    if (!spec || !(BODY_CLASSES as readonly string[]).includes(spec.class)) continue;
    const teff = num(s[`b${i}Teff`]);
    const lum = num(s[`b${i}Lum`]);
    const ref = num(s[`b${i}RefId`]);
    const dist = num(s[`b${i}RefDist`]);
    rows.push({
      id: num(s[`b${i}Id`]),
      spec,
      mass: num(s[`b${i}Mass`]),
      radius: num(s[`b${i}Radius`]),
      teffK: teff > 0 ? teff : null,
      luminosity: lum > 0 ? lum : null,
      phase: typeof s[`b${i}Phase`] === 'string' ? (s[`b${i}Phase`] as string) : '',
      speedKmS: num(s[`b${i}SpeedKmS`]),
      refId: ref >= 0 ? ref : null,
      refDist: dist >= 0 ? dist : null,
      tauS: num(s[`b${i}TauS`]),
      rateMinus1: num(s[`b${i}RateMinus1`]),
      parentId: num(s[`b${i}ParentId`]) >= 0 ? num(s[`b${i}ParentId`]) : null,
      hidden: s[`b${i}Hidden`] === true,
      shader: shaderMark(s[`b${i}Shader`]),
      shaderStand: shaderMark(s[`b${i}ShaderStand`]),
      shaderLayers: readShaderLayers(s[`b${i}ShaderLayers`]),
      shaderStandLayers: readShaderLayers(s[`b${i}ShaderStandLayers`]),
    });
  }
  return rows;
}

export interface SelectedOrbitState {
  bodyId: number;
  parentId: number | null;
  valid: boolean;
  bound: boolean;
  dist: number;
  a: number;
  e: number;
  incDeg: number;
  omegaDeg: number;
  argpDeg: number;
  nuDeg: number;
  periapsis: number;
  apoapsis: number | null;
  periodS: number | null;
}

export function readSelectedOrbit(s: Record<string, TelemetryValue>): SelectedOrbitState | null {
  const bodyId = num(s.selOrbitBodyId);
  if (!(bodyId >= 0)) return null;
  const rawParent = num(s.selOrbitParentId);
  const apo = num(s.selOrbitApoapsis);
  const period = num(s.selOrbitPeriodS);
  return {
    bodyId,
    parentId: rawParent >= 0 ? rawParent : null,
    valid: s.selOrbitValid === true,
    bound: s.selOrbitBound === true,
    dist: num(s.selOrbitDist),
    a: num(s.selOrbitA),
    e: num(s.selOrbitE),
    incDeg: num(s.selOrbitIncDeg),
    omegaDeg: num(s.selOrbitOmegaDeg),
    argpDeg: num(s.selOrbitArgpDeg),
    nuDeg: num(s.selOrbitNuDeg),
    periapsis: num(s.selOrbitPeriapsis),
    apoapsis: Number.isFinite(apo) && apo > 0 ? apo : null,
    periodS: Number.isFinite(period) && period > 0 ? period : null,
  };
}

export function bodyLabel(spec: Pick<BodySpec, 'id' | 'name' | 'class'>, t: TranslateFn): string {
  // 名前は表示のときだけ日本語に（src/i18n/bodyNames.ts）。言語は辞書の meta.lang から
  return spec.name ? displayBodyName(spec.name, t('meta.lang') === 'en' ? 'en' : 'ja') : `${t(`sandbox.classes.${spec.class}`)} ${spec.id}`;
}

/** 長さ [R☉] → km・R☉・au のうち読みやすいもの */
export function formatLength(r: number, t: TranslateFn): string {
  if (!Number.isFinite(r)) return '—';
  const km = r / KM;
  if (km < 1e5) return t('sandbox.units.km', { v: formatNumber(Number(km.toPrecision(4))) });
  if (r < 0.1 * AU) return t('sandbox.units.rsun', { v: formatNumber(Number(r.toPrecision(4))) });
  return t('sandbox.units.au', { v: formatNumber(Number((r / AU).toPrecision(4))) });
}

/** 質量 [M☉] → 地球質量（0.01 M☉ 未満）か M☉ */
export function formatMass(m: number, t: TranslateFn): string {
  if (!Number.isFinite(m)) return '—';
  if (m === 0) return '0';
  if (m < 0.01) return t('sandbox.units.mearth', { v: formatNumber(Number((m / EARTH_MASS).toPrecision(4))) });
  return t('sandbox.units.msun', { v: formatNumber(Number(m.toPrecision(4))) });
}

export const CLASS_ICON: Record<BodyClass, string> = {
  black_hole: '●',
  star: '✷',
  neutron_star: '✦',
  white_dwarf: '◆',
  brown_dwarf: '◐',
  planet: '◍',
  comet: '☄',
  probe: '◎',
};
