import * as THREE from 'three';

/**
 * 地球の地表の画像（ADR 0027 追記）：NASA Earth Observatory の Blue Marble Next Generation（2004 年 7 月、雲なし、
 * R. Stöckli et al.）を 4096×2048 に縮めたもの（public/data/earth-bmng-july.jpg）と、そこから作った海の割合
 * （public/data/earth-water.png、2048×1024。青が強く暗い画素を海とした）。正距円筒図法で、左端が経度 −180°、上端が北緯 90°。
 * 読み込む前は uEarthOn = 0（作った模様のまま）。
 */
export const EARTH_IMAGE_FILE = 'earth-bmng-july.jpg';
export const EARTH_WATER_FILE = 'earth-water.png';

export const earthUniforms = {
  uEarthTex: { value: null as THREE.Texture | null },
  uEarthWater: { value: null as THREE.Texture | null },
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
  loading = Promise.all([loader.loadAsync(`${base}data/${EARTH_IMAGE_FILE}`), loader.loadAsync(`${base}data/${EARTH_WATER_FILE}`)])
    .then(([img, water]) => {
      earthUniforms.uEarthTex.value = prep(img);
      earthUniforms.uEarthWater.value = prep(water);
      earthUniforms.uEarthOn.value = 1;
      return true;
    })
    .catch(() => false);
  return loading;
}

/** GLSL：体固定の向き q（+y が北極、経度 0 が +z、東が +x）→ 画像の座標。経度 ±180° の継ぎ目でミップマップが飛ばないよう微分を選ぶ */
export const GLSL_EARTH = /* glsl */ `
uniform sampler2D uEarthTex;
uniform sampler2D uEarthWater;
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
  float w = textureGrad(uEarthWater, uv, dx * 0.5, dy * 0.5).r;
  return vec4(pow(c, vec3(2.2)), w);
}
// 粗い段（雲の量の判定。微分を使わない）
vec4 earthSampleLod(vec3 q, float lod) {
  vec2 uv = earthUv(q);
  return vec4(pow(textureLod(uEarthTex, uv, lod).rgb, vec3(2.2)), textureLod(uEarthWater, uv, lod).r);
}
`;
