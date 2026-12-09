import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import type { QualityPreset } from '../../core/types';
import { horizonRadius, kerrLowerIndex } from '../../physics/kerr';
import { kerrCaptureMargin } from '../../physics/kerrGeodesic';
import type { Tetrad, Vec4 } from '../../physics/schwarzschild';
import { BhPhase1Raytracer } from '../raytracer/bhPhase1Raytracer';
import { KerrRaytracer } from '../raytracer/kerrRaytracer';
import { NeutronStarRaytracer } from '../raytracer/neutronStarRaytracer';
import type { ExactKind } from './exactRouting';

/**
 * sandbox で強重力の天体を厳密に描く部品（ADR 0021 §2.1・§3、Phase 6 / 6C-1・6C-2）。
 *
 * レイトレーサー（どれも天体が原点、軸はワールドと同じ、y が上）：
 *   - schwarzschild：PG 座標（BhPhase1Raytracer、R_s = 1, c = 1）[ESTABLISHED]
 *   - kerr         ：Kerr–Schild 座標（KerrRaytracer、M = 1 → 長さ r_g、スピン軸 +y）[ESTABLISHED]
 *   - neutron_star ：PG 座標の外部時空＋表面（NeutronStarRaytracer、R_s = 1）。自転・扁平・引きずりは無視 [APPROXIMATION]
 * 他の天体・軌跡・背景の空は、カメラの位置から全天キューブマップへラスタで描き（renderSkyCube）、レイトレーサーの空にする。
 * 無限遠にあるとみなして曲げる [APPROXIMATION]。キューブマップの α は 0（レイトレーサーが明るい星の層を重ねて足さない）。
 * 降着円盤・ジェット・パルサーのビーム・bh-showcase の惑星・時計のビーコンは描かない（6C-3 以降でシーンの属性として足す）。
 * レイトレーサーは初めて使うときに作る（シェーダーのコンパイルを必要なときだけにする）。
 */

interface RayQuality {
  maxSteps: number;
  stepScale: number;
}

/** bh-showcase・kerr-bh・compact-objects と同じ品質の表 */
const QUALITY: Record<ExactKind, Record<QualityPreset | 'offline', RayQuality>> = {
  schwarzschild: {
    low: { maxSteps: 120, stepScale: 0.13 },
    medium: { maxSteps: 180, stepScale: 0.095 },
    high: { maxSteps: 260, stepScale: 0.07 },
    ultra: { maxSteps: 400, stepScale: 0.05 },
    offline: { maxSteps: 600, stepScale: 0.035 },
  },
  kerr: {
    low: { maxSteps: 150, stepScale: 0.14 },
    medium: { maxSteps: 220, stepScale: 0.105 },
    high: { maxSteps: 320, stepScale: 0.08 },
    ultra: { maxSteps: 460, stepScale: 0.06 },
    offline: { maxSteps: 620, stepScale: 0.048 },
  },
  neutron_star: {
    low: { maxSteps: 200, stepScale: 0.09 },
    medium: { maxSteps: 260, stepScale: 0.07 },
    high: { maxSteps: 340, stepScale: 0.05 },
    ultra: { maxSteps: 450, stepScale: 0.035 },
    offline: { maxSteps: 700, stepScale: 0.025 },
  },
};
/** bh-showcase と同じ：この半径 [R_s] 以下は地平面の内側の描き方（捕獲判定の切り替え） */
const INSIDE_MODE_RADIUS = 1.0;

/** キューブマップの 1 面の画素数 */
export function skyCubeSize(quality: QualityPreset, capture: boolean): number {
  if (capture) return 512;
  return quality === 'low' || quality === 'medium' ? 256 : 512;
}

/** 描く天体（レイトレーサーの単位） */
export interface ExactBody {
  kind: ExactKind;
  /** カーの無次元スピン χ（kerr のとき） */
  chi: number;
  /** 中性子星の半径 / R_s（neutron_star のとき） */
  starRadiusRs: number;
}

export interface ExactObserver {
  /** 天体の静止系でのカメラの位置（schwarzschild・neutron_star：R_s、kerr：r_g） */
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

type AnyRaytracer = BhPhase1Raytracer | KerrRaytracer | NeutronStarRaytracer;
type Uniforms = Record<string, THREE.IUniform>;

export class ExactView {
  private readonly tracers: Partial<Record<ExactKind, AnyRaytracer>> = {};
  private cube: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private cubeSize = 0;
  private body: ExactBody = { kind: 'schwarzschild', chi: 0, starRadiusRs: 3 };

  constructor(
    private readonly noise: THREE.Data3DTexture,
    private readonly blackbody: THREE.DataTexture,
    private readonly encodeLdr: boolean,
    private readonly near: number,
    private readonly far: number,
  ) {}

  /** 今のレイトレーサー（なければ作る） */
  private tracer(): AnyRaytracer {
    const kind = this.body.kind;
    let t = this.tracers[kind];
    if (!t) {
      t =
        kind === 'kerr'
          ? new KerrRaytracer(this.noise, this.blackbody)
          : kind === 'neutron_star'
            ? new NeutronStarRaytracer(this.noise, this.blackbody)
            : new BhPhase1Raytracer(this.noise, this.blackbody);
      const u = t.uniforms as Uniforms;
      // 円盤・惑星・時計・ジェット・ビーム・格子は描かない（6C-1・6C-2）
      for (const [key, value] of Object.entries({
        uDiskEnabled: 0,
        uPlanetEnabled: 0,
        uSurfaceMode: 0,
        uProbeCount: 0,
        uShowGrid: 0,
        uJetStrength: 0,
        uBeamFlux: 0,
        uBetaEq: 0,
        uTilt: 0,
      }))
        if (u[key]) u[key].value = value;
      u.uEncodeLdr.value = this.encodeLdr ? 1 : 0;
      u.uSkyCubeLdr.value = this.encodeLdr ? 1 : 0;
      if (this.cube) u.uSkyCube.value = this.cube.texture;
      this.tracers[kind] = t;
    }
    return t;
  }

