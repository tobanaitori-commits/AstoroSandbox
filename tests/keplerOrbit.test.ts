import { describe, expect, it } from 'vitest';
import {
  defaultSafeOrbit,
  eclToSandbox,
  orbitalElementsToState,
  orbitalPeriodSeconds,
  sandboxToEcl,
  stateToOrbitalElements,
  type OrbitalElements,
} from '../src/physics/keplerOrbit';
import { orbitPolyline } from '../src/physics/orbitPath';
import { parseScene } from '../src/world/scene';
import { solarSystemScene } from '../src/world/solarSystem';
import { AU, EARTH_MASS, T0_SECONDS, YEAR } from '../src/world/units';

const norm = (v: readonly number[]) => Math.hypot(v[0], v[1], v[2]);
const cross = (a: readonly number[], b: readonly number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const angleDiffDeg = (a: number, b: number) => {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  return Math.abs(d);
};

describe('keplerOrbit', () => {
  it('sandboxToEcl ↔ eclToSandbox preserves norms, cross products, and is an exact inverse', () => {
    const u = [1.2, -3.4, 5.6];
    const w = [-0.7, 2.1, 0.9];
    expect(eclToSandbox(sandboxToEcl(u))).toEqual(u);
    const cuw = cross(u, w);
    const cecl = cross(sandboxToEcl(u), sandboxToEcl(w));
    const back = eclToSandbox(cecl);
    expect(back[0]).toBeCloseTo(cuw[0], 12);
    expect(back[1]).toBeCloseTo(cuw[1], 12);
    expect(back[2]).toBeCloseTo(cuw[2], 12);
  });

  it('prograde equatorial orbit has angular momentum h along +y (ecliptic north)', () => {
    const mu = 1;
    const st = orbitalElementsToState({ a: 215, e: 0, incDeg: 0, omegaDeg: 0, argpDeg: 0, nuDeg: 0 }, mu)!;
    expect(st).not.toBeNull();
    const h = cross(st.r, st.v);
    expect(h[0]).toBeCloseTo(0, 12);
    expect(h[1]).toBeGreaterThan(0);
    expect(h[2]).toBeCloseTo(0, 12);
  });

  it('exact round-trip for general inclined elliptical, retrograde, equatorial, and circular orbits', () => {
    const mu = 1.0005;
    const cases: OrbitalElements[] = [
      { a: 215, e: 0.45, incDeg: 35, omegaDeg: 120, argpDeg: 250, nuDeg: 73 },
      { a: 500, e: 0.72, incDeg: 145, omegaDeg: 210, argpDeg: 40, nuDeg: 305 },
      { a: 120, e: 0.6, incDeg: 0, omegaDeg: 0, argpDeg: 95, nuDeg: 310 },
      { a: 180, e: 0, incDeg: 60, omegaDeg: 40, argpDeg: 0, nuDeg: 210 },
      { a: 250, e: 0, incDeg: 0, omegaDeg: 0, argpDeg: 0, nuDeg: 142 },
      { a: 250, e: 0, incDeg: 180, omegaDeg: 0, argpDeg: 0, nuDeg: 88 },
    ];
    for (const el of cases) {
      const st = orbitalElementsToState(el, mu)!;
      expect(st).not.toBeNull();
      const back = stateToOrbitalElements(st.r, st.v, mu)!;
      expect(back).not.toBeNull();
      expect(back.bound).toBe(true);
      expect(back.a).toBeCloseTo(el.a, 8);
      expect(back.e).toBeCloseTo(el.e, 9);
      expect(back.incDeg).toBeCloseTo(el.incDeg, 9);
      if (el.incDeg > 1e-3 && el.incDeg < 179.999) {
        expect(angleDiffDeg(back.omegaDeg, el.omegaDeg)).toBeLessThan(1e-7);
      }
      if (el.e > 1e-4) {
        expect(angleDiffDeg(back.argpDeg, el.argpDeg)).toBeLessThan(1e-7);
      }
      expect(angleDiffDeg(back.nuDeg, el.nuDeg)).toBeLessThan(1e-7);

      // Vis-viva check: |v|^2 = μ(2/r - 1/a)
      const rMag = norm(st.r);
      const vMag = norm(st.v);
      expect(vMag * vMag).toBeCloseTo(mu * (2 / rMag - 1 / el.a), 9);
    }
  });

  it('periapsis a(1-e) occurs at ν = 0° and apoapsis a(1+e) at ν = 180°', () => {
    const mu = 2;
    const base = { a: 300, e: 0.65, incDeg: 28, omegaDeg: 55, argpDeg: 140 };
    const peri = orbitalElementsToState({ ...base, nuDeg: 0 }, mu)!;
    const apo = orbitalElementsToState({ ...base, nuDeg: 180 }, mu)!;
    expect(norm(peri.r)).toBeCloseTo(base.a * (1 - base.e), 9);
    expect(norm(apo.r)).toBeCloseTo(base.a * (1 + base.e), 9);
    const orb = stateToOrbitalElements(peri.r, peri.v, mu)!;
    expect(orb.periapsis).toBeCloseTo(base.a * (1 - base.e), 9);
    expect(orb.apoapsis!).toBeCloseTo(base.a * (1 + base.e), 9);
  });

  it('varying ν moves the body strictly along the locked orbit polyline without altering (a, e, i, Ω, ω)', () => {
    const mu = 1;
    const shape = { a: 320, e: 0.55, incDeg: 42, omegaDeg: 77, argpDeg: 195 };
    const ref = orbitalElementsToState({ ...shape, nuDeg: 0 }, mu)!;
    const poly = orbitPolyline(ref.r, ref.v, mu, 512);
    expect(poly.length).toBe(513 * 3);

    for (const nuDeg of [0, 45, 90, 135, 180, 270, 359]) {
      const st = orbitalElementsToState({ ...shape, nuDeg }, mu)!;
      const orb = stateToOrbitalElements(st.r, st.v, mu)!;
      expect(orb.a).toBeCloseTo(shape.a, 8);
      expect(orb.e).toBeCloseTo(shape.e, 9);
      expect(orb.incDeg).toBeCloseTo(shape.incDeg, 9);
      expect(angleDiffDeg(orb.omegaDeg, shape.omegaDeg)).toBeLessThan(1e-7);
      expect(angleDiffDeg(orb.argpDeg, shape.argpDeg)).toBeLessThan(1e-7);
      expect(angleDiffDeg(orb.nuDeg, nuDeg)).toBeLessThan(1e-7);

      let minDist = Infinity;
      for (let k = 0; k < poly.length; k += 3) {
        const d = Math.hypot(st.r[0] - poly[k], st.r[1] - poly[k + 1], st.r[2] - poly[k + 2]);
        if (d < minDist) minDist = d;
      }
      expect(minDist).toBeLessThan(1e-2 * shape.a);
    }
  });

  it('identifies Earth and Mars osculating elements in solarSystemScene with standard AU & inclination', () => {
    const doc = parseScene(solarSystemScene(new Date('2026-06-21T00:00:00Z')));
    const sun = doc.bodies.find((b) => b.spec.name === 'Sun')!;
    const earth = doc.bodies.find((b) => b.spec.name === 'Earth')!;
    const mars = doc.bodies.find((b) => b.spec.name === 'Mars')!;

    const eOrb = stateToOrbitalElements(
      [earth.position[0] - sun.position[0], earth.position[1] - sun.position[1], earth.position[2] - sun.position[2]],
      [earth.velocity[0] - sun.velocity[0], earth.velocity[1] - sun.velocity[1], earth.velocity[2] - sun.velocity[2]],
      1 + EARTH_MASS,
    )!;
    expect(eOrb.bound).toBe(true);
    expect(eOrb.a / AU).toBeCloseTo(1.0, 2);
    expect(eOrb.e).toBeCloseTo(0.0167, 2);
    expect(eOrb.incDeg).toBeLessThan(0.1);
    expect(eOrb.periodS! / (YEAR * T0_SECONDS)).toBeCloseTo(1.0, 2);

    const marsMass = mars.spec.class === 'planet' ? mars.spec.mass : 0;
    const mOrb = stateToOrbitalElements(
      [mars.position[0] - sun.position[0], mars.position[1] - sun.position[1], mars.position[2] - sun.position[2]],
      [mars.velocity[0] - sun.velocity[0], mars.velocity[1] - sun.velocity[1], mars.velocity[2] - sun.velocity[2]],
      1 + marsMass,
    )!;
    expect(mOrb.bound).toBe(true);
    expect(mOrb.a / AU).toBeCloseTo(1.524, 2);
    expect(mOrb.e).toBeCloseTo(0.0934, 2);
    expect(mOrb.incDeg).toBeCloseTo(1.85, 1);
  });

  it('handles hyperbolic trajectories, radial plunges, and safe circular defaults', () => {
    const hyp = stateToOrbitalElements([100, 0, 0], [0, 0, -Math.sqrt((2 * 1) / 100) * 1.4], 1)!;
    expect(hyp).not.toBeNull();
    expect(hyp.bound).toBe(false);
    expect(hyp.e).toBeGreaterThan(1);
    expect(hyp.apoapsis).toBeNull();
    expect(hyp.periodS).toBeNull();

    expect(stateToOrbitalElements([100, 0, 0], [0, 0, 0], 1)).toBeNull();
    expect(orbitalElementsToState({ a: 100, e: 1.0, incDeg: 0, omegaDeg: 0, argpDeg: 0, nuDeg: 0 }, 1)).toBeNull();
    expect(orbitalPeriodSeconds(AU, 1) / (YEAR * T0_SECONDS)).toBeCloseTo(1.0, 4);

    const safe = defaultSafeOrbit([0, 0, 10], 25);
    expect(safe.a).toBe(25);
    expect(safe.e).toBe(0);
    expect(safe.nuDeg).toBeCloseTo(270, 9);
  });
});
