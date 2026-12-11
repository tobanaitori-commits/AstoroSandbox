// 地表の空のプログラムの分け方（ADR 0054）：地面・空・雲を別のプログラムにして、Chrome（ANGLE → FXC）に並列でコンパイルさせる。
// 分けても 1 本（'all'）と同じ絵になるよう、分け方の定義と、雲を後から重ねる合成の式を確かめる
import { describe, expect, it } from 'vitest';
import { regimeHasSurfaceClouds, rockySurfaceFragment } from '../src/render/rocky/rockyShaders';

describe('rockySurfaceFragment の分け方', () => {
  it('分け方ごとに SF_PASS が入り、地面か空かは分けたプログラムでは定数になる', () => {
    const codes = { all: 0, ground: 1, sky: 2, clouds: 3 } as const;
    for (const [pass, code] of Object.entries(codes)) {
      const src = rockySurfaceFragment('temperate', pass as keyof typeof codes);
      expect(src).toContain(`#define SF_PASS ${code}`);
      expect(src).toContain('#define SF_GROUND(g) true');
      expect(src).toContain('#define SF_GROUND(g) false');
    }
    // 既定は 1 本で全部
    expect(rockySurfaceFragment('temperate')).toContain('#define SF_PASS 0');
  });

  it('雲の層は地球型と凍結だけ。ほかの区分の雲のプログラムは何も描かない', () => {
    expect(regimeHasSurfaceClouds('temperate')).toBe(true);
    expect(regimeHasSurfaceClouds('icy')).toBe(true);
    expect(regimeHasSurfaceClouds('airless')).toBe(false);
    expect(rockySurfaceFragment('temperate', 'clouds')).toContain('surfaceClouds(ro, rd, east, north, vec3(0.0), ca)');
    expect(rockySurfaceFragment('airless', 'clouds')).not.toContain('surfaceClouds(');
  });
});

describe('雲を後から重ねる合成（色 = 下 × アルファ + 雲の光）', () => {
  // 1 本のときの式：可視光は surfaceClouds(下) = 下 × T + X、ほかの帯域は mix(下, bandMix(下 × T + X), ca)、ca = 1 − T
  const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const T = 0.37;
  const ca = 1 - T;
  const X = [0.8, 0.7, 0.55];

  it('可視光：アルファ T・色 X で 1 本のときと同じ', () => {
    const under = [0.1, 0.3, 0.9];
    const one = under.map((u, i) => u * T + X[i]);
    const blended = under.map((u, i) => u * T + X[i]);
    blended.forEach((v, i) => expect(v).toBeCloseTo(one[i], 12));
  });

  it('ほかの帯域：下の色が無彩色（bandMix の後）なら、アルファ 1 − ca + ca g T・色 ca bandMix(X) で同じ', () => {
    const g = 0.55;
    const l = 0.42;
    const under = [l, l, l];
    const mixed = lum(under.map((u, i) => u * T + X[i])) * g;
    const one = under.map((u) => u * (1 - ca) + mixed * ca);
    const alpha = 1 - ca + ca * g * T;
    const src = ca * lum(X) * g;
    under.forEach((u, i) => expect(u * alpha + src).toBeCloseTo(one[i], 12));
  });
});
