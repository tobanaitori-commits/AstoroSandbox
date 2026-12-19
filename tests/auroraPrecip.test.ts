// オーロラの電子の降り込みと発光（ADR 0077）：Fang et al. 2010 の電離、マクスウェル分布、4 本の発光の高さと比
import { describe, expect, it } from 'vitest';
import {
  auroraPoleFromTiltDeg,
  auroraSightAtMidnight,
  auroraTargetSite,
  bodyVector,
  daylightTargetSite,
  magLatDeg,
  ovalBoundsDeg,
} from '../src/physics/aurora';
import {
  DELTA_EPS_KEV,
  E_REF_KEV,
  ERG_TO_KEV,
  REF_RATIOS,
  TABLE_E_N,
  TABLE_H_N,
  buildEmissionTable,
  columnKr,
  columnMassAbove,
  emissionPerKm,
  ionizationRateMaxwellian,
  ionizationRateMono,
  tableEnergyKeV,
  tableHeightKm,
} from '../src/physics/auroraPrecip';

function peakHeight(fn: (h: number) => number, lo = 70, hi = 600, dz = 0.5): number {
  let best = -Infinity;
  let at = lo;
  for (let h = lo; h < hi; h += dz) {
    const v = fn(h);
    if (v > best) {
      best = v;
      at = h;
    }
  }
  return at;
}

describe('大気', () => {
  it('上にある柱の質量：100 km で約 3.4×10⁻⁴ g/cm²（US76 の圧力 0.032 Pa = 0.32 dyn/cm² ÷ g 950 cm/s²）', () => {
    const m = columnMassAbove(100);
    expect(m).toBeGreaterThan(2.8e-4);
    expect(m).toBeLessThan(4.0e-4);
  });
});

describe('単一のエネルギーの電離（Fang et al. 2010）', () => {
  it('エネルギーを保つ：∫ q Δε dz は入ったエネルギーの 0.9〜1.05 倍（後方散乱の分だけ少ない）', () => {
    for (const e of [0.3, 1, 3, 10, 30, 100]) {
      let s = 0;
      for (let h = 60.25; h < 900; h += 0.5) s += ionizationRateMono(h, e, 1) * 0.5e5;
      const ratio = (s * DELTA_EPS_KEV) / ERG_TO_KEV;
      expect(ratio).toBeGreaterThan(0.9);
      expect(ratio).toBeLessThan(1.05);
    }
  });
  it('電離の極大の高さ：1 keV 約 150〜170 km、10 keV 約 100〜110 km、100 keV 約 80〜90 km（Fang et al. 2010 の図 2）', () => {
    const p1 = peakHeight((h) => ionizationRateMono(h, 1, 1));
    const p10 = peakHeight((h) => ionizationRateMono(h, 10, 1));
    const p100 = peakHeight((h) => ionizationRateMono(h, 100, 1));
    expect(p1).toBeGreaterThan(145);
    expect(p1).toBeLessThan(175);
    expect(p10).toBeGreaterThan(100);
    expect(p10).toBeLessThan(110);
    expect(p100).toBeGreaterThan(80);
    expect(p100).toBeLessThan(90);
  });
  it('マクスウェル分布：硬いほど低く電離する', () => {
    const hs = [0.3, 1, 3, 10].map((e0) => peakHeight((h) => ionizationRateMaxwellian(h, e0, 1), 80, 450));
    for (let i = 1; i < hs.length; i++) expect(hs[i]).toBeLessThan(hs[i - 1]);
  });
});

describe('発光', () => {
  it('E_REF（3 keV）で 1 erg cm⁻² s⁻¹ あたり緑 1 kR、赤・青・ピンクは ADR 0047 の比', () => {
    const c = columnKr(E_REF_KEV);
    expect(c.green).toBeCloseTo(1, 2);
    expect(c.red / c.green).toBeCloseTo(REF_RATIOS.red, 2);
    expect(c.blue / c.green).toBeCloseTo(REF_RATIOS.blue, 2);
    expect(c.pink / c.green).toBeCloseTo(REF_RATIOS.pink, 2);
  });
  it('柔らかい電子（0.3 keV、カスプ・極側の弧）は赤が緑より明るい。硬い電子（10 keV）は赤が緑の 1/10 より暗い', () => {
    const soft = columnKr(0.3);
    const hard = columnKr(10);
    expect(soft.red / soft.green).toBeGreaterThan(1);
    expect(hard.red / hard.green).toBeLessThan(0.1);
  });
  it('赤は消光で 200 km より下が消え、極大は 220〜280 km', () => {
    const p = peakHeight((h) => emissionPerKm(h, 1).red, 85, 450);
    expect(p).toBeGreaterThan(220);
    expect(p).toBeLessThan(280);
  });
  it('緑の極大：3 keV で 100〜120 km、硬いほど低いが、O₂ の消光で 95 km より下には下がらない', () => {
    const g3 = peakHeight((h) => emissionPerKm(h, 3).green, 85, 450);
    const g30 = peakHeight((h) => emissionPerKm(h, 30).green, 85, 450);
    expect(g3).toBeGreaterThan(100);
    expect(g3).toBeLessThan(120);
    expect(g30).toBeLessThan(g3);
    expect(g30).toBeGreaterThan(93);
  });
  it('ピンクの縁：硬い電子では 90 km でピンクが緑より明るく、110 km では緑が明るい', () => {
    const lo = emissionPerKm(90, 10);
    const mid = emissionPerKm(110, 10);
    expect(lo.pink).toBeGreaterThan(lo.green);
    expect(mid.green).toBeGreaterThan(mid.pink);
  });
});

