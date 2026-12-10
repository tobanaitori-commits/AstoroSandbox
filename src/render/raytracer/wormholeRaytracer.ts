import * as THREE from 'three';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD } from './skyfield';
import { skyCatalogUniforms } from './skyCatalogGpu';

/**
 * 通過可能ワームホールのフルスクリーン・レイトレーサー（SPEC §11 Phase 5）。
 *
 * 単位系：喉の半径 ρ = 1。座標系：カメラのいる側の「局所ユークリッド埋め込み」（喉が原点、外向き = カメラの角度位置 ω）。
 * 式と出典は src/physics/wormhole.ts の冒頭（Morris & Thorne 1988, Ellis 1973, James et al. 2015）。
 *
 * ── 物理 [THEORETICAL]（計量そのものは実在未確認。光線の計算は一般相対論の測地線として厳密）─────
 * - 球対称なので光線は (ω, 光線の接線方向 t̂) の張る平面内を進み、行き先は
 *     「喉を抜けるか（ψ < ψ_c）」と「掃引角 Φ」だけで決まる。
 *   Φ(ψ) は CPU（float64 の求積 wormholeDeflection）で 1 次元 LUT にし、ここでは ψ → LUT 位置の写像
 *   （psiToLutPosition と同じ式）と線形補間だけを行う（統合 GPU でも軽い）。
 * - 行き先の天球上の位置 ω_end = cos Φ ω + sin Φ t̂。こちら側に戻った光線は空 A、喉を抜けた光線は空 B を見る。
 * - g_tt = −1 なので周波数比 g = 1（重力赤方偏移なし。静止カメラ・低速移動のドップラーは無視）。
 *
 * ── 演出 [ILLUSTRATIVE] ────────────────────────────────────────────────
 * - 空 A：手続き生成の天の川（他の実験と共通の skyfield）。
 * - 空 B（向こう側）：同じ星野を回転して色調を変え、手続きの輝線星雲と近くの明るい恒星を足したもの（見分けるための演出）。
 * - 座標グリッド：各側の天球の経緯線（レンズの歪みを見るための補助線）。
 */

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
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD}

in vec2 vNdc;
layout(location = 0) out highp vec4 fragColor;

uniform vec2 uJitterNdc;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uPixelAngle;
uniform float uEncodeLdr;
// ワームホール
uniform highp sampler2D uLut;
uniform int uLutHalf;
uniform float uPsiCrit;
uniform float uSide;
uniform vec3 uOutward;
uniform float uGrid;
// 空 B
uniform mat3 uSkyRotB;
uniform vec3 uStarDirB;

// src/physics/wormhole.ts psiToLutPosition と同じ写像＋テクセル間の線形補間（ψ_c をまたいで補間しない）
float lutPhi(float psi, out bool crosses) {
  float n = float(uLutHalf);
  float pos;
  int lo;
  int hi;
  if (psi < uPsiCrit) {
    float x = 1.0 - sqrt(max(0.0, 1.0 - psi / uPsiCrit));
    pos = clamp(x * n - 0.5, 0.0, n - 1.0);
    lo = 0;
    hi = uLutHalf - 1;
    crosses = true;
  } else {
    float x = sqrt(max(0.0, (psi - uPsiCrit) / (P1_PI - uPsiCrit)));
    pos = clamp(n + x * n - 0.5, n, 2.0 * n - 1.0);
    lo = uLutHalf;
    hi = 2 * uLutHalf - 1;
    crosses = false;
  }
  int i0 = clamp(int(floor(pos)), lo, hi);
  int i1 = min(i0 + 1, hi);
  float f = pos - float(i0);
  return mix(texelFetch(uLut, ivec2(i0, 0), 0).r, texelFetch(uLut, ivec2(i1, 0), 0).r, clamp(f, 0.0, 1.0));
}

// 空 B の輝線星雲（Hα の赤と [O III] の青緑を混ぜた手続きの雲）[ILLUSTRATIVE]
vec3 nebulaB(vec3 d) {
  vec3 p = d * 1.7 + vec3(0.31, 0.17, 0.53);
  float n1 = p1FbmRot(p, 4);
  float n2 = p1FbmRot(p * 2.3 + vec3(0.7, 0.1, 0.4), 3);
  float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.85, -0.42))) / 0.42, 2.0));
  float cloud = smoothstep(0.42, 0.78, n1) * (0.35 + 0.65 * band);
  float fil = smoothstep(0.55, 0.8, n2) * cloud;
  vec3 ha = vec3(1.0, 0.22, 0.28);
  vec3 oiii = vec3(0.18, 0.75, 0.78);
  return 0.55 * cloud * mix(ha, oiii, smoothstep(0.35, 0.75, n2)) + 0.6 * fil * ha;
}

// 空 B の近くの明るい恒星（円盤＋にじみ）[ILLUSTRATIVE]
vec3 nearStarB(vec3 d, float fp) {
  float c = dot(d, uStarDirB);
  float ang = acos(clamp(c, -1.0, 1.0));
  float disk = 1.0 - smoothstep(0.012 - fp, 0.012 + fp, ang);
  float glow = 0.004 / (ang * ang + 0.0004);
  return vec3(1.0, 0.93, 0.82) * (40.0 * disk + 0.06 * glow);
}

