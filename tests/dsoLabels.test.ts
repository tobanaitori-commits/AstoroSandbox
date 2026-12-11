// 星雲・銀河・星団の名前（ユーザーの指摘 2026-12-12「天体の名前に星雲や銀河の名前がない」）
import { describe, expect, it } from 'vitest';
import dso from '../src/data/dsoLabels.json';
import { dsoLabelMagLimit, dsoLabelText } from '../src/render/sandbox/skyOverlay';

const rows = dso as [string, number, number, number, string, string][];

describe('dsoLabels.json（OpenNGC から）', () => {
  it('メシエ天体 110 個がそろい、明るい順', () => {
    const ms = new Set(rows.filter((r) => /^M\d+$/.test(r[0])).map((r) => Number(r[0].slice(1))));
    for (let i = 1; i <= 110; i++) expect(ms.has(i)).toBe(true);
    for (let i = 1; i < rows.length; i++) expect(rows[i][3]).toBeGreaterThanOrEqual(rows[i - 1][3]);
  });

  it('よく知られた位置（J2000）', () => {
    const at = (id: string) => rows.find((r) => r[0] === id)!;
    // オリオン大星雲 5h35m −5.4°、アンドロメダ銀河 0h42.7m +41.3°、すばる 3h47m +24.1°
    expect(at('M42')[1]).toBeCloseTo(83.82, 1);
    expect(at('M42')[2]).toBeCloseTo(-5.39, 1);
    expect(at('M31')[1]).toBeCloseTo(10.68, 1);
    expect(at('M31')[2]).toBeCloseTo(41.27, 1);
    expect(at('M45')[2]).toBeCloseTo(24.1, 1);
  });
});

describe('名前の出し方', () => {
  it('視野が狭いほど暗いものまで（5〜11 等）', () => {
    expect(dsoLabelMagLimit(60)).toBeCloseTo(5, 9);
    expect(dsoLabelMagLimit(120)).toBe(5);
    expect(dsoLabelMagLimit(6)).toBeCloseTo(7.5, 9);
    expect(dsoLabelMagLimit(0.01)).toBe(11);
  });

  it('文字：番号と通称、通称がなければ番号、マゼラン雲は通称だけ', () => {
    expect(dsoLabelText('M42', 'オリオン大星雲', 'Great Orion Nebula', 'ja')).toBe('M42 オリオン大星雲');
    expect(dsoLabelText('M42', 'オリオン大星雲', 'Great Orion Nebula', 'en')).toBe('M42 Great Orion Nebula');
    expect(dsoLabelText('M3', '', '', 'ja')).toBe('M3');
    expect(dsoLabelText('M15', '', 'Great Pegasus Cluster', 'ja')).toBe('M15 Great Pegasus Cluster');
    expect(dsoLabelText('LMC', '大マゼラン雲', 'Large Magellanic Cloud', 'ja')).toBe('大マゼラン雲');
  });
});
