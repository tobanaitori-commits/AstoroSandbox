import * as THREE from 'three';
import {
  DSO_PATCH_VISIBILITY,
  dsoPatchGain,
  dsoTileBasis,
  dsoSkyIndex,
  DSO_INDEX_H,
  DSO_INDEX_K,
  DSO_INDEX_W,
  type DsoAtlasPatch,
  BRIGHT_STAR_MAG,
  STAR_CELL_GRID,
  STAR_CELL_MARGIN,
  STAR_MAG_GAMMA,
  STAR_P0,
  bvToTeff,
  buildStarCells,
  decodeStarCatalog,
  dsoMeanSurfaceDisplay,
  raDecToVec,
  starDisplayPeak,
  type CatalogDso,
  type CatalogStar,
} from '../../physics/starCatalog';

/**
 * 実在の星表・深宇宙天体の GPU 側（ADR 0028）。
 *   - 明るい星（V ≤ 6.5）：立方体の面を 24 × 24 に分けたセルの索引（データテクスチャ）を毎フレーム参照し、
 *     画素の方向のセルの星だけをガウスの点で描く（レンズの足跡・瞬き・周波数比 g は手続きの星と同じ扱い）。
 *   - 暗い星（V > 6.5）・深宇宙天体：SkyCubemap のベイクで、点・四角形を加算で描き込む。
 * 読み込み前・読み込みに失敗したときは手続きの星（今までどおり）。
 *
 * 一様変数は 1 つの共有オブジェクト（skyCatalogUniforms）。GLSL_SKYFIELD を使うすべてのマテリアルに広げて渡す。
 * uSkyEq は「実験の座標系 → 赤道座標 J2000」。SkyCubemap が自分の銀河の向きから設定する（いま動いている実験のもの）。
 */

/** 深宇宙天体の画像の数の上限（アトラスは天体の幅に合わせた 128〜512 px の区画の棚詰め、ADR 0028 追記 4） */
export const MAX_DSO_PATCHES = 128;

function emptyTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export const skyCatalogUniforms = {
  uStarCells: { value: emptyTexture() },
  uStarData: { value: emptyTexture() },
  uStarGrid: { value: STAR_CELL_GRID },
  uStarOn: { value: 0 },
  /** 星表の点の星を描くか（全天キューブマップを焼くときは 0：使う側のシェーダーが画面の解像度で描く。焼くと 0.18° の粗い玉になった） */
  uStarPoints: { value: 1 },
  uSkyEq: { value: new THREE.Matrix3() },
  // 深宇宙天体の画像のアトラス（ESO・ESA/Hubble、星を除いたもの。public/data/dso-atlas.*）
  uDsoTex: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  uDsoN: { value: 0 },
  /** 区画ごとに 4 テクセル：(中心, tan 半分の幅)・(東, 明るさの係数)・(北, 画素数)・(アトラスの uv の範囲 u0, v0, du, dv)。
   * 中心・東・北は赤道座標。uniform の配列にしないのは、BH のレイトレーサーなど uniform の多いシェーダーで上限を超えないように */
  uDsoParams: { value: emptyTexture() as THREE.DataTexture },
  /** 空のマス（赤経・赤緯 DSO_INDEX_W × DSO_INDEX_H）ごとの区画の番号 + 1（0 は空き）。1 マス 2 テクセル（8 個） */
  uDsoIndex: { value: emptyTexture() as THREE.DataTexture },
};
skyCatalogUniforms.uDsoTex.value.needsUpdate = true;

/** 実験の座標系 → 赤道座標（行優先 3×3）を設定する */
export function setSkyEquatorialFrame(rowMajor: readonly number[]): void {
  skyCatalogUniforms.uSkyEq.value.set(rowMajor[0], rowMajor[1], rowMajor[2], rowMajor[3], rowMajor[4], rowMajor[5], rowMajor[6], rowMajor[7], rowMajor[8]);
}

/**
 * 天の川の画像（ESO/S. Brunier の eso0932a から星を除いたもの、CC BY 4.0、public/data/LICENSE-SKY-IMAGES.txt）。
 * 銀河座標の正距円筒図法（中央が銀河中心、銀経は左へ増える、上が銀河の北極）。
 * 値は線形の光の (L / MW_IMAGE_MAX)^(1/2.2) で、L は元の画像の背景を引いた線形の値（0..1）。
 */
