import * as THREE from 'three';
import type { CameraKeyframe } from '../../core/cameraPath';
import { vec3, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Sub, type Float64Vec3 } from '../../core/floatingOrigin';
import {
  CONFIDENCE_BADGES,
  type BadgeEntry,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PresetConfig,
  type QualityPreset,
  type TelemetryFrame,
  type TelemetryValue,
} from '../../core/types';
import {
  boyerLindquistTheta,
  circularOrbitClockRate,
  circularOrbitOmega,
  clampSpin,
  frameDraggingOmega,
  gravitationalRadiusKm,
  gravitationalTimeSeconds,
  horizonRadius,
  iscoRadius,
  jetPowerScale,
  kerrAxisymmetricTetrad,
  kerrCircularOrbitTetrad,
  kerrLowerIndex,
  kerrMetricDot,
  kerrPageThorneCoefficients,
  kerrPageThorneFluxPeak,
  kerrPageThorneTemperatureK,
  kerrSchildRadius,
  kerrZamoTetrad,
  lenseThirringPrecessionRate,
  radiativeEfficiency,
  rotateAboutSpinAxis,
  type KerrTetrad,
  type Vec4,
} from '../../physics/kerr';
import { kerrCaptureMargin, kerrPhotonFromTetrad } from '../../physics/kerrGeodesic';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineFrameSeed, offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { KerrRaytracer } from '../../render/raytracer/kerrRaytracer';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import { MASSES, MASS_SOLAR, type MassPreset } from '../bh-showcase/params';
import {
  CAMERA_DISTANCE_RANGE,
  FOV_RANGE,
  KERR_OBSERVER_MODES,
  KERR_PRESET_IDS,
  SPIN_DEFAULT,
  clampOrbitRadius,
  clampTiltDeg,
  kerrPresetById,
  kerrPresetToConfig,
  type KerrObserverMode,
  type KerrPresetId,
  DISK_DISPLAY_TEMP,
  JET_BETA,
  JET_EMISSION,
  JET_LENGTH,
  KERR_DISK_OUTER,
  PRECESSION_RADIUS,
  SIM_SPEED,
} from './params';

/**
 * Phase 2 / Milestone 2A：カー・ブラックホール（SPEC §11）。
 *
 * 単位系：G = c = M = 1（ADR 0006）。表示時に質量プリセットから km・秒へ換算。
 * 座標系：Kerr–Schild デカルト（スピン軸 +y）。
 *
 * 観測者：
 *   - zamo    ：局所非回転観測者。カメラ（rig）で位置を決め、時間とともに角速度 ω で +y まわりに流される。
 *   - prograde：赤道面の順行円軌道（Ω = 1/(r^{3/2} + χ)）。rig.yaw / pitch = BH 方向を基準にした視線、rig.distance = 視野角。
 *   どちらも軸対称テトラッド kerrAxisymmetricTetrad を使う（公転中に基底が揺れない）。
 *
 * UI コマンド（type 'experiment'）：view, preset, spin, tiltDeg, orbitRadius, jet, disk, mass, band, toneMapping
 */

/** 撮影時の横帯の行数（カーは 1 画素が重いので Phase 1 より細かく分ける） */
const OFFLINE_STRIP_ROWS = 120;

interface RayQuality {
  maxSteps: number;
  stepScale: number;
  volumeStep: number;
  maxVolumeSamples: number;
  fbmOctaves: number;
  maxJetSamples: number;
  jetStep: number;
}

