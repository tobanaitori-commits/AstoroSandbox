// 太陽フレアの見え方（ADR 0049）：GOES の光度曲線・Neupert 効果・二本のリボンの広がり・ポストフレアループの冷え方・白色光フレア
import { describe, expect, it } from 'vitest';
import {
  FLARE_BACKGROUND,
  LOOP_COOLING,
  RIBBON_START_KM,
  RIBBON_TAU_S,
  flareGoesFlux,
  flareFade,
  flareImpulsive,
  flarePhase,
  flareShowEndS,
  flareShape,
  flareState,
  flareTimescales,
  loopAgeS,
  loopBandWeights,
  loopFormationWeight,
  ribbonHalfLengthKm,
  ribbonHalfSepKm,
  ribbonSpeedKmS,
  whiteLightContrast,
} from '../src/physics/solarFlare';

describe('光度曲線', () => {
  it('始まりは 0、極大は 2 tr で 1、そこから e 倍の減衰は td', () => {
    const { riseS, decayS } = flareTimescales(1e-4);
    expect(flareShape(1e-4, 0)).toBeCloseTo(0, 6);
    expect(flareShape(1e-4, 2 * riseS)).toBeCloseTo(1, 6);
    expect(flareShape(1e-4, 2 * riseS + decayS)).toBeCloseTo(Math.exp(-1), 6);
    expect(flareShape(1e-4, -10)).toBe(0);
  });

  it('大きいフレアほど立ち上がりも減衰も長い（数分〜数十分）', () => {
    const m1 = flareTimescales(1e-5);
    const x10 = flareTimescales(1e-3);
    expect(x10.riseS).toBeGreaterThan(m1.riseS);
    expect(x10.decayS).toBeGreaterThan(m1.decayS);
    expect(m1.riseS).toBeGreaterThan(120);
    expect(x10.decayS).toBeLessThan(3600);
  });

  it('GOES の流束：背景 + 極大の流束 × 形。極大で X1 になる', () => {
    const { riseS } = flareTimescales(1e-4);
    expect(flareGoesFlux(1e-4, 2 * riseS)).toBeCloseTo(1e-4 + FLARE_BACKGROUND, 10);
    expect(flareGoesFlux(1e-4, -1)).toBe(FLARE_BACKGROUND);
  });

  it('Neupert 効果：衝撃相（硬 X 線・白色光）は軟 X 線の立ち上がりの微分。極大より前に 1 になり、極大で 0', () => {
    const { riseS } = flareTimescales(1e-4);
    const tPeak = 2 * riseS;
    const tImp = tPeak - riseS / Math.SQRT2;
    expect(flareImpulsive(1e-4, tImp)).toBeCloseTo(1, 5);
    expect(flareImpulsive(1e-4, tImp - 30)).toBeLessThan(1);
    expect(flareImpulsive(1e-4, tImp + 30)).toBeLessThan(1);
    expect(flareImpulsive(1e-4, tPeak)).toBeCloseTo(0, 6);
    expect(flareImpulsive(1e-4, tPeak + 600)).toBe(0);
  });

  it('相：衝撃相 → 緩慢相（NOAA の終わり＝半分まで）→ 減衰 → 終わり', () => {
    const { riseS, decayS } = flareTimescales(1e-4);
    expect(flarePhase(1e-4, -1)).toBe('before');
    expect(flarePhase(1e-4, riseS)).toBe('impulsive');
    expect(flarePhase(1e-4, 2 * riseS + 0.5 * decayS)).toBe('gradual');
    expect(flarePhase(1e-4, 2 * riseS + 2 * decayS)).toBe('decay');
    expect(flarePhase(1e-4, 2 * riseS + 10 * decayS)).toBe('over');
  });
});

describe('二本のリボン', () => {
  it('間隔の半分は s₀ から始まり、速さ V で離れて τ で止まる', () => {
    const v = ribbonSpeedKmS(1e-4);
    expect(ribbonHalfSepKm(1e-4, 0)).toBeCloseTo(RIBBON_START_KM, 6);
    expect(ribbonHalfSepKm(1e-4, 1e7)).toBeCloseTo(RIBBON_START_KM + v * RIBBON_TAU_S, 3);
    // 始めの速さは V
    const ds = ribbonHalfSepKm(1e-4, 1) - ribbonHalfSepKm(1e-4, 0);
    expect(ds).toBeCloseTo(v, 2);
    // X1：十〜数十 km/s、数万 km 離れる
    expect(v).toBeGreaterThan(5);
    expect(v).toBeLessThan(60);
  });

  it('大きいフレアほど長く、速い', () => {
    expect(ribbonHalfLengthKm(1e-3)).toBeGreaterThan(ribbonHalfLengthKm(1e-5));
    expect(ribbonSpeedKmS(1e-3)).toBeGreaterThan(ribbonSpeedKmS(1e-5));
    expect(ribbonHalfLengthKm(1e-4)).toBeGreaterThan(2e4);
    expect(ribbonHalfLengthKm(1e-4)).toBeLessThan(1.5e5);
  });
});

