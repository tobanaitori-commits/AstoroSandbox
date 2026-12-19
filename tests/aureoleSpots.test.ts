// 光暈を見えている円盤から出す（ADR 0029 追記 2026-12-16）：細い三日月・ダイヤモンドリングでは、光暈は残った光のそばに集まり、
// 月の反対側は暗い。単位：角度 rad、位置は任意（観測者と遮蔽天体で同じ）。
import { describe, expect, it } from 'vitest';
import { AUREOLE_K, AUREOLE_SPOTS_MAX, EYE_GLARE_K, LENS_GLARE_K, aureoleSpots, baumbachCorona } from '../src/physics/eclipse';

const ALPHA = 0.00465;
const SUN: [number, number, number] = [0, 0, 1];
/** 太陽の向きから x 方向へ角 off [rad] ずれた所に、見かけの半径 beta の月（距離 1） */
const moonAt = (off: number, beta: number) => ({ pos: [Math.sin(off), 0, Math.cos(off)] as [number, number, number], radius: Math.sin(beta) });
const ang = (a: readonly number[], b: readonly number[]) => Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(a[0], a[1], a[2]) / Math.hypot(b[0], b[1], b[2])));

describe('aureoleSpots', () => {
  it('遮蔽がなければ太陽の中心の 1 点（重み 1）', () => {
    const s = aureoleSpots([0, 0, 0], SUN, ALPHA, []);
    expect(s).toHaveLength(1);
    expect(ang(s[0], SUN)).toBeLessThan(1e-9);
    expect(s[0][3]).toBe(1);
  });
  it('点の数は AUREOLE_SPOTS_MAX 以下、重みの和は 1', () => {
    const s = aureoleSpots([0, 0, 0], SUN, ALPHA, [moonAt(0.5 * ALPHA, 1.03 * ALPHA)]);
    expect(s.length).toBeGreaterThan(0);
    expect(s.length).toBeLessThanOrEqual(AUREOLE_SPOTS_MAX);
    expect(s.reduce((a, p) => a + p[3], 0)).toBeCloseTo(1, 9);
  });
  it('三日月：光の点は月の中心と反対の縁の側（−x）に寄る', () => {
    const s = aureoleSpots([0, 0, 0], SUN, ALPHA, [moonAt(0.3 * ALPHA, 1.03 * ALPHA)]);
    const cx = s.reduce((a, p) => a + p[0] * p[3], 0);
    expect(cx).toBeLessThan(-0.5 * ALPHA);
  });
  it('ダイヤモンドリング（標本に掛からない細いビーズ）：月の中心から最も遠い縁の 1 点', () => {
    const s = aureoleSpots([0, 0, 0], SUN, ALPHA, [moonAt(0.032 * ALPHA, 1.03 * ALPHA)]);
    expect(s).toHaveLength(1);
    expect(s[0][0]).toBeCloseTo(-Math.sin(ALPHA), 6);
    expect(Math.abs(s[0][1])).toBeLessThan(1e-9);
  });
  it('皆既の中心（月が同心で大きい）：光の点なし', () => {
    expect(aureoleSpots([0, 0, 0], SUN, ALPHA, [moonAt(0, 1.03 * ALPHA)])).toHaveLength(0);
  });
  it('レンズのにじみ：皆既の 6 秒前（見えている割合 2×10⁻⁴）でも月の中心の手前の光はコロナの内側の 1/4 より暗い（写真の黒い月）', () => {
    const v = 2e-4;
    // 光の点は太陽の縁、月の中心までは約 α：面輝度の比は v π K α² / α² = v π K
    const front = (k: number) => v * Math.PI * k;
    expect(front(AUREOLE_K + LENS_GLARE_K)).toBeLessThan(0.25 * baumbachCorona(1.05));
    // 目のにじみ（Stiles–Holladay）のままだとコロナと同じくらいになり、月が灰色に見えていた
    expect(front(AUREOLE_K + EYE_GLARE_K)).toBeGreaterThan(0.5 * baumbachCorona(1.05));
  });
});
