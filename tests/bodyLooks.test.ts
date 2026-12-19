// 宇宙から見る天体の見た目（ADR 0063、ユーザーの要望 2026-12-12）
import { describe, expect, it } from 'vitest';
import { BODY_LOOK, PROBE_SHAPE, SMALL_BODY_LOOKS, bodyLookOf, probeShapeOf, triaxial } from '../src/render/sandbox/bodyLooks';
import { exaggeratedRadiusPx } from '../src/render/sandbox/sandboxScene';
import { SMALL_BODIES } from '../src/world/smallBodies';
import { PROBES, ARTIFICIAL } from '../src/world/ephem';
import { moonById } from '../src/render/sandbox/moonLooks';

const opts = { map: null, moonLook: null, oblate: 1, regime: null, gas: false };
const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('bodyLookOf', () => {
  it('地図のある惑星・地球・月は地上の空と同じ材料', () => {
    expect(bodyLookOf('Mars', { mode: 'mars', albedo: [0.25, 0.15, 0.1] }, { ...opts, map: 'mars' }).mode).toBe(BODY_LOOK.mars);
    expect(bodyLookOf('Jupiter', { mode: 'jupiter', albedo: [0.5, 0.5, 0.5] }, { ...opts, map: 'jupiter', oblate: 0.935, gas: true }).shape).toEqual([1, 0.935, 1]);
    expect(bodyLookOf('Saturn', { mode: 'saturn', albedo: [0.5, 0.5, 0.5] }, { ...opts, map: 'saturn', gas: true }).mode).toBe(BODY_LOOK.saturn);
    expect(bodyLookOf('Uranus', { mode: 'lambert', albedo: [0.4, 0.6, 0.6] }, { ...opts, map: 'uranus', gas: true }).mode).toBe(BODY_LOOK.uranus);
    expect(bodyLookOf('Neptune', { mode: 'lambert', albedo: [0.3, 0.4, 0.6] }, { ...opts, map: 'neptune', gas: true }).mode).toBe(BODY_LOOK.neptune);
    expect(bodyLookOf('Earth', { mode: 'earth', albedo: [0.3, 0.3, 0.3] }, opts).mode).toBe(BODY_LOOK.earth);
    expect(bodyLookOf('Moon', { mode: 'moon', albedo: [0.12, 0.12, 0.12] }, opts).mode).toBe(BODY_LOOK.moon);
  });
  it('衛星は見た目の表、金星型は雲の球、知らない大気のない天体はクレーターの模様', () => {
    const io = moonById('io').look;
    expect(bodyLookOf('Io', { mode: 'lunar', albedo: [0.6, 0.5, 0.3] }, { ...opts, moonLook: io }).look).toBe(io);
    expect(bodyLookOf('Venus', { mode: 'lambert', albedo: [0.8, 0.74, 0.58] }, { ...opts, regime: 'runaway' }).mode).toBe(BODY_LOOK.clouds);
    const g = bodyLookOf('X', { mode: 'lunar', albedo: [0.1, 0.1, 0.1] }, opts);
    expect(g.mode).toBe(BODY_LOOK.custom);
    expect(g.look!.bright[0]).toBeGreaterThan(g.look!.dark[0]);
  });
  it('準惑星・小惑星はすべて見た目の表にある（冥王星も）', () => {
    for (const b of SMALL_BODIES.filter((s) => s.kind !== 'comet')) expect(SMALL_BODY_LOOKS[b.name], b.name).toBeTruthy();
    expect(SMALL_BODY_LOOKS.Pluto.spot).not.toBeNull();
  });
  it('色の明るさはアルベドの表の値に近い（2 倍以内）', () => {
    for (const b of SMALL_BODIES) {
      const l = SMALL_BODY_LOOKS[b.name];
      if (!l || b.albedo === null) continue;
      const m = (lum(l.look.bright) * (1 - l.look.darkFrac) + lum(l.look.dark) * l.look.darkFrac);
      expect(m / b.albedo, b.name).toBeGreaterThan(0.5);
      expect(m / b.albedo, b.name).toBeLessThan(2);
    }
  });
  it('三軸の形：相乗平均 1、y が自転軸（いちばん短い）', () => {
    const s = triaxial(1161, 852, 513);
    expect(s[0] * s[1] * s[2]).toBeCloseTo(1, 12);
    expect(s[1]).toBeLessThan(s[2]);
    expect(s[2]).toBeLessThan(s[0]);
    expect(bodyLookOf('Haumea', { mode: 'lunar', albedo: [0.8, 0.8, 0.8] }, opts).shape).toEqual(s);
  });
});

describe('探査機の形', () => {
  it('名前の分かる探査機・人工衛星に形がある。知らない名前はパネル 2 枚', () => {
    expect(probeShapeOf('Voyager 1')).toBe(PROBE_SHAPE.dish);
    expect(probeShapeOf('Juno')).toBe(PROBE_SHAPE.tri);
    expect(probeShapeOf('JWST')).toBe(PROBE_SHAPE.jwst);
    expect(probeShapeOf('ISS')).toBe(PROBE_SHAPE.station);
    expect(probeShapeOf('Hubble')).toBe(PROBE_SHAPE.tube);
    expect(probeShapeOf('Parker Solar Probe')).toBe(PROBE_SHAPE.shield);
    expect(probeShapeOf('My probe')).toBe(PROBE_SHAPE.wings);
    for (const p of [...PROBES, ...ARTIFICIAL]) expect(Object.values(PROBE_SHAPE)).toContain(probeShapeOf(p.name));
  });
});

describe('見やすく時の最小半径 (exaggeratedRadiusPx)', () => {
  it('恒星（太陽）は水星・金星・地球など主な惑星より大きい', () => {
    const sunPx = exaggeratedRadiusPx('star', 1, 5772);
    const mercuryPx = exaggeratedRadiusPx('planet', 2440 / 695700, null);
    const earthPx = exaggeratedRadiusPx('planet', 6371 / 695700, null);
    const moonPx = exaggeratedRadiusPx('planet', 1737 / 695700, null);
    const wdPx = exaggeratedRadiusPx('white_dwarf', 0.01, 15000);
    const bhPx = exaggeratedRadiusPx('black_hole', 1e-5, null);

    expect(sunPx).toBeGreaterThan(mercuryPx);
    expect(sunPx).toBeGreaterThan(earthPx);
    expect(earthPx).toBeGreaterThan(moonPx);
    expect(sunPx).toBeGreaterThan(wdPx);
    expect(sunPx).toBeGreaterThan(bhPx);
  });
});
