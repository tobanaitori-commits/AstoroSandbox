import { describe, expect, it } from 'vitest';
import presetsJson from '../src/data/presets/bh-showcase.json';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';
import {
  buildShareUrl,
  decodePermalink,
  encodePermalink,
  permalinkFromState,
  launchSearch,
  permalinkToPresetConfig,
  SHARE_QUERY_MAX,
  type PermalinkState,
} from '../src/core/permalink';
import {
  BH_PRESETS,
  DEFAULT_PRESET_ID,
  INFALL_START_RANGE,
  PLANET_ORBIT,
  SPLIT_START_RANGE,
  logSliderToRadius,
  parseBhShowcasePresets,
  presetById,
  presetToConfig,
  radiusToLogSlider,
} from '../src/experiments/bh-showcase/params';

type Dict = { [k: string]: string | Dict };
function hasKey(dict: Dict, key: string): boolean {
  let node: string | Dict | undefined = dict;
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return false;
    node = node[part];
  }
  return typeof node === 'string';
}

describe('JSON presets (src/data/presets/bh-showcase.json)', () => {
  it('defines exactly the three Milestone 1B presets with valid parameters', () => {
    expect(BH_PRESETS.map((p) => p.id)).toEqual(['planet-surface', 'infall-comparison', 'hover-vs-fall', 'time-clocks']);
    expect(DEFAULT_PRESET_ID).toBe('planet-surface');

    const surface = presetById('planet-surface')!;
    expect(surface.params.view).toBe('surface');
    expect(surface.params.mass).toBe('supermassive'); // 10⁸ M☉ 基準プリセット
    expect(surface.params.planetOrbitRs).toBe(PLANET_ORBIT);
    expect(PLANET_ORBIT).toBe(10);

    const infall = presetById('infall-comparison')!;
    expect(infall.params.view).toBe('infall');
    expect(infall.params.startRadius).toBe(5);
    expect(infall.massChoices).toEqual(expect.arrayContaining(['stellar', 'sgrA']));

    const split = presetById('hover-vs-fall')!;
    expect(split.params.view).toBe('split');
    expect(split.params.startRadius).toBe(2.2);
  });

  it('title/description keys exist in both ja.json and en.json', () => {
    for (const p of BH_PRESETS) {
      for (const k of [p.titleKey, p.descKey]) {
        expect(hasKey(ja as Dict, k), `ja:${k}`).toBe(true);
        expect(hasKey(en as Dict, k), `en:${k}`).toBe(true);
      }
    }
  });

  it('rejects malformed preset JSON', () => {
    const clone = () => JSON.parse(JSON.stringify(presetsJson)) as { presets: Record<string, unknown>[]; [k: string]: unknown };
    expect(() => parseBhShowcasePresets(null)).toThrow();
    expect(() => parseBhShowcasePresets({ ...clone(), experiment: 'other' })).toThrow();
    const badView = clone();
    (badView.presets[0].params as Record<string, unknown>).view = 'wormhole';
    expect(() => parseBhShowcasePresets(badView)).toThrow();
    const badRadius = clone();
    (badRadius.presets[2].params as Record<string, unknown>).startRadius = 0.5; // 分割の範囲 1.05〜6 の外
    expect(() => parseBhShowcasePresets(badRadius)).toThrow();
    const missingRadius = clone();
    delete (missingRadius.presets[1].params as Record<string, unknown>).startRadius;
    expect(() => parseBhShowcasePresets(missingRadius)).toThrow();
    const badOrbit = clone();
    (badOrbit.presets[0].params as Record<string, unknown>).planetOrbitRs = 3;
    expect(() => parseBhShowcasePresets(badOrbit)).toThrow();
    const dup = clone();
    dup.presets[1].id = 'planet-surface';
    expect(() => parseBhShowcasePresets(dup)).toThrow();
  });

  it('logarithmic start-radius sliders map the SPEC ranges (1.5–15, 1.05–6) and round-trip', () => {
    expect(logSliderToRadius(INFALL_START_RANGE, 0)).toBeCloseTo(1.5, 12);
    expect(logSliderToRadius(INFALL_START_RANGE, 1)).toBeCloseTo(15, 12);
    expect(logSliderToRadius(INFALL_START_RANGE, 0.5)).toBeCloseTo(Math.sqrt(1.5 * 15), 12);
    expect(logSliderToRadius(SPLIT_START_RANGE, 0)).toBeCloseTo(1.05, 12);
    expect(logSliderToRadius(SPLIT_START_RANGE, 1)).toBeCloseTo(6, 12);
    for (const r of [1.05, 1.3, 2.2, 4, 6]) {
      expect(logSliderToRadius(SPLIT_START_RANGE, radiusToLogSlider(SPLIT_START_RANGE, r))).toBeCloseTo(r, 12);
    }
    expect(logSliderToRadius(INFALL_START_RANGE, 7)).toBeCloseTo(15, 12);
  });
});

