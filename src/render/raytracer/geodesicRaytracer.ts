import * as THREE from 'three';
import { GLSL_CONSTANTS, GLSL_LOG_DEPTH, GLSL_PLANET_SHADING, GLSL_SKY } from './glslChunks';

/**
 * フルスクリーン・シュワルツシルト測地線レイトレーサー（Phase 0 スパイク版）。
 *
 * 物理モデル [ESTABLISHED]：
 *   シュワルツシルト時空の null 測地線の「軌道の形」は Binet 方程式
 *       d²u/dφ² + u = 3Mu²   (u = 1/r, M = 1/2 in R_s = 1 units)
 *   に従う（MTW "Gravitation" §25.6, Chandrasekhar "The Mathematical Theory of Black Holes" §20）。
 *   これは、ユークリッド 3 次元空間で中心力
 *       d²x/dλ² = −(3/2) h² x / |x|⁵,   h = |x × dx/dλ|（保存量）
 *   を受ける粒子の軌道と同一である（中心力 F = −k/r⁴ に対する Binet 方程式 u″ + u = (k/h²)u² で
 *   k = (3/2)h² とおけば一致）。λ は物理的なアフィンパラメータではないが、軌道の形（＝光線の経路）は厳密。
 *   この定式化は R. Antonelli "Starless"（2015, オープンソースの BH レイトレーサー）の解説に倣った。
 *
 * 座標系：カメラ相対のデカルト座標（floating origin）。BH 中心は uBhRel。シュワルツシルト座標の
 *   (r, θ, φ) を等方的でない「シュワルツシルト半径座標をそのままデカルト化した」ものとして扱う。
 *   したがって描画される経路はシュワルツシルト座標での形であり、r ≤ 1（地平面）で積分を打ち切る。
 *   地平面を貫通する Painlevé–Gullstrand 座標による実装は Phase 1。
 * 単位系：R_s = 1, c = 1。
 * 積分器：RK4（陽的, 刻み = uStepScale × r）。数値誤差は品質プリセットの刻み幅に依存する。
 *
 * 深度出力：光線に沿った経路長 s を「見かけの奥行き」とみなし、w = s · (初期方向 · カメラ前方) として
 *   three.js の対数深度式で gl_FragDepth を書き込む（Mode B のラスタ粒子との深度合成用）。
 */

export type RaytracerMode = 0 | 1 | 2; // 0 = A（キューブマップ）, 1 = B（解析的惑星）, 2 = C（背景のみ）

const vertexShader = /* glsl */ `
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
precision highp int;
${GLSL_CONSTANTS}
${GLSL_LOG_DEPTH}
${GLSL_PLANET_SHADING}
${GLSL_SKY}

in vec2 vNdc;
layout(location = 0) out highp vec4 fragColor;

uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uPixelAngle;
uniform float uFar;

uniform vec3 uBhRel;
uniform int uMode;
uniform int uMaxSteps;
uniform float uStepScale;
uniform float uShowGrid;

uniform samplerCube uSceneCube;

uniform vec3 uPlanetRel;
uniform float uPlanetRadius;
uniform mat3 uPlanetRot;
uniform vec3 uSunDir;

const int MAX_STEPS_CAP = 1024;

vec3 accel(vec3 rel, float h2) {
  float r2 = dot(rel, rel);
  float r = sqrt(r2);
  return -1.5 * h2 * rel / (r2 * r2 * r);
}

// 線分 a→b と球（中心 c, 半径 R）の最初の交点までの割合 t ∈ [0,1]。なければ -1。
float segmentSphere(vec3 a, vec3 b, vec3 c, float R) {
  vec3 d = b - a;
  float L = length(d);
  if (L <= 0.0) return -1.0;
  vec3 dn = d / L;
  vec3 oc = a - c;
  float bq = dot(oc, dn);
  float cq = dot(oc, oc) - R * R;
  float disc = bq * bq - cq;
  if (disc < 0.0) return -1.0;
  float t = -bq - sqrt(disc);
  if (t < 0.0 || t > L) return -1.0;
  return t / L;
}

vec3 toneMap(vec3 c) {
  c = vec3(1.0) - exp(-c * 1.4);
  return pow(c, vec3(1.0 / 2.2));
}

void main() {
  vec3 dir0 = normalize(uCamForward + vNdc.x * uTanHalfFov * uAspect * uCamRight + vNdc.y * uTanHalfFov * uCamUp);
  float fwdDot = max(dot(dir0, uCamForward), 1e-4);

  // カメラ相対座標 p（カメラ = 原点）、BH 相対 rel = p - uBhRel
  vec3 p = vec3(0.0);
  vec3 v = dir0;
  vec3 rel0 = -uBhRel;
  vec3 L = cross(rel0, v);
  float h2 = dot(L, L);
  float r0 = length(rel0);
  float rEscape = max(r0 * 3.0, 300.0);

  float pathLen = 0.0;
  float rMin = r0;
  int status = 0; // 0 飛行中, 1 捕獲, 2 脱出, 3 惑星に衝突
  vec3 hitPos = vec3(0.0);

  for (int i = 0; i < MAX_STEPS_CAP; i++) {
    if (i >= uMaxSteps) break;
    vec3 rel = p - uBhRel;
    float r = length(rel);
    if (r <= 1.0) { status = 1; break; }
    if (r > rEscape && dot(rel, v) > 0.0) { status = 2; break; }

    float dt = uStepScale * max(r - 0.5, 0.25) / max(length(v), 1e-3);
    // RK4（x″ = a(x)）
    vec3 k1x = v;
    vec3 k1v = accel(rel, h2);
    vec3 k2x = v + 0.5 * dt * k1v;
    vec3 k2v = accel(rel + 0.5 * dt * k1x, h2);
    vec3 k3x = v + 0.5 * dt * k2v;
    vec3 k3v = accel(rel + 0.5 * dt * k2x, h2);
    vec3 k4x = v + dt * k3v;
    vec3 k4v = accel(rel + dt * k3x, h2);
    vec3 pNext = p + dt / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
    vec3 vNext = v + dt / 6.0 * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);

    if (uMode == 1) {
      float t = segmentSphere(p, pNext, uPlanetRel, uPlanetRadius);
      if (t >= 0.0) {
        hitPos = mix(p, pNext, t);
        pathLen += length(pNext - p) * t;
        status = 3;
        break;
      }
    }
    pathLen += length(pNext - p);
    p = pNext;
    v = vNext;
    rMin = min(rMin, length(p - uBhRel));
  }

  if (status == 0) {
    // ステップ上限：外向きなら脱出、内向きなら捕獲とみなす（低品質時の打ち切り誤差）
    status = dot(p - uBhRel, v) > 0.0 ? 2 : 1;
  }

  vec3 col = vec3(0.0);
  float depth = 1.0;

  if (status == 3) {
    vec3 n = normalize(hitPos - uPlanetRel);
    vec3 local = uPlanetRot * n;
    vec3 c = asPlanetColor(n, local, uSunDir, normalize(v));
    col = pow(c, vec3(1.0 / 2.2));
    depth = asLogDepth(pathLen * fwdDot, uFar);
  } else if (status == 1) {
    col = vec3(0.0);
    depth = asLogDepth(pathLen * fwdDot, uFar);
  } else {
    vec3 d = normalize(v);
    vec3 bg = asStarfield(d, uPixelAngle);
    if (uShowGrid > 0.5) bg += asGrid(d, uPixelAngle);
    // 光子リング付近のグロー（演出 [APPROXIMATION]）：近点が光子球 r = 1.5 に近い光線を強調
    float glow = exp(-max(rMin - 1.5, 0.0) / 0.06) * 0.9;
    bg += vec3(1.0, 0.55, 0.2) * glow;
    col = toneMap(bg);
    if (uMode == 0) {
      // Mode A：脱出方向でキューブマップ（カメラ位置から描いたラスタシーン）を参照
      vec4 sc = texture(uSceneCube, d);
      col = col * (1.0 - clamp(sc.a, 0.0, 1.0)) + sc.rgb;
    }
    depth = 1.0;
  }

  fragColor = vec4(col, 1.0);
  gl_FragDepth = depth;
}
`;

