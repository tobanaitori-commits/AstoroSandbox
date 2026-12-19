// 光球に立つ緯度で景色を変える（ADR 0083）：活動帯・極冠フィラメント・極のコロナホール
import { describe, expect, it } from 'vitest';
import { SOLAR_ZONE_BOUNDS, SOLAR_ZONE_JUMPS, solarSurfaceZone, solarZoneKey } from '../src/physics/solarSurfaceZones';

describe('活動帯（黒点・活動領域）', () => {
  it('緯度 15° 前後でいちばん強い', () => {
    expect(solarSurfaceZone(15).active).toBeCloseTo(1, 5);
    expect(solarSurfaceZone(-15).active).toBeCloseTo(1, 5);
  });
  it('赤道のすぐそばと 40° より高い所には黒点がない', () => {
    expect(solarSurfaceZone(0).active).toBe(0);
    expect(solarSurfaceZone(2).active).toBe(0);
    expect(solarSurfaceZone(42).active).toBe(0);
    expect(solarSurfaceZone(75).active).toBe(0);
  });
  it('南北で対称', () => {
    for (const lat of [5, 12, 28, 33, 55, 61, 80]) {
      const n = solarSurfaceZone(lat);
      const s = solarSurfaceZone(-lat);
      expect(s).toEqual(n);
    }
  });
});

describe('極冠フィラメント', () => {
  it('60° 前後に出て、活動帯や極には出ない', () => {
    expect(solarSurfaceZone(60).polarCrown).toBeCloseTo(1, 5);
    expect(solarSurfaceZone(20).polarCrown).toBe(0);
    expect(solarSurfaceZone(85).polarCrown).toBe(0);
  });
});

describe('極のコロナホール', () => {
  it('高緯度ほど強く、70° より上でほぼ 1', () => {
    expect(solarSurfaceZone(30).polarHole).toBe(0);
    expect(solarSurfaceZone(75).polarHole).toBeGreaterThan(0.9);
    expect(solarSurfaceZone(90).polarHole).toBe(1);
    expect(solarSurfaceZone(68).polarHole).toBeLessThan(solarSurfaceZone(72).polarHole);
  });
  it('コロナホールではスピキュールが高く伸びる（1 倍〜1.4 倍）', () => {
    expect(solarSurfaceZone(10).spiculeHeight).toBe(1);
    expect(solarSurfaceZone(90).spiculeHeight).toBeCloseTo(1.4, 5);
  });
  it('静穏型プロミネンスはコロナホールの中では消える', () => {
    expect(solarSurfaceZone(30).quiescent).toBe(1);
    expect(solarSurfaceZone(88).quiescent).toBeLessThan(0.1);
  });
});

describe('帯の名前', () => {
  it('緯度ごとにいちばん効いている帯', () => {
    expect(solarZoneKey(0)).toBe('equator');
    expect(solarZoneKey(15)).toBe('active');
    expect(solarZoneKey(-20)).toBe('active');
    expect(solarZoneKey(45)).toBe('quiet');
    expect(solarZoneKey(-60)).toBe('crown');
    expect(solarZoneKey(85)).toBe('hole');
  });
  it('帯へ移るボタンの緯度は、その帯の名前になる', () => {
    for (const j of SOLAR_ZONE_JUMPS) expect(solarZoneKey(j.latDeg)).toBe(j.key);
  });
});

describe('境界', () => {
  it('境界の値は単調に並ぶ', () => {
    const b = SOLAR_ZONE_BOUNDS;
    expect(b.activeLow[0]).toBeLessThan(b.activeLow[1]);
    expect(b.activeLow[1]).toBeLessThan(b.activeHigh[0]);
    expect(b.activeHigh[0]).toBeLessThan(b.activeHigh[1]);
    expect(b.hole[0]).toBeLessThan(b.hole[1]);
  });
  it('緯度が数値でなければすべて 0（景色を変えない）', () => {
    const z = solarSurfaceZone(Number.NaN);
    expect(z.active).toBe(0);
    expect(z.polarCrown).toBe(0);
    expect(z.polarHole).toBe(0);
    expect(z.quiescent).toBe(1);
    expect(z.spiculeHeight).toBe(1);
  });
});
