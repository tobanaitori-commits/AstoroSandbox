/**
 * sandbox の近接描画（ADR 0024）：白色矮星・褐色矮星・ガス惑星を compact-objects と同じシェーダーで描くための振り分けと値。
 * 単位系：sandbox は太陽単位（R☉・M☉）、compact-objects は SI・km。
 */
import { describe, expect, it } from 'vitest';
import { BROWN_DWARF, EARTH_RADIUS_KM, GAS_GIANT, JUPITER_RADIUS_KM, WHITE_DWARF, gasGiantProperties, keplerAngularVelocity } from '../src/physics/compactCatalog';
import { CLOSE_ENTER_RADII, CLOSE_LEAVE_RADII, GAS_GIANT_MIN_MASS, chooseCloseBody, closeCameraRange, closeOverlayWanted, inViewCone, scopeCloseZoom, closeKindOf, closeViewParams, prewarmPlan, rockyEyeHeight, rockyStandPose, standKindOf } from '../src/render/sandbox/closeRouting';
import { GAS_GIANT_TIME_SCALE } from '../src/render/compact/compactScene';
import { EARTH_ATMOSPHERE, MARS_ATMOSPHERE, TITAN_HAZE_ATMOSPHERE, resolveAtmosphereParams } from '../src/physics/atmosphereScattering';
import { AURORA_MODE_CODE, AURORA_PALETTE_CODE } from '../src/physics/aurora';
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
  it('注視中の天体が近接範囲内なら、主星側のヒステリシスより先に切り替える', () => {
    const giantAndMoon = [
      { id: 1, pos: [0, 0, 0] as [number, number, number], radius: 10 },
      { id: 2, pos: [60, 0, 0] as [number, number, number], radius: 0.2 },
    ];
    // 主星（id=1）に留まる距離（60/10 = 6 < 40）でも、衛星（id=2）を注視して 5*R の位置にいれば衛星へ切り替える
    expect(chooseCloseBody(giantAndMoon, [60 + 1, 0, 0], 1, 2)).toBe(2);
    // ただし注視中の衛星でも 30*R より遠ければ主星を維持する
    expect(chooseCloseBody(giantAndMoon, [60 + CLOSE_ENTER_RADII * 0.2 + 0.5, 0, 0], 1, 2)).toBe(1);
  });
  it('望遠鏡（ユーザーの要望 2026-12-19）：距離 / 半径に倍率の係数を掛け、画面で同じ大きさに見えるなら近接描画', () => {
    // 半径の 3000 倍の距離でも、視野が 1/200 なら 15 倍の距離と同じ大きさに見える
    const one = [c[0]!];
    expect(chooseCloseBody(one, [-3000, 0, 0], null)).toBeNull();
    expect(chooseCloseBody(one, [-3000, 0, 0], null, null, 1 / 200)).toBe(1);
    // 離れるときの余裕（40 倍）にも同じ係数
    expect(chooseCloseBody(one, [-(CLOSE_LEAVE_RADII - 1) * 200, 0, 0], 1, null, 1 / 200)).toBe(1);
    expect(chooseCloseBody(one, [-(CLOSE_LEAVE_RADII + 1) * 200, 0, 0], 1, null, 1 / 200)).toBeNull();
  });
});

