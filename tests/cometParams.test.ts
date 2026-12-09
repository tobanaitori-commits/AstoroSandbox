/**
 * comet-showcase のパラメータ・JSON プリセット・URL パーマリンク・再生時計・表示用レイアウト（Milestone 3A）。
 */
import { describe, expect, it } from 'vitest';
import { CAMERA_VIEWS, parseCameraPath, serializeCameraPath, type CameraKeyframe } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/comet-showcase.json';
import {
  CH_ANGLE_RANGE,
  CH_STRENGTH_RANGE,
  COMET_PRESETS,
  COMET_PRESET_IDS,
  COMET_VIEWS,
  DUST_BETA_RANGE,
  SL9_STRENGTH_RANGE,
  SUN_DISTANCE_RANGE,
  clampTo,
  parseCometPresets,
} from '../src/experiments/comet-showcase/params';
import {
  SL9_IMPACT_END_S,
  SL9_PASSAGE_END_S,
  advanceScenario,
  initialScenario,
} from '../src/experiments/comet-showcase/scenario';
import en from '../src/i18n/en.json';
import { CHELYABINSK, SL9, simulateEntry } from '../src/physics/cometImpact';
import { buildDustSyndyneGrid, sl9ApproachDistanceRj } from '../src/render/comet/cometLayout';

describe('JSON presets (src/data/presets/comet-showcase.json)', () => {
  it('loads the four presets, one per view', () => {
    const parsed = parseCometPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual([...COMET_PRESET_IDS]);
    expect(parsed.presets.map((p) => p.id)).toEqual(['earth-orbit-comet', 'surface-comet-tail', 'sl9-tidal-breakup', 'chelyabinsk-airburst']);
    expect(parsed.presets.map((p) => p.params.view)).toEqual([...COMET_VIEWS]);
    expect(parsed.defaultPreset).toBe('earth-orbit-comet');
  });

  it('the observed presets carry the observed / default values', () => {
    const ch = COMET_PRESETS.find((p) => p.id === 'chelyabinsk-airburst')!.params;
    expect(ch.entryAngleDeg).toBe(CHELYABINSK.entryAngleDeg);
    expect(ch.strengthMPa).toBe(CHELYABINSK.tensileStrengthPa / 1e6);
    expect(COMET_PRESETS.find((p) => p.id === 'sl9-tidal-breakup')!.params.sl9StrengthPa).toBe(SL9.tensileStrengthPa);
  });

  it('every view is a camera view mode and keyframes round-trip', () => {
    for (const v of COMET_VIEWS) expect(CAMERA_VIEWS).toContain(v);
    const frames: CameraKeyframe[] = COMET_VIEWS.map((view, i) => ({ timeSec: i, view, distance: 5 + i, yaw: 0, pitch: 0.1 }));
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('title, description and view-name keys exist in the dictionaries', () => {
    const get = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);
    for (const p of COMET_PRESETS) {
      expect(typeof get(p.titleKey), p.titleKey).toBe('string');
      expect(typeof get(p.descKey), p.descKey).toBe('string');
    }
    for (const v of COMET_VIEWS) expect(typeof get(`cometShowcase.views.${v}`), v).toBe('string');
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseCometPresets(null)).toThrow();
    expect(() => parseCometPresets({ experiment: 'sun-showcase', presets: [] })).toThrow();
    expect(() => parseCometPresets(broken({ view: 'overview' }))).toThrow();
    expect(() => parseCometPresets(broken({ betaDust: 2 }))).toThrow();
    expect(() => parseCometPresets(broken({ rocheGuide: 'yes' }))).toThrow();
  });

  it('ranges cover both outcomes of the strength sliders', () => {
    expect(DUST_BETA_RANGE).toMatchObject({ min: 0.05, max: 0.8 });
    expect(SL9_STRENGTH_RANGE.min).toBeLessThan(61);
    expect(SL9_STRENGTH_RANGE.max).toBeGreaterThanOrEqual(500);
    expect(CH_STRENGTH_RANGE.default).toBe(1.5);
    expect(CH_ANGLE_RANGE.default).toBe(18.3);
    expect(clampTo(SUN_DISTANCE_RANGE, Number.NaN)).toBe(SUN_DISTANCE_RANGE.default);
  });
});

