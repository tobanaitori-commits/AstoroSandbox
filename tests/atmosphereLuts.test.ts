/**
 * 大気の前計算の表（ADR 0027 V3 第 2 段）：透過率（Bruneton 2017 の座標）、多重散乱 Ψ_ms（Hillaire 2020）、地表の天空照度。
 * 単位：惑星の半径 = 1、太陽の放射照度 = 1。
 */
import { describe, expect, it } from 'vitest';
import { EARTH_ATMOSPHERE, MARS_ATMOSPHERE, opticalDepthAlongRay } from '../src/physics/atmosphereScattering';
import {
  MS_LUT_SIZE,
  TRANS_LUT_H,
  TRANS_LUT_W,
  buildAtmosphereLuts,
  sampleMultiScattering,
  sampleSkyIrradiance,
  sampleTransmittance,
  transmittanceRMu,
  transmittanceUv,
} from '../src/physics/atmosphereLuts';

const earth = buildAtmosphereLuts(EARTH_ATMOSPHERE);
const top = 1 + EARTH_ATMOSPHERE.topM / EARTH_ATMOSPHERE.planetRadiusM;

describe('透過率の表の座標（Bruneton 2017）', () => {
  it('(r, μ) → uv → (r, μ) で戻る', () => {
    // 大気の上端（r = top）では上向きの μ がすべて距離 0 になり戻せないので除く
    for (const r of [1, 1.001, 1.005, 1 + 0.9 * (top - 1)]) {
      for (const mu of [-0.1, 0, 0.2, 0.7, 1]) {
        const [x, y] = transmittanceUv(r, mu, top);
        const [r2, mu2] = transmittanceRMu(x, y, top);
        expect(r2).toBeCloseTo(r, 9);
        // 地平線の下は大気の上端までの距離が同じなら同じ点（μ は地面に当たる範囲でも表せる）
        expect(mu2).toBeCloseTo(mu, 6);
      }
    }
  });
});

describe('透過率の表', () => {
  it('表の大きさ', () => {
    expect(earth.transmittance.length).toBe(TRANS_LUT_W * TRANS_LUT_H * 4);
  });
  it('直接の積分（opticalDepthAlongRay）と一致', () => {
    const R = EARTH_ATMOSPHERE.planetRadiusM;
    for (const [h, mu] of [
      [0, 1],
      [0, 0.3],
      [5000, 0.1],
      [20000, 0.6],
    ]) {
      const r = 1 + h / R;
      const d = opticalDepthAlongRay([0, r * R, 0], [Math.sqrt(1 - mu * mu), mu, 0], EARTH_ATMOSPHERE, 2000);
      const t = sampleTransmittance(earth, r, mu);
      for (let i = 0; i < 3; i++) {
        const ref = Math.exp(-(d.rayleigh[i] + d.mie + d.ozone[i] + d.mieAbsorption[i]));
        expect(Math.abs(t[i] - ref)).toBeLessThan(0.01);
      }
    }
  });
  it('大気の上端から上向きは 1', () => {
    for (const x of sampleTransmittance(earth, top, 1)) expect(x).toBeCloseTo(1, 6);
  });
});

describe('多重散乱 Ψ_ms（Hillaire 2020）', () => {
  it('表の大きさ、すべて有限で 0 以上', () => {
    expect(earth.multiScattering.length).toBe(MS_LUT_SIZE * MS_LUT_SIZE * 4);
    for (const x of earth.multiScattering) {
      expect(Number.isFinite(x)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0);
    }
  });
  it('移送の係数 f_ms は 1 より小さい（級数が収束する）', () => {
    expect(earth.maxFms).toBeLessThan(1);
    expect(earth.maxFms).toBeGreaterThan(0);
  });
  it('太陽が高いほど大きく、地平線の十分下（−30°）ではほぼ 0', () => {
    const hi = sampleMultiScattering(earth, 0, 1);
    const lo = sampleMultiScattering(earth, 0, 0.1);
    const night = sampleMultiScattering(earth, 0, -0.5);
    expect(hi[2]).toBeGreaterThan(lo[2]);
    expect(night[2]).toBeLessThan(0.02 * hi[2]);
  });
  it('地球の地表では青が強い（レイリー）', () => {
    const m = sampleMultiScattering(earth, 0, 1);
    expect(m[2]).toBeGreaterThan(m[0]);
  });
});

describe('地表の天空照度', () => {
  it('太陽が天頂のとき、直射の 5〜25 %（晴れた空の散乱光の割合の目安）', () => {
    const e = sampleSkyIrradiance(earth, 1);
    const lum = 0.2126 * e[0] + 0.7152 * e[1] + 0.0722 * e[2];
    expect(lum).toBeGreaterThan(0.05);
    expect(lum).toBeLessThan(0.25);
    // 空の光は青い
    expect(e[2]).toBeGreaterThan(e[0]);
  });
  it('太陽が低いほど小さく、−20° でほぼ 0', () => {
    expect(sampleSkyIrradiance(earth, 0.2)[1]).toBeLessThan(sampleSkyIrradiance(earth, 1)[1]);
    expect(sampleSkyIrradiance(earth, -0.34)[1]).toBeLessThan(0.002);
  });
  it('火星の空は地球より赤い（塵が青を吸う）', () => {
    const mars = buildAtmosphereLuts(MARS_ATMOSPHERE);
    const e = sampleSkyIrradiance(mars, 0.8);
    const g = sampleSkyIrradiance(earth, 0.8);
    expect(e[0] / e[2]).toBeGreaterThan(g[0] / g[2]);
  });
});
