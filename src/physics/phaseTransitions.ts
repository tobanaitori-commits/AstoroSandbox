/**
 * 相転移（クラス変化）の規則表の評価（SPEC §8.3）。規則はコードではなくデータ（src/data/phaseTransitions.json）。
 *
 * 単位：質量 M☉。境界値はすべて [APPROXIMATION]。境界の不確かさの幅（rangeSolar）の中に入る値は uncertain = true。
 * 区間は min ≤ 値 < max（min / max は境界 ID）。
 * 潮汐破壊（tidal_radius）と強度による分裂（tensile_strength）の行は表の完全性のために持つが、
 * 判定は src/physics/tde.ts と src/physics/cometImpact.ts が行う（ここでは評価しない）。
 *
 * 出典（境界値の目安）：
 *   - 白色矮星と重力崩壊の境（約 8 M☉）：Heger et al. (2003) ApJ 591, 288; Woosley, Heger & Weaver (2002) RMP 74, 1015
 *   - 中性子星と BH の親星の境（約 20〜25 M☉、単一の境界ではなく「爆発しやすさ」が質量で入り組む）：Sukhbold et al. (2016) ApJ 821, 38
 *   - チャンドラセカール質量（約 1.4 M☉）：Chandrasekhar (1931) ApJ 74, 81
 *   - 中性子星の最大質量（約 2.2〜2.5 M☉、不確か）：Rezzolla, Most & Weih (2018) ApJL 852, L25
 *   - 中性子星の典型的な質量 1.4 M☉：Özel & Freire (2016) ARA&A 54, 401
 */
import rulesJson from '../data/phaseTransitions.json';
import { whiteDwarfMassFromIFMR } from './stellarEvolution';

export const TRANSITION_TRIGGERS = ['track_end', 'mass_threshold', 'tidal_radius', 'tensile_strength'] as const;
export type TransitionTrigger = (typeof TRANSITION_TRIGGERS)[number];
export const REMNANTS = ['white_dwarf', 'neutron_star', 'black_hole', 'none'] as const;
export type RemnantKind = (typeof REMNANTS)[number];

export interface TransitionBoundary {
  valueSolar: number;
  rangeSolar: [number, number];
}

export interface TransitionRule {
  id: string;
  from: string;
  trigger: TransitionTrigger;
  quantity?: 'initialMass' | 'mass';
  min?: string;
  max?: string;
  /** 遷移の道筋（i18n：stellarEvolution.fateStages.<id>） */
  path: string[];
  remnant: RemnantKind;
}

function fail(msg: string): never {
  throw new Error(`invalid phase transition JSON: ${msg}`);
}

export function parsePhaseTransitionRules(json: unknown): { boundaries: Record<string, TransitionBoundary>; rules: TransitionRule[] } {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const root = json as Record<string, unknown>;
  const b = root.boundaries as Record<string, unknown> | undefined;
  if (typeof b !== 'object' || b === null) fail('boundaries');
  const boundaries: Record<string, TransitionBoundary> = {};
  for (const [id, v] of Object.entries(b)) {
    const o = v as Record<string, unknown>;
    const range = o?.rangeSolar;
    if (typeof o?.valueSolar !== 'number' || !Array.isArray(range) || range.length !== 2) fail(`boundaries.${id}`);
    const [lo, hi] = range as unknown[];
    if (typeof lo !== 'number' || typeof hi !== 'number' || !(lo <= o.valueSolar && o.valueSolar <= hi)) fail(`boundaries.${id}.rangeSolar`);
    boundaries[id] = { valueSolar: o.valueSolar, rangeSolar: [lo, hi] };
  }
  if (!Array.isArray(root.rules)) fail('rules');
  const ids = new Set<string>();
  const rules = root.rules.map((r: unknown, i: number): TransitionRule => {
    const o = r as Record<string, unknown>;
    if (typeof o?.id !== 'string' || ids.has(o.id)) fail(`rules[${i}].id`);
    ids.add(o.id);
    if (typeof o.from !== 'string') fail(`rules[${i}].from`);
    const trigger = o.trigger;
    if (typeof trigger !== 'string' || !(TRANSITION_TRIGGERS as readonly string[]).includes(trigger)) fail(`rules[${i}].trigger`);
    for (const key of ['min', 'max'] as const) {
      if (o[key] !== undefined && (typeof o[key] !== 'string' || !(o[key] as string in boundaries))) fail(`rules[${i}].${key}`);
    }
    if (o.quantity !== undefined && o.quantity !== 'initialMass' && o.quantity !== 'mass') fail(`rules[${i}].quantity`);
    if (!Array.isArray(o.path) || o.path.length === 0 || o.path.some((s) => typeof s !== 'string')) fail(`rules[${i}].path`);
    const remnant = o.remnant;
    if (typeof remnant !== 'string' || !(REMNANTS as readonly string[]).includes(remnant)) fail(`rules[${i}].remnant`);
    const rule: TransitionRule = { id: o.id, from: o.from, trigger: trigger as TransitionTrigger, path: o.path as string[], remnant: remnant as RemnantKind };
    if (o.quantity) rule.quantity = o.quantity as 'initialMass' | 'mass';
    if (o.min) rule.min = o.min as string;
    if (o.max) rule.max = o.max as string;
    return rule;
  });
  return { boundaries, rules };
}

