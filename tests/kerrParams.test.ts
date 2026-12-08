/**
 * kerr-bh のパラメータ・JSON プリセット・URL パーマリンク（Milestone 2A）。
 * 単位系：G = c = M = 1（ADR 0006）。
 */
import { describe, expect, it } from 'vitest';
import presetsJson from '../src/data/presets/kerr-bh.json';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import {
  KERR_PRESETS,
  KERR_PRESET_IDS,
  ORBIT_RADIUS_MAX,
  TILT_RANGE,
  clampOrbitRadius,
  clampTiltDeg,
  kerrPresetById,
  kerrPresetToConfig,
  orbitRadiusRange,
  parseKerrPresets,
} from '../src/experiments/kerr-bh/params';
import { circularOrbitClockRate, clampSpin, iscoRadius } from '../src/physics/kerr';

describe('JSON presets (src/data/presets/kerr-bh.json)', () => {
  it('loads the three presets', () => {
    const parsed = parseKerrPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual([...KERR_PRESET_IDS]);
    expect(parsed.defaultPreset).toBe('high-spin-shadow');
    expect(KERR_PRESETS).toHaveLength(3);
  });

  it('high-spin-shadow: χ = 0.998, ZAMO, jet off', () => {
    const p = kerrPresetById('high-spin-shadow')!.params;
    expect(p.spin).toBe(0.998);
    expect(p.observer).toBe('zamo');
    expect(p.jet).toBe(false);
    expect(p.disk).toBe(true);
  });

  it('relativistic-jet: χ = 0.95, 15° tilt, jet on', () => {
    const p = kerrPresetById('relativistic-jet')!.params;
    expect(p.spin).toBe(0.95);
    expect(p.tiltDeg).toBe(15);
    expect(p.jet).toBe(true);
  });

  it('extreme-time-dilation: prograde orbit at r = 1.30 M with dτ/dt < 0.15', () => {
    const p = kerrPresetById('extreme-time-dilation')!.params;
    expect(p.observer).toBe('prograde');
    expect(p.orbitRadius).toBeCloseTo(1.3, 12);
    expect(p.orbitRadius!).toBeGreaterThan(iscoRadius(p.spin));
    expect(circularOrbitClockRate(p.orbitRadius!, p.spin)).toBeLessThan(0.15);
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>, index = 0) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[index].params, patch);
      return copy;
    };
    expect(() => parseKerrPresets(null)).toThrow();
    expect(() => parseKerrPresets({ experiment: 'bh-showcase', presets: [] })).toThrow();
    expect(() => parseKerrPresets(broken({ spin: 1.2 }))).toThrow();
    expect(() => parseKerrPresets(broken({ tiltDeg: 40 }))).toThrow();
    expect(() => parseKerrPresets(broken({ observer: 'static' }))).toThrow();
    // 順行軌道は ISCO より内側を指定できない
    expect(() => parseKerrPresets(broken({ orbitRadius: 1.1 }, 2))).toThrow();
  });

  it('presetToConfig gives the flat keys understood by setup()', () => {
    const c = kerrPresetToConfig(kerrPresetById('extreme-time-dilation')!);
    expect(c).toMatchObject({ preset: 'extreme-time-dilation', view: 'prograde', spin: 0.998, orbitRadius: 1.3 });
  });
});

describe('clamping', () => {
  it('spin is clamped to [0, 0.998]', () => {
    expect(clampSpin(-1)).toBe(0);
    expect(clampSpin(2)).toBe(0.998);
    expect(clampSpin(Number.NaN)).toBe(0);
  });

  it('tilt is clamped to [0°, 25°]', () => {
    expect(TILT_RANGE.max).toBe(25);
    expect(clampTiltDeg(-3)).toBe(0);
    expect(clampTiltDeg(90)).toBe(25);
    expect(clampTiltDeg(Number.NaN)).toBe(0);
  });

  it('orbit radius follows the spin-dependent ISCO', () => {
    for (const chi of [0, 0.5, 0.95, 0.998]) {
      const range = orbitRadiusRange(chi);
      expect(range.min).toBeGreaterThan(iscoRadius(chi));
      expect(range.min).toBeLessThan(iscoRadius(chi) * 1.02);
      expect(range.max).toBe(ORBIT_RADIUS_MAX);
      expect(clampOrbitRadius(chi, 0.1)).toBe(range.min);
      expect(clampOrbitRadius(chi, 1e9)).toBe(range.max);
      expect(clampOrbitRadius(chi, Number.NaN)).toBe(range.default);
    }
    expect(orbitRadiusRange(0.998).min).toBeLessThan(1.3);
  });
});

describe('permalink (kerr-bh)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'relativistic-jet',
      view: 'prograde',
      spin: 0.95,
      tiltDeg: 15,
      orbitRadius: 3.5,
      jet: true,
      disk: false,
      mass: 'sgrA',
      band: 'xray',
      toneMapping: 'scientific',
    };
    const p = permalinkFromState('kerr-bh', state);
    const c = permalinkToPresetConfig(decodePermalink(encodePermalink(p)))!;
    expect(c).toMatchObject(state);
  });

  it('drops invalid values and clamps numbers', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=kerr-bh&chi=7&tilt=-4&obs=warp&r=abc'))!;
    expect(c.spin).toBe(0.998);
    expect(c.tiltDeg).toBe(0);
    expect(c.view).toBe('zamo');
    expect(c.preset).toBe('high-spin-shadow');
  });
});
