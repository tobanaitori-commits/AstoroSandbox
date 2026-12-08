/**
 * sun-showcase のパラメータ・JSON プリセット・URL パーマリンク（Milestone 2B）。
 * 単位系：長さは R_sun = 695,700 km。
 */
import { describe, expect, it } from 'vitest';
import presetsJson from '../src/data/presets/sun-showcase.json';
import en from '../src/i18n/en.json';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import {
  PROBE_RANGE,
  SUN_PRESETS,
  SUN_PRESET_IDS,
  SUN_VIEWS,
  clampProbeRadius,
  parseSunPresets,
  sunPresetById,
  sunPresetToConfig,
} from '../src/experiments/sun-showcase/params';
import { EYE_HEIGHT, PROMINENCES, SPICULE_MAX, buildSpicules } from '../src/render/sun/sunLayout';

describe('JSON presets (src/data/presets/sun-showcase.json)', () => {
  it('loads the three presets', () => {
    const parsed = parseSunPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual([...SUN_PRESET_IDS]);
    expect(parsed.defaultPreset).toBe('solar-overview');
    expect(SUN_PRESETS).toHaveLength(3);
    expect([...SUN_VIEWS]).toEqual(['overview', 'photosphere', 'interior']);
  });

  it('each preset opens the intended view', () => {
    expect(sunPresetById('solar-overview')!.params).toMatchObject({ view: 'overview', band: 'visible', spots: true, corona: true });
    expect(sunPresetById('photosphere-halpha')!.params).toMatchObject({ view: 'photosphere', band: 'h-alpha' });
    expect(sunPresetById('solar-interior-walk')!.params).toMatchObject({ view: 'interior' });
  });

  it('title and description keys exist in the dictionaries', () => {
    const get = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);
    for (const p of SUN_PRESETS) {
      expect(typeof get(p.titleKey), p.titleKey).toBe('string');
      expect(typeof get(p.descKey), p.descKey).toBe('string');
    }
  });

  it('rejects invalid JSON', () => {
    const broken = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(presetsJson));
      Object.assign(copy.presets[0].params, patch);
      return copy;
    };
    expect(() => parseSunPresets(null)).toThrow();
    expect(() => parseSunPresets({ experiment: 'kerr-bh', presets: [] })).toThrow();
    expect(() => parseSunPresets(broken({ view: 'surface' }))).toThrow();
    expect(() => parseSunPresets(broken({ band: 'radio' }))).toThrow();
    expect(() => parseSunPresets(broken({ probeRadius: 1.5 }))).toThrow();
    expect(() => parseSunPresets(broken({ corona: 'yes' }))).toThrow();
  });

  it('presetToConfig gives the flat keys understood by setup()', () => {
    expect(sunPresetToConfig(sunPresetById('photosphere-halpha')!)).toMatchObject({
      preset: 'photosphere-halpha',
      view: 'photosphere',
      band: 'h-alpha',
    });
  });

  it('clamps the probe radius to [0, 1] R_sun', () => {
    expect(PROBE_RANGE).toMatchObject({ min: 0, max: 1 });
    expect(clampProbeRadius(-0.2)).toBe(0);
    expect(clampProbeRadius(3)).toBe(1);
    expect(clampProbeRadius(Number.NaN)).toBe(PROBE_RANGE.default);
  });
});

describe('scene layout (deterministic placement)', () => {
  it('spicules: 3,000–5,000 instances, reproducible, rooted on the photosphere', () => {
    const a = buildSpicules();
    expect(SPICULE_MAX).toBeGreaterThanOrEqual(3000);
    expect(SPICULE_MAX).toBeLessThanOrEqual(5000);
    expect(a.base).toHaveLength(SPICULE_MAX * 3);
    expect(Array.from(buildSpicules().base)).toEqual(Array.from(a.base));
    for (let i = 0; i < SPICULE_MAX; i += 97) {
      expect(Math.hypot(a.base[3 * i], a.base[3 * i + 1] + 1, a.base[3 * i + 2])).toBeCloseTo(1, 5);
      expect(a.shape[4 * i]).toBeLessThan(EYE_HEIGHT);
    }
  });

  it('prominence bases are orthonormal and right-handed', () => {
    const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const p of PROMINENCES) {
      for (const v of [p.tangent, p.up, p.normal]) expect(dot(v, v)).toBeCloseTo(1, 10);
      expect(dot(p.tangent, p.up)).toBeCloseTo(0, 10);
      const c = [
        p.tangent[1] * p.up[2] - p.tangent[2] * p.up[1],
        p.tangent[2] * p.up[0] - p.tangent[0] * p.up[2],
        p.tangent[0] * p.up[1] - p.tangent[1] * p.up[0],
      ];
      expect(dot(c, p.normal)).toBeCloseTo(1, 10);
    }
  });
});

describe('permalink (sun-showcase)', () => {
  it('round-trips the experiment state', () => {
    const state = {
      preset: 'solar-interior-walk',
      view: 'interior',
      band: 'uv',
      toneMapping: 'scientific',
      probeRadius: 0.713,
      spots: false,
      corona: false,
    };
    const url = encodePermalink(permalinkFromState('sun-showcase', state));
    expect(url).toBe('?exp=sun-showcase&preset=solar-interior-walk&view=interior&probe=0.713&band=uv&tm=scientific&spots=0&corona=0');
    expect(permalinkToPresetConfig(decodePermalink(url))!).toMatchObject(state);
  });

  it('drops invalid values, clamps the probe and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=sun-showcase&view=split&probe=9&band=radio&spots=maybe'))!;
    expect(c).toMatchObject({ preset: 'solar-overview', view: 'overview', band: 'visible', probeRadius: 1, spots: true });
  });

  it('drops the preset camera when the URL overrides the view', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=sun-showcase&preset=solar-overview&view=photosphere'))!;
    expect(c.view).toBe('photosphere');
    expect(c.cameraDistance).toBeUndefined();
    expect(c.fovDeg).toBeUndefined();
  });

  it('does not accept sun views for bh-showcase', () => {
    expect(decodePermalink('?exp=bh-showcase&view=interior').view).toBeUndefined();
  });
});