describe('望遠鏡で近接描画に切り替える（ユーザーの要望 2026-12-19）', () => {
  it('scopeCloseZoom：視野の半角の tan の比（1 を超えない）', () => {
    expect(scopeCloseZoom(1, 40)).toBeCloseTo(Math.tan((0.5 * Math.PI) / 180) / Math.tan((20 * Math.PI) / 180), 12);
    expect(scopeCloseZoom(60, 40)).toBe(1);
    expect(scopeCloseZoom(Number.NaN, 40)).toBe(1);
  });
  it('inViewCone：視野の円錐（天体の見かけの半径を足す）に入るか', () => {
    const half = (0.5 * Math.PI) / 180;
    expect(inViewCone([0, 0, 0], [0, 0, -1], [0, 0, -1000], 1, half)).toBe(true);
    // 1° ずれた向き：見かけの半径 0.057° を足しても 0.5° の外
    const off = [Math.sin(Math.PI / 180) * 1000, 0, -Math.cos(Math.PI / 180) * 1000] as [number, number, number];
    expect(inViewCone([0, 0, 0], [0, 0, -1], off, 1, half)).toBe(false);
    // 大きな天体なら縁が入る
    expect(inViewCone([0, 0, 0], [0, 0, -1], off, 10, half)).toBe(true);
    // 中に入っている
    expect(inViewCone([0, 0, 0], [0, 0, -1], [0, 0, 5], 10, half)).toBe(true);
  });
  it('closeCameraRange：ふだんの距離では near・far を変えず、遠くでは天体のまわりだけを挟む', () => {
    expect(closeCameraRange(20, 4, 0.002)).toEqual({ near: 0.002, far: 200, domeScale: 1 });
    const r = closeCameraRange(1e4, 4, 0.002);
    expect(r.near).toBeLessThan(1e4 - 4);
    expect(r.far).toBeGreaterThan(1e4 + 4);
    // 全天の球（半径 50 × 倍率）は near と far の間
    expect(50 * r.domeScale).toBeGreaterThan(r.near);
    expect(50 * r.domeScale).toBeLessThan(r.far);
    // 深さの精度のため near / far を大きく（1/3 以上）
    expect(r.near / r.far).toBeGreaterThan(1 / 3);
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
  it('太陽に似た恒星は光球、岩石惑星・ガス惑星は地表/雲頂、探査機は視点、白色矮星は立てない', () => {
    const sun = clampSpec({ id: 9, name: '', class: 'star', initialMass: 1, ageYr: 4.6e9 } as BodySpec);
    const probe = clampSpec({ id: 10, name: 'ISS', class: 'probe' } as BodySpec);
    expect(standKindOf(sun)).toBe('sun');
    expect(standKindOf(earth)).toBe('rocky');
    // ガス惑星も雲頂に浮かぶ（ADR 0058）
    expect(standKindOf(gg)).toBe('rocky');
    expect(standKindOf(probe)).toBe('probe');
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

describe('準惑星の固有の見た目と環パラメータの受け渡し', () => {
  it('Pluto のような既知の準惑星は薄大気（火星色）に落とさず、airless と固有ルックを使う', () => {
    const pluto: BodySpec = clampSpec({
      id: 90, name: 'Pluto', class: 'planet',
      mass: 0.00218 * EARTH_MASS, radius: 1188.3 * KM,
      flattening: 0, rotationHours: 153.29, ring: 0, obliquityDeg: 122.53, spinPhaseDeg: 0, poleLonDeg: 223,
    });
    const p = closeViewParams(pluto, deriveBody(pluto), 0, { insolation: 0.00064, starTeffK: 5772 });
    expect(p.view).toBe('rocky');
    expect(p.rocky!.climate.regime).toBe('airless');
    expect(p.look).not.toBeNull();
  });
  it('惑星の環パラメータ（ringInner/ringOuter/ringOpacity/ringIce）が closeViewParams に渡る', () => {
    if (gg.class !== 'planet') throw new Error('expected planet');
    const ringed = clampSpec({
      ...gg,
      ring: 1,
      ringInner: 1.5,
      ringOuter: 3.1,
      ringOpacity: 1.8,
      ringIce: 0.25,
    });
    const p = closeViewParams(ringed, deriveBody(ringed), 0);
    expect(p.ring).toBe(true);
    expect(p.ringParams).toEqual([1.5, 3.1, 1.8, 0.25]);
  });
});

describe('一般化された大気と非地球オーロラ', () => {
  const light = { insolation: 1, starTeffK: 5772, starAngularRadius: 0.00465 };

  it('resolveAtmosphereParams が圧力・もや・タイタン成分をスケーリングする', () => {
    const dense = resolveAtmosphereParams(EARTH_ATMOSPHERE, 0, 2, 3);
    expect(dense.rayleighScatteringPerM[0]).toBeCloseTo(EARTH_ATMOSPHERE.rayleighScatteringPerM[0] * 2);
    expect(dense.ozoneAbsorptionPerM[2]).toBeCloseTo(EARTH_ATMOSPHERE.ozoneAbsorptionPerM[2] * 2);
    expect(dense.mieScatteringPerM).toBeCloseTo(EARTH_ATMOSPHERE.mieScatteringPerM * 6);
    expect(dense.mieExtinctionPerM).toBeCloseTo(EARTH_ATMOSPHERE.mieExtinctionPerM * 6);

    const titanized = resolveAtmosphereParams(MARS_ATMOSPHERE, 5, 1.5, 2);
    expect(titanized.planetRadiusM).toBe(TITAN_HAZE_ATMOSPHERE.planetRadiusM);
    expect(titanized.mieScatteringPerM).toBeCloseTo(TITAN_HAZE_ATMOSPHERE.mieScatteringPerM * 3);
    expect(titanized.rayleighScaleHeightM).toBe(TITAN_HAZE_ATMOSPHERE.rayleighScaleHeightM);
  });

  it('atmoPressure: 0 で地球を airless に、atmoPressure > 0 で月を地形維持のまま thin 大気にできる', () => {
    const airlessEarth = clampSpec({
      id: 11, name: 'Earth', class: 'planet',
      mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: 23.9345,
      ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90,
      atmoPressure: 0,
    });
    const ep = closeViewParams(airlessEarth, deriveBody(airlessEarth), 0, light);
    expect(ep.rocky!.climate.regime).toBe('airless');
    expect(ep.atmo).toBeNull();

    const terraformedMoon = clampSpec({
      id: 12, name: 'Moon', class: 'planet',
      mass: 0.0123 * EARTH_MASS, radius: 1737.4 * KM, flattening: 0, rotationHours: 655.7,
      ring: 0, obliquityDeg: 6.68, spinPhaseDeg: 0, poleLonDeg: 90,
      atmoPressure: 1.5, atmoComp: 1,
    });
    const mp = closeViewParams(terraformedMoon, deriveBody(terraformedMoon), 0, light);
    expect(mp.rocky!.moon).toBe(true);
    expect(mp.rocky!.climate.regime).toBe('thin');
    expect(mp.atmo).toEqual({ comp: 1, pressure: 1.5, haze: 1 });
  });

  it('木星・天王星の既定オーロラと magField: 0 での無効化', () => {
    const jupiter = clampSpec({
      id: 13, name: 'Jupiter', class: 'planet',
      mass: 317.8 * EARTH_MASS, radius: 71492 * KM, flattening: 0.0649, rotationHours: 9.93,
      ring: 0, obliquityDeg: 3.13, spinPhaseDeg: 0, poleLonDeg: 268.05,
    });
    const jp = closeViewParams(jupiter, deriveBody(jupiter), 0);
    expect(jp.aurora.palette).toBe(AURORA_PALETTE_CODE.hydrogen);
    expect(jp.aurora.strength).toBeGreaterThan(0);

    const uranus = clampSpec({
      id: 14, name: 'Uranus', class: 'planet',
      mass: 14.54 * EARTH_MASS, radius: 25559 * KM, flattening: 0.0229, rotationHours: -17.24,
      ring: 1, obliquityDeg: 97.77, spinPhaseDeg: 0, poleLonDeg: 257.31,
    });
    const up = closeViewParams(uranus, deriveBody(uranus), 0);
    expect(up.aurora.palette).toBe(AURORA_PALETTE_CODE.iceGiant);
    expect(up.aurora.mode).toBe(AURORA_MODE_CODE.offset);
    expect(up.aurora.offset[1]).toBeLessThan(0);
    expect(up.aurora.tiltDeg).toBeCloseTo(59, 0);

    const mars = clampSpec({
      id: 16, name: 'Mars', class: 'planet',
      mass: 0.1074 * EARTH_MASS, radius: 3389.5 * KM, flattening: 0.0059, rotationHours: 24.62,
      ring: 0, obliquityDeg: 25.19, spinPhaseDeg: 0, poleLonDeg: 317.68,
    });
    const mp2 = closeViewParams(mars, deriveBody(mars), 0, { insolation: 0.43, starTeffK: 5772 });
    expect(mp2.aurora.mode).toBe(AURORA_MODE_CODE.crustal);
    expect(mp2.aurora.palette).toBe(AURORA_PALETTE_CODE.co2);
    expect(mp2.aurora.strength).toBeGreaterThan(0);

    const venus = clampSpec({
      id: 17, name: 'Venus', class: 'planet',
      mass: 0.815 * EARTH_MASS, radius: 6051.8 * KM, flattening: 0, rotationHours: -5832.5,
      ring: 0, obliquityDeg: 177.36, spinPhaseDeg: 0, poleLonDeg: 272.76,
    });
    const vp = closeViewParams(venus, deriveBody(venus), 0, { insolation: 1.91, starTeffK: 5772 });
    expect(vp.aurora.mode).toBe(AURORA_MODE_CODE.diffuse);
    expect(vp.aurora.strength).toBeGreaterThan(0);

    const ganymede = clampSpec({
      id: 18, name: 'Ganymede', class: 'planet',
      mass: 0.0248 * EARTH_MASS, radius: 2634.1 * KM, flattening: 0, rotationHours: 171.7,
      ring: 0, obliquityDeg: 0.2, spinPhaseDeg: 0, poleLonDeg: 268.2,
    });
    const gp = closeViewParams(ganymede, deriveBody(ganymede), 0, { insolation: 0.037, starTeffK: 5772 });
    expect(gp.aurora.mode).toBe(AURORA_MODE_CODE.dipole);
    expect(gp.aurora.palette).toBe(AURORA_PALETTE_CODE.earth);

    const io = clampSpec({
      id: 19, name: 'Io', class: 'planet',
      mass: 0.015 * EARTH_MASS, radius: 1821.6 * KM, flattening: 0, rotationHours: 42.46,
      ring: 0, obliquityDeg: 0.05, spinPhaseDeg: 0, poleLonDeg: 268.05,
    });
    const ip = closeViewParams(io, deriveBody(io), 0, { insolation: 0.037, starTeffK: 5772 });
    expect(ip.aurora.mode).toBe(AURORA_MODE_CODE.diffuse);
    expect(ip.aurora.palette).toBe(AURORA_PALETTE_CODE.volcanic);

    const noField = clampSpec({
      id: 15, name: 'Earth', class: 'planet',
      mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: 23.9345,
      ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90,
      magField: 0,
    });
    const np = closeViewParams(noField, deriveBody(noField), 0, light);
    expect(np.aurora.strength).toBe(0);
    expect(np.aurora.customField).toBe(true);
  });
});

describe('prewarmPlan（裏の先回りコンパイルの順、ADR 0053 追記 2・ADR 0054 追記 3）', () => {
  const rocky = (regime: string, land: number) => ({ space: { view: 'rocky', regime, land: 0 }, stand: { view: 'rocky', regime, land } });
  it('puts Earth-like planets first, then the other rocky planets, then gas giants (space, then cloud tops), then the rest', () => {
    expect(
      prewarmPlan([
        { cls: 'star', earth: false, space: { view: 'sun', regime: null, land: 0 }, stand: { view: 'sun', regime: null, land: 0 } },
        { cls: 'planet', earth: false, ...rocky('thin', 0) },
        { cls: 'planet', earth: false, space: { view: 'gas_giant', regime: null, land: 0 }, stand: { view: 'rocky', regime: 'gas', land: 0 } },
        { cls: 'planet', earth: true, ...rocky('temperate', 5) },
        { cls: 'planet', earth: false, ...rocky('thin', 0) },
        { cls: 'planet', earth: false, space: { view: 'gas_giant', regime: null, land: 0 }, stand: { view: 'rocky', regime: 'ice', land: 0 } },
        { cls: 'moon', earth: false, space: null, stand: null },
      ]),
    ).toEqual([
      { kind: 'rockySpace', regime: 'temperate' },
      { kind: 'rockyStand', regime: 'temperate', land: 5 },
      { kind: 'rockySpace', regime: 'thin' },
      { kind: 'rockyStand', regime: 'thin', land: 0 },
      { kind: 'compact', view: 'gas_giant' },
      { kind: 'rockyStand', regime: 'gas', land: 0 },
      { kind: 'rockyStand', regime: 'ice', land: 0 },
      { kind: 'sun' },
    ]);
  });

  it('does not prepare the from-space rocky look of a gas giant (it is drawn by the gas giant shader from space)', () => {
    const plan = prewarmPlan([{ cls: 'planet', earth: false, space: { view: 'gas_giant', regime: null, land: 0 }, stand: { view: 'rocky', regime: 'gas', land: 0 } }]);
    expect(plan.some((p) => p.kind === 'rockySpace')).toBe(false);
  });

  it('returns nothing for an empty world', () => {
    expect(prewarmPlan([])).toEqual([]);
  });
});

// 宇宙から天体に寄ったときの背景（ユーザーの指摘 2026-12-19「マウスホイールで近づいていると突然、背後のほかの天体の表示がおかしくなる」）：
// 近接描画の背景のキューブマップ（0.18〜0.35°/画素）に焼いたほかの天体が、画面で数画素の四角に引き伸ばされ、光のにじみで四角い光になった。
// 望遠鏡のとき（ADR 0092）と同じく、宇宙から見るときはいつも背景をふだんの描画（画面の解像度）にして天体だけを重ねる
describe('closeOverlayWanted', () => {
  it('宇宙から見る惑星は望遠鏡でなくても重ねる', () => {
    expect(closeOverlayWanted({ standing: false, kind: 'rocky', capture: false })).toBe(true);
    expect(closeOverlayWanted({ standing: false, kind: 'gas_giant', capture: false })).toBe(true);
  });
  it('地表に立つとき・恒星の近接描画・書き出しはキューブマップの背景のまま', () => {
    expect(closeOverlayWanted({ standing: true, kind: 'rocky', capture: false })).toBe(false);
    expect(closeOverlayWanted({ standing: false, kind: 'sun', capture: false })).toBe(false);
    expect(closeOverlayWanted({ standing: false, kind: 'rocky', capture: true })).toBe(false);
  });
});
