import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/interactionRules.json';
import { INTERACTION_RULES, contactOutcome, parseInteractionRules, type PairBody } from '../src/physics/interactionRules';
import { EARTH_MASS, EARTH_RADIUS, JUPITER_MASS, KM } from '../src/world/units';

const bh = (mass = 10): PairBody => ({ cls: 'black_hole', mass, radius: 2 * mass * 2.12e-6 });
const star = (mass = 1): PairBody => ({ cls: 'star', mass, radius: 1 });
const planet = (mass = EARTH_MASS, radius = EARTH_RADIUS): PairBody => ({ cls: 'planet', mass, radius });
const comet: PairBody = { cls: 'comet', mass: 1e-20, radius: 3 * KM };
const probe: PairBody = { cls: 'probe', mass: 0, radius: 0 };
const ns: PairBody = { cls: 'neutron_star', mass: 1.4, radius: 12 * KM };

describe('相互作用の規則表（ADR 0044）', () => {
  it('JSON を読める・id は重ならない', () => {
    const r = parseInteractionRules(rulesJson);
    expect(r.length).toBe(INTERACTION_RULES.length);
    expect(new Set(r.map((x) => x.id)).size).toBe(r.length);
  });

  it('不正な JSON は例外', () => {
    expect(() => parseInteractionRules({ rules: [{ id: 'x', pair: ['star', 'nope'], trigger: 'contact', outcome: 'swallow' }] })).toThrow();
    expect(() => parseInteractionRules({ rules: [{ id: 'x', pair: ['star', 'planet'], trigger: 'contact', outcome: 'explode' }] })).toThrow();
  });

  it('BH に落ちる天体は吸い込まれる（どちらの順でも、吸い込む側は BH）', () => {
    for (const other of [star(), planet(), comet, probe, ns]) {
      const r1 = contactOutcome(bh(), other);
      expect(r1.outcome).toBe('swallow');
      expect(r1.absorber).toBe(0);
      const r2 = contactOutcome(other, bh());
      expect(r2.outcome).toBe('swallow');
      expect(r2.absorber).toBe(1);
    }
  });

  it('恒星に落ちる惑星・彗星・探査機は吸い込まれる', () => {
    expect(contactOutcome(star(), planet(JUPITER_MASS, 0.1)).outcome).toBe('swallow');
    expect(contactOutcome(comet, star()).outcome).toBe('swallow');
    expect(contactOutcome(comet, star()).absorber).toBe(1);
    expect(contactOutcome(probe, star()).outcome).toBe('swallow');
  });

  it('惑星に落ちる小天体・探査機は吸い込まれる（質量の比が小さいとき）', () => {
    // 彗星・小惑星は大気突入（大気のない惑星ではワールドが吸い込みにする）、探査機は吸い込み
    expect(contactOutcome(planet(), comet).outcome).toBe('atmospheric_entry');
    expect(contactOutcome(planet(), probe).outcome).toBe('swallow');
    // 小惑星（惑星の種類で質量の小さいもの）
    expect(contactOutcome(planet(1e-20, 0.1 * KM), planet()).outcome).toBe('atmospheric_entry');
    // 質量の比 10⁻⁶〜10⁻³ は大気突入ではなく吸い込み（大きな衝突）
    expect(contactOutcome(planet(1e-4 * EARTH_MASS, 500 * KM), planet()).rule!.id).toBe('planet_impact_small');
    expect(contactOutcome(planet(1e-20, 0.1 * KM), planet()).absorber).toBe(1);
  });

  it('表にない組は未計算：恒星どうし・惑星どうし（巨大衝突）・彗星どうし・恒星と中性子星', () => {
    expect(contactOutcome(star(), star()).outcome).toBe('uncomputed');
    expect(contactOutcome(planet(), planet()).outcome).toBe('uncomputed');
    expect(contactOutcome(comet, comet).outcome).toBe('uncomputed');
    expect(contactOutcome(star(), ns).outcome).toBe('uncomputed');
  });

  it('BH どうし・中性子星どうしは合体（6D-2 / ADR 0087）', () => {
    expect(contactOutcome(bh(10), bh(20)).outcome).toBe('merge');
    const nsRes = contactOutcome(ns, ns);
    expect(nsRes.outcome).toBe('merge');
    expect(nsRes.rule?.id).toBe('ns_ns_merge');
  });
});