vec3 skyA(vec3 d, float fp) {
  vec3 col = p1Sky(d, fp, uPixelAngle, 1.0, 0, vec4(0.0));
  if (uGrid > 0.5) col += p1Grid(d, max(fp, uPixelAngle)) * 1.6;
  return col;
}

vec3 skyB(vec3 d, float fp) {
  vec3 dr = uSkyRotB * d;
  vec3 col = p1Sky(dr, fp, uPixelAngle, 1.0, 0, vec4(0.0)) * vec3(0.85, 0.9, 1.25);
  col += nebulaB(d) + nearStarB(d, fp);
  if (uGrid > 0.5) col += p1Grid(d, max(fp, uPixelAngle)).bgr * 1.6;
  return col;
}

void main() {
  vec2 ndc = vNdc + uJitterNdc;
  vec3 d = normalize(uCamForward + ndc.x * uTanHalfFov * uAspect * uCamRight + ndc.y * uTanHalfFov * uCamUp);

  // ψ：喉の中心方向（−ω）から測った角度。t̂：光線の接線方向（ω に垂直な成分）
  float c = clamp(-dot(d, uOutward), -1.0, 1.0);
  float psi = acos(c);
  vec3 t = d - dot(d, uOutward) * uOutward;
  float tl = length(t);
  vec3 tHat = tl > 1e-7 ? t / tl : normalize(cross(uOutward, abs(uOutward.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));

  bool crosses;
  float phi = lutPhi(psi, crosses);
  vec3 dirEnd = cos(phi) * uOutward + sin(phi) * tHat;
  float fp = clamp(max(length(dFdx(dirEnd)), length(dFdy(dirEnd))), uPixelAngle * 0.2, 0.06);

  float universe = crosses ? -uSide : uSide;
  vec3 col = universe > 0.0 ? skyA(dirEnd, fp) : skyB(dirEnd, fp);

  col = max(col, vec3(0.0));
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0);
}
`;

type Rect = { x: number; y: number; width: number; height: number };

/** レイトレーサー本体（フルスクリーン 1 パス）。HDR レンダーターゲットに描く。 */
export class WormholeRaytracer {
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private lutTexture: THREE.DataTexture | null = null;

  constructor(noise: THREE.Data3DTexture, blackbody: THREE.DataTexture) {
    const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
    const n = (value: number) => ({ value });
    this.uniforms = {
      uNoise: { value: noise },
      uBlackbody: { value: blackbody },
      uJitterNdc: { value: new THREE.Vector2() },
      uCamRight: v3(1, 0, 0),
      uCamUp: v3(0, 1, 0),
      uCamForward: v3(0, 0, -1),
      uTanHalfFov: n(Math.tan((30 * Math.PI) / 180)),
      uAspect: n(1),
      uPixelAngle: n(0.001),
      uEncodeLdr: n(0),
      uBandTheta: n(1),
      uSkyCube: { value: null },
      // 実在の星表（ADR 0028）
      ...skyCatalogUniforms,
      uSkyCubeLdr: n(0),
      uLut: { value: null },
      uLutHalf: n(1),
      uPsiCrit: n(0.2),
      uSide: n(1),
      uOutward: v3(0, 0, 1),
      uGrid: n(0),
      uSkyRotB: { value: new THREE.Matrix3() },
      uStarDirB: v3(0, 0, -1),
    };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** LUT（RGBA float, 幅 2·half）を差し替える。サイズが同じならテクスチャを再利用する */
  setLut(data: Float32Array, half: number, psiCrit: number): void {
    const width = 2 * half;
    if (!this.lutTexture || this.lutTexture.image.width !== width) {
      this.lutTexture?.dispose();
      this.lutTexture = new THREE.DataTexture(new Float32Array(width * 4), width, 1, THREE.RGBAFormat, THREE.FloatType);
      this.lutTexture.minFilter = THREE.NearestFilter;
      this.lutTexture.magFilter = THREE.NearestFilter;
      this.lutTexture.generateMipmaps = false;
      this.uniforms.uLut.value = this.lutTexture;
    }
    (this.lutTexture.image.data as Float32Array).set(data);
    this.lutTexture.needsUpdate = true;
    this.uniforms.uLutHalf.value = half;
    this.uniforms.uPsiCrit.value = psiCrit;
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /** 撮影モード：viewport は変えずに scissor の矩形（横帯）だけを描く */
  renderRegion(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, viewport: Rect, scissor: Rect): void {
    target.viewport.set(viewport.x, viewport.y, viewport.width, viewport.height);
    target.scissor.set(scissor.x, scissor.y, scissor.width, scissor.height);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    target.viewport.set(0, 0, target.width, target.height);
    target.scissor.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.lutTexture?.dispose();
    this.lutTexture = null;
  }
}
