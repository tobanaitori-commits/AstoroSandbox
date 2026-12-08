/**
 * compact-objects のパラメータ・JSON プリセット・URL パーマリンク・粒子配置・パルス音の安全性（Milestone 2C）。
 */
import { describe, expect, it, vi } from 'vitest';
import { PulsarAudio } from '../src/audio/pulsarAudio';
import { CAMERA_VIEWS } from '../src/core/cameraPath';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import presetsJson from '../src/data/presets/compact-objects.json';
import {
  COMPACT_BODIES,
  COMPACT_PRESETS,
  COMPACT_PRESET_IDS,
  MAGNETIC_TILT_RANGE,
  NS_MASS_RANGE,
  NS_RADIUS_RANGE,
  SPIN_RANGE,
  VOLUME_RANGE,
  clampTo,
  compactPresetById,
  compactPresetToConfig,
  parseCompactPresets,
} from '../src/experiments/compact-objects/params';
import en from '../src/i18n/en.json';
import { RING_INNER_RP, RING_OUTER_RP, ringOpticalDepth } from '../src/physics/compactCatalog';
import { compactness } from '../src/physics/neutronStar';
import { RING_PARTICLE_COUNT, buildRingParticles } from '../src/render/compact/ringLayout';

describe('JSON presets (src/data/presets/compact-objects.json)', () => {
  it('loads the four presets, one per body', () => {
    const parsed = parseCompactPresets(presetsJson);
    expect(parsed.presets.map((p) => p.id)).toEqual(['pulsar-lensing', 'white-dwarf', 'brown-dwarf', 'gas-giant-ring']);
    expect(parsed.presets.map((p) => p.params.view)).toEqual([...COMPACT_BODIES]);
    expect(parsed.defaultPreset).toBe('pulsar-lensing');
    expect(COMPACT_PRESETS).toHaveLength(COMPACT_PRESET_IDS.length);
  });

  it('every body is a camera view mode', () => {
    for (const b of COMPACT_BODIES) expect(CAMERA_VIEWS).toContain(b);
  });

  it('title and description keys exist in the dictionaries', () => {
    const get = (key: string) => key.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], en);
    for (const p of COMPACT_PRESETS) {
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
    expect(() => parseCompactPresets(null)).toThrow();
    expect(() => parseCompactPresets({ experiment: 'sun-showcase', presets: [] })).toThrow();
    expect(() => parseCompactPresets(broken({ view: 'overview' }))).toThrow();
    expect(() => parseCompactPresets(broken({ nsMass: 3 }))).toThrow();
    expect(() => parseCompactPresets(broken({ nsRadiusKm: 8 }))).toThrow();
    expect(() => parseCompactPresets(broken({ grid: 'yes' }))).toThrow();
  });

  it('presets never carry an audio setting (sound starts muted)', () => {
    for (const p of COMPACT_PRESETS) expect(Object.keys(compactPresetToConfig(p))).not.toContain('audio');
  });

  it('parameter ranges keep the star outside its photon sphere', () => {
    expect(NS_MASS_RANGE).toMatchObject({ min: 1.2, max: 2.1, default: 1.4 });
    expect(NS_RADIUS_RANGE).toMatchObject({ min: 10, max: 14, default: 12 });
    expect(compactness(NS_MASS_RANGE.max, NS_RADIUS_RANGE.min)).toBeLessThan(2 / 3);
    expect(SPIN_RANGE.max).toBeLessThanOrEqual(716);
    expect(MAGNETIC_TILT_RANGE).toMatchObject({ min: 0, max: 90 });
    expect(clampTo(VOLUME_RANGE, 3)).toBe(1);
    expect(clampTo(NS_MASS_RANGE, Number.NaN)).toBe(1.4);
  });
});

describe('permalink (compact-objects)', () => {
  it('round-trips the experiment state without any audio flag', () => {
    const state = {
      preset: 'pulsar-lensing',
      view: 'neutron_star',
      nsMass: 1.8,
      nsRadiusKm: 11,
      spinHz: 100,
      magneticTiltDeg: 45,
      grid: false,
      earthCompare: false,
      ringParticles: false,
      band: 'xray',
      toneMapping: 'scientific',
    };
    const url = encodePermalink(permalinkFromState('compact-objects', { ...state, audio: true, volume: 1 }));
    expect(url).toBe(
      '?exp=compact-objects&preset=pulsar-lensing&view=neutron_star&ms=1.8&rkm=11&hz=100&mtilt=45&grid=0&earth=0&ring=0&band=xray&tm=scientific',
    );
    const config = permalinkToPresetConfig(decodePermalink(`${url}&audio=1`))!;
    expect(config).toMatchObject(state);
    expect(config.audio).toBeUndefined();
  });

  it('drops invalid values, clamps numbers and falls back to the default preset', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=compact-objects&view=overview&ms=9&rkm=1&hz=abc&grid=maybe'))!;
    expect(c).toMatchObject({ preset: 'pulsar-lensing', view: 'neutron_star', nsMass: 2.1, nsRadiusKm: 10 });
    expect(c.spinHz).toBe(compactPresetById('pulsar-lensing')!.params.spinHz);
  });

  it('drops the preset camera when the URL overrides the body', () => {
    const c = permalinkToPresetConfig(decodePermalink('?exp=compact-objects&preset=pulsar-lensing&view=gas_giant'))!;
    expect(c.view).toBe('gas_giant');
    expect(c.cameraDistance).toBeUndefined();
    expect(c.elevationDeg).toBeUndefined();
  });

  it('does not accept compact views for other experiments', () => {
    expect(decodePermalink('?exp=bh-showcase&view=neutron_star').view).toBeUndefined();
    expect(decodePermalink('?exp=sun-showcase&view=white_dwarf').view).toBeUndefined();
  });
});

