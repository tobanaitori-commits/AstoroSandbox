import { describe, expect, it } from 'vitest';
import {
  altAzOf,
  jogRaDec,
  jogCurve,
  jogSpanDeg,
  raDecFieldStep,
  decDegToDms,
  dmsToDecDeg,
  formatDec,
  formatRa,
  hmsToRaDeg,
  raDecOf,
  raDegToHms,
  sandboxDirFromRaDec,
  slewStep,
  stepRaDecDeg,
} from '../src/world/pointing';

const DEG = Math.PI / 180;
const local = { east: [1, 0, 0], north: [0, 0, -1], up: [0, 1, 0] };

describe('向きの読み（ADR 0056：どこを向いているか）', () => {
  it('方位は北から東へ、高度は地平線から', () => {
    const a = altAzOf([1, 1, 0], local);
    expect(a.az / DEG).toBeCloseTo(90, 9);
    expect(a.alt / DEG).toBeCloseTo(45, 9);
    const b = altAzOf([0, 0, 1], local);
    expect(b.az / DEG).toBeCloseTo(180, 9);
    expect(b.alt).toBeCloseTo(0, 9);
  });
  it('赤経・赤緯 → sandbox の向き → 赤経・赤緯 が戻る（シリウス・北極星）', () => {
    for (const [ra, dec] of [
      [101.28722, -16.71612],
      [37.95, 89.26],
    ]) {
      const r = raDecOf(sandboxDirFromRaDec(ra, dec));
      expect(r.ra / DEG).toBeCloseTo(ra, 6);
      expect(r.dec / DEG).toBeCloseTo(dec, 6);
    }
  });
  it('春分点は sandbox の +x、天の北極は黄道の北極から 23.44° 傾く', () => {
    const v = sandboxDirFromRaDec(0, 0);
    expect(v[0]).toBeCloseTo(1, 12);
    const p = sandboxDirFromRaDec(0, 90);
    expect(Math.acos(p[1]) / DEG).toBeCloseTo(23.4393, 3);
  });
  it('赤経・赤緯の文字', () => {
    expect(formatRa(101.28722 * DEG)).toBe('6h 45m 09s');
    expect(formatDec(-16.71612 * DEG)).toBe('−16° 42′ 58″');
  });
});

describe('導入（slewStep）', () => {
  it('1 歩は最大の角度まで、着けば arrived', () => {
    let cur = { yaw: 0, pitch: 0 };
    const tgt = { yaw: 90 * DEG, pitch: 30 * DEG };
    let steps = 0;
    for (; steps < 1000; steps++) {
      const s = slewStep(cur, tgt, 5 * DEG);
      const moved = Math.hypot((s.yaw - cur.yaw) * Math.cos(cur.pitch), s.pitch - cur.pitch);
      expect(moved).toBeLessThanOrEqual(5 * DEG + 1e-9);
      cur = s;
      if (s.arrived) break;
    }
    expect(steps).toBeLessThan(40);
    expect(cur.yaw).toBeCloseTo(tgt.yaw, 9);
    expect(cur.pitch).toBeCloseTo(tgt.pitch, 9);
  });
  it('方位は近い向きへ回る（350° → 10° は 20° 分）', () => {
    const s = slewStep({ yaw: 350 * DEG, pitch: 0 }, { yaw: 10 * DEG, pitch: 0 }, 5 * DEG);
    expect(s.yaw / DEG).toBeCloseTo(355, 9);
  });
});

describe('赤経・赤緯の変換と微動 (HMS/DMS/stepRaDecDeg)', () => {
  it('raDegToHms / hmsToRaDeg と decDegToDms / dmsToDecDeg が往復する', () => {
    const ra = 101.28722;
    const hms = raDegToHms(ra);
    expect(hms).toEqual({ h: 6, m: 45, s: 9 });
    expect(hmsToRaDeg(hms.h, hms.m, hms.s)).toBeCloseTo(ra, 2);

    const dec = -16.71612;
    const dms = decDegToDms(dec);
    expect(dms).toEqual({ sign: -1, d: 16, m: 42, s: 58 });
    expect(dmsToDecDeg(dms.sign, dms.d, dms.m, dms.s)).toBeCloseTo(dec, 2);
  });

  it('stepRaDecDeg は RA を 0..360° で折り返し、Dec を ±90° に丸める', () => {
    expect(stepRaDecDeg(359.5, 89.5, 1.0, 2.0)).toEqual({ raDeg: 0.5, decDeg: 90 });
    expect(stepRaDecDeg(0.5, -89.5, -1.5, -2.0)).toEqual({ raDeg: 359, decDeg: -90 });
  });
});

