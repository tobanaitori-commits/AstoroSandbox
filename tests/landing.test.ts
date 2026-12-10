import { describe, expect, it } from 'vitest';
import { LANDING_SECONDS, landingPose, orbitAnglesOf } from '../src/world/landing';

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