describe('permalink (comet-showcase)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'chelyabinsk-airburst',
      view: 'chelyabinsk',
      betaDust: 0.6,
      sunDistanceAu: 0.8,
      sl9StrengthPa: 500,
      rocheGuide: false,
      entryAngleDeg: 45,
      strengthMPa: 10,
      autoTimeScale: false,
      band: 'ir',
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('comet-showcase', state));
    expect(url).toBe(
      '?exp=comet-showcase&preset=chelyabinsk-airburst&view=chelyabinsk&beta=0.6&rau=0.8&sl9s=500&angle=45&mpa=10&roche=0&auto=0&band=ir&tm=scientific',
    );
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=comet-showcase&view=overview&beta=9&rau=abc&roche=maybe'))!;
    expect(c).toMatchObject({ preset: 'earth-orbit-comet', view: 'earth_comet', betaDust: 0.8 });
    expect(c.sunDistanceAu).toBe(COMET_PRESETS[0].params.sunDistanceAu);
  });

  it('drops the preset camera when the URL overrides the view', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=comet-showcase&preset=earth-orbit-comet&view=sl9'))!;
    expect(c.view).toBe('sl9');
    expect(c.cameraDistance).toBeUndefined();
  });

  it('does not accept comet views for other experiments', () => {
    expect(decodePermalink('?exp=bh-showcase&view=sl9').view).toBeUndefined();
  });
});

describe('scenario clock (TimeController, deterministic)', () => {
  const traj = simulateEntry();
  const options = { auto: true, sl9Broken: true, trajectory: traj };
  const run = (view: 'sl9' | 'chelyabinsk', fps: number, seconds: number) => {
    const s = initialScenario(view, traj);
    for (let i = 0; i < Math.round(seconds * fps); i++) advanceScenario(s, 1 / fps, options);
    return s;
  };

  it('is reproducible and nearly independent of the frame rate', () => {
    expect(run('chelyabinsk', 30, 6).clock.totalSeconds).toBe(run('chelyabinsk', 30, 6).clock.totalSeconds);
    expect(run('chelyabinsk', 30, 6).clock.totalSeconds).toBeCloseTo(run('chelyabinsk', 60, 6).clock.totalSeconds, 0);
  });

  it('Chelyabinsk starts above the atmosphere and slows to real time during entry', () => {
    const s = initialScenario('chelyabinsk', traj);
    expect(s.clock.totalSeconds).toBeLessThan(0);
    advanceScenario(s, 1 / 30, options);
    expect(s.timeScale).toBeGreaterThan(5);
    for (let i = 0; i < 30 * 8; i++) advanceScenario(s, 1 / 30, options);
    expect(s.timeScale).toBeCloseTo(1, 6);
  });

  it('auto off means real time', () => {
    const s = initialScenario('chelyabinsk', traj);
    advanceScenario(s, 1, { ...options, auto: false });
    expect(s.timeScale).toBe(1);
  });

  it('SL9 passes from the 1992 flyby to the 1994 impacts only if it broke up', () => {
    const broken = run('sl9', 30, 150);
    expect(broken.act).toBe('impact');
    expect(broken.clock.totalSeconds).toBeCloseTo(SL9_IMPACT_END_S, 6);
    const intact = initialScenario('sl9', traj);
    for (let i = 0; i < 30 * 150; i++) advanceScenario(intact, 1 / 30, { ...options, sl9Broken: false });
    expect(intact.act).toBe('passage');
    expect(intact.clock.totalSeconds).toBeCloseTo(SL9_PASSAGE_END_S, 6);
  });
});

describe('display layout', () => {
  it('impact approach distance is compressed, monotonic and zero at impact', () => {
    expect(sl9ApproachDistanceRj(0)).toBe(0);
    let prev = 0;
    for (const t of [600, 3600, 36000, 480000]) {
      const d = sl9ApproachDistanceRj(t);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
    expect(prev).toBeLessThan(6);
  });

  it('dust syndyne grid is normalized to unit length and finite', () => {
    const g = buildDustSyndyneGrid(1, 0.4);
    let max = 0;
    for (let i = 0; i < g.points.length; i += 2) {
      expect(Number.isFinite(g.points[i]) && Number.isFinite(g.points[i + 1])).toBe(true);
      max = Math.max(max, Math.hypot(g.points[i], g.points[i + 1]));
    }
    expect(max).toBeCloseTo(1, 6);
    // x = 反太陽方向、y = 公転の進行方向
    expect(g.points[g.points.length - 2]).toBeGreaterThan(0);
    expect(g.points[g.points.length - 1]).toBeLessThan(0);
  });
});
