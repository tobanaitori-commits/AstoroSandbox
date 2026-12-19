// オーロラ（ADR 0047）：地磁気の双極子・磁気地方時・Kp のオーバル・高さの分布・見える範囲
import { describe, expect, it } from 'vitest';
import {
  MAG_POLE,
  auroraSightAtMidnight,
  PROFILE_BLUE,
  PROFILE_GREEN,
  PROFILE_RED,
  bodyVector,
  geomagneticPoleDeg,
  horizonReachDeg,
  magLatDeg,
  magLocalTime,
  ovalBoundsDeg,
  peakGreenKr,
  profilePerKm,
  type V3,
} from '../src/physics/aurora';

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

describe('地磁気の双極子（IGRF-14、2025.0）', () => {
  it('地磁気の北極は 80.8°N・72.8°W（NOAA/BGS の 2025 年の値）', () => {
    const p = geomagneticPoleDeg();
    expect(p.latDeg).toBeCloseTo(80.8, 1);
    expect(p.lonDeg).toBeCloseTo(-72.8, 1);
  });
  it('地磁気緯度：トロムソ約 67°、陸別（北海道）約 35°、東京約 27°', () => {
    expect(magLatDeg(bodyVector(69.65, 18.96))).toBeGreaterThan(66);
    expect(magLatDeg(bodyVector(69.65, 18.96))).toBeLessThan(68);
    expect(magLatDeg(bodyVector(43.47, 143.77))).toBeGreaterThan(33);
    expect(magLatDeg(bodyVector(43.47, 143.77))).toBeLessThan(37);
    expect(magLatDeg(bodyVector(35.68, 139.69))).toBeGreaterThan(25);
    expect(magLatDeg(bodyVector(35.68, 139.69))).toBeLessThan(29);
  });
});

describe('磁気地方時', () => {
  it('太陽の側が 12 時、反対が 0 時、東へ 90° が 18 時', () => {
    // 地磁気の赤道の上の太陽と点
    const e1 = norm(cross(MAG_POLE, [0, 0, 1]));
    const e2 = cross(MAG_POLE, e1);
    const sun = e1;
    expect(magLocalTime(e1, sun)).toBeCloseTo(12, 9);
    expect(Math.min(magLocalTime([-e1[0], -e1[1], -e1[2]], sun), 24 - magLocalTime([-e1[0], -e1[1], -e1[2]], sun))).toBeCloseTo(0, 9);
    // e2 = m × e1：北から見て反時計回り（東）に 90°
    expect(magLocalTime(e2, sun)).toBeCloseTo(18, 9);
  });
});

describe('Kp のオーバル', () => {
  it('赤道側の境：真夜中 66 − 2Kp、正午 75 − Kp。極側は真夜中ほど広い', () => {
    expect(ovalBoundsDeg(0, 0).eqDeg).toBeCloseTo(66, 9);
    expect(ovalBoundsDeg(0, 5).eqDeg).toBeCloseTo(56, 9);
    expect(ovalBoundsDeg(12, 5).eqDeg).toBeCloseTo(70, 9);
    expect(ovalBoundsDeg(0, 9).eqDeg).toBeCloseTo(48, 9);
    const m = ovalBoundsDeg(0, 3);
    const n = ovalBoundsDeg(12, 3);
    expect(m.poleDeg - m.eqDeg).toBeGreaterThan(n.poleDeg - n.eqDeg);
  });
  it('トロムソは Kp 2 の真夜中にオーバルの中（オーロラが頭の上）', () => {
    const lat = magLatDeg(bodyVector(69.65, 18.96));
    const b = ovalBoundsDeg(0, 2);
    expect(lat).toBeGreaterThan(b.eqDeg);
    expect(lat).toBeLessThan(b.poleDeg);
  });
  it('2024 年 5 月（Kp 9）：北海道では北の低い空に赤いオーロラだけ見え、緑は地平線の下。東京では見えない', () => {
    const hok = magLatDeg(bodyVector(43.47, 143.77));
    const tky = magLatDeg(bodyVector(35.68, 139.69));
    const eq = ovalBoundsDeg(0, 9).eqDeg;
    expect(eq - hok).toBeGreaterThan(horizonReachDeg(PROFILE_GREEN.peakKm));
    expect(eq - hok).toBeLessThan(horizonReachDeg(PROFILE_RED.peakKm + 70));
    expect(eq - tky).toBeGreaterThan(horizonReachDeg(PROFILE_RED.peakKm + 70));
  });
  it('明るさ：Kp 0 で 1.2 kR（IBC I）、Kp 4 で約 10 kR（IBC II）、Kp 9 で 100 kR を超える（IBC III）', () => {
    expect(peakGreenKr(0)).toBeCloseTo(1.2, 9);
    expect(peakGreenKr(4)).toBeCloseTo(10.75, 1);
    expect(peakGreenKr(9)).toBeGreaterThan(100);
  });
});

