// 太陽の表面に固定したプロミネンスと黒点の目録（ADR 0083）
import { describe, expect, it } from 'vitest';
import { PROMINENCES, SURFACE_CATALOG, buildSurfaceCatalog, eastNorthAt, type Vec3 } from '../src/render/sun/sunLayout';

const latOf = (d: Vec3) => (Math.asin(d[1]) * 180) / Math.PI;
const fromLatLon = (latDeg: number, lonDeg: number): Vec3 => {
  const la = (latDeg * Math.PI) / 180;
  const lo = (lonDeg * Math.PI) / 180;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
};
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));

describe('固定の景色（立つ地点のないとき、sun-showcase）', () => {
  it('活動領域のプロミネンスは静穏型より低い', () => {
    const maxActive = Math.max(...PROMINENCES.filter((p) => p.kind === 'active').map((p) => p.height));
    const minQuiet = Math.min(...PROMINENCES.filter((p) => p.kind === 'quiescent').map((p) => p.height));
    expect(maxActive).toBeLessThan(minQuiet);
  });
});

describe('表面の目録', () => {
  const { arches, spots } = SURFACE_CATALOG;
  it('同じ種なら同じ目録（決定的）', () => {
    expect(buildSurfaceCatalog()).toEqual(SURFACE_CATALOG);
  });
  it('活動領域のプロミネンスと黒点は活動帯（±5〜35°）だけ', () => {
    for (const a of arches.filter((x) => x.kind === 'active')) {
      expect(Math.abs(latOf(a.dir))).toBeGreaterThan(4);
      expect(Math.abs(latOf(a.dir))).toBeLessThan(35);
    }
    for (const s of spots) {
      expect(Math.abs(latOf(s.dir))).toBeGreaterThan(4);
      expect(Math.abs(latOf(s.dir))).toBeLessThan(35);
    }
  });
  it('極冠フィラメントは ±60° 前後、静穏型は極のコロナホールの外', () => {
    const crown = arches.filter((x) => x.kind === 'crown');
    expect(crown.length).toBeGreaterThan(40);
    for (const a of crown) expect(Math.abs(Math.abs(latOf(a.dir)) - 60)).toBeLessThan(2);
    for (const a of arches.filter((x) => x.kind === 'quiescent')) expect(Math.abs(latOf(a.dir))).toBeLessThanOrEqual(60.001);
  });
  it('活動帯や極冠の帯に立てば、たいてい地平線の近くにプロミネンスがある', () => {
    for (const lat of [15, -18, 60, -60]) {
      let hit = 0;
      for (let lon = 0; lon < 360; lon += 10) {
        const site = fromLatLon(lat, lon);
        if (arches.some((a) => angle(a.dir, site) < 0.3)) hit++;
      }
      expect(hit / 36).toBeGreaterThan(0.8);
    }
  });
  it('極（85°）の近くにはプロミネンスがない', () => {
    for (let lon = 0; lon < 360; lon += 30) {
      const site = fromLatLon(85, lon);
      expect(arches.some((a) => angle(a.dir, site) < 0.25)).toBe(false);
    }
  });
});

describe('東と北', () => {
  it('赤道・経度 0 では東が +x、北が +y', () => {
    const { east, north } = eastNorthAt([0, 0, 1]);
    expect(east[0]).toBeCloseTo(1);
    expect(north[1]).toBeCloseTo(1);
  });
});