const QUALITY: Record<QualityPreset, RayQuality> = {
  low: { maxSteps: 150, stepScale: 0.14, volumeStep: 1.2, maxVolumeSamples: 20, fbmOctaves: 2, maxJetSamples: 20, jetStep: 0.75 },
  medium: { maxSteps: 220, stepScale: 0.105, volumeStep: 0.95, maxVolumeSamples: 28, fbmOctaves: 2, maxJetSamples: 28, jetStep: 0.6 },
  high: { maxSteps: 320, stepScale: 0.08, volumeStep: 0.75, maxVolumeSamples: 40, fbmOctaves: 3, maxJetSamples: 40, jetStep: 0.45 },
  ultra: { maxSteps: 460, stepScale: 0.06, volumeStep: 0.55, maxVolumeSamples: 64, fbmOctaves: 4, maxJetSamples: 56, jetStep: 0.35 },
};
const OFFLINE_QUALITY: RayQuality = { maxSteps: 620, stepScale: 0.048, volumeStep: 0.55, maxVolumeSamples: 72, fbmOctaves: 4, maxJetSamples: 72, jetStep: 0.3 };

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(2.2e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 0.44, 'h-alpha': 1.6, uv: 1.1, xray: 1.1, ir: 1.0 };

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
  fovDeg: number;
}
const CAMERA_DEFAULTS: Record<KerrObserverMode, CameraDefaults> = {
  zamo: { distance: CAMERA_DISTANCE_RANGE.default, elevationDeg: 12, yawDeg: 0, fovDeg: 50 },
  prograde: { distance: CAMERA_DISTANCE_RANGE.default, elevationDeg: 8, yawDeg: 60, fovDeg: 100 },
};

interface Observer {
  pos: Float64Vec3;
  tetrad: KerrTetrad;
  fwd: Float64Vec3;
  right: Float64Vec3;
  up: Float64Vec3;
  fovDeg: number;
}

