// 外から見た雲の形：帯状のずれ・温帯低気圧の渦・雲頂の擬似法線（ADR 0027 V4 追記）
import { describe, expect, it } from 'vitest';
import {
  CYCLONE_EMPTY,
  CYCLONE_LAT_JITTER_RAD,
  CYCLONE_LAT_RAD,
  GLSL_CLOUD_WEATHER,
  CYCLONE_SPIRAL_B,
  ZONAL_SHEAR,
  cycloneCenter,
  cycloneTwist,
  spiralArm,
  stormField,
  fromLonLat,
  lonLat,
  tangentGradient,
  zonalShearAngle,
  type V3,
} from '../src/render/rocky/cloudWeather';

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const deg = Math.PI / 180;

describe('帯状のずれ', () => {
  it('赤道で 0、緯度 15° で最大（貿易風と偏西風の帯の境で模様が引き伸ばされる）', () => {
    expect(zonalShearAngle(0)).toBeCloseTo(0, 12);
    expect(zonalShearAngle(15 * deg)).toBeCloseTo(ZONAL_SHEAR, 12);
    expect(zonalShearAngle(-15 * deg)).toBeCloseTo(-ZONAL_SHEAR, 12);
  });
});

describe('温帯低気圧', () => {
  it('中心は緯度 ±(50 ± 8)°、その半球にある。およそ 25% の区画は低気圧なし', () => {
    let empty = 0;
    const N = 400;
    for (let k = -N / 2; k < N / 2; k++) {
      for (const hemi of [1, -1]) {
        const c = cycloneCenter(k, hemi, 0.37);
        const { lat } = lonLat(c.center);
        expect(Math.sign(lat)).toBe(hemi);
        expect(Math.abs(lat)).toBeGreaterThanOrEqual(CYCLONE_LAT_RAD - CYCLONE_LAT_JITTER_RAD - 1e-9);
        expect(Math.abs(lat)).toBeLessThanOrEqual(CYCLONE_LAT_RAD + CYCLONE_LAT_JITTER_RAD + 1e-9);
        if (c.strength === 0) empty++;
        else expect(c.strength).toBeGreaterThanOrEqual(0.55);
      }
    }
    expect(empty / (2 * N)).toBeGreaterThan(CYCLONE_EMPTY - 0.07);
    expect(empty / (2 * N)).toBeLessThan(CYCLONE_EMPTY + 0.07);
  });

  it('北半球は上から見て反時計回り、南半球は時計回り（読む位置は逆に回る）', () => {
    for (const hemi of [1, -1]) {
      let checked = 0;
      for (let k = 0; k < 9 && checked < 3; k++) {
        const cy = cycloneCenter(k, hemi, 0.37);
        if (cy.strength === 0) continue;
        const { lon, lat } = lonLat(cy.center);
        // 中心から少し離れた点（半径の半分、東）
        const p = fromLonLat(lon + (0.5 * cy.radius) / Math.cos(lat), lat);
        const t = cycloneTwist(p, 0.37);
        expect(t.core).toBeGreaterThan(0.3);
        // 読む位置への回りの向き（外向きの軸 c のまわり）：北で負、南で正
        expect(Math.sign(dot(cy.center, cross(p, t.p)))).toBe(-hemi);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    }
  });

  it('赤道の点はねじれない', () => {
    const p = fromLonLat(1.0, 2 * deg);
    const t = cycloneTwist(p, 0.37);
    expect(t.core).toBeLessThan(1e-6);
    for (let i = 0; i < 3; i++) expect(t.p[i]).toBeCloseTo(p[i], 5);
  });
});

describe('渦巻きの腕と嵐の場（ADR 0105）', () => {
  it('らせんの腕：中へ向かうほど北半球は反時計回り、南半球は時計回りに巻く', () => {
    for (const hemi of [1, -1]) {
      const crest = (x: number) => -hemi * CYCLONE_SPIRAL_B * Math.log(x);
      for (const x of [0.3, 0.8, 1.5]) expect(spiralArm(crest(x), x, hemi, 1, CYCLONE_SPIRAL_B)).toBeCloseTo(1, 9);
      expect(Math.sign(crest(0.3) - crest(0.8))).toBe(hemi);
    }
  });

  it('台風は入れない：熱帯（緯度 18°）は雲の量も読む位置も変わらない', () => {
    for (let lon = 0; lon < 6.28; lon += 0.2) {
      for (const lat of [18, -18, 1]) {
        const p = fromLonLat(lon, lat * deg);
        const f = stormField(p, 0.37);
        // 温帯低気圧の裾がわずかに届くだけ
        expect(Math.abs(f.boost)).toBeLessThan(0.02);
        for (let i = 0; i < 3; i++) expect(f.p[i]).toBeCloseTo(p[i], 2);
      }
    }
  });
});

describe('雲頂の擬似法線の勾配', () => {
  it('画面の微分から接平面の勾配を戻す（斜めの基底でも）。退化なら 0', () => {
    const n: V3 = [0, 0, 1];
    const dnx: V3 = [0.01, 0.002, 0];
    const dny: V3 = [0.003, 0.012, 0];
    const G: V3 = [3, -7, 0];
    const gr = tangentGradient(dnx, dny, dot(G, dnx), dot(G, dny));
    for (let i = 0; i < 3; i++) expect(gr[i]).toBeCloseTo(G[i], 9);
    expect(dot(gr, n)).toBeCloseTo(0, 12);
    // 惑星に近づいて画素の角が小さくても（1e-6）解ける
    const s = 1e-4;
    const gs = tangentGradient([dnx[0] * s, dnx[1] * s, 0], [dny[0] * s, dny[1] * s, 0], dot(G, dnx) * s, dot(G, dny) * s);
    for (let i = 0; i < 3; i++) expect(gs[i]).toBeCloseTo(G[i], 6);
    expect(tangentGradient(dnx, dnx, 1, 1)).toEqual([0, 0, 0]);
  });
});

describe('GLSL', () => {
  it('TypeScript と同じ定数を使う', () => {
    expect(GLSL_CLOUD_WEATHER).toContain(ZONAL_SHEAR.toFixed(8));
    expect(GLSL_CLOUD_WEATHER).toContain(CYCLONE_LAT_RAD.toFixed(8));
    expect(GLSL_CLOUD_WEATHER).toContain('cwTangentGradient');
    expect(GLSL_CLOUD_WEATHER).toContain('cwStorms');
  });
});
