/**
 * nbody-lab のパラメータ・JSON プリセット・URL パーマリンク・再生シナリオ・表示レイアウト（Milestone 3B）。
 */
import { describe, expect, it } from 'vitest';
import { CAMERA_VIEWS, parseCameraPath, serializeCameraPath, type CameraKeyframe } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/nbody-lab.json';
import {
  BH_MASS_RANGE,
  C_OVER_V_RANGE,
  MASS_RATIO_RANGE,
  NBODY_PRESETS,
  NBODY_PRESET_IDS,
  NBODY_VIEWS,
  PENETRATION_RANGE,
  clampTo,
  parseNbodyPresets,
} from '../src/experiments/nbody-lab/params';
import {
  BinarySim,
  PrecessionSim,
  TdeSim,
  ThreeBodySim,
  TrailBuffer,
  integratorLocked,
  type NbodySettings,
} from '../src/experiments/nbody-lab/scenario';
import en from '../src/i18n/en.json';
import { tdeDebrisFrame } from '../src/render/nbody/tdeLayout';
import { TDE_DEBRIS_COUNT, hillsMassSolar } from '../src/physics/tde';

const SETTINGS: NbodySettings = {
  integrator: 'yoshida4',
  onePN: true,
  cOverV: 9,
  massRatio: 1,
  bhMassSolar: 1e6,
  penetration: 1.5,
  system: 'figure8',
};

const run = <T extends { advance(dt: number): void }>(sim: T, seconds: number, fps = 30): T => {
  for (let i = 0; i < Math.round(seconds * fps); i++) sim.advance(1 / fps);
  return sim;
};

describe('JSON presets (src/data/presets/nbody-lab.json)', () => {
  it('loads the four presets, one per view', () => {
    const parsed = parseNbodyPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual(['binary-bh-gw-chirp', 'mercury-1pn-precession', 'tde-swift-j1644', 'three-body-choreography']);
    expect(parsed.presets.map((p) => p.id)).toEqual([...NBODY_PRESET_IDS]);
    expect(parsed.presets.map((p) => p.params.view)).toEqual([...NBODY_VIEWS]);
    expect(NBODY_VIEWS).toEqual(['binary_bh', 'precession', 'tde', 'three_body']);
  });

  it('never stores an audio on/off flag', () => {
    for (const p of presetsJson.presets) expect(Object.keys(p.params)).not.toContain('audio');
  });

  it('every view is a camera view mode and keyframes round-trip', () => {
    for (const v of NBODY_VIEWS) expect(CAMERA_VIEWS).toContain(v);
    const frames: CameraKeyframe[] = NBODY_VIEWS.map((view, i) => ({ timeSec: i, view, distance: 5 + i, yaw: 0, pitch: 0.1 }));
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('title, description and view-name keys exist in the dictionaries', () => {
    const get = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);
    for (const p of NBODY_PRESETS) {
      expect(typeof get(p.titleKey), p.titleKey).toBe('string');
      expect(typeof get(p.descKey), p.descKey).toBe('string');
    }
    for (const v of NBODY_VIEWS) expect(typeof get(`nbodyLab.views.${v}`), v).toBe('string');
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseNbodyPresets(null)).toThrow();
    expect(() => parseNbodyPresets({ experiment: 'comet-showcase', presets: [] })).toThrow();
    expect(() => parseNbodyPresets(broken({ view: 'overview' }))).toThrow();
    expect(() => parseNbodyPresets(broken({ massRatio: 2 }))).toThrow();
    expect(() => parseNbodyPresets(broken({ integrator: 'euler' }))).toThrow();
    expect(() => parseNbodyPresets(broken({ jet: 'yes' }))).toThrow();
  });

  it('ranges straddle the Hills mass', () => {
    expect(BH_MASS_RANGE).toMatchObject({ min: 1e6, max: 1e9 });
    expect(hillsMassSolar(1, 1, 0)).toBeGreaterThan(BH_MASS_RANGE.min);
    expect(hillsMassSolar(1, 1, 0)).toBeLessThan(BH_MASS_RANGE.max);
    expect(PENETRATION_RANGE.min).toBeGreaterThanOrEqual(1);
    expect(MASS_RATIO_RANGE.max).toBe(1);
    expect(clampTo(C_OVER_V_RANGE, Number.NaN)).toBe(C_OVER_V_RANGE.default);
  });
});

