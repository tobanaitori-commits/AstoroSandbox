import { describe, expect, it } from 'vitest';
import { stellarFate } from '../src/physics/phaseTransitions';
import { STELLAR_TRACKS, stellarStateAt, trackByMass, trackForMass, trackMarkers } from '../src/physics/stellarEvolution';
import {
  advanceStellarAge,
  collapseBurstVisual,
  collapseRemnantSpec,
  evolutionTimeScaleYrPerSec,
  formatEvolutionRate,
  stellarTransitionActivity,
} from '../src/physics/stellarTransition';
import { closeKindOf, standKindOf } from '../src/render/sandbox/closeRouting';
import { clampSpec, starAgeRange, type BodySpec } from '../src/world/bodies';
import { parseScene } from '../src/world/scene';
import { solarSystemScene } from '../src/world/solarSystem';
import { World } from '../src/world/world';

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('stellarTransition', () => {
  it('scales automatic yr/s dramatically across evolutionary phases for 1 M☉', () => {
    const track = trackByMass(1)!;
    const maxAge = starAgeRange(1).max;
    const rMs = evolutionTimeScaleYrPerSec(track, 4.57e9, 1, maxAge);
    const rRgb = evolutionTimeScaleYrPerSec(track, 12.1e9, 1, maxAge);
    const rFlash = evolutionTimeScaleYrPerSec(track, 12.2802e9, 1, maxAge);
    const rPn = evolutionTimeScaleYrPerSec(track, 12.41852e9, 1, maxAge);

    expect(rMs).toBeGreaterThan(1e8);
    expect(rRgb).toBeGreaterThan(rFlash);
    expect(rFlash).toBeCloseTo(1e6 / 4.5, -2);
    expect(rPn).toBeLessThan(2e4);
    expect(evolutionTimeScaleYrPerSec(track, 4.57e9, 2, maxAge)).toBeCloseTo(2 * rMs, 6);
  });

  it('advanceStellarAge steps smoothly across segments and finishes cleanly at maxAge', () => {
    const track = trackByMass(1)!;
    const maxAge = starAgeRange(1).max;
    let age = 4.57e9;
    let finished = false;
    for (let step = 0; step < 450; step++) {
      const r = advanceStellarAge(track, age, 0.25, 1, maxAge);
      expect(r.ageYr).toBeGreaterThanOrEqual(age);
      age = r.ageYr;
      if (r.finished) {
        finished = true;
        break;
      }
    }
    expect(finished).toBe(true);
    expect(age).toBe(maxAge);
  });

  it('reports violent transition activities across Helium Flash, AGB thermal pulses, and Planetary Nebula', () => {
    const track = trackByMass(1)!;

    const ms = stellarTransitionActivity(track, 4.57e9, 1.0);
    expect(ms.event).toBe('steady_ms');
    expect(ms.flashStrength).toBe(0);
    expect(ms.pulseRadiusFactor).toBe(1);
    expect(ms.nebulaIonization).toBe(0);

    const flash = stellarTransitionActivity(track, 12.2805e9, 2.0);
    expect(flash.event).toBe('helium_flash');
    expect(flash.flashStrength).toBe(1);

    const agbA = stellarTransitionActivity(track, 12.41e9, 0.5);
    const agbB = stellarTransitionActivity(track, 12.41e9, 1.7);
    expect(agbA.event).toBe('agb_thermal_pulses');
    expect(agbA.windStrength).toBeGreaterThan(0.5);
    expect(agbA.pulseRadiusFactor).not.toBeCloseTo(agbB.pulseRadiusFactor, 2);

    const pn = stellarTransitionActivity(track, 12.41853e9, 3.0);
    expect(pn.event).toBe('nebula_ionization');
    expect(pn.nebulaIonization).toBeGreaterThan(0.8);
    expect(pn.nebulaRadiusSolar).toBeGreaterThan(200);
    expect(pn.windStrength).toBe(0);

    const fading = stellarTransitionActivity(track, 12.4186e9, 3.0);
    expect(fading.nebulaIonization).toBeGreaterThan(0);
    expect(fading.nebulaIonization).toBeLessThan(pn.nebulaIonization);
    expect(fading.nebulaRadiusSolar).toBeGreaterThan(pn.nebulaRadiusSolar);

    const wd = stellarTransitionActivity(track, 12.4188e9, 3.0);
    expect(wd.event).toBe('white_dwarf_cooling');
    expect(wd.windStrength).toBe(0);
    expect(wd.nebulaIonization).toBe(0);
    expect(wd.nebulaRadiusSolar).toBe(0);
    expect(starAgeRange(1).max).toBe(track.points[track.points.length - 1].ageYr);
  });

  it('formats evolution rates cleanly in ja and en', () => {
    expect(formatEvolutionRate(3.2e8, 'ja')).toBe('3.2 億年/秒');
    expect(formatEvolutionRate(2.22e5, 'ja')).toBe('22.2 万年/秒');
    expect(formatEvolutionRate(4000, 'ja')).toBe('4,000 年/秒');
    expect(formatEvolutionRate(2.22e5, 'en')).toBe('222.0 kyr/s');
  });
});

