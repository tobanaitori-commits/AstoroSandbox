/**
 * 大気の前計算の表（src/physics/atmosphereLuts.ts）を GPU のテクスチャに（ADR 0027 V3 第 2 段）。
 * 大気の係数ごとに 1 回だけ作る（同じ AtmosphereParams のオブジェクトなら使い回す）。
 * 半精度の浮動小数（WebGL2 で線形補間できる。32 ビットの線形補間は拡張しだい）。
 */
import * as THREE from 'three';
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import { IRR_LUT_W, MS_LUT_SIZE, TRANS_LUT_H, TRANS_LUT_W, buildAtmosphereLuts } from '../../physics/atmosphereLuts';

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

/** 表の uniform（GLSL 側は atmosphereGlsl の uAtTrans・uAtMs・uAtIrr） */
export function atmosphereUniforms(a: AtmosphereParams): AtmosphereUniforms {
  let u = cache.get(a);
  if (!u) {
    const l = buildAtmosphereLuts(a);
    u = {
      uAtTrans: { value: texture(l.transmittance, TRANS_LUT_W, TRANS_LUT_H) },
      uAtMs: { value: texture(l.multiScattering, MS_LUT_SIZE, MS_LUT_SIZE) },
      uAtIrr: { value: texture(l.skyIrradiance, IRR_LUT_W, 1) },
    };
    cache.set(a, u);
  }
  return u;
}