describe('高さの分布', () => {
  it('積分が 1、緑のピークは 110 km、赤は 230 km、青は緑より低い', () => {
    for (const p of [PROFILE_GREEN, PROFILE_RED, PROFILE_BLUE]) {
      let s = 0;
      for (let h = 0; h < 1200; h += 0.25) s += profilePerKm(p, h + 0.125) * 0.25;
      expect(s).toBeCloseTo(1, 3);
    }
    expect(profilePerKm(PROFILE_GREEN, 110)).toBeGreaterThan(profilePerKm(PROFILE_GREEN, 100));
    expect(profilePerKm(PROFILE_GREEN, 110)).toBeGreaterThan(profilePerKm(PROFILE_GREEN, 130));
    expect(PROFILE_BLUE.peakKm).toBeLessThan(PROFILE_GREEN.peakKm);
    expect(PROFILE_RED.peakKm).toBeGreaterThan(200);
  });
});

describe('見え方の目安（真夜中）', () => {
  it('トロムソ Kp 2 は頭の上・Kp 5 は南の空、北海道 Kp 9 は赤だけ、東京 Kp 9 は見えない、北海道 Kp 5 は見えない', () => {
    expect(auroraSightAtMidnight(magLatDeg(bodyVector(69.65, 18.96)), 2)).toBe('overhead');
    expect(auroraSightAtMidnight(magLatDeg(bodyVector(43.47, 143.77)), 9)).toBe('red');
    expect(auroraSightAtMidnight(magLatDeg(bodyVector(35.68, 139.69)), 9)).toBe('none');
    expect(auroraSightAtMidnight(magLatDeg(bodyVector(43.47, 143.77)), 5)).toBe('none');
    // 南半球も地磁気緯度の絶対値で
    expect(auroraSightAtMidnight(-66, 2)).toBe('overhead');
    // Kp 5 ではオーバルがトロムソより赤道側へ下がる（南の空に見える）
    expect(auroraSightAtMidnight(magLatDeg(bodyVector(69.65, 18.96)), 5)).toBe('equatorward');
  });
});

describe('磁力線に沿った写像（ADR 0077）', () => {
  it('基準の高さでは同じ緯度、上の点ほど足元は極側（磁力線は上ほど赤道側へ傾く）', async () => {
    const { footprintMagLatDeg, dipDeg } = await import('../src/physics/aurora');
    expect(footprintMagLatDeg(67, 110)).toBeCloseTo(67, 9);
    expect(footprintMagLatDeg(67, 250)).toBeGreaterThan(67);
    expect(footprintMagLatDeg(-67, 250)).toBeLessThan(-67);
    // 足元 67° の磁力線を 250 km で 66.5°くらい（数十 km 赤道側）
    const lat250 = (Math.acos(Math.cos((67 * Math.PI) / 180) * Math.sqrt(6621 / 6481)) * 180) / Math.PI;
    expect(footprintMagLatDeg(lat250, 250)).toBeCloseTo(67, 9);
    // トロムソ（地磁気緯度約 67°）の伏角は約 78°（実際は 78°）
    expect(dipDeg(67)).toBeGreaterThan(77);
    expect(dipDeg(67)).toBeLessThan(79);
  });
});

describe('サブストーム（ADR 0077）', () => {
  it('成長 → 拡大 → 回復の順で 1 周し、境で明るさ・広がり・脈動が続く', async () => {
    const { substormState, SUBSTORM_GROWTH_S, SUBSTORM_EXPANSION_S, SUBSTORM_CYCLE_S } = await import('../src/physics/aurora');
    expect(substormState(10, 4).phase).toBe('growth');
    expect(substormState(SUBSTORM_GROWTH_S + 10, 4).phase).toBe('expansion');
    expect(substormState(SUBSTORM_GROWTH_S + SUBSTORM_EXPANSION_S + 10, 4).phase).toBe('recovery');
    const e = 1e-6;
    for (const tb of [SUBSTORM_GROWTH_S + SUBSTORM_EXPANSION_S, SUBSTORM_CYCLE_S]) {
      const a = substormState(tb - e, 4);
      const b = substormState(tb + e, 4);
      expect(b.boost).toBeCloseTo(a.boost, 3);
      expect(b.polewardDeg).toBeCloseTo(a.polewardDeg, 3);
      expect(b.pulsation).toBeCloseTo(a.pulsation, 3);
      expect(b.eqShiftDeg).toBeCloseTo(a.eqShiftDeg, 3);
    }
  });
  it('オンセットの 20 秒後には成長相の 2 倍より明るく、嵐ほど大きい。脈動は回復相の後半', async () => {
    const { substormState, SUBSTORM_GROWTH_S, SUBSTORM_EXPANSION_S, SUBSTORM_RECOVERY_S } = await import('../src/physics/aurora');
    expect(substormState(SUBSTORM_GROWTH_S + 20, 4).boost).toBeGreaterThan(2.5);
    expect(substormState(SUBSTORM_GROWTH_S + 20, 8).boost).toBeGreaterThan(substormState(SUBSTORM_GROWTH_S + 20, 2).boost);
    expect(substormState(SUBSTORM_GROWTH_S + SUBSTORM_EXPANSION_S + 0.8 * SUBSTORM_RECOVERY_S, 4).pulsation).toBe(1);
    expect(substormState(SUBSTORM_GROWTH_S + 30, 4).pulsation).toBe(0);
  });
});
