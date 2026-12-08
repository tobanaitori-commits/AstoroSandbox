/**
 * Milestone 2B：太陽の物理（SPEC §11 受け入れ基準「標準太陽モデル断面データの単調性・数値テスト」）。
 * 単位系：物理量は SI（K, kg/m³, Pa, m, s）。半径は rFrac = r / R_sun（R_sun = 695,700 km）。
 */
import { describe, expect, it } from 'vitest';
import {
  GRAVITATIONAL_CONSTANT,
  LIMB_DARKENING_COEFFS,
  RADIATIVE_CONVECTIVE_BOUNDARY,
  SOLAR_INTERIOR_LUT_SIZE,
  SOLAR_LUMINOSITY_W,
  SOLAR_MASS_KG,
  SOLAR_MODEL_TABLE,
  SOLAR_RADIUS_KM,
  SOLAR_RADIUS_M,
  buildSolarInteriorLut,
  decodeSolarLutTemperature,
  sampleSolarInterior,
  solarLayer,
  solarLimbDarkening,
  type SolarBand,
} from '../src/physics/solarModel';
import {
  foldIntoOctant,
  generatePhotonWalk,
  solarPhotonDiffusionSeconds,
  solarPhotonDiffusionYears,
  sunLightCrossingSeconds,
  uniformDiffusionYears,
  uniformScatterCount,
} from '../src/physics/photonRandomWalk';

const GRID = Array.from({ length: 1001 }, (_, i) => i / 1000);

describe('standard solar model table', () => {
  it('has the solar constants', () => {
    expect(SOLAR_RADIUS_KM).toBe(695700);
    expect(SOLAR_RADIUS_M).toBe(695700e3);
    expect(SOLAR_MASS_KG).toBe(1.98847e30);
    expect(SOLAR_LUMINOSITY_W).toBe(3.828e26);
    expect(RADIATIVE_CONVECTIVE_BOUNDARY).toBe(0.713);
  });

  it('has 26–30 rows from the centre to the photosphere in increasing radius', () => {
    expect(SOLAR_MODEL_TABLE.length).toBeGreaterThanOrEqual(26);
    expect(SOLAR_MODEL_TABLE.length).toBeLessThanOrEqual(30);
    expect(SOLAR_MODEL_TABLE[0].rFrac).toBe(0);
    expect(SOLAR_MODEL_TABLE[SOLAR_MODEL_TABLE.length - 1].rFrac).toBe(1);
    for (let i = 1; i < SOLAR_MODEL_TABLE.length; i++) {
      expect(SOLAR_MODEL_TABLE[i].rFrac).toBeGreaterThan(SOLAR_MODEL_TABLE[i - 1].rFrac);
    }
  });

  it('T, density and pressure strictly decrease; enclosed mass strictly increases from 0 to 1', () => {
    let prev = sampleSolarInterior(0);
    expect(prev.enclosedMassSolar).toBe(0);
    for (const r of GRID.slice(1)) {
      const s = sampleSolarInterior(r);
      expect(s.tempK, `T at ${r}`).toBeLessThan(prev.tempK);
      expect(s.densityKgM3, `rho at ${r}`).toBeLessThan(prev.densityKgM3);
      expect(s.pressurePa, `P at ${r}`).toBeLessThan(prev.pressurePa);
      expect(s.enclosedMassSolar, `M at ${r}`).toBeGreaterThan(prev.enclosedMassSolar);
      expect(s.meanFreePathM).toBeGreaterThan(0);
      prev = s;
    }
    expect(prev.enclosedMassSolar).toBe(1);
  });

  it('reproduces the central and photospheric values', () => {
    const c = sampleSolarInterior(0);
    expect(c.tempK / 1.56e7).toBeCloseTo(1, 1);
    expect(c.densityKgM3 / 1.5e5).toBeCloseTo(1, 1);
    expect(c.pressurePa / 2.3e16).toBeCloseTo(1, 1);
    expect(sampleSolarInterior(1).tempK).toBeCloseTo(5772, 6);
  });

  it('clamps out-of-range and non-finite radii', () => {
    expect(sampleSolarInterior(-1)).toEqual(sampleSolarInterior(0));
    expect(sampleSolarInterior(2)).toEqual(sampleSolarInterior(1));
    expect(sampleSolarInterior(Number.NaN)).toEqual(sampleSolarInterior(0));
  });

  it('labels the layers with the radiative/convective boundary at 0.713 R_sun', () => {
    expect(solarLayer(0.1)).toBe('core');
    expect(solarLayer(0.5)).toBe('radiative');
    expect(solarLayer(0.712)).toBe('radiative');
    expect(solarLayer(0.714)).toBe('convective');
    expect(solarLayer(1)).toBe('photosphere');
    expect(sampleSolarInterior(0.8).layer).toBe('convective');
    expect(SOLAR_MODEL_TABLE.some((row) => row.rFrac === RADIATIVE_CONVECTIVE_BOUNDARY)).toBe(true);
  });

  it('satisfies hydrostatic equilibrium dP/dr = −G M ρ / r² within 20% for 0.1 ≤ r ≤ 0.9', () => {
    const rows = SOLAR_MODEL_TABLE.filter((row) => row.rFrac >= 0.1 && row.rFrac <= 0.9);
    expect(rows.length).toBeGreaterThan(10);
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1];
      const b = rows[i];
      const r = 0.5 * (a.rFrac + b.rFrac);
      const mid = sampleSolarInterior(r);
      const lhs = (b.pressurePa - a.pressurePa) / ((b.rFrac - a.rFrac) * SOLAR_RADIUS_M);
      const rhs = (-GRAVITATIONAL_CONSTANT * mid.enclosedMassSolar * SOLAR_MASS_KG * mid.densityKgM3) / (r * SOLAR_RADIUS_M) ** 2;
      expect(Math.abs(lhs / rhs - 1), `interval ${a.rFrac}–${b.rFrac}: ratio ${lhs / rhs}`).toBeLessThan(0.2);
    }
  });

  it('builds a 256×1 RGBA LUT that matches the CPU samples', () => {
    const lut = buildSolarInteriorLut();
    expect(SOLAR_INTERIOR_LUT_SIZE).toBe(256);
    expect(lut).toHaveLength(256 * 4);
    for (let i = 0; i < 256; i++) {
      for (let c = 0; c < 4; c++) {
        expect(lut[i * 4 + c]).toBeGreaterThanOrEqual(0);
        expect(lut[i * 4 + c]).toBeLessThanOrEqual(1);
      }
      if (i > 0) {
        expect(lut[i * 4]).toBeLessThanOrEqual(lut[(i - 1) * 4]);
        expect(lut[i * 4 + 3]).toBeGreaterThanOrEqual(lut[(i - 1) * 4 + 3]);
      }
    }
    for (const i of [0, 64, 128, 200, 255]) {
      const s = sampleSolarInterior(i / 255);
      expect(decodeSolarLutTemperature(lut[i * 4]) / s.tempK).toBeCloseTo(1, 4);
      expect(lut[i * 4 + 3]).toBeCloseTo(s.enclosedMassSolar, 5);
    }
  });
});

