// 日食の見え方の表（ADR 0053）：周縁減光つきの見え方 limbDarkenedVisibility を 2 次元の表から双線形補間で引いた値が、
// 積分と合うこと。シェーダーのコンパイル（Windows の FXC）で、ガウス求積の式が呼ぶ場所ごとに複製されて重かったため
import { describe, expect, it } from 'vitest';
import { limbDarkenedVisibility } from '../src/physics/eclipse';
import { ECL_LUT_D, ECL_LUT_K, ECL_LUT_U1, buildEclipseLut, eclipseLutCoords, sampleEclipseLut } from '../src/physics/eclipseLut';

describe('eclipseLutCoords（k = β/α・D = θ/α → 表の座標 s・u）', () => {
  it('どちらも 0..1 に収まり、k = 1 のまわりが細かい', () => {
    for (const k of [0.01, 0.5, 0.95, 1, 1.05, 3, 100, 1e4]) {
      const lo = Math.max(k - 1, 0);
      let prev = -1;
      for (let j = 0; j <= 20; j++) {
        const { s, u } = eclipseLutCoords(k, lo + ((k + 1 - lo) * j) / 20);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(u).toBeGreaterThan(prev);
        prev = u;
      }
      expect(eclipseLutCoords(k, lo).u).toBeCloseTo(k >= 1 ? ECL_LUT_U1 : 0, 12);
      expect(eclipseLutCoords(k, k + 1).u).toBeCloseTo(1, 12);
    }
    // k < 1 の折れ目（D = 1 − k）はいつも同じ列
    expect(eclipseLutCoords(0.3, 0.7).u).toBeCloseTo(ECL_LUT_U1, 12);
    expect(eclipseLutCoords(0.97, 0.03).u).toBeCloseTo(ECL_LUT_U1, 12);
    // k = 0.95〜1.05（日食の月）に 1/4 以上の行を使う
    const span = eclipseLutCoords(1.05, 0).s - eclipseLutCoords(0.95, 0).s;
    expect(span * (ECL_LUT_K - 1)).toBeGreaterThan(ECL_LUT_K / 4);
  });
});

describe('buildEclipseLut / sampleEclipseLut', () => {
  const lut = buildEclipseLut();
  it('大きさは K × D × 2（見え方と (1 − 見え方)/k²）', () => {
    expect(lut.length).toBe(ECL_LUT_K * ECL_LUT_D * 2);
  });
  it('第 1・第 4 接触では 1、皆既（k ≥ 1 で中心が重なる）では 0', () => {
    expect(sampleEclipseLut(lut, 1.03, 2.03)).toBeCloseTo(1, 6);
    expect(sampleEclipseLut(lut, 1.03, 0.03)).toBeCloseTo(0, 6);
    expect(sampleEclipseLut(lut, 5, 4)).toBeCloseTo(0, 6);
  });
  it('日食の月（k = 0.92〜1.08）で積分との差は 0.002 以下、見え方 1% 以上では相対 4% 以下（皆既の直前の 1% で 3%）', () => {
    let worstAbs = 0;
    let worstRel = 0;
    for (let i = 0; i <= 80; i++) {
      const k = 0.92 + (0.16 * i) / 80;
      const lo = Math.max(k - 1, 0);
      for (let j = 0; j <= 200; j++) {
        const D = lo + ((k + 1 - lo) * j) / 200;
        const ref = limbDarkenedVisibility(1, k, D);
        const got = sampleEclipseLut(lut, k, D);
        worstAbs = Math.max(worstAbs, Math.abs(got - ref));
        if (ref > 0.01) worstRel = Math.max(worstRel, Math.abs(got - ref) / ref);
      }
    }
    expect(worstAbs).toBeLessThan(0.002);
    expect(worstRel).toBeLessThan(0.04);
  });
  it('小さい天体の通過（k = 0.01〜0.3）と大きい天体の縁（k = 3〜300）でも差は 0.003 以下', () => {
    for (const k of [0.01, 0.05, 0.3, 3, 30, 300]) {
      const lo = Math.max(k - 1, 0);
      for (let j = 0; j <= 100; j++) {
        const D = lo + ((k + 1 - lo) * j) / 100;
        expect(Math.abs(sampleEclipseLut(lut, k, D) - limbDarkenedVisibility(1, k, D))).toBeLessThan(0.003);
      }
    }
  });
});
