/**
 * 恒星進化トラック・相転移規則表・惑星の飲み込み（SPEC §11 Milestone 4B, §8.3）。
 * 単位：質量 M☉、光度 L☉、半径 R☉、軌道 AU、年齢 年、温度 K。
 */
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/phaseTransitions.json';
import tracksJson from '../src/data/stellarTracks.json';
import {
  PHASE_TRANSITION_RULES,
  TRANSITION_BOUNDARIES,
  evaluateTransition,
  parsePhaseTransitionRules,
  remnantMassSolar,
  stellarFate,
} from '../src/physics/phaseTransitions';
import {
  R_SUN_PER_AU,
  SOLAR_TEFF_K,
  SOLAR_SYSTEM_PLANETS,
  STELLAR_TRACKS,
  TRACK_MASSES,
  NEUTRON_STAR_RADIUS_KM,
  adiabaticOrbitAU,
  boundAfterSuddenMassLoss,
  limbDeflectionRad,
  schwarzschildRadiusAU,
  equilibriumTemperatureK,
  luminosityFromRadius,
  parseStellarTracks,
  planetEngulfmentAge,
  radiusFromLuminosity,
  stellarStateAt,
  trackByMass,
  trackEndAge,
  trackMarkers,
  whiteDwarfMassFromIFMR,
} from '../src/physics/stellarEvolution';

const GYR = 1e9;
const MYR = 1e6;

describe('Stefan–Boltzmann L = 4πR²σT⁴ (solar units)', () => {
  it('the Sun: L = 1, T = 5772 K → R = 1', () => {
    expect(radiusFromLuminosity(1, SOLAR_TEFF_K)).toBeCloseTo(1, 12);
    expect(luminosityFromRadius(1, SOLAR_TEFF_K)).toBeCloseTo(1, 12);
  });

  it('R ∝ √L / T²', () => {
    expect(radiusFromLuminosity(100, SOLAR_TEFF_K)).toBeCloseTo(10, 10);
    expect(radiusFromLuminosity(1, SOLAR_TEFF_K / 2)).toBeCloseTo(4, 10);
    expect(luminosityFromRadius(radiusFromLuminosity(2500, 3000), 3000)).toBeCloseTo(2500, 8);
  });

  it('1 AU = 215.03 R☉ (IAU 2012 / 2015 nominal values)', () => {
    expect(R_SUN_PER_AU).toBeCloseTo(215.032, 2);
  });
});