describe('limb darkening', () => {
  const photospheric: SolarBand[] = ['visible', 'h-alpha', 'uv', 'ir'];

  it('is 1 at disk centre, non-negative at the limb and increases with μ', () => {
    for (const band of photospheric) {
      expect(solarLimbDarkening(1, band)).toBeCloseTo(1, 12);
      expect(solarLimbDarkening(0, band)).toBeGreaterThanOrEqual(0);
      let prev = solarLimbDarkening(0, band);
      for (let i = 1; i <= 100; i++) {
        const v = solarLimbDarkening(i / 100, band);
        expect(v, `${band} μ=${i / 100}`).toBeGreaterThan(prev);
        prev = v;
      }
    }
  });

  it('is stronger at shorter wavelengths (uv < visible < ir at μ = 0.2)', () => {
    expect(solarLimbDarkening(0.2, 'uv')).toBeLessThan(solarLimbDarkening(0.2, 'visible'));
    expect(solarLimbDarkening(0.2, 'visible')).toBeLessThan(solarLimbDarkening(0.2, 'ir'));
  });

  it('visible coefficients give the observed limb intensity of about 0.3 at 550 nm', () => {
    expect(LIMB_DARKENING_COEFFS.visible).toEqual({ a: 0.47, b: 0.23 });
    expect(solarLimbDarkening(0, 'visible')).toBeCloseTo(0.3, 12);
  });

  it('does not apply to the optically thin X-ray corona (constant 1) and clamps μ', () => {
    for (const mu of [0, 0.3, 1]) expect(solarLimbDarkening(mu, 'xray')).toBe(1);
    expect(solarLimbDarkening(-1, 'visible')).toBe(solarLimbDarkening(0, 'visible'));
    expect(solarLimbDarkening(2, 'visible')).toBe(solarLimbDarkening(1, 'visible'));
  });
});

