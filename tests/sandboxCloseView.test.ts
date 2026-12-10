/**
 * sandbox の近接描画（ADR 0024）：白色矮星・褐色矮星・ガス惑星を compact-objects と同じシェーダーで描くための振り分けと値。
 * 単位系：sandbox は太陽単位（R☉・M☉）、compact-objects は SI・km。
 */
import { describe, expect, it } from 'vitest';
import { BROWN_DWARF, EARTH_RADIUS_KM, GAS_GIANT, JUPITER_RADIUS_KM, WHITE_DWARF, gasGiantProperties, keplerAngularVelocity } from '../src/physics/compactCatalog';
import { CLOSE_ENTER_RADII, CLOSE_LEAVE_RADII, GAS_GIANT_MIN_MASS, chooseCloseBody, closeKindOf, closeViewParams, rockyEyeHeight, rockyStandPose, standKindOf } from '../src/render/sandbox/closeRouting';
import { GAS_GIANT_TIME_SCALE } from '../src/render/compact/compactScene';
import { equatorialFromSandbox, mat3MulVec } from '../src/physics/starCatalog';
import { clampSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { EARTH_MASS, EARTH_RADIUS, JUPITER_MASS, KM } from '../src/world/units';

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
  ring: 1, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90,
});
const earth = clampSpec({ id: 4, name: '', class: 'planet', mass: EARTH_MASS, radius: 6371 * KM, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 });

