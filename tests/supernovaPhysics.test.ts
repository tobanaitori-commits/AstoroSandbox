/**
 * 超新星の物理（SN 1987A・Ia 型, Milestone 4A）。
 */
import { describe, expect, it } from 'vitest';
import {
  DAY_S,
  FIRST_OPTICAL_DETECTION_S,
  KAMIOKANDE_II_EVENTS,
  NEUTRINO_REFERENCE_COUNTS,
  SHOCK_BREAKOUT_S,
  SN1987A,
  SUPERNOVA_PHASES,
  TAU_CO_DAYS,
  TAU_NI_DAYS,
  TYPE_IA,
  dominantDecay,
  innerRingLitFraction,
  neutrinoDetections,
  radioactiveLuminosityW,
  recommendedSupernovaTimeScale,
  ringPointDelaySec,
  sn1987aLuminosityW,
  typeIaLuminosityW,
  typeIaWhiteDwarfMassSolar,
  whiteDwarfRadiusSolar,
} from '../src/physics/supernova';

describe('SN 1987A parameters [OBSERVED]', () => {
  it('progenitor, distance and ring', () => {
    expect(SN1987A.massSolar).toBe(18);
    expect(SN1987A.radiusSolar).toBe(45);
    expect(SN1987A.distanceKpc).toBe(51.4);
    expect(SN1987A.distanceLy / 168000).toBeCloseTo(1, 2);
    expect(SN1987A.ringRadiusLy).toBe(0.65);
    expect(SN1987A.ringInclinationDeg).toBe(43);
    expect(SN1987A.niMassSolar).toBe(0.075);
  });

  it('Kamiokande II: 11 events from 0 to 12.439 s, in time order', () => {
    expect(KAMIOKANDE_II_EVENTS).toHaveLength(11);
    expect(KAMIOKANDE_II_EVENTS[0].timeS).toBe(0);
    expect(KAMIOKANDE_II_EVENTS[10].timeS).toBe(12.439);
    for (let i = 1; i < 11; i++) expect(KAMIOKANDE_II_EVENTS[i].timeS).toBeGreaterThan(KAMIOKANDE_II_EVENTS[i - 1].timeS);
    for (const e of KAMIOKANDE_II_EVENTS) {
      expect(e.energyMeV).toBeGreaterThan(5);
      expect(e.energyMeV).toBeLessThan(40);
    }
    expect(NEUTRINO_REFERENCE_COUNTS).toEqual({ kamiokandeII: 11, imb: 8, baksan: 5 });
  });

  it('counts detections up to the current time', () => {
    expect(neutrinoDetections(-1)).toEqual({ count: 0, latestEnergyMeV: null });
    expect(neutrinoDetections(0)).toEqual({ count: 1, latestEnergyMeV: KAMIOKANDE_II_EVENTS[0].energyMeV });
    expect(neutrinoDetections(2).count).toBe(8);
    expect(neutrinoDetections(13).count).toBe(11);
  });

  it('neutrinos escape hours before the optical brightening', () => {
    expect(SHOCK_BREAKOUT_S).toBeGreaterThanOrEqual(2 * 3600);
    expect(SHOCK_BREAKOUT_S).toBeLessThanOrEqual(3 * 3600);
    expect(FIRST_OPTICAL_DETECTION_S).toBe(3 * 3600);
    expect(KAMIOKANDE_II_EVENTS[10].timeS).toBeLessThan(SHOCK_BREAKOUT_S / 100);
    const before = sn1987aLuminosityW(-100);
    expect(sn1987aLuminosityW(13)).toBe(before);
    expect(sn1987aLuminosityW(SHOCK_BREAKOUT_S - 1)).toBe(before);
    expect(sn1987aLuminosityW(SHOCK_BREAKOUT_S + 1)).toBeGreaterThan(1000 * before);
  });
});

describe('radioactive decay 56Ni → 56Co → 56Fe [ESTABLISHED]', () => {
  it('mean lifetimes correspond to the half-lives 6.08 d and 77.2 d', () => {
    expect(TAU_NI_DAYS * Math.LN2).toBeCloseTo(6.08, 2);
    expect(TAU_CO_DAYS * Math.LN2).toBeCloseTo(77.2, 1);
  });

  it('late-time slope equals the 56Co lifetime', () => {
    for (const [t1, t2] of [
      [200, 300],
      [400, 600],
    ]) {
      const tau = (t2 - t1) / Math.log(radioactiveLuminosityW(t1, 0.075) / radioactiveLuminosityW(t2, 0.075));
      expect(tau).toBeCloseTo(TAU_CO_DAYS, 1);
      const lc = (t2 - t1) / Math.log(sn1987aLuminosityW(t1 * DAY_S + SHOCK_BREAKOUT_S) / sn1987aLuminosityW(t2 * DAY_S + SHOCK_BREAKOUT_S));
      expect(lc).toBeCloseTo(TAU_CO_DAYS, 1);
    }
  });

  it('scales with nickel mass and has the right order of magnitude', () => {
    expect(radioactiveLuminosityW(50, 0.6) / radioactiveLuminosityW(50, 0.075)).toBeCloseTo(8, 10);
    // Nadyozhin (1994)：t = 0 で 1 M☉ あたり 7.9×10⁴³ erg/s
    expect(radioactiveLuminosityW(0, 1)).toBeCloseTo(7.9e36, -34);
    expect(dominantDecay(1)).toBe('ni');
    expect(dominantDecay(100)).toBe('co');
  });

  it('the light curve is continuous where the tail takes over', () => {
    const at = (d: number) => sn1987aLuminosityW(SHOCK_BREAKOUT_S + d * DAY_S);
    expect(at(124.999) / at(125.001)).toBeCloseTo(1, 3);
  });
});