describe('permalink (nbody-lab)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'tde-swift-j1644',
      view: 'tde',
      integrator: 'dopri45',
      onePN: false,
      cOverV: 12,
      massRatio: 0.5,
      bhMassSolar: 1000000000,
      penetration: 2,
      jet: false,
      system: 'pythagorean',
      band: 'ir',
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('nbody-lab', state));
    expect(url).toBe(
      '?exp=nbody-lab&preset=tde-swift-j1644&view=tde&integ=dopri45&sys=pythagorean&cv=12&q=0.5&mbh=1000000000&pen=2&pn=0&jet=0&band=ir&tm=scientific',
    );
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('never shares or accepts the audio state', () => {
    const url = encodePermalink(permalinkFromState('nbody-lab', { view: 'binary_bh', audio: true, volume: 1 }));
    expect(url).not.toMatch(/audio|volume/);
    expect(permalinkToPresetConfig(decodePermalink('?exp=nbody-lab&audio=1'))!.audio).toBeUndefined();
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=nbody-lab&view=overview&q=9&cv=abc&integ=euler&mbh=1e30'))!;
    expect(c).toMatchObject({ preset: 'binary-bh-gw-chirp', view: 'binary_bh', massRatio: 1, bhMassSolar: 1e9 });
    expect(c.integrator).toBe(NBODY_PRESETS[0].params.integrator);
  });

  it('drops the preset camera when the URL overrides the view', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=nbody-lab&preset=binary-bh-gw-chirp&view=tde'))!;
    expect(c.view).toBe('tde');
    expect(c.cameraDistance).toBeUndefined();
  });

  it('does not accept N-body views for other experiments', () => {
    expect(decodePermalink('?exp=bh-showcase&view=tde').view).toBeUndefined();
  });
});

