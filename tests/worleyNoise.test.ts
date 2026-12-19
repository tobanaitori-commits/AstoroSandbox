// 雲の縁を削る Worley ノイズ（ADR 0065、ユーザーの指摘 2026-12-12：雲が作り物っぽい）
import { describe, expect, it } from 'vitest';
import { buildWorleyData, buildNoiseVolumeData, NOISE_SIZE, WORLEY_CELLS } from '../src/render/raytracer/noiseVolume';
import { cloudDensityRamp, CLOUD_EDGE } from '../src/render/rocky/cloudAmount';

describe('Worley ノイズ', () => {
  const n = 16;
  const w = buildWorleyData(n, 4, 7);
  const at = (x: number, y: number, z: number) => w[((z % n) * n + (y % n)) * n + (x % n)];
  it('反転した値（特徴点で 1、遠いほど 0）で 0〜1、ばらつきがある', () => {
    let lo = 1;
    let hi = 0;
    for (const v of w) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(hi - lo).toBeGreaterThan(0.5);
  });
  it('周期的（端と端がつながる）：隣り合う画素の差は内側と同じくらい小さい', () => {
    let edge = 0;
    let inner = 0;
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++) {
        edge = Math.max(edge, Math.abs(at(n - 1, y, z) - at(0, y, z)));
        inner = Math.max(inner, Math.abs(at(7, y, z) - at(8, y, z)));
      }
    expect(edge).toBeLessThan(inner * 1.5 + 0.05);
  });
  it('ボリュームのテクスチャ：R は Perlin、G・B は Worley（細胞の数は G が B の半分）', () => {
    const d = buildNoiseVolumeData(true);
    expect(d.length).toBe(NOISE_SIZE ** 3 * 4);
    expect(WORLEY_CELLS[1]).toBe(2 * WORLEY_CELLS[0]);
    expect(buildNoiseVolumeData(false).length).toBe(NOISE_SIZE ** 3);
  });
});

describe('雲の量と縁', () => {
  it('雲の量はしきい値だけを動かし、縁のぼかしの幅は一定（雲が少ないと縁が急に濃くなる粘土の塊になっていた）', () => {
    // 形の値 x が しきい値 1 − c から CLOUD_EDGE だけ上がる間に 0 → 1
    expect(cloudDensityRamp(1 - 0.04, 0.04)).toBe(0);
    expect(cloudDensityRamp(1, 0.04)).toBeCloseTo(0.04 / CLOUD_EDGE, 9);
    expect(cloudDensityRamp(0.5 + CLOUD_EDGE, 0.5)).toBeCloseTo(1, 9);
    // 傾きは雲の量によらない
    const slope = (c: number) => (cloudDensityRamp(1 - c + 0.02, c) - cloudDensityRamp(1 - c + 0.01, c)) / 0.01;
    expect(slope(0.04)).toBeCloseTo(slope(0.6), 9);
  });
});
