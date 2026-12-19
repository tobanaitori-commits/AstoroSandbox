import * as THREE from 'three';
import { DAY_PER_NIGHT } from '../sandbox/cometLayer';

/**
 * 地球の地表の画像（ADR 0027 追記）：NASA Earth Observatory の Blue Marble Next Generation（2004 年 7 月、雲なし、
 * R. Stöckli et al.）を 4096×2048 に縮めたもの（public/data/earth-bmng-july.jpg）と、そこから作った海の割合
 * （public/data/earth-water.png、2048×1024。青が強く暗い画素を海とした）。正距円筒図法で、左端が経度 −180°、上端が北緯 90°。
 * 読み込む前は uEarthOn = 0（作った模様のまま）。
 * 夜の街の明かり（ADR 0041）：NASA Earth Observatory の Black Marble 2016（Suomi NPP VIIRS の昼夜バンド、M. Román et al.）の 3 km 版から、
 * 背景の青い陸（Y − 0.53 B ≤ 0）を引いて街の光だけにし、線形の光で 4096×2048 に縮めたもの（public/data/earth-blackmarble-2016.jpg、
 * 灰色、γ 2.2 で符号化、いちばん明るい画素 = 1）。
 */
export const EARTH_LIGHTS_FILE = 'earth-blackmarble-2016.jpg';
/**
 * 街の明かりの放射輝度：画像の 1（大都市の中心）を、真上から日が当たる白いランベルト面（SUN_E）の 1.5×10⁻⁵ 倍にする。
 * VIIRS DNB で大都市の中心は約 2×10⁻⁷ W/cm²/sr = 2×10⁻³ W/m²/sr、同じ帯域（500〜900 nm、約 600 W/m²）の白い面は約 190 W/m²/sr [APPROXIMATION]。
 * 色は高圧ナトリウム灯と白色 LED の混ざり（暖かい白）。
 */
export const CITY_LIGHT_RATIO = 1.5e-5;
/**
 * 表示：街の明かりは星・夜光と同じ夜の尺度で見せる（昼の尺度のままでは 10⁻⁵ で見えない。目・長時間露光の写真の見え方）。
 * 昼の尺度の放射輝度を DAY_PER_NIGHT で夜の値にし（大都市の中心で約 23、夜光は 0.02）、CITY_NIGHT_CAP で頭打ちにする。
 * 太陽が地平線の上にある所（昼側）では出さない（実際に昼の光の 10⁻⁵ で見えない）[ILLUSTRATIVE]
 */
export const CITY_NIGHT_CAP = 3;
export const EARTH_IMAGE_FILE = 'earth-bmng-july.jpg';
export const EARTH_WATER_FILE = 'earth-water.png';

/**
 * 地球と月の地図を詰めた 1 枚（4096×2048、どれも単純円筒図法で左端が経度 −180°、上端が北緯 90°）：
 * R 海の割合・G 夜の街の明かり（地球、ADR 0050）・B 月の反射率（γ 2.2 で符号化、ADR 0069）。
 * テクスチャのユニットの上限 16（D3D11）に収めるため。地表の空のシェーダーは 16 枚ちょうどで、天の川の画像を画面の解像度で引く 1 枚を空けるために
 * 月の反射率をここへ移した（ADR 0069）。地球と月はそれぞれ読み込めたときに自分の通り道だけを書く
 */
export const EARTH_MOON_PACK_W = 4096;
export const EARTH_MOON_PACK_H = 2048;
let pack: THREE.DataTexture | null = null;
function earthMoonPack(): THREE.DataTexture {
  if (pack) return pack;
  const t = new THREE.DataTexture(new Uint8Array(EARTH_MOON_PACK_W * EARTH_MOON_PACK_H * 4).fill(255), EARTH_MOON_PACK_W, EARTH_MOON_PACK_H);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  pack = t;
  earthUniforms.uEarthWL.value = t;
  return t;
}

/** 画像の赤の値（0..255）を、縦横を 4096×2048 にそろえて読む */
function redChannel(img: CanvasImageSource): Uint8ClampedArray | null {
  const W = EARTH_MOON_PACK_W;
  const H = EARTH_MOON_PACK_H;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0, W, H);
  return g.getImageData(0, 0, W, H).data;
}

/**
 * 詰めた 1 枚の通り道 ch（0 R・1 G・2 B）に画像の赤の値を書く。DataTexture は上下を返さないので、ほかの画像（flipY）と同じ向きになるよう
 * 行を逆に並べる（データの 0 行目 = 画像の最下行）
 */