  private get u(): Uniforms {
    return this.tracer().uniforms as Uniforms;
  }

  setBody(body: ExactBody): void {
    this.body = body;
    const u = this.u;
    if (body.kind === 'kerr') {
      u.uChi.value = body.chi;
      u.uHorizon.value = horizonRadius(body.chi);
      u.uCaptureRadius.value = horizonRadius(body.chi) + kerrCaptureMargin(body.chi);
    } else if (body.kind === 'neutron_star') {
      u.uStarRadius.value = body.starRadiusRs;
    }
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
    for (const t of Object.values(this.tracers)) (t.uniforms as Uniforms).uSkyCube.value = this.cube.texture;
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

  /** 観測波長・時刻・品質（毎フレーム）。時刻はレイトレーサーの時間の単位（R_s/c、カーは r_g/c） */
  setCommon(o: { quality: QualityPreset; capture: boolean; time: number; realTime: number; band: number; bandTheta: number }): void {
    const u = this.u;
    const q = QUALITY[this.body.kind][o.capture ? 'offline' : o.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    if (u.uTime) u.uTime.value = o.time;
    if (u.uRealTime) u.uRealTime.value = o.realTime;
    u.uBand.value = o.band;
    u.uBandTheta.value = o.bandTheta;
  }

  /** 観測者ごとの uniform（bh-showcase・kerr-bh・compact-objects の applyObserver と同じ） */
  setObserver(obs: ExactObserver): void {
    const u = this.u;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = obs.aspect;
    u.uPixelAngle.value = (2 * tanHalf) / Math.max(obs.heightPx, 1);
    (u.uCamRight.value as THREE.Vector3).set(obs.right[0], obs.right[1], obs.right[2]);
    (u.uCamUp.value as THREE.Vector3).set(obs.up[0], obs.up[1], obs.up[2]);
    (u.uCamForward.value as THREE.Vector3).set(obs.fwd[0], obs.fwd[1], obs.fwd[2]);
    (u.uObsPos.value as THREE.Vector3).set(obs.pos[0], obs.pos[1], obs.pos[2]);
    const r = Math.hypot(obs.pos[0], obs.pos[1], obs.pos[2]);
    if (this.body.kind === 'kerr') {
      // カーは下付き添字のテトラッド（添字の引き下げは float64 で）
      const chi = this.body.chi;
      const setLowered = (target: THREE.Vector4, v: Vec4) => target.set(...kerrLowerIndex(obs.pos, chi, v));
      setLowered(u.uObsLU.value as THREE.Vector4, obs.tetrad.u);
      setLowered(u.uObsLEx.value as THREE.Vector4, obs.tetrad.e[0]);
      setLowered(u.uObsLEy.value as THREE.Vector4, obs.tetrad.e[1]);
      setLowered(u.uObsLEz.value as THREE.Vector4, obs.tetrad.e[2]);
      u.uEscapeRadius.value = Math.max(1.8 * r, 60);
      return;
    }
    // テトラッド [T, x, y, z] → GLSL vec4(x=T, y=x, z=y, w=z)
    const setV4 = (target: THREE.Vector4, v: Vec4) => target.set(v[0], v[1], v[2], v[3]);
    setV4(u.uObsU.value as THREE.Vector4, obs.tetrad.u);
    setV4(u.uObsEx.value as THREE.Vector4, obs.tetrad.e[0]);
    setV4(u.uObsEy.value as THREE.Vector4, obs.tetrad.e[1]);
    setV4(u.uObsEz.value as THREE.Vector4, obs.tetrad.e[2]);
    if (this.body.kind === 'neutron_star') {
      u.uEscapeRadius.value = Math.max(1.8 * r, 80);
    } else {
      u.uEscapeRadius.value = Math.max(1.8 * r, 120);
      u.uInsideMode.value = r <= INSIDE_MODE_RADIUS ? 1 : 0;
    }
  }

  /** ジッタ（NDC）とフレーム番号 */
  setJitter(x: number, y: number, frame: number): void {
    const u = this.u;
    (u.uJitterNdc.value as THREE.Vector2).set(x, y);
    u.uFrame.value = frame;
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    this.tracer().render(renderer, target);
  }

  /** 撮影の横帯（全面の NDC 写像のまま scissor だけ） */
  renderStrip(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, y: number, height: number): void {
    const t = this.tracer();
    const W = target.width;
    const H = target.height;
    if (t instanceof NeutronStarRaytracer) t.renderRegion(renderer, target, y, height);
    else t.renderRegion(renderer, target, { x: 0, y: 0, width: W, height: H }, { x: 0, y, width: W, height });
  }

  dispose(): void {
    for (const t of Object.values(this.tracers)) t.dispose();
    this.cube?.dispose();
    this.cube = null;
  }
}
