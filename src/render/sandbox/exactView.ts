import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import type { QualityPreset } from '../../core/types';
import { DISK_DISPLAY_TEMP as BH_DISK_DISPLAY_TEMP, DISK_OUTER } from '../../experiments/bh-showcase/params';
import { BEAM_HALF_ANGLE, BEAM_LENGTH_RADII } from '../../experiments/compact-objects/params';
import { DISK_DISPLAY_TEMP as KERR_DISK_DISPLAY_TEMP, JET_BETA, JET_EMISSION, JET_LENGTH, KERR_DISK_OUTER } from '../../experiments/kerr-bh/params';
import {
  horizonRadius,
  iscoRadius,
  jetPowerScale,
  kerrLowerIndex,
  kerrPageThorneCoefficients,
  kerrPageThorneFluxPeak,
  kerrPageThorneTemperatureK,
} from '../../physics/kerr';
import { kerrCaptureMargin } from '../../physics/kerrGeodesic';
import { PAGE_THORNE_PEAK_FLUX, PAGE_THORNE_PEAK_RADIUS, pageThorneTemperatureK, type Tetrad, type Vec4 } from '../../physics/schwarzschild';
import { OFFLINE_RAY_QUALITY } from '../post/offlineAccumulation';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import { BhPhase1Raytracer } from '../raytracer/bhPhase1Raytracer';
import { KerrRaytracer } from '../raytracer/kerrRaytracer';
import { NeutronStarRaytracer } from '../raytracer/neutronStarRaytracer';
import { ClockProbeLut } from '../raytracer/clockProbeLut';
import { writeClockBeacons } from '../raytracer/clockBeacons';
import type { ClockSet } from '../../world/sceneClocks';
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
 * 降着円盤・ジェット（BH の disk・jet）とパルサーのビーム（中性子星の spinHz > 0）は、元の実験（bh-showcase・kerr-bh・
 * compact-objects）と同じ値・同じ式で描く（ADR 0021 §5）。bh-showcase の惑星・時計のビーコンは描かない（6C-3）。
 * レイトレーサーは初めて使うときに作る（シェーダーのコンパイルを必要なときだけにする）。
 */

interface RayQuality {
  maxSteps: number;
  stepScale: number;
  /** 円盤・ジェットの体積の刻みと標本数（BH のみ） */
  volumeStep?: number;
  maxVolumeSamples?: number;
  fbmOctaves?: number;
  maxJetSamples?: number;
  jetStep?: number;
}