export interface RaytracerUniforms {
  [uniform: string]: THREE.IUniform;
  uCamRight: THREE.IUniform<THREE.Vector3>;
  uCamUp: THREE.IUniform<THREE.Vector3>;
  uCamForward: THREE.IUniform<THREE.Vector3>;
  uTanHalfFov: THREE.IUniform<number>;
  uAspect: THREE.IUniform<number>;
  uPixelAngle: THREE.IUniform<number>;
  uFar: THREE.IUniform<number>;
  uBhRel: THREE.IUniform<THREE.Vector3>;
  uMode: THREE.IUniform<number>;
  uMaxSteps: THREE.IUniform<number>;
  uStepScale: THREE.IUniform<number>;
  uShowGrid: THREE.IUniform<number>;
  uSceneCube: THREE.IUniform<THREE.CubeTexture | THREE.Texture | null>;
  uPlanetRel: THREE.IUniform<THREE.Vector3>;
  uPlanetRadius: THREE.IUniform<number>;
  uPlanetRot: THREE.IUniform<THREE.Matrix3>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
}

export class GeodesicRaytracer {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly uniforms: RaytracerUniforms;

  constructor() {
    this.uniforms = {
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uTanHalfFov: { value: Math.tan((30 * Math.PI) / 180) },
      uAspect: { value: 1 },
      uPixelAngle: { value: 0.001 },
      uFar: { value: 1e4 },
      uBhRel: { value: new THREE.Vector3(0, 0, -20) },
      uMode: { value: 1 },
      uMaxSteps: { value: 256 },
      uStepScale: { value: 0.05 },
      uShowGrid: { value: 1 },
      uSceneCube: { value: null },
      uPlanetRel: { value: new THREE.Vector3() },
      uPlanetRadius: { value: 0.6 },
      uPlanetRot: { value: new THREE.Matrix3() },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.7).normalize() },
    };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      depthTest: true,
      depthWrite: true,
      depthFunc: THREE.AlwaysDepth,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  /** three.js カメラ（原点）から基底・投影パラメータを取得 */
  updateCamera(camera: THREE.PerspectiveCamera, drawingBufferHeight: number): void {
    const e = camera.matrixWorld.elements;
    this.uniforms.uCamRight.value.set(e[0], e[1], e[2]).normalize();
    this.uniforms.uCamUp.value.set(e[4], e[5], e[6]).normalize();
    this.uniforms.uCamForward.value.set(-e[8], -e[9], -e[10]).normalize();
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    this.uniforms.uTanHalfFov.value = tanHalf;
    this.uniforms.uAspect.value = camera.aspect;
    this.uniforms.uPixelAngle.value = (2 * tanHalf) / Math.max(drawingBufferHeight, 1);
    this.uniforms.uFar.value = camera.far;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
