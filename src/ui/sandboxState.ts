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
    });
  }
  return rows;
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
