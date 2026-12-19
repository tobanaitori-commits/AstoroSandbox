import * as THREE from 'three';
import {
  DSO_PATCH_VISIBILITY,
  dsoPatchGain,
  dsoTileBasis,
  dsoSkyIndex,
  DSO_INDEX_H,
  DSO_INDEX_K,
  DSO_INDEX_W,
  DSO_COVER_R,
  type DsoAtlasPatch,
  BRIGHT_STAR_MAG,
  STAR_CELL_GRID,
  STAR_CELL_MARGIN,
  STAR_MAG_GAMMA,
  STAR_P0,
  GALACTIC_FROM_EQUATORIAL,
  bvToTeff,
  buildStarCells,
  packTempMag,
  type StarCells,
  decodeStarCatalog,
  dsoMeanSurfaceDisplay,
  raDecToVec,
  starDisplayPeak,
  type CatalogDso,
  type CatalogStar,
} from '../../physics/starCatalog';
import { DEEP_MAG_CUT, DEEP_MARGIN, STAT_MAX_PER_CELL, STAT_SHELLS, decodeDeepStars, statShellGrid } from '../../physics/deepStars';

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
/** 区画ごとのテクセルの数（uDsoParams の行 0） */
export const DSO_PATCH_TEXELS = 5;

function emptyTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** 天の川の画像（下の MW_IMAGE_*）。焼き込みと、画面の解像度で細部を足す p1Sky（ADR 0069）の両方で引く */
export const skyMilkyWayUniforms = {
  uMwTex: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  uMwOn: { value: 0 },
};
skyMilkyWayUniforms.uMwTex.value.needsUpdate = true;

