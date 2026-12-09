import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import type { QualityPreset } from '../../core/types';
import type { Tetrad, Vec4 } from '../../physics/schwarzschild';
import { BhPhase1Raytracer } from '../raytracer/bhPhase1Raytracer';

/**
 * sandbox で BH を厳密に描く部品（ADR 0021 §2.1、Phase 6 / 6C-1）。
 *
 * - BH は PG 座標のレイトレーサー（BhPhase1Raytracer、R_s = 1, c = 1、BH が原点、軸はワールドと同じ）で描く [ESTABLISHED]。
 * - 他の天体・軌跡・背景の空は、カメラの位置から全天キューブマップへラスタで描き（renderSkyCube）、レイトレーサーの空にする。
 *   無限遠にあるとみなして曲げる [APPROXIMATION]。キューブマップの α は 0（レイトレーサーが明るい星の層を重ねて足さない）。
 * - 降着円盤・bh-showcase の惑星・時計のビーコンは 6C-1 では描かない（6C-3 でシーン JSON の BH の属性として足す）。
 */

interface RayQuality {
  maxSteps: number;
  stepScale: number;
}

/** bh-showcase と同じ品質の表（光線のステップ数と刻み） */
const QUALITY: Record<QualityPreset, RayQuality> = {
  low: { maxSteps: 120, stepScale: 0.13 },
  medium: { maxSteps: 180, stepScale: 0.095 },
  high: { maxSteps: 260, stepScale: 0.07 },
  ultra: { maxSteps: 400, stepScale: 0.05 },
};
const OFFLINE_QUALITY: RayQuality = { maxSteps: 600, stepScale: 0.035 };
/** bh-showcase と同じ：この半径 [R_s] 以下は地平面の内側の描き方（捕獲判定の切り替え） */
const INSIDE_MODE_RADIUS = 1.0;

/** キューブマップの 1 面の画素数 */
export function skyCubeSize(quality: QualityPreset, capture: boolean): number {
  if (capture) return 512;
  return quality === 'low' || quality === 'medium' ? 256 : 512;
}

export interface ExactObserver {
  /** BH の静止系でのカメラの位置（R_s） */
  pos: Float64Vec3;
  tetrad: Tetrad;
  fwd: Float64Vec3;
  right: Float64Vec3;
  up: Float64Vec3;
  /** 縦の画角 [deg] */
  fovDeg: number;
  aspect: number;
  heightPx: number;
}

export class BhExactView {
  readonly raytracer: BhPhase1Raytracer;
  private cube: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private cubeSize = 0;

  constructor(
    noise: THREE.Data3DTexture,
    blackbody: THREE.DataTexture,
    private readonly encodeLdr: boolean,
    private readonly near: number,
    private readonly far: number,
  ) {
    this.raytracer = new BhPhase1Raytracer(noise, blackbody);
    const u = this.raytracer.uniforms;
    u.uDiskEnabled.value = 0;
    u.uPlanetEnabled.value = 0;
    u.uSurfaceMode.value = 0;
    u.uProbeCount.value = 0;
    u.uShowGrid.value = 0;
    u.uEncodeLdr.value = encodeLdr ? 1 : 0;
    u.uSkyCubeLdr.value = encodeLdr ? 1 : 0;
  }

  private ensureCube(size: number): void {
    if (this.cube && this.cubeSize === size) return;
    this.cube?.dispose();
    this.cubeSize = size;
    this.cube = new THREE.WebGLCubeRenderTarget(size, {
      type: this.encodeLdr ? THREE.UnsignedByteType : THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.cubeCamera = new THREE.CubeCamera(this.near, this.far, this.cube);
    this.raytracer.uniforms.uSkyCube.value = this.cube.texture;
  }

  /**
   * 他の天体と背景の空を、カメラの位置（ラスタの浮動原点 = 原点）から全天キューブマップへ描く。
   * α は 0 で書く（色の書き込みマスクで α を止め、α 0 で消す）。
   */
  renderSkyCube(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size: number): void {
    this.ensureCube(size);
    const gl = renderer.getContext();
    const colorBuffer = renderer.state.buffers.color;
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    colorBuffer.setMask(true);
    gl.colorMask(true, true, true, false);
    colorBuffer.setLocked(true);
    try {
      this.cubeCamera!.position.set(0, 0, 0);
      this.cubeCamera!.update(renderer, scene);
    } finally {
      colorBuffer.setLocked(false);
      colorBuffer.setMask(true);
      gl.colorMask(true, true, true, true);
      renderer.setClearColor(prevClear, prevAlpha);
    }
  }

  /** 観測波長・時刻・品質（毎フレーム） */
  setCommon(o: { quality: QualityPreset; capture: boolean; timeRs: number; realTime: number; band: number; bandTheta: number }): void {
    const u = this.raytracer.uniforms;
    const q = o.capture ? OFFLINE_QUALITY : QUALITY[o.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    u.uTime.value = o.timeRs;
    u.uRealTime.value = o.realTime;
    u.uBand.value = o.band;
    u.uBandTheta.value = o.bandTheta;
  }

  /** 観測者ごとの uniform（bh-showcase の applyObserver と同じ） */
  setObserver(obs: ExactObserver): void {
    const u = this.raytracer.uniforms;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = obs.aspect;
    u.uPixelAngle.value = (2 * tanHalf) / Math.max(obs.heightPx, 1);
    (u.uCamRight.value as THREE.Vector3).set(obs.right[0], obs.right[1], obs.right[2]);
    (u.uCamUp.value as THREE.Vector3).set(obs.up[0], obs.up[1], obs.up[2]);
    (u.uCamForward.value as THREE.Vector3).set(obs.fwd[0], obs.fwd[1], obs.fwd[2]);
    (u.uObsPos.value as THREE.Vector3).set(obs.pos[0], obs.pos[1], obs.pos[2]);
    // テトラッド [T, x, y, z] → GLSL vec4(x=T, y=x, z=y, w=z)
    const setV4 = (target: THREE.Vector4, v: Vec4) => target.set(v[0], v[1], v[2], v[3]);
    setV4(u.uObsU.value as THREE.Vector4, obs.tetrad.u);
    setV4(u.uObsEx.value as THREE.Vector4, obs.tetrad.e[0]);
    setV4(u.uObsEy.value as THREE.Vector4, obs.tetrad.e[1]);
    setV4(u.uObsEz.value as THREE.Vector4, obs.tetrad.e[2]);
    const r = Math.hypot(obs.pos[0], obs.pos[1], obs.pos[2]);
    u.uEscapeRadius.value = Math.max(1.8 * r, 120);
    u.uInsideMode.value = r <= INSIDE_MODE_RADIUS ? 1 : 0;
  }

  /** ジッタ（NDC）とフレーム番号 */
  setJitter(x: number, y: number, frame: number): void {
    (this.raytracer.uniforms.uJitterNdc.value as THREE.Vector2).set(x, y);
    this.raytracer.uniforms.uFrame.value = frame;
  }

  dispose(): void {
    this.raytracer.dispose();
    this.cube?.dispose();
    this.cube = null;
  }
}