describe('evolution tracks (src/data/stellarTracks.json, MIST-like representative values)', () => {
  it('has the four representative initial masses', () => {
    expect(TRACK_MASSES).toEqual([1, 5, 15, 25]);
    for (const m of TRACK_MASSES) expect(trackByMass(m)?.initialMassSolar).toBe(m);
    expect(trackByMass(3)).toBeUndefined();
  });

  it('ages increase strictly, mass never increases, values are physical', () => {
    for (const track of STELLAR_TRACKS) {
      const p = track.points;
      expect(p[0].ageYr).toBe(0);
      expect(p[0].massSolar).toBe(track.initialMassSolar);
      for (let i = 1; i < p.length; i++) {
        expect(p[i].ageYr, `${track.initialMassSolar} #${i}`).toBeGreaterThan(p[i - 1].ageYr);
        expect(p[i].massSolar).toBeLessThanOrEqual(p[i - 1].massSolar);
      }
      for (const q of p) {
        expect(q.logTeff).toBeGreaterThan(3.3);
        expect(q.logTeff).toBeLessThan(5.4);
        expect(q.logL).toBeGreaterThan(-5);
        expect(q.logL).toBeLessThan(6.5);
      }
    }
  });

  it('main-sequence lifetimes follow the known scaling (≈ 10 Gyr, 100 Myr, 11 Myr, 7 Myr)', () => {
    const tams = (m: number) => trackMarkers(trackByMass(m)!).find((k) => k.marker === 'tams')!.ageYr;
    expect(tams(1)).toBeGreaterThan(9 * GYR);
    expect(tams(1)).toBeLessThan(11 * GYR);
    expect(tams(5)).toBeGreaterThan(80 * MYR);
    expect(tams(5)).toBeLessThan(120 * MYR);
    expect(tams(15)).toBeGreaterThan(10 * MYR);
    expect(tams(15)).toBeLessThan(14 * MYR);
    expect(tams(25)).toBeGreaterThan(6 * MYR);
    expect(tams(25)).toBeLessThan(8 * MYR);
  });

  it('the present Sun (4.57 Gyr) on the 1 M☉ track', () => {
    const s = stellarStateAt(trackByMass(1)!, 4.57 * GYR);
    expect(s.luminositySolar).toBeCloseTo(1, 1);
    expect(s.teffK).toBeGreaterThan(5700);
    expect(s.teffK).toBeLessThan(5850);
    expect(s.radiusSolar).toBeCloseTo(1, 1);
    expect(s.phase).toBe('ms');
  });

  it('1 M☉ red-giant tip: L ≈ 2500 L☉, R ≈ 150–250 R☉ (≈ 0.8 AU)', () => {
    const track = trackByMass(1)!;
    const tip = trackMarkers(track).find((k) => k.marker === 'rgbTip')!;
    const s = stellarStateAt(track, tip.ageYr);
    expect(s.luminositySolar).toBeGreaterThan(1500);
    expect(s.luminositySolar).toBeLessThan(3500);
    expect(s.radiusSolar).toBeGreaterThan(150);
    expect(s.radiusSolar).toBeLessThan(250);
  });

  it('red supergiants reach several hundred to ~1000+ R☉', () => {
    for (const m of [15, 25]) {
      const track = trackByMass(m)!;
      const maxR = Math.max(...track.points.map((p) => stellarStateAt(track, p.ageYr).radiusSolar));
      expect(maxR, `${m} M☉`).toBeGreaterThan(500);
      expect(maxR).toBeLessThan(1500);
    }
  });

  it('interpolation: exact at the tabulated points, in between otherwise, clamped outside', () => {
    const track = trackByMass(1)!;
    const [a, b] = track.points;
    const sa = stellarStateAt(track, a.ageYr);
    expect(sa.logL).toBeCloseTo(a.logL, 12);
    expect(sa.logTeff).toBeCloseTo(a.logTeff, 12);
    const mid = stellarStateAt(track, (a.ageYr + b.ageYr) / 2);
    expect(mid.logL).toBeCloseTo((a.logL + b.logL) / 2, 12);
    expect(stellarStateAt(track, -5).logL).toBeCloseTo(a.logL, 12);
    const end = trackEndAge(track);
    const last = track.points[track.points.length - 1];
    expect(stellarStateAt(track, end + 1e9).logTeff).toBeCloseTo(last.logTeff, 12);
  });

  it('white dwarf radius stays ~0.01 R☉ while it cools', () => {
    for (const m of [1, 5]) {
      const track = trackByMass(m)!;
      for (const p of track.points.filter((q) => q.phase === 'white_dwarf')) {
        const r = stellarStateAt(track, p.ageYr).radiusSolar;
        expect(r, `${m} M☉ @ ${p.ageYr}`).toBeGreaterThan(0.004);
        expect(r).toBeLessThan(0.02);
      }
    }
  });

  it('rejects broken track JSON', () => {
    const broken = JSON.parse(JSON.stringify(tracksJson));
    broken.tracks[0].points[2].ageYr = 0;
    expect(() => parseStellarTracks(broken)).toThrow();
    const badPhase = JSON.parse(JSON.stringify(tracksJson));
    badPhase.tracks[0].points[0].phase = 'giant';
    expect(() => parseStellarTracks(badPhase)).toThrow();
    expect(() => parseStellarTracks(null)).toThrow();
  });
});

