import { describe, expect, it } from 'vitest';
import { namesOn, namesToggleValue } from '../src/ui/SandboxQuick';

// 「名前」のボタンは天体の名前だけでなく、明るい星・星雲や銀河・星座の名前もまとめて入り切りする（ユーザーの指摘 2026-12-13）
describe('「名前」のボタン', () => {
  it('天体の名前を切っていても、星や星雲の名前が出ていれば「入」で、押すとすべて消える', () => {
    const s = { ovBodyNames: false, ovStarNames: true, ovDsoNames: true, ovConstellationNames: false };
    expect(namesOn(s)).toBe(true);
    expect(namesToggleValue(s)).toEqual({ bodyNames: 0, starNames: 0, dsoNames: 0, constellationNames: 0 });
  });
  it('入れ直すと、切る前に出ていた組に戻る', () => {
    const before = { ovBodyNames: true, ovStarNames: false, ovDsoNames: true, ovConstellationNames: true };
    namesToggleValue(before);
    const off = { ovBodyNames: false, ovStarNames: false, ovDsoNames: false, ovConstellationNames: false };
    expect(namesOn(off)).toBe(false);
    expect(namesToggleValue(off)).toEqual({ bodyNames: 1, starNames: 0, dsoNames: 1, constellationNames: 1 });
  });
});