describe('URL permalink (SPEC §2, Milestone 1B)', () => {
  it('encodes and decodes every parameter (round trip)', () => {
    const states: PermalinkState[] = [
      { exp: 'bh-showcase', preset: 'hover-vs-fall', view: 'split', mass: 'supermassive', band: 'visible', tm: 'cinematic', r0: 2.2, disk: true, grid: false },
      { exp: 'bh-showcase', preset: 'infall-comparison', view: 'infall', mass: 'sgrA', band: 'xray', tm: 'scientific', r0: 12.345, disk: false, grid: true },
      { exp: 'bh-showcase', view: 'overview', mass: 'stellar', band: 'h-alpha' },
      { exp: 'bh-showcase', preset: 'planet-surface', view: 'surface', band: 'ir', tm: 'scientific' },
      { exp: 'phase0-spike' },
    ];
    for (const s of states) {
      const q = encodePermalink(s);
      expect(q.startsWith('?exp=')).toBe(true);
      expect(decodePermalink(q)).toEqual(s);
      // 先頭の '?' が無くても同じ
      expect(decodePermalink(q.slice(1))).toEqual(s);
    }
    expect(encodePermalink(states[0])).toBe(
      '?exp=bh-showcase&preset=hover-vs-fall&view=split&mass=supermassive&band=visible&tm=cinematic&r0=2.2&disk=1&grid=0',
    );
  });

  it('builds a shareable absolute URL from origin + path', () => {
    const url = buildShareUrl('https://example.org/astro/', { exp: 'bh-showcase', view: 'infall', r0: 5 });
    expect(url).toBe('https://example.org/astro/?exp=bh-showcase&view=infall&r0=5');
  });

  it('drops unknown or malformed parameters (safe fallback, never throws)', () => {
    const s = decodePermalink('?exp=nope&preset=evil&view=bogus&mass=1e99&band=gamma&tm=x&r0=abc&disk=maybe&grid=2&extra=1');
    expect(s).toEqual({ exp: 'bh-showcase' });
    expect(decodePermalink('')).toEqual({ exp: 'bh-showcase' });
    expect(decodePermalink('%%%&&==&exp')).toEqual({ exp: 'bh-showcase' });
    expect(decodePermalink('?exp=phase0-spike&view=split&r0=2')).toEqual({ exp: 'phase0-spike' });
  });

  it('clamps out-of-range start radii to the view range and ignores r0 where it has no meaning', () => {
    expect(decodePermalink('?view=infall&r0=100').r0).toBe(INFALL_START_RANGE.max);
    expect(decodePermalink('?view=infall&r0=0.2').r0).toBe(INFALL_START_RANGE.min);
    expect(decodePermalink('?view=split&r0=1.0').r0).toBe(SPLIT_START_RANGE.min);
    expect(decodePermalink('?view=split&r0=-5').r0).toBe(SPLIT_START_RANGE.min);
    expect(decodePermalink('?view=split&r0=Infinity').r0).toBeUndefined();
    expect(decodePermalink('?view=split&r0=NaN').r0).toBeUndefined();
    expect(decodePermalink('?view=overview&r0=3').r0).toBeUndefined();
    // view が無い場合はプリセットの視点の範囲でクランプ
    expect(decodePermalink('?preset=hover-vs-fall&r0=9').r0).toBe(SPLIT_START_RANGE.max);
  });

  it('merges the JSON preset with explicit overrides into the engine PresetConfig', () => {
    expect(permalinkToPresetConfig(decodePermalink(''))).toEqual(presetToConfig(presetById(DEFAULT_PRESET_ID)!));
    const c = permalinkToPresetConfig(decodePermalink('?exp=bh-showcase&preset=hover-vs-fall&mass=stellar&tm=scientific'));
    expect(c).toMatchObject({ preset: 'hover-vs-fall', view: 'split', mass: 'stellar', toneMapping: 'scientific', startRadius: 2.2, disk: true });
    const d = permalinkToPresetConfig(decodePermalink('?preset=infall-comparison&view=split&r0=1.5&disk=0&grid=1'));
    expect(d).toMatchObject({ view: 'split', startRadius: 1.5, disk: false, showGrid: true });
    // 開始半径を持たないプリセットで落下視点を指定すると、その視点の既定値で補う
    const e = permalinkToPresetConfig(decodePermalink('?preset=planet-surface&view=split'));
    expect(e?.startRadius).toBe(SPLIT_START_RANGE.default);
    // 別の視点に切り替えた場合も、プリセットの開始半径はその視点の範囲にクランプ
    const f = permalinkToPresetConfig(decodePermalink('?preset=infall-comparison&view=split'));
    expect(f?.startRadius).toBe(5);
    const g = permalinkToPresetConfig({ exp: 'bh-showcase', preset: 'hover-vs-fall', view: 'infall' });
    expect(g?.startRadius).toBe(2.2);
    const h = permalinkToPresetConfig({ exp: 'bh-showcase', preset: 'infall-comparison', view: 'split', r0: undefined });
    expect(h?.startRadius).toBeLessThanOrEqual(SPLIT_START_RANGE.max);
    expect(permalinkToPresetConfig({ exp: 'phase0-spike' })).toBeUndefined();
  });

  it('reconstructs the permalink from the experiment state published in telemetry', () => {
    const state = { preset: 'hover-vs-fall', view: 'split', mass: 'sgrA', band: 'uv', toneMapping: 'scientific', disk: true, showGrid: false, startRadius: 1.23456, floatTargets: true };
    const p = permalinkFromState('bh-showcase', state);
    expect(p).toEqual({ exp: 'bh-showcase', preset: 'hover-vs-fall', view: 'split', mass: 'sgrA', band: 'uv', tm: 'scientific', r0: 1.235, disk: true, grid: false });
    expect(decodePermalink(encodePermalink(p))).toEqual(p);
    expect(permalinkFromState('bh-showcase', { view: 'overview', startRadius: 3 }).r0).toBeUndefined();
    expect(permalinkFromState('phase0-spike', state)).toEqual({ exp: 'phase0-spike' });
  });
});

describe('長い共有 URL はフラグメントに（ADR 0042）', () => {
  it('短いクエリは ?、長いクエリは #、起動時はどちらも読める', () => {
    const short = buildShareUrl('https://x/', { exp: 'sandbox', scene: 'abc' } as never);
    expect(short.startsWith('https://x/?')).toBe(true);
    const long = buildShareUrl('https://x/', { exp: 'sandbox', scene: 'a'.repeat(SHARE_QUERY_MAX + 10) } as never);
    expect(long.startsWith('https://x/#exp=sandbox')).toBe(true);
    const hash = long.slice(long.indexOf('#'));
    expect(decodePermalink(launchSearch('', hash)).exp).toBe('sandbox');
    expect(launchSearch('?exp=bh-showcase', hash)).toBe('?exp=bh-showcase');
    expect(launchSearch('', '#section')).toBe('');
  });
});