export const skyCatalogUniforms = {
  ...skyMilkyWayUniforms,
  uStarCells: { value: emptyTexture() },
  uStarData: { value: emptyTexture() },
  uStarGrid: { value: STAR_CELL_GRID },
  uStarOn: { value: 0 },
  /** 星表の点の星を描くか（全天キューブマップを焼くときは 0：使う側のシェーダーが画面の解像度で描く。焼くと 0.18° の粗い玉になった） */
  uStarPoints: { value: 1 },
  /** 星空の見え方の調整（skyTune.ts）。既定 (0,0,0,0) で今までと同じ。全天のキューブマップを焼くときは 0 に戻す（二重に掛けない） */
  uSkyTune: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 夜空と地上の演出（nightLook.ts、ADR 0066）。既定 0 で今までと同じ。焼くときは 0 に戻す */
  uNightSky: { value: new THREE.Vector4(0, 0, 0, 0) },
  uNightGround: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** (星雲の発光, 光条, 光害 0〜1, 未使用)（ADR 0067）。既定 0 */
  uNightSky2: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 天の川の仕上げ（nightLook.ts の nightMwVector、ADR 0070）：(淡い光の持ち上げ, 色調の暖かさ, 0, 0) */
  uMwGrade: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 望遠鏡の集光・PSF 補正：(等級持ち上げ, 限界等級, PSF ピーク補正, 0) */
  uScopeStar: { value: new THREE.Vector4(0, 0, 0, 0) },
  /**
   * 望遠鏡で見る暗い星（ADR 0091）：uStarData の後ろに詰めた深い星表の (セルの表の先頭, 数の分布の先頭, 記録の先頭, 読み込み済み 1)。
   * テクスチャを足さないのは、地表の空のシェーダーがすでに 16 枚（D3D11 の上限）を使っているため（ADR 0069）
   */
  uDeep: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** (深い星表の 1 面の分割, 数の分布の 1 面の分割) */
  uDeepGrid: { value: new THREE.Vector2(1, 1) },
  /**
   * 星空を隠す割合（1 で隠す）：星表と天の川の画像を読み込む間は、作った仮の星（大きくにじむ）と天の川を見せない。
   * 読み終わったら 0.6 秒で出す（ユーザーの指摘 2026-12-12：起動直後だけ違う星空が見えた）
   */
  uSkyHold: { value: 0 },
  uSkyEq: { value: new THREE.Matrix3() },
  // 深宇宙天体の画像のアトラス（ESO・ESA/Hubble、星を除いたもの。public/data/dso-atlas.*）
  uDsoTex: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  uDsoN: { value: 0 },
  /**
   * 1 枚に 2 つの表（テクスチャの数を減らす：D3D11 の 1 シェーダー 16 枚の上限。地表の空で超えて真っ暗になった、ADR 0059 追記）。
   * 行 0：区画ごとに 5 テクセル：(中心, tan 半分の幅)・(東, 明るさの係数)・(北, 画素数)・(アトラスの uv の範囲 u0, v0, du, dv)・
   *       (縁の明るさ edge, 白黒の写真の色 rgb。色なしは 0)（ADR 0072）。
   *       中心・東・北は赤道座標。uniform の配列にしないのは、BH のレイトレーサーなど uniform の多いシェーダーで上限を超えないように。
   * 行 1〜DSO_INDEX_H：空のマス（赤経・赤緯 DSO_INDEX_W × DSO_INDEX_H）ごとの区画の番号 + 1（0 は空き）。1 マス 2 テクセル（8 個）
   */
  uDsoParams: { value: emptyTexture() as THREE.DataTexture },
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
      const W = Math.max(MAX_DSO_PATCHES * DSO_PATCH_TEXELS, DSO_INDEX_W * (DSO_INDEX_K / 4));
      const data = new Float32Array(W * (1 + DSO_INDEX_H) * 4);
      patches.forEach((p, i) => {
        const b = dsoTileBasis(p.ra, p.dec);
        data.set(
          [
            b.c[0], b.c[1], b.c[2], p.tanHalf,
            b.east[0], b.east[1], b.east[2], dsoPatchGain(p) * DSO_PATCH_VISIBILITY,
            b.north[0], b.north[1], b.north[2], p.px,
            ...p.rect,
            p.edge ?? 0, ...(p.tint ?? [0, 0, 0]),
          ],
          i * DSO_PATCH_TEXELS * 4,
        );
      });
      // 表 2：行 1 から。元の表（幅 DSO_INDEX_W × K/4、行 DSO_INDEX_H）の行 j を行 1 + j に
      const { cells } = dsoSkyIndex(patches);
      const rowW = DSO_INDEX_W * (DSO_INDEX_K / 4) * 4;
      for (let n = 0; n < cells.length; n++) {
        const j = Math.floor(n / rowW);
        data[(1 + j) * W * 4 + (n % rowW)] = cells[n] + 1;
      }
      const params = new THREE.DataTexture(data, W, 1 + DSO_INDEX_H, THREE.RGBAFormat, THREE.FloatType);
      params.needsUpdate = true;
      u.uDsoParams.value.dispose();
      u.uDsoParams.value = params;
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

/** 隠す時間の上限 [ms]（読み込みが遅いときは仮の星空を出す） */
const SKY_HOLD_MAX_MS = 8000;
const SKY_FADE_MS = 600;

/** 星表と天の川の画像を読み終わる（失敗も含む）まで星空を隠し、終わったらなめらかに出す */
function holdSkyUntilLoaded(catalog: Promise<unknown>): void {
  skyCatalogUniforms.uSkyHold.value = 1;
  const release = () => {
    if (typeof requestAnimationFrame !== 'function') {
      skyCatalogUniforms.uSkyHold.value = 0;
      return;
    }
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / SKY_FADE_MS);
      skyCatalogUniforms.uSkyHold.value = 1 - k * k * (3 - 2 * k);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    release();
  };
  // 天の川の画像は全天のキューブマップ（skyCubemap）が読み始める。星表と同時に読み始める
  void Promise.allSettled([catalog, loadMilkyWayImage()]).then(finish);
  setTimeout(finish, SKY_HOLD_MAX_MS);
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
      uploadBrightStars(stars);
      loaded = { faint: [], dsos };
      skyCatalogUniforms.uStarOn.value = 1;
      for (const cb of listeners) cb(loaded);
      listeners.clear();
      return loaded;
    } catch {
      return null;
    }
  })();
  holdSkyUntilLoaded(loading);
  return loading;
}

/** 明るい星（HYG）のセルの索引。深い星表を読んだとき、同じデータテクスチャの後ろに詰め直すために持っておく */
let hygCells: StarCells | null = null;

function uploadBrightStars(stars: readonly CatalogStar[]): void {
  const n = STAR_CELL_GRID;
  const c = buildStarCells(stars, n, STAR_CELL_MARGIN, (s) => (s.mag <= 2.0 ? 0.9 : s.mag <= BRIGHT_STAR_MAG ? STAR_CELL_MARGIN : 0.16));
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
  hygCells = c;
  skyCatalogUniforms.uStarCells.value.dispose();
  skyCatalogUniforms.uStarCells.value = cells;
  setStarData(c.data.subarray(0, c.entries * 4), c.entries);
}

