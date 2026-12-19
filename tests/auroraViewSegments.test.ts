/**
 * 地表に立つ視点のオーロラの積分区間（auroraGlsl.ts の auroraViewSegments、GLSL の au_viewSegments と同じ式）。
 * 座標：惑星の中心が原点・半径 1（無次元）。高さは R = 6371 km で換算。
 */
import { describe, expect, it } from 'vitest';
import { auroraViewSegments } from '../src/render/rocky/auroraGlsl';

const R = 6371;
const r = (km: number) => 1 + km / R;
const RB = r(85);
const RS = r(180);
const RT = r(450);
const norm = (v: [number, number, number]): [number, number, number] => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

describe('auroraViewSegments（地表に立つ視点のオーロラの積分区間、ADR 0091 追記）', () => {
  it('地上から真上：85→180 km と 180→450 km の 2 区間（今までの見上げる積分と同じ）', () => {
    const s = auroraViewSegments([0, r(0.002), 0], [0, 1, 0], 1e9, RB, RS, RT);
    expect(s.a[0] * R).toBeCloseTo(85 - 0.002, 3);
    expect(s.a[1] * R).toBeCloseTo(180 - 0.002, 3);
    expect(s.b[0]).toBeCloseTo(s.a[1], 9);
    expect(s.b[1] * R).toBeCloseTo(450 - 0.002, 3);
  });
  it('地上から地面に当たる視線：区間なし（地面の裏側の発光を拾わない）', () => {
    const s = auroraViewSegments([0, r(0.002), 0], norm([1, -0.1, 0]), 0.5 / R, RB, RS, RT);
    expect(s.a[1] - s.a[0]).toBeLessThanOrEqual(0);
    expect(s.b[1] - s.b[0]).toBeLessThanOrEqual(0);
  });
  it('高度 300 km（発光の層の中）から地平線の上をかすめる視線：目の位置から層の外まで', () => {
    // 接点の高さ 100 km：sin(伏角) = (R+100)/(R+300)
    const ro: [number, number, number] = [0, r(300), 0];
    const c = r(100) / r(300);
    const rd = norm([c, -Math.sqrt(1 - c * c), 0]);
    const s = auroraViewSegments(ro, rd, 1e9, RB, RS, RT);
    expect(s.a[0]).toBe(0);
    expect(s.b[1]).toBeGreaterThan(s.a[1]);
    // 層の上端（450 km）の遠い側の出口まで：目から接点まで + 接点から出口まで
    const far = Math.sqrt(r(300) ** 2 - r(100) ** 2) + Math.sqrt(r(450) ** 2 - r(100) ** 2);
    expect(s.b[1]).toBeCloseTo(far, 6);
  });
  it('高度 300 km から真下：85 km の球に入る所で止まる（地面の手前）', () => {
    const s = auroraViewSegments([0, r(300), 0], [0, -1, 0], (300 / R) * 0.999, RB, RS, RT);
    expect(s.a[0]).toBe(0);
    expect(s.b[1] * R).toBeCloseTo(300 - 85, 3);
  });
  it('高度 600 km（層の上）から縁をかすめる視線：層に入る所から', () => {
    const ro: [number, number, number] = [0, r(600), 0];
    const c = r(100) / r(600);
    const rd = norm([c, -Math.sqrt(1 - c * c), 0]);
    const s = auroraViewSegments(ro, rd, 1e9, RB, RS, RT);
    const enter = Math.sqrt(r(600) ** 2 - r(100) ** 2) - Math.sqrt(r(450) ** 2 - r(100) ** 2);
    expect(s.a[0]).toBeCloseTo(enter, 6);
  });
});
