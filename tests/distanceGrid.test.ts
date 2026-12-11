import { describe, expect, it } from 'vitest';
import { gridRings, GRID_RING_COUNT } from '../src/render/sandbox/distanceGrid';
import { AU, KM } from '../src/world/units';

describe('距離の目盛りの円（ユーザーの要望 2026-12-12：単位を出す）', () => {
  it('円の値は表示の単位で 1・2・5 × 10^k のきりのよい数', () => {
    const rings = gridRings(0.2 * AU);
    expect(rings[0]!.unit).toBe('au');
    expect(rings.map((r) => r.value)).toEqual([0.1, 0.2, 0.5, 1, 2, 5, 10]);
    for (const r of rings) expect(r.radius).toBeCloseTo(r.value * AU, 6);
  });
  it('刻みの大きさで km・R☉・au・光年を選ぶ', () => {
    expect(gridRings(5000 * KM)[0]!.unit).toBe('km');
    expect(gridRings(2)[0]!.unit).toBe('rsun');
    expect(gridRings(3 * AU)[0]!.unit).toBe('au');
    expect(gridRings(1e5 * AU)[0]!.unit).toBe('ly');
  });
  it('数は GRID_RING_COUNT 個、最初の円は刻みの半分以上', () => {
    const step = 37 * KM * 1000;
    const rings = gridRings(step);
    expect(rings).toHaveLength(GRID_RING_COUNT);
    expect(rings[0]!.radius).toBeGreaterThanOrEqual(step * 0.5 * (1 - 1e-12));
    for (let i = 1; i < rings.length; i++) expect(rings[i]!.radius).toBeGreaterThan(rings[i - 1]!.radius);
  });
});

describe('目盛りの値の文字', () => {
  it('そのまま・区切り・10 のべき', async () => {
    const { formatGridValue } = await import('../src/render/sandbox/distanceGrid');
    expect(formatGridValue(0.2)).toBe('0.2');
    expect(formatGridValue(20000)).toBe('20,000');
    expect(formatGridValue(2e6)).toBe('2×10⁶');
    expect(formatGridValue(1e7)).toBe('10⁷');
  });
});
