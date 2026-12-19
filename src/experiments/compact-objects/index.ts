import * as THREE from 'three';
import { PulsarAudio } from '../../audio/pulsarAudio';
import type { CameraKeyframe } from '../../core/cameraPath';
import { vec3 } from '../../core/floatingOrigin';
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
  BROWN_DWARF,
  CHANDRASEKHAR_LIMIT_SOLAR,
  GAS_GIANT,
  RING_INNER_RP,
  RING_OUTER_RP,
  WHITE_DWARF,
  brownDwarfProperties,
  gasGiantProperties,
  keplerPeriodSeconds,
  whiteDwarfProperties,
} from '../../physics/compactCatalog';
import {
  apparentRadiusKm,
  compactness,
  displaySpinHz,
  equatorialSurfaceSpeed,
  maxVisibleAngle,
  pulsarBeamFlux,
  surfaceRedshift,
  visibleSurfaceFraction,
} from '../../physics/neutronStar';
import { photonTemperatureFromKeV, photonTemperatureK, schwarzschildRadiusKm, staticTetrad } from '../../physics/schwarzschild';
import { CompactScene, GAS_GIANT_TIME_SCALE } from '../../render/compact/compactScene';
import { RING_PARTICLE_COUNT } from '../../render/compact/ringLayout';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineFrameSeed, offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { NeutronStarRaytracer } from '../../render/raytracer/neutronStarRaytracer';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import {
  COMPACT_BODIES,
  COMPACT_PRESETS,
  COMPACT_PRESET_IDS,
  DISTANCE_RANGES,
  MAGNETIC_TILT_RANGE,
  NS_MASS_RANGE,
  NS_RADIUS_RANGE,
  SPIN_RANGE,
  VOLUME_RANGE,
  clampTo,
  compactPresetById,
  compactPresetToConfig,
  type CompactBodyId,
  type CompactPresetId,
  BEAM_HALF_ANGLE,
  BEAM_LENGTH_RADII,
} from './params';

/**
 * Phase 2 / Milestone 2C：コンパクト天体とガス惑星（SPEC §11）。
 *
 * 単位系：物理量は SI（テレメトリは km・K・Hz）。描画の長さは天体の半径 = 1（中性子星のレイトレーサー内部は R_s = 1）。
 * 座標系：天体中心が原点、+y が自転軸。パルサーの磁軸は src/physics/neutronStar.ts pulsarMagneticAxis。
 * 時間：中性子星の自転は点滅の安全のためスロー再生（displaySpinHz, WCAG 2.3.1）。ドップラーは実際の自転数で計算する。
 * 出典：物理モジュール（src/physics/neutronStar.ts, compactCatalog.ts）の冒頭を参照。
 *
 * 音：既定は OFF。'audio' コマンド（ユーザー操作）でだけ ON になり、天体の切替・プリセット適用・撮影・破棄で OFF に戻る。
 *
 * UI コマンド（type 'experiment'）：preset, view, nsMass, nsRadiusKm, spinHz, magneticTiltDeg, grid, audio, volume,
 *   earthCompare, ringParticles, band, toneMapping
 */

/** 軌道カメラの縦の視野角 [deg]（縦長の画面では水平方向がこの値になるよう広げる） */
const ORBIT_FOV_DEG = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_RAY_STRIP_ROWS = 120;
const OFFLINE_RASTER_STRIP_ROWS = 180;

interface RayQuality {
  maxSteps: number;
  stepScale: number;
}
const RAY_QUALITY: Record<QualityPreset, RayQuality> = {
  low: { maxSteps: 200, stepScale: 0.09 },
  medium: { maxSteps: 260, stepScale: 0.07 },
  high: { maxSteps: 340, stepScale: 0.05 },
  ultra: { maxSteps: 450, stepScale: 0.035 },
};
const OFFLINE_RAY_QUALITY: RayQuality = { maxSteps: 700, stepScale: 0.025 };

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 0.9, 'h-alpha': 1.0, uv: 1.0, xray: 1.0, ir: 0.95 };

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
}

