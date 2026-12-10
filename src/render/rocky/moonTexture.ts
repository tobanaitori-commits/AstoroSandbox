import * as THREE from 'three';
import { MOON_RADIUS_KM, SHADOW_D0_KM, SHADOW_RATIO, SHADOW_STEPS } from '../../physics/lunarShadow';

/**
 * 月の地表の地図（ADR 0041・0043）。USGS Astrogeology の月の地図（パブリックドメイン）を範囲読みで縮めたもの：
 * - 反射率：Clementine UVVIS 750 nm Global Mosaic 118 m v2（測光補正済みの反射率。影のない低い位相角の撮像）を 4096×2048 に
 *   （public/data/moon-clementine-750.jpg、灰色、γ 2.2 で符号化）。全球の平均を MOON_MEAN_ALBEDO にそろえる。
 * - 地形：LRO LOLA Global LDEM 118 m（標高）を 2304×1152 に縮めたもの（public/data/moon-lola-height.png）。
 *   16 bit を R（上位）・G（下位）に：標高 [m] = R·256 + G − 32768（基準は半径 1737.4 km の球）。
 *   読み込んで半精度の浮動小数の標高 [km] の画像にし、縮めた段（mipmap）も作る。
 *   法線は標高の差から：n′ = normalize(n − sx·東 − sy·北)、s = dh/dx。影は太陽の方向へ地平線の高さを調べる（moonShadow）。
 * どちらも単純円筒図法で、左端が経度 −180°、上端が北緯 90°（地球の画像と同じ。経度 0 = 平均の地球の向き、IAU）。
 * 読み込む前は uMoonOn = 0（作った模様のまま）。
 */
export const MOON_ALBEDO_FILE = 'moon-clementine-750.jpg';
export const MOON_HEIGHT_FILE = 'moon-lola-height.png';
/** 全球の平均の反射率（月の正規反射率の平均 約 0.12、海 0.07・高地 0.15 前後）[APPROXIMATION] */
export const MOON_MEAN_ALBEDO = 0.12;
/** 標高の画像の幅（1 画素の角度 = 2π / 幅） */
export const MOON_HEIGHT_W = 2304;

export const moonUniforms = {
  uMoonTex: { value: null as THREE.Texture | null },
  uMoonHeight: { value: null as THREE.Texture | null },
  uMoonOn: { value: 0 },
  /** 画像の値（線形）の平均の逆数 × MOON_MEAN_ALBEDO（読み込み後に画像から測る） */
  uMoonAlbedoK: { value: 1 },
};

let loading: Promise<boolean> | null = null;

function prep(tex: THREE.Texture): THREE.Texture {
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 画像の線形の値の平均（縮めて測る） */
function meanLinear(img: CanvasImageSource & { width: number; height: number }): number {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return 0.5;
  g.drawImage(img, 0, 0, 256, 128);
  const d = g.getImageData(0, 0, 256, 128).data;
  let s = 0;
  let w = 0;
  for (let y = 0; y < 128; y++) {
    // 面積の重み cos φ
    const cw = Math.cos(((y + 0.5) / 128 - 0.5) * Math.PI);
    for (let x = 0; x < 256; x++) {
      s += (d[(y * 256 + x) * 4] / 255) ** 2.2 * cw;
      w += cw;
    }
  }
  return s / w;
}

/** RGBA（R 上位・G 下位）→ 標高 [km] */
export function decodeMoonHeight(rgba: ArrayLike<number>, n: number): Float32Array {
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = (rgba[i * 4] * 256 + rgba[i * 4 + 1] - 32768) / 1000;
  return h;
}

/** 縦横を半分（切り捨て、最小 1）に：2×2 の平均。端の奇数の行・列は捨てる */
export function halveHeights(src: Float32Array, w: number, h: number): { data: Float32Array; width: number; height: number } {
  const W = Math.max(1, w >> 1);
  const H = Math.max(1, h >> 1);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.min(2 * y, h - 1);
    const y1 = Math.min(2 * y + 1, h - 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.min(2 * x, w - 1);
      const x1 = Math.min(2 * x + 1, w - 1);
      out[y * W + x] = 0.25 * (src[y0 * w + x0] + src[y0 * w + x1] + src[y1 * w + x0] + src[y1 * w + x1]);
    }
  }
  return { data: out, width: W, height: H };
}

async function loadHeight(url: string): Promise<THREE.Texture> {
  const blob = await (await fetch(url)).blob();
  // 色の変換をさせない（16 bit の値をそのまま読む）
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2d');
  g.drawImage(bmp, 0, 0);
  const n = bmp.width * bmp.height;
  let lv = { data: decodeMoonHeight(g.getImageData(0, 0, bmp.width, bmp.height).data, n), width: bmp.width, height: bmp.height };
  const half = (a: Float32Array) => {
    const u = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) u[i] = THREE.DataUtils.toHalfFloat(a[i]);
    return u;
  };
  const mips: { data: Uint16Array; width: number; height: number }[] = [];
  for (;;) {
    mips.push({ data: half(lv.data), width: lv.width, height: lv.height });
    if (lv.width === 1 && lv.height === 1) break;
    lv = halveHeights(lv.data, lv.width, lv.height);
  }
  const tex = new THREE.DataTexture(mips[0].data, mips[0].width, mips[0].height, THREE.RedFormat, THREE.HalfFloatType);
  tex.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** 画像を読む（1 回だけ）。読めなければ false */
