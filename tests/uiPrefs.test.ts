import { describe, expect, it } from 'vitest';
import { levelAtLeast, parseDetail } from '../src/ui/uiPrefs';

describe('見る・遊ぶ・調べる（ADR 0104）', () => {
  it('既定は「遊ぶ」、覚えた値があればそれ', () => {
    expect(parseDetail(null)).toBe('play');
    expect(parseDetail('view')).toBe('view');
    expect(parseDetail('play')).toBe('play');
    expect(parseDetail('study')).toBe('study');
    expect(parseDetail('garbage')).toBe('play');
  });

  it('前の 2 段の値を読み替える（かんたん → 遊ぶ、くわしく → 調べる）', () => {
    expect(parseDetail('simple')).toBe('play');
    expect(parseDetail('detailed')).toBe('study');
  });

  it('段の比べ方：見る < 遊ぶ < 調べる', () => {
    expect(levelAtLeast('view', 'view')).toBe(true);
    expect(levelAtLeast('view', 'play')).toBe(false);
    expect(levelAtLeast('play', 'play')).toBe(true);
    expect(levelAtLeast('play', 'study')).toBe(false);
    expect(levelAtLeast('study', 'play')).toBe(true);
    expect(levelAtLeast('study', 'study')).toBe(true);
  });
});