describe('SN 1987A ring light-up [ESTABLISHED geometry]', () => {
  const i = (SN1987A.ringInclinationDeg * Math.PI) / 180;
  const R = SN1987A.ringRadiusLy;
  const yearDays = 365.25;

  it('near side first, far side much later, matching (R/c)(1 ∓ sin i)', () => {
    const near = ringPointDelaySec(R, 0, 0, i) / DAY_S;
    const side = ringPointDelaySec(R, 0, Math.PI / 2, i) / DAY_S;
    const far = ringPointDelaySec(R, 0, Math.PI, i) / DAY_S;
    expect(near).toBeCloseTo(R * yearDays * (1 - Math.sin(i)), 6);
    expect(side).toBeCloseTo(R * yearDays, 6);
    expect(far).toBeCloseTo(R * yearDays * (1 + Math.sin(i)), 6);
    // 観測（およそ 80 日で点灯開始、およそ 400 日で全周）と同じ桁
    expect(near).toBeGreaterThan(60);
    expect(near).toBeLessThan(100);
    expect(far).toBeGreaterThan(370);
    expect(far).toBeLessThan(430);
  });

  it('lit fraction grows from 0 to 1', () => {
    expect(innerRingLitFraction(0)).toBe(0);
    expect(innerRingLitFraction(ringPointDelaySec(R, 0, Math.PI / 2, i))).toBeCloseTo(0.5, 6);
    expect(innerRingLitFraction(500 * DAY_S)).toBe(1);
  });

  it('an axially offset ring has a different delay pattern', () => {
    const front = ringPointDelaySec(1.6, 1.3, 0, i);
    const back = ringPointDelaySec(1.6, -1.3, 0, i);
    expect(front).toBeGreaterThanOrEqual(0);
    expect(back).toBeGreaterThan(front);
  });
});

describe('Type Ia [ESTABLISHED]', () => {
  it('ignites near 1.38 M☉ (below the Chandrasekhar limit) and leaves no remnant', () => {
    expect(TYPE_IA.ignitionMassSolar).toBe(1.38);
    expect(TYPE_IA.chandrasekharMassSolar).toBe(1.44);
    expect(TYPE_IA.ignitionMassSolar).toBeLessThan(TYPE_IA.chandrasekharMassSolar);
    expect(TYPE_IA.niMassSolar).toBe(0.6);
    expect(TYPE_IA.energyJ).toBe(1.5e44);
    expect(TYPE_IA.remnantMassSolar).toBe(0);
    expect(typeIaWhiteDwarfMassSolar(-100)).toBeLessThan(1.38);
    expect(typeIaWhiteDwarfMassSolar(-1e-6)).toBeCloseTo(1.38, 4);
    expect(typeIaWhiteDwarfMassSolar(0)).toBe(0);
    expect(typeIaWhiteDwarfMassSolar(1e7)).toBe(0);
  });

  it('peak luminosity is about 10^36 W (= 10^43 erg/s)', () => {
    const peak = typeIaLuminosityW(TYPE_IA.peakDays * DAY_S);
    expect(peak).toBeGreaterThan(0.8e36);
    expect(peak).toBeLessThan(2e36);
    for (const d of [1, 5, 10, 25, 40, 100]) expect(typeIaLuminosityW(d * DAY_S)).toBeLessThan(peak);
    expect(typeIaLuminosityW(-1)).toBe(0);
  });

  it('a more massive white dwarf is smaller', () => {
    expect(whiteDwarfRadiusSolar(1.38)).toBeLessThan(whiteDwarfRadiusSolar(1.0));
    expect(whiteDwarfRadiusSolar(1.44)).toBe(0);
  });
});

describe('automatic time scale', () => {
  it('plays the 13 s neutrino burst in real time', () => {
    for (const t of [0, 5, 12.439, 13]) expect(recommendedSupernovaTimeScale('sn1987a', t)).toBe(1);
  });

  it('speeds up to hours for the breakout wait and to days/months for the light curve and ring', () => {
    const wait = recommendedSupernovaTimeScale('sn1987a', 3600);
    expect(wait).toBeGreaterThanOrEqual(600);
    expect(wait).toBeLessThanOrEqual(3600);
    expect(recommendedSupernovaTimeScale('sn1987a', 100 * DAY_S)).toBeGreaterThanOrEqual(DAY_S);
    expect(recommendedSupernovaTimeScale('sn1987a', 600 * DAY_S)).toBeGreaterThanOrEqual(30 * DAY_S);
    expect(recommendedSupernovaTimeScale('light_echo', 365 * DAY_S)).toBeGreaterThanOrEqual(30 * DAY_S);
  });

  it('every view has phases in increasing order with positive scales', () => {
    for (const phases of Object.values(SUPERNOVA_PHASES)) {
      for (let k = 0; k < phases.length; k++) {
        expect(phases[k].scale).toBeGreaterThan(0);
        if (k > 0) expect(phases[k].start).toBeGreaterThan(phases[k - 1].start);
      }
    }
  });
});
