import { describe, expect, it } from 'vitest';
import { EXPLORER_WIDTH_DEFAULT, clampExplorerWidth, explorerCollapsed, sceneOpenOverride } from '../src/ui/layout/Explorer';

describe('左のエクスプローラー（ADR 0055 追記 3）', () => {
  it('幅は 170〜420 px', () => {
    expect(clampExplorerWidth(EXPLORER_WIDTH_DEFAULT)).toBe(220);
    expect(clampExplorerWidth(50)).toBe(170);
    expect(clampExplorerWidth(900)).toBe(420);
  });
  it('地表に立つあいだは畳む。立っているあいだに開けばそのまま', () => {
    expect(explorerCollapsed(false, false, null)).toBe(false);
    expect(explorerCollapsed(true, false, null)).toBe(true);
    expect(explorerCollapsed(false, true, null)).toBe(true);
    expect(explorerCollapsed(false, true, false)).toBe(false);
    expect(explorerCollapsed(true, true, false)).toBe(false);
  });
  it('シーンを開いた直後は、立っていても開く（ADR 0088）', () => {
    expect(sceneOpenOverride('total-solar-eclipse', 'total-solar-eclipse')).toBe(false);
    expect(explorerCollapsed(false, true, sceneOpenOverride('total-solar-eclipse', 'total-solar-eclipse'))).toBe(false);
    // 別のシーン・まだ開いていない・シーンなし は決まりどおり
    expect(sceneOpenOverride('a', 'b')).toBeNull();
    expect(sceneOpenOverride(null, 'a')).toBeNull();
    expect(sceneOpenOverride('', '')).toBeNull();
  });
});
