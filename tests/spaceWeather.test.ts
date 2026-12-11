// 宇宙天気の鎖（ADR 0048）：フレア・CME の抵抗のモデル・太陽風・Burton の Dst・Kp
import { describe, expect, it } from 'vitest';
import {
  AU_KM,
  BURTON,
  CME_RANGES,
  C_KM_S,
  DBM_DEFAULT,
  burtonStep,
  dbmArrivalS,
  dbmState,
  dstFromStar,
  flareClass,
  flareFlux,
  kpFromEy,
  radioBlackoutScale,
  solarWindAt,
  stormAt,
  stormScale,
  stormTimeline,
  type CmeSpec,
} from '../src/physics/spaceWeather';

const cme = (over: Partial<CmeSpec> = {}): CmeSpec => ({
  t0S: 0,
  flareFlux: 1e-4,
  v0KmS: CME_RANGES.v0KmS.default,
  bsNt: CME_RANGES.bsNt.default,
  halfWidthDeg: 45,
  offsetDeg: 0,
  ...over,
});

describe('CME の抵抗のモデル（Vršnak et al. 2013）', () => {
  it('解析解は dv/dt = −γ(v − w)|v − w| の数値積分と一致する（速い CME・遅い CME）', () => {
    for (const v0 of [1500, 250]) {
      let r = DBM_DEFAULT.r0Km;
      let v = v0;
      const dt = 10;
      for (let t = 0; t < 2 * 86400; t += dt) {
        const a = (vv: number) => -DBM_DEFAULT.gammaPerKm * (vv - DBM_DEFAULT.wKmS) * Math.abs(vv - DBM_DEFAULT.wKmS);
        const k1 = a(v);
        const k2 = a(v + 0.5 * dt * k1);
        r += dt * (v + 0.5 * dt * k1);
        v += dt * k2;
      }
      const s = dbmState({ v0KmS: v0 }, 2 * 86400);
      expect(s.vKmS).toBeCloseTo(v, 1);
      expect(s.rKm / r).toBeCloseTo(1, 4);
    }
  });
  it('太陽風と同じ速さなら等速。速い CME は w へ減速する', () => {
    expect(dbmState({ v0KmS: 400 }, 1e5).vKmS).toBeCloseTo(400, 9);
    const s = dbmState({ v0KmS: 2000 }, 3 * 86400);
    expect(s.vKmS).toBeLessThan(2000);
    expect(s.vKmS).toBeGreaterThan(400);
  });
  it('1 au までの時間：1000 km/s で 1.5〜3.5 日、キャリントン（1859 年、17.6 時間）は 3000 km/s・抵抗の小さい太陽風で 1 日以内', () => {
    const t = dbmArrivalS({ v0KmS: 1000 }, AU_KM) / 86400;
    expect(t).toBeGreaterThan(1.5);
    expect(t).toBeLessThan(3.5);
    expect(dbmArrivalS({ v0KmS: 3000, gammaPerKm: 0.05e-7 }, AU_KM) / 3600).toBeLessThan(24);
  });
});