describe('ポストフレアループ', () => {
  it('半径 ρ のループはリボンがそこにあった時刻にできる（外ほど新しい）', () => {
    const t = 3000;
    const outer = ribbonHalfSepKm(1e-4, t);
    expect(loopAgeS(1e-4, outer, t)).toBeCloseTo(0, 3);
    const inner = ribbonHalfSepKm(1e-4, 600);
    expect(loopAgeS(1e-4, inner, t)).toBeCloseTo(2400, 3);
    // まだできていない半径
    expect(loopAgeS(1e-4, outer * 1.1, t)).toBeNull();
  });

  it('冷え方：できたては X 線、20 分ほどで紫外線、45 分ほどで Hα（入れ子の玉ねぎ）', () => {
    const w0 = loopBandWeights(0);
    const w20 = loopBandWeights(20 * 60);
    const w45 = loopBandWeights(45 * 60);
    expect(w0.xray).toBeGreaterThan(w0.uv);
    expect(w0.xray).toBeGreaterThan(w0.ha);
    expect(w20.uv).toBeGreaterThan(w20.xray);
    expect(w20.uv).toBeGreaterThan(w20.ha);
    expect(w45.ha).toBeGreaterThan(w45.uv);
    expect(w45.ha).toBeGreaterThan(w45.xray);
  });
});

describe('白色光フレア', () => {
  it('M5 未満は見えない。X 級で数十 %、上限あり', () => {
    expect(whiteLightContrast(1e-5)).toBe(0);
    expect(whiteLightContrast(4e-5)).toBe(0);
    expect(whiteLightContrast(1e-4)).toBeGreaterThan(0.1);
    expect(whiteLightContrast(3e-3)).toBeLessThanOrEqual(1.2);
    expect(whiteLightContrast(1e-3)).toBeGreaterThan(whiteLightContrast(1e-4));
  });
});

describe('まとめた状態', () => {
  it('始まる前は null、始まると流束・リボン・ループの半径が揃う', () => {
    expect(flareState(1e-4, -5)).toBeNull();
    const st = flareState(1e-4, 1200)!;
    expect(st.phase).not.toBe('before');
    expect(st.goesFlux).toBeGreaterThan(FLARE_BACKGROUND);
    expect(st.ribbonHalfSepKm).toBeCloseTo(ribbonHalfSepKm(1e-4, 1200), 6);
    expect(st.hotLoopHeightKm).toBeCloseTo(st.ribbonHalfSepKm, 6);
    expect(st.ribbonHalfLengthKm).toBeCloseTo(ribbonHalfLengthKm(1e-4), 6);
  });
});

describe('フレアの場所', () => {
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  it('地球の向きから経度 offset・緯度 15°。中性線は接線', async () => {
    const { flareSiteFrame, FLARE_LAT_DEG } = await import('../src/physics/solarFlare');
    const f0 = flareSiteFrame([1, 0, 0], 0);
    expect(Math.asin(f0.site[1]) * (180 / Math.PI)).toBeCloseTo(FLARE_LAT_DEG, 6);
    expect(f0.site[0]).toBeGreaterThan(0.9);
    expect(dot(f0.site, f0.axis)).toBeCloseTo(0, 9);
    expect(Math.hypot(...f0.axis)).toBeCloseTo(1, 9);
    const f30 = flareSiteFrame([1, 0, 0], 30);
    const lon = (s: readonly number[]) => Math.atan2(s[2], s[0]) * (180 / Math.PI);
    expect(Math.abs(lon(f30.site) - lon(f0.site))).toBeCloseTo(30, 6);
  });

  it('見る地点はフレアから角距離 δ', async () => {
    const { flareSiteFrame, flareObserverDir } = await import('../src/physics/solarFlare');
    const f = flareSiteFrame([0, 0, 1], 10);
    const o = flareObserverDir(f.site, f.axis, 0.09, 0.7);
    expect(Math.acos(dot(o, f.site))).toBeCloseTo(0.09, 9);
  });
});

describe('終わり方（ユーザーの指摘 2026-12-12「打ち出したあとにピタッと消える」）', () => {
  it('描く終わりは極大 + 減衰の 6 倍 + Hα のループが冷えきる時間。強いフレアほど長い', () => {
    const m1 = flareShowEndS(1e-5);
    const { riseS, decayS } = flareTimescales(1e-5);
    expect(m1).toBeCloseTo(2 * riseS + 6 * decayS + LOOP_COOLING.haPeakS + 2 * LOOP_COOLING.haWidthS, 6);
    expect(flareShowEndS(1e-3)).toBeGreaterThan(m1);
  });
  it('薄め方は終わりの 75 % から 0 へなめらか（段がない）', () => {
    const end = flareShowEndS(1e-4);
    expect(flareFade(1e-4, 0)).toBe(1);
    expect(flareFade(1e-4, 0.7 * end)).toBe(1);
    expect(flareFade(1e-4, end)).toBe(0);
    let prev = 1;
    for (let k = 0; k <= 100; k++) {
      const v = flareFade(1e-4, 0.75 * end + (k / 100) * 0.25 * end);
      expect(prev - v).toBeLessThan(0.05);
      prev = v;
    }
  });
  it('ループのでき方の重み：極大までは 1、その後は減衰の時間で弱まる', () => {
    const { riseS, decayS } = flareTimescales(1e-4);
    expect(loopFormationWeight(1e-4, riseS)).toBe(1);
    expect(loopFormationWeight(1e-4, 2 * riseS + decayS)).toBeCloseTo(Math.exp(-1), 9);
  });
});
