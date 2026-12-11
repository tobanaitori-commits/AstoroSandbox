// 軌道の線（ユーザーの要望 2026-12-12「表示している太陽系天体に軌道を表示することは可能でしょうか」）：
// 今の位置・速度から親の天体のまわりの接触軌道（2 体の円錐曲線）を折れ線に
import { describe, expect, it } from 'vitest';
import { choosePrimaries, orbitPolyline } from '../src/physics/orbitPath';

const len = (v: readonly number[]) => Math.hypot(v[0], v[1], v[2]);
const pts = (a: readonly number[]) => Array.from({ length: a.length / 3 }, (_, i) => [a[3 * i], a[3 * i + 1], a[3 * i + 2]]);

describe('orbitPolyline', () => {
  it('円軌道：すべての点が半径 r、閉じた輪', () => {
    const r = 2;
    const mu = 3;
    const v = Math.sqrt(mu / r);
    const line = orbitPolyline([r, 0, 0], [0, 0, v], mu, 64);
    const p = pts(line);
    expect(p.length).toBe(65);
    for (const q of p) expect(len(q)).toBeCloseTo(r, 9);
    // 閉じている（最後の点 = 最初の点）
    expect(p[64][0]).toBeCloseTo(p[0][0], 9);
    expect(p[64][2]).toBeCloseTo(p[0][2], 9);
    // 今の位置を通る
    expect(p.some((q) => Math.hypot(q[0] - r, q[1], q[2]) < 1e-9)).toBe(true);
  });

  it('楕円：近点 a(1 − e)・遠点 a(1 + e)、面は角運動量に垂直', () => {
    const mu = 1;
    const rp = 1;
    const e = 0.6;
    const vp = Math.sqrt((mu * (1 + e)) / rp);
    const line = orbitPolyline([0, rp, 0], [vp, 0, 0], mu, 512);
    const rs = pts(line).map(len);
    const a = rp / (1 - e);
    expect(Math.min(...rs)).toBeCloseTo(rp, 4);
    expect(Math.max(...rs)).toBeCloseTo(a * (1 + e), 3);
    for (const q of pts(line)) expect(q[2]).toBeCloseTo(0, 9);
  });

  it('双曲線：開いた枝で、距離は近点の maxR 倍まで', () => {
    const mu = 1;
    const line = orbitPolyline([1, 0, 0], [0, 2, 0], mu, 100, 30);
    const rs = pts(line).map(len);
    expect(rs.every((x) => Number.isFinite(x))).toBe(true);
    expect(Math.min(...rs)).toBeCloseTo(1, 3);
    expect(Math.max(...rs)).toBeLessThanOrEqual(30 + 1e-6);
  });

  it('動いていない・壊れた入力は空', () => {
    expect(orbitPolyline([1, 0, 0], [0, 0, 0], 1, 16)).toEqual([]);
    expect(orbitPolyline([0, 0, 0], [1, 0, 0], 1, 16)).toEqual([]);
  });
});

describe('choosePrimaries（影響圏 r_SOI = d (m/M)^0.4 の入れ子）', () => {
  it('太陽・地球・月：地球は太陽、月は地球のまわり。太陽は親なし', () => {
    const AU = 215;
    const b = [
      { mass: 1, pos: [0, 0, 0] },
      { mass: 3e-6, pos: [AU, 0, 0] },
      { mass: 3.7e-8, pos: [AU + 0.553, 0, 0] },
      { mass: 9.5e-4, pos: [-5.2 * AU, 0, 0] },
      { mass: 1e-12, pos: [-5.2 * AU + 1.2, 0, 0] },
    ];
    expect(choosePrimaries(b)).toEqual([-1, 0, 1, 0, 3]);
  });
  it('衛星の影響圏は親の惑星からの距離で決める（ガニメデの近くを通るエウロパも木星の子）', () => {
    const AU = 215;
    const KM = 1 / 695700;
    const J = -5.2 * AU;
    const b = [
      { mass: 1, pos: [0, 0, 0] },
      { mass: 9.5e-4, pos: [J, 0, 0] },
      // ガニメデ：木星から 107 万 km
      { mass: 7.45e-8, pos: [J + 1.07e6 * KM, 0, 0] },
      // エウロパ：木星から 67 万 km、ガニメデから 40 万 km（太陽からの距離で測る影響圏 ≈ 110 万 km の内側、親からの距離なら ≈ 2.5 万 km の外）
      { mass: 2.4e-8, pos: [J + 0.67e6 * KM, 0, 0] },
    ];
    expect(choosePrimaries(b)).toEqual([-1, 0, 1, 1]);
  });
});
