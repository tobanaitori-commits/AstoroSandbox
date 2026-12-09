/**
 * ADR 0014 §2.1：右クリックメニューの検索（電磁界シミュレータの src/view/context-menu.ts から移植、同じ挙動）。
 */
import { describe, expect, it } from 'vitest';
import { searchKey, searchMenu, type MenuItem } from '../src/ui/contextMenu';

const noop = () => {};

const items: MenuItem[] = [
  { search: '探す' },
  { header: 'ここに置く' },
  {
    label: '時計を置く',
    children: [
      { label: '静止', action: noop, keywords: 'static hover' },
      { label: '静止から落下', action: noop, keywords: 'drop' },
      { label: '雨滴', action: noop, keywords: 'raindrop' },
      { label: '円軌道', action: noop, keywords: 'circular orbit', disabled: true, hint: '光子球の外にだけ' },
    ],
  },
  'separator',
  { label: 'カメラを乗せる', action: noop, keywords: 'R ride' },
  { label: 'レーダー', action: noop },
];

describe('searchKey', () => {
  it('全角・半角と大文字・小文字をそろえ、カタカナをひらがなにし、空白を除く', () => {
    expect(searchKey('ＡＢＣ　ｄｅｆ')).toBe('abcdef');
    expect(searchKey('カメラ')).toBe('かめら');
    expect(searchKey(' Static  Clock ')).toBe('staticclock');
  });
});

describe('searchMenu', () => {
  it('サブメニューの中まで探し、まとまりの名前を補足に付ける', () => {
    const found = searchMenu(items, '落下');
    expect(found).toHaveLength(1);
    const it0 = found[0];
    expect(typeof it0 === 'object' && 'label' in it0 && it0.label).toBe('静止から落下');
    expect(typeof it0 === 'object' && 'hint' in it0 && it0.hint).toBe('時計を置く');
  });

  it('別の言葉（keywords）でも見つかり、押せない項目は出さない', () => {
    expect(searchMenu(items, 'raindrop').map((x) => (typeof x === 'object' && 'label' in x ? x.label : ''))).toEqual(['雨滴']);
    expect(searchMenu(items, 'orbit')).toHaveLength(0);
  });

  it('英数字 1 文字は名前の区切りか別の言葉とぴったり同じときだけ', () => {
    expect(searchMenu(items, 'r').map((x) => (typeof x === 'object' && 'label' in x ? x.label : ''))).toEqual(['カメラを乗せる']);
  });

  it('言葉がなければ空', () => {
    expect(searchMenu(items, '   ')).toEqual([]);
  });
});
