/**
 * Milestone 2C：コンパクト天体とガス惑星の物理（SPEC §11）。
 * 単位系：中性子星の幾何は u = R_s/R（無次元）、角度は rad。天体諸元は M☉ / M_J / M⊕, km, K, SI。
 * 基準：Pechenick, Ftaclas & Cohen (1983) ApJ 274, 846 の光線曲げ積分、Beloborodov (2002) ApJ 566, L85 の近似式。
 */
import { describe, expect, it } from 'vitest';
import {
  BROWN_DWARF,
  CHANDRASEKHAR_LIMIT_SOLAR,
  DEUTERIUM_BURNING_MIN_MJ,
  GAS_GIANT,
  HYDROGEN_BURNING_MIN_MJ,
  RING_INNER_RP,
  RING_OUTER_RP,
  WHITE_DWARF,
  brownDwarfProperties,
  fluidRocheLimit,
  gasGiantProperties,
  keplerAngularVelocity,
  keplerPeriodSeconds,
  ringOpticalDepth,
  whiteDwarfProperties,
} from '../src/physics/compactCatalog';
import {
  apparentRadiusKm,
  beloborodovBendingAngle,
  compactness,
  displaySpinHz,
  equatorialSurfaceSpeed,
  exactBendingAngle,
  maxVisibleAngle,
  pulsarAudioGainFromFlux,
  pulsarBeamFlux,
  pulsarMagneticAxis,
  surfaceRedshift,
  visibleSurfaceFraction,
} from '../src/physics/neutronStar';
import { integratePgNullGeodesic } from '../src/physics/pgGeodesic';
import { schwarzschildRadiusKm, staticTetrad } from '../src/physics/schwarzschild';

const DEG = Math.PI / 180;
const U_STD = compactness(1.4, 12);

describe('neutron star compactness, apparent radius and surface redshift (1.4 M☉, 12 km)', () => {
  it('R_s ≈ 4.135 km, u ≈ 0.3446', () => {
    expect(schwarzschildRadiusKm(1.4)).toBeCloseTo(4.135, 2);
    expect(U_STD).toBeCloseTo(0.3446, 3);
  });

  it('R_app = R/√(1 − u) > R (≈ 14.82 km, ×1.235)', () => {
    const app = apparentRadiusKm(12, U_STD);
    expect(app).toBeCloseTo(14.82, 1);
    expect(app / 12).toBeCloseTo(1.235, 2);
    expect(apparentRadiusKm(12, 0)).toBe(12);
  });

  it('1 + z = 1/√(1 − u)', () => {
    expect(1 + surfaceRedshift(U_STD)).toBeCloseTo(1 / Math.sqrt(1 - U_STD), 12);
    expect(surfaceRedshift(0)).toBe(0);
  });
});

describe('exact Schwarzschild light bending ψ(α)', () => {
  it('ψ(0) = 0 and ψ → α in the Newtonian limit u → 0', () => {
    expect(exactBendingAngle(0, U_STD)).toBe(0);
    for (const a of [5, 30, 60, 85, 89.9, 90]) {
      expect(exactBendingAngle(a * DEG, 0)).toBeCloseTo(a * DEG, 7);
      expect(exactBendingAngle(a * DEG, 1e-8)).toBeCloseTo(a * DEG, 6);
    }
    expect(visibleSurfaceFraction(0)).toBeCloseTo(0.5, 8);
  });

  it('matches the weak-field expansion ψ ≈ α + (u/2)·tan(α/2)·… to first order (Beloborodov slope)', () => {
    // 一次近似では 1 − cos ψ = (1 − cos α)(1 + u) なので dψ/du = (1 − cos α)/sin α = tan(α/2)
    const u = 1e-4;
    for (const a of [20, 50, 80]) {
      expect((exactBendingAngle(a * DEG, u) - a * DEG) / u).toBeCloseTo(Math.tan((a * DEG) / 2), 2);
    }
  });

  it('is continuous as α → 90° and increases with α', () => {
    expect(exactBendingAngle(89.999999 * DEG, U_STD)).toBeCloseTo(exactBendingAngle(90 * DEG, U_STD), 6);
    let prev = 0;
    for (let a = 5; a <= 90; a += 5) {
      const psi = exactBendingAngle(a * DEG, U_STD);
      expect(psi).toBeGreaterThan(prev);
      expect(psi).toBeGreaterThanOrEqual(a * DEG);
      prev = psi;
    }
  });

  it('Beloborodov 1 − cos ψ ≈ (1 − cos α)/(1 − u) agrees within 3% for R/R_s ≥ 2.5', () => {
    for (const ratio of [2.5, 3, 4, 6, 20]) {
      const u = 1 / ratio;
      for (let a = 5; a <= 90; a += 5) {
        const exact = 1 - Math.cos(exactBendingAngle(a * DEG, u));
        const approx = 1 - Math.cos(beloborodovBendingAngle(a * DEG, u));
        expect(Math.abs(approx / exact - 1), `R/Rs=${ratio} α=${a}`).toBeLessThan(0.03);
      }
    }
  });

  it('is undefined at or inside the photon sphere (R ≤ 1.5 R_s)', () => {
    expect(Number.isNaN(exactBendingAngle(1, 2 / 3))).toBe(true);
    expect(Number.isNaN(exactBendingAngle(1, 0.9))).toBe(true);
  });
});

