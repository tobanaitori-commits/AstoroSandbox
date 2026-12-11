// オービットカメラのリグ：極を越えて回せる（freePitch、ユーザーの要望 2026-12-11「添付の状態よりも下に回転できない」）
import { describe, expect, it } from 'vitest';
import { OrbitCameraRig, orbitUp } from '../src/core/cameraRig';

describe('OrbitCameraRig.rotate', () => {
  it('ふだんはピッチが ±90° の手前で止まる', () => {
    const r = new OrbitCameraRig();
    r.rotate(0, 1000);
    expect(r.pitch).toBeLessThan(Math.PI / 2);
    expect(r.pitch).toBeGreaterThan(Math.PI / 2 - 0.01);
  });

  it('freePitch では極を越えて回り続け、(−π, π] に回す', () => {
    const r = new OrbitCameraRig();
    r.freePitch = true;
    r.rotate(0, 400); // 2 rad
    expect(r.pitch).toBeCloseTo(2, 9);
    r.rotate(0, 400); // 4 rad → 4 − 2π
    expect(r.pitch).toBeCloseTo(4 - 2 * Math.PI, 9);
  });

  it('極を越えて逆さまのときは、横のドラッグの向きを反転する（画面で見た向きと回る向きをそろえる）', () => {
    const a = new OrbitCameraRig();
    a.freePitch = true;
    a.rotate(100, 0);
    const b = new OrbitCameraRig();
    b.freePitch = true;
    b.pitch = 2.5;
    b.rotate(100, 0);
    expect(Math.sign(b.yaw)).toBe(-Math.sign(a.yaw));
  });
});

describe('orbitUp（カメラの画面の上向き = 位置のピッチの微分）', () => {
  it('ピッチ 0 では +Y、極では水平、極を越えると下向き', () => {
    const u0 = orbitUp(0.3, 0);
    expect(u0[0]).toBeCloseTo(0, 12);
    expect(u0[1]).toBeCloseTo(1, 12);
    expect(u0[2]).toBeCloseTo(0, 12);
    expect(orbitUp(0, Math.PI / 2)[1]).toBeCloseTo(0, 12);
    expect(orbitUp(0, 2.5)[1]).toBeLessThan(0);
  });

  it('視線（注視点への向き）と直交する', () => {
    for (const [y, p] of [[0.4, 0.2], [1.3, 1.5], [-2, 2.8], [3, -1.9]]) {
      const cp = Math.cos(p);
      const off = [cp * Math.sin(y), Math.sin(p), cp * Math.cos(y)];
      const u = orbitUp(y, p);
      expect(off[0] * u[0] + off[1] * u[1] + off[2] * u[2]).toBeCloseTo(0, 12);
      expect(Math.hypot(u[0], u[1], u[2])).toBeCloseTo(1, 12);
    }
  });
});