describe('ring particle layout (deterministic orbital elements)', () => {
  const a = buildRingParticles();

  it('about 8,000 particles, reproducible, inside the ring range and outside the gaps', () => {
    expect(RING_PARTICLE_COUNT).toBe(8000);
    expect(a.orbit).toHaveLength(RING_PARTICLE_COUNT * 4);
    expect(Array.from(buildRingParticles().orbit)).toEqual(Array.from(a.orbit));
    for (let i = 0; i < RING_PARTICLE_COUNT; i++) {
      const r = a.orbit[4 * i];
      expect(r).toBeGreaterThanOrEqual(RING_INNER_RP - 1e-6);
      expect(r).toBeLessThanOrEqual(RING_OUTER_RP + 1e-6);
      expect(ringOpticalDepth(r)).toBeGreaterThan(0);
      expect(Math.abs(a.orbit[4 * i + 2])).toBeLessThan(0.01);
    }
  });
});

// ───────────────────────────── パルス音 ─────────────────────────────

function fakeParam() {
  return { value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() };
}

function fakeContext() {
  const gains: ReturnType<typeof fakeParam>[] = [];
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const ctx = {
    state: 'suspended' as 'suspended' | 'running' | 'closed',
    currentTime: 0,
    sampleRate: 8000,
    destination: {},
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    suspend: vi.fn(async () => {
      ctx.state = 'suspended';
    }),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
    createGain: () => {
      const gain = fakeParam();
      gains.push(gain);
      return { ...node(), gain };
    },
    createBiquadFilter: () => ({ ...node(), type: '', frequency: fakeParam(), Q: fakeParam() }),
    createOscillator: () => ({ ...node(), type: '', frequency: fakeParam(), start: vi.fn(), stop: vi.fn() }),
    createBufferSource: () => ({ ...node(), buffer: null, loop: false, start: vi.fn(), stop: vi.fn() }),
    createBuffer: (_c: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
  return { ctx, gains };
}

describe('PulsarAudio', () => {
  it('starts muted and creates no AudioContext until explicitly enabled', () => {
    const factory = vi.fn(() => fakeContext().ctx as unknown as AudioContext);
    const audio = new PulsarAudio(factory);
    expect(audio.enabled).toBe(false);
    audio.update(1, 1);
    audio.silence();
    audio.setEnabled(false);
    expect(factory).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('creates and resumes the context when enabled, follows the flux, and silences immediately', () => {
    const { ctx, gains } = fakeContext();
    const audio = new PulsarAudio(() => ctx as unknown as AudioContext);
    expect(audio.setEnabled(true)).toBe(true);
    expect(ctx.resume).toHaveBeenCalled();
    audio.update(0.5, 0.8);
    const driven = gains.filter((g) => g.setTargetAtTime.mock.calls.some((c) => c[0] > 0));
    expect(driven.length).toBeGreaterThan(0);
    // 描画ループが止まっても鳴り続けないよう、先の時刻に 0 への減衰も予約する
    for (const g of driven) expect(g.setTargetAtTime.mock.calls.some((c) => c[0] === 0 && c[1] > ctx.currentTime)).toBe(true);
    audio.silence();
    expect(gains.some((g) => g.setValueAtTime.mock.calls.some((c) => c[0] === 0))).toBe(true);
    audio.setEnabled(false);
    expect(audio.enabled).toBe(false);
    expect(ctx.suspend).toHaveBeenCalled();
    audio.dispose();
    expect(ctx.close).toHaveBeenCalled();
  });

  it('is a safe no-op where AudioContext does not exist (Node / Vitest)', () => {
    const audio = new PulsarAudio();
    expect(audio.setEnabled(true)).toBe(false);
    expect(audio.enabled).toBe(false);
    expect(() => {
      audio.update(1, 1);
      audio.silence();
      audio.dispose();
      audio.dispose();
    }).not.toThrow();
  });

  it('cannot be re-enabled after dispose', () => {
    const factory = vi.fn(() => fakeContext().ctx as unknown as AudioContext);
    const audio = new PulsarAudio(factory);
    audio.dispose();
    expect(audio.setEnabled(true)).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });
});