describe('initial–final mass relation (Cummings et al. 2018, MIST-based)', () => {
  it('piecewise-linear values and continuity at the breaks', () => {
    expect(whiteDwarfMassFromIFMR(1)).toBeCloseTo(0.569, 3);
    expect(whiteDwarfMassFromIFMR(3)).toBeCloseTo(0.745, 3);
    expect(whiteDwarfMassFromIFMR(5)).toBeCloseTo(1.006, 3);
    for (const m of [2.85, 3.6]) expect(whiteDwarfMassFromIFMR(m - 1e-9)).toBeCloseTo(whiteDwarfMassFromIFMR(m + 1e-9), 2);
  });

  it('white dwarfs stay below the Chandrasekhar mass and match the track end masses', () => {
    for (let m = 0.9; m < 7.2; m += 0.1) expect(whiteDwarfMassFromIFMR(m)).toBeLessThan(TRANSITION_BOUNDARIES.chandrasekhar.valueSolar);
    for (const m of [1, 5]) {
      const track = trackByMass(m)!;
      expect(track.points[track.points.length - 1].massSolar).toBeCloseTo(whiteDwarfMassFromIFMR(m), 1);
    }
  });
});

describe('phase-transition rule table (SPEC §8.3, src/data/phaseTransitions.json)', () => {
  it('contains every row of SPEC §8.3', () => {
    expect(PHASE_TRANSITION_RULES.map((r) => r.id)).toEqual([
      'lowMassEnd',
      'coreCollapseNs',
      'collapseBh',
      'typeIa',
      'nsToBh',
      'tidalDisruption',
      'strengthBreakup',
    ]);
    expect(TRANSITION_BOUNDARIES.massiveStar.valueSolar).toBe(8);
    expect(TRANSITION_BOUNDARIES.chandrasekhar.valueSolar).toBeCloseTo(1.4, 6);
    expect(TRANSITION_BOUNDARIES.neutronStarMax.rangeSolar).toEqual([2.2, 2.5]);
  });

  it('end of the main sequence: WD below ~8 M☉, NS in between, BH above', () => {
    expect(stellarFate(1).remnant).toBe('white_dwarf');
    expect(stellarFate(1).path).toEqual(['red_giant', 'planetary_nebula', 'white_dwarf']);
    expect(stellarFate(5).remnant).toBe('white_dwarf');
    expect(stellarFate(15).remnant).toBe('neutron_star');
    expect(stellarFate(15).path).toEqual(['red_supergiant', 'core_collapse_sn', 'neutron_star']);
    expect(stellarFate(25).remnant).toBe('black_hole');
    expect(stellarFate(40).remnant).toBe('black_hole');
  });

  it('flags values inside the uncertain boundary ranges', () => {
    expect(stellarFate(1).uncertain).toBe(false);
    expect(stellarFate(15).uncertain).toBe(false);
    expect(stellarFate(8.5).uncertain).toBe(true);
    expect(stellarFate(25).uncertain).toBe(true);
  });

  it('mass thresholds: Chandrasekhar → Type Ia, maximum NS mass → BH (uncertain)', () => {
    expect(evaluateTransition('white_dwarf', { trigger: 'mass_threshold', massSolar: 1.2 })).toBeNull();
    const ia = evaluateTransition('white_dwarf', { trigger: 'mass_threshold', massSolar: 1.41 })!;
    expect(ia.rule.id).toBe('typeIa');
    expect(ia.rule.remnant).toBe('none');
    expect(evaluateTransition('neutron_star', { trigger: 'mass_threshold', massSolar: 2.0 })).toBeNull();
    const bh = evaluateTransition('neutron_star', { trigger: 'mass_threshold', massSolar: 2.4 })!;
    expect(bh.rule.id).toBe('nsToBh');
    expect(bh.uncertain).toBe(true);
    expect(evaluateTransition('neutron_star', { trigger: 'mass_threshold', massSolar: 2.7 })!.uncertain).toBe(false);
  });

  it('remnant masses: WD from the IFMR, NS typical, BH not given', () => {
    expect(remnantMassSolar(1).valueSolar).toBeCloseTo(0.569, 3);
    expect(remnantMassSolar(15).valueSolar).toBeCloseTo(1.4, 6);
    expect(remnantMassSolar(25).valueSolar).toBeNull();
  });

  it('rejects broken rule JSON', () => {
    const broken = JSON.parse(JSON.stringify(rulesJson));
    broken.rules[0].max = 'unknownBoundary';
    expect(() => parsePhaseTransitionRules(broken)).toThrow();
    expect(() => parsePhaseTransitionRules({})).toThrow();
  });
});

