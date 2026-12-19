import { describe, expect, it } from 'vitest';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';
import { mergeHints, splitHint } from '../src/ui/helpHints';

describe('操作の説明を項目に分ける（ADR 0057 §6）', () => {
  it('日本語：「／」で項目、最初の「：」でキーと説明', () => {
    expect(splitHint('ドラッグ：回す ／ ダブルクリック：天体を拡大 → 地表の点をダブルクリック：そこに降りる ／Ctrl＋ホイール：視野角（背景も拡大）／ H：HUD')).toEqual([
      { keys: 'ドラッグ', desc: '回す' },
      { keys: 'ダブルクリック', desc: '天体を拡大 → 地表の点をダブルクリック：そこに降りる' },
      { keys: 'Ctrl＋ホイール', desc: '視野角（背景も拡大）' },
      { keys: 'H', desc: 'HUD' },
    ]);
  });
  it('英語：「 / 」で項目、最初の「: 」でキーと説明', () => {
    expect(splitHint('Drag: orbit / Wheel: zoom (logarithmic) / H: toggle HUD')).toEqual([
      { keys: 'Drag', desc: 'orbit' },
      { keys: 'Wheel', desc: 'zoom (logarithmic)' },
      { keys: 'H', desc: 'toggle HUD' },
    ]);
  });
  it('すべての操作の説明が 2 項目以上に分かれ、どの項目にもキーがある', () => {
    for (const dict of [ja, en]) {
      for (const [k, v] of Object.entries(dict.app).filter(([k]) => k.startsWith('controlsHint'))) {
        const items = splitHint(v as string);
        expect(items.length, k).toBeGreaterThanOrEqual(2);
        for (const it of items) expect(it.keys.length, `${k}: ${JSON.stringify(it)}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('操作の説明をまとめる（ADR 0057 §6）', () => {
  it('同じキーは 1 つにし、長い（くわしい）説明を残す。並びは最初に出た順', () => {
    expect(
      mergeHints([
        [{ keys: 'ドラッグ', desc: '回す' }, { keys: 'F', desc: '追う' }],
        [{ keys: 'F', desc: '追う（もう一度で解除）' }, { keys: 'Delete', desc: '外す' }],
      ]),
    ).toEqual([
      { keys: 'ドラッグ', desc: '回す' },
      { keys: 'F', desc: '追う（もう一度で解除）' },
      { keys: 'Delete', desc: '外す' },
    ]);
  });
});
