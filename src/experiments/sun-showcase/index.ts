import * as THREE from 'three';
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
  generatePhotonWalk,
  solarPhotonDiffusionYears,
  sunLightCrossingSeconds,
  type PhotonWalk,
} from '../../physics/photonRandomWalk';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import {
  SOLAR_EFFECTIVE_TEMP_K,
  SOLAR_LUMINOSITY_W,
  SOLAR_RADIUS_KM,
  sampleSolarInterior,
  solarLimbDarkening,
} from '../../physics/solarModel';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineFrameSeed, offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import { EYE_HEIGHT, horizonAngle } from '../../render/sun/sunLayout';
import { SunScene } from '../../render/sun/sunScene';
import {
  INTERIOR_DISTANCE_RANGE,
  OVERVIEW_DISTANCE_RANGE,
  PROBE_RANGE,
  SUN_FOV_RANGE,
  SUN_PRESET_IDS,
  SUN_VIEWS,
  clampProbeRadius,
  sunPresetById,
  sunPresetToConfig,
  type SunPresetId,
  type SunViewMode,
} from './params';

/**
 * Phase 2 / Milestone 2B：太陽（恒星）看板シーン（SPEC §11）。
 *
 * 単位系：長さは R_sun = 695,700 km、物理量は SI。再生時刻は「表示秒」（現象の実時間より大幅に速い演出）。
 * 座標系：俯瞰・断面は太陽中心原点（+y 自転軸）。光球視点は足元原点（太陽中心 (0, −1, 0)、render/sun/sunLayout.ts）。
 * 出典：Bahcall, Serenelli & Basu 2005 (BS05(OP))、Christensen-Dalsgaard et al. 1996 (Model S)、
 *       Neckel & Labs 1994 / Cox 2000（周縁減光）。
 *
 * UI コマンド（type 'experiment'）：preset, view, band, toneMapping, spots, corona, probeRadius, walkRestart
 */

/** 俯瞰・断面の視野角 [deg]（縦長の画面では水平方向がこの値になるよう広げる） */
const ORBIT_FOV_DEG = 40;
/** 模様の自転の角速度 [rad/表示秒]（演出） */
const ROTATION_RATE = 0.008;
const WALK_BASE_SEED = 1905;
/** 表示用の歩幅 [R_sun]（実際の平均自由行程の約 10¹¹〜10¹² 倍の誇張） */
export const WALK_STEP_R = 0.05;
const WALK_MAX_STEPS = 6000;
const WALK_STEPS_PER_SEC = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;

interface SunQuality {
  spicules: number;
  prominenceSteps: number;
}
const QUALITY: Record<QualityPreset, SunQuality> = {
  low: { spicules: 3000, prominenceSteps: 28 },
  medium: { spicules: 3500, prominenceSteps: 40 },
  high: { spicules: 4500, prominenceSteps: 56 },
  ultra: { spicules: 5000, prominenceSteps: 80 },
};
const OFFLINE_QUALITY: SunQuality = { spicules: 5000, prominenceSteps: 112 };

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 0.8, 'h-alpha': 1.05, uv: 1.0, xray: 1.0, ir: 0.9 };

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
}
const CAMERA_DEFAULTS: Record<SunViewMode, CameraDefaults> = {
  overview: { distance: OVERVIEW_DISTANCE_RANGE.default, elevationDeg: 8, yawDeg: 0 },
  photosphere: { distance: SUN_FOV_RANGE.default, elevationDeg: 4, yawDeg: 0 },
  interior: { distance: INTERIOR_DISTANCE_RANGE.default, elevationDeg: 32, yawDeg: 42 },
};
const DISTANCE_LIMITS: Record<SunViewMode, { min: number; max: number }> = {
  overview: OVERVIEW_DISTANCE_RANGE,
  photosphere: SUN_FOV_RANGE,
  interior: INTERIOR_DISTANCE_RANGE,
};