const STAR_DATA_W = 2048;

/** uStarData を texels 個（RGBA）の値で作り直す */
function setStarData(values: Float32Array, texels: number): void {
  const H = Math.max(1, Math.ceil(texels / STAR_DATA_W));
  const data = new Float32Array(STAR_DATA_W * H * 4);
  data.set(values.subarray(0, texels * 4));
  const dataTex = new THREE.DataTexture(data, STAR_DATA_W, H, THREE.RGBAFormat, THREE.FloatType);
  dataTex.needsUpdate = true;
  skyCatalogUniforms.uStarData.value.dispose();
  skyCatalogUniforms.uStarData.value = dataTex;
}

let deepLoading: Promise<boolean> | null = null;

/**
 * 望遠鏡で見る暗い星の星表（Tycho-2、約 12 MB、ADR 0091）を読み込む（1 回だけ）。望遠鏡を初めてのぞいたときに呼ぶ。
 * uStarData の後ろに、セルの表 (先頭, 数)・10〜11 等の数の分布・記録 (向き, 温度と等級) の順に詰める
 */
export function loadDeepStars(): Promise<boolean> {
  if (deepLoading) return deepLoading;
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  deepLoading = (async () => {
    try {
      const [res] = await Promise.all([fetch(`${base}data/stars-tycho2-deep.bin`), loadSkyCatalog()]);
      if (!res.ok || !hygCells) return false;
      const deep = decodeDeepStars(await res.arrayBuffer());
      const h = hygCells;
      const cells = deep.cellStart.length - 1;
      const dn = deep.density.length;
      const recs = deep.mags.length;
      const cellBase = h.entries;
      const densBase = cellBase + cells;
      const starBase = densBase + dn;
      const total = starBase + recs;
      const v = new Float32Array(total * 4);
      v.set(h.data.subarray(0, h.entries * 4));
      for (let c = 0; c < cells; c++) {
        v[(cellBase + c) * 4] = deep.cellStart[c];
        v[(cellBase + c) * 4 + 1] = deep.cellStart[c + 1] - deep.cellStart[c];
      }
      for (let k = 0; k < dn; k++) v[(densBase + k) * 4] = deep.density[k];
      for (let k = 0; k < recs; k++) {
        const o = (starBase + k) * 4;
        v[o] = deep.dirs[k * 3];
        v[o + 1] = deep.dirs[k * 3 + 1];
        v[o + 2] = deep.dirs[k * 3 + 2];
        v[o + 3] = packTempMag(bvToTeff(deep.bvs[k]), deep.mags[k]);
      }
      setStarData(v, total);
      skyCatalogUniforms.uDeep.value.set(cellBase, densBase, starBase, 1);
      skyCatalogUniforms.uDeepGrid.value.set(deep.grid, deep.densityGrid);
      return true;
    } catch {
      return false;
    }
  })();
  return deepLoading;
}

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const GAL = GALACTIC_FROM_EQUATORIAL;