describe('World.setStarAge & adiabatic orbit expansion', () => {
  it('updates Sun age/mass/radius, expands Earth orbit adiabatically (a*M = const), keeps Moon bound, and restores via Undo', () => {
    const doc = parseScene(solarSystemScene(new Date('2026-06-21T00:00:00Z')));
    const w = new World();
    w.load(doc);

    const sun = w.bodies.find((b) => b.spec.name === 'Sun')!;
    const earth = w.bodies.find((b) => b.spec.name === 'Earth')!;
    const moon = w.bodies.find((b) => b.spec.name === 'Moon')!;

    const sunMass0 = sun.derived.mass;
    const earthDist0 = dist(w.position(earth.spec.id), w.position(sun.spec.id));
    const emDist0 = dist(w.position(moon.spec.id), w.position(earth.spec.id));
    expect(w.canUndo).toBe(false);

    w.pushUndoSnapshot();
    expect(w.canUndo).toBe(true);

    // RGB 先端 (12.28 Gyr, 質量 ~0.75 M☉) へ変化させる
    const changed = w.setStarAge(sun.spec.id, 12.28e9, true);
    expect(changed).toBe(true);

    const sunAfter = w.body(sun.spec.id)!;
    const earthDist1 = dist(w.position(earth.spec.id), w.position(sun.spec.id));
    const emDist1 = dist(w.position(moon.spec.id), w.position(earth.spec.id));

    expect(sunAfter.derived.mass).toBeCloseTo(0.75, 4);
    expect(sunAfter.derived.radius).toBeGreaterThan(150);
    expect(earthDist1 * sunAfter.derived.mass).toBeCloseTo(earthDist0 * sunMass0, 6);
    // 月と地球の間隔は地球の断熱移動についていくため保存される
    expect(emDist1).toBeCloseTo(emDist0, 8);

    // Undo で太陽の年齢と地球の元の位置の両方が復元される
    expect(w.undo()).toBe(true);
    const sunRestored = w.body(sun.spec.id)!;
    const earthDistRestored = dist(w.position(earth.spec.id), w.position(sunRestored.spec.id));
    expect(sunRestored.derived.mass).toBeCloseTo(sunMass0, 6);
    expect(earthDistRestored).toBeCloseTo(earthDist0, 8);
  });
});

