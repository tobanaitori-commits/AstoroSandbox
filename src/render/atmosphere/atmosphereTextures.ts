/**
 * 大気の前計算の表（src/physics/atmosphereLuts.ts）を GPU のテクスチャに（ADR 0027 V3 第 2 段）。
 * 大気の係数ごとに 1 回だけ作る（同じ AtmosphereParams のオブジェクトなら使い回す）。
 * 半精度の浮動小数（WebGL2 で線形補間できる。32 ビットの線形補間は拡張しだい）。
 */
import * as THREE from 'three';
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import { IRR_LUT_W, MS_LUT_SIZE, TRANS_LUT_H, TRANS_LUT_W, buildAtmosphereLuts } from '../../physics/atmosphereLuts';
import { ECL_LUT_D, ECL_LUT_K, buildEclipseLut } from '../../physics/eclipseLut';
import { AT_IRR_TEX_H, AT_IRR_TEX_W } from './atmosphereGlsl';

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

let eclipseOnly: { uAtIrr: THREE.IUniform<THREE.DataTexture> } | null = null;

/** 大気のない区分の日食の表（GLSL_ECLIPSE の uAtIrr。1 行目の天空照度は 0） */
export function eclipseOnlyUniforms(): { uAtIrr: THREE.IUniform<THREE.DataTexture> } {
  eclipseOnly ??= { uAtIrr: { value: texture(irradianceAndEclipse(null), AT_IRR_TEX_W, AT_IRR_TEX_H) } };
  return eclipseOnly;
}

/** 表の uniform（GLSL 側は atmosphereGlsl の uAtTrans・uAtMs・uAtIrr） */
export function atmosphereUniforms(a: AtmosphereParams): AtmosphereUniforms {
  let u = cache.get(a);
  if (!u) {
    const l = buildAtmosphereLuts(a);
    u = {
      uAtTrans: { value: texture(l.transmittance, TRANS_LUT_W, TRANS_LUT_H) },
      uAtMs: { value: texture(l.multiScattering, MS_LUT_SIZE, MS_LUT_SIZE) },
      uAtIrr: { value: texture(irradianceAndEclipse(l.skyIrradiance), AT_IRR_TEX_W, AT_IRR_TEX_H) },
    };
    cache.set(a, u);
  }
  return u;
}