describe('GPU に渡す表', () => {
  it('大きさと値が式と同じ', () => {
    const t = buildEmissionTable();
    expect(t.length).toBe(TABLE_E_N * TABLE_H_N * 4);
    for (const [i, j] of [
      [5, 40],
      [20, 100],
      [35, 300],
    ]) {
      const e = emissionPerKm(tableHeightKm(j), tableEnergyKeV(i));
      const o = (j * TABLE_E_N + i) * 4;
      expect(t[o]).toBeCloseTo(e.green, 8);
      expect(t[o + 1]).toBeCloseTo(e.red, 8);
      expect(t[o + 2]).toBeCloseTo(e.blue, 8);
      expect(t[o + 3]).toBeCloseTo(e.pink, 8);
    }
  });
});

describe('非地球オーロラ観測地ジャンプ・昼側移動（aurora.ts）', () => {
  it('custom poleVec での地磁気緯度計算と木星スケールでの見通し範囲', () => {
    const uPole = auroraPoleFromTiltDeg(59);
    expect(magLatDeg(uPole, uPole)).toBeCloseTo(90, 5);
    expect(auroraSightAtMidnight(58, 6, 71492, 4)).toBe('overhead');
    expect(auroraSightAtMidnight(68, 6, 71492, 4)).toBe('equatorward');
    expect(auroraSightAtMidnight(35, 6, 71492, 4)).toBe('none');
  });

  it('auroraTargetSite は夜側オーバル内に着地し、daylightTargetSite は昼側に着地する', () => {
    const poleVec = auroraPoleFromTiltDeg(9.6);
    const sunBody: [number, number, number] = [0.6, 0.2, 0.77459667];
    const au = auroraTargetSite(poleVec, sunBody, 6);
    const auVec = bodyVector(au.latDeg, au.lonDeg);
    const ml = Math.abs(magLatDeg(auVec, poleVec));
    const bounds = ovalBoundsDeg(0, 6);
    expect(ml).toBeGreaterThanOrEqual(bounds.eqDeg - 0.5);
    expect(ml).toBeLessThanOrEqual(bounds.poleDeg + 0.5);
    expect(auVec[0] * sunBody[0] + auVec[1] * sunBody[1] + auVec[2] * sunBody[2]).toBeLessThan(0.1);

    const day = daylightTargetSite(sunBody);
    const dayVec = bodyVector(day.latDeg, day.lonDeg);
    expect(dayVec[0] * sunBody[0] + dayVec[1] * sunBody[1] + dayVec[2] * sunBody[2]).toBeGreaterThan(0.4);
  });

  it('daylightTargetSite は今の緯度を保ち、経度だけ午後の太陽高度 35° の所へ（12 月に赤道へ飛ばない、ユーザーの指摘 2026-12-19）', () => {
    const D = Math.PI / 180;
    const alt = (site: { latDeg: number; lonDeg: number }, s: [number, number, number]) => {
      const v = bodyVector(site.latDeg, site.lonDeg);
      return Math.asin(v[0] * s[0] + v[1] * s[1] + v[2] * s[2]) / D;
    };
    const dec = bodyVector(-23.4, 10); // 12 月の太陽（体固定、太陽直下点の経度 10°）
    const day = daylightTargetSite(dec, 35);
    expect(day.latDeg).toBeCloseTo(35, 6);
    expect(alt(day, dec)).toBeCloseTo(31.6, 0); // 南中で 31.6° にしか届かないので南中の近く
    const summer = bodyVector(23.4, 10);
    const s2 = daylightTargetSite(summer, 35);
    expect(s2.latDeg).toBeCloseTo(35, 6);
    expect(alt(s2, summer)).toBeCloseTo(35, 3);
    expect(s2.lonDeg).toBeGreaterThan(10); // 太陽直下点より東 = 太陽が西 = 午後
    // 冬の極夜（北緯 80°）は太陽の見える緯度まで寄せる（南中 20°）
    const polar = daylightTargetSite(dec, 80);
    expect(alt(polar, dec)).toBeCloseTo(20, 3);
    expect(polar.latDeg).toBeLessThan(80);
  });
});