/** bh-showcase・kerr-bh・compact-objects と同じ品質の表 */
const QUALITY: Record<ExactKind, Record<QualityPreset | 'offline', RayQuality>> = {
  schwarzschild: {
    low: { maxSteps: 120, stepScale: 0.13, volumeStep: 1.25, maxVolumeSamples: 18, fbmOctaves: 2 },
    medium: { maxSteps: 180, stepScale: 0.095, volumeStep: 0.95, maxVolumeSamples: 28, fbmOctaves: 2 },
    high: { maxSteps: 260, stepScale: 0.07, volumeStep: 0.75, maxVolumeSamples: 40, fbmOctaves: 3 },
    ultra: { maxSteps: 400, stepScale: 0.05, volumeStep: 0.55, maxVolumeSamples: 64, fbmOctaves: 4 },
    // 撮影は bh-showcase と同じ OFFLINE_RAY_QUALITY
    offline: { ...OFFLINE_RAY_QUALITY },
  },
  kerr: {
    low: { maxSteps: 150, stepScale: 0.14, volumeStep: 1.2, maxVolumeSamples: 20, fbmOctaves: 2, maxJetSamples: 20, jetStep: 0.75 },
    medium: { maxSteps: 220, stepScale: 0.105, volumeStep: 0.95, maxVolumeSamples: 28, fbmOctaves: 2, maxJetSamples: 28, jetStep: 0.6 },
    high: { maxSteps: 320, stepScale: 0.08, volumeStep: 0.75, maxVolumeSamples: 40, fbmOctaves: 3, maxJetSamples: 40, jetStep: 0.45 },
    ultra: { maxSteps: 460, stepScale: 0.06, volumeStep: 0.55, maxVolumeSamples: 64, fbmOctaves: 4, maxJetSamples: 56, jetStep: 0.35 },
    offline: { maxSteps: 620, stepScale: 0.048, volumeStep: 0.55, maxVolumeSamples: 72, fbmOctaves: 4, maxJetSamples: 72, jetStep: 0.3 },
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
  /** 質量 [M☉]（円盤の物理温度、Page & Thorne 1974、0.1 L_Edd） */
  massSolar?: number;
  /** 降着円盤・ジェットを描くか（BH） */
  disk?: boolean;
  jet?: boolean;
  /** 円盤の傾き [rad]・歳差の角度 [rad]・歳差の角速度 [rad / (r_g/c)]（カー） */
  tiltRad?: number;
  precAngle?: number;
  precRate?: number;
  /** 自転の位相 [rad]・磁軸の傾き [rad]・ビームの見かけの強さ・赤道の表面の速さ / c（中性子星） */
  phase?: number;
  magTiltRad?: number;
  beamFlux?: number;
  betaEq?: number;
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
  /** 時計のビーコンの表（静止落下の時計、ADR 0023）。最初に時計を描くときに作る */
  private probeLut: ClockProbeLut | null = null;
  private probeLutVersion = -1;
  private probeLutSpans: number[] = [];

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

  private kerrCache: { chi: number; mass: number; fluxPeak: number; peakTempK: number } | null = null;

  /**
   * BH のまわりの時計のビーコン（ADR 0023、シュワルツシルトのレイトレーサーだけ）。null で描かない。
   * 値は bh-showcase と同じ uniform・表（clockBeacons.ts・clockProbeLut.ts）。version が変わったら表を作り直す。
   */
  setClocks(c: { set: ClockSet; version: number; T: number; tick: number } | null): void {
    const t = this.tracer();
    if (!(t instanceof BhPhase1Raytracer)) return;
    const u = t.uniforms as Uniforms;
    if (!c) {
      u.uProbeCount.value = 0;
      return;
    }
    if (!this.probeLut) this.probeLut = new ClockProbeLut();
    if (this.probeLutVersion !== c.version) {
      const lut = this.probeLut;
      this.probeLutSpans = c.set.clocks.map((k, i) => (k.kind === 'dropFromRest' ? lut.fill(i, c.set.lines[i]) : 1));
      this.probeLutVersion = c.version;
    }
    u.uProbeLut.value = this.probeLut.texture;
    writeClockBeacons(u, { clocks: c.set.clocks, e2: c.set.e2, lines: c.set.lines, lutSpans: this.probeLutSpans, T: c.T, ridden: -1, tick: c.tick });
  }

  /**
   * 惑星の地表に立つ観測者（ADR 0022 §2.4、シュワルツシルトのレイトレーサーだけ）。null で地表モードを切る。
   * 値は bh-showcase の地表視点と同じ：地面は見かけの地平線より下、円盤の光は大気の路程（Kasten & Young 1989）で赤化。
   */
  setSurface(
    s: { up: Float64Vec3; north: Float64Vec3; east: Float64Vec3; bhApparent: Float64Vec3; horizonDip: number; disk: boolean } | null,
  ): void {
    const t = this.tracer();
    if (!(t instanceof BhPhase1Raytracer)) return;
    const u = t.uniforms as Uniforms;
    if (!s) {
      u.uSurfaceMode.value = 0;
      return;
    }
    const base = blackbodyLinearRgb(7200).map((x) => x * (s.disk ? 1.35 : 0.03));
    u.uSurfaceMode.value = 1;
    u.uHorizonDip.value = s.horizonDip;
    (u.uLocalUp.value as THREE.Vector3).set(...s.up);
    (u.uLocalNorth.value as THREE.Vector3).set(...s.north);
    (u.uLocalEast.value as THREE.Vector3).set(...s.east);
    (u.uBhDirLocal.value as THREE.Vector3).set(...s.bhApparent);
    (u.uDiskLight.value as THREE.Vector3).set(base[0], base[1], base[2]);
    const upDot = s.bhApparent[0] * s.up[0] + s.bhApparent[1] * s.up[1] + s.bhApparent[2] * s.up[2];
    const elevDeg = Math.max(0, THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, upDot)))));
    const airmass = 1 / (Math.sin(THREE.MathUtils.degToRad(elevDeg)) + 0.50572 * (elevDeg + 6.07995) ** -1.6364);
    const tau = u.uAtmoTau.value as THREE.Vector3;
    (u.uDiskLightAtmo.value as THREE.Vector3).set(base[0] * Math.exp(-tau.x * airmass), base[1] * Math.exp(-tau.y * airmass), base[2] * Math.exp(-tau.z * airmass));
  }

  setBody(body: ExactBody): void {
    this.body = body;
    const u = this.u;
    const mass = body.massSolar ?? 10;
    if (body.kind === 'kerr') {
      const chi = body.chi;
      u.uChi.value = chi;
      u.uHorizon.value = horizonRadius(chi);
      u.uCaptureRadius.value = horizonRadius(chi) + kerrCaptureMargin(chi);
      // 円盤（kerr-bh と同じ：内縁 ISCO、外縁 17 r_g、Page & Thorne の流束、0.1 L_Edd の物理温度）
      if (this.kerrCache?.chi !== chi || this.kerrCache.mass !== mass) {
        const peak = kerrPageThorneFluxPeak(chi);
        this.kerrCache = { chi, mass, fluxPeak: peak.flux, peakTempK: kerrPageThorneTemperatureK(peak.radius, chi, mass, 0.1) };
      }
      const pt = kerrPageThorneCoefficients(chi);
      u.uDiskEnabled.value = body.disk ? 1 : 0;
      u.uDiskInner.value = iscoRadius(chi);
      u.uDiskOuter.value = KERR_DISK_OUTER;
      u.uPtX0.value = pt.x0;
      (u.uPtRoots.value as THREE.Vector3).set(...pt.roots);
      (u.uPtCoeff.value as THREE.Vector3).set(...pt.coeff);
      u.uDiskFluxPeak.value = this.kerrCache.fluxPeak;
      u.uDiskTempDisplay.value = KERR_DISK_DISPLAY_TEMP;
      u.uDiskTempPhys.value = this.kerrCache.peakTempK;
      u.uDiskTempRef.value = 1.4 * this.kerrCache.peakTempK;
      u.uTilt.value = body.tiltRad ?? 0;
      u.uPrecAngle.value = body.precAngle ?? 0;
      u.uPrecRate.value = body.precRate ?? 0;
      u.uJetStrength.value = body.jet ? JET_EMISSION * jetPowerScale(chi) : 0;
      u.uJetBeta.value = JET_BETA;
      u.uJetLength.value = JET_LENGTH;
    } else if (body.kind === 'neutron_star') {
      u.uStarRadius.value = body.starRadiusRs;
      // パルサー（compact-objects と同じ灯台モデル・ビームの形）
      u.uPhase.value = body.phase ?? 0;
      u.uMagTilt.value = body.magTiltRad ?? 0;
      u.uBeamHalfAngle.value = BEAM_HALF_ANGLE;
      u.uBeamLength.value = BEAM_LENGTH_RADII * body.starRadiusRs;
      u.uBeamFlux.value = body.beamFlux ?? 0;
      u.uBetaEq.value = body.betaEq ?? 0;
    } else {
      // 円盤（bh-showcase と同じ：内縁 ISCO = 3 R_s、外縁 8.5 R_s、Page & Thorne の流束、0.1 L_Edd の物理温度）
      const tPhys = pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, mass, 0.1);
      u.uDiskEnabled.value = body.disk ? 1 : 0;
      u.uDiskInner.value = 3;
      u.uDiskOuter.value = DISK_OUTER;
      u.uDiskFluxPeak.value = PAGE_THORNE_PEAK_FLUX;
      u.uDiskTempDisplay.value = BH_DISK_DISPLAY_TEMP;
      u.uDiskTempPhys.value = tPhys;
      u.uDiskTempRef.value = 1.4 * tPhys;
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
  /** 最後に描いた全天キューブマップ（近接描画の空にも使う、ADR 0024）。LDR で符号化しているかは encodeLdr */
  get skyCubeTexture(): THREE.CubeTexture | null {
    return this.cube?.texture ?? null;
  }

  renderSkyCube(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size: number): void {
    this.ensureCube(size);
    const gl = renderer.getContext();
    const colorBuffer = renderer.state.buffers.color;
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();
    // 背景は alpha=1、前景の遮蔽天体は alpha=0 を書き込み、近接描画側が星や銀河の重ね描きをマスクできるようにする
    renderer.setClearColor(0x000000, 1);
    colorBuffer.setMask(true);
    gl.colorMask(true, true, true, true);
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
  setCommon(o: {
    quality: QualityPreset;
    capture: boolean;
    time: number;
    realTime: number;
    band: number;
    bandTheta: number;
    /** 格子（BH：PG の座標格子、中性子星：表面の経緯線。シーンの display.grid） */
    grid?: boolean;
  }): void {
    const u = this.u;
    const q = QUALITY[this.body.kind][o.capture ? 'offline' : o.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    if (q.volumeStep !== undefined) {
      u.uVolumeStep.value = q.volumeStep;
      u.uMaxVolumeSamples.value = q.maxVolumeSamples;
      u.uFbmOctaves.value = q.fbmOctaves;
    }
    if (q.maxJetSamples !== undefined) {
      u.uMaxJetSamples.value = q.maxJetSamples;
      u.uJetStep.value = q.jetStep;
    }
    if (u.uTime) u.uTime.value = o.time;
    if (u.uRealTime) u.uRealTime.value = o.realTime;
    u.uBand.value = o.band;
    if (u.uShowGrid) u.uShowGrid.value = o.grid ? 1 : 0;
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

  /**
   * 画面の一部（viewport の矩形を NDC の全面とみなし、scissor の矩形だけ）に描く。画面の分割（ADR 0022 §2.4）用。
   * 中性子星のレイトレーサーは矩形を持たないので false（呼ぶ側は分割しない）。
   */
  renderRegion(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
    viewport: { x: number; y: number; width: number; height: number },
    scissor: { x: number; y: number; width: number; height: number },
  ): boolean {
    const t = this.tracer();
    if (t instanceof NeutronStarRaytracer) return false;
    t.renderRegion(renderer, target, viewport, scissor);
    return true;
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
    this.probeLut?.dispose();
    this.probeLut = null;
    this.cube?.dispose();
    this.cube = null;
  }
}
