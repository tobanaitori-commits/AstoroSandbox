import { describe, expect, it } from 'vitest';
import { cloudShellSegment, crepSample } from '../src/render/rocky/crepuscular';

const R = 6371;
const rB = 1 + 1.5 / R;
const rT = 1 + 4.5 / R;

describe('薄明光線：雲の層を通る区間（ADR 0045）', () => {
  it('雲底の下から真上の太陽へ：雲底から雲頂まで（3 km）', () => {
    const s = cloudShellSegment([0, 1 + 0.5 / R, 0], [0, 1, 0], rB, rT)!;
    expect(s[0] * R).toBeCloseTo(1.0, 6);
    expect(s[1] * R).toBeCloseTo(4.0, 6);
  });

  it('雲の層の中からは、その点から雲頂まで', () => {
    const s = cloudShellSegment([0, 1 + 3 / R, 0], [0, 1, 0], rB, rT)!;
    expect(s[0]).toBe(0);
    expect(s[1] * R).toBeCloseTo(1.5, 6);
  });

  it('雲頂より上で太陽が上にあると雲はない。沈んだ太陽（下向き）なら層に入る所から', () => {
    expect(cloudShellSegment([0, 1 + 10 / R, 0], [0, 1, 0], rB, rT)).toBeNull();
    const s = cloudShellSegment([0, 1 + 10 / R, 0], [0, -1, 0], rB, rT)!;
    expect(s[0] * R).toBeCloseTo(5.5, 6);
    expect(s[1] * R).toBeCloseTo(8.5, 6);
  });

  it('地平線に近い太陽：雲の層を長く斜めに通る（√(2R·h) の程度）', () => {
    const s = cloudShellSegment([0, 1 + 0.5 / R, 0], [1, 0, 0], rB, rT)!;
    expect(s[0] * R).toBeCloseTo(Math.sqrt((1 + 1.5 / R) ** 2 - (1 + 0.5 / R) ** 2) * R, 3);
    expect(s[1] * R).toBeGreaterThan(200);
  });

  it('視線の標本：幅の和は L、位置は区間の中', () => {
    let sum = 0;
    for (let i = 0; i < 24; i++) {
      const s = crepSample(i, 24, 0.37, 120);
      sum += s.dt;
      expect(s.t).toBeGreaterThanOrEqual(120 * (i / 24) ** 2);
      expect(s.t).toBeLessThanOrEqual(120 * ((i + 1) / 24) ** 2);
    }
    expect(sum).toBeCloseTo(120, 9);
  });
});
