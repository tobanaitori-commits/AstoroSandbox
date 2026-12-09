/**
 * wormhole-lab のパラメータ・JSON プリセット・URL パーマリンク・通り抜けの軌道・タイムマシン再生（SPEC §11 Phase 5）。
 * 単位：長さ ρ（喉の半径）、タイムマシンは 年・光年（c = 1）。
 */
import { describe, expect, it } from 'vitest';
import { CAMERA_VIEWS, parseCameraPath, serializeCameraPath } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/wormhole-lab.json';
import {
  BETA_RANGE,
  CAMERA_ELL_RANGE,
  DNEG_A_RANGE,
  DNEG_M_RANGE,
  SEPARATION_RANGE,
  TRIP_RANGE,
  WORMHOLE_PRESETS,
  WORMHOLE_PRESET_IDS,
  WORMHOLE_VIEWS,
  clampTo,
  parseWormholePresets,
  spacetimeDiagramExtent,
  timeMachineYearsAt,
  travelEll,
  TRAVEL_SECONDS,
  TIME_MACHINE_PLAY_SECONDS,
  wormholePresetById,
} from '../src/experiments/wormhole-lab/params';
import en from '../src/i18n/en.json';
import { WORMHOLE_SHAPES } from '../src/physics/wormhole';
import { chronologyHorizonYears } from '../src/physics/wormholeTimeMachine';

const lookup = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);

describe('JSON presets (src/data/presets/wormhole-lab.json)', () => {
  it('loads the presets in order with a valid default', () => {
    const parsed = parseWormholePresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual([...WORMHOLE_PRESET_IDS]);
    expect(parsed.defaultPreset).toBe('ellis-throat');
    expect(wormholePresetById('twin-time-machine')!.params.view).toBe('time_machine');
  });

  it('the camera view is registered and keyframes round-trip', () => {
    expect(CAMERA_VIEWS).toContain('wormhole');
    const frames = [{ timeSec: 0, view: 'wormhole' as const, distance: 6, yaw: 0.3, pitch: 0.1 }];
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('every label key exists in the dictionary', () => {
    for (const p of WORMHOLE_PRESETS) {
      expect(typeof lookup(p.titleKey), p.titleKey).toBe('string');
      expect(typeof lookup(p.descKey), p.descKey).toBe('string');
    }
    for (const v of WORMHOLE_VIEWS) expect(typeof lookup(`wormholeLab.views.${v}`), v).toBe('string');
    for (const s of WORMHOLE_SHAPES) expect(typeof lookup(`wormholeLab.shapes.${s}`), s).toBe('string');
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseWormholePresets(null)).toThrow();
    expect(() => parseWormholePresets({ experiment: 'kerr-bh', presets: [] })).toThrow();
    expect(() => parseWormholePresets(broken({ shape: 'torus' }))).toThrow();
    expect(() => parseWormholePresets(broken({ beta: 1 }))).toThrow();
    expect(() => parseWormholePresets(broken({ cameraEll: 1000 }))).toThrow();
    expect(() => parseWormholePresets(broken({ view: 'inside' }))).toThrow();
    expect(clampTo(BETA_RANGE, Number.NaN)).toBe(BETA_RANGE.default);
    expect(clampTo(DNEG_M_RANGE, 0)).toBe(DNEG_M_RANGE.min);
  });
});

describe('permalink (wormhole-lab)', () => {
  it('round-trips the experiment state (ℓ keeps its sign = side of the throat)', () => {
    const state = {
      preset: 'long-tunnel',
      view: 'traverse',
      shape: 'dneg',
      dnegA: 1.5,
      dnegM: 0.2,
      cameraEll: -4.5,
      beta: 0.9,
      tripYears: 12,
      separationLy: 2,
      grid: true,
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('wormhole-lab', state));
    expect(url).toBe('?exp=wormhole-lab&preset=long-tunnel&view=traverse&shape=dneg&a=1.5&mw=0.2&l=-4.5&beta=0.9&trip=12&sep=2&grid=1&tm=scientific');
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=wormhole-lab&shape=torus&l=-999&beta=7&a=-1&view=x'))!;
    expect(c).toMatchObject({ preset: 'ellis-throat', shape: 'ellis', cameraEll: -CAMERA_ELL_RANGE.max, beta: BETA_RANGE.max, dnegA: DNEG_A_RANGE.min });
    expect(c.view).toBe('traverse');
  });
});

describe('travel through the throat', () => {
  it('goes smoothly from +L to −L, crossing ℓ = 0 at the midpoint', () => {
    expect(travelEll(6, 0)).toBeCloseTo(6, 12);
    expect(travelEll(6, 0.5)).toBeCloseTo(0, 12);
    expect(travelEll(6, 1)).toBeCloseTo(-6, 12);
    expect(travelEll(-6, 1)).toBeCloseTo(6, 12);
    expect(travelEll(6, 2)).toBeCloseTo(-6, 12);
    expect(TRAVEL_SECONDS).toBeGreaterThan(4);
  });
});

describe('time-machine playback', () => {
  const p = { beta: 0.8, tripYears: 10, separationLy: 1 };

  it('maps screen time to the mouth-A clock and covers the chronology horizon', () => {
    const t0 = timeMachineYearsAt(p, 0);
    const t1 = timeMachineYearsAt(p, TIME_MACHINE_PLAY_SECONDS);
    expect(t0).toBeLessThan(0);
    expect(t1).toBeGreaterThan(p.tripYears);
    expect(t1).toBeGreaterThan(chronologyHorizonYears(p)!);
    expect(timeMachineYearsAt(p, TIME_MACHINE_PLAY_SECONDS * 5)).toBe(t1);
    expect(timeMachineYearsAt(p, 3)).toBeLessThan(timeMachineYearsAt(p, 4));
  });

  it('the spacetime diagram contains both worldlines for the whole playback', () => {
    for (const q of [p, { beta: BETA_RANGE.max, tripYears: TRIP_RANGE.max, separationLy: SEPARATION_RANGE.min }]) {
      const e = spacetimeDiagramExtent(q);
      expect(e.xMin).toBeLessThan(0);
      expect(e.xMax).toBeGreaterThanOrEqual(q.separationLy + (q.beta * q.tripYears) / 2);
      expect(e.tMin).toBeLessThanOrEqual(timeMachineYearsAt(q, 0));
      expect(e.tMax).toBeGreaterThanOrEqual(timeMachineYearsAt(q, TIME_MACHINE_PLAY_SECONDS));
    }
  });
});
