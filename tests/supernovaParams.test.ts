/**
 * supernova-lab のパラメータ・JSON プリセット・URL パーマリンク・再生シナリオ・表示レイアウト（Milestone 4A）。
 */
import { describe, expect, it } from 'vitest';
import { CAMERA_VIEWS, parseCameraPath, serializeCameraPath, type CameraKeyframe } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/supernova-lab.json';
import {
  SHEET_DISTANCE_RANGE,
  SUPERNOVA_PRESETS,
  SUPERNOVA_PRESET_IDS,
  SUPERNOVA_STAGES,
  SUPERNOVA_VIEWS,
  clampTo,
  parseSupernovaPresets,
} from '../src/experiments/supernova-lab/params';
import { SupernovaSim } from '../src/experiments/supernova-lab/scenario';
import en from '../src/i18n/en.json';
import { DAY_S, SHOCK_BREAKOUT_S } from '../src/physics/supernova';
import { ECHO_BODY_COUNT, echoBodyFrame } from '../src/render/supernova/supernovaLayout';

const run = (sim: SupernovaSim, seconds: number, fps = 30): SupernovaSim => {
  for (let i = 0; i < Math.round(seconds * fps); i++) sim.advance(1 / fps);
  return sim;
};

const lookup = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);

describe('JSON presets (src/data/presets/supernova-lab.json)', () => {
  it('loads the three presets, one per view', () => {
    const parsed = parseSupernovaPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual(['sn1987a-neutrino', 'type-ia-detonation', 'light-echo-retarded']);
    expect(parsed.presets.map((p) => p.id)).toEqual([...SUPERNOVA_PRESET_IDS]);
    expect(parsed.presets.map((p) => p.params.view)).toEqual([...SUPERNOVA_VIEWS]);
    expect(SUPERNOVA_VIEWS).toEqual(['sn1987a', 'type_ia', 'light_echo']);
  });

  it('every view is a camera view mode and keyframes round-trip', () => {
    for (const v of SUPERNOVA_VIEWS) expect(CAMERA_VIEWS).toContain(v);
    const frames: CameraKeyframe[] = SUPERNOVA_VIEWS.map((view, i) => ({ timeSec: i, view, distance: 8 + i, yaw: 0, pitch: 0.1 }));
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('title, description, view and stage keys exist in the dictionary', () => {
    for (const p of SUPERNOVA_PRESETS) {
      expect(typeof lookup(p.titleKey), p.titleKey).toBe('string');
      expect(typeof lookup(p.descKey), p.descKey).toBe('string');
    }
    for (const v of SUPERNOVA_VIEWS) {
      expect(typeof lookup(`supernovaLab.views.${v}`), v).toBe('string');
      for (const s of SUPERNOVA_STAGES[v]) expect(typeof lookup(`supernovaLab.stages.${s.id}`), s.id).toBe('string');
    }
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseSupernovaPresets(null)).toThrow();
    expect(() => parseSupernovaPresets({ experiment: 'nbody-lab', presets: [] })).toThrow();
    expect(() => parseSupernovaPresets(broken({ view: 'overview' }))).toThrow();
    expect(() => parseSupernovaPresets(broken({ sheetDistanceLy: 100 }))).toThrow();
    expect(() => parseSupernovaPresets(broken({ autoTimeScale: 'yes' }))).toThrow();
    expect(clampTo(SHEET_DISTANCE_RANGE, Number.NaN)).toBe(SHEET_DISTANCE_RANGE.default);
  });
});

describe('permalink (supernova-lab)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'light-echo-retarded',
      view: 'light_echo',
      autoTimeScale: false,
      sheetDistanceLy: 2.5,
      band: 'ir',
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('supernova-lab', state));
    expect(url).toBe('?exp=supernova-lab&preset=light-echo-retarded&view=light_echo&sheet=2.5&auto=0&band=ir&tm=scientific');
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=supernova-lab&view=overview&sheet=999&auto=maybe'))!;
    expect(c).toMatchObject({ preset: 'sn1987a-neutrino', view: 'sn1987a', sheetDistanceLy: SHEET_DISTANCE_RANGE.max, autoTimeScale: true });
  });

  it('drops the preset camera when the URL overrides the view', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=supernova-lab&preset=sn1987a-neutrino&view=type_ia'))!;
    expect(c.view).toBe('type_ia');
    expect(c.cameraDistance).toBeUndefined();
  });

  it('does not accept supernova views for other experiments', () => {
    expect(decodePermalink('?exp=bh-showcase&view=light_echo').view).toBeUndefined();
  });
});

describe('scenario (deterministic playback)', () => {
  it('SN 1987A: real-time burst, then breakout, ring and tail', () => {
    const sim = new SupernovaSim('sn1987a');
    expect(sim.timeSec).toBeLessThan(0);
    const t0 = sim.timeSec;
    run(sim, 5);
    expect(sim.timeSec - t0).toBeCloseTo(5, 6);
    run(sim, 14);
    expect(sim.timeSec).toBeGreaterThan(13);
    expect(sim.timeSec).toBeLessThan(SHOCK_BREAKOUT_S);
    expect(sim.eventAgeS).toBeLessThan(0);
    run(sim, 10);
    expect(sim.timeSec).toBeGreaterThan(SHOCK_BREAKOUT_S);
    expect(sim.eventAgeS).toBeGreaterThan(0);
    run(sim, 80);
    expect(sim.finished).toBe(true);
    expect(sim.timeSec).toBeCloseTo(1600 * DAY_S, -2);
  });

  it('is reproducible and independent of the frame rate at phase boundaries', () => {
    const a = run(new SupernovaSim('sn1987a'), 30, 30);
    const b = run(new SupernovaSim('sn1987a'), 30, 30);
    expect(a.timeSec).toBe(b.timeSec);
    const c = run(new SupernovaSim('sn1987a'), 30, 60);
    expect(c.timeSec / a.timeSec).toBeCloseTo(1, 6);
  });

  it('manual time scale overrides the automatic one', () => {
    const sim = new SupernovaSim('sn1987a');
    sim.autoTimeScale = false;
    sim.manualScale = 3600;
    run(sim, 2);
    expect(sim.timeScale).toBe(3600);
    expect(sim.timeSec).toBeCloseTo(-3 + 7200, 3);
  });

  it('jumps to every stage', () => {
    for (const view of SUPERNOVA_VIEWS) {
      const sim = new SupernovaSim(view);
      for (const stage of SUPERNOVA_STAGES[view]) {
        expect(sim.jump(stage.id)).toBe(true);
        expect(sim.timeSec).toBeCloseTo(stage.timeSec, 4);
        expect(sim.finished).toBe(false);
      }
      expect(sim.jump('nope')).toBe(false);
    }
  });
});

describe('light-echo bodies (retarded time)', () => {
  it('light up one after another and stay finite', () => {
    const position = new Float32Array(3 * ECHO_BODY_COUNT);
    const ghost = new Float32Array(3 * ECHO_BODY_COUNT);
    const light = new Float32Array(ECHO_BODY_COUNT);
    expect(echoBodyFrame(-0.1, position, ghost, light)).toBe(0);
    const early = echoBodyFrame(1, position, ghost, light);
    const later = echoBodyFrame(8, position, ghost, light);
    expect(later).toBeGreaterThan(early);
    expect(later).toBeGreaterThan(ECHO_BODY_COUNT / 2);
    for (const arr of [position, ghost, light]) for (const v of arr) expect(Number.isFinite(v)).toBe(true);
  });
});
