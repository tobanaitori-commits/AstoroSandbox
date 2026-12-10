import * as THREE from 'three';

/**
 * 月の地表の地図（ADR 0041）。USGS Astrogeology の月の地図（パブリックドメイン）を範囲読みで縮めたもの：
 * - 反射率：Clementine UVVIS 750 nm Global Mosaic 118 m v2（測光補正済みの反射率。影のない低い位相角の撮像）を 4096×2048 に
 *   （public/data/moon-clementine-750.jpg、灰色、γ 2.2 で符号化）。全球の平均を MOON_MEAN_ALBEDO にそろえる。
 * - 地形：LRO LOLA Global LDEM 118 m（標高）を 2304×1152 に縮め、東西・南北の傾き dh/dx・dh/dy を ±MOON_SLOPE_MAX で
 *   R・G に入れたもの（public/data/moon-lola-slope.png）。法線は n′ = normalize(n − sx·東 − sy·北)。
 * どちらも単純円筒図法で、左端が経度 −180°、上端が北緯 90°（地球の画像と同じ。経度 0 = 平均の地球の向き、IAU）。
 * 読み込む前は uMoonOn = 0（作った模様のまま）。
 */
export const MOON_ALBEDO_FILE = 'moon-clementine-750.jpg';
export const MOON_SLOPE_FILE = 'moon-lola-slope.png';
/** 全球の平均の反射率（月の正規反射率の平均 約 0.12、海 0.07・高地 0.15 前後）[APPROXIMATION] */
export const MOON_MEAN_ALBEDO = 0.12;
/** 傾きの画像の 0..1 ↔ −MOON_SLOPE_MAX..+MOON_SLOPE_MAX */
export const MOON_SLOPE_MAX = 0.5;

export const moonUniforms = {
  uMoonTex: { value: null as THREE.Texture | null },
  uMoonSlope: { value: null as THREE.Texture | null },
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

/** 画像を読む（1 回だけ）。読めなければ false */
export function loadMoonImages(): Promise<boolean> {
  if (loading) return loading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const loader = new THREE.TextureLoader();
  loading = Promise.all([loader.loadAsync(`${base}data/${MOON_ALBEDO_FILE}`), loader.loadAsync(`${base}data/${MOON_SLOPE_FILE}`)])
    .then(([alb, slope]) => {
      moonUniforms.uMoonTex.value = prep(alb);
      const sl = prep(slope);
      sl.anisotropy = 4;
      moonUniforms.uMoonSlope.value = sl;
      moonUniforms.uMoonAlbedoK.value = MOON_MEAN_ALBEDO / Math.max(meanLinear(alb.image as HTMLImageElement), 1e-3);
      moonUniforms.uMoonOn.value = 1;
      return true;
    })
    .catch(() => false);
  return loading;
}

/** GLSL：体固定の向き q（+y が北極、経度 0 が +z、東が +x）→ 反射率（無彩色）と、地形の傾きで傾けた法線（体固定）。lod < 0 なら画面の微分で */
export const GLSL_MOON = /* glsl */ `
uniform sampler2D uMoonTex;
uniform sampler2D uMoonSlope;
uniform float uMoonOn;
uniform float uMoonAlbedoK;
uniform float uMoon;
vec2 moonUv(vec3 q) {
  return vec2(atan(q.x, q.z) / 6.2831853 + 0.5, 0.5 + asin(clamp(q.y, -1.0, 1.0)) / 3.14159265);
}
// 反射率（x）と体固定の法線（yzw）
vec4 moonSample(vec3 q, float lod) {
  vec2 uv = moonUv(q);
  vec3 s;
  float a;
  if (lod < 0.0) {
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 ub = vec2(fract(uv.x + 0.5), uv.y);
    vec2 dxb = dFdx(ub);
    vec2 dyb = dFdy(ub);
    if (abs(dxb.x) + abs(dyb.x) < abs(dx.x) + abs(dy.x)) { dx.x = dxb.x; dy.x = dyb.x; }
    a = textureGrad(uMoonTex, uv, dx, dy).r;
    s = textureGrad(uMoonSlope, uv, dx, dy).rgb;
  } else {
    a = textureLod(uMoonTex, uv, lod).r;
    s = textureLod(uMoonSlope, uv, lod).rgb;
  }
  vec2 sl = (s.rg * 2.0 - 1.0) * ${MOON_SLOPE_MAX.toFixed(3)};
  vec3 e = normalize(vec3(q.z, 0.0, -q.x) + vec3(1e-6, 0.0, 0.0));
  vec3 nn = cross(q, e);
  return vec4(pow(a, 2.2) * uMoonAlbedoK, normalize(q - sl.x * e - sl.y * nn));
}
`;
