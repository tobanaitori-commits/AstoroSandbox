// 大陸の西岸沖の層積雲（ADR 0107）
import { describe, expect, it } from 'vitest';
import { GLSL_STRATOCUMULUS, SC_DECKS, stratocumulusDeck } from '../src/render/rocky/stratocumulus';

describe('西岸沖の層積雲の海域', () => {
  it('ペルー・チリ沖、カリフォルニア沖、ナミビア・アンゴラ沖の中心で濃い', () => {
    expect(stratocumulusDeck(-18, -86)).toBeGreaterThan(0.8);
    expect(stratocumulusDeck(27, -128)).toBeGreaterThan(0.7);
    expect(stratocumulusDeck(-17, 2)).toBeGreaterThan(0.8);
  });
  it('カナリア沖・西オーストラリア沖は弱め', () => {
    const c = stratocumulusDeck(24, -24);
    expect(c).toBeGreaterThan(0.3);
    expect(c).toBeLessThan(0.8);
    expect(stratocumulusDeck(-28, 104)).toBeGreaterThan(0.3);
  });
  it('太平洋の真ん中・赤道の大西洋・北大西洋・日本付近には無い', () => {
    expect(stratocumulusDeck(0, -150)).toBeLessThan(0.05);
    expect(stratocumulusDeck(0, -30)).toBeLessThan(0.1);
    expect(stratocumulusDeck(50, -40)).toBeLessThan(0.05);
    expect(stratocumulusDeck(35, 140)).toBeLessThan(0.05);
  });
  it('経度 ±180° をまたいでもつながる（値は 0〜1）', () => {
    for (let lon = -180; lon <= 180; lon += 15) {
      for (let lat = -80; lat <= 80; lat += 10) {
        const v = stratocumulusDeck(lat, lon);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(stratocumulusDeck(10, 180)).toBeCloseTo(stratocumulusDeck(10, -180), 12);
  });
  it('GLSL は同じ海域の表を使う', () => {
    for (const d of SC_DECKS) expect(GLSL_STRATOCUMULUS).toContain(d.lonDeg.toFixed(1));
    expect(GLSL_STRATOCUMULUS).toContain('float scDeck(vec3 q)');
  });
});
