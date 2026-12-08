import * as THREE from 'three';
import { BLACKBODY_LUT_SIZE, buildBlackbodyLut } from '../../physics/blackbody';

/**
 * 黒体放射輝度の 1D LUT（RGBA16F, 256×1）。src/physics/blackbody.ts（テスト済み）から CPU で生成するので、
 * GPU 側の色は単体テストと同じ式に一致する。rgb = リニア sRGB 放射輝度（6500 K で Y = 1）、a = Y。
 */
export function createBlackbodyLutTexture(): THREE.DataTexture {
  const f32 = buildBlackbodyLut(BLACKBODY_LUT_SIZE);
  const half = new Uint16Array(f32.length);
  for (let i = 0; i < f32.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(f32[i], 65000));
  const tex = new THREE.DataTexture(half, BLACKBODY_LUT_SIZE, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
