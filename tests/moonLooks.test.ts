import { describe, expect, it } from 'vitest';
import satellites from '../src/data/ephem/satellites.json';
import { MOONS, meanLookAlbedo, moonByMassRadius } from '../src/render/sandbox/moonLooks';

const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('衛星ごとの見た目（ADR 0058）', () => {
  it('軌道のデータの衛星（ネレイドを除く）とガリレオ衛星を、質量と半径で見分ける', () => {
    for (const s of satellites as { key: string; gm: number; radiusKm: number }[]) {
      if (s.gm === 0) continue; // ネレイド：質量が不明
      expect(moonByMassRadius(s.gm / 398600.4418, s.radiusKm)?.id, s.key).toBe(s.key);
    }
    expect(moonByMassRadius(0.008037, 1560.8)?.id).toBe('europa');
    // 地球の月は月の地図で描くので、この表にはない
    expect(moonByMassRadius(0.0123, 1737.4)).toBeNull();
  });

  it('平均のアルベドが幾何アルベドとおおむね合う（満ちた円盤の平均が p になる p × 1.1/2）', () => {
    for (const m of MOONS) {
      const ratio = lum(meanLookAlbedo(m.look)) / (m.p * 0.55);
      expect(ratio, m.id).toBeGreaterThan(0.5);
      expect(ratio, m.id).toBeLessThan(1.6);
    }
  });

  it('アルベドは 0〜1、割合と強さは 0〜1', () => {
    for (const m of MOONS) {
      for (const c of [m.look.bright, m.look.dark, m.look.lineaeColor, m.look.capColor]) for (const v of c) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1);
      for (const v of [m.look.darkFrac, m.look.craters, m.look.rays, m.look.lineae, m.look.volcanic, m.look.twoTone, m.look.haze]) {
        expect(v, m.id).toBeGreaterThanOrEqual(0);
        expect(v, m.id).toBeLessThanOrEqual(1);
      }
    }
  });

  it('大気：タイタンだけ大気あり。ガリレオ衛星とトリトンは大気なし（実際の大気は 1 Pa 程度以下）', () => {
    for (const m of MOONS) expect(m.regime, m.id).toBe(m.id === 'titan' ? 'thin' : 'airless');
  });

  it('特徴：イオは黄色、エウロパは白く筋がある、カリストは暗い、イアペトゥスは二色、トリトンは南極冠', () => {
    const by = Object.fromEntries(MOONS.map((m) => [m.id, m]));
    expect(by.io.look.bright[0] / by.io.look.bright[2]).toBeGreaterThan(2);
    expect(by.europa.look.lineae).toBeGreaterThan(0.5);
    expect(lum(by.callisto.look.bright)).toBeLessThan(lum(by.europa.look.bright) / 2);
    expect(by.iapetus.look.twoTone).toBe(1);
    expect(by.triton.look.cap).toBe(-1);
    expect(by.titan.look.haze).toBe(1);
  });
});