export const MW_IMAGE_FILE = 'milkyway-eso0932a-starless.jpg';
export const MW_IMAGE_MAX = 0.9212;
/** 画像に写っている（重ねて描くと二重になる）深宇宙天体 */
export const MW_IMAGE_DUPLICATE_DSOS: readonly string[] = ['Large Magellanic Cloud', 'Small Magellanic Cloud', 'Sagittarius Star Cloud'];

export const skyMilkyWayUniforms = {
  uMwTex: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  uMwOn: { value: 0 },
};
skyMilkyWayUniforms.uMwTex.value.needsUpdate = true;

let mwLoading: Promise<boolean> | null = null;
const mwListeners = new Set<() => void>();

/** 天の川の画像を読み込む（1 回だけ）。読み込めたら uMwOn = 1 にして登録した関数を呼ぶ */
export function loadMilkyWayImage(): Promise<boolean> {
  if (mwLoading) return mwLoading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  mwLoading = new THREE.TextureLoader()
    .loadAsync(`${base}data/${MW_IMAGE_FILE}`)
    .then((tex) => {
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      skyMilkyWayUniforms.uMwTex.value = tex;
      skyMilkyWayUniforms.uMwOn.value = 1;
      for (const cb of mwListeners) cb();
      mwListeners.clear();
      return true;
    })
    .catch(() => false);
  return mwLoading;
}

/** 天の川の画像が読み込めたら呼ぶ（読み込み済みならすぐ）。戻り値で登録を外す */
export function onMilkyWayImage(cb: () => void): () => void {
  if (skyMilkyWayUniforms.uMwOn.value > 0.5) cb();
  else mwListeners.add(cb);
  return () => mwListeners.delete(cb);
}

let dsoLoading: Promise<DsoAtlasPatch[] | null> | null = null;
let dsoLoaded: DsoAtlasPatch[] | null = null;
const dsoListeners = new Set<(p: DsoAtlasPatch[]) => void>();

/** 深宇宙天体の画像のアトラスを読み込む（1 回だけ）。読み込めたら一様変数を入れて登録した関数を呼ぶ */
export function loadDsoAtlas(): Promise<DsoAtlasPatch[] | null> {
  if (dsoLoading) return dsoLoading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  dsoLoading = (async () => {
    try {
      const r = await fetch(`${base}data/dso-atlas.json`);
      if (!r.ok) return null;
      const doc = (await r.json()) as { patches: DsoAtlasPatch[] };
      const tex = await new THREE.TextureLoader().loadAsync(`${base}data/dso-atlas.jpg`);
      tex.colorSpace = THREE.NoColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      const patches = doc.patches.slice(0, MAX_DSO_PATCHES);
      const u = skyCatalogUniforms;
      const data = new Float32Array(MAX_DSO_PATCHES * 4 * 4);
      patches.forEach((p, i) => {
        const b = dsoTileBasis(p.ra, p.dec);
        data.set(
          [b.c[0], b.c[1], b.c[2], p.tanHalf, b.east[0], b.east[1], b.east[2], dsoPatchGain(p) * DSO_PATCH_VISIBILITY, b.north[0], b.north[1], b.north[2], p.px, ...p.rect],
          i * 16,
        );
      });
      const params = new THREE.DataTexture(data, MAX_DSO_PATCHES * 4, 1, THREE.RGBAFormat, THREE.FloatType);
      params.needsUpdate = true;
      const { cells } = dsoSkyIndex(patches);
      const idx = new Float32Array(DSO_INDEX_W * DSO_INDEX_H * DSO_INDEX_K);
      for (let n = 0; n < cells.length; n++) idx[n] = cells[n] + 1;
      const index = new THREE.DataTexture(idx, DSO_INDEX_W * (DSO_INDEX_K / 4), DSO_INDEX_H, THREE.RGBAFormat, THREE.FloatType);
      index.needsUpdate = true;
      u.uDsoParams.value.dispose();
      u.uDsoParams.value = params;
      u.uDsoIndex.value.dispose();
      u.uDsoIndex.value = index;
      u.uDsoTex.value = tex;
      u.uDsoN.value = patches.length;
      dsoLoaded = patches;
      for (const cb of dsoListeners) cb(patches);
      dsoListeners.clear();
      return patches;
    } catch {
      return null;
    }
  })();
  return dsoLoading;
}