describe('closeKindOf', () => {
  it('白色矮星・褐色矮星・10 地球質量以上の惑星はガス惑星、それより軽い惑星は岩石惑星（ADR 0027 V4）', () => {
    expect(closeKindOf(wd)).toBe('white_dwarf');
    expect(closeKindOf(bd)).toBe('brown_dwarf');
    expect(closeKindOf(gg)).toBe('gas_giant');
    expect(closeKindOf(earth)).toBe('rocky');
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

describe('自転軸の傾き（ADR 0027 V4）', () => {
  it('自転軸 = (0, cos ε, −sin ε)（sandbox は黄道 J2000 なので、地球の ε = 23.44° で天の北極を向く、ADR 0028）。傾きなしは +y', () => {
    expect(closeViewParams(earth, deriveBody(earth), 0).spinAxis).toEqual([0, 1, 0]);
    const tilted = clampSpec({ ...earth, obliquityDeg: 90, spinPhaseDeg: 0 } as BodySpec);
    const a = closeViewParams(tilted, deriveBody(tilted), 0).spinAxis;
    expect(a[2]).toBeCloseTo(-1, 12);
    expect(a[1]).toBeCloseTo(0, 12);
    const sat = clampSpec({ ...gg, obliquityDeg: 26.73, spinPhaseDeg: 0 } as BodySpec);
    const b = closeViewParams(sat, deriveBody(sat), 0).spinAxis;
    expect(b[0]).toBeCloseTo(0, 12);
    expect(b[1]).toBeCloseTo(Math.cos((26.73 * Math.PI) / 180), 12);
    expect(b[2]).toBeCloseTo(-Math.sin((26.73 * Math.PI) / 180), 12);
  });
  it('地球の傾き 23.4392911° の自転軸は天の北極（赤道座標の +z）', () => {
    const e = clampSpec({ ...earth, obliquityDeg: 23.4392911, spinPhaseDeg: 0 } as BodySpec);
    const ax = closeViewParams(e, deriveBody(e), 0).spinAxis;
    const pole = mat3MulVec(equatorialFromSandbox(), ax);
    expect(pole[2]).toBeCloseTo(1, 6);
  });
});

describe('岩石惑星の近接描画（ADR 0027 V4）', () => {
  it('地球と同じ放射照度なら温暖、気候・自転角・希釈係数', () => {
    const day = 86400;
    const p = closeViewParams(earth, deriveBody(earth), 6 * 3600, { insolation: 1, starTeffK: 5772 });
    expect(p.view).toBe('rocky');
    expect(p.rocky?.climate.regime).toBe('temperate');
    // 6 時間で 1/4 回転
    expect(p.rocky?.spin).toBeCloseTo(Math.PI / 2, 9);
    expect(p.rocky?.spin).toBeCloseTo(((2 * Math.PI * 6 * 3600) / day) % (2 * Math.PI), 9);
    // 希釈係数 = S S₀ / (σ T⋆⁴) ≈ 2.16e-5（太陽の視半径 0.2665° の (sin)²）
    expect(p.rocky?.dilution).toBeCloseTo(Math.sin((0.2665 * Math.PI) / 180) ** 2, 6);
    expect(p.rocky?.starTeffK).toBe(5772);
    // 恒星の円盤の見かけの半径：既定は 1 au から見た太陽（0.2665°）、渡せばその値
    expect(p.rocky?.sunAngularRadius).toBeCloseTo((0.2665 * Math.PI) / 180, 5);
    expect(closeViewParams(earth, deriveBody(earth), 0, { insolation: 1, starTeffK: 5772, starAngularRadius: 0.1 }).rocky?.sunAngularRadius).toBe(0.1);
  });
  it('恒星がなければ凍った惑星、希釈係数 0', () => {
    const p = closeViewParams(earth, deriveBody(earth), 0);
    expect(p.rocky?.climate.regime).toBe('icy');
    expect(p.rocky?.dilution).toBe(0);
  });
  it('ガス惑星などは rocky を持たない', () => {
    expect(closeViewParams(gg, deriveBody(gg), 0, { insolation: 1, starTeffK: 5772 }).rocky).toBeUndefined();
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

describe('岩石惑星の地表に立つ観測者の姿勢（ADR 0027 V4）', () => {
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  it('傾きなし・自転角 0・緯度 0：+z の赤道、上は +z、東は +x、北は +y', () => {
    const p = rockyStandPose(0, 0, 0, 2, 0.01);
    expect(p.pos[2]).toBeCloseTo(2 * 1.01, 12);
    expect(p.up[2]).toBeCloseTo(1, 12);
    expect(p.east[0]).toBeCloseTo(1, 12);
    expect(p.north[1]).toBeCloseTo(1, 12);
  });
  it('正規直交、半径 R(1 + h)、緯度は自転軸と上のなす角の余角', () => {
    const p = rockyStandPose(26.7, 1.234, 35, 3, 0.002);
    expect(Math.hypot(...p.pos)).toBeCloseTo(3 * 1.002, 12);
    for (const v of [p.up, p.east, p.north]) expect(Math.hypot(...v)).toBeCloseTo(1, 12);
    expect(dot(p.up, p.east)).toBeCloseTo(0, 12);
    expect(dot(p.up, p.north)).toBeCloseTo(0, 12);
    expect(dot(p.east, p.north)).toBeCloseTo(0, 12);
    const e = (26.7 * Math.PI) / 180;
    const axis = [0, Math.cos(e), -Math.sin(e)];
    expect(dot(p.up, axis)).toBeCloseTo(Math.sin((35 * Math.PI) / 180), 12);
    // 北は自転軸の側
    expect(dot(p.north, axis)).toBeGreaterThan(0);
  });
  it('自転で東へ回る：少し時間が進むと東の向きへ動く', () => {
    const a = rockyStandPose(0, 0, 0, 1, 0);
    const b = rockyStandPose(0, 0.01, 0, 1, 0);
    const d = [b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]];
    expect(dot(d, a.east)).toBeGreaterThan(0);
  });
});

describe('立てる天体（ADR 0025・0027 V4）', () => {
  it('太陽に似た恒星は光球、岩石惑星は地表、ガス惑星・白色矮星は立てない', () => {
    const sun = clampSpec({ id: 9, name: '', class: 'star', initialMass: 1, ageYr: 4.6e9 } as BodySpec);
    expect(standKindOf(sun)).toBe('sun');
    expect(standKindOf(earth)).toBe('rocky');
    expect(standKindOf(gg)).toBeNull();
    expect(standKindOf(wd)).toBeNull();
  });
  it('目の高さ 50 m を地球の半径の単位で', () => {
    expect(rockyEyeHeight(deriveBody(earth))).toBeCloseTo(50 / 6.371e6, 10);
  });
});

describe('地球の実際の地表の画像を貼る惑星（ADR 0027 追記）', () => {
  const earthSpec = { id: 2, name: '', class: 'planet' as const, mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: 23.9345, ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90 };
  const light = { insolation: 1, starTeffK: 5772, starAngularRadius: 0.00465 };
  it('地球と同じ質量・半径（±5%）で温暖な気候なら貼る', () => {
    expect(closeViewParams(earthSpec, deriveBody(earthSpec), 0, light).rocky!.earth).toBe(true);
  });
  it('大きさが違う・寒冷な惑星には貼らない（模様は作ったもの）', () => {
    const big = { ...earthSpec, radius: 1.3 * EARTH_RADIUS };
    expect(closeViewParams(big, deriveBody(big), 0, light).rocky!.earth).toBe(false);
    const cold = { insolation: 0.2, starTeffK: 5772, starAngularRadius: 0.00465 };
    expect(closeViewParams(earthSpec, deriveBody(earthSpec), 0, cold).rocky!.earth).toBe(false);
  });
});
