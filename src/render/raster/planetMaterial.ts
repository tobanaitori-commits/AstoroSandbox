import * as THREE from 'three';
import { GLSL_CONSTANTS, GLSL_LENS_LUT, GLSL_PLANET_SHADING } from '../raytracer/glslChunks';
import type { LensUniforms } from '../particles/dustDisk';

/**
 * 近傍惑星のラスタ描画（Mode A のキューブマップ描画用、Mode C のレンズ変位描画用）。
 * Mode B ではレイトレーサー内の解析球として描くため、このメッシュは使わない。
 * 見た目は geodesicRaytracer と同じ asPlanetColor() を使い、方式間で色を揃える。
 * 座標：単位球ジオメトリ × uPlanetRadius + uPlanetRel（カメラ相対, R_s）。
 */

const vertexShader = /* glsl */ `
${GLSL_CONSTANTS}
#include <common>
#include <logdepthbuf_pars_vertex>
#ifdef AS_LENS
${GLSL_LENS_LUT}
uniform vec3 uBhRel;
#endif
uniform vec3 uPlanetRel;
uniform float uPlanetRadius;
out vec3 vNormalW;
out vec3 vViewDir;
void main() {
  vec3 n = normalize(position);
  vec3 P = uPlanetRel + n * uPlanetRadius;
  vViewDir = normalize(P);
#ifdef AS_LENS
  P = asLensDisplace(P, uBhRel);
#endif
  vNormalW = n;
  vec4 mv = viewMatrix * vec4(P, 1.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */ `
${GLSL_PLANET_SHADING}
#include <logdepthbuf_pars_fragment>
uniform mat3 uPlanetRot;
uniform vec3 uSunDir;
in vec3 vNormalW;
in vec3 vViewDir;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 c = asPlanetColor(n, uPlanetRot * n, uSunDir, normalize(vViewDir));
  fragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
  #include <logdepthbuf_fragment>
}
`;

export interface PlanetSharedUniforms {
  uPlanetRel: THREE.IUniform<THREE.Vector3>;
  uPlanetRadius: THREE.IUniform<number>;
  uPlanetRot: THREE.IUniform<THREE.Matrix3>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
}

export function createPlanetMaterial(
  shared: PlanetSharedUniforms,
  lens?: LensUniforms & { uBhRel: THREE.IUniform<THREE.Vector3> },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    defines: lens ? { AS_LENS: '' } : {},
    uniforms: { ...shared, ...(lens ?? {}) },
  });
}
