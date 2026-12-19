// 雲の量のスライダー（地球型・凍結の岩石惑星、ADR 0027 追記）
import { describe, expect, it } from 'vitest';
import { CLOUD_AMOUNT_CLIMATE, CLOUD_AMOUNT_DEFAULT, cloudCoverWithAmount, cloudLatitudeBias, cloudMarchSteps, interleavedGradientNoise, localWeatherWeight, standSiteBody } from '../src/render/rocky/cloudAmount';

describe('cloudCoverWithAmount', () => {
  it('初期値は 0.02（ほぼ快晴）。0.5 は気候の雲の量のまま、0 で快晴、1 で全天の雲', () => {
    expect(CLOUD_AMOUNT_DEFAULT).toBe(0.02);
    expect(CLOUD_AMOUNT_CLIMATE).toBe(0.5);
    expect(cloudCoverWithAmount(0.6, CLOUD_AMOUNT_DEFAULT)).toBeCloseTo(0.024, 12);
    for (const c of [0, 0.2, 0.7, 1]) {
      expect(cloudCoverWithAmount(c, 0.5)).toBeCloseTo(c, 12);
      expect(cloudCoverWithAmount(c, 0)).toBe(0);
      expect(cloudCoverWithAmount(c, 1)).toBeCloseTo(1, 12);
    }
  });
  it('量に対して単調、0〜1 の範囲', () => {
    for (const c of [0, 0.3, 0.9]) {
      let prev = -1;
      for (let a = 0; a <= 1.0001; a += 0.05) {
        const v = cloudCoverWithAmount(c, a);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
  });
});

describe('雲のレイマーチの標本', () => {
  it('歩数は雲の層の中の道のり / 0.35 km（16〜64）', () => {
    expect(cloudMarchSteps(3)).toBe(16);
    expect(cloudMarchSteps(14)).toBe(40);
    expect(cloudMarchSteps(70)).toBe(64);
  });
  it('ずらし方（interleaved gradient noise、Jimenez 2014）は 0〜1 で、隣の画素と偏らない', () => {
    let sum = 0;
    let n = 0;
    let adj = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const v = interleavedGradientNoise(x + 0.5, y + 0.5);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        sum += v;
        n++;
        adj += Math.abs(v - interleavedGradientNoise(x + 1.5, y + 0.5));
      }
    }
    expect(sum / n).toBeGreaterThan(0.45);
    expect(sum / n).toBeLessThan(0.55);
    // 隣どうしは十分に違う（白色雑音の平均差 1/3 より大きい＝高い周波数に寄っている）
    expect(adj / n).toBeGreaterThan(0.3);
  });
});

describe('雲の量のスライダーは観測地のまわりだけ（天気は土地のもの）', () => {
  it('観測地から 950 km（0.15 rad）以内は 1、1,900 km（0.3 rad）より外は 0', () => {
    expect(localWeatherWeight(0)).toBe(1);
    expect(localWeatherWeight(0.14)).toBe(1);
    expect(localWeatherWeight(0.31)).toBe(0);
    expect(localWeatherWeight(Math.PI)).toBe(0);
    const m = localWeatherWeight(0.225);
    expect(m).toBeGreaterThan(0.3);
    expect(m).toBeLessThan(0.7);
  });
  it('観測地の体固定の向き：緯度 φ・経度 0 → (0, sin φ, cos φ)', () => {
    const s = standSiteBody(35);
    expect(s[0]).toBe(0);
    expect(s[1]).toBeCloseTo(Math.sin((35 * Math.PI) / 180), 12);
    expect(s[2]).toBeCloseTo(Math.cos((35 * Math.PI) / 180), 12);
  });
});

describe('緯度ごとの雲の多さ（ISCCP・MODIS の帯状平均の目安、ADR 0106）', () => {
  const b = (deg: number) => cloudLatitudeBias((deg * Math.PI) / 180);
  it('熱帯収束帯（北緯 6°）と中緯度（55°）で多く、亜熱帯（24°）で少ない', () => {
    expect(b(6)).toBeGreaterThan(b(24) + 0.05);
    expect(b(55)).toBeGreaterThan(b(24) + 0.06);
    expect(b(-55)).toBeCloseTo(b(55), 2);
    expect(b(-24)).toBeCloseTo(b(24), 2);
    expect(b(-24)).toBeLessThan(0);
  });
  it('差は緩やか：亜熱帯の海も雲が消えない（観測の雲量は亜熱帯でも約 50%。前は −0.12 で真っ青だった）', () => {
    expect(b(24)).toBeGreaterThan(-0.06);
    expect(b(6) - b(24)).toBeLessThan(0.12);
  });
  it('雲が最も多いのは中緯度の嵐の通り道（50〜65°）で、中緯度（35〜45°）も亜熱帯より多い', () => {
    expect(b(58)).toBeGreaterThan(b(6));
    expect(b(40)).toBeGreaterThan(b(24) + 0.03);
    expect(b(40)).toBeGreaterThan(0);
  });
});

describe('観測地の緯度', () => {
  it('closeRouting の ROCKY_STAND_LAT_DEG と同じ', async () => {
    const { ROCKY_STAND_LAT_DEG } = await import('../src/render/sandbox/closeRouting');
    const { CLOUD_SITE_LAT_DEG } = await import('../src/render/rocky/cloudAmount');
    expect(CLOUD_SITE_LAT_DEG).toBe(ROCKY_STAND_LAT_DEG);
  });
});
