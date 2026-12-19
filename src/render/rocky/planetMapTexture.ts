import * as THREE from 'three';
import { SATURN_BANDS } from '../../data/saturnBands';

/**
 * 惑星の地図（ADR 0050）。どれもパブリックドメイン：
 * - 火星：USGS Astrogeology の Viking MDIM 2.1 のカラーのモザイク（NASA Ames の色付け）を USGS の地図サーバー（WMS）から 4096×2048 で取り、
 *   2048×1024 に縮めたもの（public/data/mars-viking-mdim21-color.jpg）。単純円筒図法、左端が東経 −180°、上端が北緯 90°（惑星中心の座標）。
 * - 木星：NASA/JPL/Space Science Institute の Cassini の全球の地図 PIA07782（2000 年 12 月、狭角カメラ 36 枚、色は目で見る色に近い）を
 *   3601×1801 → 2048×1024 に縮めたもの（public/data/jupiter-cassini-pia07782.jpg）。惑星中心の緯度・経度の単純円筒図法。
 *   木星の雲は日々動く（大赤斑の経度も年に数十度ずれる）ので、経度の向きは合わせていない [ILLUSTRATIVE の自転の位相]。
 * - 土星：Cassini の写真 PIA06193 の緯度ごとの色（src/data/saturnBands.ts）。経度の方向の模様はない。
 * 画像は sRGB（γ 2.2 で近似して線形に）。全球の平均（cos 緯度の重み）の輝度を幾何アルベドの目安にそろえる
 * （火星 0.17、木星 0.52）[APPROXIMATION]。読み込む前は uPlanetMapsOn の各成分が 0（作った模様のまま）。
 */
export const MARS_MAP_FILE = 'mars-viking-mdim21-color.jpg';
export const JUPITER_MAP_FILE = 'jupiter-cassini-pia07782.jpg';
export const MARS_MEAN_ALBEDO = 0.17;
export const JUPITER_MEAN_ALBEDO = 0.52;
/** 土星の縞の平均の輝度（幾何アルベド 0.50 の目安）[APPROXIMATION] */
export const SATURN_MEAN_ALBEDO = 0.5;