class KerrBhExperiment implements ExperimentModule {
  readonly id = 'kerr-bh';
  readonly titleKey = 'experiments.kerrBh.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.kerrGeodesics', badge: 'ESTABLISHED' },
    { elementKey: 'badges.kerrPageThorne', badge: 'ESTABLISHED' },
    { elementKey: 'badges.jetModel', badge: 'APPROXIMATION' },
    { elementKey: 'badges.diskTurbulence', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'r_g' as const,
    timeUnit: 'r_g/c' as const,
    kmPerLengthUnit: gravitationalRadiusKm(MASS_SOLAR.supermassive),
    descriptionKey: 'experiments.kerrBh.units',
  };

  private mode: KerrObserverMode = 'zamo';
  private spin = SPIN_DEFAULT;
  private tiltDeg = 0;
  private jetEnabled = false;
  private diskEnabled = true;
  private mass: MassPreset = 'supermassive';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private preset: KerrPresetId | null = null;
  private orbitRadius = 1.3;
  private cameraDefaults: CameraDefaults = CAMERA_DEFAULTS.zamo;
  private zamoFov = CAMERA_DEFAULTS.zamo.fovDeg;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private raytracer: KerrRaytracer | null = null;
  private post: HdrPostPipeline | null = null;

  private simTime = 0;
  private properTime = 0;
  /** 観測者が +y まわりに進んだ角度（ZAMO は ω、順行軌道は Ω の積分） */
  private azimuth = 0;
  private precAngle = 0;
  private motion = 0;
  private observer: Observer | null = null;
  private prevFwd: Float64Vec3 | null = null;
  private prevPos: Float64Vec3 | null = null;
  private prevFov = 0;
  private realtimeBackup: {
    mode: KerrObserverMode;
    orbitRadius: number;
    simTime: number;
    properTime: number;
    azimuth: number;
    precAngle: number;
    zamoFov: number;
    cameraDefaults: CameraDefaults;
  } | null = null;
  /** χ と質量だけで決まる値のキャッシュ */
  private spinCache: { key: string; fluxPeak: number; peakTempK: number } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.raytracer = new KerrRaytracer(this.noise, this.bbLut);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raytracer.uniforms.uSkyCube.value = this.skyCube.texture;
    this.raytracer.uniforms.uSkyCubeLdr.value = this.skyCube.encodeLdr ? 1 : 0;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映 */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    if (oneOf(KERR_OBSERVER_MODES, c.view)) this.mode = c.view;
    if (typeof c.spin === 'number') this.spin = clampSpin(c.spin);
    if (typeof c.tiltDeg === 'number') this.tiltDeg = clampTiltDeg(c.tiltDeg);
    if (typeof c.jet === 'boolean') this.jetEnabled = c.jet;
    if (typeof c.disk === 'boolean') this.diskEnabled = c.disk;
    if (oneOf(MASSES, c.mass)) this.mass = c.mass;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (oneOf(KERR_PRESET_IDS, c.preset)) this.preset = c.preset;
    if (typeof c.orbitRadius === 'number') this.orbitRadius = c.orbitRadius;
    this.orbitRadius = clampOrbitRadius(this.spin, this.orbitRadius);
    const d = CAMERA_DEFAULTS[this.mode];
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
      fovDeg: Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, pick(c.fovDeg, d.fovDeg))),
    };
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    rig.target = vec3(0, 0, 0);
    if (this.mode === 'zamo') {
      rig.setLimits(CAMERA_DISTANCE_RANGE.min, CAMERA_DISTANCE_RANGE.max);
      rig.distance = d.distance;
      this.zamoFov = d.fovDeg;
    } else {
      rig.setLimits(FOV_RANGE.min, FOV_RANGE.max);
      rig.distance = d.fovDeg;
    }
    rig.yaw = THREE.MathUtils.degToRad(d.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(d.elevationDeg);
    this.azimuth = 0;
    this.resetMotion();
  }

  private resetMotion(): void {
    this.prevFwd = null;
    this.prevPos = null;
    this.post?.resetHistory();
  }

  private setMode(ctx: EngineContext, mode: KerrObserverMode): void {
    this.mode = mode;
    this.cameraDefaults = CAMERA_DEFAULTS[mode];
    this.activateCamera(ctx);
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'preset': {
        const p = typeof v === 'string' ? kerrPresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(kerrPresetToConfig(p));
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (KERR_OBSERVER_MODES as readonly string[]).includes(v) && v !== this.mode) {
          this.setMode(ctx, v as KerrObserverMode);
          this.preset = null;
        }
        return;
      case 'spin':
        if (typeof v !== 'number') return;
        this.spin = clampSpin(v);
        this.orbitRadius = clampOrbitRadius(this.spin, this.orbitRadius);
        break;
      case 'tiltDeg':
        if (typeof v !== 'number') return;
        this.tiltDeg = clampTiltDeg(v);
        break;
      case 'orbitRadius':
        if (typeof v !== 'number') return;
        this.orbitRadius = clampOrbitRadius(this.spin, v);
        break;
      case 'jet':
        if (typeof v === 'boolean') this.jetEnabled = v;
        break;
      case 'disk':
        if (typeof v === 'boolean') this.diskEnabled = v;
        break;
      case 'mass':
        if (typeof v === 'string' && (MASSES as readonly string[]).includes(v)) this.mass = v as MassPreset;
        break;
      case 'band':
        if (typeof v === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(v)) this.band = v as ObservationBand;
        break;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        break;
      default:
        return;
    }
    this.post?.resetHistory();
  }

  private cached(): { fluxPeak: number; peakTempK: number } {
    const key = `${this.spin}|${this.mass}`;
    if (this.spinCache?.key !== key) {
      const peak = kerrPageThorneFluxPeak(this.spin);
      this.spinCache = { key, fluxPeak: peak.flux, peakTempK: kerrPageThorneTemperatureK(peak.radius, this.spin, MASS_SOLAR[this.mass], 0.1) };
    }
    return this.spinCache;
  }

  /** 観測者の位置・テトラッド・カメラ基底（今の azimuth で） */
  private buildObserver(ctx: EngineContext): Observer {
    const rig = ctx.cameraRig;
    const turn = (v: Float64Vec3) => rotateAboutSpinAxis(v, this.azimuth);
    if (this.mode === 'zamo') {
      const p0 = rig.position();
      const f0 = vec3Normalize(vec3Sub(rig.target, p0));
      const r0 = vec3Normalize(vec3Cross(f0, [0, 1, 0]));
      const pos = turn(p0);
      const tetrad = kerrAxisymmetricTetrad(pos, this.spin, kerrZamoTetrad(pos, this.spin).u);
      return { pos, tetrad, fwd: turn(f0), right: turn(r0), up: turn(vec3Cross(r0, f0)), fovDeg: this.zamoFov };
    }
    // 順行軌道：azimuth = 0 で +x 軸上。基準の前方 = BH 方向、右 = 公転の進行方向（−z）
    const pos0: Float64Vec3 = [Math.hypot(this.orbitRadius, this.spin), 0, 0];
    const cp = Math.cos(rig.pitch);
    const f0: Float64Vec3 = [-cp * Math.cos(rig.yaw), Math.sin(rig.pitch), -cp * Math.sin(rig.yaw)];
    const r0 = vec3Normalize(vec3Cross(f0, [0, 1, 0]));
    const pos = turn(pos0);
    const tetrad = kerrAxisymmetricTetrad(pos, this.spin, kerrCircularOrbitTetrad(pos, this.spin).u);
    return { pos, tetrad, fwd: turn(f0), right: turn(r0), up: turn(vec3Cross(r0, f0)), fovDeg: rig.distance };
  }

  step(ctx: EngineContext, dt: number): void {
    const rt = this.raytracer;
    if (!rt) return;
    const u = rt.uniforms;
    const chi = this.spin;

    const dT = dt * SIM_SPEED[this.mode];
    this.simTime += dT;
    // 観測者の角速度（座標時あたり）と時計の進み
    let omega: number;
    if (this.mode === 'prograde') {
      omega = circularOrbitOmega(this.orbitRadius, chi);
    } else {
      const p = ctx.cameraRig.position();
      omega = frameDraggingOmega(kerrSchildRadius(p, chi), boyerLindquistTheta(p, chi), chi);
    }
    this.azimuth = (this.azimuth + omega * dT) % (2 * Math.PI);
    const precRate = this.tiltDeg > 0 ? lenseThirringPrecessionRate(PRECESSION_RADIUS, chi) : 0;
    this.precAngle = (this.precAngle + precRate * dT) % (2 * Math.PI);

    const obs = this.buildObserver(ctx);
    this.observer = obs;
    this.properTime += dT / obs.tetrad.u[0];

    const q = ctx.capture ? OFFLINE_QUALITY : QUALITY[ctx.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    u.uVolumeStep.value = q.volumeStep;
    u.uMaxVolumeSamples.value = q.maxVolumeSamples;
    u.uFbmOctaves.value = q.fbmOctaves;
    u.uMaxJetSamples.value = q.maxJetSamples;
    u.uJetStep.value = q.jetStep;

    u.uChi.value = chi;
    u.uHorizon.value = horizonRadius(chi);
    u.uCaptureRadius.value = horizonRadius(chi) + kerrCaptureMargin(chi);
    u.uTime.value = this.simTime;

    const pt = kerrPageThorneCoefficients(chi);
    const { fluxPeak, peakTempK } = this.cached();
    u.uDiskEnabled.value = this.diskEnabled ? 1 : 0;
    u.uDiskInner.value = iscoRadius(chi);
    u.uDiskOuter.value = KERR_DISK_OUTER;
    u.uPtX0.value = pt.x0;
    (u.uPtRoots.value as THREE.Vector3).set(...pt.roots);
    (u.uPtCoeff.value as THREE.Vector3).set(...pt.coeff);
    u.uDiskFluxPeak.value = fluxPeak;
    u.uDiskTempDisplay.value = DISK_DISPLAY_TEMP;
    u.uDiskTempPhys.value = peakTempK;
    u.uDiskTempRef.value = 1.4 * peakTempK;
    u.uTilt.value = THREE.MathUtils.degToRad(this.tiltDeg);
    u.uPrecAngle.value = this.precAngle;
    u.uPrecRate.value = precRate;
    u.uJetStrength.value = this.jetEnabled ? JET_EMISSION * jetPowerScale(chi) : 0;
    u.uJetBeta.value = JET_BETA;
    u.uJetLength.value = JET_LENGTH;

    u.uBand.value = BAND_INDEX[this.band];
    u.uBandTheta.value = BAND_THETA[this.band];

    // TAA 用の動き量（ピクセル単位の視線変化）
    const pixelAngle = (2 * Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2)) / Math.max(ctx.drawingBufferHeight, 1);
    if (this.prevFwd && this.prevPos) {
      const ang = Math.acos(Math.min(1, Math.max(-1, vec3Dot(this.prevFwd, obs.fwd))));
      const dPos = vec3Length(vec3Sub(obs.pos, this.prevPos)) / Math.max(vec3Length(obs.pos), 1);
      this.motion = Math.min(1, Math.max(0, ((ang + dPos) / pixelAngle - 0.25) / 3));
    }
    if (Math.abs(obs.fovDeg - this.prevFov) > 0.05) this.post?.resetHistory();
    this.prevFov = obs.fovDeg;
    this.prevFwd = obs.fwd;
    this.prevPos = obs.pos;
  }

  private applyObserver(obs: Observer, aspect: number, heightPx: number): void {
    const u = this.raytracer!.uniforms;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = aspect;
    u.uPixelAngle.value = (2 * tanHalf) / Math.max(heightPx, 1);
    (u.uCamRight.value as THREE.Vector3).set(...obs.right);
    (u.uCamUp.value as THREE.Vector3).set(...obs.up);
    (u.uCamForward.value as THREE.Vector3).set(...obs.fwd);
    (u.uObsPos.value as THREE.Vector3).set(...obs.pos);
    // 添字の引き下げは float64 で行う（kerrPhotonFromTetrad と同じ計算を分配）
    const setLowered = (target: THREE.Vector4, v: Vec4) => target.set(...kerrLowerIndex(obs.pos, this.spin, v));
    setLowered(u.uObsLU.value as THREE.Vector4, obs.tetrad.u);
    setLowered(u.uObsLEx.value as THREE.Vector4, obs.tetrad.e[0]);
    setLowered(u.uObsLEy.value as THREE.Vector4, obs.tetrad.e[1]);
    setLowered(u.uObsLEz.value as THREE.Vector4, obs.tetrad.e[2]);
    u.uEscapeRadius.value = Math.max(1.8 * vec3Length(obs.pos), 60);
  }

  private configurePost(post: HdrPostPipeline): void {
    const dark = !this.diskEnabled && !this.jetEnabled;
    let exposure = BAND_EXPOSURE[this.band] * (dark && this.band === 'visible' ? 2.2 : 1);
    // 地平面近くの順行軌道では星空が強く青方偏移するので露出を絞る（表示の調整 [ILLUSTRATIVE]）
    if (this.mode === 'prograde') {
      exposure *= Math.min(1, Math.max(0.3, 1.4 * Math.sqrt(circularOrbitClockRate(this.orbitRadius, this.spin))));
    }
    post.exposure = exposure;
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.4;
    post.bloomThreshold = 0.9;
    post.bloomKnee = 0.6;
    post.vignette = 0.3;
  }

  render(ctx: EngineContext): void {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || !this.observer) return;
    this.skyCube?.ensureBaked(ctx.renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality(ctx.quality);
    post.setSize(ctx.drawingBufferWidth, ctx.drawingBufferHeight);
    const j = post.beginFrame();
    rt.uniforms.uFrame.value = post.frame;
    rt.uniforms.uEncodeLdr.value = post.encodeLdr ? 1 : 0;
    this.configurePost(post);
    (rt.uniforms.uJitterNdc.value as THREE.Vector2).copy(j);
    this.applyObserver(this.observer, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1), ctx.drawingBufferHeight);
    rt.render(ctx.renderer, post.sceneTarget);
    post.render(ctx.renderer, this.motion);
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（Milestone 1C）──────────────────────────────────

  beginCapture(): void {
    this.realtimeBackup = {
      mode: this.mode,
      orbitRadius: this.orbitRadius,
      simTime: this.simTime,
      properTime: this.properTime,
      azimuth: this.azimuth,
      precAngle: this.precAngle,
      zamoFov: this.zamoFov,
      cameraDefaults: this.cameraDefaults,
    };
    this.simTime = 0;
    this.properTime = 0;
    this.azimuth = 0;
    this.precAngle = 0;
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.mode = b.mode;
      this.orbitRadius = b.orbitRadius;
      this.simTime = b.simTime;
      this.properTime = b.properTime;
      this.azimuth = b.azimuth;
      this.precAngle = b.precAngle;
      this.zamoFov = b.zamoFov;
      this.cameraDefaults = b.cameraDefaults;
    }
    this.post?.releaseOffline();
    this.resetMotion();
  }

  captureCameraSnapshot(ctx: EngineContext): CameraKeyframe {
    const rig = ctx.cameraRig;
    const k: CameraKeyframe = {
      timeSec: 0,
      view: this.mode,
      distance: rig.distance,
      yaw: rig.yaw,
      pitch: rig.pitch,
      target: [rig.target[0], rig.target[1], rig.target[2]],
      fovDeg: this.mode === 'zamo' ? this.zamoFov : rig.distance,
    };
    if (this.observer) k.position = [...this.observer.pos];
    if (this.mode === 'prograde') k.orbitRadius = this.orbitRadius;
    return k;
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験で記録したキーフレームは無視する
    if (f.view !== 'zamo' && f.view !== 'prograde') return;
    if (f.view !== this.mode) this.setMode(ctx, f.view);
    if (f.view === 'prograde' && f.orbitRadius !== undefined) this.orbitRadius = clampOrbitRadius(this.spin, f.orbitRadius);
    const rig = ctx.cameraRig;
    if (f.view === 'zamo' && f.fovDeg !== undefined) this.zamoFov = Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, f.fovDeg));
    if (f.view === 'zamo' && f.target) rig.target = [...f.target];
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（bh-showcase と同じ手順） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || !this.observer) throw new Error('kerr-bh: not ready for offline rendering');
    const renderer = ctx.renderer;
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality('ultra');
    post.setSize(o.width, o.height);
    this.configurePost(post);
    rt.uniforms.uEncodeLdr.value = post.encodeLdr ? 1 : 0;
    const { width: W, height: H } = o;
    const strips = stripTiles(H, OFFLINE_STRIP_ROWS);
    const jitter = rt.uniforms.uJitterNdc.value as THREE.Vector2;
    this.applyObserver(this.observer, W / Math.max(H, 1), H);

    post.beginOfflineFrame();
    for (let s = 0; s < o.samplesPerFrame; s++) {
      o.throwIfCancelled();
      const [jx, jy] = offlineSampleJitter(s);
      rt.uniforms.uFrame.value = offlineFrameSeed(o.seedOffset, o.frameIndex, o.samplesPerFrame, s);
      jitter.set((2 * jx) / W, (2 * jy) / H);
      for (const strip of strips) {
        rt.renderRegion(renderer, post.sceneTarget, { x: 0, y: 0, width: W, height: H }, { x: 0, y: strip.y, width: W, height: strip.height });
        await o.yieldToBrowser();
        o.throwIfCancelled();
      }
      post.accumulateSample(renderer, s);
    }
    post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
  }

  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const v = frame.values;
    const items: CaptureSubtitleData['items'] = [];
    const push = (key: string, value: TelemetryValue | undefined) => {
      if (value !== undefined) items.push({ key, value });
    };
    push('spin', v.kerrSpin);
    push('radiusM', v.observerRadiusM);
    push('clockRate', v.clockRate);
    push('coordTime', v.coordTimeS);
    push('properTime', v.properTimeS);
    push('mass', v.blackHoleMassSolar);
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  telemetry(): TelemetryFrame {
    const chi = this.spin;
    const massSolar = MASS_SOLAR[this.mass];
    const rgKm = gravitationalRadiusKm(massSolar);
    const tUnit = gravitationalTimeSeconds(massSolar);
    const values: Record<string, TelemetryValue> = {
      observerKind: `@kerrBh.observers.${this.mode}`,
      blackHoleMassSolar: massSolar,
      kerrSpin: chi,
      horizonRadiusM: horizonRadius(chi),
      horizonRadiusKm: horizonRadius(chi) * rgKm,
      iscoRadiusM: iscoRadius(chi),
      iscoRadiusKm: iscoRadius(chi) * rgKm,
    };
    const obs = this.observer;
    if (obs) {
      const r = kerrSchildRadius(obs.pos, chi);
      const omega = frameDraggingOmega(r, boyerLindquistTheta(obs.pos, chi), chi);
      values.observerRadiusM = r;
      values.observerRadiusKm = r * rgKm;
      values.clockRate = 1 / obs.tetrad.u[0];
      values.frameDragOmegaM = omega;
      values.frameDragOmegaSI = omega / tUnit;
      if (this.mode === 'prograde') {
        // ZAMO に対する速さ：γ = −g(u, u_ZAMO)
        const gamma = -kerrMetricDot(obs.pos, chi, obs.tetrad.u, kerrZamoTetrad(obs.pos, chi).u);
        values.localBetaZamo = Math.sqrt(Math.max(0, 1 - 1 / (gamma * gamma)));
        values.orbitPeriodS = ((2 * Math.PI) / circularOrbitOmega(r, chi)) * tUnit;
      }
      const ph = kerrPhotonFromTetrad(chi, obs.pos, obs.tetrad, obs.fwd);
      values.gForward = ph.E > 0 ? ph.gObs : '@bhShowcase.noSkyLight';
    }
    values.jetRelativePower = this.jetEnabled ? jetPowerScale(chi) : 0;
    values.radiativeEfficiency = radiativeEfficiency(chi);
    if (this.tiltDeg > 0 && chi > 0) {
      values.precessionPeriodS = ((2 * Math.PI) / lenseThirringPrecessionRate(PRECESSION_RADIUS, chi)) * tUnit;
    }
    if (this.diskEnabled) {
      values.diskDisplayTempK = DISK_DISPLAY_TEMP;
      values.diskPeakTempPhysK = this.cached().peakTempK;
    }
    values.coordTimeS = this.simTime * tUnit;
    values.properTimeS = this.properTime * tUnit;
    values.timeScale = SIM_SPEED[this.mode] * tUnit;
    const coordS = this.simTime * tUnit;
    const localTauS = this.properTime * tUnit;
    const obsRadiusM = obs ? kerrSchildRadius(obs.pos, chi) : Number.NaN;
    const watchRate = obs ? 1 / obs.tetrad.u[0] : Number.NaN;
    return {
      values,
      badges: this.currentBadges(),
      state: {
        view: this.mode,
        spin: chi,
        tiltDeg: this.tiltDeg,
        orbitRadius: this.orbitRadius,
        jet: this.jetEnabled,
        disk: this.diskEnabled,
        mass: this.mass,
        band: this.band,
        toneMapping: this.toneMapping,
        preset: this.preset ?? '',
        floatTargets: this.post?.supportsFloat ?? true,
        watchCoordS: coordS,
        watchLocalTauS: localTauS,
        watchLagS: localTauS - coordS,
        watchRate,
        watchRateMinus1: Number.isFinite(watchRate) ? watchRate - 1 : Number.NaN,
        watchSeenDistantS: Number.NaN,
        watchSeenDistantRate: Number.NaN,
        watchMode: this.mode,
        watchInsideHorizon: false,
        watchRadiusRs: obsRadiusM / 2,
        watchStrong: true,
        watchScaleS: Math.abs(coordS),
      },
    };
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [];
    const add = (badge: BadgeEntry['badge'], ...keys: string[]) => {
      for (const k of keys) list.push({ elementKey: `badges.${k}`, badge });
    };
    add('ESTABLISHED', 'kerrGeodesics', 'kerrTimeDilation', 'frameDragging', 'aberrationDoppler', 'lightTravelDelay');
    if (this.diskEnabled) add('ESTABLISHED', 'kerrPageThorne', 'kerrDiskRotation');
    add('APPROXIMATION', 'pastHorizonDark');
    if (this.diskEnabled) {
      add('APPROXIMATION', 'diskRadiativeTransfer');
      if (this.tiltDeg > 0) add('APPROXIMATION', 'diskPrecession');
      if (this.band === 'h-alpha') add('APPROXIMATION', 'hAlphaLine');
      else if (this.band !== 'visible') add('APPROXIMATION', 'bandThermalPT');
    }
    const jet = this.jetEnabled && this.spin > 0;
    if (jet) add('APPROXIMATION', 'jetModel');
    add(this.toneMapping === 'scientific' ? 'APPROXIMATION' : 'ILLUSTRATIVE', this.toneMapping === 'scientific' ? 'toneMapScientific' : 'toneMapCinematic');
    if (this.diskEnabled) {
      add('ILLUSTRATIVE', 'diskTurbulence');
      if (this.band === 'visible') add('ILLUSTRATIVE', 'kerrDiskDisplayTemperature');
    }
    if (jet) add('ILLUSTRATIVE', 'jetAppearance');
    add('ILLUSTRATIVE', 'kerrPlayback', 'milkyWay', 'proceduralStars');
    if (this.band !== 'visible') add('ILLUSTRATIVE', 'falseColor');
    return list;
  }

  dispose(): void {
    this.raytracer?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raytracer = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }
}

export default function createKerrBh(): ExperimentModule {
  return new KerrBhExperiment();
}
