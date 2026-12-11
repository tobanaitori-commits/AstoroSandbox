import { describe, expect, it } from 'vitest';
import { altAzOf, formatDec, formatRa, raDecOf, sandboxDirFromRaDec, slewStep } from '../src/world/pointing';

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
