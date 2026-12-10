/**
 * sandbox の近接描画（ADR 0024）：白色矮星・褐色矮星・ガス惑星を compact-objects と同じシェーダーで描くための振り分けと値。
 * 単位系：sandbox は太陽単位（R☉・M☉）、compact-objects は SI・km。
 */
import { describe, expect, it } from 'vitest';
import { BROWN_DWARF, EARTH_RADIUS_KM, GAS_GIANT, JUPITER_RADIUS_KM, WHITE_DWARF, gasGiantProperties, keplerAngularVelocity } from '../src/physics/compactCatalog';
import { CLOSE_ENTER_RADII, CLOSE_LEAVE_RADII, GAS_GIANT_MIN_MASS, chooseCloseBody, closeKindOf, closeViewParams } from '../src/render/sandbox/closeRouting';
import { GAS_GIANT_TIME_SCALE } from '../src/render/compact/compactScene';
import { clampSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { EARTH_MASS, JUPITER_MASS, KM } from '../src/world/units';

const wd = clampSpec({ id: 1, name: '', class: 'white_dwarf', mass: WHITE_DWARF.massSolar, radiusKm: WHITE_DWARF.radiusKm, teffK: WHITE_DWARF.tempK });
const bd = clampSpec({
  id: 2,
  name: '',
  class: 'brown_dwarf',
  mass: BROWN_DWARF.massJupiter * JUPITER_MASS,
  radius: BROWN_DWARF.radiusJupiter * JUPITER_RADIUS_KM * KM,
  teffK: BROWN_DWARF.tempK,
});
const gg = clampSpec({
  id: 3,
  name: '',
  class: 'planet',
  mass: GAS_GIANT.massEarth * EARTH_MASS,
  radius: GAS_GIANT.equatorialRadiusKm * KM,
  flattening: GAS_GIANT.flattening,
  rotationHours: GAS_GIANT.rotationPeriodS / 3600,
  ring: 1,
});
const earth = clampSpec({ id: 4, name: '', class: 'planet', mass: EARTH_MASS, radius: 6371 * KM, flattening: 0, rotationHours: 24, ring: 0 });

describe('closeKindOf', () => {
  it('白色矮星・褐色矮星・10 地球質量以上の惑星だけ', () => {
    expect(closeKindOf(wd)).toBe('white_dwarf');
    expect(closeKindOf(bd)).toBe('brown_dwarf');
    expect(closeKindOf(gg)).toBe('gas_giant');
    expect(closeKindOf(earth)).toBeNull();
    expect(GAS_GIANT_MIN_MASS).toBeCloseTo(10 * EARTH_MASS, 15);
    expect(closeKindOf(clampSpec({ id: 5, name: '', class: 'star', initialMass: 3, ageYr: 1e8 } as BodySpec))).toBeNull();
  });
});

describe('chooseCloseBody', () => {
  const c = [
    { id: 1, pos: [0, 0, 0] as [number, number, number], radius: 1 },
    { id: 2, pos: [1000, 0, 0] as [number, number, number], radius: 20 },
  ];
  it('半径の 30 倍以内で入り、40 倍を超えるまで続ける', () => {
    expect(chooseCloseBody(c, [CLOSE_ENTER_RADII + 1, 0, 0], null)).toBeNull();
    expect(chooseCloseBody(c, [CLOSE_ENTER_RADII - 1, 0, 0], null)).toBe(1);
    expect(chooseCloseBody(c, [CLOSE_LEAVE_RADII - 1, 0, 0], 1)).toBe(1);
    expect(chooseCloseBody(c, [CLOSE_LEAVE_RADII + 1, 0, 0], 1)).toBeNull();
  });
  it('距離 / 半径がいちばん小さい天体', () => {
    expect(chooseCloseBody(c, [900, 0, 0], null)).toBe(2);
  });
});

describe('closeViewParams：compact-objects のシェーダーに渡す値と同じ', () => {
  it('白色矮星：温度・地球の大きさの比', () => {
    const p = closeViewParams(wd, deriveBody(wd), 0);
    expect(p.view).toBe('white_dwarf');
    expect(p.tempK).toBe(WHITE_DWARF.tempK);
    expect(p.earthScale).toBeCloseTo(EARTH_RADIUS_KM / WHITE_DWARF.radiusKm, 12);
  });
  it('褐色矮星：温度', () => {
    const p = closeViewParams(bd, deriveBody(bd), 0);
    expect(p.view).toBe('brown_dwarf');
    expect(p.tempK).toBe(BROWN_DWARF.tempK);
  });
  it('ガス惑星：扁平・自転の角速度・環の粒子の角速度（表示時間あたり）・表示時間', () => {
    const p = closeViewParams(gg, deriveBody(gg), 12345.6);
    expect(p.view).toBe('gas_giant');
    expect(p.oblate).toBeCloseTo(1 - GAS_GIANT.flattening, 12);
    expect(p.spinRate).toBeCloseTo((2 * Math.PI * GAS_GIANT_TIME_SCALE) / GAS_GIANT.rotationPeriodS, 9);
    const omega1 = keplerAngularVelocity(GAS_GIANT.equatorialRadiusKm, gasGiantProperties().gm) * GAS_GIANT_TIME_SCALE;
    expect(p.ringOmega1 / omega1).toBeCloseTo(1, 6);
    expect(p.ring).toBe(true);
    // 表示時間 = 世界の秒 / 1200（自転角 = uSpinRate · uTime = 2π t / P）
    expect(p.displayTime).toBeCloseTo(12345.6 / GAS_GIANT_TIME_SCALE, 9);
  });
});

describe('太陽の近接描画（ADR 0025）', () => {
  it('初期質量 1 M☉ の主系列の恒星だけ', () => {
    const sun = clampSpec({ id: 6, name: '', class: 'star', initialMass: 1, ageYr: 4.6e9 });
    expect(closeKindOf(sun)).toBe('sun');
    const big = clampSpec({ id: 7, name: '', class: 'star', initialMass: 3, ageYr: 1e8 });
    expect(closeKindOf(big)).toBeNull();
    const giant = clampSpec({ id: 8, name: '', class: 'star', initialMass: 1, ageYr: 1.2e10 });
    expect(deriveBody(giant).phase).not.toBe('ms');
    expect(closeKindOf(giant)).toBeNull();
  });
});