describe('scenarios (deterministic playback)', () => {
  it('velocity-dependent / dissipative scenes are locked to the adaptive integrator', () => {
    expect(integratorLocked('binary_bh', true)).toBe(true);
    expect(integratorLocked('binary_bh', false)).toBe(true);
    expect(integratorLocked('precession', true)).toBe(true);
    expect(integratorLocked('precession', false)).toBe(false);
    expect(integratorLocked('three_body', true)).toBe(false);
    expect(new BinarySim(SETTINGS).integratorKind).toBe('dopri45');
    expect(new PrecessionSim(SETTINGS).integratorKind).toBe('dopri45');
    expect(new PrecessionSim({ ...SETTINGS, onePN: false }).integratorKind).toBe('yoshida4');
    expect(new ThreeBodySim(SETTINGS).integratorKind).toBe('yoshida4');
  });

  it('binary: chirps, merges within a short clip and rings down without NaN', () => {
    const sim = new BinarySim(SETTINGS);
    const f0 = sim.gwFrequencyNorm;
    run(sim, 10);
    expect(sim.merged).toBe(false);
    expect(sim.gwFrequencyNorm).toBeGreaterThan(f0);
    run(sim, 50);
    expect(sim.merged).toBe(true);
    expect(sim.ringdownAgeS).toBeGreaterThan(1);
    expect(sim.gwFrequencyNorm).toBeCloseTo(1, 6);
    expect(sim.remnantMass).toBeLessThan(1);
    expect(sim.remnantMass).toBeGreaterThan(0.9);
    for (const v of sim.wave) expect(Number.isFinite(v)).toBe(true);
  });

  it('binary: unequal masses also merge', () => {
    const sim = run(new BinarySim({ ...SETTINGS, massRatio: MASS_RATIO_RANGE.min }), 90);
    expect(sim.merged).toBe(true);
  });

  it('is reproducible', () => {
    const a = run(new BinarySim(SETTINGS), 5);
    const b = run(new BinarySim(SETTINGS), 5);
    expect([...a.state.x, ...a.state.y]).toEqual([...b.state.x, ...b.state.y]);
  });

  it('precession: measures a shift close to the 1PN prediction, none when 1PN is off', () => {
    const on = run(new PrecessionSim(SETTINGS), 15);
    expect(on.measuredShiftRad).not.toBeNull();
    expect(Math.abs(on.measuredShiftRad! / on.predictedShiftRad - 1)).toBeLessThan(0.25);
    const off = run(new PrecessionSim({ ...SETTINGS, onePN: false }), 15);
    expect(off.predictedShiftRad).toBe(0);
    expect(Math.abs(off.measuredShiftRad!)).toBeLessThan(1e-3);
  });

  it('three-body: both integrators keep the figure eight; errors stay small', () => {
    for (const integrator of ['yoshida4', 'dopri45'] as const) {
      const sim = run(new ThreeBodySim({ ...SETTINGS, integrator }), 20);
      expect(sim.energyError).toBeLessThan(1e-6);
      expect(sim.angularError).toBeLessThan(1e-8);
    }
  });

  it('three-body: the adaptive integrator handles the close encounters of the Pythagorean problem far better', () => {
    const s = { ...SETTINGS, system: 'pythagorean' as const };
    const adaptive = run(new ThreeBodySim({ ...s, integrator: 'dopri45' }), 8);
    const fixed = run(new ThreeBodySim(s), 8);
    expect(adaptive.energyError).toBeLessThan(1e-5);
    expect(fixed.energyError).toBeGreaterThan(100 * adaptive.energyError);
    expect(Number.isFinite(fixed.energyError)).toBe(true);
  });

  it('TDE: disrupted below the Hills mass with a later fallback; swallowed above it', () => {
    const low = new TdeSim(SETTINGS);
    expect(low.outcome).toBe('disrupted');
    expect(low.fallbackRate).toBe(0);
    run(low, 25);
    expect(low.fallbackRate).toBeGreaterThan(0);
    const high = new TdeSim({ ...SETTINGS, bhMassSolar: 1e9 });
    expect(high.outcome).toBe('swallowed');
    run(high, 25);
    expect(high.fallbackRate).toBe(0);
  });

  it('TDE debris frame: finite; the swallowed star vanishes, the disrupted one stretches', () => {
    const position = new Float32Array(TDE_DEBRIS_COUNT * 3);
    const info = new Float32Array(TDE_DEBRIS_COUNT * 2);
    const spread = () => {
      let max = 0;
      let visible = 0;
      for (let i = 0; i < TDE_DEBRIS_COUNT; i++) {
        expect(Number.isFinite(position[3 * i]) && Number.isFinite(position[3 * i + 2])).toBe(true);
        if (info[2 * i + 1] <= 0) continue;
        visible++;
        max = Math.max(max, Math.hypot(position[3 * i] - position[0], position[3 * i + 2] - position[2]));
      }
      return { max, visible };
    };
    for (const bhMassSolar of [1e6, hillsMassSolar(1, 1, 0) * 0.999, 1e9]) {
      const sim = new TdeSim({ ...SETTINGS, bhMassSolar });
      tdeDebrisFrame(sim, position, info);
      const before = spread();
      expect(before.visible).toBe(TDE_DEBRIS_COUNT);
      for (const seconds of [3, 5, 20]) {
        run(sim, seconds);
        tdeDebrisFrame(sim, position, info);
        spread();
      }
      const after = spread();
      if (bhMassSolar === 1e6) {
        expect(after.max).toBeGreaterThan(10 * before.max);
        expect(after.visible).toBeGreaterThan(TDE_DEBRIS_COUNT / 2);
      }
      if (bhMassSolar === 1e9) expect(after.visible).toBe(0);
    }
  });

  it('trail buffer keeps the newest points in order', () => {
    const t = new TrailBuffer(3);
    for (let i = 0; i < 5; i++) t.push(i, -i);
    const out = new Float32Array(9);
    expect(t.copyTo(out)).toBe(3);
    expect([out[0], out[3], out[6]]).toEqual([2, 3, 4]);
    // シーン座標：物理の (x, y) → (x, 0, −y)
    // 最も古い点は物理の (2, −2) → シーンの (2, 0, 2)
    expect([out[1], out[2]]).toEqual([0, 2]);
  });
});
