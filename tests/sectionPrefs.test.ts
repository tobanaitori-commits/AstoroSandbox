import { describe, expect, it } from 'vitest';
import { isSectionOpen, parseSectionPrefs, withSection } from '../src/ui/sectionPrefs';

describe('sectionPrefs（右のパネルの折りたたみの開閉、ADR 0088）', () => {
  it('壊れた・空の保存値は空の表になる', () => {
    expect(parseSectionPrefs(null)).toEqual({});
    expect(parseSectionPrefs('')).toEqual({});
    expect(parseSectionPrefs('{not json')).toEqual({});
    expect(parseSectionPrefs('[1,2]')).toEqual({});
    expect(parseSectionPrefs('"x"')).toEqual({});
  });

  it('真偽値の項目だけを残す', () => {
    expect(parseSectionPrefs('{"body.orbit":false,"bad":1,"view.scope":true}')).toEqual({ 'body.orbit': false, 'view.scope': true });
  });

  it('覚えていなければ既定の開閉', () => {
    expect(isSectionOpen({}, 'a', true)).toBe(true);
    expect(isSectionOpen({}, 'a', false)).toBe(false);
    expect(isSectionOpen({ a: false }, 'a', true)).toBe(false);
    expect(isSectionOpen({ a: true }, 'a', false)).toBe(true);
  });

  it('withSection は元の表を変えずに新しい表を返す', () => {
    const before = { a: true };
    const after = withSection(before, 'b', false);
    expect(before).toEqual({ a: true });
    expect(after).toEqual({ a: true, b: false });
  });
});

describe('区画の左の色（ADR 0088 追記）', () => {
  it('id の最後の語で色を決め、知らない語は灰色', async () => {
    const { sectionTone } = await import('../src/ui/primitives');
    // 種類が同じなら、タブが違っても同じ色
    expect(sectionTone('body.orbit')).toBe(sectionTone('view.goto'));
    expect(sectionTone('body.orbit')).toContain('amber');
    expect(sectionTone('explorer.guide')).toContain('amber');
    expect(sectionTone('body.basic')).toContain('sky');
    expect(sectionTone('something.unknown')).toContain('slate');
  });
});
