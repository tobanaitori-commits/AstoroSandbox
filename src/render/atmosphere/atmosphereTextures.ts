/**
 * 大気の前計算の表（src/physics/atmosphereLuts.ts）を GPU のテクスチャに（ADR 0027 V3 第 2 段）。
 * 大気の係数ごとに 1 回だけ作る（同じ AtmosphereParams のオブジェクトなら使い回す）。
 * 半精度の浮動小数（WebGL2 で線形補間できる。32 ビットの線形補間は拡張しだい）。
 */
import * as THREE from 'three';
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import { IRR_LUT_W, MS_LUT_SIZE, TRANS_LUT_H, TRANS_LUT_W, buildAtmosphereLuts } from '../../physics/atmosphereLuts';
import { ECL_LUT_D, ECL_LUT_K, buildEclipseLut } from '../../physics/eclipseLut';
import { UMBRA_LUT_H, UMBRA_LUT_W, buildUmbraLut, grazingRays, type GrazingRays } from '../../physics/umbraLight';
import { AT_IRR_TEX_H, AT_IRR_TEX_W, AT_IRR_UMBRA_ROW } from './atmosphereGlsl';

export interface AtmosphereUniforms {
  uAtTrans: THREE.IUniform<THREE.DataTexture>;
  uAtMs: THREE.IUniform<THREE.DataTexture>;
  uAtIrr: THREE.IUniform<THREE.DataTexture>;
}

const cache = new WeakMap<AtmosphereParams, AtmosphereUniforms>();

