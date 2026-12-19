import type { BodyClass } from './bodies';
import { GOTO_DSOS, GOTO_STARS } from './gotoTargets';
import { DWARF_MIN_MASS, PLANET_MIN_MASS } from '../ui/bodyTree';

/**
 * 自動導入の一覧の分け方（ADR 0061、ユーザーの要望 2026-12-12「分類ごとに分類して表示し、地平線の下にあって見えない天体は外してほしい。
 * 星雲などの天体も観察したい」）。React・three.js 非依存。
 *
 * シーンの天体：恒星・惑星・衛星・準惑星・小惑星・彗星・探査機（境は天体の一覧の木 bodyTree.ts と同じ質量）。
 * 固定の目標：明るい星・星雲（散光星雲・惑星状星雲・超新星残骸・暗黒星雲）・星団（散開・球状）・銀河。
 * 地平線の下の目標は外す。どれが地平線の上かは実験がテレメトリ gotoUp（鍵のカンマ区切り）で知らせる。
 */

/** 深宇宙天体の種類。メシエ天体は SEDS のメシエカタログの分類、ほかは OpenNGC の分類 [ESTABLISHED] */
export type DsoType = 'galaxy' | 'globular' | 'open' | 'emission' | 'reflection' | 'planetary' | 'snr' | 'dark' | 'asterism';

const LIST: [DsoType, string][] = [
  ['galaxy', 'M31 M32 M33 M49 M51 M58 M59 M60 M61 M63 M64 M65 M66 M74 M77 M81 M82 M83 M84 M85 M86 M87 M88 M89 M90 M91 M94 M95 M96 M98 M99 M100 M101 M102 M104 M105 M106 M108 M109 M110 LMC SMC NGC_5128 NGC_253'],
  ['globular', 'M2 M3 M4 M5 M9 M10 M12 M13 M14 M15 M19 M22 M28 M30 M53 M54 M55 M56 M62 M68 M69 M70 M71 M72 M75 M79 M80 M92 M107 NGC_104 NGC_5139'],
  ['open', 'M6 M7 M11 M18 M21 M23 M25 M26 M29 M34 M35 M36 M37 M38 M39 M41 M44 M45 M46 M47 M48 M50 M52 M67 M93 M103 NGC_869 NGC_884'],
  ['emission', 'M8 M16 M17 M20 M42 M43 NGC_3372 NGC_7000 NGC_1499 NGC_2070 NGC_2237 IC_1396'],
  ['reflection', 'M78'],
  ['planetary', 'M27 M57 M76 M97 NGC_7293'],
  ['snr', 'M1 NGC_6960 NGC_6992'],
  ['dark', 'B_33'],
  // M24 は天の川の星の雲、M40 は二重星、M73 は 4 つの星の並び
  ['asterism', 'M24 M40 M73'],
];

export const DSO_TYPE: Readonly<Record<string, DsoType>> = Object.fromEntries(
  LIST.flatMap(([type, ids]) => ids.split(' ').map((id) => [id.replace('_', ' '), type] as const)),
);

export type GotoGroupKey = 'stars' | 'planets' | 'moons' | 'dwarfs' | 'small' | 'comets' | 'probes' | 'brightStars' | 'nebulae' | 'clusters' | 'galaxies';

/** 一覧の並び（i18n の sandbox.goto.group.{key}） */
export const GOTO_GROUP_ORDER: readonly GotoGroupKey[] = ['planets', 'moons', 'stars', 'dwarfs', 'small', 'comets', 'probes', 'brightStars', 'nebulae', 'clusters', 'galaxies'];

export function dsoGroupOf(id: string): 'nebulae' | 'clusters' | 'galaxies' {
  const t = DSO_TYPE[id];
  if (t === 'galaxy') return 'galaxies';
  if (t === 'globular' || t === 'open' || t === 'asterism') return 'clusters';
  return 'nebulae';
}

export interface GotoBodyRow {
  id: number;
  cls: BodyClass;
  mass: number;
  parentId: number | null;
}

/** シーンの天体の組（親が惑星なら衛星。探査機・人工衛星は 1 つの組） */
export function gotoBodyGroup(r: GotoBodyRow, rows: readonly GotoBodyRow[]): GotoGroupKey {
  if (r.cls === 'probe') return 'probes';
  if (r.cls === 'comet') return 'comets';
  if (r.cls === 'planet') {
    const parent = r.parentId !== null ? rows.find((p) => p.id === r.parentId) : undefined;
    if (parent?.cls === 'planet') return 'moons';
    return r.mass >= PLANET_MIN_MASS ? 'planets' : r.mass >= DWARF_MIN_MASS ? 'dwarfs' : 'small';
  }
  return 'stars';
}

/** テレメトリ gotoUp（鍵のカンマ区切り）。'' でも空の集合（全部が下）、null は情報なし */
export function parseUpKeys(s: string | null | undefined): Set<string> | null {
  if (s === null || s === undefined) return null;
  return new Set(s.split(',').filter(Boolean));
}

/**
 * 一覧の組と目標の鍵。standOn は立っている天体（出さない）、up は地平線の上の目標の鍵（null なら全部出す）、
 * active は選んでいる目標（地平線の下に沈んでも一覧から消さない）。空の組は出さない
 */
export function gotoGroups(rows: readonly GotoBodyRow[], standOn: number | null, up: ReadonlySet<string> | null, active: string): { key: GotoGroupKey; items: string[] }[] {
  const shown = (key: string) => up === null || up.has(key) || key === active;
  const items = new Map<GotoGroupKey, string[]>(GOTO_GROUP_ORDER.map((k) => [k, []]));
  for (const r of rows) {
    if (r.id === standOn) continue;
    const key = `body:${r.id}`;
    if (shown(key)) items.get(gotoBodyGroup(r, rows))!.push(key);
  }
  for (const s of GOTO_STARS) {
    const key = `star:${s.name}`;
    if (shown(key)) items.get('brightStars')!.push(key);
  }
  for (const d of GOTO_DSOS) {
    const key = `dso:${d.id}`;
    if (shown(key)) items.get(dsoGroupOf(d.id))!.push(key);
  }
  return GOTO_GROUP_ORDER.map((key) => ({ key, items: items.get(key)! })).filter((g) => g.items.length > 0);
}