export function writeEarthMoonChannel(ch: 0 | 1 | 2, img: CanvasImageSource): boolean {
  const src = redChannel(img);
  if (!src) return false;
  const t = earthMoonPack();
  const d = t.image.data as Uint8Array;
  const W = EARTH_MOON_PACK_W;
  const H = EARTH_MOON_PACK_H;
  for (let y = 0; y < H; y++) {
    const so = y * W * 4;
    const doff = (H - 1 - y) * W * 4;
    for (let x = 0; x < W; x++) d[doff + x * 4 + ch] = src[so + x * 4];
  }
  t.needsUpdate = true;
  return true;
}

export const earthUniforms = {
  uEarthTex: { value: null as THREE.Texture | null },
  /** 地球と月の地図を詰めた 1 枚（R 海の割合・G 街の明かり・B 月の反射率、writeEarthMoonChannel） */
  uEarthWL: { value: null as THREE.Texture | null },
  uEarthOn: { value: 0 },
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

/** 画像を読む（1 回だけ）。読めなければ false（作った模様のまま） */
export function loadEarthImages(): Promise<boolean> {
  if (loading) return loading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const loader = new THREE.TextureLoader();
  const images = new THREE.ImageLoader();
  loading = Promise.all([
    loader.loadAsync(`${base}data/${EARTH_IMAGE_FILE}`),
    images.loadAsync(`${base}data/${EARTH_WATER_FILE}`),
    images.loadAsync(`${base}data/${EARTH_LIGHTS_FILE}`),
  ])
    .then(([img, water, lights]) => {
      if (!writeEarthMoonChannel(0, water) || !writeEarthMoonChannel(1, lights)) return false;
      earthUniforms.uEarthTex.value = prep(img);
      earthUniforms.uEarthOn.value = 1;
      return true;
    })
    .catch(() => false);
  return loading;
}

/** GLSL：体固定の向き q（+y が北極、経度 0 が +z、東が +x）→ 画像の座標。経度 ±180° の継ぎ目でミップマップが飛ばないよう微分を選ぶ */
export const GLSL_EARTH = /* glsl */ `
uniform sampler2D uEarthTex;
uniform sampler2D uEarthWL;
uniform float uEarthOn;
uniform float uEarth;
vec2 earthUv(vec3 q) {
  return vec2(atan(q.x, q.z) / 6.2831853 + 0.5, 0.5 + asin(clamp(q.y, -1.0, 1.0)) / 3.14159265);
}
// 色（線形、反射率の目安）と海の割合
vec4 earthSample(vec3 q) {
  vec2 uv = earthUv(q);
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec2 ub = vec2(fract(uv.x + 0.5), uv.y);
  vec2 dxb = dFdx(ub);
  vec2 dyb = dFdy(ub);
  if (abs(dxb.x) + abs(dyb.x) < abs(dx.x) + abs(dy.x)) { dx.x = dxb.x; dy.x = dyb.x; }
  vec3 c = textureGrad(uEarthTex, uv, dx, dy).rgb;
  float w = textureGrad(uEarthWL, uv, dx * 0.5, dy * 0.5).r;
  return vec4(pow(c, vec3(2.2)), w);
}
// 夜の街の明かり（放射輝度、SUN_E に対する比。ADR 0041）。lod < 0 なら画面の微分で選ぶ
const vec3 CITY_COL = vec3(1.0, 0.78, 0.52) / 0.808;
vec3 earthLights(vec3 q, float lod) {
  vec2 uv = earthUv(q);
  float l;
  if (lod < 0.0) {
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 ub = vec2(fract(uv.x + 0.5), uv.y);
    vec2 dxb = dFdx(ub);
    vec2 dyb = dFdy(ub);
    if (abs(dxb.x) + abs(dyb.x) < abs(dx.x) + abs(dy.x)) { dx.x = dxb.x; dy.x = dyb.x; }
    l = textureGrad(uEarthWL, uv, dx, dy).g;
  } else {
    l = textureLod(uEarthWL, uv, lod).g;
  }
  return CITY_COL * (pow(l, 2.2) * ${CITY_LIGHT_RATIO.toExponential(3)});
}
// 昼の尺度の放射輝度 rad（SUN_E を掛けた値）→ 夜の尺度の表示。mu0 はその地点の太陽の高度の sin
vec3 cityNightDisplay(vec3 rad, float mu0) {
  vec3 n = rad / ${DAY_PER_NIGHT.toExponential(6)};
  return n / (1.0 + n / ${CITY_NIGHT_CAP.toFixed(2)}) * (1.0 - smoothstep(-0.1, 0.03, mu0));
}
// 粗い段（雲の量の判定。微分を使わない）
vec4 earthSampleLod(vec3 q, float lod) {
  vec2 uv = earthUv(q);
  return vec4(pow(textureLod(uEarthTex, uv, lod).rgb, vec3(2.2)), textureLod(uEarthWL, uv, lod + 1.0).r);
}
`;
