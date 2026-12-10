import { describe, expect, it } from 'vitest';
import { DEFAULT_STAND_SITE, STAND_SITE_RANGES, clampStandSite, parseStandSite } from '../src/world/standSite';
import { rockyEyeHeight, rockyStandPose, ROCKY_EYE_M, ROCKY_STAND_LAT_DEG } from '../src/render/sandbox/closeRouting';
import { standSiteBody } from '../src/render/rocky/cloudAmount';
import { parseScene } from '../src/world/scene';
import { decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { KM } from '../src/world/units';

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('立つ地点（緯度・経度・高度）', () => {
  it('既定は北緯 35°・経度 0・高さ 50 m（これまでの固定の地点と同じ）', () => {
    expect(DEFAULT_STAND_SITE).toEqual({ latDeg: ROCKY_STAND_LAT_DEG, lonDeg: 0, altitudeM: ROCKY_EYE_M });
  });
  it('範囲に収める：緯度は ±90、経度は −180〜180 に回す、高度は 10 m〜30 km', () => {
    expect(clampStandSite({ latDeg: 120, lonDeg: 200, altitudeM: 1 })).toEqual({ latDeg: 90, lonDeg: -160, altitudeM: STAND_SITE_RANGES.altitudeM[0] });
    expect(clampStandSite({ latDeg: -95, lonDeg: -190, altitudeM: 1e9 })).toEqual({ latDeg: -90, lonDeg: 170, altitudeM: STAND_SITE_RANGES.altitudeM[1] });
    expect(clampStandSite({ latDeg: 10, lonDeg: 180, altitudeM: 100 }).lonDeg).toBe(180);
  });
  it('読み込み：壊れた値は既定に、ない項目も既定に', () => {
    expect(parseStandSite({ latDeg: 'x', lonDeg: 139.7, altitudeM: 3776 })).toEqual({ latDeg: 35, lonDeg: 139.7, altitudeM: 3776 });
    expect(parseStandSite(null)).toBeUndefined();
  });
});

describe('地点の姿勢（経度は自転角に足す）', () => {
  it('経度 λ の上向きは、経度 0 で自転角を λ 進めたものと同じ', () => {
    const spin = 1.234;
    for (const lon of [-120, 0, 45, 139.7]) {
      const a = rockyStandPose(23.44, spin, 35, 1, 0, lon);
      const b = rockyStandPose(23.44, spin + (lon * Math.PI) / 180, 35, 1, 0);
      for (let i = 0; i < 3; i++) expect(a.up[i]).toBeCloseTo(b.up[i], 12);
    }
  });
  it('体固定の向き（雲の地点）は自転 0・傾き 0 の上向きと同じ', () => {
    for (const [lat, lon] of [[35, 0], [-20, 100], [60, -45]]) {
      const p = rockyStandPose(0, 0, lat, 1, 0, lon);
      const q = standSiteBody(lat, lon);
      expect(dot(p.up, q)).toBeCloseTo(1, 12);
    }
  });
  it('東は経度が増える向き（緯度を保って経度を少し進めた点の向き）', () => {
    const a = rockyStandPose(0, 0, 30, 1, 0, 10);
    const b = rockyStandPose(0, 0, 30, 1, 0, 10.01);
    const d = [b.up[0] - a.up[0], b.up[1] - a.up[1], b.up[2] - a.up[2]];
    expect(dot(d, a.east)).toBeGreaterThan(0.99 * Math.hypot(...d));
  });
  it('目の高さは高度 / 半径', () => {
    const d = { radius: 6371 * KM } as Parameters<typeof rockyEyeHeight>[0];
    expect(rockyEyeHeight(d)).toBeCloseTo(50 / 6.371e6, 15);
    expect(rockyEyeHeight(d, 3776)).toBeCloseTo(3776 / 6.371e6, 15);
  });
});

describe('シーンに地点を書く', () => {
  const raw = {
    format: 'astrosandbox-scene',
    version: 1,
    gravity: { onePN: false },
    bodies: [
      { id: 1, class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      { id: 2, class: 'planet', mass: 3e-6, radius: 0.00915, position: [215, 0, 0], velocity: [0, 0, 0.068] },
    ],
    standOn: 2,
    site: { latDeg: -33.9, lonDeg: 18.4, altitudeM: 1085 },
  };
  it('JSON と共有コードで残る', () => {
    const doc = parseScene(raw)!;
    expect(doc.site).toEqual({ latDeg: -33.9, lonDeg: 18.4, altitudeM: 1085 });
    const back = decodeSceneCode(encodeSceneCode(doc))!;
    expect(back.site).toEqual(doc.site);
    expect(back.standOn).toBe(2);
  });
  it('書かなければ undefined（既定の地点）', () => {
    const { site: _s, ...rest } = raw;
    expect(parseScene(rest)!.site).toBeUndefined();
  });
});
