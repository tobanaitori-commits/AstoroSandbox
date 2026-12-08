import * as THREE from 'three';
import { GLSL_CONSTANTS, GLSL_LENS_LUT } from '../raytracer/glslChunks';

/**
 * BH を周回する光るダスト粒子（ラスタ Points）。
 *
 * 位置は SPEC §12 に従い N 体計算せず、円軌道の解析解を GPU で評価する：
 *   φ(t) = φ₀ + Ω t,  Ω = √(M / r³)（シュワルツシルト座標時 t に対する円軌道測地線の角速度。厳密）
 *   出典: MTW §25.5 / Hartle "Gravity" §9.3。単位: R_s = 1, c = 1, M = 1/2, t [R_s/c]。
 *   ただし r < 3（ISCO 内側）の円軌道は不安定であり、粒子は r ≥ 3 にのみ配置する。
 * 座標系：BH 中心のワールド座標を、ディスク基底 uDiskBasis で傾けたもの。GPU にはカメラ相対
 *   （uBhRel = BH 中心 − カメラ, CPU float64 で計算）で渡す。
 */

const vertexShader = /* glsl */ `
${GLSL_CONSTANTS}
#include <common>
#include <logdepthbuf_pars_vertex>
#ifdef AS_LENS
${GLSL_LENS_LUT}
#endif
in vec4 aOrbit; // (r, φ0, 高さ, サイズ)
in vec3 aColor;
uniform vec3 uBhRel;
uniform mat3 uDiskBasis;
uniform float uSimTime;
uniform float uPointScale;
out vec3 vColor;
void main() {
  float r = aOrbit.x;
  float omega = sqrt(0.5 / (r * r * r));
  float phi = aOrbit.y + omega * uSimTime;
  vec3 local = vec3(r * cos(phi), aOrbit.z, r * sin(phi));
  vec3 P = uBhRel + uDiskBasis * local;
#ifdef AS_LENS
  P = asLensDisplace(P, uBhRel);
#endif
  vec4 mv = viewMatrix * vec4(P, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aOrbit.w * uPointScale / max(-mv.z, 1e-3), 1.0, 48.0);
  vColor = aColor;
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
in vec3 vColor;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(c, c);
  if (d2 > 1.0) discard;
  float a = exp(-d2 * 3.5);
  fragColor = vec4(vColor * a, a);
  #include <logdepthbuf_fragment>
}
`;

export interface DustSharedUniforms {
  uBhRel: THREE.IUniform<THREE.Vector3>;
  uDiskBasis: THREE.IUniform<THREE.Matrix3>;
  uSimTime: THREE.IUniform<number>;
}

export interface LensUniforms {
  uLensLut: THREE.IUniform<THREE.Texture>;
  uLutSize: THREE.IUniform<THREE.Vector2>;
  uLensEnabled: THREE.IUniform<number>;
}

export function createDustGeometry(count: number, seed = 1): THREE.BufferGeometry {
  let s = seed >>> 0;
  const rand = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const orbit = new Float32Array(count * 4);
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const ring = rand() < 0.35;
    const r = ring ? 10.5 + rand() * 1.2 : 4 + Math.pow(rand(), 0.7) * 14; // r ≥ 3 (ISCO)
    orbit[i * 4] = r;
    orbit[i * 4 + 1] = rand() * Math.PI * 2;
    orbit[i * 4 + 2] = (rand() - 0.5) * (ring ? 0.05 : 0.25 + r * 0.02);
    orbit[i * 4 + 3] = 0.05 + rand() * 0.09;
    const hot = Math.max(0, 1 - (r - 4) / 14);
    color[i * 3] = 0.9 + 0.3 * hot;
    color[i * 3 + 1] = 0.45 + 0.35 * hot;
    color[i * 3 + 2] = 0.25 + 0.6 * (ring ? 0.8 : hot * 0.5);
  }
  const g = new THREE.BufferGeometry();
  // three.js の描画数決定用（位置はシェーダー内で計算するため未使用）
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  return g;
}

export function createDustMaterial(
  shared: DustSharedUniforms,
  pointScale: THREE.IUniform<number>,
  lens?: LensUniforms,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    defines: lens ? { AS_LENS: '' } : {},
    uniforms: { ...shared, uPointScale: pointScale, ...(lens ?? {}) },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
}