describe('planets: orbital expansion, equilibrium temperature and engulfment', () => {
  it('adiabatic (slow) mass loss keeps a·M constant (Jeans 1924)', () => {
    expect(adiabaticOrbitAU(1, 1, 0.5)).toBeCloseTo(2, 12);
    expect(adiabaticOrbitAU(5.2, 15, 12.5)).toBeCloseTo(6.24, 10);
  });

  it('sudden mass loss (supernova) unbinds a circular orbit when more than half the mass is lost (Blaauw 1961)', () => {
    expect(boundAfterSuddenMassLoss(12.6, 7)).toBe(true);
    expect(boundAfterSuddenMassLoss(12.6, 6.3)).toBe(false);
    expect(boundAfterSuddenMassLoss(12.6, 1.4)).toBe(false);
  });

  it('equilibrium temperature: the present Earth ≈ 255 K', () => {
    expect(equilibriumTemperatureK(SOLAR_TEFF_K, 1, 1, 0.306)).toBeGreaterThan(250);
    expect(equilibriumTemperatureK(SOLAR_TEFF_K, 1, 1, 0.306)).toBeLessThan(256);
    // T ∝ a^(−1/2)
    expect(equilibriumTemperatureK(5000, 2, 4, 0) / equilibriumTemperatureK(5000, 2, 1, 0)).toBeCloseTo(0.5, 12);
  });

  it('solar-system orbits (observed semi-major axes)', () => {
    expect(SOLAR_SYSTEM_PLANETS.map((p) => p.id)).toEqual(['mercury', 'venus', 'earth', 'mars', 'jupiter']);
    expect(SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'earth')!.aAU).toBe(1);
  });

  it('1 M☉: Mercury is swallowed on the red-giant branch, Venus on the AGB, Jupiter survives', () => {
    const track = trackByMass(1)!;
    const marks = trackMarkers(track);
    const at = (id: string) => marks.find((k) => k.marker === id)!.ageYr;
    const mercury = planetEngulfmentAge(track, 0.387)!;
    expect(mercury).toBeGreaterThan(at('rgbBase'));
    expect(mercury).toBeLessThanOrEqual(at('rgbTip'));
    const venus = planetEngulfmentAge(track, 0.723)!;
    expect(venus).toBeGreaterThan(at('heIgnition'));
    expect(venus).toBeLessThanOrEqual(at('agbTip'));
    expect(planetEngulfmentAge(track, 5.203)).toBeNull();
  });

  it('the result is consistent with R★(t) ≥ a(t) at the reported age', () => {
    const track = trackByMass(1)!;
    const age = planetEngulfmentAge(track, 0.387)!;
    const s = stellarStateAt(track, age);
    const a = adiabaticOrbitAU(0.387, 1, s.massSolar);
    expect(s.radiusSolar / R_SUN_PER_AU).toBeGreaterThanOrEqual(a * (1 - 1e-6));
    const before = stellarStateAt(track, age - 1e5);
    expect(before.radiusSolar / R_SUN_PER_AU).toBeLessThan(adiabaticOrbitAU(0.387, 1, before.massSolar));
  });
});

describe('gravitational light bending (weak field, α = 2R_s/b)', () => {
  const ARCSEC = Math.PI / 180 / 3600;
  it('R_s = 2GM/c²: 10 M☉ → 29.5 km (SPEC §10.3)', () => {
    expect(schwarzschildRadiusAU(10) * 1.495978707e8).toBeCloseTo(29.53, 1);
  });

  it('grazing the Sun: 1.75″ (Eddington 1919)', () => {
    expect(limbDeflectionRad(1, 1) / ARCSEC).toBeCloseTo(1.75, 2);
  });

  it('a white dwarf bends ~10² times more, a neutron star is a strong lens', () => {
    const wd = limbDeflectionRad(0.57, 0.0125) / ARCSEC;
    expect(wd).toBeGreaterThan(60);
    expect(wd).toBeLessThan(100);
    const ns = limbDeflectionRad(1.4, NEUTRON_STAR_RADIUS_KM / 695700);
    expect(ns).toBeGreaterThan(0.5);
    expect(ns).toBeLessThan(1);
  });
});
