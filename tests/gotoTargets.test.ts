import { describe, expect, it } from 'vitest';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';
import { GOTO_STARS, gotoFixedName, gotoFixedTarget, gotoTargetKey, parseGotoTarget } from '../src/world/gotoTargets';

describe('導入の目標（ADR 0056）', () => {
  it('鍵の行き来', () => {
    for (const k of ['body:3', 'star:Sirius', 'dso:M42']) expect(gotoTargetKey(parseGotoTarget(k)!)).toBe(k);
    expect(parseGotoTarget('star:Nope')).toBeNull();
    expect(parseGotoTarget('body:-1')).toBeNull();
  });
  it('シリウスは赤経 6h45m・赤緯 −16.7°（HYG）', () => {
    const s = gotoFixedTarget({ kind: 'star', name: 'Sirius' })!;
    expect(s.raDeg / 15).toBeCloseTo(6.752, 2);
    expect(s.decDeg).toBeCloseTo(-16.716, 2);
  });
  it('すべての星に日本語・英語の名前がある', () => {
    const J = (ja as unknown as { stars: Record<string, string> }).stars;
    const E = (en as unknown as { stars: Record<string, string> }).stars;
    for (const s of GOTO_STARS) {
      expect(J[s.name], s.name).toBeTruthy();
      expect(E[s.name], s.name).toBeTruthy();
    }
  });
  it('任意の赤経・赤緯（radec）を往復し名前表示できる', () => {
    const key = gotoTargetKey({ kind: 'radec', raDeg: 101.2872, decDeg: -16.7161 });
    expect(key).toBe('radec:101.2872:-16.7161');
    const parsed = parseGotoTarget(key);
    expect(parsed).toEqual({ kind: 'radec', raDeg: 101.2872, decDeg: -16.7161 });
    expect(gotoFixedTarget(parsed!)).toEqual({ raDeg: 101.2872, decDeg: -16.7161 });
    expect(gotoFixedName(parsed!, 'ja')).toContain('6h 45m');
    expect(parseGotoTarget('radec:invalid')).toBeNull();
  });
});