const PARSED = parsePhaseTransitionRules(rulesJson);
export const PHASE_TRANSITION_RULES: readonly TransitionRule[] = PARSED.rules;
export const TRANSITION_BOUNDARIES = PARSED.boundaries as Record<
  'massiveStar' | 'blackHoleProgenitor' | 'chandrasekhar' | 'neutronStarMax',
  TransitionBoundary
>;

export interface TransitionContext {
  trigger: TransitionTrigger;
  initialMassSolar?: number;
  massSolar?: number;
}

/** 起点クラス from と状況に合う規則（なければ null）。値が使った境界の不確かさの幅に入れば uncertain */
export function evaluateTransition(from: string, ctx: TransitionContext): { rule: TransitionRule; uncertain: boolean } | null {
  for (const rule of PHASE_TRANSITION_RULES) {
    if (rule.from !== from || rule.trigger !== ctx.trigger || !rule.quantity) continue;
    const value = rule.quantity === 'initialMass' ? ctx.initialMassSolar : ctx.massSolar;
    if (value === undefined || !Number.isFinite(value)) continue;
    const lo = rule.min ? PARSED.boundaries[rule.min] : undefined;
    const hi = rule.max ? PARSED.boundaries[rule.max] : undefined;
    if (lo && value < lo.valueSolar) continue;
    if (hi && value >= hi.valueSolar) continue;
    const inside = (b: TransitionBoundary | undefined) => !!b && value >= b.rangeSolar[0] && value <= b.rangeSolar[1];
    return { rule, uncertain: inside(lo) || inside(hi) };
  }
  return null;
}

/** 主系列の初期質量から最期（進化トラックの終端の規則）を求める */
export function stellarFate(initialMassSolar: number): { ruleId: string; path: string[]; remnant: RemnantKind; uncertain: boolean } {
  const r = evaluateTransition('main_sequence', { trigger: 'track_end', initialMassSolar });
  if (!r) throw new Error(`no transition rule for ${initialMassSolar} M☉`);
  return { ruleId: r.rule.id, path: r.rule.path, remnant: r.rule.remnant, uncertain: r.uncertain };
}

/** 典型的な中性子星の質量 [M☉] */
export const TYPICAL_NEUTRON_STAR_MASS = 1.4;

/** 残骸の質量 [M☉]：白色矮星は初期–最終質量関係、中性子星は典型値、BH は不確かなので null */
export function remnantMassSolar(initialMassSolar: number): { remnant: RemnantKind; valueSolar: number | null } {
  const { remnant } = stellarFate(initialMassSolar);
  if (remnant === 'white_dwarf') return { remnant, valueSolar: whiteDwarfMassFromIFMR(initialMassSolar) };
  if (remnant === 'neutron_star') return { remnant, valueSolar: TYPICAL_NEUTRON_STAR_MASS };
  return { remnant, valueSolar: null };
}
