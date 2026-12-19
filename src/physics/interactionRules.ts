/**
 * 天体同士の相互作用の規則表（ADR 0044、SPEC §8.3 の拡張）。規則はデータ（src/data/interactionRules.json）。three.js 非依存。
 *
 * 行は「種類の組・きっかけ・条件 → 結果」。組の 1 つ目が吸い込む側（absorber）。"*" はどの種類でも。
 * 上から順に調べ、最初に当てはまった行を使う。**表にない組み合わせは uncomputed**（物理として描かず「未計算」と出す）。
 * tensileStrengthPa・fragments：彗星の潮汐分裂（breakup）の強度と破片の数（6D-4）。
 * maxMassRatio：小さい方の質量 / 大きい方の質量の上限（例：惑星に落ちる小惑星は 10⁻³ まで。月と地球のような巨大衝突は未計算）[APPROXIMATION]。
 * 単位：太陽単位（質量 M☉、長さ R☉）。
 */
import rulesJson from '../data/interactionRules.json';
import { BODY_CLASSES, type BodyClass } from '../world/bodies';

export const INTERACTION_TRIGGERS = ['contact', 'tidal'] as const;
export type InteractionTrigger = (typeof INTERACTION_TRIGGERS)[number];
// split：彗星の核の一部が惑星のそばではがれる（規則の表ではなく world が起こす、ADR 0075）
export const INTERACTION_OUTCOMES = ['merge', 'swallow', 'tidal_disruption', 'breakup', 'atmospheric_entry', 'split', 'uncomputed'] as const;
export type InteractionOutcome = (typeof INTERACTION_OUTCOMES)[number];

type ClassSel = BodyClass | '*' | BodyClass[];

export interface InteractionRule {
  id: string;
  pair: [ClassSel, ClassSel];
  trigger: InteractionTrigger;
  outcome: InteractionOutcome;
  maxMassRatio?: number;
  /** 分裂（breakup）：核の引張強度 [Pa]（SL9 の既定 30 Pa、cometImpact.ts）[APPROXIMATION] */
  tensileStrengthPa?: number;
  /** 分裂（breakup）：破片の数（SL9 の 21 個）[OBSERVED] */
  fragments?: number;
}

/** 判定に使う天体の量 */
export interface PairBody {
  cls: BodyClass;
  mass: number;
  radius: number;
}

export interface RuleResult {
  outcome: InteractionOutcome;
  rule: InteractionRule | null;
  /** 吸い込む側・残る側（0 = 1 つ目の引数、1 = 2 つ目） */
  absorber: 0 | 1;
}

function fail(msg: string): never {
  throw new Error(`invalid interaction rules JSON: ${msg}`);
}

function parseSel(v: unknown, where: string): ClassSel {
  if (v === '*') return '*';
  const ok = (x: unknown): x is BodyClass => typeof x === 'string' && (BODY_CLASSES as readonly string[]).includes(x);
  if (ok(v)) return v;
  if (Array.isArray(v) && v.length > 0 && v.every(ok)) return [...v];
  fail(where);
}

export function parseInteractionRules(json: unknown): InteractionRule[] {
  const root = json as { rules?: unknown };
  if (typeof root !== 'object' || root === null || !Array.isArray(root.rules)) fail('rules');
  const ids = new Set<string>();
  return root.rules.map((r: unknown, i: number) => {
    const o = r as Record<string, unknown>;
    if (typeof o?.id !== 'string' || ids.has(o.id)) fail(`rules[${i}].id`);
    ids.add(o.id);
    if (!Array.isArray(o.pair) || o.pair.length !== 2) fail(`rules[${i}].pair`);
    const pair: [ClassSel, ClassSel] = [parseSel(o.pair[0], `rules[${i}].pair[0]`), parseSel(o.pair[1], `rules[${i}].pair[1]`)];
    if (!(INTERACTION_TRIGGERS as readonly unknown[]).includes(o.trigger)) fail(`rules[${i}].trigger`);
    if (!(INTERACTION_OUTCOMES as readonly unknown[]).includes(o.outcome)) fail(`rules[${i}].outcome`);
    const rule: InteractionRule = { id: o.id, pair, trigger: o.trigger as InteractionTrigger, outcome: o.outcome as InteractionOutcome };
    if (o.maxMassRatio !== undefined) {
      if (typeof o.maxMassRatio !== 'number' || !(o.maxMassRatio > 0)) fail(`rules[${i}].maxMassRatio`);
      rule.maxMassRatio = o.maxMassRatio;
    }
    if (o.tensileStrengthPa !== undefined) {
      if (typeof o.tensileStrengthPa !== 'number' || !(o.tensileStrengthPa > 0)) fail(`rules[${i}].tensileStrengthPa`);
      rule.tensileStrengthPa = o.tensileStrengthPa;
    }
    if (o.fragments !== undefined) {
      if (typeof o.fragments !== 'number' || !Number.isInteger(o.fragments) || o.fragments < 2) fail(`rules[${i}].fragments`);
      rule.fragments = o.fragments;
    }
    return rule;
  });
}

export const INTERACTION_RULES: readonly InteractionRule[] = parseInteractionRules(rulesJson);

const matches = (sel: ClassSel, c: BodyClass) => sel === '*' || sel === c || (Array.isArray(sel) && sel.includes(c));

function ratioOk(rule: InteractionRule, big: PairBody, small: PairBody): boolean {
  if (rule.maxMassRatio === undefined) return true;
  if (!(small.mass <= big.mass)) return false;
  return big.mass > 0 ? small.mass / big.mass <= rule.maxMassRatio : small.mass === 0;
}

/** きっかけ trigger の組 (a, b) の結果。どちらの順でも当てはめる */
export function interactionOutcome(trigger: InteractionTrigger, a: PairBody, b: PairBody, rules: readonly InteractionRule[] = INTERACTION_RULES): RuleResult {
  for (const rule of rules) {
    if (rule.trigger !== trigger) continue;
    if (matches(rule.pair[0], a.cls) && matches(rule.pair[1], b.cls) && ratioOk(rule, a, b)) return { outcome: rule.outcome, rule, absorber: 0 };
    if (matches(rule.pair[0], b.cls) && matches(rule.pair[1], a.cls) && ratioOk(rule, b, a)) return { outcome: rule.outcome, rule, absorber: 1 };
  }
  return { outcome: 'uncomputed', rule: null, absorber: a.mass >= b.mass ? 0 : 1 };
}

export function contactOutcome(a: PairBody, b: PairBody, rules?: readonly InteractionRule[]): RuleResult {
  return interactionOutcome('contact', a, b, rules);
}