function texture(data: Float32Array, w: number, h: number): THREE.DataTexture {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const t = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

let eclipseLut: Float32Array | null = null;

/**
 * 天空照度の表（1 行目）と日食の見え方の表（2 行目から下、R = 見え方・G = (1 − 見え方)/k²、ADR 0053）を 1 枚に。
 * 近接描画の地表のシェーダーはテクスチャの上限 16 を使い切っているので、日食の表に別のテクスチャを割けない
 */
function irradianceAndEclipse(skyIrradiance: Float32Array | null): Float32Array {
  const out = new Float32Array(AT_IRR_TEX_W * AT_IRR_TEX_H * 4);
  if (skyIrradiance) {
    for (let i = 0; i < AT_IRR_TEX_W; i++) {
      const j = Math.min(i, IRR_LUT_W - 1);
      for (let c = 0; c < 4; c++) out[i * 4 + c] = skyIrradiance[j * 4 + c];
    }
  }
  eclipseLut ??= buildEclipseLut();
  for (let r = 0; r < ECL_LUT_K; r++) {
    for (let i = 0; i < AT_IRR_TEX_W; i++) {
      const j = Math.min(i, ECL_LUT_D - 1);
      const o = ((1 + r) * AT_IRR_TEX_W + i) * 4;
      out[o] = eclipseLut[(r * ECL_LUT_D + j) * 2];
      out[o + 1] = eclipseLut[(r * ECL_LUT_D + j) * 2 + 1];
      out[o + 3] = 1;
    }
  }
  return out;
}

/** 太陽の見かけの半径の初めの値（1 au から見た太陽、696,000 km / 1 au）[rad] */
const UMBRA_ALPHA_REF = 4.6524e-3;
/** 表を作り直す太陽の見かけの半径の変化の割合（作り直しは数十 ms） */
const UMBRA_ALPHA_TOL = 0.02;

interface UmbraState {
  rays: GrazingRays;
  alpha: number;
}
const umbraState = new WeakMap<THREE.DataTexture, UmbraState>();

/** 月食の影の表（ADR 0086）を天空照度の表の下の行（RGB）に書く */
function writeUmbraRows(out: Float32Array | Uint16Array, rays: GrazingRays, alpha: number): void {
  const lut = buildUmbraLut(rays, alpha);
  const half = out instanceof Uint16Array;
  for (let j = 0; j < UMBRA_LUT_H; j++) {
    for (let i = 0; i < AT_IRR_TEX_W; i++) {
      const k = (j * UMBRA_LUT_W + Math.min(i, UMBRA_LUT_W - 1)) * 3;
      const o = ((AT_IRR_UMBRA_ROW + j) * AT_IRR_TEX_W + i) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = half ? THREE.DataUtils.toHalfFloat(lut[k + c]) : lut[k + c];
      out[o + 3] = half ? THREE.DataUtils.toHalfFloat(1) : 1;
    }
  }
}

/**
 * 月食の影の表を、今の太陽の見かけの半径 alpha [rad] に合わせる（2% 以上変わったときだけ作り直す）。
 * 大気のある区分の uAtIrr（atmosphereUniforms・cachedAtmosphereUniforms のもの）にだけ効く
 */
export function ensureUmbraLut(tex: THREE.DataTexture, alpha: number): void {
  const st = umbraState.get(tex);
  if (!st || !(alpha > 0) || Math.abs(alpha / st.alpha - 1) < UMBRA_ALPHA_TOL) return;
  writeUmbraRows(tex.image.data as Uint16Array, st.rays, alpha);
  st.alpha = alpha;
  tex.needsUpdate = true;
}

let eclipseOnly: { uAtIrr: THREE.IUniform<THREE.DataTexture> } | null = null;

/** 大気のない区分の日食の表（GLSL_ECLIPSE の uAtIrr。1 行目の天空照度は 0） */
export function eclipseOnlyUniforms(): { uAtIrr: THREE.IUniform<THREE.DataTexture> } {
  eclipseOnly ??= { uAtIrr: { value: texture(irradianceAndEclipse(null), AT_IRR_TEX_W, AT_IRR_TEX_H) } };
  return eclipseOnly;
}

const dynamicCache = new Map<string, AtmosphereUniforms>();
const DYNAMIC_CACHE_MAX = 16;

function buildAtmosphereUniforms(a: AtmosphereParams): AtmosphereUniforms {
  const l = buildAtmosphereLuts(a);
  const irr = irradianceAndEclipse(l.skyIrradiance);
  const rays = grazingRays(a);
  writeUmbraRows(irr, rays, UMBRA_ALPHA_REF);
  const irrTex = texture(irr, AT_IRR_TEX_W, AT_IRR_TEX_H);
  umbraState.set(irrTex, { rays, alpha: UMBRA_ALPHA_REF });
  return {
    uAtTrans: { value: texture(l.transmittance, TRANS_LUT_W, TRANS_LUT_H) },
    uAtMs: { value: texture(l.multiScattering, MS_LUT_SIZE, MS_LUT_SIZE) },
    uAtIrr: { value: irrTex },
  };
}

function dynamicKey(a: AtmosphereParams): string {
  const R = a.planetRadiusM;
  const r = (x: number) => Math.round(x * 1e4);
  const bma = a.mieAbsorptionPerM ?? [0, 0, 0];
  return [
    r(a.topM / R),
    r(a.rayleighScaleHeightM / R),
    r(a.mieScaleHeightM / R),
    r(a.mieG),
    r(a.mieScatteringPerM * R),
    r(a.mieExtinctionPerM * R),
    ...a.rayleighScatteringPerM.map((v) => r(v * R)),
    ...a.ozoneAbsorptionPerM.map((v) => r(v * R)),
    ...bma.map((v) => r(v * R)),
    r(a.ozoneCenterM / R),
    r(a.ozoneHalfWidthM / R),
    r(a.groundAlbedo ?? 0.3),
  ].join(',');
}

/** 表の uniform（GLSL 側は atmosphereGlsl の uAtTrans・uAtMs・uAtIrr） */
export function atmosphereUniforms(a: AtmosphereParams): AtmosphereUniforms {
  let u = cache.get(a);
  if (!u) {
    u = buildAtmosphereUniforms(a);
    cache.set(a, u);
  }
  return u;
}

/** 一般化された大気パラメータ向けの LRU キャッシュ付き LUT 取得（最大 16 組、古いテクスチャは dispose） */
export function cachedAtmosphereUniforms(a: AtmosphereParams): AtmosphereUniforms {
  const stat = cache.get(a);
  if (stat) return stat;
  const key = dynamicKey(a);
  const hit = dynamicCache.get(key);
  if (hit) {
    dynamicCache.delete(key);
    dynamicCache.set(key, hit);
    return hit;
  }
  if (dynamicCache.size >= DYNAMIC_CACHE_MAX) {
    const oldestKey = dynamicCache.keys().next().value;
    if (oldestKey !== undefined) {
      const old = dynamicCache.get(oldestKey);
      dynamicCache.delete(oldestKey);
      if (old) {
        old.uAtTrans.value.dispose();
        old.uAtMs.value.dispose();
        old.uAtIrr.value.dispose();
      }
    }
  }
  const created = buildAtmosphereUniforms(a);
  dynamicCache.set(key, created);
  return created;
}
