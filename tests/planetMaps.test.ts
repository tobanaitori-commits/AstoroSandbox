// 惑星の地図（ADR 0050）：火星（USGS Viking MDIM 2.1 のカラー）・木星（Cassini PIA07782）・土星（Cassini PIA06193 の緯度ごとの色）
import { describe, expect, it } from 'vitest';
import { SATURN_BANDS } from '../src/data/saturnBands';
import { closeViewParams, knownMoonOf, planetMapOf } from '../src/render/sandbox/closeRouting';
import { SKY_BODY_MAX, SKY_BODY_MIN_RAD, selectSkyBodies, skyBodyLook, skyBodyMinRad } from '../src/render/sandbox/skyBodies';
import { saturnBandAt } from '../src/render/rocky/planetMapTexture';
import { clampSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { EARTH_MASS, KM } from '../src/world/units';

const planet = (name: string, earthMasses: number, rKm: number, extra: Partial<BodySpec> = {}) =>
  clampSpec({
    id: 9,
    name,
    class: 'planet',
    mass: earthMasses * EARTH_MASS,
    radius: rKm * KM,
    flattening: 0,
    rotationHours: 10,
    ring: 0,
    obliquityDeg: 0,
    spinPhaseDeg: 0,
    poleLonDeg: 90,
    ...extra,
  } as BodySpec);

describe('地図を貼る天体（質量・赤道半径が ±5%）', () => {
  it('火星・木星・土星を見分ける。違えば null', () => {
    const mars = planet('Mars', 0.107448, 3389.5);
    const jup = planet('Jupiter', 317.83, 71492, { flattening: 0.06487 });
    const sat = planet('Saturn', 95.18, 60268, { flattening: 0.09796, ring: 1 });
    expect(planetMapOf(mars, deriveBody(mars))).toBe('mars');
    expect(planetMapOf(jup, deriveBody(jup))).toBe('jupiter');
    expect(planetMapOf(sat, deriveBody(sat))).toBe('saturn');
    const big = planet('X', 0.107448 * 1.2, 3389.5);
    expect(planetMapOf(big, deriveBody(big))).toBeNull();
    const earth = planet('Earth', 1, 6371);
    expect(planetMapOf(earth, deriveBody(earth))).toBeNull();
  });

  it('ガリレオ衛星を質量と半径で見分ける（ADR 0051）', () => {
    const io = planet('Io', 0.014956, 1821.5);
    const cal = planet('Callisto', 0.018015, 2410.3);
    expect(knownMoonOf(io, deriveBody(io))).toBe('io');
    expect(knownMoonOf(cal, deriveBody(cal))).toBe('callisto');
    const moon = planet('Moon', 0.0123, 1737.4);
    expect(knownMoonOf(moon, deriveBody(moon))).toBeNull();
    expect(closeViewParams(io, deriveBody(io), 0, { insolation: 0.04, starTeffK: 5772 }).known).toBe('io');
  });

  it('近接描画の値に map が乗る', () => {
    const jup = planet('Jupiter', 317.83, 71492, { flattening: 0.06487 });
    expect(closeViewParams(jup, deriveBody(jup), 0).map).toBe('jupiter');
    const mars = planet('Mars', 0.107448, 3389.5);
    expect(closeViewParams(mars, deriveBody(mars), 0, { insolation: 0.43, starTeffK: 5772 }).map).toBe('mars');
  });

  it('空の円盤の見え方：地図のある惑星はその見え方', () => {
    expect(skyBodyLook('rocky', 'thin', false, false, 'mars').mode).toBe('mars');
    expect(skyBodyLook('gas_giant', null, false, false, 'jupiter').mode).toBe('jupiter');
    expect(skyBodyLook('gas_giant', null, false, false, 'saturn').mode).toBe('saturn');
    expect(skyBodyLook('gas_giant', null, false, false, null).mode).toBe('lambert');
  });
});

describe('望遠鏡で円盤になる大きさ', () => {
  it('肉眼の画素（約 0.08°）では今の閾値、望遠鏡では画素の 1.5 倍', () => {
    expect(skyBodyMinRad(1.3e-3)).toBe(SKY_BODY_MIN_RAD);
    expect(skyBodyMinRad(1e-5)).toBeCloseTo(1.5e-5, 12);
  });

  it('木星（半径 22″ ≈ 1.07e-4 rad）は望遠鏡の閾値なら円盤に選ばれる', () => {
    const d = 4.2; // 適当な単位：半径 / 距離 = 1.07e-4
    const list = [{ id: 1, pos: [d, 0, 0] as [number, number, number], radius: d * 1.07e-4 }];
    expect(selectSkyBodies([0, 0, 0], list, new Set())).toHaveLength(0);
    expect(selectSkyBodies([0, 0, 0], list, new Set(), skyBodyMinRad(1e-5))).toHaveLength(1);
  });
});

describe('土星の緯度ごとの色', () => {
  it('180 個（1° ごと）で、円盤の平均の輝度が 1', () => {
    expect(SATURN_BANDS).toHaveLength(180);
    let s = 0;
    let w = 0;
    SATURN_BANDS.forEach((c, i) => {
      const lat = ((-89.5 + i) * Math.PI) / 180;
      s += (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) * Math.cos(lat);
      w += Math.cos(lat);
    });
    expect(s / w).toBeCloseTo(1, 3);
  });

  it('黄色みがかる（赤 > 青）、極は赤道より暗い', () => {
    const eq = saturnBandAt(0);
    const pole = saturnBandAt(-85);
    expect(eq[0]).toBeGreaterThan(eq[2]);
    expect(0.2126 * pole[0] + 0.7152 * pole[1] + 0.0722 * pole[2]).toBeLessThan(0.2126 * eq[0] + 0.7152 * eq[1] + 0.0722 * eq[2]);
  });

  it('緯度の間は線形に補間、端は両端の値', () => {
    const a = saturnBandAt(-89.5);
    expect(saturnBandAt(-90)).toEqual(a);
    const m = saturnBandAt(-89);
    const b = SATURN_BANDS[1];
    expect(m[0]).toBeCloseTo((a[0] + b[0]) / 2, 9);
  });

  it('視野の中の天体を先に選ぶ：大きい天体が 4 つ以上あっても、望遠鏡で向けた火星は落とさない', () => {
    const at = (id: number, dir: [number, number, number], d: number, r: number) => ({ id, pos: [dir[0] * d, dir[1] * d, dir[2] * d] as [number, number, number], radius: r });
    const list = [
      at(1, [1, 0, 0], 100, 5),
      at(2, [0, 1, 0], 100, 4),
      at(3, [0, 0, 1], 100, 3),
      at(4, [-1, 0, 0], 100, 2),
      at(5, [0, 0, -1], 100, 0.5),
    ];
    // 視野を指定しなければ大きい順で 5 番目は落ちる
    expect(selectSkyBodies([0, 0, 0], list, new Set(), 1e-3).map((c) => c.id)).not.toContain(5);
    // 視野（−z の向き、半角 0.01 rad）の中の天体は必ず入る
    const s = selectSkyBodies([0, 0, 0], list, new Set(), 1e-3, { dir: [0, 0, -1], halfAngle: 0.01 });
    expect(s.map((c) => c.id)).toContain(5);
    expect(s).toHaveLength(SKY_BODY_MAX);
  });
});