/** アトラスを読み込んだら呼ぶ（読み込み済みならすぐ）。戻り値で登録を外す */
export function onDsoAtlas(cb: (p: DsoAtlasPatch[]) => void): () => void {
  if (dsoLoaded) cb(dsoLoaded);
  else dsoListeners.add(cb);
  return () => dsoListeners.delete(cb);
}

/** 画像で描く深宇宙天体の名前（星表の四角形を重ねない） */
export function dsoAtlasHiddenNames(): Set<string> {
  return new Set((dsoLoaded ?? []).flatMap((p) => p.hide));
}

export interface SkyCatalogData {
  faint: CatalogStar[];
  dsos: CatalogDso[];
}

let loaded: SkyCatalogData | null = null;
let loading: Promise<SkyCatalogData | null> | null = null;
const listeners = new Set<(d: SkyCatalogData) => void>();

/** 読み込んだら呼ぶ（読み込み済みならすぐ呼ぶ）。戻り値で登録を外す */
export function onSkyCatalog(cb: (d: SkyCatalogData) => void): () => void {
  if (loaded) cb(loaded);
  else listeners.add(cb);
  return () => listeners.delete(cb);
}

/** 星表を読み込む（1 回だけ）。失敗したら null（手続きの星のまま） */
export function loadSkyCatalog(): Promise<SkyCatalogData | null> {
  if (loading) return loading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  loading = (async () => {
    try {
      const [sr, dr] = await Promise.all([fetch(`${base}data/stars-hyg41.bin`), fetch(`${base}data/dso-hyg.json`)]);
      if (!sr.ok || !dr.ok) return null;
      const stars = decodeStarCatalog(await sr.arrayBuffer());
      const dsos = (await dr.json()) as CatalogDso[];
      const bright = stars.filter((s) => s.mag <= BRIGHT_STAR_MAG);
      const faint = stars.filter((s) => s.mag > BRIGHT_STAR_MAG);
      uploadBrightStars(bright);
      loaded = { faint, dsos };
      skyCatalogUniforms.uStarOn.value = 1;
      for (const cb of listeners) cb(loaded);
      listeners.clear();
      return loaded;
    } catch {
      return null;
    }
  })();
  return loading;
}

