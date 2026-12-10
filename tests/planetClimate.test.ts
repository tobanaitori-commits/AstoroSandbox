/**
 * 岩石惑星の気候の区分（ADR 0027 V4、sandbox の岩石惑星の近接描画）。
 * 単位：放射照度は地球の値（1361 W/m²）を 1、脱出速度は km/s、温度は K。
 */
import { describe, expect, it } from 'vitest';
import {
  RUNAWAY_GREENHOUSE_S,
  MAX_GREENHOUSE_S,
  ROCK_SOLIDUS_K,
  equilibriumTemperatureK,
  escapeVelocityKms,
  insolationEarth,
  planetClimate,
  retainsAtmosphere,
  substellarTemperatureK,
} from '../src/physics/planetClimate';

/** 実在の天体（質量 M⊕、半径 km、放射照度 S⊕） */
const BODIES = {
  earth: { m: 1, rKm: 6371, s: 1 },
  venus: { m: 0.815, rKm: 6052, s: 1.911 },
  mars: { m: 0.107, rKm: 3390, s: 0.431 },
  moon: { m: 0.0123, rKm: 1737, s: 1 },
  mercury: { m: 0.0553, rKm: 2440, s: 6.67 },
  titan: { m: 0.0225, rKm: 2575, s: 0.011 },
  // 55 Cnc e（約 8 M⊕、1.9 R⊕、S ≈ 2400）
  hotSuperEarth: { m: 8, rKm: 1.9 * 6371, s: 2400 },
  // 5 au に置いた地球
  coldEarth: { m: 1, rKm: 6371, s: 1 / 25 },
};

describe('平衡温度・直下点の温度', () => {
  it('地球（アルベド 0.3）は約 255 K', () => {
    expect(equilibriumTemperatureK(1, 0.3)).toBeCloseTo(254.6, 0);
  });
  it('放射照度の 1/4 乗に比例', () => {
    expect(equilibriumTemperatureK(16, 0.3) / equilibriumTemperatureK(1, 0.3)).toBeCloseTo(2, 10);
  });
  it('直下点（熱の再配分なし、アルベド 0）は √2 × 4^(1/4)… = (S/σ)^(1/4)', () => {
    expect(substellarTemperatureK(1)).toBeCloseTo(393.6, 0);
    expect(substellarTemperatureK(1)).toBeCloseTo(Math.SQRT2 * equilibriumTemperatureK(1, 0), 8);
  });
  it('水星の直下点は約 630 K（岩は溶けない）、55 Cnc e は溶ける', () => {
    expect(substellarTemperatureK(6.67)).toBeGreaterThan(600);
    expect(substellarTemperatureK(6.67)).toBeLessThan(ROCK_SOLIDUS_K);
    expect(substellarTemperatureK(2400)).toBeGreaterThan(ROCK_SOLIDUS_K);
  });
});

describe('脱出速度と宇宙の海岸線（Zahnle & Catling 2017）', () => {
  it('地球 11.2 km/s、火星 5.0 km/s、月 2.4 km/s', () => {
    expect(escapeVelocityKms(BODIES.earth.m, BODIES.earth.rKm)).toBeCloseTo(11.19, 1);
    expect(escapeVelocityKms(BODIES.mars.m, BODIES.mars.rKm)).toBeCloseTo(5.03, 1);
    expect(escapeVelocityKms(BODIES.moon.m, BODIES.moon.rKm)).toBeCloseTo(2.38, 1);
  });
  it('大気のある天体とない天体を分ける', () => {
    const keeps = (b: { m: number; rKm: number; s: number }) => retainsAtmosphere(escapeVelocityKms(b.m, b.rKm), b.s);
    expect(keeps(BODIES.earth)).toBe(true);
    expect(keeps(BODIES.venus)).toBe(true);
    expect(keeps(BODIES.mars)).toBe(true);
    expect(keeps(BODIES.titan)).toBe(true);
    expect(keeps(BODIES.moon)).toBe(false);
    expect(keeps(BODIES.mercury)).toBe(false);
    expect(keeps(BODIES.hotSuperEarth)).toBe(false);
  });
});

describe('放射照度', () => {
  it('光度 L☉ / 距離 au の 2 乗の和', () => {
    expect(insolationEarth([{ luminosity: 1, distanceAu: 1 }])).toBeCloseTo(1, 12);
    expect(insolationEarth([{ luminosity: 1, distanceAu: 2 }, { luminosity: 4, distanceAu: 2 }])).toBeCloseTo(1.25, 12);
    expect(insolationEarth([])).toBe(0);
  });
});

describe('気候の区分', () => {
  const regime = (b: { m: number; rKm: number; s: number }) => planetClimate(b.m, b.rKm, b.s).regime;
  it('実在の天体', () => {
    expect(regime(BODIES.earth)).toBe('temperate');
    expect(regime(BODIES.venus)).toBe('runaway');
    expect(regime(BODIES.mars)).toBe('thin');
    expect(regime(BODIES.moon)).toBe('airless');
    expect(regime(BODIES.mercury)).toBe('airless');
    expect(regime(BODIES.hotSuperEarth)).toBe('airless');
    expect(regime(BODIES.coldEarth)).toBe('icy');
  });
  it('境目は Kopparapu et al. (2013) の暴走温室・最大温室の放射照度', () => {
    expect(regime({ m: 1, rKm: 6371, s: RUNAWAY_GREENHOUSE_S * 1.01 })).toBe('runaway');
    expect(regime({ m: 1, rKm: 6371, s: RUNAWAY_GREENHOUSE_S * 0.99 })).toBe('temperate');
    expect(regime({ m: 1, rKm: 6371, s: MAX_GREENHOUSE_S * 1.01 })).toBe('temperate');
    expect(regime({ m: 1, rKm: 6371, s: MAX_GREENHOUSE_S * 0.99 })).toBe('icy');
  });
  it('直下点の温度と溶岩：55 Cnc e は昼側が溶ける、地球は溶けない', () => {
    expect(planetClimate(8, 1.9 * 6371, 2400).lava).toBe(true);
    expect(planetClimate(1, 6371, 1).lava).toBe(false);
    expect(planetClimate(1, 6371, 1).substellarK).toBeCloseTo(393.6, 0);
  });
  it('アルベドは区分ごと（金星 0.75・月 0.12）、平衡温度はそのアルベドで', () => {
    const v = planetClimate(BODIES.venus.m, BODIES.venus.rKm, BODIES.venus.s);
    expect(v.albedo).toBeCloseTo(0.75, 10);
    expect(v.equilibriumK).toBeCloseTo(equilibriumTemperatureK(BODIES.venus.s, 0.75), 10);
    expect(planetClimate(BODIES.moon.m, BODIES.moon.rKm, 1).albedo).toBeCloseTo(0.12, 10);
  });
  it('恒星がなければ（S = 0）凍った惑星、温度 0', () => {
    const c = planetClimate(1, 6371, 0);
    expect(c.regime).toBe('icy');
    expect(c.equilibriumK).toBe(0);
  });
});
