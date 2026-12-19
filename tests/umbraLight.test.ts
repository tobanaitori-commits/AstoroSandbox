// 月食の影の中の光を大気の屈折から（ADR 0086）。角度は rad、地球の半径 = 1。色は (680, 550, 440) nm
import { describe, expect, it } from 'vitest';
import { EARTH_ATMOSPHERE, type AtmosphereParams } from '../src/physics/atmosphereScattering';
import { limbDarkenedVisibility } from '../src/physics/eclipse';
import { UMBRA_LUT_H, UMBRA_LUT_W, UMBRA_LUT_Y0, UMBRA_LUT_Y1, buildUmbraLut, grazingRays, umbraLight } from '../src/physics/umbraLight';

const ALPHA = 4.652e-3;
/** 平均距離 384,400 km の月から見た地球 */
const BETA = Math.asin(1 / 60.34);
const UMBRA = BETA - ALPHA;
const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const rays = grazingRays(EARTH_ATMOSPHERE);

describe('grazingRays', () => {
  it('地表をかすめる光の曲がりは約 1.1°（天文屈折 35′ の 2 倍）', () => {
    expect((rays.delta[0] * 180) / Math.PI).toBeGreaterThan(1.0);
    expect((rays.delta[0] * 180) / Math.PI).toBeLessThan(1.25);
  });
  it('低い所を通る光ほど赤い（青がまず消える）', () => {
    const t0 = [rays.t[0], rays.t[1], rays.t[2]];
    expect(t0[0]).toBeGreaterThan(t0[1]);
    expect(t0[1]).toBeGreaterThan(t0[2]);
  });
});

describe('umbraLight', () => {
  it('影の外は 1', () => {
    const L = umbraLight(rays, ALPHA, BETA, BETA * rays.top + ALPHA + 1e-5);
    for (const c of L) expect(c).toBeCloseTo(1, 6);
  });
  it('透明で曲げない大気なら、固体の地球だけの見えている割合と同じ（積分の規格化）', () => {
    const clear: AtmosphereParams = {
      ...EARTH_ATMOSPHERE,
      rayleighScatteringPerM: [0, 0, 0],
      mieScatteringPerM: 0,
      mieExtinctionPerM: 0,
      ozoneAbsorptionPerM: [0, 0, 0],
      mieAbsorptionPerM: [0, 0, 0],
    };
    const r = grazingRays(clear, { stratAod: 0, cloudCover: 0 });
    for (const f of [0, 0.5, 0.95, 1.0, 1.2, 1.5]) {
      const sep = f * (BETA - ALPHA) + (f > 1 ? (f - 1) * 2 * ALPHA : 0);
      const L = umbraLight(r, ALPHA, BETA, sep);
      expect(L[1]).toBeCloseTo(limbDarkenedVisibility(ALPHA, BETA, sep), 2);
    }
  });
  it('本影の中心は満月の 10⁻⁵〜10⁻³（Danjon L ≈ 1〜3 の目安）で、赤い', () => {
    const L = umbraLight(rays, ALPHA, BETA, 0);
    expect(lum(L)).toBeGreaterThan(1e-5);
    expect(lum(L)).toBeLessThan(1e-3);
    expect(L[1] / L[0]).toBeLessThan(0.2);
    expect(L[2] / L[0]).toBeLessThan(0.05);
  });
  it('本影の縁へ明るくなる', () => {
    const y = [0, 0.5, 0.9, 1.0].map((f) => lum(umbraLight(rays, ALPHA, BETA, f * UMBRA)));
    expect(y[2]).toBeGreaterThan(2 * y[0]);
    expect(y[3]).toBeGreaterThan(y[2]);
  });
  it('本影の縁の青緑の帯：オゾンがあると縁の光の青の割合が増える', () => {
    const noO3 = grazingRays({ ...EARTH_ATMOSPHERE, ozoneAbsorptionPerM: [0, 0, 0] });
    const withO = umbraLight(rays, ALPHA, BETA, UMBRA);
    const without = umbraLight(noO3, ALPHA, BETA, UMBRA);
    expect(withO[2] / withO[0]).toBeGreaterThan(without[2] / without[0]);
    // 縁では青が緑より強い（オゾンのシャピュイ帯が緑〜赤を吸う）
    expect(withO[2]).toBeGreaterThan(withO[1]);
  });
  it('大きな噴火の後（成層圏のエアロゾル 0.12）は中心が 10 倍以上暗い', () => {
    const v = grazingRays(EARTH_ATMOSPHERE, { stratAod: 0.12 });
    expect(lum(umbraLight(v, ALPHA, BETA, 0))).toBeLessThan(0.1 * lum(umbraLight(rays, ALPHA, BETA, 0)));
  });
  it('雲がなければ明るい', () => {
    const c = grazingRays(EARTH_ATMOSPHERE, { cloudCover: 0 });
    expect(lum(umbraLight(c, ALPHA, BETA, 0))).toBeGreaterThan(lum(umbraLight(rays, ALPHA, BETA, 0)));
  });
});

describe('buildUmbraLut', () => {
  it('表の点は umbraLight と同じ', () => {
    const lut = buildUmbraLut(rays, ALPHA);
    expect(lut.length).toBe(UMBRA_LUT_W * UMBRA_LUT_H * 3);
    const j = 7;
    const i = 30;
    const beta = ALPHA * UMBRA_LUT_Y0 * (UMBRA_LUT_Y1 / UMBRA_LUT_Y0) ** (j / (UMBRA_LUT_H - 1));
    const L = umbraLight(rays, ALPHA, beta, (i / (UMBRA_LUT_W - 1)) * (beta * rays.top + ALPHA));
    const o = (j * UMBRA_LUT_W + i) * 3;
    expect(lut[o]).toBeCloseTo(L[0], 6);
    expect(lut[o + 2]).toBeCloseTo(L[2], 9);
  });
});
