/**
 * stellar-evolution のパラメータ・JSON プリセット・URL パーマリンク・再生シナリオ・HR 図の座標（Milestone 4B）。
 */
import { describe, expect, it } from 'vitest';
import { CAMERA_VIEWS, parseCameraPath, serializeCameraPath } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/stellar-evolution.json';
import {
  DISTANCE_RANGE,
  MANUAL_SCALES,
  STELLAR_PRESETS,
  STELLAR_PRESET_IDS,
  TEST_PLANET_RANGE,
  activeTrackMarker,
  clampTo,
  hrDiagramPoint,
  hrDiagramTrackPath,
  hrMainSequenceBandPath,
  nearestTrackAge,
  parseStellarPresets,
  stellarPresetById,
} from '../src/experiments/stellar-evolution/params';
import { AFTERLIFE_SCREEN_S, StellarSim } from '../src/experiments/stellar-evolution/scenario';
import en from '../src/i18n/en.json';
import { PHASE_TRANSITION_RULES } from '../src/physics/phaseTransitions';
import { STELLAR_PHASES, TRACK_MARKERS, TRACK_MASSES, trackByMass, trackEndAge, trackMarkers } from '../src/physics/stellarEvolution';

const run = (sim: StellarSim, seconds: number, fps = 30): StellarSim => {
  for (let i = 0; i < Math.round(seconds * fps); i++) sim.advance(1 / fps);
  return sim;
};

const lookup = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);

describe('JSON presets (src/data/presets/stellar-evolution.json)', () => {
  it('loads one preset per track mass', () => {
    const parsed = parseStellarPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual([...STELLAR_PRESET_IDS]);
    expect(parsed.presets.map((p) => p.params.initialMassSolar)).toEqual([...TRACK_MASSES]);
    expect(parsed.defaultPreset).toBe('sun-future');
    expect(stellarPresetById('sun-future')!.params.startMarker).toBe('present');
  });

  it('the camera view is registered and keyframes round-trip', () => {
    expect(CAMERA_VIEWS).toContain('stellar_system');
    const frames = [{ timeSec: 0, view: 'stellar_system' as const, distance: 3, yaw: 0, pitch: 0.2 }];
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('every label key exists in the dictionary', () => {
    for (const p of STELLAR_PRESETS) {
      expect(typeof lookup(p.titleKey), p.titleKey).toBe('string');
      expect(typeof lookup(p.descKey), p.descKey).toBe('string');
    }
    for (const ph of STELLAR_PHASES) expect(typeof lookup(`stellarEvolution.phases.${ph}`), ph).toBe('string');
    for (const m of TRACK_MARKERS) expect(typeof lookup(`stellarEvolution.markers.${m}`), m).toBe('string');
    for (const s of MANUAL_SCALES) expect(typeof lookup(`stellarEvolution.scales.${s.id}`), s.id).toBe('string');
    for (const r of PHASE_TRANSITION_RULES) {
      for (const stage of r.path) expect(typeof lookup(`stellarEvolution.fateStages.${stage}`), stage).toBe('string');
    }
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseStellarPresets(null)).toThrow();
    expect(() => parseStellarPresets({ experiment: 'supernova-lab', presets: [] })).toThrow();
    expect(() => parseStellarPresets(broken({ initialMassSolar: 3 }))).toThrow();
    expect(() => parseStellarPresets(broken({ scale: 'huge' }))).toThrow();
    expect(() => parseStellarPresets(broken({ testPlanetAU: 100 }))).toThrow();
    // 15 M☉ のトラックに「現在の太陽」のマーカーはない
    expect(() => parseStellarPresets(broken({ initialMassSolar: 15 }))).toThrow();
    expect(clampTo(TEST_PLANET_RANGE, Number.NaN)).toBe(TEST_PLANET_RANGE.default);
  });
});

describe('permalink (stellar-evolution)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'massive-neutron-star',
      initialMassSolar: 15,
      scale: 'real',
      testPlanetAU: 2.5,
      autoTimeScale: false,
      band: 'ir',
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('stellar-evolution', state));
    expect(url).toBe('?exp=stellar-evolution&preset=massive-neutron-star&m=15&scale=real&tp=2.5&auto=0&band=ir&tm=scientific');
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=stellar-evolution&m=3&scale=huge&tp=999&auto=maybe'))!;
    expect(c).toMatchObject({ preset: 'sun-future', initialMassSolar: 1, scale: 'exaggerated', testPlanetAU: TEST_PLANET_RANGE.max });
  });

  it('a different mass drops the preset camera and start marker', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=stellar-evolution&preset=sun-future&m=25'))!;
    expect(c.initialMassSolar).toBe(25);
    expect(c.cameraDistance).toBeUndefined();
    expect(c.startMarker).toBeUndefined();
  });
});

