// 入道雲（積乱雲）の出やすさ：季節・緯度・地方時（ADR 0065 追記）
import { describe, expect, it } from 'vitest';
import { CB_ANVIL_FROM, CB_CELL_KM, CB_TOP_KM, CB_TOWER_PROB, cbTowerStrength, convectionStrength, localSolarHour, standSiteBody } from '../src/render/rocky/cloudAmount';

const D = Math.PI / 180;
/** 体固定の太陽の向き：赤緯 dec [deg]、観測地（経度 0）から見た時角 H [deg]（西が正 = 午後） */
function sun(decDeg: number, hourAngleDeg: number): [number, number, number] {
  const d = decDeg * D;
  const h = hourAngleDeg * D;
  // 経度 0 の子午線は +z、東は +x（standSiteBody と同じ）。時角が正（午後）なら太陽は西（−x）
  return [-Math.cos(d) * Math.sin(h), Math.sin(d), Math.cos(d) * Math.cos(h)];
}

describe('localSolarHour', () => {
  it('南中で 12 時、西へ 45° で 15 時、東へ 90° で 6 時', () => {
    const site = standSiteBody(35);
    expect(localSolarHour(sun(10, 0), site)).toBeCloseTo(12, 6);
    expect(localSolarHour(sun(10, 45), site)).toBeCloseTo(15, 6);
    expect(localSolarHour(sun(-20, -90), site)).toBeCloseTo(6, 6);
    const mid = localSolarHour(sun(0, 180), site);
    expect(Math.min(mid, 24 - mid)).toBeCloseTo(0, 6);
  });
});

describe('convectionStrength', () => {
  const site35 = standSiteBody(35);
  it('北緯 35° の夏（赤緯 +23°）の 15 時が最も強く、冬（−23°）はほとんど出ない', () => {
    const summer = convectionStrength(sun(23, 45), site35);
    const winter = convectionStrength(sun(-23, 45), site35);
    expect(summer).toBeGreaterThan(0.9);
    expect(winter).toBeLessThan(0.05);
  });
  it('夏でも朝・夜は弱い（夜の下限は小さい）', () => {
    const aft = convectionStrength(sun(23, 45), site35);
    const morning = convectionStrength(sun(23, -60), site35);
    const night = convectionStrength(sun(23, 180), site35);
    expect(morning).toBeLessThan(0.5 * aft);
    expect(night).toBeLessThan(0.15);
    expect(night).toBeGreaterThan(0);
  });
  it('赤道は春分でも強い。春分の北緯 35° は中ぐらい', () => {
    expect(convectionStrength(sun(0, 45), standSiteBody(0))).toBeGreaterThan(0.9);
    const spring = convectionStrength(sun(0, 45), site35);
    expect(spring).toBeGreaterThan(0.05);
    expect(spring).toBeLessThan(0.8);
  });
  it('南半球は季節が逆', () => {
    const s = standSiteBody(-35);
    expect(convectionStrength(sun(-23, 45), s)).toBeGreaterThan(0.9);
    expect(convectionStrength(sun(23, 45), s)).toBeLessThan(0.05);
  });
  it('0〜1 の範囲。雲頂は対流圏界面の高さ（中緯度の夏で約 11 km）', () => {
    for (let dec = -25; dec <= 25; dec += 5)
      for (let h = -180; h <= 180; h += 15) {
        const v = convectionStrength(sun(dec, h), site35);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    expect(CB_TOP_KM).toBeGreaterThanOrEqual(10);
    expect(CB_TOP_KM).toBeLessThanOrEqual(13);
  });
});

describe('入道雲の塔の数と強さ（ADR 0065 追記 2、ユーザーの指摘 2026-12-19：多すぎる）', () => {
  it('対流が最も強い日でも、見通せる半径 100 km の中の塔は 10 本ほど、かなとこまで育つのはその 3 割ほど', () => {
    const cells = (Math.PI * 100 * 100) / (CB_CELL_KM * CB_CELL_KM);
    const towers = cells * CB_TOWER_PROB;
    expect(towers).toBeGreaterThan(3);
    expect(towers).toBeLessThan(12);
    // 一様乱数 u の強さの分布（conv = 1）で、かなとこの出る割合
    let anvil = 0;
    const N = 10000;
    for (let i = 0; i < N; i++) if (cbTowerStrength(1, (i + 0.5) / N) > CB_ANVIL_FROM) anvil++;
    expect(anvil / N).toBeGreaterThan(0.15);
    expect(anvil / N).toBeLessThan(0.4);
  });
  it('対流が弱いとかなとこは出ない（強さは conv 以下）', () => {
    for (let u = 0; u <= 1; u += 0.1) expect(cbTowerStrength(0.5, u)).toBeLessThan(CB_ANVIL_FROM);
  });
});