function uploadBrightStars(bright: readonly CatalogStar[]): void {
  const n = STAR_CELL_GRID;
  const c = buildStarCells(bright, n, STAR_CELL_MARGIN);
  // セル：幅 6N（面 × 列）、高さ N（行）。テクセル (f N + i, j) ↔ セル f N² + j N + i
  const cellTex = new Float32Array(6 * n * n * 4);
  for (let f = 0; f < 6; f++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const cell = f * n * n + j * n + i;
        const t = (j * 6 * n + f * n + i) * 4;
        cellTex[t] = c.cells[cell * 2];
        cellTex[t + 1] = c.cells[cell * 2 + 1];
      }
  const cells = new THREE.DataTexture(cellTex, 6 * n, n, THREE.RGBAFormat, THREE.FloatType);
  cells.needsUpdate = true;
  const W = 2048;
  const H = Math.max(1, Math.ceil(c.entries / W));
  const data = new Float32Array(W * H * 4);
  data.set(c.data.subarray(0, c.entries * 4));
  const dataTex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  dataTex.needsUpdate = true;
  skyCatalogUniforms.uStarCells.value.dispose();
  skyCatalogUniforms.uStarData.value.dispose();
  skyCatalogUniforms.uStarCells.value = cells;
  skyCatalogUniforms.uStarData.value = dataTex;
}

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** GLSL_SKYFIELD に入れる明るい星の参照（GLSL_SKYFIELD_CORE の p1StarEmission・p1ScintFactor を使う） */
export const GLSL_SKY_CATALOG = /* glsl */ `
uniform highp sampler2D uStarCells;
uniform highp sampler2D uStarData;
uniform float uStarGrid;
uniform float uStarOn;
uniform float uStarPoints;
uniform mat3 uSkyEq;
uniform highp sampler2D uDsoTex;
uniform int uDsoN;
uniform highp sampler2D uDsoParams;
uniform highp sampler2D uDsoIndex;

// 深宇宙天体の画像（starCatalog.ts の dsoTileUv と同じ式）。向き dir は実験の座標系、footprint は画素の角幅 [rad]。
// 向きのマス（starCatalog.ts の dsoSkyCell）に載っている区画だけを調べる。重なる所は明るい方（同じ天体が 2 枚に写っていても 2 倍にしない）。
// 詳細度は画素の角幅と区画の 1 テクセルの角幅から決める（自動の微分は区画の境目で飛んで、粗い段の平均が線になった）
vec3 p1DsoPatch(vec3 d, int i, float footprint) {
  vec4 C = texelFetch(uDsoParams, ivec2(4 * i, 0), 0);
  float z = dot(d, C.xyz);
  if (z <= 0.0) return vec3(0.0);
  float t = C.w;
  vec4 E = texelFetch(uDsoParams, ivec2(4 * i + 1, 0), 0);
  vec4 N = texelFetch(uDsoParams, ivec2(4 * i + 2, 0), 0);
  vec2 q = vec2(0.5 - dot(d, E.xyz) / z / (2.0 * t), 0.5 + dot(d, N.xyz) / z / (2.0 * t));
  if (any(lessThan(q, vec2(0.001))) || any(greaterThan(q, vec2(0.999)))) return vec3(0.0);
  vec4 R = texelFetch(uDsoParams, ivec2(4 * i + 3, 0), 0);
  float px = N.w;
  // 隣の区画をにじませない：半テクセル内側、詳細度は区画が 8 テクセルになるまで
  q = clamp(q, vec2(0.5 / px), vec2(1.0 - 0.5 / px));
  float lod = clamp(log2(max(footprint, 1e-9) * px / (2.0 * t)), 0.0, log2(px) - 3.0);
  vec3 c = textureLod(uDsoTex, R.xy + q * R.zw, lod).rgb;
  return pow(c, vec3(2.2)) * E.w;
}

vec3 p1DsoPatches(vec3 dir, float footprint) {
  if (uDsoN == 0) return vec3(0.0);
  vec3 d = uSkyEq * dir;
  float ra = atan(d.y, d.x);
  if (ra < 0.0) ra += 6.283185307179586;
  float dec = asin(clamp(d.z, -1.0, 1.0));
  int ci = min(int(floor(ra / 6.283185307179586 * ${f(DSO_INDEX_W)})), ${DSO_INDEX_W - 1});
  int cj = clamp(int(floor((dec / 3.141592653589793 + 0.5) * ${f(DSO_INDEX_H)})), 0, ${DSO_INDEX_H - 1});
  vec3 acc = vec3(0.0);
  for (int s = 0; s < ${DSO_INDEX_K / 4}; s++) {
    vec4 ids = texelFetch(uDsoIndex, ivec2(ci * ${DSO_INDEX_K / 4} + s, cj), 0);
    for (int k = 0; k < 4; k++) {
      float id = ids[k];
      if (id < 0.5) return acc;
      acc = max(acc, p1DsoPatch(d, int(id - 0.5), footprint));
    }
  }
  return acc;
}

// src/physics/starCatalog.ts の cubeFaceCell と同じ割り当て。戻り値はセルのテクセル
ivec2 p1StarCellTexel(vec3 d) {
  vec3 a = abs(d);
  float fc;
  vec2 uv;
  if (a.x >= a.y && a.x >= a.z) { fc = d.x > 0.0 ? 0.0 : 1.0; uv = vec2(d.z, d.y) / a.x; }
  else if (a.y >= a.z) { fc = d.y > 0.0 ? 2.0 : 3.0; uv = vec2(d.x, d.z) / a.y; }
  else { fc = d.z > 0.0 ? 4.0 : 5.0; uv = vec2(d.x, d.y) / a.z; }
  vec2 ij = clamp(floor((uv + 1.0) * 0.5 * uStarGrid), 0.0, uStarGrid - 1.0);
  return ivec2(int(fc * uStarGrid + ij.x), int(ij.y));
}

// 実在の明るい星（V ≤ ${BRIGHT_STAR_MAG}）。引数は p1StarLayer と同じ（dir は実験の座標系）
vec3 p1CatalogStars(vec3 dir, float sigma, float sigmaRef, float g, int band, vec4 scint) {
  float cellAngle = 1.5707963 / uStarGrid;
  // 隣のセルへの重複の余白（${STAR_CELL_MARGIN} セル）より点が広がると見落とすので、広がりは 0.1 セル（3σ = 0.3 セル）までに収め、
  // 光の量（sigmaRef² / σ² の規格化）は保つ。以前は 0.03 セルを超えると消していて、視野角を約 50° より広げると明るい星がすべて消えた
  sigma = min(sigma, 0.1 * cellAngle);
  float resolved = uStarPoints;
  if (resolved <= 0.0) return vec3(0.0);
  vec3 e = normalize(uSkyEq * dir);
  vec2 sc = texelFetch(uStarCells, p1StarCellTexel(e), 0).rg;
  int start = int(sc.x + 0.5);
  int count = int(sc.y + 0.5);
  int W = textureSize(uStarData, 0).x;
  float fluxNorm = (sigmaRef * sigmaRef) / (sigma * sigma);
  float inv2s2 = 0.5 / (sigma * sigma);
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 128; k++) {
    if (k >= count) break;
    int idx = start + k;
    vec4 s = texelFetch(uStarData, ivec2(idx % W, idx / W), 0);
    vec3 dd = e - s.xyz;
    float d2 = dot(dd, dd);
    if (d2 * inv2s2 > 9.0 * 4.0) continue;
    float T = floor(s.w);
    float m = fract(s.w) * 20.0 - 2.0;
    float peak = ${f(STAR_P0)} * pow(10.0, -0.4 * ${f(STAR_MAG_GAMMA)} * m);
    // 明るい星ほど大きく見える（目のまぶしさ・写真のにじみ）：広がりを peak^0.35 倍（最大 2.5 倍）、全体の明るさは保つ [ILLUSTRATIVE]
    float grow = clamp(pow(peak, 0.35), 1.0, 2.5);
    float w = exp(-d2 * inv2s2 / (grow * grow)) / (grow * grow);
    if (w < 1e-5) continue;
    vec3 em = p1StarEmission(T, g, band);
    if (scint.x > 0.0) em *= p1ScintFactor(s.xyz * 977.0, scint);
    acc += w * peak * fluxNorm * em;
  }
  return acc * resolved;
}
`;