/** 天体ごとの既定カメラ（その天体のプリセットの値） */
function bodyCamera(view: CompactBodyId): CameraDefaults {
  const p = COMPACT_PRESETS.find((x) => x.params.view === view)?.params;
  return {
    distance: p?.cameraDistance ?? DISTANCE_RANGES[view].default,
    elevationDeg: p?.elevationDeg ?? 10,
    yawDeg: p?.yawDeg ?? 0,
  };
}

const WD = whiteDwarfProperties();
const BD = brownDwarfProperties();
const GG = gasGiantProperties();

class CompactObjectsExperiment implements ExperimentModule {
  readonly id = 'compact-objects';
  readonly titleKey = 'experiments.compactObjects.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.nsPulsarObserved', badge: 'OBSERVED' },
    { elementKey: 'badges.nsLensing', badge: 'ESTABLISHED' },
    { elementKey: 'badges.nsSpacetimeApprox', badge: 'APPROXIMATION' },
    { elementKey: 'badges.nsCrust', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'km' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: 1,
    descriptionKey: 'experiments.compactObjects.units',
  };

  private view: CompactBodyId = 'neutron_star';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private nsMass: number = NS_MASS_RANGE.default;
  private nsRadiusKm: number = NS_RADIUS_RANGE.default;
  private spinHz: number = SPIN_RANGE.default;
  private magneticTiltDeg: number = MAGNETIC_TILT_RANGE.default;
  private grid = true;
  private earthCompare = true;
  private ringParticles = true;
  private volume: number = VOLUME_RANGE.default;
  private preset: CompactPresetId | null = null;
  private cameraDefaults: CameraDefaults = bodyCamera('neutron_star');

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: CompactScene | null = null;
  private raytracer: NeutronStarRaytracer | null = null;
  private readonly audio = new PulsarAudio();
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.05, 200);

  private simTime = 0;
  private phase = 0;
  private flux = 0;
  private nsCoordS = 0;
  private nsLagS = 0;
  private nsRate = 1;
  private nsRateMinus1 = 0;
  private nsRadiusRs = Number.NaN;
  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private visibility = { u: -1, psiMax: 0, fraction: 0 };
  private realtimeBackup: {
    view: CompactBodyId;
    simTime: number;
    phase: number;
    nsCoordS: number;
    nsLagS: number;
    cameraDefaults: CameraDefaults;
  } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raster = new CompactScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    this.raytracer = new NeutronStarRaytracer(this.noise, this.bbLut);
    const u = this.raytracer.uniforms;
    u.uSkyCube.value = this.skyCube.texture;
    u.uSkyCubeLdr.value = this.skyCube.encodeLdr ? 1 : 0;
    u.uEncodeLdr.value = this.post.encodeLdr ? 1 : 0;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映。音の ON/OFF は読まない */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    const num = (v: unknown, current: number, range: { min: number; max: number; default: number }) =>
      typeof v === 'number' && Number.isFinite(v) ? clampTo(range, v) : current;
    if (oneOf(COMPACT_BODIES, c.view)) this.view = c.view;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    this.nsMass = num(c.nsMass, this.nsMass, NS_MASS_RANGE);
    this.nsRadiusKm = num(c.nsRadiusKm, this.nsRadiusKm, NS_RADIUS_RANGE);
    this.spinHz = num(c.spinHz, this.spinHz, SPIN_RANGE);
    this.magneticTiltDeg = num(c.magneticTiltDeg, this.magneticTiltDeg, MAGNETIC_TILT_RANGE);
    this.volume = num(c.volume, this.volume, VOLUME_RANGE);
    if (typeof c.grid === 'boolean') this.grid = c.grid;
    if (typeof c.earthCompare === 'boolean') this.earthCompare = c.earthCompare;
    if (typeof c.ringParticles === 'boolean') this.ringParticles = c.ringParticles;
    if (oneOf(COMPACT_PRESET_IDS, c.preset)) this.preset = c.preset;
    const d = bodyCamera(this.view);
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    const limits = DISTANCE_RANGES[this.view];
    rig.target = vec3(0, 0, 0);
    rig.setLimits(limits.min, limits.max);
    rig.distance = clampTo(limits, d.distance);
    rig.yaw = THREE.MathUtils.degToRad(d.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(d.elevationDeg);
    this.resetMotion();
  }

  private resetMotion(): void {
    this.hasPrev = false;
    this.motion = 0;
    this.post?.resetHistory();
  }

  private setView(ctx: EngineContext, view: CompactBodyId): void {
    this.audio.setEnabled(false);
    this.view = view;
    this.nsCoordS = 0;
    this.nsLagS = 0;
    this.cameraDefaults = bodyCamera(view);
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
        const p = typeof v === 'string' ? compactPresetById(v) : undefined;
        if (!p) return;
        this.audio.setEnabled(false);
        this.applyConfig(compactPresetToConfig(p));
        this.phase = 0;
        this.nsCoordS = 0;
        this.nsLagS = 0;
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (COMPACT_BODIES as readonly string[]).includes(v) && v !== this.view) {
          this.setView(ctx, v as CompactBodyId);
          this.preset = null;
        }
        return;
      case 'audio':
        if (typeof v === 'boolean') this.audio.setEnabled(v && this.view === 'neutron_star' && !ctx.capture);
        return;
      case 'volume':
        if (typeof v === 'number') this.volume = clampTo(VOLUME_RANGE, v);
        return;
      case 'nsMass':
        if (typeof v === 'number') this.nsMass = clampTo(NS_MASS_RANGE, v);
        break;
      case 'nsRadiusKm':
        if (typeof v === 'number') this.nsRadiusKm = clampTo(NS_RADIUS_RANGE, v);
        break;
      case 'spinHz':
        if (typeof v === 'number') this.spinHz = clampTo(SPIN_RANGE, v);
        break;
      case 'magneticTiltDeg':
        if (typeof v === 'number') this.magneticTiltDeg = clampTo(MAGNETIC_TILT_RANGE, v);
        break;
      case 'grid':
        if (typeof v === 'boolean') this.grid = v;
        break;
      case 'earthCompare':
        if (typeof v === 'boolean') this.earthCompare = v;
        break;
      case 'ringParticles':
        if (typeof v === 'boolean') this.ringParticles = v;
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

  step(ctx: EngineContext, dt: number): void {
    this.simTime += dt;
    let spun = 0;
    if (this.view === 'neutron_star') {
      spun = 2 * Math.PI * displaySpinHz(this.spinHz) * dt;
      this.phase = (this.phase + spun) % (2 * Math.PI);
      // 観測者の方位を基準にした自転位相と仰角（光線の曲がりと到達時間差は無視した灯台モデル）
      const [x, y, z] = ctx.cameraRig.position();
      const elevation = Math.asin(THREE.MathUtils.clamp(y / Math.max(Math.hypot(x, y, z), 1e-9), -1, 1));
      this.flux = pulsarBeamFlux(
        this.phase - Math.atan2(x, z),
        elevation,
        THREE.MathUtils.degToRad(this.magneticTiltDeg),
        BEAM_HALF_ANGLE,
      );
      // 停止中（dt = 0）は鳴らさない
      if (!ctx.capture) this.audio.update(dt > 0 ? this.flux : 0, this.volume);
      const compact = compactness(this.nsMass, this.nsRadiusKm);
      const starRadius = 1 / compact;
      const rRs = Math.hypot(x, y, z) * starRadius;
      const rate = rRs > 1 ? Math.sqrt(1 - 1 / rRs) : Number.NaN;
      const rateMinus1 = Number.isFinite(rate) ? -1 / (rRs * (1 + rate)) : Number.NaN;
      this.nsRadiusRs = rRs;
      this.nsRate = rate;
      this.nsRateMinus1 = rateMinus1;
      if (dt > 0) {
        this.nsCoordS += dt;
        if (Number.isFinite(rateMinus1)) this.nsLagS += dt * rateMinus1;
      }
    }

    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    // TAA 用の動き量（ピクセル単位の視線変化＋中性子星の表面の回転）
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1);
      const surface = spun / Math.max(this.camera.position.length(), 1);
      this.motion = Math.min(1, Math.max(0, ((angle + moved + surface) / pixelAngle - 0.25) / 3));
    }
    this.prevQuat.copy(this.camera.quaternion);
    this.prevPos.copy(this.camera.position);
    this.hasPrev = true;
  }

  private pixelAngle(heightPx: number): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(heightPx, 1);
  }

  private updateCamera(ctx: EngineContext, aspect: number): void {
    const cam = this.camera;
    const half = Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV_DEG) / 2);
    cam.aspect = aspect;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, aspect)));
    cam.up.set(0, 1, 0);
    cam.position.set(...ctx.cameraRig.position());
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  private configurePost(post: HdrPostPipeline): void {
    post.exposure = BAND_EXPOSURE[this.band];
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = this.view === 'gas_giant' ? 0.15 : 0.35;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = 0.25;
  }

  private bakeSky(renderer: THREE.WebGLRenderer): void {
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
  }

  /** 中性子星レイトレーサーの uniform（updateCamera の後に呼ぶ） */
  private applyRayUniforms(rt: NeutronStarRaytracer, heightPx: number, q: RayQuality): void {
    const u = rt.uniforms;
    const compact = compactness(this.nsMass, this.nsRadiusKm);
    const starRadius = 1 / compact; // R / R_s
    const p = this.camera.position;
    const pos: [number, number, number] = [p.x * starRadius, p.y * starRadius, p.z * starRadius];
    const tetrad = staticTetrad(pos);
    const e = this.camera.matrixWorld.elements;
    (u.uCamRight.value as THREE.Vector3).set(e[0], e[1], e[2]);
    (u.uCamUp.value as THREE.Vector3).set(e[4], e[5], e[6]);
    (u.uCamForward.value as THREE.Vector3).set(-e[8], -e[9], -e[10]);
    u.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    u.uAspect.value = this.camera.aspect;
    u.uPixelAngle.value = this.pixelAngle(heightPx);
    (u.uObsPos.value as THREE.Vector3).set(...pos);
    (u.uObsU.value as THREE.Vector4).set(...tetrad.u);
    (u.uObsEx.value as THREE.Vector4).set(...tetrad.e[0]);
    (u.uObsEy.value as THREE.Vector4).set(...tetrad.e[1]);
    (u.uObsEz.value as THREE.Vector4).set(...tetrad.e[2]);
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    u.uEscapeRadius.value = Math.max(2 * Math.hypot(...pos), 60);
    u.uBand.value = BAND_INDEX[this.band];
    u.uBandTheta.value = BAND_THETA[this.band];
    u.uStarRadius.value = starRadius;
    u.uPhase.value = this.phase;
    u.uMagTilt.value = THREE.MathUtils.degToRad(this.magneticTiltDeg);
    u.uBeamHalfAngle.value = BEAM_HALF_ANGLE;
    u.uBeamLength.value = BEAM_LENGTH_RADII * starRadius;
    u.uBeamFlux.value = this.flux;
    u.uBetaEq.value = equatorialSurfaceSpeed(this.spinHz, this.nsRadiusKm, compact);
    u.uShowGrid.value = this.grid ? 1 : 0;
  }

  private applyRasterState(scene: CompactScene, view: Exclude<CompactBodyId, 'neutron_star'>, heightPx: number): void {
    scene.setView(view);
    scene.setOptions({ earthCompare: this.earthCompare, ringParticles: this.ringParticles });
    scene.shared.uTime.value = this.simTime;
    scene.shared.uBand.value = BAND_INDEX[this.band];
    scene.shared.uBandTheta.value = BAND_THETA[this.band];
    scene.pixelAngle.value = this.pixelAngle(heightPx);
  }

  render(ctx: EngineContext): void {
    const { post, raster, raytracer } = this;
    if (!post || !raster || !raytracer) return;
    const w = Math.max(1, ctx.drawingBufferWidth);
    const h = Math.max(1, ctx.drawingBufferHeight);
    this.bakeSky(ctx.renderer);
    post.setQuality(ctx.quality);
    post.setSize(w, h);
    const j = post.beginFrame();
    this.configurePost(post);
    this.updateCamera(ctx, w / h);
    const target = post.sceneTarget;
    target.scissorTest = false;
    if (this.view === 'neutron_star') {
      this.applyRayUniforms(raytracer, h, RAY_QUALITY[ctx.quality]);
      (raytracer.uniforms.uJitterNdc.value as THREE.Vector2).copy(j);
      raytracer.uniforms.uFrame.value = post.frame;
      raytracer.render(ctx.renderer, target);
    } else {
      this.applyRasterState(raster, this.view, h);
      // TAA のサブピクセルジッタを投影行列に入れる（NDC → ピクセル）
      this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
      ctx.renderer.setRenderTarget(target);
      ctx.renderer.clear(true, true, false);
      ctx.renderer.render(raster.scene, this.camera);
      this.camera.clearViewOffset();
    }
    post.render(ctx.renderer, this.motion);
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（Milestone 1C）──────────────────────────────────

  beginCapture(): void {
    this.audio.setEnabled(false);
    this.realtimeBackup = {
      view: this.view,
      simTime: this.simTime,
      phase: this.phase,
      nsCoordS: this.nsCoordS,
      nsLagS: this.nsLagS,
      cameraDefaults: this.cameraDefaults,
    };
    this.simTime = 0;
    this.phase = 0;
    this.nsCoordS = 0;
    this.nsLagS = 0;
    this.resetMotion();
  }

  endCapture(): void {
    this.audio.setEnabled(false);
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.view = b.view;
      this.simTime = b.simTime;
      this.phase = b.phase;
      this.nsCoordS = b.nsCoordS;
      this.nsLagS = b.nsLagS;
      this.cameraDefaults = b.cameraDefaults;
    }
    if (this.post) {
      this.post.sceneTarget.scissorTest = false;
      this.post.releaseOffline();
    }
    this.resetMotion();
  }

  captureCameraSnapshot(ctx: EngineContext): CameraKeyframe {
    const rig = ctx.cameraRig;
    return {
      timeSec: 0,
      view: this.view,
      distance: rig.distance,
      yaw: rig.yaw,
      pitch: rig.pitch,
      target: [0, 0, 0],
      fovDeg: ORBIT_FOV_DEG,
    };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験の視点で記録したキーフレームは無視する
    if (!(COMPACT_BODIES as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) this.setView(ctx, f.view as CompactBodyId);
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) ジッタ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster, raytracer } = this;
    if (!post || !raster || !raytracer) throw new Error('compact-objects: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.bakeSky(renderer);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post);
    this.updateCamera(ctx, W / Math.max(H, 1));
    const view = this.view;
    const target = post.sceneTarget;
    const strips = stripTiles(H, view === 'neutron_star' ? OFFLINE_RAY_STRIP_ROWS : OFFLINE_RASTER_STRIP_ROWS);
    if (view === 'neutron_star') this.applyRayUniforms(raytracer, H, OFFLINE_RAY_QUALITY);
    else this.applyRasterState(raster, view, H);

    post.beginOfflineFrame();
    try {
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
        if (view === 'neutron_star') {
          (raytracer.uniforms.uJitterNdc.value as THREE.Vector2).set((2 * jx) / W, (2 * jy) / H);
          raytracer.uniforms.uFrame.value = offlineFrameSeed(o.seedOffset, o.frameIndex, o.samplesPerFrame, s);
          for (const strip of strips) {
            raytracer.renderRegion(renderer, target, strip.y, strip.height);
            await o.yieldToBrowser();
            o.throwIfCancelled();
          }
        } else {
          this.camera.setViewOffset(W, H, jx, jy, W, H);
          target.scissorTest = false;
          renderer.setRenderTarget(target);
          renderer.clear(true, true, false);
          for (const strip of strips) {
            target.scissor.set(0, strip.y, W, strip.height);
            target.scissorTest = true;
            renderer.setRenderTarget(target);
            renderer.render(raster.scene, this.camera);
            await o.yieldToBrowser();
            o.throwIfCancelled();
          }
          target.scissorTest = false;
        }
        post.accumulateSample(renderer, s);
      }
    } finally {
      target.scissor.set(0, 0, W, H);
      target.scissorTest = false;
      this.camera.clearViewOffset();
    }
    post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
  }

  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const v = frame.values;
    const items: CaptureSubtitleData['items'] = [{ key: 'compactBody', value: `@compactObjects.bodies.${this.view}` }];
    if (this.view === 'neutron_star') {
      items.push(
        { key: 'nsApparentRadius', value: v.nsApparentRadiusKm },
        { key: 'nsVisibleFraction', value: v.nsVisiblePercent },
        { key: 'nsRedshift', value: v.nsRedshift },
        { key: 'nsFlux', value: v.nsBeamFlux },
      );
    } else if (this.view === 'gas_giant') {
      items.push({ key: 'ggRocheLimit', value: v.ggRocheRp }, { key: 'ggRingInnerPeriod', value: v.ggRingInnerPeriodH });
    } else {
      items.push({ key: 'bodyTemp', value: v.bodyTempK }, { key: 'bodyDensity', value: v.bodyDensity });
    }
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  private nsValues(): Record<string, TelemetryValue> {
    const u = compactness(this.nsMass, this.nsRadiusKm);
    if (u !== this.visibility.u) {
      this.visibility = { u, psiMax: maxVisibleAngle(u), fraction: visibleSurfaceFraction(u) };
    }
    const rApp = apparentRadiusKm(this.nsRadiusKm, u);
    const shown = displaySpinHz(this.spinHz);
    return {
      nsMassSolar: this.nsMass,
      nsRadiusKmValue: this.nsRadiusKm,
      nsSchwarzschildKm: schwarzschildRadiusKm(this.nsMass),
      nsCompactness: u,
      nsApparentRadiusKm: rApp,
      nsMagnification: rApp / this.nsRadiusKm,
      nsVisiblePercent: 100 * this.visibility.fraction,
      nsRedshift: surfaceRedshift(u),
      nsPsiMaxDeg: THREE.MathUtils.radToDeg(this.visibility.psiMax),
      nsSpinHz: this.spinHz,
      nsDisplaySpinHz: shown,
      nsSlowMotion: this.spinHz / shown,
      nsSurfaceSpeed: equatorialSurfaceSpeed(this.spinHz, this.nsRadiusKm, u),
      nsBeamFlux: this.flux,
      nsPhaseDeg: THREE.MathUtils.radToDeg(this.phase),
    };
  }

  private bodyValues(): Record<string, TelemetryValue> {
    switch (this.view) {
      case 'neutron_star':
        return this.nsValues();
      case 'white_dwarf':
        return {
          bodyMassSolar: WHITE_DWARF.massSolar,
          bodyRadiusKm: WHITE_DWARF.radiusKm,
          bodyTempK: WHITE_DWARF.tempK,
          bodyDensity: WD.densityKgM3,
          bodyGravity: WD.surfaceGravity,
          wdRedshift: WD.redshiftZ,
          wdRedshiftVelocity: WD.redshiftVelocityKmS,
          wdChandrasekhar: CHANDRASEKHAR_LIMIT_SOLAR,
          wdEarthRatio: WD.radiusEarth,
        };
      case 'brown_dwarf':
        return {
          bdMassJupiter: BROWN_DWARF.massJupiter,
          bdRadiusJupiter: BROWN_DWARF.radiusJupiter,
          bodyTempK: BROWN_DWARF.tempK,
          bodyDensity: BD.densityKgM3,
          bodyGravity: BD.surfaceGravity,
          bdRegime: `@compactObjects.regimes.${BD.regime}`,
        };
      case 'gas_giant':
        return {
          ggMassEarth: GAS_GIANT.massEarth,
          bodyRadiusKm: GAS_GIANT.equatorialRadiusKm,
          ggFlattening: GAS_GIANT.flattening,
          bodyDensity: GG.densityKgM3,
          ggRocheRp: GG.rocheLimitRp,
          ggRingInnerPeriodH: keplerPeriodSeconds(RING_INNER_RP * GAS_GIANT.equatorialRadiusKm, GG.gm) / 3600,
          ggRingOuterPeriodH: keplerPeriodSeconds(RING_OUTER_RP * GAS_GIANT.equatorialRadiusKm, GG.gm) / 3600,
          ggParticleCount: this.ringParticles ? RING_PARTICLE_COUNT : 0,
          ggTimeScale: GAS_GIANT_TIME_SCALE,
        };
    }
  }

  telemetry(): TelemetryFrame {
    return {
      values: { observerKind: `@compactObjects.observers.${this.view}`, ...this.bodyValues() },
      badges: this.currentBadges(),
      state: {
        view: this.view,
        nsMass: this.nsMass,
        nsRadiusKm: this.nsRadiusKm,
        spinHz: this.spinHz,
        magneticTiltDeg: this.magneticTiltDeg,
        grid: this.grid,
        audio: this.audio.enabled,
        volume: this.volume,
        earthCompare: this.earthCompare,
        ringParticles: this.ringParticles,
        band: this.band,
        toneMapping: this.toneMapping,
        preset: this.preset ?? '',
        floatTargets: this.post?.supportsFloat ?? true,
        ...(this.view === 'neutron_star'
          ? {
              watchCoordS: this.nsCoordS,
              watchLocalTauS: this.nsCoordS + this.nsLagS,
              watchLagS: this.nsLagS,
              watchRate: this.nsRate,
              watchRateMinus1: this.nsRateMinus1,
              watchSeenDistantS: this.nsCoordS,
              watchSeenDistantRate: this.nsRate > 0 ? 1 / this.nsRate : Number.NaN,
              watchMode: 'hover',
              watchInsideHorizon: false,
              watchRadiusRs: this.nsRadiusRs,
              watchStrong: true,
              watchScaleS: Math.abs(this.nsCoordS),
            }
          : {}),
      },
    };
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [];
    const add = (badge: BadgeEntry['badge'], ...keys: string[]) => {
      for (const k of keys) list.push({ elementKey: `badges.${k}`, badge });
    };
    switch (this.view) {
      case 'neutron_star':
        add('OBSERVED', 'nsPulsarObserved');
        add('ESTABLISHED', 'nsLensing', 'nsRedshift');
        add('APPROXIMATION', 'nsSpacetimeApprox', 'nsBeamModel');
        add('ILLUSTRATIVE', 'nsCrust', 'nsDisplayTemperature', 'nsBeamAppearance', 'nsPulseSound', 'nsSlowMotion');
        break;
      case 'white_dwarf':
        add('OBSERVED', 'wdSiriusB');
        add('ESTABLISHED', 'wdDegenerate');
        add('APPROXIMATION', 'wdLimb');
        add('ILLUSTRATIVE', 'wdTexture');
        if (this.earthCompare) add('ILLUSTRATIVE', 'wdEarthCompare');
        break;
      case 'brown_dwarf':
        add('ESTABLISHED', 'bdBurningLimits');
        add('APPROXIMATION', 'bdRepresentative');
        add('ILLUSTRATIVE', 'bdClouds', 'bdExposure');
        break;
      case 'gas_giant':
        add('OBSERVED', 'ggSaturnData', 'ggRingStructure');
        add('ESTABLISHED', 'ggKepler', 'ggRoche');
        add('APPROXIMATION', 'ggRingTransfer');
        add('ILLUSTRATIVE', 'ggAtmosphere', 'ggRingDetail', 'ggPlayback');
        break;
    }
    if (this.band !== 'visible') add('ILLUSTRATIVE', 'falseColor');
    if (this.toneMapping === 'scientific') add('APPROXIMATION', 'toneMapScientific');
    else add('ILLUSTRATIVE', 'toneMapCinematic');
    add('ILLUSTRATIVE', 'milkyWay', 'proceduralStars');
    return list;
  }

  dispose(): void {
    this.audio.dispose();
    this.raster?.dispose();
    this.raytracer?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raster = null;
    this.raytracer = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }
}

export default function createCompactObjects(): ExperimentModule {
  return new CompactObjectsExperiment();
}