describe('PG ray tracer (GPU の CPU 参照実装) と ψ(α) の照合', () => {
  it('a ray traced back from r = 400 R_s meets the surface at the angle given by ψ(α)', () => {
    const u = U_STD;
    const R = 1 / u; // R_s = 1 単位
    const rObs = 400;
    const x0: [number, number, number] = [0, 0, rObs];
    for (const a of [20, 60, 85]) {
      const b = (R * Math.sin(a * DEG)) / Math.sqrt(1 - u);
      const view = Math.asin((b * Math.sqrt(1 - 1 / rObs)) / rObs);
      const res = integratePgNullGeodesic(x0, null, {
        tetrad: staticTetrad(x0),
        localDirection: [Math.sin(view), 0, -Math.cos(view)],
        captureRadius: R,
        stepScale: 0.002,
      });
      expect(res.fate).toBe('captured');
      // 有限距離の観測者なので、無限遠までの残りの角 asin(b/r) を足す
      expect(Math.abs(res.sweptAngle + Math.asin(b / rObs) - exactBendingAngle(a * DEG, u)), `α=${a}`).toBeLessThan(3e-3);
    }
  });
});

describe('visible surface fraction (the far side is visible)', () => {
  it('ψ_max > 90° and about three quarters of the surface is visible at 1.4 M☉, 12 km', () => {
    expect(maxVisibleAngle(U_STD)).toBeGreaterThan(Math.PI / 2);
    const f = visibleSurfaceFraction(U_STD);
    expect(f).toBeCloseTo((1 - Math.cos(maxVisibleAngle(U_STD))) / 2, 12);
    expect(f).toBeGreaterThan(0.73);
    expect(f).toBeLessThan(0.76);
  });

  it('increases strictly with compactness until the whole surface is visible', () => {
    let prev = 0;
    for (let u = 0; u <= 0.551; u += 0.05) {
      const f = visibleSurfaceFraction(u);
      expect(f, `u=${u}`).toBeGreaterThan(prev);
      expect(f).toBeLessThan(1);
      prev = f;
    }
    // R ≲ 1.76 R_s では裏側の真後ろ（ψ = 180°）まで見える
    expect(visibleSurfaceFraction(0.62)).toBe(1);
  });
});

