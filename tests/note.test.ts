import { describe, expect, it } from 'vitest';
import { splitNote } from '../src/ui/note';

describe('説明を 2 段に（ADR 0057 §5）', () => {
  it('最初の 1 文と続きに分ける（日本語の句点）', () => {
    expect(splitNote('地球は 1 年で 1 周。太陽に近い時計は遅れます。')).toEqual({ head: '地球は 1 年で 1 周。', rest: '太陽に近い時計は遅れます。' });
  });
  it('括弧の中の句点では切らない', () => {
    const s = '倍率 = 焦点距離 ÷ 接眼レンズ（例：25 mm。広い）で決まります。像は揺れます。';
    expect(splitNote(s).head).toBe('倍率 = 焦点距離 ÷ 接眼レンズ（例：25 mm。広い）で決まります。');
  });
  it('英語は「. 」で切る（小数点では切らない）', () => {
    expect(splitNote('Earth orbits once a year at 1.0 au. Clocks near the Sun run slow.')).toEqual({
      head: 'Earth orbits once a year at 1.0 au.',
      rest: 'Clocks near the Sun run slow.',
    });
  });
  it('1 文だけ・空・続きがごく短いときは分けない', () => {
    expect(splitNote('ひとつの文だけ。')).toEqual({ head: 'ひとつの文だけ。', rest: '' });
    expect(splitNote('')).toEqual({ head: '', rest: '' });
    expect(splitNote('A. B')).toEqual({ head: 'A. B', rest: '' });
  });
});
