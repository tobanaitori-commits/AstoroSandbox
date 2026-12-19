// 星座線（ADR 0084）：d3-celestial の線を J2000 赤道座標の単位ベクトルに。描くときは 2° 以下に刻む
import { describe, expect, it } from 'vitest';
import { CONSTELLATION_LINES_EQ, subdivideArc } from '../src/render/sandbox/constellationLines';

const dirOf = (raDeg: number, decDeg: number) => {
  const a = (raDeg * Math.PI) / 180;
  const d = (decDeg * Math.PI) / 180;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};
const ang = (a: readonly number[], b: readonly number[]) =>
  (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;

describe('星座線のデータ', () => {
  it('88 星座（へび座は頭と尾の 2 つ）', () => {
    expect(CONSTELLATION_LINES_EQ).toHaveLength(89);
  });
  it('点はすべて単位ベクトル', () => {
    for (const c of CONSTELLATION_LINES_EQ)
      for (const line of c.lines) for (const p of line) expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(1, 9);
  });
  it('オリオン座の線はベテルギウスとリゲルを通る', () => {
    const ori = CONSTELLATION_LINES_EQ.find((c) => c.abbr === 'Ori')!;
    const pts = ori.lines.flat();
    const betelgeuse = dirOf(88.793, 7.407);
    const rigel = dirOf(78.634, -8.202);
    expect(Math.min(...pts.map((p) => ang(p, betelgeuse)))).toBeLessThan(0.01);
    expect(Math.min(...pts.map((p) => ang(p, rigel)))).toBeLessThan(0.01);
  });
});

describe('大円の弧を刻む', () => {
  it('隣どうしは指定の角度以下、両端はそのまま', () => {
    const a = dirOf(0, 0);
    const b = dirOf(30, 20);
    const pts = subdivideArc(a, b, 2);
    expect(ang(pts[0], a)).toBeLessThan(1e-9);
    expect(ang(pts[pts.length - 1], b)).toBeLessThan(1e-6);
    for (let i = 1; i < pts.length; i++) expect(ang(pts[i - 1], pts[i])).toBeLessThanOrEqual(2.0001);
    // 途中の点も大円の上（a × b の法線と直交）
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (const p of pts) expect(Math.abs(p[0] * n[0] + p[1] * n[1] + p[2] * n[2])).toBeLessThan(1e-9);
  });
});
