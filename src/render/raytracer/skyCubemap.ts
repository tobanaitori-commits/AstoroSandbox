import * as THREE from 'three';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD_BAKE, GLSL_SKYFIELD_CORE } from './skyfield';
import { equatorialFromSkyFrame } from '../../physics/starCatalog';
import {
  MW_IMAGE_DUPLICATE_DSOS,
  dsoAtlasHiddenNames,
  loadDsoAtlas,
  onDsoAtlas,
  dsoBakeMaterial,
  dsoGeometry,
  faintStarsBakeMaterial,
  faintStarsGeometry,
  loadMilkyWayImage,
  loadSkyCatalog,
  onMilkyWayImage,
  onSkyCatalog,
  setSkyEquatorialFrame,
  skyCatalogUniforms,
  skyMilkyWayUniforms,
} from './skyCatalogGpu';
import type { CatalogDso } from '../../physics/starCatalog';

/**
 * 天の川と微光星群（S = 60..700）を事前ベイクする HDR キューブマップ。
 *
 * 初期化時および観測波長（uBand）切替時のみ 1 回描画し、毎フレームの
 * 多層 3D-FBM（33 テクスチャフェッチ/px）と微光星ループを 1 回のキューブマップ参照へ置き換える。
 * 明るい星 2 層（S = 11, 26）は引き続きレイトレーサー内でリアルタイム評価し、
 * アインシュタインリング付近の鋭いレンズ像を保つ。
 *
 * 実在の星表（ADR 0028）を読み込んだら、手続きの微光星の代わりに星表の暗い星（V > 6.5）の点と
 * 深宇宙天体の四角形を同じキューブマップへ加算で描き込み、もう一度ベイクする。
 * 銀河の向き G（実験の座標系 → 銀河座標）から赤道座標への行列 E = Mᵀ G を作り、共有の uSkyEq に設定する。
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
  private readonly frameFromEq = { value: new THREE.Matrix3() };
  private readonly catalogObjects: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  private readonly offCatalog: () => void;
  private readonly offMilkyWay: () => void;
  private readonly offDsoAtlas: () => void;
  private dsoMesh: THREE.Mesh | null = null;
  private dsos: readonly CatalogDso[] = [];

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
        uStarOn: skyCatalogUniforms.uStarOn,
        uMwTex: skyMilkyWayUniforms.uMwTex,
        uMwOn: skyMilkyWayUniforms.uMwOn,
      },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.setFrame(galactic);
    // 実在の星表（ADR 0028）。読み込めたら暗い星と深宇宙天体を描き込んでベイクし直す（低精度の LDR では描き込まない）
    this.offCatalog = onSkyCatalog((d) => {
      if (!this.supportsFloat) return;
      const shared = {
        uNoise: this.material.uniforms.uNoise,
        uBlackbody: this.material.uniforms.uBlackbody,
        uBandTheta: this.material.uniforms.uBandTheta,
        uBand: this.material.uniforms.uBand,
        uFrameFromEq: this.frameFromEq,
      };
      const stars = d.faint.length > 0 ? new THREE.Points(faintStarsGeometry(d.faint), faintStarsBakeMaterial(GLSL_P1_COMMON, GLSL_SKYFIELD_CORE, shared)) : null;
      this.dsos = d.dsos;
      const dso = new THREE.Mesh(dsoGeometry(this.visibleDsos()), dsoBakeMaterial(GLSL_P1_COMMON, shared));
      this.dsoMesh = dso;
      for (const o of [...(stars ? [stars] : []), dso]) {
        o.frustumCulled = false;
        o.renderOrder = 1;
        this.scene.add(o);
        this.catalogObjects.push({ geometry: o.geometry, material: o.material as THREE.Material });
      }
      this.invalidate();
    });
    void loadSkyCatalog();
    // 天の川の画像（ESO、星を除いたもの）。読み込めたら画像に写っている深宇宙天体を外してベイクし直す
    this.offMilkyWay = onMilkyWayImage(() => this.rebuildDsos());
    void loadMilkyWayImage();
    // 深宇宙天体の画像（毎フレーム描く）。画像で描く天体の四角形を外す
    this.offDsoAtlas = onDsoAtlas(() => this.rebuildDsos());
    void loadDsoAtlas();
  }

  private rebuildDsos(): void {
    if (this.dsoMesh) {
      const old = this.dsoMesh.geometry;
      this.dsoMesh.geometry = dsoGeometry(this.visibleDsos());
      const entry = this.catalogObjects.find((o) => o.geometry === old);
      if (entry) entry.geometry = this.dsoMesh.geometry;
      old.dispose();
    }
    this.invalidate();
  }

  /** 天の川の画像を使うときは、画像に写っている天体（大小マゼラン雲など）を四角形で重ねない */
  private visibleDsos(): readonly CatalogDso[] {
    const hidden = dsoAtlasHiddenNames();
    if (skyMilkyWayUniforms.uMwOn.value > 0.5) for (const n of MW_IMAGE_DUPLICATE_DSOS) hidden.add(n);
    return hidden.size === 0 ? this.dsos : this.dsos.filter((o) => !hidden.has(o.name));
  }

  /** 銀河の向きから、実験の座標系 ↔ 赤道座標の行列を設定する */
  private setFrame(galactic: THREE.Matrix3): void {
    // three の Matrix3 は列優先なので、行優先へ並べ替える
    const e = galactic.elements;
    const E = equatorialFromSkyFrame([e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]]);
    setSkyEquatorialFrame(E);
    // 赤道座標 → 実験の座標系は転置（直交行列）
    this.frameFromEq.value.set(E[0], E[3], E[6], E[1], E[4], E[7], E[2], E[5], E[8]);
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
    if (galactic) {
      (this.material.uniforms.uGalactic.value as THREE.Matrix3).copy(galactic);
      this.setFrame(galactic);
    }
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
    this.offCatalog();
    this.offMilkyWay();
    this.offDsoAtlas();
    for (const o of this.catalogObjects) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.target.dispose();
  }
}