class SunShowcaseExperiment implements ExperimentModule {
  readonly id = 'sun-showcase';
  readonly titleKey = 'experiments.sunShowcase.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.solarLimbVisible', badge: 'OBSERVED' },
    { elementKey: 'badges.solarInteriorModel', badge: 'ESTABLISHED' },
    { elementKey: 'badges.solarProminenceModel', badge: 'APPROXIMATION' },
    { elementKey: 'badges.solarGranulation', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'R_sun' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: SOLAR_RADIUS_KM,
    descriptionKey: 'experiments.sunShowcase.units',
  };

  private view: SunViewMode = 'overview';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private spots = true;
  private corona = true;
  private probeRadius: number = PROBE_RANGE.default;
  private preset: SunPresetId | null = null;
  private cameraDefaults: CameraDefaults = CAMERA_DEFAULTS.overview;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private sun: SunScene | null = null;
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.05, 200);

  private simTime = 0;
  private walkStart = 0;
  private walkRestarts = 0;
  private walk: PhotonWalk = generatePhotonWalk(WALK_BASE_SEED, WALK_MAX_STEPS, WALK_STEP_R);
  private readonly diffusionYears = solarPhotonDiffusionYears();
  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private realtimeBackup: {
    view: SunViewMode;
    simTime: number;
    walkStart: number;
    cameraDefaults: CameraDefaults;
  } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.sun = new SunScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    this.sun.setWalk(this.walk);
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映 */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    if (oneOf(SUN_VIEWS, c.view)) this.view = c.view;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (typeof c.spots === 'boolean') this.spots = c.spots;
    if (typeof c.corona === 'boolean') this.corona = c.corona;
    if (typeof c.probeRadius === 'number') this.probeRadius = clampProbeRadius(c.probeRadius);
    if (oneOf(SUN_PRESET_IDS, c.preset)) this.preset = c.preset;
    const d = CAMERA_DEFAULTS[this.view];
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(this.view === 'photosphere' ? c.fovDeg : c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    const limits = DISTANCE_LIMITS[this.view];
    rig.target = vec3(0, 0, 0);
    rig.setLimits(limits.min, limits.max);
    rig.distance = Math.min(limits.max, Math.max(limits.min, d.distance));
    rig.yaw = THREE.MathUtils.degToRad(d.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(d.elevationDeg);
    this.resetMotion();
  }

  private resetMotion(): void {
    this.hasPrev = false;
    this.motion = 0;
    this.post?.resetHistory();
  }

  private setView(ctx: EngineContext, view: SunViewMode): void {
    this.view = view;
    this.cameraDefaults = CAMERA_DEFAULTS[view];
    // 断面を開くたびに光子は中心から出発する
    if (view === 'interior') this.walkStart = this.simTime;
    this.activateCamera(ctx);
  }

  private restartWalk(restarts: number): void {
    this.walkRestarts = restarts;
    this.walk = generatePhotonWalk(WALK_BASE_SEED + restarts, WALK_MAX_STEPS, WALK_STEP_R);
    this.walkStart = this.simTime;
    this.sun?.setWalk(this.walk);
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
        const p = typeof v === 'string' ? sunPresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(sunPresetToConfig(p));
        this.restartWalk(0);
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (SUN_VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.setView(ctx, v as SunViewMode);
          this.preset = null;
        }
        return;
      case 'band':
        if (typeof v === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(v)) this.band = v as ObservationBand;
        break;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        break;
      case 'spots':
        if (typeof v === 'boolean') this.spots = v;
        break;
      case 'corona':
        if (typeof v === 'boolean') this.corona = v;
        break;
      case 'probeRadius':
        if (typeof v === 'number') this.probeRadius = clampProbeRadius(v);
        break;
      case 'walkRestart':
        this.restartWalk(this.walkRestarts + 1);
        break;
      default:
        return;
    }
    this.post?.resetHistory();
  }

  /** 内部の断面はモデル図で、どの波長でも直接は観測できないため、常に可視光の配色にする */
  private effectiveBand(): ObservationBand {
    return this.view === 'interior' ? 'visible' : this.band;
  }

  private walkHead(): number {
    return Math.min(this.walk.stepsTaken, Math.max(0, (this.simTime - this.walkStart) * WALK_STEPS_PER_SEC));
  }

  step(ctx: EngineContext, dt: number): void {
    const sun = this.sun;
    if (!sun) return;
    this.simTime += dt;
    const q = ctx.capture ? OFFLINE_QUALITY : QUALITY[ctx.quality];
    const band = this.effectiveBand();
    sun.setView(this.view);
    sun.setOptions({
      spots: this.spots,
      corona: this.corona,
      probe: this.probeRadius,
      spiculeCount: q.spicules,
      prominenceSteps: q.prominenceSteps,
      rotation: (this.simTime * ROTATION_RATE) % (2 * Math.PI),
    });
    sun.setWalkHead(this.walkHead());
    sun.shared.uTime.value = this.simTime;
    sun.shared.uBand.value = BAND_INDEX[band];
    sun.shared.uBandTheta.value = BAND_THETA[band];

    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    // TAA 用の動き量（ピクセル単位の視線変化）
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1);
      this.motion = Math.min(1, Math.max(0, ((angle + moved) / pixelAngle - 0.25) / 3));
    }
    this.prevQuat.copy(this.camera.quaternion);
    this.prevPos.copy(this.camera.position);
    this.hasPrev = true;
  }

  private pixelAngle(heightPx: number): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(heightPx, 1);
  }

  /** 実験専用のカメラをリグから組み立てる */
  private updateCamera(ctx: EngineContext, aspect: number): void {
    const rig = ctx.cameraRig;
    const cam = this.camera;
    cam.up.set(0, 1, 0);
    cam.aspect = aspect;
    if (this.view === 'photosphere') {
      cam.fov = rig.distance;
      cam.near = 2e-4;
      cam.position.set(0, EYE_HEIGHT, 0);
      const cp = Math.cos(rig.pitch);
      cam.lookAt(cp * Math.sin(rig.yaw), EYE_HEIGHT + Math.sin(rig.pitch), -cp * Math.cos(rig.yaw));
    } else {
      const half = Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV_DEG) / 2);
      cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, aspect)));
      cam.near = 0.05;
      cam.position.set(...rig.position());
      cam.lookAt(0, 0, 0);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  private configurePost(post: HdrPostPipeline): void {
    const band = this.effectiveBand();
    post.exposure = BAND_EXPOSURE[band];
    post.band = BAND_INDEX[band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.35;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = 0.25;
  }

  private bakeSky(renderer: THREE.WebGLRenderer): void {
    const band = this.effectiveBand();
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[band], BAND_THETA[band]);
  }

  render(ctx: EngineContext): void {
    const sun = this.sun;
    const post = this.post;
    if (!sun || !post) return;
    const w = Math.max(1, ctx.drawingBufferWidth);
    const h = Math.max(1, ctx.drawingBufferHeight);
    this.bakeSky(ctx.renderer);
    post.setQuality(ctx.quality);
    post.setSize(w, h);
    const j = post.beginFrame();
    this.configurePost(post);
    this.updateCamera(ctx, w / h);
    sun.shared.uFrame.value = post.frame;
    sun.pixelAngle.value = this.pixelAngle(h);
    // TAA のサブピクセルジッタを投影行列に入れる（NDC → ピクセル）
    this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
    const target = post.sceneTarget;
    target.scissorTest = false;
    ctx.renderer.setRenderTarget(target);
    ctx.renderer.clear(true, true, false);
    ctx.renderer.render(sun.scene, this.camera);
    this.camera.clearViewOffset();
    post.render(ctx.renderer, this.motion);
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（Milestone 1C）──────────────────────────────────

  beginCapture(): void {
    this.realtimeBackup = {
      view: this.view,
      simTime: this.simTime,
      walkStart: this.walkStart,
      cameraDefaults: this.cameraDefaults,
    };
    this.simTime = 0;
    this.walkStart = 0;
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.view = b.view;
      this.simTime = b.simTime;
      this.walkStart = b.walkStart;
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
      fovDeg: this.view === 'photosphere' ? rig.distance : ORBIT_FOV_DEG,
    };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験の視点で記録したキーフレームは無視する
    if (!(SUN_VIEWS as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) this.setView(ctx, f.view as SunViewMode);
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const sun = this.sun;
    const post = this.post;
    if (!sun || !post) throw new Error('sun-showcase: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.bakeSky(renderer);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post);
    this.updateCamera(ctx, W / Math.max(H, 1));
    sun.pixelAngle.value = this.pixelAngle(H);
    const target = post.sceneTarget;
    const strips = stripTiles(H, OFFLINE_STRIP_ROWS);

    post.beginOfflineFrame();
    try {
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
        sun.shared.uFrame.value = offlineFrameSeed(o.seedOffset, o.frameIndex, o.samplesPerFrame, s);
        this.camera.setViewOffset(W, H, jx, jy, W, H);
        target.scissorTest = false;
        renderer.setRenderTarget(target);
        renderer.clear(true, true, false);
        for (const strip of strips) {
          target.scissor.set(0, strip.y, W, strip.height);
          target.scissorTest = true;
          renderer.setRenderTarget(target);
          renderer.render(sun.scene, this.camera);
          await o.yieldToBrowser();
          o.throwIfCancelled();
        }
        target.scissorTest = false;
        post.accumulateSample(renderer, s);
      }
    } finally {
      target.scissorTest = false;
      this.camera.clearViewOffset();
    }
    post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
  }

  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const items: CaptureSubtitleData['items'] = [{ key: 'sunTime', value: this.simTime.toFixed(2) }];
    if (this.view === 'interior') {
      const v = frame.values;
      items.push(
        { key: 'sunProbeRadius', value: v.sunProbeRadius },
        { key: 'sunProbeTemp', value: v.sunProbeTempK },
        { key: 'sunWalkSteps', value: v.sunWalkSteps },
      );
    } else {
      items.push(
        { key: 'sunBand', value: `@bhShowcase.bands.${this.band}` },
        { key: 'sunTeff', value: SOLAR_EFFECTIVE_TEMP_K },
      );
    }
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  telemetry(): TelemetryFrame {
    const values: Record<string, TelemetryValue> = {
      observerKind: `@sunShowcase.observers.${this.view}`,
      sunRadiusKm: SOLAR_RADIUS_KM,
      sunEffectiveTempK: SOLAR_EFFECTIVE_TEMP_K,
      sunLuminosityW: SOLAR_LUMINOSITY_W,
    };
    if (this.view === 'interior') {
      const s = sampleSolarInterior(this.probeRadius);
      values.sunProbeRadius = this.probeRadius;
      values.sunProbeDepthKm = (1 - this.probeRadius) * SOLAR_RADIUS_KM;
      values.sunProbeLayer = `@sunShowcase.layers.${s.layer}`;
      values.sunProbeTempK = s.tempK;
      values.sunProbeDensity = s.densityKgM3;
      values.sunProbePressure = s.pressurePa;
      values.sunProbeMass = s.enclosedMassSolar;
      values.sunProbeMeanFreePath = s.meanFreePathM;
      values.sunLightCrossingS = sunLightCrossingSeconds();
      values.sunDiffusionYears = this.diffusionYears;
      const head = Math.floor(this.walkHead());
      const p = this.walk.points;
      values.sunWalkSteps = head;
      values.sunWalkRadius = Math.hypot(p[3 * head], p[3 * head + 1], p[3 * head + 2]);
      values.sunWalkEscapeSteps = this.walk.escapedStep ?? '@sunShowcase.walkNotEscaped';
    } else {
      // X 線はコロナの放射で周縁増光になるため、光球の減光の値は出さない
      if (this.band !== 'xray') values.sunLimbIntensity = solarLimbDarkening(0.2, this.band);
      if (this.view === 'photosphere') {
        values.sunEyeAltitudeKm = EYE_HEIGHT * SOLAR_RADIUS_KM;
        values.sunHorizonDistanceKm = Math.sqrt((1 + EYE_HEIGHT) ** 2 - 1) * SOLAR_RADIUS_KM;
        values.sunHorizonDipDeg = THREE.MathUtils.radToDeg(horizonAngle(EYE_HEIGHT));
      }
    }
    return {
      values,
      badges: this.currentBadges(),
      state: {
        view: this.view,
        band: this.band,
        toneMapping: this.toneMapping,
        spots: this.spots,
        corona: this.corona,
        probeRadius: this.probeRadius,
        preset: this.preset ?? '',
        floatTargets: this.post?.supportsFloat ?? true,
      },
    };
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [];
    const add = (badge: BadgeEntry['badge'], ...keys: string[]) => {
      for (const k of keys) list.push({ elementKey: `badges.${k}`, badge });
    };
    const band = this.effectiveBand();
    const tone = this.toneMapping === 'scientific' ? 'toneMapScientific' : 'toneMapCinematic';
    if (this.view === 'interior') {
      add('OBSERVED', 'solarHelioseismology');
      add('ESTABLISHED', 'solarInteriorModel', 'solarPhotonDiffusion');
      add('APPROXIMATION', 'solarTableRounded');
      add('ILLUSTRATIVE', 'solarInteriorColors', 'solarWalkExaggerated', 'solarGranulation');
    } else {
      if (band === 'visible') {
        add('OBSERVED', 'solarLimbVisible');
        add('ESTABLISHED', 'solarBlackbody');
        add('APPROXIMATION', 'solarBandContrast');
      } else if (band !== 'xray') {
        add('APPROXIMATION', 'solarLimbBands');
      }
      if (this.view === 'photosphere') {
        add('APPROXIMATION', 'solarProminenceModel');
        add('ILLUSTRATIVE', 'solarProminenceShape', 'solarSpicules', 'solarObserver');
      } else if (this.corona) {
        add('ILLUSTRATIVE', 'solarCorona');
      }
      if (band === 'visible' || band === 'ir') add('ILLUSTRATIVE', 'solarGranulation');
      else add('ILLUSTRATIVE', 'solarBandAppearance', 'falseColor');
    }
    if (this.spots) add('ILLUSTRATIVE', 'solarSpots');
    add(this.toneMapping === 'scientific' ? 'APPROXIMATION' : 'ILLUSTRATIVE', tone);
    add('ILLUSTRATIVE', 'solarPlayback', 'milkyWay', 'proceduralStars');
    return list;
  }

  dispose(): void {
    this.sun?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.sun = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }
}

export default function createSunShowcase(): ExperimentModule {
  return new SunShowcaseExperiment();
}
