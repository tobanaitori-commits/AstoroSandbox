/**
 * ガス惑星・氷惑星の雲頂に浮かぶ・天王星と海王星の見た目・衛星の見た目（ADR 0058）。
 * 単位系：sandbox は太陽単位（R☉・M☉）、大気は m。
 */
import { describe, expect, it } from 'vitest';
import { closeKindOf, closeViewParams, planetMapOf, standKindOf } from '../src/render/sandbox/closeRouting';
import { GAS_GIANT_ATMOSPHERE, ICE_GIANT_ATMOSPHERE, opticalDepthAlongRay } from '../src/physics/atmosphereScattering';
import { clampSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { EARTH_MASS, KM } from '../src/world/units';

const planet = (id: number, earthMasses: number, radiusKm: number, rotationHours = 10): BodySpec =>
  clampSpec({ id, name: '', class: 'planet', mass: earthMasses * EARTH_MASS, radius: radiusKm * KM, flattening: 0, rotationHours, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 });

const jupiter = planet(1, 317.83, 71492);
const uranus = planet(2, 14.536, 25559, -17.24);
const neptune = planet(3, 17.147, 24764, 16.11);
const europa = planet(4, 3202.72 / 398600.4418, 1560.8, 85.2);
const titan = planet(5, 8978.14 / 398600.4418, 2574.7, 382.7);

describe('ガス惑星に立つ（雲頂に浮かぶ）', () => {
  it('外からはガス惑星のシェーダー、立つあいだは岩石の描画。立てる天体になる', () => {
    for (const s of [jupiter, uranus, neptune]) {
      expect(closeKindOf(s)).toBe('gas_giant');
      expect(closeKindOf(s, true)).toBe('rocky');
      expect(standKindOf(s)).toBe('rocky');
    }
  });
  it('区分：40 地球質量より重いとガス惑星、軽いと氷惑星。溶岩はない', () => {
    const j = closeViewParams(jupiter, deriveBody(jupiter), 0, undefined, true);
    expect(j.view).toBe('rocky');
    expect(j.rocky?.climate.regime).toBe('gas');
    expect(j.rocky?.climate.lava).toBe(false);
    const u = closeViewParams(uranus, deriveBody(uranus), 0, undefined, true);
    expect(u.rocky?.climate.regime).toBe('ice');
    expect(u.ice).toBe(true);
    expect(u.map).toBe('uranus');
  });
  it('天王星・海王星を質量と半径で見分ける', () => {
    expect(planetMapOf(uranus, deriveBody(uranus))).toBe('uranus');
    expect(planetMapOf(neptune, deriveBody(neptune))).toBe('neptune');
    expect(planetMapOf(jupiter, deriveBody(jupiter))).toBe('jupiter');
  });
});

describe('衛星の見た目', () => {
  it('見分けた衛星は区分を表のもので上書きし、見た目を渡す', () => {
    const e = closeViewParams(europa, deriveBody(europa), 0);
    expect(e.rocky?.climate.regime).toBe('airless');
    expect(e.look?.lineae).toBeGreaterThan(0);
    const t = closeViewParams(titan, deriveBody(titan), 0);
    expect(t.rocky?.climate.regime).toBe('thin');
    expect(t.look?.haze).toBe(1);
  });
});

describe('雲頂より上の大気の光学的厚さ（天頂）', () => {
  const tau = (a: typeof GAS_GIANT_ATMOSPHERE) => {
    const d = opticalDepthAlongRay([0, a.planetRadiusM, 0], [0, 1, 0], a, 4000);
    return [0, 1, 2].map((i) => d.rayleigh[i] + d.mie + d.ozone[i] + d.mieAbsorption[i]);
  };
  it('木星：緑で 0.1〜0.6（青く散乱しつつ、太陽は白く見える）', () => {
    const g = tau(GAS_GIANT_ATMOSPHERE)[1];
    expect(g).toBeGreaterThan(0.1);
    expect(g).toBeLessThan(0.6);
  });
  it('氷惑星：メタンが赤を強く吸い、赤 > 緑 > 青の吸収', () => {
    const a = ICE_GIANT_ATMOSPHERE;
    const d = opticalDepthAlongRay([0, a.planetRadiusM, 0], [0, 1, 0], a, 4000);
    expect(d.ozone[0]).toBeGreaterThan(d.ozone[1]);
    expect(d.ozone[1]).toBeGreaterThan(d.ozone[2]);
    expect(d.ozone[0]).toBeGreaterThan(0.5);
  });
});
