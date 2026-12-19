// 地上の天気の選択（ADR 0094）：晴れ・くもり・雨・雷雨の値、雨の視程、かすみ、雨の日の雲底
import { describe, expect, it } from 'vitest';
import { CLOUD_AMOUNT_DEFAULT } from '../src/render/rocky/cloudAmount';
import {
  WEATHER_DEFAULT,
  WEATHER_KINDS,
  hazeOpacity,
  hazePathKm,
  isWeatherKind,
  overcastBaseKm,
  overcastTransmission,
  rainExtinctionPerKm,
  rainStreakStrength,
  stormTowerBoost,
  visibilityKm,
  weatherParams,
} from '../src/render/rocky/weather';

describe('天気の値', () => {
  it('既定は晴れで、晴れは今までの初期値（ほぼ快晴・雨なし・層の雲なし）', () => {
    expect(WEATHER_DEFAULT).toBe('clear');
    const c = weatherParams('clear');
    expect(c.cloudAmount).toBe(CLOUD_AMOUNT_DEFAULT);
    expect(c.overcast).toBe(0);
    expect(c.rainMmH).toBe(0);
    expect(c.storm).toBe(0);
  });
  it('晴れ → くもり → 雨 → 雷雨の順に雲が厚く（地面に届く光が減り）、雨が強くなる', () => {
    const [cl, cd, rn, st] = WEATHER_KINDS.map(weatherParams);
    expect(overcastTransmission(cl.tau)).toBe(1);
    expect(overcastTransmission(cd.tau)).toBeLessThan(1);
    expect(overcastTransmission(rn.tau)).toBeLessThan(overcastTransmission(cd.tau));
    expect(overcastTransmission(st.tau)).toBeLessThan(overcastTransmission(rn.tau));
    expect(cd.rainMmH).toBe(0);
    expect(rn.rainMmH).toBeGreaterThan(0);
    expect(st.rainMmH).toBeGreaterThan(rn.rainMmH);
    expect(rn.overcast).toBe(1);
    expect(st.storm).toBe(1);
  });
  it('雨の日の雲を抜ける光は晴れの 1〜2 割ほど（乱層雲の下は暗い）', () => {
    const t = overcastTransmission(weatherParams('rain').tau);
    expect(t).toBeGreaterThan(0.08);
    expect(t).toBeLessThan(0.25);
  });
  it('isWeatherKind', () => {
    expect(isWeatherKind('rain')).toBe(true);
    expect(isWeatherKind('snow')).toBe(false);
    expect(isWeatherKind(3)).toBe(false);
  });
});

describe('雨の視程とかすみ', () => {
  it('並の雨（4 mm/h）で視程 5〜10 km、強い雨（30 mm/h）で 1〜3 km、雨なしでも湿った空気で数十 km', () => {
    expect(visibilityKm(rainExtinctionPerKm(4))).toBeGreaterThan(5);
    expect(visibilityKm(rainExtinctionPerKm(4))).toBeLessThan(10);
    expect(visibilityKm(rainExtinctionPerKm(30))).toBeGreaterThan(1);
    expect(visibilityKm(rainExtinctionPerKm(30))).toBeLessThan(3);
    expect(visibilityKm(rainExtinctionPerKm(0))).toBeGreaterThan(50);
  });
  it('コシュミーダー：視程の距離でコントラストが 2% に落ちる', () => {
    const b = 0.7;
    expect(1 - hazeOpacity(b, visibilityKm(b))).toBeCloseTo(0.02, 3);
  });
  it('空を見上げる道のりは雲底までの斜めの道のり、地平の近くは上限まで。地面はその距離', () => {
    expect(hazePathKm(Math.PI / 2, 0.7, null)).toBeCloseTo(0.7, 9);
    expect(hazePathKm(Math.PI / 6, 0.7, null)).toBeCloseTo(1.4, 9);
    expect(hazePathKm(0.001, 0.7, null)).toBe(60);
    expect(hazePathKm(-0.1, 0.7, 3.2)).toBe(3.2);
  });
  it('雨の日の雲底は低く（0.7 km）、晴れは積雲の 1.5 km', () => {
    expect(overcastBaseKm(0)).toBeCloseTo(1.5, 9);
    expect(overcastBaseKm(1)).toBeCloseTo(0.7, 9);
  });
  it('雨の筋は雨が強いほど濃く、0〜1。雷雨で塔は 3 倍', () => {
    expect(rainStreakStrength(0)).toBe(0);
    expect(rainStreakStrength(4)).toBeLessThan(rainStreakStrength(30));
    expect(rainStreakStrength(30)).toBeLessThanOrEqual(1);
    expect(stormTowerBoost(0)).toBe(1);
    expect(stormTowerBoost(1)).toBe(3);
  });
});
