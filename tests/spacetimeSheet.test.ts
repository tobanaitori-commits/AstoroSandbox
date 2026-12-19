import { describe, expect, it } from 'vitest';
import {
  CRITICAL_IMPACT_RS,
  MULTI_WELL_DEPTH_RATIO,
  chooseCurvatureMode,
  computeLightRayBundle,
  flammDepression,
  flammTimeRate,
  flammZ,
  multiBodyWellSample,
  prepareMultiWellField,
} from '../src/physics/spacetimeSheet';

describe('フラム放物面（Flamm 1916; MTW §23.8）と固有時比 dτ/dt', () => {
  it('flammZ(r, rs) = 2√(rs(r − rs)) は地平面で 0、単調増加し傾きが外へ緩やかになる', () => {
    expect(flammZ(1, 1)).toBe(0);
    expect(flammZ(0.5, 1)).toBe(0);
    expect(flammZ(2, 1)).toBeCloseTo(2, 12);
    expect(flammZ(10, 1)).toBeCloseTo(6, 12);
    expect(flammZ(10, 2)).toBeCloseTo(2 * Math.sqrt(16), 12);
  });

  it('BH（starRadiusRs = 0）：flammDepression は rMax で 0、内側ほど負に深く、dτ/dt = √(1 − R_s/r)', () => {
    const rMax = 25;
    expect(flammDepression(rMax, 1, rMax)).toBeCloseTo(0, 12);
    expect(flammDepression(10, 1, rMax)).toBeLessThan(flammDepression(20, 1, rMax));
    expect(flammDepression(1, 1, rMax)).toBeCloseTo(-2 * Math.sqrt(24), 12);

    expect(flammTimeRate(1, 1)).toBe(0);
    expect(flammTimeRate(4, 1)).toBeCloseTo(Math.sqrt(0.75), 12);
  });

  it('中性子星：表面 r = R★ で C⁰ 値・C¹ 傾きが連続接続され、極限（1.06 R_s）ほど喉が深い', () => {
    const rMax = 25;
    const starRs = 1.6;
    const eps = 1e-6;
    const yOut = flammDepression(starRs + eps, 1, rMax, starRs);
    const yIn = flammDepression(starRs - eps, 1, rMax, starRs);
    expect(Math.abs(yOut - yIn)).toBeLessThan(1e-5);

    // 片側微分の連続性（C¹）を確認
    const dOut = (flammDepression(starRs + 2 * eps, 1, rMax, starRs) - yOut) / eps;
    const dIn = (flammDepression(starRs, 1, rMax, starRs) - yIn) / eps;
    expect(dIn).toBeCloseTo(dOut, 3);

    // 極限の 1.06 R_s の方が通常 2.5 R_s より井戸が深く、時間の進みも遅い
    expect(flammDepression(0, 1, rMax, 1.06)).toBeLessThan(flammDepression(0, 1, rMax, 2.5));
    expect(flammTimeRate(0, 1, 1.06)).toBeLessThan(flammTimeRate(0, 1, 2.5));
    expect(flammTimeRate(1.6, 1, 1.6)).toBeCloseTo(Math.sqrt(1 - 1 / 1.6), 12);
  });
});

