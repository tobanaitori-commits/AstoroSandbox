import * as THREE from 'three';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD_BAKE } from './skyfield';

/**
 * 天の川と微光星群（S = 60..700）を事前ベイクする HDR キューブマップ。
 *
 * 初期化時および観測波長（uBand）切替時のみ 1 回描画し、毎フレームの
 * 多層 3D-FBM（33 テクスチャフェッチ/px）と微光星ループを 1 回のキューブマップ参照へ置き換える。
 * 明るい星 2 層（S = 11, 26）は引き続きレイトレーサー内でリアルタイム評価し、
 * アインシュタインリング付近の鋭いレンズ像を保つ。
 */
const bakeVertexShader = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const bakeFragmentShader = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD_BAKE}

in vec3 vDir;
layout(location = 0) out highp vec4 fragColor;

uniform mat3 uGalactic;
uniform int uBand;
uniform float uEncodeLdr;

void main() {
  vec3 dir = normalize(vDir);
  vec4 baked = p1BakeSkyPixel(dir, uBand, uGalactic);
  if (uEncodeLdr > 0.5) {
    baked.rgb = baked.rgb / (1.0 + baked.rgb);
  }
  fragColor = baked;
}
`;

export const SKY_CUBE_SIZE = 512;

export class SkyCubemap {
  readonly target: THREE.WebGLCubeRenderTarget;
  readonly supportsFloat: boolean;

  private readonly scene = new THREE.Scene();
  private readonly cubeCamera: THREE.CubeCamera;
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  private bakedBand = -1;

  constructor(renderer: THREE.WebGLRenderer, noise: THREE.Data3DTexture, blackbody: THREE.DataTexture, galactic: THREE.Matrix3) {
    const gl = renderer.getContext();
    this.supportsFloat = gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;

    this.target = new THREE.WebGLCubeRenderTarget(SKY_CUBE_SIZE, {
      type: this.supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    this.cubeCamera = new THREE.CubeCamera(0.1, 10, this.target);
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: bakeVertexShader,
      fragmentShader: bakeFragmentShader,
      uniforms: {
        uNoise: { value: noise },
        uBlackbody: { value: blackbody },
        uGalactic: { value: galactic.clone() },
        uBand: { value: 0 },
        uBandTheta: { value: 1 },
        uEncodeLdr: { value: this.supportsFloat ? 0 : 1 },
      },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get texture(): THREE.CubeTexture {
    return this.target.texture;
  }

  get encodeLdr(): boolean {
    return !this.supportsFloat;
  }

  /** 観測波長が変わったとき（または初回）のみキューブマップを再ベイクする */
  ensureBaked(renderer: THREE.WebGLRenderer, band: number, bandTheta: number, galactic?: THREE.Matrix3): void {
    if (this.bakedBand === band && !galactic) return;
    if (galactic) (this.material.uniforms.uGalactic.value as THREE.Matrix3).copy(galactic);
    if (this.bakedBand === band) return;
    this.bakedBand = band;
    this.material.uniforms.uBand.value = band;
    this.material.uniforms.uBandTheta.value = bandTheta;
    this.cubeCamera.update(renderer, this.scene);
  }

  invalidate(): void {
    this.bakedBand = -1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.target.dispose();
  }
}
