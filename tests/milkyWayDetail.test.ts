import { describe, expect, it } from 'vitest';
import { GLSL_SKYFIELD, GLSL_SKYFIELD_BAKE } from '../src/render/raytracer/skyfield';
import { GALACTIC_FROM_EQUATORIAL } from '../src/physics/starCatalog';
import { GLSL_MOON } from '../src/render/rocky/moonTexture';

describe('天の川を画面の解像度で（ADR 0069）', () => {
  it('実時間の空は天の川の画像を 1 回だけ宣言し、細部の関数を p1Sky で使う', () => {
    expect(GLSL_SKYFIELD.match(/uniform sampler2D uMwTex;/g)?.length).toBe(1);
    expect(GLSL_SKYFIELD).toContain('p1MilkyWayDetail(dir');
    expect(GLSL_SKYFIELD_BAKE.match(/uniform sampler2D uMwTex;/g)?.length).toBe(1);
  });
  it('赤道座標 → 銀河座標の行列は GLSL の列ごとの並び（転置）', () => {
    const m = GLSL_SKYFIELD.match(/const mat3 P1_GAL_FROM_EQ = mat3\(([^)]*)\)/);
    expect(m).not.toBeNull();
    const v = m![1].split(',').map(Number);
    const G = GALACTIC_FROM_EQUATORIAL;
    const colMajor = [G[0], G[3], G[6], G[1], G[4], G[7], G[2], G[5], G[8]];
    v.forEach((x, i) => expect(x).toBeCloseTo(colMajor[i], 8));
  });
  it('焼き込みの詳細度は画像の幅から（4096 px でキューブの 1 画素 ≈ 画像の 2 画素 → 1）', () => {
    expect(Math.log2((0.00306796 * 4096) / (2 * Math.PI))).toBeCloseTo(1, 2);
    expect(GLSL_SKYFIELD_BAKE).toContain('p1MwCubeLod()');
  });
  it('月の反射率は地球の地図と同じ 1 枚の B から引く（テクスチャのユニット 16 の上限）', () => {
    expect(GLSL_MOON).not.toContain('uMoonTex');
    expect(GLSL_MOON).toContain('uEarthWL');
  });
});