/** 緯度 [deg]（惑星面の緯度）→ 土星の線形の色（平均の輝度 1）。1° ごとの表を線形に補間、端は両端の値 */
export function saturnBandAt(latDeg: number): [number, number, number] {
  const x = Math.max(0, Math.min(SATURN_BANDS.length - 1, latDeg + 89.5));
  const i = Math.min(SATURN_BANDS.length - 2, Math.floor(x));
  const t = x - i;
  const a = SATURN_BANDS[i];
  const b = SATURN_BANDS[i + 1];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * 1 枚のアトラス（テクスチャのユニットの上限 16 に収めるため。岩石惑星の空のシェーダーは月・地球・大気で 14 枚使う）：
 * キャンバスの行 0〜1023 が火星、1024〜2047 が木星（どちらも 2048×1024 に描く）、2048〜2055 が土星の縞（横に緯度 −90°〜+90°）。
 * 値は γ 2.2 で符号化（土星は ×SATURN_MEAN_ALBEDO / satScale）。flipY でテクスチャの v = 1 − 行 / 高さ
 */
export const ATLAS_W = 2048;
export const ATLAS_MAP_H = 1024;
export const ATLAS_H = 2 * ATLAS_MAP_H + 8;

let atlas: { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture } | null = null;

/** 土星の縞の符号化の尺度（いちばん明るい成分が 1 を超えないように） */
function saturnScale(): number {
  let m = 0;
  for (const c of SATURN_BANDS) m = Math.max(m, c[0] * SATURN_MEAN_ALBEDO, c[1] * SATURN_MEAN_ALBEDO, c[2] * SATURN_MEAN_ALBEDO);
  return Math.max(1, m);
}

function ensureAtlas(): typeof atlas {
  if (atlas || typeof document === 'undefined') return atlas;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, ATLAS_W, ATLAS_H);
  const sc = saturnScale();
  const img = g.createImageData(ATLAS_W, 8);
  for (let x = 0; x < ATLAS_W; x++) {
    const c = saturnBandAt(((x + 0.5) / ATLAS_W) * 180 - 90);
    for (let y = 0; y < 8; y++) {
      const o = (y * ATLAS_W + x) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = Math.round(255 * ((c[k] * SATURN_MEAN_ALBEDO) / sc) ** (1 / 2.2));
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 2 * ATLAS_MAP_H);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  atlas = { canvas, g, tex };
  planetMapUniforms.uPlanetAtlas.value = tex;
  planetMapUniforms.uPlanetMapK.value.z = sc;
  return atlas;
}

export const planetMapUniforms = {
  uPlanetAtlas: { value: null as THREE.Texture | null },
  /** x：火星、y：木星の画像を読み込んだか（1/0）。土星の縞はアトラスを作ればある */
  uPlanetMapsOn: { value: new THREE.Vector2(0, 0) },
  /** x 火星・y 木星：画像の線形の値の平均の逆数 × 平均のアルベド。z：土星の縞の符号化の尺度 */
  uPlanetMapK: { value: new THREE.Vector3(1, 1, 1) },
};

/** 土星の縞（アトラスを作る） */
export function ensureSaturnBands(): void {
  ensureAtlas();
}

/** 画像の線形の輝度の平均（縮めて測る、面積の重み cos φ） */
function meanLuminance(img: CanvasImageSource & { width: number; height: number }): number {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return 0.3;
  g.drawImage(img, 0, 0, 256, 128);
  const d = g.getImageData(0, 0, 256, 128).data;
  let s = 0;
  let w = 0;
  for (let y = 0; y < 128; y++) {
    const cw = Math.cos(((y + 0.5) / 128 - 0.5) * Math.PI);
    for (let x = 0; x < 256; x++) {
      const o = (y * 256 + x) * 4;
      s += (0.2126 * (d[o] / 255) ** 2.2 + 0.7152 * (d[o + 1] / 255) ** 2.2 + 0.0722 * (d[o + 2] / 255) ** 2.2) * cw;
      w += cw;
    }
  }
  return s / w;
}

const loading: Partial<Record<'mars' | 'jupiter', Promise<boolean>>> = {};

/** 火星・木星の画像を読む（それぞれ 1 回だけ）。読めなければ false */
export function loadPlanetMap(which: 'mars' | 'jupiter'): Promise<boolean> {
  const p = loading[which];
  if (p) return p;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const file = which === 'mars' ? MARS_MAP_FILE : JUPITER_MAP_FILE;
  const q = new THREE.ImageLoader()
    .loadAsync(`${base}data/${file}`)
    .then((img) => {
      const at = ensureAtlas();
      if (!at) return false;
      const k = (which === 'mars' ? MARS_MEAN_ALBEDO : JUPITER_MEAN_ALBEDO) / Math.max(meanLuminance(img), 1e-3);
      at.g.drawImage(img, 0, which === 'mars' ? 0 : ATLAS_MAP_H, ATLAS_W, ATLAS_MAP_H);
      at.tex.needsUpdate = true;
      if (which === 'mars') {
        planetMapUniforms.uPlanetMapK.value.x = k;
        planetMapUniforms.uPlanetMapsOn.value.x = 1;
      } else {
        planetMapUniforms.uPlanetMapK.value.y = k;
        planetMapUniforms.uPlanetMapsOn.value.y = 1;
      }
      return true;
    })
    .catch(() => false);
  loading[which] = q;
  return q;
}

/** 要る地図を読み始める（土星の表は同期で作る） */
/** 天王星・海王星は地図がない（シェーダーの色と模様、ADR 0058）ので何もしない */
export function requestPlanetMap(map: 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune' | null | undefined): void {
  if (map === 'saturn') ensureSaturnBands();
  else if (map === 'mars' || map === 'jupiter') void loadPlanetMap(map);
}

/**
 * GLSL：体固定の向き q（+y が北極、経度 0 が +z、東が +x。月・地球の画像と同じ）→ 線形のアルベド。
 * lod < 0 なら画面の微分で（経度 ±180° の継ぎ目は fract でずらした微分の小さい方）。
 * pmSaturn(latSin)：惑星面緯度の正弦 → 色（アルベド込み）
 */
export const GLSL_PLANET_MAPS = /* glsl */ `
uniform sampler2D uPlanetAtlas;
uniform vec2 uPlanetMapsOn;
uniform vec3 uPlanetMapK;
vec2 pmUv(vec3 q) {
  return vec2(atan(q.x, q.z) / 6.2831853 + 0.5, 0.5 + asin(clamp(q.y, -1.0, 1.0)) / 3.14159265);
}
// region 0：火星、1：木星。地図の v → アトラスの v（端の半画素の内側に収める）
vec3 pmTex(float region, vec3 q, float lod) {
  vec2 uv = pmUv(q);
  const float H = ${ATLAS_H}.0;
  const float MH = ${ATLAS_MAP_H}.0;
  float vy = 1.0 - (region * MH + (1.0 - clamp(uv.y, 0.5 / MH, 1.0 - 0.5 / MH)) * MH) / H;
  vec2 ua = vec2(uv.x, vy);
  vec3 c;
  if (lod < 0.0) {
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 ub = vec2(fract(uv.x + 0.5), uv.y);
    vec2 dxb = dFdx(ub);
    vec2 dyb = dFdy(ub);
    if (abs(dxb.x) + abs(dyb.x) < abs(dx.x) + abs(dy.x)) { dx.x = dxb.x; dy.x = dyb.x; }
    dx.y *= MH / H;
    dy.y *= MH / H;
    c = textureGrad(uPlanetAtlas, ua, dx, dy).rgb;
  } else {
    c = textureLod(uPlanetAtlas, ua, lod).rgb;
  }
  return pow(max(c, vec3(0.0)), vec3(2.2));
}
vec3 pmMars(vec3 q, float lod) { return pmTex(0.0, q, lod) * uPlanetMapK.x; }
vec3 pmJupiter(vec3 q, float lod) { return pmTex(1.0, q, lod) * uPlanetMapK.y; }
vec3 pmSaturn(float latSin) {
  float lat = degrees(asin(clamp(latSin, -1.0, 1.0)));
  vec3 c = textureLod(uPlanetAtlas, vec2(clamp((lat + 90.0) / 180.0, 0.5 / ${ATLAS_W}.0, 1.0 - 0.5 / ${ATLAS_W}.0), 1.0 - (2.0 * ${ATLAS_MAP_H}.0 + 4.0) / ${ATLAS_H}.0), 0.0).rgb;
  return pow(max(c, vec3(0.0)), vec3(2.2)) * uPlanetMapK.z;
}
`;
