import { describe, expect, it } from 'vitest';
import constellations from '../src/data/constellations.json';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';

// 星座の名前の位置（HYG v4.1 から scripts/buildConstellations.ts で作った J2000 赤道座標の単位ベクトル）
describe('constellation label positions', () => {
  const rows = constellations as [string, number, number, number][];
  it('has all 88 IAU constellations, each a unit vector', () => {
    expect(rows).toHaveLength(88);
    expect(new Set(rows.map((r) => r[0])).size).toBe(88);
    for (const [, x, y, z] of rows) expect(Math.hypot(x, y, z)).toBeCloseTo(1, 3);
  });
  it('places Ursa Minor near the north pole and Octans near the south pole', () => {
    const umi = rows.find((r) => r[0] === 'UMi')!;
    const oct = rows.find((r) => r[0] === 'Oct')!;
    expect(umi[3]).toBeGreaterThan(0.9);
    expect(oct[3]).toBeLessThan(-0.9);
  });
  it('has a name for every constellation in both languages', () => {
    const jc = (ja as unknown as { constellations: Record<string, string> }).constellations;
    const ec = (en as unknown as { constellations: Record<string, string> }).constellations;
    for (const [abbr] of rows) {
      expect(jc[abbr], abbr).toBeTruthy();
      expect(ec[abbr], abbr).toBeTruthy();
    }
  });
});