describe('フレア', () => {
  it('等級と流束、電波の途絶の R の段階（NOAA）。X 線は 8.3 分で届く', () => {
    expect(flareFlux('X2.5')).toBeCloseTo(2.5e-4, 12);
    expect(flareFlux('m5')).toBeCloseTo(5e-5, 12);
    expect(Number.isNaN(flareFlux('Z1'))).toBe(true);
    expect(flareClass(2.5e-4)).toBe('X2.5');
    expect(flareClass(1e-5)).toBe('M1.0');
    expect([1e-6, 1e-5, 5e-5, 1e-4, 1e-3, 2e-3].map(radioBlackoutScale)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(AU_KM / C_KM_S / 60).toBeCloseTo(8.3, 1);
  });
});

describe('磁気嵐（Burton et al. 1975）', () => {
  it('静かな太陽風では Dst はほぼ 0（圧力の補正 b√P − c）', () => {
    const w = solarWindAt(-1, 400, 0);
    let s = 0;
    for (let i = 0; i < 100; i++) s = burtonStep(s, 0, 3600);
    expect(Math.abs(dstFromStar(s, w))).toBeLessThan(5);
  });
  it('主相：Ey 30 mV/m が 12 時間続くと Dst は −300〜−600 nT（2024 年 5 月は −412 nT）', () => {
    let s = 0;
    for (let i = 0; i < 144; i++) s = burtonStep(s, 30, 300);
    expect(s).toBeLessThan(-300);
    expect(s).toBeGreaterThan(-600);
    // 平衡値 = d (Ey − 0.5) τ（主相の τ 3 h）
    expect(burtonStep(0, 30, 1e9)).toBeCloseTo(BURTON.dNtPerSmVm * 29.5 * 3 * 3600, 6);
  });
  it('Kp：静穏 1.5、Ey 5 で G2（Kp 6 台）、Ey 30 で 9（G5）', () => {
    expect(kpFromEy(0)).toBeCloseTo(1.5, 9);
    expect(stormScale(kpFromEy(5))).toBe(2);
    expect(kpFromEy(30)).toBe(9);
    expect(stormScale(9)).toBe(5);
  });
});

describe('打ち出しから磁気嵐まで', () => {
  it('地球へ向かう CME：到着 → シース → 磁気雲 → 回復。Dst は下がって戻る', () => {
    const c = cme();
    const tl = stormTimeline(c, AU_KM);
    expect(tl.hits).toBe(true);
    expect(tl.minDst).toBeLessThan(-100);
    expect(tl.maxKp).toBeGreaterThan(6);
    expect(stormAt(c, tl, -10).phase).toBe('before');
    expect(stormAt(c, tl, tl.arrivalS * 0.5).phase).toBe('transit');
    expect(stormAt(c, tl, tl.arrivalS + 3600).phase).toBe('sheath');
    expect(stormAt(c, tl, tl.arrivalS + 15 * 3600).phase).toBe('cloud');
    const late = stormAt(c, tl, tl.arrivalS + 3 * 86400);
    expect(late.phase).toBe('recovery');
    expect(late.dst!).toBeGreaterThan(tl.minDst);
    expect(late.kp!).toBeLessThan(3);
  });
  it('南向きの磁場がない（北向きの磁気雲）と磁気嵐にならない', () => {
    const tl = stormTimeline(cme({ bsNt: 0 }), AU_KM);
    expect(tl.minDst).toBeGreaterThan(-30);
    expect(stormScale(tl.maxKp)).toBe(0);
  });
  it('半角幅の外へ向いた CME は当たらない', () => {
    const c = cme({ offsetDeg: 60, halfWidthDeg: 45 });
    const tl = stormTimeline(c, AU_KM);
    expect(tl.hits).toBe(false);
    expect(stormAt(c, tl, 86400).phase).toBe('miss');
  });
});

describe('シーンの cme', () => {
  it('範囲に収めて読み、シーンコードを往復する', async () => {
    const { parseScene, emptyScene, serializeScene } = await import('../src/world/scene');
    const { encodeSceneCode, decodeSceneCode } = await import('../src/world/sceneCode');
    const raw = serializeScene(emptyScene());
    raw.cme = { t0S: -1000, flareFlux: 1, v0KmS: 5000, bsNt: 30, halfWidthDeg: 45, offsetDeg: 0 };
    const doc = parseScene(raw);
    expect(doc.cme?.flareFlux).toBe(CME_RANGES.flareFlux.max);
    expect(doc.cme?.v0KmS).toBe(CME_RANGES.v0KmS.max);
    expect(decodeSceneCode(encodeSceneCode(doc))?.cme).toEqual(doc.cme);
    raw.cme = { t0S: 'x' };
    expect(parseScene(raw).cme).toBeUndefined();
  });
});
