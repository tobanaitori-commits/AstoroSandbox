// 地表の空のプログラムの分け方（ADR 0054）：地面・空・雲を別のプログラムにして、Chrome（ANGLE → FXC）に並列でコンパイルさせる。
// 分けても 1 本（'all'）と同じ絵になるよう、分け方の定義と、雲を後から重ねる合成の式を確かめる
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { regimeHasSurfaceClouds, regimeHasSurfaceWater, rockyCloudFragment, rockyFragment, rockyRimFragment, rockySpaceSplit, rockySurfaceFragment, surfacePasses } from '../src/render/rocky/rockyShaders';
import { RockyScene } from '../src/render/rocky/rockyScene';
import { gasGiantFragment } from '../src/render/compact/compactShaders';

describe('rockySurfaceFragment の分け方', () => {
  it('分け方ごとに SF_PASS が入り、地面か空かは分けたプログラムでは定数になる', () => {
    const codes = { all: 0, ground: 1, sky: 2, clouds: 3, stars: 4, water: 5 } as const;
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

  it('プログラムの並び（ADR 0054 追記）：地面・湖面・空・星・雲。LDR に符号化するときは 1 本', () => {
    expect(surfacePasses('temperate', false)).toEqual(['ground', 'water', 'sky', 'stars', 'clouds']);
    expect(surfacePasses('airless', false)).toEqual(['ground', 'sky', 'stars']);
    expect(surfacePasses('temperate', true)).toEqual(['all']);
    // 湖面は大気のある岩石の区分だけ（ガス惑星・氷惑星の雲頂には地面がない）
    expect(regimeHasSurfaceWater('temperate')).toBe(true);
    expect(regimeHasSurfaceWater('airless')).toBe(false);
    expect(regimeHasSurfaceWater('gas')).toBe(false);
    expect(regimeHasSurfaceWater('ice')).toBe(false);
  });

  it('湖面を分ける区分では、地面のプログラムは湖面を捨て、湖面の枝を定数 false にする', () => {
    expect(rockySurfaceFragment('temperate', 'ground')).toContain('#elif SF_PASS == 1 && 1\n#define SF_WATER(w) false');
    expect(rockySurfaceFragment('airless', 'ground')).toContain('#elif SF_PASS == 1 && 0\n#define SF_WATER(w) false');
  });

  it('空のプログラムは星を描かず、アルファに星の割合を書く。星のプログラムは星だけを描く', () => {
    const src = rockySurfaceFragment('temperate', 'sky');
    expect(src).toContain('#if SF_PASS == 2\n    vec3 skyL = vec3(0.0);');
    expect(src).toContain('fragColor = vec4(col, starK);');
    expect(rockySurfaceFragment('temperate', 'stars')).toContain('vec3 starL = sf_starLight(');
  });
});

describe('星を後から足す合成（色 = 下 + 星 × 下のアルファ）', () => {
  // 1 本のときの式：空 + (星 × (1 − kb) + 手前の点) × tv × adapt × (1 − occ) + 空の天体 …
  // 分けたとき：空のプログラムは手前の点・空の天体まで描き、アルファ = adapt (1 − occ)(1 − kb)。星のプログラムは 星 × tv を出す
  it('分けても 1 本のときと同じ（tv が同じなら）', () => {
    const sky = [0.02, 0.03, 0.05];
    const star = [0.4, 0.35, 0.3];
    const tv = [0.7, 0.8, 0.9];
    const adapt = 0.63;
    const occ = 0.2;
    const kb = 0.25;
    const one = sky.map((s, i) => s + star[i] * (1 - kb) * tv[i] * adapt * (1 - occ));
    const alpha = adapt * (1 - occ) * (1 - kb);
    const split = sky.map((s, i) => s + star[i] * tv[i] * alpha);
    split.forEach((v, i) => expect(v).toBeCloseTo(one[i], 12));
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

describe('高原・湖畔（seaShade）の山並みによる太陽きらめき遮蔽（ADR 0068 追記）', () => {
  it('水面のプログラムが太陽方向の farRidge(hzSun と ridgeEl で直接光のきらめきを遮る', () => {
    const src = rockySurfaceFragment('temperate', 'water');
    expect(src).toContain('farRidge(hzSun');
    expect(src).toContain('ridgeEl');
  });

  it('高原・湖畔の山並みと湖面反射が同じ farRidgeDist ヘルパーで 3 層距離を共有する', () => {
    const groundSrc = rockySurfaceFragment('temperate', 'ground');
    const waterSrc = rockySurfaceFragment('temperate', 'water');
    expect(groundSrc).toContain('float farRidgeDist(int k, int land)');
    expect(groundSrc).toContain('farRidgeDist(k, land)');
    expect(waterSrc).toContain('float farRidgeDist(int k, int land)');
    expect(waterSrc).toContain('farRidgeDist(k, 1)');
  });
});

describe('衛星・ガス惑星夜側の視認性と大気なし風景対応', () => {
  it('airless の地表シェーダーが at_scatter や seaShade を参照せず星明かり照明を含む', () => {
    const src = rockySurfaceFragment('airless');
    expect(src).not.toContain('at_scatter(');
    expect(src).not.toContain('seaShade(');
    expect(src).toContain('au_groundIntegrate(');
    expect(src).toContain('AIRGLOW_ZENITH');
  });
  it('gas / ice のシェーダーは雲頂高度 10 km 向けに lowEye のしきい値 14〜32 km と雲海レリーフを持つ', () => {
    const gasSrc = rockySurfaceFragment('gas');
    expect(gasSrc).toContain('14.0, 32.0');
    expect(gasSrc).toContain('cRelief');
    expect(gasSrc).toContain('auTint');
  });
  it('雲なし大気区分（gas / ice / thin / runaway）の地上オーロラは interleavedGradientNoise に依存せず au_ign を使う', () => {
    for (const r of ['gas', 'ice', 'thin', 'runaway'] as const) {
      const src = rockySurfaceFragment(r);
      expect(src).not.toContain('interleavedGradientNoise(');
      expect(src).toContain('au_ign(');
    }
  });
  it('airless リムと可視/紫外線オーロラの各シェーダーが正しく構成される', () => {
    const airlessRim = rockyRimFragment('airless');
    expect(airlessRim).not.toContain('at_scatter(');
    expect(airlessRim).not.toContain('at_sphere(');
    expect(airlessRim).toContain('au_sphere(');
    expect(airlessRim).toContain('uAuroraKp');
    expect(airlessRim).toContain('uBand == 2');

    const marsFrag = rockyFragment('thin');
    expect(marsFrag).toContain('uBand == 2');
    expect(marsFrag).toContain('uAuroraMode');

    expect(gasGiantFragment).toContain('evalGasAurora');
    expect(gasGiantFragment).toContain('uAuroraSpot');
    expect(gasGiantFragment).toContain('uBand == 2');
  });

  it('sf_skyBodies がすべての環付き天体（mode <= 3.5 を含む）に sf_skyRing を使う', () => {
    for (const pass of ['sky', 'all'] as const) {
      const src = rockySurfaceFragment('temperate', pass);
      expect(src).toContain('void sf_skyRing(');
      expect(src).toContain('bool ringed = uSkyBShape[i].y > 0.5;');
      expect(src).toContain('if (k <= 0.0 && aR <= 0.0) continue;');
    }
  });
});

describe('RockyScene 宇宙の近接描画での環メッシュ', () => {
  it('selfRing が有効かつ宇宙視点のときだけ環メッシュが表示され、地表視点・無効時は非表示になる', () => {
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), true, false);
    const ringMeshes = rs.scene.children.filter(
      (obj): obj is THREE.Mesh => obj instanceof THREE.Mesh && obj.geometry instanceof THREE.RingGeometry,
    );
    expect(ringMeshes.length).toBe(1);
    const ringMesh = ringMeshes[0]!;
    expect(ringMesh.visible).toBe(false);

    const baseBody = {
      regime: 'temperate' as const,
      sunDir: [1, 0, 0] as const,
      spin: 0,
      substellarK: 390,
      starTeffK: 5772,
      dilution: 1,
      sunAngularRadius: 0.00465,
      seed: 1,
      atmoSteps: 8,
    };
    rs.setBody({ ...baseBody, selfRing: true, eyeHeight: null });
    expect(ringMesh.visible).toBe(true);

    rs.setBody({ ...baseBody, selfRing: true, eyeHeight: 0.001 });
    expect(ringMesh.visible).toBe(false);

    rs.setBody({ ...baseBody, selfRing: false, eyeHeight: null });
    expect(ringMesh.visible).toBe(false);

    rs.dispose();
    noise.dispose();
    blackbody.dispose();
  });
});

describe('できたものから描く層（ADR 0093）', () => {
  it('溶け込み f：雲は mix(下, 雲を重ねた色, f) になる（可視光・ほかの帯域）', () => {
    const T = 0.37;
    const ca = 1 - T;
    const X = [0.8, 0.7, 0.55];
    const under = [0.1, 0.3, 0.9];
    for (const f of [0, 0.3, 1]) {
      under.forEach((u, i) => {
        const full = u * T + X[i];
        // シェーダー：色 = 下 × (1 − ca f) + 雲の光 × f
        expect(u * (1 - ca * f) + X[i] * f).toBeCloseTo(u + (full - u) * f, 12);
      });
      const g = 0.55;
      const l = 0.42;
      const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const alpha = 1 - ca + ca * g * T;
      const src = ca * lum(X) * g;
      const full = l * alpha + src;
      expect(l * (1 + (alpha - 1) * f) + f * src).toBeCloseTo(l + (full - l) * f, 12);
    }
  });

  it('材質の札：宇宙から見る面は地面（必須）・大気（任意）、地表に立つ空は星と雲が任意', () => {
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), false, false);
    rs.prepare('temperate');
    const tags = (surface: boolean) =>
      rs.materialsOf('temperate', surface).map((m) => {
        const t = m.userData.compileTag as { layer: string; optional: boolean; regime: string; surface: boolean };
        expect(t.regime).toBe('temperate');
        expect(t.surface).toBe(surface);
        expect((m as THREE.ShaderMaterial).uniforms.uLayerFade.value).toBe(1);
        return `${t.layer}:${t.optional ? 'opt' : 'req'}`;
      });
    expect(tags(false).sort()).toEqual(['atmo:opt', 'clouds:opt', 'ground:req']);
    expect(tags(true).sort()).toEqual(['clouds:opt', 'ground:req', 'sky:req', 'stars:opt', 'water:req']);
    rs.dispose();
  });
});

describe('宇宙から見る面を地面・雲・大気の縁に分ける（ADR 0093）', () => {
  it('分け方：LDR に符号化するときは 1 本、雲のある区分だけ雲を分け、オーロラはいつも大気の縁へ', () => {
    expect(rockySpaceSplit('temperate', true)).toEqual({ clouds: true, aurora: true });
    expect(rockySpaceSplit('temperate', false)).toEqual({ clouds: false, aurora: false });
    expect(rockySpaceSplit('icy', false)).toEqual({ clouds: false, aurora: false });
    expect(rockySpaceSplit('thin', false)).toEqual({ clouds: true, aurora: false });
  });

  it('地面のプログラムは雲の模様とオーロラの積分を含まない。雲・大気の縁のプログラムが受け持つ', () => {
    const ground = rockyFragment('temperate', { clouds: false, aurora: false });
    expect(ground).toContain('#define ROCKY_NO_CLOUDS');
    expect(ground).not.toContain('float cloudPattern(');
    expect(ground).not.toContain('au_integrate(cameraPosition, -V');
    const cloud = rockyCloudFragment('temperate');
    expect(cloud).toContain('cloudCoverW(n, cwq)');
    expect(cloud).toContain('uLayerFade');
    const rim = rockyRimFragment('temperate', true);
    expect(rim).toContain('au_shellSpan(cameraPosition, d, tG)');
    expect(rim).not.toMatch(/if \(ground\.x < ground\.y && ground\.y > 0\.0\) discard;/);
    // 1 本のとき（既定）は今までどおり
    expect(rockyFragment('temperate')).toContain('au_integrate(cameraPosition, -V');
    expect(rockyRimFragment('temperate')).toMatch(/if \(ground\.x < ground\.y && ground\.y > 0\.0\) discard;/);
  });

  it('雲の合成：地面の色 D = aerial(G) に f を掛け、雲の光と散乱の差を足すと 1 本のときと同じ（鏡面・街の明かりなし）', () => {
    // aerial(x) = x·tv + S
    const tv = [0.8, 0.85, 0.9];
    const S = [0.05, 0.08, 0.15];
    const G = [0.1, 0.2, 0.05];
    const C1 = [0.7, 0.7, 0.72];
    const Cv = [0.6, 0.62, 0.65];
    const s = 0.4;
    const cloudT = 0.5;
    const veil = 0.2;
    const a1 = cloudT * 0.9;
    const c = 1 - (1 - cloudT) * (1 - veil);
    const sh = 1 - 0.75 * s * (1 - c);
    const f = sh * (1 - a1) * (1 - veil);
    for (let i = 0; i < 3; i++) {
      const one = ((G[i] * sh * (1 - a1) + C1[i] * a1) * (1 - veil) + Cv[i] * veil) * tv[i] + S[i];
      const D = G[i] * tv[i] + S[i];
      const cl = C1[i] * a1 * (1 - veil) + Cv[i] * veil;
      expect(D * f + cl * tv[i] + (1 - f) * S[i]).toBeCloseTo(one, 12);
    }
  });
});
