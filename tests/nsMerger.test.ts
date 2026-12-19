import { describe, expect, it } from 'vitest';
import { nsMergerOutcome, nsMergerRemnantMass } from '../src/physics/nsMerger';
import { schwarzschildRadiusKm } from '../src/physics/schwarzschild';

describe('中性子星どうしの合体（ADR 0087）', () => {
  it('質量の放出・放射：等質量 1.4 + 1.4 M☉ で 3 % 減（2.716 M☉）、質量比が大きい極限では 0 % に近づく', () => {
    expect(nsMergerRemnantMass(1.4, 1.4)).toBeCloseTo(2.8 * 0.97, 12);
    expect(nsMergerRemnantMass(2.0, 1e-6) / (2.0 + 1e-6)).toBeCloseTo(1, 9);
  });

  it('軽い組（1.0 + 1.0 M☉ → 1.94 M☉）：重い中性子星（heavy_ns）として残り、高速自転する', () => {
    const out = nsMergerOutcome(1.0, 1.0, 12, 12, 10, 20);
    expect(out.remnantClass).toBe('neutron_star');
    expect(out.regime).toBe('heavy_ns');
    expect(out.uncertain).toBe(false);
    expect(out.remnantMassSolar).toBeCloseTo(1.94, 12);
    expect(out.remnantSpin).toBe(0);
    expect(out.remnantSpinHz).toBeGreaterThanOrEqual(500);
    expect(out.remnantSpinHz).toBeLessThanOrEqual(716);
    expect(out.remnantRadiusKm).toBeGreaterThan(1.03 * schwarzschildRadiusKm(out.remnantMassSolar));
    expect(out.remnantRadiusKm).toBeLessThanOrEqual(14);
  });

  it('典型的な組（1.4 + 1.4 M☉ → 2.716 M☉）：遅延 BH 崩壊（delayed_bh、不確か）', () => {
    const out = nsMergerOutcome(1.4, 1.4, 12, 12, 0, 0);
    expect(out.remnantClass).toBe('black_hole');
    expect(out.regime).toBe('delayed_bh');
    expect(out.uncertain).toBe(true);
    expect(out.remnantMassSolar).toBeCloseTo(2.716, 12);
    expect(out.remnantSpin).toBeCloseTo(0.687, 3);
  });

  it('重い組（1.8 + 1.8 M☉ → 3.492 M☉）：即座に BH へ崩壊（prompt_bh、確定的）', () => {
    const out = nsMergerOutcome(1.8, 1.8, 12, 12, 0, 0);
    expect(out.remnantClass).toBe('black_hole');
    expect(out.regime).toBe('prompt_bh');
    expect(out.uncertain).toBe(false);
    expect(out.remnantMassSolar).toBeCloseTo(3.492, 12);
    expect(out.remnantSpin).toBeCloseTo(0.687, 3);
  });

  it('即時崩壊の境界付近（1.6 + 1.6 M☉ → 3.104 M☉）：prompt_bh かつ不確か', () => {
    const out = nsMergerOutcome(1.6, 1.6, 12, 12, 0, 0);
    expect(out.remnantClass).toBe('black_hole');
    expect(out.regime).toBe('prompt_bh');
    expect(out.uncertain).toBe(true);
    expect(out.remnantMassSolar).toBeCloseTo(3.104, 12);
  });

  it('非対称な組（2.0 + 1.0 M☉）：質量損失と残骸スピンが等質量より小さい', () => {
    const out = nsMergerOutcome(2.0, 1.0, 12, 12, 0, 0);
    expect(out.remnantClass).toBe('black_hole');
    expect(out.remnantMassSolar).toBeGreaterThan(3.0 * 0.97);
    expect(out.remnantMassSolar).toBeLessThan(3.0);
    expect(out.remnantSpin).toBeLessThan(0.687);
    expect(out.remnantSpin).toBeGreaterThan(0);
  });
});