describe('多体重力井戸と可視化モード選択', () => {
  it('単体 BH/NS・厳密描画中は exact_flamm、複数天体・弱場天体は multi_potential', () => {
    expect(chooseCurvatureMode([{ id: 1, cls: 'black_hole' }], null)).toBe('exact_flamm');
    expect(chooseCurvatureMode([{ id: 1, cls: 'neutron_star' }], null)).toBe('exact_flamm');
    expect(chooseCurvatureMode([{ id: 1, cls: 'planet' }], null)).toBe('multi_potential');
    expect(
      chooseCurvatureMode(
        [
          { id: 1, cls: 'black_hole' },
          { id: 2, cls: 'black_hole' },
        ],
        null,
      ),
    ).toBe('multi_potential');
    expect(
      chooseCurvatureMode(
        [
          { id: 1, cls: 'black_hole' },
          { id: 2, cls: 'planet' },
        ],
        1,
      ),
    ).toBe('exact_flamm');
  });

  it('対称な連星では左右の井戸が同じ深さになり、外縁 rMax では 0 付近に収まる', () => {
    const bodies = [
      { x: -5, y: 0, z: 0, rs: 0.4, radius: 0.4 },
      { x: 5, y: 0, z: 0, rs: 0.4, radius: 0.4 },
    ];
    const left = multiBodyWellSample(-5, 0, bodies, 25);
    const right = multiBodyWellSample(5, 0, bodies, 25);
    const mid = multiBodyWellSample(0, 0, bodies, 25);
    const rim = multiBodyWellSample(25, 0, bodies, 25);

    expect(left.dy).toBeCloseTo(right.dy, 12);
    expect(left.dy).toBeLessThan(mid.dy);
    expect(mid.dy).toBeLessThan(rim.dy);
    expect(Math.abs(rim.dy)).toBeLessThan(0.1);
  });

  it('地球注視時：視野外の太陽に潰されず、地球がしっかり深い井戸を作る', () => {
    const bodies = [
      // 遠方の太陽（シート半径 0.06 R☉ のはるか外）
      { x: 215, y: 0, z: 0, rs: 4.24e-6, radius: 1.0 },
      // 原点にある地球と近くの月
      { x: 0, y: 0, z: 0, rs: 1.27e-11, radius: 0.00916 },
      { x: 0.55, y: 0, z: 0, rs: 1.56e-13, radius: 0.0025 },
    ];
    const rMax = 0.8;
    const field = prepareMultiWellField(bodies, rMax);
    expect(field.strongField).toBe(false);
    // 太陽が視野外のため除外され、地球・月の 2 天体だけでスケールする
    expect(field.bodies.length).toBe(2);

    const atEarth = multiBodyWellSample(0, 0, bodies, rMax);
    const atMoon = multiBodyWellSample(0.55, 0, bodies, rMax);
    const atRim = multiBodyWellSample(0, rMax, bodies, rMax);

    expect(atEarth.dy).toBeLessThan(-0.7 * MULTI_WELL_DEPTH_RATIO * rMax);
    expect(atEarth.dy).toBeLessThan(atMoon.dy);
    expect(atEarth.colorT).toBeGreaterThan(0.65);
    expect(atMoon.dy).toBeLessThan(-0.15 * rMax);
    expect(Math.abs(atRim.dy)).toBeLessThan(0.05 * rMax);
  });

  it('太陽系全体（rMax = 1400）：太陽だけでなく木星・地球の位置でも局所的なくぼみが見える', () => {
    const bodies = [
      { x: 0, y: 0, z: 0, rs: 4.24e-6, radius: 1.0 },
      { x: 215, y: 0, z: 0, rs: 1.27e-11, radius: 0.00916 },
      { x: 1118, y: 0, z: 0, rs: 4.05e-9, radius: 0.1027 },
    ];
    const rMax = 1400;
    const sun = multiBodyWellSample(0, 0, bodies, rMax);
    const jup = multiBodyWellSample(1118, 0, bodies, rMax);
    const jupSide = multiBodyWellSample(1118, 90, bodies, rMax);
    const earth = multiBodyWellSample(215, 0, bodies, rMax);
    const earthSide = multiBodyWellSample(215, 60, bodies, rMax);

    expect(sun.dy).toBeLessThan(earth.dy);
    expect(jup.dy).toBeLessThan(jupSide.dy - 5);
    expect(earth.dy).toBeLessThan(earthSide.dy - 1);
  });

  it('強重力連星（strongField = true）では質量比の圧縮を行わず線形比を保つ', () => {
    const bodies = [
      { x: -3, y: 0, z: 0, rs: 1.0, radius: 1.0 },
      { x: 3, y: 0, z: 0, rs: 0.5, radius: 0.5 },
    ];
    const field = prepareMultiWellField(bodies, 20);
    expect(field.strongField).toBe(true);
    expect(field.bodies[0]!.weight).toBeCloseTo(1.0, 12);
    expect(field.bodies[1]!.weight).toBeCloseTo(0.5, 12);
  });
});

describe('3D 光線軌跡バンドル（PG 座標 RK4）', () => {
  it('b < b_c は捕獲、b = 1.02 b_c は光子球かすめ、b > 1.4 b_c は原点側へ曲がって脱出する', () => {
    const rays = computeLightRayBundle({
      starRadiusRs: 0,
      rMaxRs: 26,
      impactRatios: [0.55, 1.02, 1.6, 2.5, -2.5],
    });
    expect(rays.length).toBe(5);
    const [cap, graze, esc16, escPos25, escNeg25] = rays;

    expect(cap!.fate).toBe('captured');
    expect(graze!.fate).toBe('grazing');
    expect(esc16!.fate).toBe('escaped');
    expect(escPos25!.fate).toBe('escaped');
    expect(escNeg25!.fate).toBe('escaped');

    // z0 > 0 で入射した脱出光線は重力で原点側（−z 側）へ曲がる
    const last16Z = esc16!.points[3 * (esc16!.count - 1) + 1]!;
    expect(last16Z).toBeLessThan(esc16!.impactRs);

    // +2.5 b_c と -2.5 b_c は厳密に対称
    const lastPos25Z = escPos25!.points[3 * (escPos25!.count - 1) + 1]!;
    const lastNeg25Z = escNeg25!.points[3 * (escNeg25!.count - 1) + 1]!;
    expect(lastNeg25Z).toBeCloseTo(-lastPos25Z, 4);

    // b = 2.5 b_c ≈ 6.5 R_s の有限区間屈曲角（弱場アインシュタイン角 2 R_s / b ≈ 0.308 rad 程度）
    const n = escNeg25!.count;
    const dx = escNeg25!.points[3 * (n - 1)]! - escNeg25!.points[3 * (n - 2)]!;
    const dz = escNeg25!.points[3 * (n - 1) + 1]! - escNeg25!.points[3 * (n - 2) + 1]!;
    const angle = Math.atan2(dz, dx);
    expect(angle).toBeGreaterThan((2 / Math.abs(escNeg25!.impactRs)) * 0.85);
    expect(Math.abs(escNeg25!.impactRs)).toBeCloseTo(2.5 * CRITICAL_IMPACT_RS, 8);
  });
});