const radiusAt = (p: Float32Array, i: number) => Math.hypot(p[3 * i], p[3 * i + 1], p[3 * i + 2]);

describe('photon random walk', () => {
  it('is exactly reproducible for the same seed and differs for another seed', () => {
    const a = generatePhotonWalk(12345, 3000, 0.05);
    const b = generatePhotonWalk(12345, 3000, 0.05);
    const c = generatePhotonWalk(12346, 3000, 0.05);
    expect(Array.from(a.points)).toEqual(Array.from(b.points));
    expect(a.escapedStep).toBe(b.escapedStep);
    expect(Array.from(a.points)).not.toEqual(Array.from(c.points));
  });

  it('starts at the centre, takes steps of the given length and stays inside |x| ≤ 1', () => {
    const w = generatePhotonWalk(7, 20000, 0.05);
    expect(w.points).toHaveLength((w.stepsTaken + 1) * 3);
    expect(radiusAt(w.points, 0)).toBe(0);
    for (let i = 0; i <= w.stepsTaken; i++) expect(radiusAt(w.points, i)).toBeLessThanOrEqual(1);
    for (let i = 1; i < w.stepsTaken; i++) {
      const d = Math.hypot(...[0, 1, 2].map((k) => w.points[3 * i + k] - w.points[3 * (i - 1) + k]));
      expect(d).toBeCloseTo(0.05, 5);
    }
    // 脱出したら最後の点は表面上
    expect(w.escapedStep).toBe(w.stepsTaken);
    expect(radiusAt(w.points, w.stepsTaken)).toBeCloseTo(1, 4);
  });

  it('reports no escape when the step budget runs out', () => {
    const w = generatePhotonWalk(1, 10, 0.01);
    expect(w.escapedStep).toBeNull();
    expect(w.stepsTaken).toBe(10);
  });

  it('RMS distance scales as √N · step', () => {
    const rms = (n: number, step: number) => {
      let sum = 0;
      const walks = 1500;
      for (let s = 0; s < walks; s++) {
        const w = generatePhotonWalk(1000 + s, n, step);
        sum += radiusAt(w.points, w.stepsTaken) ** 2;
      }
      return Math.sqrt(sum / walks);
    };
    const step = 0.002;
    const r100 = rms(100, step);
    const r400 = rms(400, step);
    expect(r100 / (Math.sqrt(100) * step)).toBeGreaterThan(0.93);
    expect(r100 / (Math.sqrt(100) * step)).toBeLessThan(1.07);
    expect(r400 / r100).toBeGreaterThan(1.85);
    expect(r400 / r100).toBeLessThan(2.15);
  });

  it('folds into the first octant without changing the radius', () => {
    const w = generatePhotonWalk(99, 500, 0.05);
    const f = foldIntoOctant(w.points, 0);
    for (let i = 0; i <= w.stepsTaken; i++) {
      for (let k = 0; k < 3; k++) expect(f[3 * i + k]).toBeGreaterThanOrEqual(0);
      expect(radiusAt(f, i)).toBeCloseTo(radiusAt(w.points, i), 6);
    }
  });

  it('separates the straight light time (2.32 s) from the diffusion time (10⁴–10⁶ yr)', () => {
    expect(sunLightCrossingSeconds()).toBeCloseTo(2.3206, 3);
    const years = solarPhotonDiffusionYears();
    expect(years).toBeGreaterThan(1e4);
    expect(years).toBeLessThan(1e6);
    expect(solarPhotonDiffusionSeconds()).toBeGreaterThan(1e11 * sunLightCrossingSeconds());
    // docs/lessons/sun-showcase.md に書く目安（約 2 万年）
    expect(years).toBeGreaterThan(1.5e4);
    expect(years).toBeLessThan(2.5e4);
  });

  it('uniform-medium estimate: t = R²/(2 l c), N = R²/(2 l²)', () => {
    const l = 1e-3;
    const R = SOLAR_RADIUS_M;
    expect(uniformDiffusionYears(l)).toBeCloseTo((R * R) / (2 * l * 299792458) / 3.15576e7, 6);
    expect(uniformScatterCount(l) / ((R * R) / (2 * l * l))).toBeCloseTo(1, 12);
    expect(uniformDiffusionYears(l / 2) / uniformDiffusionYears(l)).toBeCloseTo(2, 12);
  });
});