describe('宇宙での導入（ADR 0089）：カメラの位置を変えずに向きだけ回す', () => {
  it('注視点を目標の向きに置き直し、カメラの位置は保つ', async () => {
    const { spaceAimPose, orbitOffsetDir, normalizeOrbitAngles } = await import('../src/world/pointing');
    const cam = [3, -2, 5];
    const dist = 7;
    for (const d of [
      [1, 0, 0],
      [0, 0, -1],
      [0.3, 0.9, -0.2],
      [-0.5, -0.7, 0.4],
    ]) {
      const pose = spaceAimPose(cam, dist, d);
      const off = orbitOffsetDir(pose.yaw, pose.pitch);
      // 位置 = 注視点 + 距離 × 向き が元のカメラの位置
      const pos = [pose.target[0] + off[0] * dist, pose.target[1] + off[1] * dist, pose.target[2] + off[2] * dist];
      for (let i = 0; i < 3; i++) expect(pos[i]).toBeCloseTo(cam[i], 9);
      // 視線（カメラ → 注視点）が目標の向き
      const l = Math.hypot(d[0], d[1], d[2]);
      for (let i = 0; i < 3; i++) expect(-off[i]).toBeCloseTo(d[i] / l, 9);
    }
    // 極を越えたピッチ（自由なピッチ）を、同じ向きの ±90° の中へ戻す
    const n = normalizeOrbitAngles(0.4, 2.0);
    const a = orbitOffsetDir(0.4, 2.0);
    const b = orbitOffsetDir(n.yaw, n.pitch);
    expect(Math.abs(n.pitch)).toBeLessThanOrEqual(Math.PI / 2);
    for (let i = 0; i < 3; i++) expect(b[i]).toBeCloseTo(a[i], 9);
  });
});

describe('赤経・赤緯をホイールとスライダーで合わせる（ADR 0091）', () => {
  it('raDecFieldStep: each field moves by one of its own units', () => {
    expect(raDecFieldStep('raH')).toEqual({ dRaDeg: 15, dDecDeg: 0 });
    expect(raDecFieldStep('raM')).toEqual({ dRaDeg: 0.25, dDecDeg: 0 });
    expect(raDecFieldStep('raS').dRaDeg).toBeCloseTo(15 / 3600, 12);
    expect(raDecFieldStep('decD')).toEqual({ dRaDeg: 0, dDecDeg: 1 });
    expect(raDecFieldStep('decM').dDecDeg).toBeCloseTo(1 / 60, 12);
    expect(raDecFieldStep('decS').dDecDeg).toBeCloseTo(1 / 3600, 12);
  });

  it('jogRaDec: the RA offset is an angle on the sky (÷ cos δ), wraps RA and clamps Dec', () => {
    const a = jogRaDec({ raDeg: 100, decDeg: 60 }, 1, 0);
    expect(a.raDeg).toBeCloseTo(102, 9);
    expect(a.decDeg).toBe(60);
    expect(jogRaDec({ raDeg: 359.5, decDeg: 0 }, 1, 0).raDeg).toBeCloseTo(0.5, 9);
    expect(jogRaDec({ raDeg: 10, decDeg: 89.5 }, 0, 2).decDeg).toBe(90);
    // 極の近くでも RA が飛びすぎない（cos δ は 0.1 まで）
    expect(jogRaDec({ raDeg: 10, decDeg: 89.9 }, 1, 0).raDeg).toBeCloseTo(20, 9);
  });

  it('jogSpanDeg: half range is two fields of view, bounded to [10″, 30°]', () => {
    expect(jogSpanDeg(1.9)).toBeCloseTo((2 * 1.9) / 60, 12);
    expect(jogSpanDeg(0.05)).toBeCloseTo(10 / 3600, 12);
    expect(jogSpanDeg(60 * 20)).toBe(30);
  });

  it('jogCurve: cubic, odd, fine near the centre and full span at the ends', () => {
    expect(jogCurve(0)).toBe(0);
    expect(jogCurve(1)).toBe(1);
    expect(jogCurve(-1)).toBe(-1);
    expect(jogCurve(0.5)).toBeCloseTo(0.125, 12);
    expect(jogCurve(-0.1)).toBeCloseTo(-0.001, 12);
  });
});
