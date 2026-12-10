/**
 * 輝線スペクトルの色（ADR 0027 V4、超新星残骸）：CIE 1931 の等色関数（Wyman, Sloan & Shirley 2013 の近似）→ XYZ → リニア sRGB。
 */
import { describe, expect, it } from 'vitest';
import { C2_SWAN_BANDS, SN1987A_RING_LINES, bandFraction, cieXyz, lineChroma } from '../src/physics/emissionLines';

describe('CIE 1931 の等色関数（近似）', () => {
  it('ȳ の頂点は 555 nm 付近で約 1', () => {
    expect(cieXyz(555)[1]).toBeGreaterThan(0.99);
    expect(cieXyz(555)[1]).toBeLessThan(1.01);
    expect(cieXyz(500)[1]).toBeCloseTo(0.323, 1);
    expect(cieXyz(650)[1]).toBeCloseTo(0.107, 1);
  });
  it('x̄ の頂点は 600 nm 付近で約 1.06、z̄ は 450 nm 付近で約 1.78', () => {
    expect(cieXyz(600)[0]).toBeCloseTo(1.06, 1);
    expect(cieXyz(450)[2]).toBeGreaterThan(1.6);
  });
  it('可視の外では 0 に近い', () => {
    for (const x of cieXyz(800)) expect(x).toBeLessThan(1e-3);
  });
});

describe('輝線の色（輝度 Y = 1 に規格化したリニア sRGB）', () => {
  it('Hα 656.3 nm は赤', () => {
    const c = lineChroma([{ nm: 656.3, flux: 1 }]);
    expect(c[0]).toBeGreaterThan(5 * c[1]);
    expect(c[0]).toBeGreaterThan(5 * c[2]);
  });
  it('[O III] 500.7 nm は青緑（赤より緑と青）', () => {
    const c = lineChroma([{ nm: 500.7, flux: 1 }]);
    expect(c[1]).toBeGreaterThan(c[0]);
    expect(c[2]).toBeGreaterThan(c[0]);
  });
  it('輝度は 1（0.2126 R + 0.7152 G + 0.0722 B）', () => {
    const c = lineChroma(SN1987A_RING_LINES);
    expect(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toBeCloseTo(1, 1);
  });
  it('SN 1987A のリング：赤が主（Hα と [N II]）で、[O III] の分だけ青もある', () => {
    const c = lineChroma(SN1987A_RING_LINES);
    expect(c[0]).toBeGreaterThan(c[1]);
    expect(c[0]).toBeGreaterThan(c[2]);
    expect(c[2]).toBeGreaterThan(0);
  });
});

describe('帯域の割合', () => {
  it('Hα の狭帯域（656.3 ± 1.5 nm）に入るのは Hα だけ（[N II] 658.4 は外）', () => {
    const lines = [
      { nm: 656.3, flux: 1 },
      { nm: 658.4, flux: 1 },
    ];
    expect(bandFraction(lines, 656.3, 1.5)).toBeCloseTo(0.5, 10);
  });
  it('全部の輝線の流束の和で割る', () => {
    expect(bandFraction([{ nm: 500.7, flux: 3 }], 656.3, 1.5)).toBe(0);
  });
});

describe('彗星のコマの C₂ スワンバンド', () => {
  it('緑（G が R・B より大きい）', () => {
    const c = lineChroma(C2_SWAN_BANDS);
    expect(c[1]).toBeGreaterThan(c[0]);
    expect(c[1]).toBeGreaterThan(c[2]);
  });
  it('いちばん強いのは Δv = 0 の 516.5 nm', () => {
    const top = [...C2_SWAN_BANDS].sort((a, b) => b.flux - a.flux)[0];
    expect(top.nm).toBeCloseTo(516.5, 1);
  });
});
