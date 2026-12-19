import { describe, expect, it } from 'vitest';
import {
  ASCENT_SECONDS,
  DESCENT_HANDOFF_M,
  DESCENT_NADIR_PITCH,
  DESCENT_SECONDS,
  LANDING_SECONDS,
  ascentPose,
  basisToQuat,
  descentPose,
  flightDuration,
  flightPose,
  flightProgress,
  handoffAltitudeM,
  landingPose,
  orbitAnglesOf,
  quatSlerp,
  quatToBasis,
  standLookBasis,
  yawFromScreenUp,
} from '../src/world/landing';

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

describe('シームレス飛行と宇宙への連続上昇離脱', () => {
  it('flightProgress: 両端 0・1、単調増加、C¹ 連続、小さい eps で端の歩幅がスケールに比例', () => {
    expect(flightProgress(0, 1e-4, 1e-5)).toBe(0);
    expect(flightProgress(1, 1e-4, 1e-5)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const w = flightProgress(i / 100, 1e-4, 1e-5);
      expect(w).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = w;
    }
    // sMid 境界を含む全区間で右微係数と左微係数の比が大きく跳ばない（C¹ 連続）
    const h = 1e-5;
    for (let i = 1; i < 40; i++) {
      const x = i / 40;
      const dL = (flightProgress(x, 0.01, 0.002) - flightProgress(x - h, 0.01, 0.002)) / h;
      const dR = (flightProgress(x + h, 0.01, 0.002) - flightProgress(x, 0.01, 0.002)) / h;
      if (Math.max(dL, dR) > 1e-3) {
        expect(Math.abs(dL - dR) / Math.max(dL, dR)).toBeLessThan(0.01);
      }
    }
    expect(flightProgress(0.05, 1e-5, 1e-2)).toBeLessThan(flightProgress(0.05, 1e-2, 1e-5));
  });

  it('basisToQuat / quatToBasis / quatSlerp: 基底が往復し 180 度反転も最短弧で単位長のまま', () => {
    const fwd = [0.3, -0.4, -0.866];
    const up = [0.1, 0.95, -0.2];
    const q = basisToQuat(fwd, up);
    const back = quatToBasis(q);
    const lFwd = Math.hypot(...fwd);
    expect(back.fwd[0]).toBeCloseTo(fwd[0] / lFwd, 10);
    expect(back.fwd[1]).toBeCloseTo(fwd[1] / lFwd, 10);
    expect(back.fwd[2]).toBeCloseTo(fwd[2] / lFwd, 10);
    expect(back.fwd[0] * back.up[0] + back.fwd[1] * back.up[1] + back.fwd[2] * back.up[2]).toBeCloseTo(0, 12);

    const qOpp = basisToQuat([-fwd[0], -fwd[1], -fwd[2]], up);
    const mid = quatToBasis(quatSlerp(q, qOpp, 0.5));
    expect(Math.hypot(...mid.fwd)).toBeCloseTo(1, 12);
    expect(Math.hypot(...mid.up)).toBeCloseTo(1, 12);
    expect(mid.fwd[0] * mid.up[0] + mid.fwd[1] * mid.up[1] + mid.fwd[2] * mid.up[2]).toBeCloseTo(0, 12);
  });

  it('flightPose: 開始時の向き・位置がスナップせず、到着時に目標方向と距離へ一致する', () => {
    const dur = flightDuration(500, 0.05);
    const opts = {
      fromPos: [-400, 120, 200] as const,
      fromFwd: [0.2, -0.1, -0.97] as const,
      fromUp: [0, 1, 0] as const,
      targetCenter: [100, 0, -50] as const,
      toDir: [0, 0.6, 0.8] as const,
      toDistance: 0.03,
      startLocalScale: 0.05,
      bodyRadius: 0.01,
    };
    const p0 = flightPose(0, dur, opts);
    expect(p0.done).toBe(false);
    expect(p0.pos[0]).toBeCloseTo(opts.fromPos[0], 10);
    expect(p0.pos[1]).toBeCloseTo(opts.fromPos[1], 10);
    expect(p0.pos[2]).toBeCloseTo(opts.fromPos[2], 10);
    const lf = Math.hypot(...opts.fromFwd);
    expect(p0.fwd[0]).toBeCloseTo(opts.fromFwd[0] / lf, 10);
    expect(p0.fwd[1]).toBeCloseTo(opts.fromFwd[1] / lf, 10);
    expect(p0.fwd[2]).toBeCloseTo(opts.fromFwd[2] / lf, 10);

    const p1 = flightPose(dur, dur, opts);
    expect(p1.done).toBe(true);
    const lu = Math.hypot(...opts.toDir);
    const u1 = [opts.toDir[0] / lu, opts.toDir[1] / lu, opts.toDir[2] / lu];
    expect(p1.pos[0]).toBeCloseTo(opts.targetCenter[0] + opts.toDistance * u1[0], 10);
    expect(p1.pos[1]).toBeCloseTo(opts.targetCenter[1] + opts.toDistance * u1[1], 10);
    expect(p1.pos[2]).toBeCloseTo(opts.targetCenter[2] + opts.toDistance * u1[2], 10);
    expect(p1.fwd[0]).toBeCloseTo(-u1[0], 10);
    expect(p1.fwd[1]).toBeCloseTo(-u1[1], 10);
    expect(p1.fwd[2]).toBeCloseTo(-u1[2], 10);
  });

  it('flightPose: 反対側（toDir = -u0）へ回る時も天体中心へ突っ込まないクリアランスがある', () => {
    const pMid = flightPose(0.5 * 2, 2, {
      fromPos: [0, 0, 5],
      fromFwd: [0, 0, -1],
      fromUp: [0, 1, 0],
      targetCenter: [0, 0, 0],
      toDir: [0, 0, -1],
      toDistance: 2,
      startLocalScale: 2,
      bodyRadius: 1,
    });
    expect(Math.hypot(...pMid.pos)).toBeGreaterThan(2.5);
  });

  it('flightPose: 地表付近からの離脱（toDistance > d0）は単調に遠ざかりつつ向きが連続変化する', () => {
    const opts = {
      fromPos: [0, 0, 1.005] as const,
      fromFwd: [0, 1, 0] as const,
      fromUp: [0, 0, 1] as const,
      targetCenter: [0, 0, 0] as const,
      toDir: [0, 0, 1] as const,
      toDistance: 3,
      startLocalScale: 0.005,
      bodyRadius: 1,
      turnFraction: 0.85,
    };
    let prevR = 1.0;
    for (let i = 0; i <= 20; i++) {
      const p = flightPose((1.8 * i) / 20, 1.8, opts);
      const r = Math.hypot(...p.pos);
      expect(r).toBeGreaterThanOrEqual(prevR - 1e-12);
      prevR = r;
    }
    expect(prevR).toBeCloseTo(3, 10);
  });

  it('ascentPose と handoffAltitudeM: 単調に上昇して真下へ向く', () => {
    expect(handoffAltitudeM(6_371_000, false)).toBe(DESCENT_HANDOFF_M);
    expect(handoffAltitudeM(60_268_000, true)).toBeCloseTo(241_072, 0);
    expect(handoffAltitudeM(71_492_000, true)).toBe(250_000);
    let prevAlt = 0;
    for (let i = 0; i <= 20; i++) {
      const a = ascentPose((ASCENT_SECONDS * i) / 20, 50, DESCENT_HANDOFF_M, 0.15);
      expect(a.altitudeM).toBeGreaterThanOrEqual(prevAlt - 1e-9);
      prevAlt = a.altitudeM;
    }
    const end = ascentPose(ASCENT_SECONDS, 50, DESCENT_HANDOFF_M, 0.15);
    expect(end.done).toBe(true);
    expect(end.altitudeM).toBeCloseTo(DESCENT_HANDOFF_M, 6);
    expect(end.pitch).toBeCloseTo(-DESCENT_NADIR_PITCH, 12);
  });
});
