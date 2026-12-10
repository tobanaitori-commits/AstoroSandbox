// 準惑星・小惑星・彗星（ADR 0042）：普遍変数のケプラーで元期から日時へ進める
import { describe, expect, it } from 'vitest';
import { GAUSS_MU, SMALL_BODIES, keplerUniversal, smallBodyHelioState } from '../src/world/smallBodies';

type V = [number, number, number];
const norm = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const angDeg = (a: readonly number[], b: readonly number[]) => (Math.acos(Math.min(1, dot(a, b) / (norm(a) * norm(b)))) * 180) / Math.PI;

describe('普遍変数のケプラー', () => {
  it('円軌道：1/4 周で 90° 進む', () => {
    const v = Math.sqrt(GAUSS_MU);
    const P = 2 * Math.PI / Math.sqrt(GAUSS_MU);
    const s = keplerUniversal([1, 0, 0], [0, v, 0], GAUSS_MU, P / 4);
    expect(s.pos[0]).toBeCloseTo(0, 9);
    expect(s.pos[1]).toBeCloseTo(1, 9);
    expect(s.vel[0]).toBeCloseTo(-v, 9);
  });
  it('楕円（e = 0.967）・双曲線（e = 3）・放物線に近い軌道でエネルギーと角運動量が保たれる、戻すと元に戻る', () => {
    for (const [r0, v0] of [
      [[0.586, 0, 0], [0, 0.0315, 0.003]],
      [[1.4, 0.2, 0], [-0.01, 0.045, 0.005]],
      [[1, 0, 0], [0, Math.sqrt(2 * GAUSS_MU) * 1.0000001, 0]],
    ] as [V, V][]) {
      const E0 = dot(v0, v0) / 2 - GAUSS_MU / norm(r0);
      const h0 = cross(r0, v0);
      for (const dt of [3, 100, 2000, -500]) {
        const s = keplerUniversal(r0, v0, GAUSS_MU, dt);
        const E = dot(s.vel, s.vel) / 2 - GAUSS_MU / norm(s.pos);
        expect(Math.abs(E - E0)).toBeLessThan(1e-10 * Math.max(1, Math.abs(E0)) + 1e-12);
        const h = cross(s.pos, s.vel);
        for (let k = 0; k < 3; k++) expect(h[k]).toBeCloseTo(h0[k], 10);
        const back = keplerUniversal(s.pos, s.vel, GAUSS_MU, -dt);
        for (let k = 0; k < 3; k++) expect(back.pos[k]).toBeCloseTo(r0[k], 7);
      }
    }
  });
});

describe('同梱のデータ', () => {
  const get = (k: string) => SMALL_BODIES.find((b) => b.key === k)!;
  it('準惑星・小惑星・彗星が入っている', () => {
    for (const k of ['ceres', 'eris', 'vesta', 'itokawa', 'ryugu', 'bennu', 'halley', 'hale-bopp', 'neowise', 'oumuamua']) expect(get(k), k).toBeDefined();
  });
  it('ハレー彗星の 1986-02-09 の近日点距離 0.587 au（1%）', () => {
    const s = smallBodyHelioState(get('halley'), Date.UTC(1986, 1, 9, 11))!;
    expect(norm(s.pos)).toBeGreaterThan(0.581);
    expect(norm(s.pos)).toBeLessThan(0.593);
  });
  it('ヘール・ボップ彗星の 1997-04-01 の近日点距離 0.914 au（1%）', () => {
    const s = smallBodyHelioState(get('hale-bopp'), Date.UTC(1997, 3, 1, 5))!;
    expect(Math.abs(norm(s.pos) - 0.914)).toBeLessThan(0.009);
  });
  it('隣り合う 2 つの元期から真ん中の日時へ進めた位置が 0.5° 以内で合う（摂動を無視する誤差の目安）', () => {
    for (const k of ['ceres', 'vesta', 'eros', 'halley', 'encke']) {
      const b = get(k);
      const i = Math.floor(b.states.length / 2);
      const a = b.states[i];
      const c = b.states[i + 1];
      const mid = (a[0] + c[0]) / 2;
      const fromA = keplerUniversal([a[1], a[2], a[3]], [a[4], a[5], a[6]], GAUSS_MU, mid - a[0]);
      const fromC = keplerUniversal([c[1], c[2], c[3]], [c[4], c[5], c[6]], GAUSS_MU, mid - c[0]);
      expect(angDeg(fromA.pos, fromC.pos), k).toBeLessThan(0.5);
    }
  });
});
