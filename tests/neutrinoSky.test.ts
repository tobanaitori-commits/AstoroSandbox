import { describe, expect, it } from 'vitest';
import {
  GEO_NU_RATE_EARTH,
  SOLAR_NU_FLUX_1AU,
  SOLAR_NU_RATE,
  geoNeutrinoRate,
  neutrinoFluxAt,
  neutrinoDisplayLevel,
  stellarNeutrinoEnergyFraction,
  stellarNeutrinoRate,
  supernovaNeutrinoRate,
  SN_NU_TOTAL,
} from '../src/physics/neutrinoSky';
import { AU, EARTH_MASS } from '../src/world/units';

describe('neutrinoSky（ADR 0089）', () => {
  it('太陽のニュートリノの数：1 au で約 6.5 × 10¹⁰ /cm²/s（Bahcall 2004 の全流束）', () => {
    expect(SOLAR_NU_RATE).toBeGreaterThan(1.7e38);
    expect(SOLAR_NU_RATE).toBeLessThan(1.9e38);
    expect(SOLAR_NU_FLUX_1AU).toBeGreaterThan(6.0e10);
    expect(SOLAR_NU_FLUX_1AU).toBeLessThan(6.8e10);
    expect(neutrinoFluxAt(stellarNeutrinoRate(1), AU)).toBeCloseTo(SOLAR_NU_FLUX_1AU, -8);
  });

  it('距離の 2 乗で減る', () => {
    const f1 = neutrinoFluxAt(SOLAR_NU_RATE, AU);
    const f2 = neutrinoFluxAt(SOLAR_NU_RATE, 2 * AU);
    expect(f1 / f2).toBeCloseTo(4, 6);
  });

  it('エネルギーの割合：pp 連鎖の太陽で約 2.3%、CNO の重い星で約 6.4%、あいだはなめらか', () => {
    expect(stellarNeutrinoEnergyFraction(1)).toBeCloseTo(0.023, 3);
    expect(stellarNeutrinoEnergyFraction(0.5)).toBeCloseTo(0.023, 3);
    expect(stellarNeutrinoEnergyFraction(5)).toBeCloseTo(0.064, 3);
    const mid = stellarNeutrinoEnergyFraction(1.25);
    expect(mid).toBeGreaterThan(0.023);
    expect(mid).toBeLessThan(0.064);
  });

  it('光度に比例（4p → He の反応 1 回で 2 個）', () => {
    expect(stellarNeutrinoRate(10) / stellarNeutrinoRate(1)).toBeCloseTo(10, 6);
    expect(stellarNeutrinoRate(0)).toBe(0);
    expect(stellarNeutrinoRate(Number.NaN)).toBe(0);
  });

  it('地球ニュートリノ：地表の流束は太陽の 1 万分の 1 前後（KamLAND・Borexino の U・Th・K の見積もり）', () => {
    expect(geoNeutrinoRate(EARTH_MASS)).toBeCloseTo(GEO_NU_RATE_EARTH, -20);
    const ratio = GEO_NU_RATE_EARTH / SOLAR_NU_RATE;
    expect(ratio).toBeGreaterThan(1e-14);
    expect(ratio).toBeLessThan(1e-11);
    // 重い惑星でも重元素の分だけ（上限あり）
    expect(geoNeutrinoRate(EARTH_MASS * 318)).toBeLessThanOrEqual(geoNeutrinoRate(EARTH_MASS * 20) + 1);
  });

  it('超新星：全部で約 10⁵⁸ 個、数秒で減る。10 kpc でも太陽より明るい瞬間がある', () => {
    expect(SN_NU_TOTAL).toBeGreaterThan(5e57);
    expect(SN_NU_TOTAL).toBeLessThan(5e58);
    expect(supernovaNeutrinoRate(-1)).toBe(0);
    expect(supernovaNeutrinoRate(0)).toBeGreaterThan(supernovaNeutrinoRate(3));
    expect(supernovaNeutrinoRate(60)).toBeLessThan(supernovaNeutrinoRate(0) * 1e-6);
    const kpc = 3.0857e19 / 6.957e8;
    expect(neutrinoFluxAt(supernovaNeutrinoRate(0), 10 * kpc)).toBeGreaterThan(SOLAR_NU_FLUX_1AU);
  });

  it('表示の明るさ：0〜1 に収まり、ゲインで上がる', () => {
    expect(neutrinoDisplayLevel(SOLAR_NU_FLUX_1AU, 0)).toBeGreaterThan(0.9);
    expect(neutrinoDisplayLevel(SOLAR_NU_FLUX_1AU * 1e-12, 0)).toBe(0);
    expect(neutrinoDisplayLevel(SOLAR_NU_FLUX_1AU * 1e-6, 6)).toBeGreaterThan(neutrinoDisplayLevel(SOLAR_NU_FLUX_1AU * 1e-6, 0));
    expect(neutrinoDisplayLevel(0, 14)).toBe(0);
    expect(neutrinoDisplayLevel(1e60, 14)).toBe(1);
  });
});

describe('neutrinoView の画素（ADR 0089）', async () => {
  const { neutrinoColor, sourcePixelFlux } = await import('../src/render/sandbox/neutrinoView');
  it('色：0 は黒、1 は白に近い', () => {
    expect(neutrinoColor(0)).toEqual([0, 0, 0]);
    expect(neutrinoColor(1)[0]).toBeGreaterThan(250);
    expect(neutrinoColor(2)).toEqual(neutrinoColor(1));
  });
  it('画素より小さい源は流束の大半が中心の画素に、ぼかすと中心は薄く、離れると消える', () => {
    const s = { unit: [0, 0, 1], flux: 100, angRadius: 1e-5 };
    const pix = 1e-4;
    expect(sourcePixelFlux(s, [0, 0, 1], pix * pix, pix * 0.6)).toBeGreaterThan(40);
    expect(sourcePixelFlux(s, [0, 0, 1], pix * pix, pix * 0.1)).toBeCloseTo(100, 6);
    const blurred = sourcePixelFlux(s, [0, 0, 1], pix * pix, 0.2);
    expect(blurred).toBeLessThan(1);
    expect(blurred).toBeGreaterThan(0);
    expect(sourcePixelFlux(s, [1, 0, 0], pix * pix, 0.05)).toBeLessThan(1e-50);
  });
});