// ── ベイク：暗い星の点と深宇宙天体の四角形 ─────────────────────
const BAKE_HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
`;

/** キューブマップの 1 画素の角幅（512 px/面の中心）と、点の広がり（skyfield の sigmaCube と同じ） */
const CUBE_PIX = 0.00306796;

export function faintStarsBakeMaterial(common: string, core: string, shared: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: shared,
    vertexShader: /* glsl */ `
uniform mat3 uFrameFromEq;
in float aPeak;
in float aTemp;
out float vPeak;
out float vTemp;
void main() {
  vPeak = aPeak;
  vTemp = aTemp;
  gl_Position = projectionMatrix * viewMatrix * vec4(uFrameFromEq * position * 5.0, 1.0);
  gl_PointSize = 5.0;
}
`,
    fragmentShader: /* glsl */ `
${BAKE_HEAD}
${common}
${core}
uniform int uBand;
in float vPeak;
in float vTemp;
layout(location = 0) out highp vec4 fragColor;
void main() {
  // 点の中心からの距離 [画素]。広がりは skyfield の sigmaCube（0.62 画素）
  vec2 d = (gl_PointCoord - 0.5) * 5.0;
  float w = exp(-0.5 * dot(d, d) / (0.62 * 0.62));
  fragColor = vec4(p1StarEmission(vTemp, 1.0, uBand) * vPeak * w, 0.0);
}
`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
}

export function faintStarsGeometry(stars: readonly CatalogStar[]): THREE.BufferGeometry {
  const pos = new Float32Array(stars.length * 3);
  const peak = new Float32Array(stars.length);
  const temp = new Float32Array(stars.length);
  stars.forEach((s, k) => {
    pos.set(s.dir as number[], k * 3);
    peak[k] = starDisplayPeak(s.mag);
    temp[k] = bvToTeff(s.bv);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPeak', new THREE.BufferAttribute(peak, 1));
  g.setAttribute('aTemp', new THREE.BufferAttribute(temp, 1));
  return g;
}

const DSO_KIND_INDEX = { galaxy: 0, globular: 1, planetary: 2, emission: 3, reflection: 4, snr: 5 } as const;

/** 深宇宙天体の四角形（インスタンス）。中心と長軸・短軸のベクトル（赤道座標、半径 [rad]） */
export function dsoGeometry(dsos: readonly CatalogDso[]): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.getAttribute('position'));
  const n = dsos.length;
  const center = new Float32Array(n * 3);
  const major = new Float32Array(n * 3);
  const minor = new Float32Array(n * 3);
  const param = new Float32Array(n * 4);
  const arcmin = Math.PI / 180 / 60;
  dsos.forEach((o, k) => {
    const c = raDecToVec((o.ra * Math.PI) / 180, (o.dec * Math.PI) / 180);
    // 東（赤経の増える向き）と北
    const east = normalize([-c[1], c[0], 0]);
    const north = [c[1] * east[2] - c[2] * east[1], c[2] * east[0] - c[0] * east[2], c[0] * east[1] - c[1] * east[0]];
    const pa = (o.pa * Math.PI) / 180;
    const a = (o.maj / 2) * arcmin;
    const b = (o.min / 2) * arcmin;
    for (let i = 0; i < 3; i++) {
      center[k * 3 + i] = c[i];
      major[k * 3 + i] = (Math.sin(pa) * east[i] + Math.cos(pa) * north[i]) * a;
      minor[k * 3 + i] = (Math.cos(pa) * east[i] - Math.sin(pa) * north[i]) * b;
    }
    param[k * 4] = DSO_KIND_INDEX[o.kind];
    param[k * 4 + 1] = dsoMeanSurfaceDisplay(o.mag, o.maj, o.min);
    param[k * 4 + 2] = (k * 0.618034) % 1;
    param[k * 4 + 3] = 0;
  });
  g.setAttribute('aCenter', new THREE.InstancedBufferAttribute(center, 3));
  g.setAttribute('aMajor', new THREE.InstancedBufferAttribute(major, 3));
  g.setAttribute('aMinor', new THREE.InstancedBufferAttribute(minor, 3));
  g.setAttribute('aParam', new THREE.InstancedBufferAttribute(param, 4));
  g.instanceCount = n;
  return g;
}

/**
 * 深宇宙天体の形と色 [ILLUSTRATIVE の形・APPROXIMATION の明るさ]。どれも平均の面輝度が dsoMeanSurfaceDisplay になるよう規格化：
 *   銀河：指数円盤（スケール長 = 半径 / 3）＋小さな核。色は古い星の 5300 K 前後
 *   球状星団：King 型 1/(1 + (r/rc)²)、rc = 半径 / 8。色は 5000 K
 *   惑星状星雲：殻（[O III] の青緑、外縁は Hα の赤）
 *   散光星雲：Hα の赤（中心は [O III]）を fBm で濃淡、超新星残骸は筋（うねりの雑音）
 * 小さすぎる天体（キューブマップの 1.5 画素より小さい）は 1.5 画素へ広げ、面輝度を下げて全体の明るさを保つ。
 */
export function dsoBakeMaterial(common: string, shared: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: shared,
    vertexShader: /* glsl */ `