describe('pulsar lighthouse flux', () => {
  const HALF = 12 * DEG;
  const sample = (elev: number, tilt: number, n = 3600) =>
    Array.from({ length: n }, (_, i) => pulsarBeamFlux((2 * Math.PI * i) / n, elev, tilt, HALF));
  const peaks = (f: number[], threshold = 0.05) => {
    const out: number[] = [];
    for (let i = 0; i < f.length; i++) {
      const prev = f[(i - 1 + f.length) % f.length];
      const next = f[(i + 1) % f.length];
      if (f[i] > threshold && f[i] > prev && f[i] >= next) out.push((2 * Math.PI * i) / f.length);
    }
    return out;
  };

  it('stays in [0, 1] for any geometry', () => {
    for (const elev of [-90, -30, 0, 45, 90]) {
      for (const tilt of [0, 40, 90]) {
        for (const v of sample(elev * DEG, tilt * DEG, 90)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('magnetic axis is a unit vector inclined by the tilt from the spin axis +y', () => {
    const m = pulsarMagneticAxis(0.7, 50 * DEG);
    expect(Math.hypot(...m)).toBeCloseTo(1, 12);
    expect(m[1]).toBeCloseTo(Math.cos(50 * DEG), 12);
  });

  it('equatorial observer and tilted dipole: two equal peaks per rotation, half a turn apart', () => {
    const f = sample(0, 82 * DEG);
    const p = peaks(f);
    expect(p).toHaveLength(2);
    expect(Math.abs(p[1] - p[0])).toBeCloseTo(Math.PI, 2);
    expect(pulsarBeamFlux(p[0], 0, 82 * DEG, HALF)).toBeCloseTo(pulsarBeamFlux(p[1], 0, 82 * DEG, HALF), 6);
  });

  it('one pole crossing the line of sight: a single peak reaching 1', () => {
    const f = sample(30 * DEG, 60 * DEG);
    expect(peaks(f, 0.01)).toHaveLength(1);
    expect(pulsarBeamFlux(0, 30 * DEG, 60 * DEG, HALF)).toBeCloseTo(1, 10);
  });

  it('the half angle is the half-width at half maximum', () => {
    expect(pulsarBeamFlux(0, HALF, 0, HALF)).toBeLessThan(1);
    expect(pulsarBeamFlux(0, Math.PI / 2 - HALF, 0, HALF)).toBeCloseTo(0.5, 6);
  });

  it('audio gain is a memoryless function of the same flux (zero phase lag)', () => {
    expect(pulsarAudioGainFromFlux(0, 1)).toBe(0);
    expect(pulsarAudioGainFromFlux(1, 0)).toBe(0);
    expect(pulsarAudioGainFromFlux(1, 0.5)).toBeCloseTo(0.5, 12);
    expect(pulsarAudioGainFromFlux(5, 5)).toBe(1);
    expect(pulsarAudioGainFromFlux(Number.NaN, 1)).toBe(0);
    const flux = sample(5 * DEG, 80 * DEG, 720);
    const gain = flux.map((v) => pulsarAudioGainFromFlux(v, 0.8));
    expect(gain.indexOf(Math.max(...gain))).toBe(flux.indexOf(Math.max(...flux)));
    for (let i = 1; i < flux.length; i++) expect(Math.sign(gain[i] - gain[i - 1])).toBe(Math.sign(flux[i] - flux[i - 1]));
  });
});

describe('rotation (display speed and surface velocity)', () => {
  it('shows rotation in slow motion below 1.5 Hz (≤ 3 flashes per second, WCAG 2.3.1), monotonically', () => {
    let prev = 0;
    for (const f of [0.5, 1, 10, 30, 100, 400, 716]) {
      const d = displaySpinHz(f);
      expect(d).toBeGreaterThan(prev);
      expect(d).toBeLessThanOrEqual(1.5 + 1e-12);
      expect(d).toBeLessThanOrEqual(f);
      prev = d;
    }
  });

  it('equatorial speed measured by a static observer: β = 2πfR/(c√(1 − u))', () => {
    const b = equatorialSurfaceSpeed(716, 12, U_STD);
    expect(b).toBeCloseTo((2 * Math.PI * 716 * 12000) / (299_792_458 * Math.sqrt(1 - U_STD)), 10);
    expect(b).toBeLessThan(1);
    expect(equatorialSurfaceSpeed(0, 12, U_STD)).toBe(0);
  });
});

describe('white dwarf (Sirius B)', () => {
  const p = whiteDwarfProperties();
  it('reference values and Chandrasekhar limit', () => {
    expect(WHITE_DWARF).toMatchObject({ massSolar: 1.02, radiusKm: 5840, tempK: 25200 });
    expect(CHANDRASEKHAR_LIMIT_SOLAR).toBe(1.44);
    expect(WHITE_DWARF.massSolar).toBeLessThan(CHANDRASEKHAR_LIMIT_SOLAR);
  });

  it('mean density ~10⁹ kg/m³, surface gravity, gravitational redshift ~80 km/s', () => {
    expect(p.densityKgM3).toBeGreaterThan(1e9);
    expect(p.densityKgM3).toBeLessThan(5e9);
    expect(p.surfaceGravity).toBeCloseTo((1.3271244e20 * 1.02) / 5.84e6 ** 2, -1);
    expect(p.redshiftZ).toBeCloseTo(1 / Math.sqrt(1 - schwarzschildRadiusKm(1.02) / 5840) - 1, 12);
    expect(p.redshiftVelocityKmS).toBeGreaterThan(70);
    expect(p.redshiftVelocityKmS).toBeLessThan(90);
    expect(p.radiusEarth).toBeCloseTo(5840 / 6371, 6);
  });
});

describe('brown dwarf', () => {
  it('lies between the deuterium- and hydrogen-burning limits', () => {
    expect(DEUTERIUM_BURNING_MIN_MJ).toBe(13);
    expect(HYDROGEN_BURNING_MIN_MJ).toBe(80);
    expect(BROWN_DWARF).toMatchObject({ massJupiter: 47, radiusJupiter: 0.95, tempK: 1300 });
    expect(BROWN_DWARF.massJupiter).toBeGreaterThan(DEUTERIUM_BURNING_MIN_MJ);
    expect(BROWN_DWARF.massJupiter).toBeLessThan(HYDROGEN_BURNING_MIN_MJ);
    const p = brownDwarfProperties();
    expect(p.regime).toBe('deuterium');
    expect(p.radiusKm).toBeCloseTo(0.95 * 71492, 3);
    expect(p.densityKgM3).toBeGreaterThan(1e4);
  });
});

describe('gas giant with Keplerian rings (Saturn)', () => {
  const p = gasGiantProperties();

  it('Saturn parameters give a mean density below water', () => {
    expect(GAS_GIANT).toMatchObject({ massEarth: 95.2, equatorialRadiusKm: 60268, flattening: 0.098 });
    expect(p.densityKgM3).toBeGreaterThan(650);
    expect(p.densityKgM3).toBeLessThan(720);
    expect(p.polarRadiusKm).toBeCloseTo(60268 * 0.902, 6);
  });

  it('fluid Roche limit r = 2.44 R_p (ρ_p/ρ_s)^(1/3) encloses the main rings', () => {
    expect(fluidRocheLimit(1, 8, 1)).toBeCloseTo(4.88, 12);
    expect(RING_INNER_RP).toBe(1.24);
    expect(RING_OUTER_RP).toBe(2.32);
    expect(p.rocheLimitRp).toBeCloseTo(2.44 * Math.cbrt(p.densityKgM3 / GAS_GIANT.ringParticleDensity), 12);
    expect(p.rocheLimitRp).toBeGreaterThan(RING_OUTER_RP);
  });

  it('Kepler: Ω = √(GM/r³) satisfies T² ∝ r³ to < 1e-12', () => {
    const k = (rp: number) => {
      const r = rp * GAS_GIANT.equatorialRadiusKm;
      return keplerPeriodSeconds(r, p.gm) ** 2 / (r * 1000) ** 3;
    };
    const ref = (4 * Math.PI ** 2) / p.gm;
    for (const rp of [1.24, 1.5, 1.95, 2.32]) expect(Math.abs(k(rp) / ref - 1)).toBeLessThan(1e-12);
    expect(keplerAngularVelocity(1.24 * 60268, p.gm)).toBeGreaterThan(keplerAngularVelocity(2.32 * 60268, p.gm));
  });

  it('ring optical depth has the Cassini division and Encke gap, and vanishes outside', () => {
    expect(ringOpticalDepth(1.1)).toBe(0);
    expect(ringOpticalDepth(2.4)).toBe(0);
    expect(ringOpticalDepth(1.99)).toBeLessThan(0.3 * ringOpticalDepth(1.8));
    expect(ringOpticalDepth(1.99)).toBeLessThan(0.3 * ringOpticalDepth(2.1));
    expect(ringOpticalDepth(2.2166)).toBeLessThan(0.05);
  });
});
