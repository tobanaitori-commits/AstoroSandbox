// 点の惑星の明るさ（ADR 0051 追記、ユーザーの指摘 2026-12-12）：天王星が 6 等ほど明るく、にじんだ光の玉に見えた。
// 光の量（skyPointFlux）はその位置での恒星の照度との比で、恒星からの距離の減光を含まない。等級は CPU で計算した見かけの等級を使う
import { describe, expect, it } from 'vitest';
import { rockySurfaceFragment } from '../src/render/rocky/rockyShaders';
import { reflectedMagnitude } from '../src/physics/apparentMagnitude';

describe('点の惑星の等級', () => {
  it('シェーダーは uMetH.w（見かけの等級）から明るさを出す', () => {
    const src = rockySurfaceFragment('temperate', 'sky');
    const fn = src.slice(src.indexOf('vec3 sf_pointBodies'), src.indexOf('vec3 sf_fireball'));
    expect(fn).toContain('float m = uMetH[i].w');
    expect(fn).not.toContain('-26.74');
  });
  it('衝の天王星は約 5.7 等（肉眼の限界近く）', () => {
    // H = −7.19、太陽から 19.2 au、地球から 18.2 au、位相角 0
    expect(reflectedMagnitude(-7.19, 19.2, 18.2, 0, 'lambert')).toBeCloseTo(5.53, 1);
  });
});
