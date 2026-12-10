// 日食の幾何（円盤の重なり・本影/半影・コロナの明るさ分布）の純関数テスト（ADR 0029）
import { describe, expect, it } from 'vitest';
import {
  aureoleRatio,
  baumbachCorona,
  discOverlapFraction,
  limbDarkenedVisibility,
  eclipseOccluders,
  eclipseVisibility,
  umbraRadiusAt,
} from '../src/physics/eclipse';

describe('discOverlapFraction（太陽円盤 α のうち月円盤 β に隠される面積の割合）', () => {
  it('離れていれば 0、同心で月が大きければ 1', () => {
    expect(discOverlapFraction(1, 1, 2.5)).toBe(0);
    expect(discOverlapFraction(1, 1.05, 0)).toBe(1);
  });
  it('金環食：同心で月が小さければ (β/α)²', () => {
    expect(discOverlapFraction(1, 0.9, 0)).toBeCloseTo(0.81, 12);
    // 月が完全に内側にあれば位置によらず同じ
    expect(discOverlapFraction(1, 0.5, 0.3)).toBeCloseTo(0.25, 12);
  });
  it('等しい半径で中心が半径ぶんずれたとき（解析値 (2π/3 − √3/2)/π）', () => {
    const expected = (2 * Math.PI / 3 - Math.sqrt(3) / 2) / Math.PI;
    expect(discOverlapFraction(1, 1, 1)).toBeCloseTo(expected, 10);
  });
  it('離角に対して単調に減る', () => {
    let prev = 1;
    for (let d = 0; d <= 2.1; d += 0.05) {
      const f = discOverlapFraction(1, 1.03, d);
      expect(f).toBeLessThanOrEqual(prev + 1e-12);
      prev = f;
    }
  });
  it('モンテカルロと一致する', () => {
    const a = 1, b = 0.8, d = 0.9;
    let hit = 0, n = 0;
    for (let i = 0; i < 400; i++) for (let j = 0; j < 400; j++) {
      const x = -1 + (2 * (i + 0.5)) / 400, y = -1 + (2 * (j + 0.5)) / 400;
      if (x * x + y * y > a * a) continue;
      n++;
      if ((x - d) ** 2 + y * y < b * b) hit++;
    }
    expect(discOverlapFraction(a, b, d)).toBeCloseTo(hit / n, 2);
  });
});

describe('eclipseVisibility（観測点から見た太陽の見えている割合）', () => {
  // 太陽 1 au、半径 R☉=696000 km、月 384400 km 先、半径 1737.4 km
  const AU = 1.495978707e8; // km
  it('月が太陽と反対側なら 1', () => {
    const v = eclipseVisibility([0, 0, 0], [AU, 0, 0], 696000, [-384400, 0, 0], 1737.4);
    expect(v).toBe(1);
  });
  it('近地点の月が太陽の正面にあれば 0（皆既）', () => {
    const v = eclipseVisibility([0, 0, 0], [AU, 0, 0], 696000, [363300, 0, 0], 1737.4);
    expect(v).toBe(0);
  });
  it('遠地点の月が正面なら金環（0 より大きく小さい）', () => {
    const v = eclipseVisibility([0, 0, 0], [AU, 0, 0], 696000, [405500, 0, 0], 1737.4);
    expect(v).toBeGreaterThan(0.01);
    expect(v).toBeLessThan(0.2);
  });
});

describe('umbraRadiusAt（本影の半径）', () => {
  it('近地点の月の本影は地表で正の幅（約 100 km 前後）', () => {
    const AU = 1.495978707e8;
    const r = umbraRadiusAt(AU, 696000, 1737.4, 363300 - 6371);
    expect(r).toBeGreaterThan(30);
    expect(r).toBeLessThan(150);
  });
  it('遠地点では本影が届かず負（金環）', () => {
    const AU = 1.495978707e8;
    expect(umbraRadiusAt(AU, 696000, 1737.4, 405500 - 6371)).toBeLessThan(0);
  });
});

describe('baumbachCorona（K コロナの面輝度 / 太陽円盤中心、出典 Baumbach 1937）', () => {
  it('縁のすぐ外で約 1e-6 のオーダー、外へ単調に暗くなる', () => {
    const b1 = baumbachCorona(1.0);
    expect(b1).toBeGreaterThan(1e-6);
    expect(b1).toBeLessThan(1e-5);
    let prev = Infinity;
    for (let r = 1.0; r < 5; r += 0.1) {
      const b = baumbachCorona(r);
      expect(b).toBeLessThan(prev);
      prev = b;
    }
  });
  it('2 R☉ では縁の 1/100 より暗い', () => {
    expect(baumbachCorona(2) / baumbachCorona(1.05)).toBeLessThan(0.05);
  });
});

