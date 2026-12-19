import { describe, expect, it } from 'vitest';
import { shouldOpenOnSelect } from '../src/ui/layout/SidePanel';

describe('右のパネルは天体を選ぶと開く（ADR 0057 §10）', () => {
  it('選ぶ天体が変わったら開く', () => {
    expect(shouldOpenOnSelect(-1, 3)).toBe(true);
    expect(shouldOpenOnSelect(2, 3)).toBe(true);
  });
  it('同じ天体のまま・選ぶのをやめたとき・最初の読み込みでは開かない', () => {
    expect(shouldOpenOnSelect(3, 3)).toBe(false);
    expect(shouldOpenOnSelect(3, -1)).toBe(false);
    expect(shouldOpenOnSelect(null, 3)).toBe(false);
    expect(shouldOpenOnSelect(Number.NaN, Number.NaN)).toBe(false);
  });
});
