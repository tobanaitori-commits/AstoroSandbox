// 小惑星の大気突入を地表から見る（ADR 0039）
import { describe, expect, it } from 'vitest';
import { CHELYABINSK } from '../src/physics/cometImpact';
import { Fireball, fireballMagnitude, luminousEfficiency, type ImpactScenario } from '../src/physics/fireball';

const scen: ImpactScenario = {
  body: 2,
  t0S: 10,
  azimuthDeg: 180,
  distanceKm: 40,
  headingDeg: 279,
  diameterM: CHELYABINSK.diameterM,
  speedKmS: CHELYABINSK.speedKmS,
  entryAngleDeg: CHELYABINSK.entryAngleDeg,
  densityKgM3: CHELYABINSK.densityKgM3,
  strengthPa: CHELYABINSK.tensileStrengthPa,
};

describe('発光効率と等級', () => {
  it('τ = 0.12 E^0.115（Brown et al. 2002）：1 kt で 0.12、500 kt で約 0.25', () => {
    expect(luminousEfficiency(1)).toBeCloseTo(0.12, 6);
    expect(luminousEfficiency(500)).toBeCloseTo(0.245, 2);
  });
  it('太陽と同じ放射照度なら −26.74 等、距離 10 倍で 5 等暗い', () => {
    const d = 1.495978707e8;
    const P = 1361 * 4 * Math.PI * (d * 1000) ** 2;
    expect(fireballMagnitude(P, d)).toBeCloseTo(-26.74, 6);
    expect(fireballMagnitude(1e12, 100) - fireballMagnitude(1e12, 10)).toBeCloseTo(5, 9);
  });
});

describe('チェリャビンスク級の火球', () => {
  const f = new Fireball(scen, 6371);
  it('いちばん明るい時は 100 km から見て −26〜−30 等（観測：絶対等級 約 −28、Brown et al. 2013）', () => {
    let best = Infinity;
    for (let t = 0; t < f.endTime; t += 0.05) {
      const p = f.at(t);
      if (p) best = Math.min(best, fireballMagnitude(p.powerW, 100));
    }
    expect(best).toBeLessThan(-26);
    expect(best).toBeGreaterThan(-30);
  });
  it('いちばん明るい所の真下は観測者から方位 180°・40 km（南）、高さは 25〜35 km', () => {
    let bestP = 0;
    let pos: number[] = [];
    for (let t = 0; t < f.endTime; t += 0.02) {
      const p = f.at(t);
      if (p && p.powerW > bestP) {
        bestP = p.powerW;
        pos = p.pos;
      }
    }
    expect(pos[0]).toBeCloseTo(0, 0);
    expect(pos[1]).toBeCloseTo(-40, 0);
    expect(pos[2]).toBeGreaterThan(25);
    expect(pos[2]).toBeLessThan(35);
  });
  it('方位 279° へ飛ぶ：時間とともに西へ、下へ', () => {
    const a = f.at(1)!;
    const b = f.at(5)!;
    expect(b.pos[0]).toBeLessThan(a.pos[0]);
    expect(b.pos[2]).toBeLessThan(a.pos[2]);
    expect(f.at(-1)).toBeNull();
  });
});
