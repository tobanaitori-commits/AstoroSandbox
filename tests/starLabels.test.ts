import { describe, expect, it } from 'vitest';
import { STAR_LABELS, starLabelMagLimit } from '../src/render/sandbox/skyOverlay';
import { DEFAULT_OVERLAY } from '../src/render/sandbox/skyOverlay';
import { SCENE_OVERLAY_KEYS } from '../src/world/scene';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';

describe('明るい星の名前（ユーザーの要望 2026-12-12）', () => {
  it('広い視野では 1 等星（1.5 等より明るい）だけ、狭いほど暗い名のある星まで', () => {
    expect(starLabelMagLimit(60)).toBeCloseTo(1.5, 6);
    expect(starLabelMagLimit(120)).toBeCloseTo(1.5, 6);
    expect(starLabelMagLimit(6)).toBeGreaterThan(3.05);
  });
  it('1 等星：シリウス・ベガ・デネブ・アルタイル・ベテルギウスなど、明るい順', () => {
    const first = STAR_LABELS.filter((s) => s.mag <= 1.5).map((s) => s.name);
    for (const n of ['Sirius', 'Vega', 'Deneb', 'Altair', 'Betelgeuse', 'Rigel', 'Spica', 'Antares', 'Fomalhaut', 'Regulus']) expect(first).toContain(n);
    expect(STAR_LABELS[0].name).toBe('Sirius');
    for (let i = 1; i < STAR_LABELS.length; i++) expect(STAR_LABELS[i].mag).toBeGreaterThanOrEqual(STAR_LABELS[i - 1].mag);
  });
  it('向きは単位ベクトル。シリウスは天の赤道の南（黄道座標でも南）', () => {
    for (const s of STAR_LABELS) expect(Math.hypot(...s.dir)).toBeCloseTo(1, 9);
    const sirius = STAR_LABELS[0];
    expect(sirius.dir[1]).toBeLessThan(0); // sandbox の y は黄道の北極
  });
  it('すべての星に日本語と英語の名前がある', () => {
    const jaStars = (ja as { stars: Record<string, string> }).stars;
    const enStars = (en as { stars: Record<string, string> }).stars;
    for (const s of STAR_LABELS) {
      expect(jaStars[s.name]).toBeTruthy();
      expect(enStars[s.name]).toBeTruthy();
    }
  });
  it('重ね描きの切り替えに starNames があり、既定で出す。シーンの鍵とそろう', () => {
    expect(DEFAULT_OVERLAY.starNames).toBe(true);
    expect([...SCENE_OVERLAY_KEYS].sort()).toEqual(Object.keys(DEFAULT_OVERLAY).sort());
  });
});