describe('scenario (deterministic playback)', () => {
  it('plays the whole 1 M☉ track in a bounded time, segment by segment', () => {
    const track = trackByMass(1)!;
    const sim = new StellarSim(track);
    expect(sim.ageYr).toBe(0);
    run(sim, 3);
    expect(sim.phase).toBe('ms');
    run(sim, 200);
    expect(sim.finished).toBe(true);
    expect(sim.ageYr).toBe(trackEndAge(track));
  });

  it('auto time scale slows down for short phases (post-AGB ≪ main sequence)', () => {
    const track = trackByMass(1)!;
    const sim = new StellarSim(track);
    const ms = sim.timeScale;
    sim.jump('agbTip');
    expect(sim.timeScale).toBeLessThan(ms / 1e4);
  });

  it('is reproducible and independent of the frame rate', () => {
    const track = trackByMass(1)!;
    const a = run(new StellarSim(track), 40, 30);
    const b = run(new StellarSim(track), 40, 30);
    expect(a.ageYr).toBe(b.ageYr);
    const c = run(new StellarSim(track), 40, 60);
    expect(c.ageYr / a.ageYr).toBeCloseTo(1, 6);
  });

  it('manual time scale overrides the automatic one', () => {
    const sim = new StellarSim(trackByMass(1)!);
    sim.autoTimeScale = false;
    sim.manualScale = MANUAL_SCALES[2].scale;
    run(sim, 2);
    expect(sim.timeScale).toBe(MANUAL_SCALES[2].scale);
    expect(sim.ageYr).toBeCloseTo(2 * MANUAL_SCALES[2].scale, -2);
  });

  it('massive stars: collapse at the track end, then the remnant for a while', () => {
    const track = trackByMass(15)!;
    const sim = new StellarSim(track);
    sim.jump('collapse');
    expect(sim.collapseAgeS).toBe(0);
    expect(sim.finished).toBe(false);
    run(sim, AFTERLIFE_SCREEN_S + 1);
    expect(sim.collapseAgeS).toBeGreaterThan(AFTERLIFE_SCREEN_S);
    expect(sim.finished).toBe(true);
    expect(sim.ageYr).toBe(trackEndAge(track));
  });

  it('jumps to every marker and seeks to an age', () => {
    for (const m of TRACK_MASSES) {
      const track = trackByMass(m)!;
      const sim = new StellarSim(track);
      for (const k of trackMarkers(track)) {
        expect(sim.jump(k.marker)).toBe(true);
        expect(sim.ageYr).toBe(k.ageYr);
      }
      expect(sim.jump('present')).toBe(m === 1);
      sim.seek(-10);
      expect(sim.ageYr).toBe(0);
      sim.seek(1e20);
      expect(sim.ageYr).toBe(trackEndAge(track));
    }
  });
});

describe('HR diagram coordinates', () => {
  it('temperature increases to the left, luminosity upwards', () => {
    const hot = hrDiagramPoint(4.5, 0);
    const cool = hrDiagramPoint(3.5, 0);
    expect(hot.x).toBeLessThan(cool.x);
    expect(hrDiagramPoint(3.7, 3).y).toBeLessThan(hrDiagramPoint(3.7, 0).y);
  });

  it('track paths are SVG polylines and clicking near a point returns its age', () => {
    const track = trackByMass(1)!;
    const d = hrDiagramTrackPath(track);
    expect(d.startsWith('M')).toBe(true);
    // RGB の頂点の近くは AGB も通るので、まぎれのない主系列の終わりで確かめる
    const tip = trackMarkers(track).find((k) => k.marker === 'tams')!;
    const p = track.points[tip.index];
    const at = hrDiagramPoint(p.logTeff, p.logL);
    expect(nearestTrackAge(track, at.x, at.y)).toBeCloseTo(tip.ageYr, -6);

    // 連続射影：zams と present のちょうど中点（2.285e9 年付近）を返す
    const p0 = hrDiagramPoint(track.points[0].logTeff, track.points[0].logL);
    const p1 = hrDiagramPoint(track.points[1].logTeff, track.points[1].logL);
    const midAge = nearestTrackAge(track, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
    expect(midAge).toBeCloseTo((track.points[0].ageYr + track.points[1].ageYr) / 2, -4);
  });

  it('main-sequence band path is closed and spans hot-bright upper-left to cool-faint lower-right', () => {
    const band = hrMainSequenceBandPath();
    expect(band.startsWith('M')).toBe(true);
    expect(band.endsWith('Z')).toBe(true);
    expect(band).not.toContain('NaN');
    const nums = band.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    expect(nums.length).toBeGreaterThanOrEqual(20);
    // 最初は 25 M☉ ZAMS（左上）、中盤は赤色矮星延長（右下）
    expect(nums[0]).toBeLessThan(nums[8]);
    expect(nums[1]).toBeLessThan(nums[9]);
  });

  it('activeTrackMarker detects nearby evolutionary markers and returns null in between', () => {
    const track = trackByMass(1)!;
    expect(activeTrackMarker(track, 4.57e9)).toBe('present');
    expect(activeTrackMarker(track, 12.28e9)).toBe('rgbTip');
    expect(activeTrackMarker(track, 12.4188e9)).toBe('whiteDwarf');
    expect(activeTrackMarker(track, 6.5e9)).toBeNull();
  });

  it('maxAgeYr caps HR path, nearestTrackAge projection, and activeTrackMarker to reachable stages', () => {
    const track = trackByMass(1)!;
    const maxAge = 12.41854e9; // 惑星状星雲 (post_agb)の直後, white_dwarf より前
    const full = hrDiagramTrackPath(track);
    const capped = hrDiagramTrackPath(track, maxAge);
    expect(capped.length).toBeLessThan(full.length);

    const wd = trackMarkers(track).find((m) => m.marker === 'whiteDwarf')!;
    const wdPt = track.points[wd.index];
    const wdAt = hrDiagramPoint(wdPt.logTeff, wdPt.logL);
    expect(nearestTrackAge(track, wdAt.x, wdAt.y, maxAge)).toBeLessThanOrEqual(maxAge);
    expect(activeTrackMarker(track, maxAge, maxAge)).toBe('planetaryNebula');
  });
});

describe('ranges', () => {
  it('distance and test planet ranges are positive (log sliders)', () => {
    expect(DISTANCE_RANGE.min).toBeGreaterThan(0);
    expect(TEST_PLANET_RANGE.min).toBeGreaterThan(0);
  });
});
