import { describe, expect, it } from 'vitest';
import { DESCENT_HANDOFF_M, DESCENT_NADIR_PITCH, DESCENT_SECONDS, LANDING_SECONDS, descentPose, landingPose, orbitAnglesOf, standLookBasis, yawFromScreenUp } from '../src/world/landing';

describe('天体に降りるアニメーション（ADR 0035）', () => {
  const from = { distance: 1000, yaw: 3.0, pitch: 0.2 };
  const to = { distance: 1.2, yaw: -3.0, pitch: 0.6 };
  it('始めと終わりは指定の姿勢、終わりで done', () => {
    const a = landingPose(0, from, to);
    expect(a.distance).toBeCloseTo(1000, 9);
    expect(a.yaw).toBeCloseTo(3.0, 12);
    expect(a.done).toBe(false);
    const b = landingPose(LANDING_SECONDS, from, to);
    expect(b.distance).toBeCloseTo(1.2, 9);
    expect(b.pitch).toBeCloseTo(0.6, 12);
    expect(b.done).toBe(true);
    expect(landingPose(LANDING_SECONDS * 2, from, to).done).toBe(true);
  });
  it('距離は対数で単調に縮む（遠くは速く、近くはゆっくり）', () => {
    let prev = Infinity;
    for (let i = 0; i <= 20; i++) {
      const d = landingPose((LANDING_SECONDS * i) / 20, from, to).distance;
      expect(d).toBeLessThanOrEqual(prev + 1e-12);
      prev = d;
    }
    // 中間で幾何平均
    expect(landingPose(LANDING_SECONDS / 2, from, to).distance).toBeCloseTo(Math.sqrt(1000 * 1.2), 6);
  });
  it('方位は近い側を回る（3.0 → −3.0 rad は 2π を越えて 0.28 rad だけ回る）', () => {
    const m = landingPose(LANDING_SECONDS / 2, from, to);
    const d = Math.atan2(Math.sin(m.yaw - 3.0), Math.cos(m.yaw - 3.0));
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(0.2);
  });
  it('向きのベクトルから軌道カメラの角（オフセット = (cos e sin y, sin e, cos e cos y)）', () => {
    const y = 0.7;
    const e = -0.3;
    const v = [Math.cos(e) * Math.sin(y), Math.sin(e), Math.cos(e) * Math.cos(y)];
    const r = orbitAnglesOf(v);
    expect(r.yaw).toBeCloseTo(y, 12);
    expect(r.pitch).toBeCloseTo(e, 12);
  });
});

describe('ダブルクリックした地表の点の緯度・経度（ADR 0035）', () => {
  it('rockyStandPose の上向きから緯度・経度を戻す（自転・傾きつき）', async () => {
    const { rockyStandPose, siteFromDirection } = await import('../src/render/sandbox/closeRouting');
    for (const [lat, lon] of [[35, 0], [-20, 100], [60, -45], [0, 179]]) {
      const up = rockyStandPose(23.44, 1.234, lat, 1, 0, lon).up;
      const s = siteFromDirection(23.44, 1.234, up);
      expect(s.latDeg).toBeCloseTo(lat, 9);
      expect(Math.cos(((s.lonDeg - lon) * Math.PI) / 180)).toBeCloseTo(1, 12);
      expect(s.lonDeg).toBeGreaterThanOrEqual(-180);
      expect(s.lonDeg).toBeLessThanOrEqual(180);
    }
  });
  it('光線と球の交点（手前の点）', async () => {
    const { raySphereHit } = await import('../src/world/landing');
    const h = raySphereHit([0, 0, 10], [0, 0, -1], [0, 0, 0], 2)!;
    expect(h[2]).toBeCloseTo(2, 12);
    expect(raySphereHit([0, 0, 10], [0, 1, 0], [0, 0, 0], 2)).toBeNull();
  });
});

// 宇宙から地表へ切れ目なく降りる（ADR 0052）
describe('地表への降下（ADR 0052）', () => {
  it('高度は引き継ぎの高度から立つ高度へ対数で単調に下がり、終わりで done', () => {
    const a = descentPose(0, DESCENT_HANDOFF_M, 50, 0.15);
    expect(a.altitudeM).toBeCloseTo(DESCENT_HANDOFF_M, 6);
    expect(a.pitch).toBeCloseTo(-DESCENT_NADIR_PITCH, 12);
    let prev = Infinity;
    for (let i = 0; i <= 40; i++) {
      const h = descentPose((DESCENT_SECONDS * i) / 40, DESCENT_HANDOFF_M, 50, 0.15).altitudeM;
      expect(h).toBeLessThanOrEqual(prev + 1e-9);
      prev = h;
    }
    const b = descentPose(DESCENT_SECONDS, DESCENT_HANDOFF_M, 50, 0.15);
    expect(b.altitudeM).toBeCloseTo(50, 6);
    expect(b.pitch).toBeCloseTo(0.15, 12);
    expect(b.done).toBe(true);
  });
  it('見下ろしたまま下がり、後半で地平線へ起こす（前半 30% は真下のまま）', () => {
    expect(descentPose(0.3 * DESCENT_SECONDS, DESCENT_HANDOFF_M, 50, 0.15).pitch).toBeCloseTo(-DESCENT_NADIR_PITCH, 12);
    const mid = descentPose(0.65 * DESCENT_SECONDS, DESCENT_HANDOFF_M, 50, 0.15).pitch;
    expect(mid).toBeGreaterThan(-DESCENT_NADIR_PITCH);
    expect(mid).toBeLessThan(0.15);
  });
  it('立つ視点の方位：宇宙のカメラの画面の上向きの水平の向き（北 0・東 π/2）', () => {
    const east = [1, 0, 0];
    const north = [0, 1, 0];
    const up = [0, 0, 1];
    expect(yawFromScreenUp([0, 1, 0], east, north, up)).toBeCloseTo(0, 12);
    expect(yawFromScreenUp([1, 0, 0.3], east, north, up)).toBeCloseTo(Math.PI / 2, 12);
    expect(Math.abs(yawFromScreenUp([0, -1, 0], east, north, up))).toBeCloseTo(Math.PI, 12);
  });
  it('立つ視点の向き：視線と画面の上向きは直交、真下を見ても上向きはその方位の水平の向き、水平なら天頂', () => {
    const e = [1, 0, 0];
    const n = [0, 1, 0];
    const u = [0, 0, 1];
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const [y, p] of [[0.7, -Math.PI / 2], [0.7, 0], [2, 0.4], [-1, -1.2]]) {
      const b = standLookBasis(y, p, e, n, u);
      expect(dot(b.fwd, b.up)).toBeCloseTo(0, 12);
      expect(Math.hypot(...b.up)).toBeCloseTo(1, 12);
    }
    const nadir = standLookBasis(0.7, -Math.PI / 2, e, n, u);
    expect(nadir.fwd[2]).toBeCloseTo(-1, 12);
    expect(Math.atan2(nadir.up[0], nadir.up[1])).toBeCloseTo(0.7, 12);
    expect(standLookBasis(0.7, 0, e, n, u).up[2]).toBeCloseTo(1, 12);
  });
});