describe('eclipseOccluders（近接描画の惑星に影を落としうる天体、ADR 0029）', () => {
  // 単位は km。太陽は +z の 1 au、地球は原点、半径 6371
  const AU = 1.495978707e8;
  const sun = { pos: [0, 0, AU] as const, radius: 696000 };
  it('太陽の前にいる月を選び、惑星の半径の単位で返す', () => {
    const occ = eclipseOccluders([0, 0, 0], 6371, sun, [{ pos: [3000, 0, 363300], radius: 1737.4 }]);
    expect(occ).toHaveLength(1);
    expect(occ[0].pos[2]).toBeCloseTo(363300 / 6371, 6);
    expect(occ[0].radius).toBeCloseTo(1737.4 / 6371, 9);
  });
  it('太陽と反対側・大きく外れた天体は選ばない', () => {
    expect(eclipseOccluders([0, 0, 0], 6371, sun, [{ pos: [0, 0, -363300], radius: 1737.4 }])).toHaveLength(0);
    expect(eclipseOccluders([0, 0, 0], 6371, sun, [{ pos: [100000, 0, 363300], radius: 1737.4 }])).toHaveLength(0);
  });
  it('惑星の端からなら掛かる視差の範囲は含める', () => {
    // 月の中心が地球の中心から見て太陽から 6000 km ずれていても、地球の端からは太陽に掛かる
    expect(eclipseOccluders([0, 0, 0], 6371, sun, [{ pos: [6000, 0, 363300], radius: 1737.4 }])).toHaveLength(1);
  });
  it('見かけの大きい順に最大 2 個', () => {
    const occ = eclipseOccluders([0, 0, 0], 6371, sun, [
      { pos: [0, 0, 1e6], radius: 1000 },
      { pos: [0, 0, 363300], radius: 1737.4 },
      { pos: [0, 0, 5e5], radius: 1500 },
    ]);
    expect(occ).toHaveLength(2);
    expect(occ[0].radius).toBeCloseTo(1737.4 / 6371, 9);
    expect(occ[1].radius).toBeCloseTo(1500 / 6371, 9);
  });
});

describe('limbDarkenedVisibility（周縁減光 I = 1 − u(1 − cos) の太陽の見えている明るさの割合）', () => {
  const a = 0.00465;
  it('隠されていなければ 1、皆既なら 0', () => {
    expect(limbDarkenedVisibility(a, 0.9 * a, 3 * a)).toBeCloseTo(1, 12);
    expect(limbDarkenedVisibility(a, 1.05 * a, 0)).toBe(0);
  });
  it('同心の金環（β = 0.9α）：残る縁は暗いので面積の割合 0.19 より小さい（解析の積分と一致）', () => {
    const u = 0.6;
    const I = (x: number) => 1 - u * (1 - Math.sqrt(1 - x * x));
    let num = 0;
    let den = 0;
    const N = 200000;
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5) / N;
      den += I(x) * x;
      if (x > 0.9) num += I(x) * x;
    }
    const v = limbDarkenedVisibility(a, 0.9 * a, 0, u);
    expect(v).toBeLessThan(0.19);
    expect(v / (num / den)).toBeCloseTo(1, 2);
  });
  it('ずれた部分食でもモンテカルロと 1% 以内で一致', () => {
    const u = 0.6;
    const b = 1.02 * a;
    const th = 0.6 * a;
    let num = 0;
    let den = 0;
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 400000; i++) {
      const x = (2 * rnd() - 1) * a;
      const y = (2 * rnd() - 1) * a;
      const r2 = (x * x + y * y) / (a * a);
      if (r2 > 1) continue;
      const I = 1 - u * (1 - Math.sqrt(1 - r2));
      den += I;
      if ((x - th) ** 2 + y * y > b * b) num += I;
    }
    expect(limbDarkenedVisibility(a, b, th, u) / (num / den)).toBeCloseTo(1, 1);
    expect(Math.abs(limbDarkenedVisibility(a, b, th, u) - num / den)).toBeLessThan(0.01 * (num / den) + 2e-4);
  });
  it('皆既の直前（面積で 99% 隠れる）では面積の割合より暗い', () => {
    const b = 1.03 * a;
    let th = 0;
    for (let t = 0; t < 2 * a; t += a / 2000) if (discOverlapFraction(a, b, t) >= 0.99) th = t;
    expect(limbDarkenedVisibility(a, b, th)).toBeLessThan(0.75 * (1 - discOverlapFraction(a, b, th)));
  });
});

describe('太陽のまわりの光暈とコロナ（部分日食ではコロナが見えない）', () => {
  const ts = 0.00465;
  it('99% 隠れても（見える割合 1%）光暈がコロナより明るい（1.1〜4 太陽半径）', () => {
    for (const r of [1.1, 1.5, 2, 4]) expect(aureoleRatio(r * ts, ts, 0.01), String(r)).toBeGreaterThan(baumbachCorona(r));
  });
  it('皆既（見える割合 0）と第 2 接触の直前（0.01%）は内側のコロナが勝つ', () => {
    expect(aureoleRatio(1.1 * ts, ts, 0)).toBe(0);
    expect(baumbachCorona(1.1)).toBeGreaterThan(aureoleRatio(1.1 * ts, ts, 1e-4));
  });
  it('日食でない空：太陽から 1° の光暈は円盤の約 10⁻⁴（澄んだ空の測定は 10⁻⁵〜10⁻³）', () => {
    const x = aureoleRatio(Math.PI / 180, ts, 1);
    expect(x).toBeGreaterThan(1e-5);
    expect(x).toBeLessThan(1e-3);
  });
});