export function loadMoonImages(): Promise<boolean> {
  if (loading) return loading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const loader = new THREE.TextureLoader();
  loading = Promise.all([loader.loadAsync(`${base}data/${MOON_ALBEDO_FILE}`), loadHeight(`${base}data/${MOON_HEIGHT_FILE}`)])
    .then(([alb, height]) => {
      moonUniforms.uMoonTex.value = prep(alb);
      moonUniforms.uMoonHeight.value = height;
      moonUniforms.uMoonAlbedoK.value = MOON_MEAN_ALBEDO / Math.max(meanLinear(alb.image as HTMLImageElement), 1e-3);
      moonUniforms.uMoonOn.value = 1;
      return true;
    })
    .catch(() => false);
  return loading;
}

const f = (x: number) => x.toFixed(6);

/**
 * GLSL：体固定の向き q（+y が北極、経度 0 が +z、東が +x）→ 反射率（無彩色）と、地形で傾けた法線（体固定）。lod < 0 なら画面の微分で。
 * moonShadow(q, s, lod, sunR)：体固定の太陽の向き s での太陽の見えている割合（地形の影、src/physics/lunarShadow.ts と同じ手順）。
 */
export const GLSL_MOON = /* glsl */ `
uniform sampler2D uMoonTex;
uniform sampler2D uMoonHeight;
uniform float uMoonOn;
uniform float uMoonAlbedoK;
uniform float uMoon;
const float MOON_R_KM = ${f(MOON_RADIUS_KM)};
const float MOON_TEXEL = ${f((2 * Math.PI) / MOON_HEIGHT_W)};
vec2 moonUv(vec3 q) {
  return vec2(atan(q.x, q.z) / 6.2831853 + 0.5, 0.5 + asin(clamp(q.y, -1.0, 1.0)) / 3.14159265);
}
// 標高 [km]
float moonH(vec3 q, float lod) {
  return textureLod(uMoonHeight, moonUv(q), lod).r;
}
// 画面の 1 画素に入る標高の画像の画素の数（log2）
float moonLodQ(vec3 q) {
  float w = max(length(dFdx(q)), length(dFdy(q)));
  return clamp(log2(max(w, 1e-9) / MOON_TEXEL), 0.0, 10.0);
}
// 反射率（x）と体固定の法線（yzw）
vec4 moonSample(vec3 q, float lod) {
  vec2 uv = moonUv(q);
  float a;
  float lh;
  if (lod < 0.0) {
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 ub = vec2(fract(uv.x + 0.5), uv.y);
    vec2 dxb = dFdx(ub);
    vec2 dyb = dFdy(ub);
    if (abs(dxb.x) + abs(dyb.x) < abs(dx.x) + abs(dy.x)) { dx.x = dxb.x; dy.x = dyb.x; }
    a = textureGrad(uMoonTex, uv, dx, dy).r;
    lh = moonLodQ(q);
  } else {
    a = textureLod(uMoonTex, uv, lod).r;
    lh = lod;
  }
  vec3 e = normalize(vec3(q.z, 0.0, -q.x) + vec3(1e-6, 0.0, 0.0));
  vec3 nn = cross(q, e);
  // 標高の差で傾き（中心差分、間隔はその段の 1 画素）
  float dl = MOON_TEXEL * exp2(lh);
  float sx = (moonH(normalize(q + e * dl), lh) - moonH(normalize(q - e * dl), lh)) / (2.0 * dl * MOON_R_KM);
  float sy = (moonH(normalize(q + nn * dl), lh) - moonH(normalize(q - nn * dl), lh)) / (2.0 * dl * MOON_R_KM);
  return vec4(pow(a, 2.2) * uMoonAlbedoK, normalize(q - sx * e - sy * nn));
}
// 地形の影：太陽の方向へ大円に沿って地平線の仰角を調べる。球の丸みで遠くは d²/(2R) 下がる（ADR 0043）
float moonShadow(vec3 q, vec3 s, float lod, float sunR) {
  float se = dot(s, q);
  // 太陽が 20° より高ければ影はほぼない。7.5° より深く沈めば高さ 10 km の峰も届かない
  if (se > 0.34) return 1.0;
  if (se < -0.13) return 0.0;
  vec3 t = s - q * se;
  float tl = length(t);
  if (tl < 1e-6) return 1.0;
  t /= tl;
  float lv = clamp(lod, 0.0, 2.0);
  float h0 = moonH(q, lv);
  float d = ${f(SHADOW_D0_KM)} * exp2(lv);
  float m = -1e9;
  for (int i = 0; i < ${SHADOW_STEPS}; i++) {
    float an = d / MOON_R_KM;
    vec3 p = q * cos(an) + t * sin(an);
    m = max(m, (moonH(p, lv) - h0 - d * d / (2.0 * MOON_R_KM)) / d);
    d *= ${f(SHADOW_RATIO)};
  }
  return clamp((asin(clamp(se, -1.0, 1.0)) - atan(m)) / (2.0 * sunR) + 0.5, 0.0, 1.0);
}
`;