describe('trackForMass continuous interpolation & universal star standing', () => {
  it('preserves exact anchor references for 1, 5, 15, 25 M☉ and produces valid monotone tracks across 0.5..40 M☉', () => {
    for (const anchor of [1, 5, 15, 25]) {
      expect(trackForMass(anchor)).toBe(STELLAR_TRACKS.find((t) => t.initialMassSolar === anchor));
    }

    const probeMasses = [0.5, 0.8, 1, 1.5, 2.5, 5, 7.5, 8, 10, 15, 22, 25, 35, 40];
    for (const m of probeMasses) {
      const tr = trackForMass(m);
      expect(tr.initialMassSolar).toBeCloseTo(m, 3);
      expect(tr.points[0].ageYr).toBe(0);
      for (let i = 1; i < tr.points.length; i++) {
        expect(tr.points[i].ageYr).toBeGreaterThan(tr.points[i - 1].ageYr);
        expect(tr.points[i].massSolar).toBeLessThanOrEqual(tr.points[i - 1].massSolar + 1e-12);
        expect(tr.points[i].massSolar).toBeGreaterThan(0);
      }

      const markers = trackMarkers(tr).map((x) => x.marker);
      const fate = stellarFate(m);
      if (m < 8) {
        expect(tr.points[tr.points.length - 1].phase).toBe('white_dwarf');
        expect(markers).toContain('planetaryNebula');
        expect(fate.remnant).toBe('white_dwarf');
      } else {
        expect(tr.points[tr.points.length - 1].phase).toBe('rsg');
        expect(markers).toContain('collapse');
        expect(fate.remnant).toBe(m < 22 ? 'neutron_star' : 'black_hole');
      }

      const mid = stellarStateAt(tr, starAgeRange(m).default);
      expect(Number.isFinite(mid.radiusSolar) && mid.radiusSolar > 0).toBe(true);
      expect(Number.isFinite(mid.luminositySolar) && mid.luminositySolar > 0).toBe(true);
      expect(Number.isFinite(mid.teffK) && mid.teffK > 0).toBe(true);
    }
  });

  it('clampSpec preserves continuous initialMass instead of snapping to 4 discrete anchors', () => {
    const clamped3 = clampSpec({ class: 'star', id: 1, name: '', initialMass: 3.2, ageYr: 1e8 });
    const clamped12 = clampSpec({ class: 'star', id: 2, name: '', initialMass: 12.5, ageYr: 5e6 });
    expect(clamped3.class === 'star' && clamped3.initialMass).toBeCloseTo(3.2, 3);
    expect(clamped12.class === 'star' && clamped12.initialMass).toBeCloseTo(12.5, 3);
  });

  it('allows standing on star photosphere at any initial mass and any evolutionary stage', () => {
    const specs: BodySpec[] = [
      { class: 'star', id: 1, name: 'Sun MS', initialMass: 1, ageYr: 4.57e9 },
      { class: 'star', id: 2, name: 'Sun RGB', initialMass: 1, ageYr: 12.2e9 },
      { class: 'star', id: 3, name: 'Sun AGB', initialMass: 1, ageYr: 12.415e9 },
      { class: 'star', id: 4, name: 'Sun PN', initialMass: 1, ageYr: 12.41853e9 },
      { class: 'star', id: 5, name: 'HighMass RSG', initialMass: 15, ageYr: 1.25e7 },
      { class: 'star', id: 6, name: 'Massive MS', initialMass: 25, ageYr: 3e6 },
    ];
    for (const s of specs) {
      expect(standKindOf(s)).toBe('sun');
      expect(closeKindOf(s, true)).toBe('sun');
    }
    expect(closeKindOf(specs[0], false)).toBe('sun');
    expect(closeKindOf(specs[2], false)).toBeNull();
    expect(closeKindOf(specs[4], false)).toBeNull();
  });

  it('collapseRemnantSpec & collapseBurstVisual handle <8 WD (null), 8..21.9 NS, and >=22 BH remnants cleanly', () => {
    expect(collapseRemnantSpec(1, 'Sun')).toBeNull();
    expect(collapseRemnantSpec(5, 'Star')).toBeNull();

    const ns = collapseRemnantSpec(15, 'Rigel');
    expect(ns).not.toBeNull();
    expect(ns!.class).toBe('neutron_star');
    if (ns!.class === 'neutron_star') {
      expect(ns!.mass).toBeCloseTo(1.4, 2);
      expect(ns!.radiusKm).toBe(12);
      expect(ns!.name).toBe('Rigel (NS)');
    }

    const bh = collapseRemnantSpec(25, 'Eta Car');
    expect(bh).not.toBeNull();
    expect(bh!.class).toBe('black_hole');
    if (bh!.class === 'black_hole') {
      expect(bh!.mass).toBeCloseTo(10, 1);
      expect(bh!.name).toBe('Eta Car (BH)');
    }

    const t0 = collapseBurstVisual(0, 500);
    expect(t0.active).toBe(true);
    expect(t0.flashStrength).toBeCloseTo(1, 6);
    const t5 = collapseBurstVisual(5, 500);
    expect(t5.active).toBe(true);
    expect(t5.nebulaRadiusSolar).toBeGreaterThan(t0.nebulaRadiusSolar);
    expect(t5.nebulaIonization).toBeGreaterThan(0.5);
    const tDone = collapseBurstVisual(14, 500);
    expect(tDone.active).toBe(false);
    expect(tDone.nebulaIonization).toBe(0);
  });

  it('World.collapseStar replaces a 25 M☉ star in-place into a black_hole and a 15 M☉ star into a neutron_star with Undo', () => {
    const w = new World();
    w.load({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [
        { spec: { id: 1, name: 'Massive', class: 'star', initialMass: 25, ageYr: 7.75e6 }, position: [10, 0, 0], velocity: [0, 0, 0.2] },
        { spec: { id: 2, name: 'MidMassive', class: 'star', initialMass: 15, ageYr: 1.29e7 }, position: [10000, 0, 0], velocity: [0, 0, -0.1] },
      ],
      gravity: { onePN: false },
    });

    const resBh = w.collapseStar(1, collapseRemnantSpec(25, 'Massive')!);
    expect(resBh.ok).toBe(true);
    const bh = w.body(1)!;
    expect(bh.spec.class).toBe('black_hole');
    expect(bh.spec.name).toBe('Massive (BH)');
    expect(w.position(1)).toEqual([10, 0, 0]);
    expect(w.velocity(1)).toEqual([0, 0, 0.2]);

    const resNs = w.collapseStar(2, collapseRemnantSpec(15, 'MidMassive')!);
    expect(resNs.ok).toBe(true);
    const ns = w.body(2)!;
    expect(ns.spec.class).toBe('neutron_star');
    expect(ns.spec.name).toBe('MidMassive (NS)');

    expect(w.undo()).toBe(true);
    expect(w.body(2)!.spec.class).toBe('star');
    expect(w.undo()).toBe(true);
    expect(w.body(1)!.spec.class).toBe('star');
  });
});
