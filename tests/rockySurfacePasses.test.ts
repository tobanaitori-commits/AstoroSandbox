// 地表の空のプログラムの分け方（ADR 0054）：地面・空・雲を別のプログラムにして、Chrome（ANGLE → FXC）に並列でコンパイルさせる。
// 分けても 1 本（'all'）と同じ絵になるよう、分け方の定義と、雲を後から重ねる合成の式を確かめる
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { regimeHasSurfaceClouds, regimeHasSurfaceWater, surfaceHasWater, rockyCloudFragment, rockyFragment, rockyRimFragment, rockySpaceSplit, rockySurfaceFragment, surfacePasses } from '../src/render/rocky/rockyShaders';
import { AURORA_GROUND_ORDER, RockyScene, SURFACE_PASS_BLEND, SURFACE_PASS_ORDER } from '../src/render/rocky/rockyScene';
import { gasGiantFragment } from '../src/render/compact/compactShaders';

describe('rockySurfaceFragment の分け方', () => {
  it('分け方ごとに SF_PASS が入り、地面か空かは分けたプログラムでは定数になる', () => {
    const codes = { all: 0, ground: 1, sky: 2, clouds: 3, stars: 4, water: 5, aurora: 6, features: 7 } as const;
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
    expect(surfacePasses('temperate', false, 1)).toEqual(['ground', 'water', 'features', 'sky', 'aurora', 'stars', 'clouds']);
    // 風景の形（ビル・木・山並み）のプログラムは形のある風景だけ（ADR 0101）
    expect(surfacePasses('temperate', false, 2)).toContain('features');
    expect(surfacePasses('temperate', false, 3)).toContain('features');
    expect(surfacePasses('temperate', false, 5)).not.toContain('features');
    expect(surfacePasses('airless', false, 1)).toEqual(['ground', 'features', 'sky', 'aurora', 'stars']);
    expect(surfacePasses('temperate', true, 1)).toEqual(['all']);
    // 湖面は大気のある岩石の区分だけ（ガス惑星・氷惑星の雲頂には地面がない）
    expect(regimeHasSurfaceWater('temperate')).toBe(true);
    expect(regimeHasSurfaceWater('airless')).toBe(false);
    expect(regimeHasSurfaceWater('gas')).toBe(false);
    expect(regimeHasSurfaceWater('ice')).toBe(false);
  });

  it('湖面のある区分の地面のプログラムは湖面を捨て、湖面の枝を定数 false にする（風景によらない 1 本、ADR 0101）', () => {
    expect(rockySurfaceFragment('temperate', 'ground', 0)).toContain('#elif SF_PASS == 1 && 1\n#define SF_WATER(w) false');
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
  it('水面のプログラムが太陽方向の farRidgePair(hzSun と ridgeEl で直接光のきらめきを遮る', () => {
    const src = rockySurfaceFragment('temperate', 'water');
    expect(src).toContain('farRidgePair(hzSun');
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
    rs.prepare('temperate', 1);
    const tags = (surface: boolean) =>
      rs.materialsOf('temperate', surface, 1).map((m) => {
        const t = m.userData.compileTag as { layer: string; optional: boolean; regime: string; surface: boolean };
        expect(t.regime).toBe('temperate');
        expect(t.surface).toBe(surface);
        expect((m as THREE.ShaderMaterial).uniforms.uLayerFade.value).toBe(1);
        return `${t.layer}:${t.optional ? 'opt' : 'req'}`;
      });
    expect(tags(false).sort()).toEqual(['atmo:opt', 'clouds:opt', 'ground:req']);
    expect(tags(true).sort()).toEqual(['aurora:opt', 'aurora:opt', 'clouds:opt', 'features:req', 'ground:req', 'sky:req', 'stars:opt', 'water:req']);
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

/** GLSL の #if・#elif・#else・#endif だけを、#define された整数で評価して残る行を返す（テスト用の小さなプリプロセッサ） */
function preprocess(src: string): string {
  const defs = new Map<string, string>();
  const out: string[] = [];
  // stack：[この枝を出すか, すでにどれかの枝を出したか, 親が出しているか]
  const stack: [boolean, boolean, boolean][] = [];
  const on = () => stack.every((f) => f[0]);
  const evalCond = (e: string) => {
    const x = e.replace(/\b[A-Z_][A-Z0-9_]*\b/g, (n) => defs.get(n) ?? '0');
    return Boolean(Function(`return (${x});`)());
  };
  for (const line of src.split('\n')) {
    const t = line.trim();
    const m = /^#(ifdef|ifndef|if|elif|else|endif|define)\b\s*(.*)$/.exec(t);
    if (!m) {
      if (on()) out.push(line);
      continue;
    }
    const [, kw, rest] = m;
    if (kw === 'define') {
      if (on()) {
        const [name, ...v] = rest.split(/\s+/);
        if (/^[A-Z_][A-Z0-9_]*$/.test(name) && /^-?\d+$/.test(v.join(' '))) defs.set(name, v.join(' '));
      }
    } else if (kw === 'if' || kw === 'ifdef' || kw === 'ifndef') {
      const parent = on();
      const name = rest.trim().split(/\s+/)[0];
      const c = parent && (kw === 'if' ? evalCond(rest) : kw === 'ifdef' ? defs.has(name) || src.includes(`#define ${name}`) : !(defs.has(name) || src.includes(`#define ${name}`)));
      stack.push([c, c, parent]);
    } else if (kw === 'elif') {
      const top = stack[stack.length - 1];
      const c = top[2] && !top[1] && evalCond(rest);
      top[0] = c;
      top[1] = top[1] || c;
    } else if (kw === 'else') {
      const top = stack[stack.length - 1];
      top[0] = top[2] && !top[1];
      top[1] = true;
    } else stack.pop();
  }
  return out.join('\n');
}

// 風景ごとに地表の空のプログラムを分ける（ADR 0054 追記 2、ユーザーの指示 2026-12-19「風景ごとに分ける方向で」）：
// 風景の番号（0 地平線・1 高原と湖畔・2 森林・3 都市・4 高地天文台・5 水平線）をコンパイル時の定数にし、使わない風景の処理を外す
describe('風景ごとの地表の空のプログラム', () => {
  it('風景の番号が SF_LAND の定数として入り、uniform では切り替えない', () => {
    // 地面のプログラムは風景によらない 1 本に（ADR 0101）。風景ごとに分かれるのは湖面と風景の形
    for (const land of [0, 1, 2, 3, 4, 5]) {
      const src = rockySurfaceFragment('temperate', land === 1 || land === 5 ? 'water' : 'features', land);
      expect(src).toContain(`#define SF_LAND ${land}`);
      expect(src).toContain('const int land = SF_LAND;');
      expect(src).not.toContain('int(uLandscape');
    }
  });

  it('湖面のプログラムは湖のある風景だけ：高原・湖畔（大気のある岩石の区分）と、地球型の水平線', () => {
    expect(surfacePasses('temperate', false, 0)).toEqual(['ground', 'sky', 'aurora', 'stars', 'clouds']);
    expect(surfacePasses('temperate', false, 1)).toContain('water');
    expect(surfacePasses('temperate', false, 5)).toContain('water');
    for (const land of [2, 3, 4]) expect(surfacePasses('temperate', false, land)).not.toContain('water');
    expect(surfacePasses('thin', false, 1)).toContain('water');
    expect(surfacePasses('thin', false, 5)).not.toContain('water');
    expect(surfacePasses('airless', false, 1)).not.toContain('water');
    expect(surfaceHasWater('temperate', 5)).toBe(true);
    expect(surfaceHasWater('thin', 5)).toBe(false);
  });

  it('使わない風景の形の判定（町・森・天文台・山並み）はプログラムに入らない', () => {
    const calls = (land: number) => {
      const src = preprocess(rockySurfaceFragment('temperate', 'features', land));
      return {
        city: src.includes('cityTrace(rh'),
        forest: src.includes('forestTrace(rh'),
        obs: src.includes('obsTrace(rh'),
        ridge: src.includes('farRidgePair(hz,'),
      };
    };
    expect(calls(0)).toEqual({ city: false, forest: false, obs: false, ridge: false });
    expect(calls(1)).toEqual({ city: false, forest: false, obs: false, ridge: true });
    expect(calls(2)).toEqual({ city: false, forest: true, obs: false, ridge: true });
    expect(calls(3)).toEqual({ city: true, forest: false, obs: false, ridge: false });
    // 高地天文台（4）は削った（ADR 0097）
    expect(rockySurfaceFragment('temperate', 'features', 2)).not.toContain('obsTrace');
    expect(calls(5)).toEqual({ city: false, forest: false, obs: false, ridge: false });
  });

  it('材質は区分と風景ごと。札に風景の番号がつく', () => {
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), false, false);
    rs.prepare('temperate', 3);
    expect(rs.materialsOf('temperate', true, 3).length).toBe(7); // オーロラは空の側と地面の側の 2 つ（ADR 0098）、風景の形（ADR 0101）
    expect(rs.materialsOf('temperate', true, 1)).toEqual([]);
    for (const m of rs.materialsOf('temperate', true, 3)) {
      const tag = m.userData.compileTag as { land?: number; layer: string };
      // 星・空・オーロラは風景によらない 1 本（ADR 0097・0098）
      expect(tag.land).toBe(['stars', 'sky', 'aurora', 'ground'].includes(tag.layer) ? 0 : 3);
    }
    rs.prepare('temperate', 1);
    expect(rs.materialsOf('temperate', true, 1).length).toBe(8);
    rs.dispose();
  });
});

// 星・空・オーロラのプログラムを風景で共有する（ADR 0097・0098）：建物・木・山の画素は、後から描く地面のプログラムが上書きする
describe('星・空・オーロラのプログラムの共有', () => {
  it('星・空・オーロラのプログラムは風景によらず同じ源（地平線のもの）。地面・湖面・雲は風景ごと', () => {
    for (const pass of ['stars', 'sky', 'aurora'] as const)
      for (const land of [1, 2, 3, 5]) expect(rockySurfaceFragment('temperate', pass, land)).toBe(rockySurfaceFragment('temperate', pass, 0));
    expect(rockySurfaceFragment('temperate', 'features', 1)).not.toBe(rockySurfaceFragment('temperate', 'features', 0));
    expect(rockySurfaceFragment('temperate', 'clouds', 3)).not.toBe(rockySurfaceFragment('temperate', 'clouds', 0));
  });

  it('同じ区分のどの風景でも星・空・オーロラの材質は同じもの。オーロラは空の側と地面の側の 2 つ', () => {
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), false, false);
    rs.prepare('temperate', 1);
    rs.prepare('temperate', 3);
    const of = (land: number, layer: string) => rs.materialsOf('temperate', true, land).filter((m) => (m.userData.compileTag as { layer: string }).layer === layer);
    for (const layer of ['stars', 'sky']) {
      expect(of(1, layer).length).toBe(1);
      expect(of(1, layer)[0]).toBe(of(3, layer)[0]);
    }
    const au = of(1, 'aurora') as THREE.ShaderMaterial[];
    expect(au.length).toBe(2);
    expect(au.map((m) => m.uniforms.uAuroraSide.value).sort()).toEqual([0, 1]);
    expect(of(3, 'aurora')).toEqual(au);
    rs.dispose();
  });

  it('描く順：星 → オーロラ（空の側）→ 空 → 地面・湖面 → オーロラ（地面の側）→ 雲', () => {
    const o = SURFACE_PASS_ORDER;
    expect(o.stars).toBeLessThan(o.aurora);
    expect(o.aurora).toBeLessThan(o.sky);
    expect(o.sky).toBeLessThan(o.ground);
    expect(o.ground).toBeLessThan(o.water);
    expect(o.ground).toBeLessThan(AURORA_GROUND_ORDER);
    expect(AURORA_GROUND_ORDER).toBeLessThan(o.clouds);
    const b = SURFACE_PASS_BLEND;
    // 星・オーロラ・空は不透明の列（地面より先・後に順で並ぶ）。透明の列だと地面の後に回る
    for (const p of ['stars', 'aurora', 'sky'] as const) expect(b[p].transparent ?? false).toBe(false);
    expect(b.stars.blending ?? THREE.NoBlending).toBe(THREE.NoBlending);
    expect(b.sky).toMatchObject({ blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    expect(b.aurora).toMatchObject({ blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  });

  it('オーロラのプログラムは uAuroraSide で空の画素（0）か地面の画素（1）だけを描く', () => {
    const src = rockySurfaceFragment('temperate', 'aurora', 0);
    expect(src).toContain('uniform float uAuroraSide;');
    expect(src).toContain('if (uAuroraSide < 0.5 ? ground : !ground) discard;');
  });
});

describe('prepareStand（ガス惑星の雲の上、ADR 0054 追記 3）', () => {
  it('地表の空だけを作り、宇宙から見た岩石の面は作らない', () => {
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), false, false);
    rs.prepareStand('gas', 0);
    expect(rs.materialsOf('gas', true, 0).length).toBeGreaterThan(0);
    expect(rs.materialsOf('gas', false, 0)).toEqual([]);
    rs.dispose();
  });
});

// オーロラを空のプログラムから分ける（ADR 0054 追記 2）：星と同じく後から足す任意の層
describe('オーロラのプログラム', () => {
  it('オーロラの積分は 1 本（all）とオーロラのプログラムだけにあり、地面・空・湖面のプログラムにはない', () => {
    const has = (pass: Parameters<typeof rockySurfaceFragment>[1]) => preprocess(rockySurfaceFragment('temperate', pass, 1)).includes('au_groundIntegrate(ro, rd');
    expect(has('all')).toBe(true);
    expect(has('aurora')).toBe(true);
    for (const pass of ['ground', 'sky', 'water', 'stars', 'clouds'] as const) expect(has(pass)).toBe(false);
  });
});

// 遠くの山並みの描き直し（ADR 0096）
describe('遠くの山並み：峰の高さの太陽・尾根の影・谷筋', () => {
  it('山並みは峰の高さで太陽の透過率を求め、尾根の影を直達光に掛ける（照明の関数を呼ぶ場所は増やさない）', () => {
    const g = preprocess(rockySurfaceFragment('temperate', 'features', 1));
    expect(g).toContain('facPos = n * (1.0 + max(mtZ, 0.0) / max(uRadiusKm, 1.0));');
    expect(g).toContain('facSh = mtSh;');
    expect(g.match(/ls_facade\(n, facN, wp, -rd, facPos, facSh\)/g)?.length).toBe(1);
    expect(g).toContain('mtSh = smoothstep(hAng - 0.015, hAng + 0.015, sunElMt);');
  });

  it('湖面に映る山にも峰の高さの太陽と尾根の影', () => {
    const w = preprocess(rockySurfaceFragment('temperate', 'water', 1));
    expect(w).toContain('groundIllumAt(n * (1.0 + max(mtZR, 0.0) / max(uRadiusKm, 1.0)), mtNR, uSunDir, shR)');
  });
});

// 稜線の傾き（ADR 0096 追記、ユーザーの指摘 2026-12-19「先端が鋭いものが並ぶことはあまりない」）：
// 高原・湖畔の山並みの式の定数をシェーダーから読み、同じ式を JS で回して稜線の傾きの分布を測る。
// 稜線の仰角の方位あたりの変化は、その距離での本当の傾き（高さ / 横）と同じ
describe('高原・湖畔の稜線の傾き', () => {
  const src = rockySurfaceFragment('temperate', 'ground', 1);
  const block = src.slice(src.indexOf('float farRidge(vec2 hz'));
  const tri = (name: string) => {
    const m = block.match(new RegExp(`float ${name} = k == 0 \\? ([\\d.]+) : k == 1 \\? ([\\d.]+) : ([\\d.]+);`));
    if (!m) throw new Error(name);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const fk = tri('fk');
  const rMix = tri('rMix');
  const H = tri('H');
  const pw = block.match(/pow\(rRaw, k == 0 \? ([\d.]+) : ([\d.]+)\)/)!.slice(1).map(Number);
  // 頂の頭打ち r (1 − r/4)
  expect(block).toContain('float rRaw = rLin * (1.0 - 0.25 * rLin);');
  const crag = Number(block.match(/crest \+ ([\d.]+) \* \(crag - 0\.38\)/)![1]);
  const fract = (x: number) => x - Math.floor(x);
  const h2 = (x: number, y: number) => {
    let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
    const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    return fract((a + b) * c);
  };
  const vn = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = h2(ix, iy), b = h2(ix + 1, iy), c = h2(ix, iy + 1), d = h2(ix + 1, iy + 1);
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
  };
  const fbm = (x: number, y: number, rm: number) => {
    let s = 0, amp = 0.5, n = 0;
    for (let i = 0; i < 4; i++) {
      const v = vn(x, y);
      let rv = 1 - Math.abs(2 * v - 1);
      rv = rv * rv * (1.25 - 0.25 * rv);
      s += amp * (v + (rv - v) * rm);
      n += amp;
      const nx = 0.8 * x + 0.6 * y, ny = -0.6 * x + 0.8 * y;
      x = nx * 2.07 + 13.1; y = ny * 2.07 + 7.7;
      amp *= 0.48;
    }
    return s / n;
  };
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const ridge = (az: number, k: number, seed: [number, number]) => {
    const hx = Math.sin(az), hy = Math.cos(az);
    const ne = fbm(hx * (1.35 + 0.45 * k) + 41.9 * k + seed[0] * 7.1, hy * (1.35 + 0.45 * k) + 19.3 + seed[1] * 7.1, 0.35);
    const env = sm(0.24, 0.78, ne);
    const n = fbm(hx * fk[k] + 17.3 * k + seed[0] * 11.3, hy * fk[k] + 31.7 + seed[1] * 11.3, rMix[k]);
    const r0 = Math.min(1.6, Math.max(0, (n - 0.22) / 0.64));
    let crest = Math.pow(r0 * (1 - 0.25 * r0), k === 0 ? pw[0] : pw[1]);
    if (k >= 1) {
      const cr = fbm(hx * fk[k] * 2.9 + 53.1 * k + seed[0] * 13.7, hy * fk[k] * 2.9 + 71.3 + seed[1] * 13.7, 0.92);
      crest = Math.min(1.08, Math.max(0, crest + crag * (cr - 0.38) * (0.35 + 0.65 * crest)));
    }
    const nb = 0.72 + 0.5 * sm(-0.35, 0.55, hy);
    const prof = k === 0 ? 0.08 + 0.92 * (0.28 * env + 0.72 * crest * (0.42 + 0.58 * env)) : 0.08 + 0.92 * (0.18 * env + 0.82 * crest * (0.34 + 0.66 * env));
    return H[k] * nb * prof;
  };
  it('奥の層（46 km）の稜線の傾きは 90% が 30° 以下・99% が 45° 以下（前は 43°・62°）', () => {
    const D = 46;
    const N = 20000;
    const slopes: number[] = [];
    for (const seed of [[5.1, 9.7], [12.3, 2.2], [0.4, 15.8]] as [number, number][]) {
      let prev = ridge(0, 2, seed);
      for (let i = 1; i <= N; i++) {
        const h = ridge((i / N) * 2 * Math.PI, 2, seed);
        slopes.push((Math.atan(Math.abs(h - prev) / ((2 * Math.PI * D) / N)) * 180) / Math.PI);
        prev = h;
      }
    }
    slopes.sort((a, b) => a - b);
    expect(slopes[Math.floor(0.9 * slopes.length)]).toBeLessThan(30);
    expect(slopes[Math.floor(0.99 * slopes.length)]).toBeLessThan(45);
    // 平らにしすぎない（山並みに見える）
    expect(slopes[Math.floor(0.9 * slopes.length)]).toBeGreaterThan(12);
  });
});

// 地面のプログラムを分ける（ADR 0101）：球の地面は区分ごとに 1 本、ビル・木・山並みは風景ごとのプログラムで地面の後に上書き
describe('地面と風景の形のプログラム', () => {
  it('地面のプログラムは風景によらない（足もとの違いは uLandscape で）', () => {
    for (const land of [1, 2, 3, 5]) expect(rockySurfaceFragment('temperate', 'ground', land)).toBe(rockySurfaceFragment('temperate', 'ground', 0));
    const g = preprocess(rockySurfaceFragment('temperate', 'ground', 3));
    expect(g).toContain('int landG = int(uLandscape + 0.5);');
    expect(g).not.toContain('cityTrace(rh');
    expect(g).toContain('col = shadeGround(n, -rd, wp, T, gains);');
  });
  it('風景の形のプログラムは形の画素だけ描き、球の地面の陰影（shadeGround）を含まない', () => {
    for (const land of [1, 2, 3]) {
      const f = preprocess(rockySurfaceFragment('temperate', 'features', land));
      expect(f).toContain('if (feat == 0) discard;');
      expect(f).not.toContain('col = shadeGround(n, -rd, wp, T, gains);');
      expect(f).not.toContain('seaShade(n, rd');
    }
  });
  it('描く順：地面 → 湖面 → 風景の形 → オーロラの地面の側。風景の形は不透明で必須の層', () => {
    const o = SURFACE_PASS_ORDER;
    expect(o.ground).toBeLessThan(o.water);
    expect(o.water).toBeLessThan(o.features);
    expect(o.features).toBeLessThan(AURORA_GROUND_ORDER);
    expect(o.sky).toBeLessThan(o.ground);
    expect(SURFACE_PASS_BLEND.features).toEqual({});
    const noise = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
    const blackbody = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const rs = new RockyScene(noise, blackbody, new THREE.CubeTexture(), false, false);
    rs.prepare('temperate', 1);
    rs.prepare('temperate', 3);
    const of = (land: number, layer: string) => rs.materialsOf('temperate', true, land).filter((m) => (m.userData.compileTag as { layer: string }).layer === layer);
    expect(of(1, 'ground')[0]).toBe(of(3, 'ground')[0]);
    expect(of(1, 'features')[0]).not.toBe(of(3, 'features')[0]);
    expect((of(3, 'features')[0].userData.compileTag as { optional: boolean }).optional).toBe(false);
    rs.dispose();
  });
});