/** GLSL_SKYFIELD に入れる明るい星の参照（GLSL_SKYFIELD_CORE の p1StarEmission・p1ScintFactor を使う） */
export const GLSL_SKY_CATALOG = /* glsl */ `
uniform highp sampler2D uStarCells;
uniform highp sampler2D uStarData;
uniform float uStarGrid;
uniform float uStarOn;
uniform float uStarPoints;
// 星空の見え方の調整（skyTune.ts）：x 星の明るさ [等級]、y 星の大きさ − 1、z log₂ 天の川の倍率、w 天の川のコントラスト
uniform vec4 uSkyTune;
// 夜空と地上の演出（nightLook.ts、ADR 0066）：uNightSky = (星のにじみ, 天の川の彩度 − 1, 天の川の細部, 夜空の青み)、
// uNightGround = (遠くの山並み, 地平線の光, 地面の質感, 遠くのかすみ)。0 で効かない
uniform vec4 uNightSky;
uniform vec4 uNightGround;
// (星雲の発光, 光条, 光害 0〜1, 未使用)（ADR 0067）
uniform vec4 uNightSky2;
// 天の川の仕上げ（ADR 0070）：(淡い光の持ち上げ, 色調の暖かさ, 0, 0)
uniform vec4 uMwGrade;
// 望遠鏡の集光・PSF 補正：(等級持ち上げ, 限界等級, PSF ピーク補正, 0)
uniform vec4 uScopeStar;
// 望遠鏡で見る暗い星（ADR 0091）：uStarData の中の (セルの表の先頭, 数の分布の先頭, 記録の先頭, 読み込み済み)・(分割, 数の分布の分割)
uniform vec4 uDeep;
uniform vec2 uDeepGrid;
// 光条の向きの基準（観測者の天頂、p1Sky と同じ座標）。使う側が p1Sky の前に設定する（0 なら赤道座標の北）
vec3 gStarUp = vec3(0.0);
uniform float uSkyHold;
uniform mat3 uSkyEq;
uniform highp sampler2D uDsoTex;
uniform int uDsoN;
uniform highp sampler2D uDsoParams; // 行 0：区画の値、行 1〜：空のマスの区画の番号

// 深宇宙天体の画像（starCatalog.ts の dsoTileUv と同じ式）。向き dir は実験の座標系、footprint は画素の角幅 [rad]。
// 向きのマス（starCatalog.ts の dsoSkyCell）に載っている区画だけを調べる。重なる所は明るい方（同じ天体が 2 枚に写っていても 2 倍にしない）。
// 詳細度は画素の角幅と区画の 1 テクセルの角幅から決める（自動の微分は区画の境目で飛んで、粗い段の平均が線になった）
// 区画の覆い（0〜1）：区画の内側で 1、縁と内接円の外で 0 へ。天の川の画像の同じ天体の写りに、天の川の強調を掛けないために使う
float gDsoCover = 0.0;
vec3 p1DsoPatch(vec3 d, int i, float footprint) {
  int b = ${DSO_PATCH_TEXELS} * i;
  vec4 C = texelFetch(uDsoParams, ivec2(b, 0), 0);
  float z = dot(d, C.xyz);
  if (z <= 0.0) return vec3(0.0);
  float t = C.w;
  vec4 E = texelFetch(uDsoParams, ivec2(b + 1, 0), 0);
  vec4 N = texelFetch(uDsoParams, ivec2(b + 2, 0), 0);
  vec2 q = vec2(0.5 - dot(d, E.xyz) / z / (2.0 * t), 0.5 + dot(d, N.xyz) / z / (2.0 * t));
  // 覆い（ADR 0072 追記 2）：天の川の画像の同じ天体の写りはキューブマップでぼけて区画より広がる。区画の外でも半分の幅の
  // ${DSO_COVER_R} 倍まで（内接円の中は 1）覆う。区画の内接円だけでは、外側が強調されて角の丸い四角の塊になり、
  // 中に写真の円が穴のように見えた
  float rq = 2.0 * length(q - 0.5);
  gDsoCover = max(gDsoCover, 1.0 - smoothstep(0.75, ${f(DSO_COVER_R)}, rq));
  if (any(lessThan(q, vec2(0.001))) || any(greaterThan(q, vec2(0.999)))) return vec3(0.0);
  // 四角の縁（幅の 15%）と、内接円の外（半径の 75〜100%、角は 0）で 0 へ
  float edgeW = smoothstep(0.0, 0.15, min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y))) * (1.0 - smoothstep(0.75, 1.0, rq));
  vec4 R = texelFetch(uDsoParams, ivec2(b + 3, 0), 0);
  float px = N.w;
  // 隣の区画をにじませない：半テクセル内側、詳細度は区画が 8 テクセルになるまで
  vec2 qe = q;
  q = clamp(q, vec2(0.5 / px), vec2(1.0 - 0.5 / px));
  float lod = clamp(log2(max(footprint, 1e-9) * px / (2.0 * t)), 0.0, log2(px) - 3.0);
  vec3 c = pow(textureLod(uDsoTex, R.xy + q * R.zw, lod).rgb, vec3(2.2));
  // 縁の明るさを引く（ADR 0072）：縁まで星雲の淡い光や写真の空が残る画像（M42・円錐星雲・M17 など）は、明るさの係数と「星雲の発光」で
  // 持ち上がり、区画の四角や内接円の形が空に浮いて見えた。中心では引かず、縁へ向かって edge × 2 まで滑らかに引く。
  // 引いた後の輝度 x は x² / (x + 0.5 f) で 0 へなめらかに寄せる（切り口が見えないように）。色は輝度の比で保つ [ILLUSTRATIVE]
  vec4 X = texelFetch(uDsoParams, ivec2(b + 4, 0), 0);
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float f = X.x * 2.0 * smoothstep(0.2, 0.9, 2.0 * length(qe - 0.5));
  if (f > 0.0) {
    float x = max(L - f, 0.0);
    c *= x * x / (x + 0.5 * f) / max(L, 1e-9);
  }
  // 白黒の写真に色を付ける（輝度は保つ）
  if (X.y + X.z + X.w > 0.0) c = dot(c, vec3(0.2126, 0.7152, 0.0722)) * X.yzw / dot(X.yzw, vec3(0.2126, 0.7152, 0.0722));
  // 区画の縁で 0 へ：区画より大きく広がる星雲（IC 1396 など）の四角い縁が見えないように（ADR 0069）
  return c * E.w * edgeW;
}

vec3 p1DsoPatches(vec3 dir, float footprint) {
  gDsoCover = 0.0;
  if (uDsoN == 0) return vec3(0.0);
  vec3 d = uSkyEq * dir;
  float ra = atan(d.y, d.x);
  if (ra < 0.0) ra += 6.283185307179586;
  float dec = asin(clamp(d.z, -1.0, 1.0));
  int ci = min(int(floor(ra / 6.283185307179586 * ${f(DSO_INDEX_W)})), ${DSO_INDEX_W - 1});
  int cj = clamp(int(floor((dec / 3.141592653589793 + 0.5) * ${f(DSO_INDEX_H)})), 0, ${DSO_INDEX_H - 1});
  vec3 acc = vec3(0.0);
  for (int s = 0; s < ${DSO_INDEX_K / 4}; s++) {
    vec4 ids = texelFetch(uDsoParams, ivec2(ci * ${DSO_INDEX_K / 4} + s, cj + 1), 0);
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

// ── 望遠鏡で見る暗い星（ADR 0091、src/physics/deepStars.ts と同じ式）──
// 赤道座標 → 銀河座標（GLSL の mat3 は列ごと）
const mat3 P1_SC_GAL = mat3(${[GAL[0], GAL[3], GAL[6], GAL[1], GAL[4], GAL[7], GAL[2], GAL[5], GAL[8]].map((x) => x.toFixed(9)).join(', ')});
// 統計で補う殻（11 等から 1 等ずつ）の格子の分割（statShellGrid）
const float P1_STAT_GRID[${STAT_SHELLS}] = float[${STAT_SHELLS}](${Array.from({ length: STAT_SHELLS }, (_, k) => f(statShellGrid(DEEP_MAG_CUT + k))).join(', ')});

vec4 p1StarTexel(int idx, int W) {
  return texelFetch(uStarData, ivec2(idx % W, idx / W), 0);
}

// 向き → 立方体の面と面の座標（cubeFaceUv と同じ）
int p1CubeFace(vec3 d, out vec2 uv) {
  vec3 a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { uv = vec2(d.z, d.y) / a.x; return d.x > 0.0 ? 0 : 1; }
  if (a.y >= a.z) { uv = vec2(d.x, d.z) / a.y; return d.y > 0.0 ? 2 : 3; }
  uv = vec2(d.x, d.y) / a.z;
  return d.z > 0.0 ? 4 : 5;
}

// 面の座標 → 向き（faceUvToDir と同じ、正規化はしない）
vec3 p1FaceDir(int f, vec2 uv) {
  if (f == 0) return vec3(1.0, uv.y, uv.x);
  if (f == 1) return vec3(-1.0, uv.y, uv.x);
  if (f == 2) return vec3(uv.x, 1.0, uv.y);
  if (f == 3) return vec3(uv.x, -1.0, uv.y);
  if (f == 4) return vec3(uv.x, uv.y, 1.0);
  return vec3(uv.x, uv.y, -1.0);
}

// 1 つの点の星（明るい星のにじみ・光条は付けない。暗い星だけなので）
vec3 p1ScopePoint(float d2, float m, float T, float inv2s2, float fluxNorm, float g, int band) {
  float peak = min(${f(STAR_P0)} * pow(10.0, -0.4 * ${f(STAR_MAG_GAMMA)} * (m - uSkyTune.x - uScopeStar.x)), 400.0);
  float tsz = 1.0 + uSkyTune.y;
  float grow = clamp(pow(peak, 0.35) * tsz, 1.0, 1.55 * tsz);
  float w = exp(-d2 * inv2s2 / (grow * grow)) / (grow * grow);
  if (w < 1e-5) return vec3(0.0);
  return w * peak * fluxNorm * p1StarEmission(T, g, band);
}

// e は赤道座標の向き。望遠鏡をのぞいていて深い星表を読み込んだときだけ
vec3 p1ScopeDeepStars(vec3 e, float sigma, float sigmaRef, float g, int band) {
  if (uDeep.w < 0.5 || uScopeStar.y <= 0.0) return vec3(0.0);
  int W = textureSize(uStarData, 0).x;
  float N = uDeepGrid.x;
  // 点の広がりは重ねて入れた余白（${DEEP_MARGIN} セル）の内側に（広がり × 1.55 の 4σ）
  sigma = min(sigma, ${f(DEEP_MARGIN)} * 1.5707963 / N / 6.2);
  float fluxNorm = (sigmaRef * sigmaRef) / (sigma * sigma);
  float inv2s2 = 0.5 / (sigma * sigma);
  float cut2 = 16.0 * 2.4 * sigma * sigma;
  float lim = uScopeStar.y;
  vec2 uv;
  int f = p1CubeFace(e, uv);
  vec3 acc = vec3(0.0);

  // 1. Tycho-2（V ≤ ${DEEP_MAG_CUT}、ヒッパルコスにない星）
  int Ni = int(N + 0.5);
  ivec2 ij = ivec2(clamp(floor((uv + 1.0) * 0.5 * N), 0.0, N - 1.0));
  vec4 ct = p1StarTexel(int(uDeep.x + 0.5) + f * Ni * Ni + ij.y * Ni + ij.x, W);
  int start = int(ct.x + 0.5);
  int count = int(ct.y + 0.5);
  int sb = int(uDeep.z + 0.5) + start;
  // ループの上限は数（テクスチャの値）や uniform から決まる値にする：定数の上限は FXC が展開してコンパイルが長くなる（ADR 0051 §8）
  count = min(count, 96);
  for (int k = 0; k < count; k++) {
    vec4 s = p1StarTexel(sb + k, W);
    vec3 dd = e - s.xyz;
    float d2 = dot(dd, dd);
    if (d2 > cut2) continue;
    float m = fract(s.w) * 20.0 - 2.0;
    if (m > lim) continue;
    acc += p1ScopePoint(d2, m, floor(s.w), inv2s2, fluxNorm, g, band);
  }

  // 2. 統計で補う星（V > ${DEEP_MAG_CUT}）：10〜11 等の数の分布 × 等級ごとの増え方。殻ごとに空に固定した格子の乱数（ポアソン）
  float limS = min(lim, ${f(DEEP_MAG_CUT + STAT_SHELLS)});
  if (limS <= ${f(DEEP_MAG_CUT)}) return acc;
  float Nd = uDeepGrid.y;
  int Ndi = int(Nd + 0.5);
  ivec2 dij = ivec2(clamp(floor((uv + 1.0) * 0.5 * Nd), 0.0, Nd - 1.0));
  float n105 = p1StarTexel(int(uDeep.y + 0.5) + f * Ndi * Ndi + dij.y * Ndi + dij.x, W).x;
  float bDeg = abs(asin(clamp((P1_SC_GAL * e).z, -1.0, 1.0))) * 57.2957795;
  float lat = 0.05 * (exp(-bDeg / 15.0) - 0.3);
  float q = 1.0 + dot(uv, uv);
  // 面の座標の 1 あたりの角（u の向きはおよそ 1/q）と立体角（1/q^1.5）
  float footUv = 4.0 * 1.55 * sigma * q;
  int shells = int(ceil(limS - ${f(DEEP_MAG_CUT)}));
  int maxPer = ${STAT_MAX_PER_CELL} * int(uDeep.w + 0.5);
  for (int sh = 0; sh < shells; sh++) {
    float mk = ${f(DEEP_MAG_CUT)} + float(sh);
    float Nk = P1_STAT_GRID[sh];
    float cellUv = 2.0 / Nk;
    float mc = mk + 0.5;
    float G = (0.39 + lat) * (mc - 10.5) - 0.0075 * ((mc - 11.0) * (mc - 11.0) - 0.25);
    float lam = n105 * pow(10.0, G) * cellUv * cellUv / (q * sqrt(q)) * 3282.80635;
    if (lam <= 0.0) continue;
    float sl = 0.39 - 0.015 * (mc - 11.0) + lat;
    float k10 = pow(10.0, sl) - 1.0;
    vec2 pc = (uv + 1.0) * 0.5 * Nk;
    vec2 c0 = floor(pc);
    // 点が小さければ近い 2 × 2 のセル、大きければ 3 × 3
    bool wide = footUv > 0.5 * cellUv;
    vec2 o0 = wide ? vec2(-1.0) : vec2(pc.x - c0.x < 0.5 ? -1.0 : 0.0, pc.y - c0.y < 0.5 ? -1.0 : 0.0);
    int span = wide ? 3 : 2;
    float pz = exp(-lam);
    for (int cy = 0; cy < span; cy++) {
      for (int cx = 0; cx < span; cx++) {
        vec2 c = c0 + o0 + vec2(float(cx), float(cy));
        if (c.x < 0.0 || c.y < 0.0 || c.x >= Nk || c.y >= Nk) continue;
        vec3 key = vec3(c, float(f * 16 + sh) + 0.37);
        // ポアソンの数（上限 ${STAT_MAX_PER_CELL}）
        float uu = p1Hash13(key + vec3(0.0, 0.0, 101.0));
        float p = pz;
        float cdf = p;
        int n = 0;
        for (int t = 0; t < maxPer; t++) {
          if (uu <= cdf) break;
          n++;
          p *= lam / float(n);
          cdf += p;
        }
        for (int t = 0; t < n; t++) {
          float ft = float(t);
          vec2 j = vec2(p1Hash13(key + vec3(ft * 3.1 + 1.7, 0.0, 0.0)), p1Hash13(key + vec3(0.0, ft * 3.1 + 2.3, 0.0)));
          vec3 sd = normalize(p1FaceDir(f, (c + j) / Nk * 2.0 - 1.0));
          vec3 dd = e - sd;
          float d2 = dot(dd, dd);
          if (d2 > cut2) continue;
          // 殻の中の等級：数 ∝ 10^(sl m)
          float m = mk + log(1.0 + p1Hash13(key + vec3(ft * 5.3 + 0.9, 7.7, 0.0)) * k10) / (sl * 2.302585);
          if (m > lim) continue;
          float T = p1StarTemperature(p1Hash13(key + vec3(3.3, ft * 2.9 + 4.1, 0.0)));
          acc += p1ScopePoint(d2, m, T, inv2s2, fluxNorm, g, band);
        }
      }
    }
  }
  return acc;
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
  // 明るい星の輝き（ADR 0066・0067、nightLook.ts の starHaloWeight）[ILLUSTRATIVE]：3.5 等より明るい星に
  //   ・芯：中心を白へ寄せ、明るさを (1 + 2 hw) 倍（トーンマップで白く飛ぶ HDR の芯）
  //   ・狭いにじみ：Moffat 1/(1 + r²/a²)²、a = 2〜4 画素、光の量の 30% × hw（彩度 1.6 倍の星の色）
  //   ・広いハロー：ガウス σ = 6〜12 画素、光の量の 25% × hw（同じ色、淡く広い）
  //   ・光条（回折スパイク）：2 等より明るい星に、地平線に沿う横と天頂に向かう縦の十字（長さ 12〜30 画素、幅 0.6 画素）
  // 大きさは画面の上で同じ（レンズのにじみ・目のまぶしさの見え方）
  float bloomK = uNightSky.x;
  float spikeK = uNightSky2.y;
  float pxA = sigmaRef / 0.62;
  float wideMax = bloomK > 0.0 ? min(12.0 * pxA, 0.0065) : 0.0;
  float spikeMax = spikeK > 0.0 ? min(30.0 * pxA, 0.02) : 0.0;
  // 調べる半径：点の 6σ・ハローの 3σ・光条の長さ（隣のセルへの余白 ${STAR_CELL_MARGIN} セルの内側）
  float cut2 = max(max(36.0 / inv2s2, 9.0 * wideMax * wideMax), spikeMax * spikeMax);
  // 光条の向き：観測者の天頂（gStarUp、使う側が設定。0 なら赤道座標の北）
  vec3 upE = dot(gStarUp, gStarUp) > 0.0 ? normalize(uSkyEq * gStarUp) : vec3(0.0, 0.0, 1.0);
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 128; k++) {
    if (k >= count) break;
    int idx = start + k;
    vec4 s = texelFetch(uStarData, ivec2(idx % W, idx / W), 0);
    vec3 dd = e - s.xyz;
    float d2 = dot(dd, dd);
    if (d2 > cut2) continue;
    float T = floor(s.w);
    float m = fract(s.w) * 20.0 - 2.0;
    float peak = min(${f(STAR_P0)} * pow(10.0, -0.4 * ${f(STAR_MAG_GAMMA)} * (m - uSkyTune.x - uScopeStar.x)), 400.0);
    // 明るい星ほど大きく見える（目のまぶしさ・写真のにじみ）：広がりを peak^0.35 倍（最大 2.5 倍、望遠鏡時は 1.55 倍）、全体の明るさは保つ [ILLUSTRATIVE]。
    // 星の大きさの調整（uSkyTune.y）は広がりと上限に掛ける
    float tsz = 1.0 + uSkyTune.y;
    float maxGrow = uScopeStar.x > 0.0 ? 1.55 : 2.5;
    float grow = clamp(pow(peak, 0.35) * tsz, 1.0, maxGrow * tsz);
    float w = exp(-d2 * inv2s2 / (grow * grow)) / (grow * grow);
    float hw = 0.0;
    float ht = 0.0;
    if (bloomK > 0.0 && band == 0) {
      ht = clamp((${f(3.5)} - m) / ${f(5.0)}, 0.0, 1.0);
      hw = bloomK * ht * ht * (3.0 - 2.0 * ht);
    }
    float sw = spikeK > 0.0 && band == 0 ? spikeK * smoothstep(2.0, -0.5, m) : 0.0;
    if (w < 1e-5 && hw <= 0.0 && sw <= 0.0) continue;
    vec3 em = p1StarEmission(T, g, band);
    // にじみの色は瞬きの色の揺れを入れない星の色（揺れを彩度で強めると派手な色になった）
    vec3 em0 = em;
    if (scint.x > 0.0) em *= p1ScintFactor(s.xyz * 977.0, scint);
    float Ly = dot(em0, vec3(0.2126, 0.7152, 0.0722));
    float Lc = dot(em, vec3(0.2126, 0.7152, 0.0722));
    // 芯：白へ寄せて明るく
    vec3 core = hw > 0.0 ? mix(em, vec3(Lc), min(0.7 * hw, 0.85)) * (1.0 + 2.0 * hw) : em;
    acc += w * peak * fluxNorm * core;
    if (hw > 0.0 || sw > 0.0) {
      vec3 emS = max(vec3(Ly) + (em0 - vec3(Ly)) * 1.6, vec3(0.0)) * Lc / max(Ly, 1e-9);
      float E = 2.0 * peak * sigmaRef * sigmaRef; // 点の光の量 / π
      if (hw > 0.0) {
        float a = min(pxA * (2.0 + 2.0 * ht), 0.004);
        float q = 1.0 + d2 / (a * a);
        acc += 0.3 * hw * E / (a * a) / (q * q) * emS;
        float sg = min(pxA * (6.0 + 6.0 * ht), 0.0065);
        acc += 0.25 * hw * E / (2.0 * sg * sg) * exp(-0.5 * d2 / (sg * sg)) * emS;
      }
      if (sw > 0.0) {
        vec3 tu = normalize(cross(upE, s.xyz) + vec3(1e-6, 0.0, 0.0));
        vec3 tv = cross(s.xyz, tu);
        float u = abs(dot(dd, tu));
        float v = abs(dot(dd, tv));
        float L = min(pxA * (12.0 + 18.0 * smoothstep(2.0, -1.0, m)), 0.02);
        float wd = 0.6 * pxA;
        float armU = pow(max(1.0 - u / L, 0.0), 3.0) * exp(-0.5 * v * v / (wd * wd));
        float armV = pow(max(1.0 - v / L, 0.0), 3.0) * exp(-0.5 * u * u / (wd * wd));
        acc += 0.06 * sw * E / (pxA * pxA) * (armU + armV) * mix(emS, vec3(Lc), 0.5);
      }
    }
  }
  acc += p1ScopeDeepStars(e, sigma, sigmaRef, g, band);
  return acc * resolved * max(1.0, uScopeStar.z);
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