uniform mat3 uFrameFromEq;
in vec3 aCenter;
in vec3 aMajor;
in vec3 aMinor;
in vec4 aParam;
out vec2 vUv;
out vec4 vParam;
out vec3 vEq;
void main() {
  float minR = ${f(CUBE_PIX * 1.5)};
  float la = length(aMajor);
  float lb = length(aMinor);
  float sa = max(1.0, minR / max(la, 1e-9));
  float sb = max(1.0, minR / max(lb, 1e-9));
  vec2 corner = position.xy * 1.3;
  vec3 p = aCenter + corner.x * aMajor * sa + corner.y * aMinor * sb;
  vUv = corner;
  vParam = vec4(aParam.x, aParam.y / (sa * sb), aParam.z, la);
  vEq = normalize(p);
  gl_Position = projectionMatrix * viewMatrix * vec4(uFrameFromEq * normalize(p) * 5.0, 1.0);
}
`,
    fragmentShader: /* glsl */ `
${BAKE_HEAD}
${common}
uniform int uBand;
in vec2 vUv;
in vec4 vParam;
in vec3 vEq;
layout(location = 0) out highp vec4 fragColor;
void main() {
  float r = length(vUv);
  if (r > 1.3) discard;
  int kind = int(vParam.x + 0.5);
  float sb = vParam.y;
  float seed = vParam.z * 37.0;
  float edge = 1.0 - smoothstep(0.85, 1.3, r);
  float I;
  vec3 col;
  // 帯域ごとの割合（Hα, 紫外線, X 線, 赤外線）
  vec4 gains;
  if (kind == 0) {
    I = (exp(-3.0 * r) / 0.178 + 2.0 * exp(-r * r / 0.004)) * edge;
    col = p1BlackbodyChroma(5300.0) / max(dot(p1BlackbodyChroma(5300.0), vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    gains = vec4(0.25, 0.3, 0.02, 0.8);
  } else if (kind == 1) {
    I = 1.0 / (1.0 + r * r * 64.0) / 0.065 * edge;
    col = p1BlackbodyChroma(5000.0) / max(dot(p1BlackbodyChroma(5000.0), vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    gains = vec4(0.15, 0.2, 0.0, 0.6);
  } else if (kind == 2) {
    I = (exp(-pow((r - 0.65) / 0.18, 2.0)) + 0.25 * exp(-r * r / 0.3)) / 0.49 * edge;
    col = mix(vec3(0.2, 1.0, 0.85) / 0.82, vec3(1.0, 0.3, 0.4) / 0.47, smoothstep(0.6, 1.0, r));
    gains = vec4(1.5, 0.6, 0.05, 0.2);
  } else {
    float n = p1FbmRot(vEq * (0.15 / max(vParam.w, 1e-4)) + seed, 5);
    float rn = r + 0.35 * (n - 0.5);
    if (kind == 5) {
      float fil = pow(1.0 - abs(2.0 * p1FbmRot(vEq * (0.3 / max(vParam.w, 1e-4)) + seed + 3.1, 4) - 1.0), 6.0);
      I = fil * smoothstep(0.4, 0.8, rn) * (1.0 - smoothstep(0.9, 1.15, rn)) / 0.12;
      col = mix(vec3(1.0, 0.3, 0.4) / 0.47, vec3(0.2, 1.0, 0.85) / 0.82, smoothstep(0.45, 0.7, n));
      gains = vec4(1.5, 0.5, 0.5, 0.3);
    } else {
      I = (1.0 - smoothstep(0.45, 1.1, rn)) * (0.3 + 1.4 * smoothstep(0.35, 0.75, n)) / 0.55;
      col = mix(vec3(0.2, 1.0, 0.85) / 0.82, vec3(1.0, 0.3, 0.42) / 0.48, smoothstep(0.15, 0.55, r) * 0.85 + 0.15);
      gains = vec4(1.6, 0.4, 0.02, 0.7);
    }
  }
  vec3 c = col * sb * max(I, 0.0);
  if (uBand != 0) {
    float g = uBand == 1 ? gains.x : uBand == 2 ? gains.y : uBand == 3 ? gains.z : gains.w;
    c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * g);
  }
  fragColor = vec4(c, 0.0);
}
`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function normalize(v: readonly number[]): number[] {
  const r = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / r, v[1] / r, v[2] / r];
}
