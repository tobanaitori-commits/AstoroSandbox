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
import { playbackDt, playbackIntent, playbackTimeTelemetry } from '../../core/timeControl';
import {
  CHELYABINSK,
  SL9,
  SL9_ROCHE_RJ,
  cometActivity,
  cometStateAtDistance,
  ionTailDirectionAberrated,
  sampleEntry,
  simulateEntry,
  sl9BreakupTimeSec,
  sl9Breaks,
  sl9ImpactTimeSec,
  sl9ParentState,
  sl9TidalStressPa,
  type EntryTrajectory,
} from '../../physics/cometImpact';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import { KM_PER_UNIT, buildDustSyndyneGrid, type SyndyneGrid } from '../../render/comet/cometLayout';
import { CometScene } from '../../render/comet/cometScene';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import {
  CH_ANGLE_RANGE,
  CH_STRENGTH_RANGE,
  COMET_PRESETS,
  COMET_PRESET_IDS,
  COMET_VIEWS,
  DISTANCE_RANGES,
  DUST_BETA_RANGE,
  SL9_STRENGTH_RANGE,
  SUN_DISTANCE_RANGE,
  clampTo,
  cometPresetById,
  cometPresetToConfig,
  type CometPresetId,
  type CometViewId,
  type NumberRange,
} from './params';
import { advanceScenario, initialScenario, type Scenario } from './scenario';

/**
 * Phase 3 / Milestone 3A：彗星・地球・潮汐分裂・大気突入（SPEC §11）。
 *
 * 単位系・座標系：物理は src/physics/cometImpact.ts、描画は src/render/comet/cometShaders.ts の冒頭を参照。
 * 時間：再生時計は scenario.ts（TimeController）。撮影中は dt = 1/fps だけで進むので再現できる。
 * 音はない。
 *
 * UI コマンド（type 'experiment'）：preset, view, play, replay, betaDust, sunDistanceAu, sl9StrengthPa, rocheGuide,
 *   entryAngleDeg, strengthMPa, autoTimeScale, band, toneMapping
 */

const ORBIT_FOV_DEG = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;
/** 大気突入の俯瞰カメラの仰角の下限 [rad]（地面の下に潜らない） */
const MIN_ENTRY_PITCH = 0.05;

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 1.0, 'h-alpha': 1.1, uv: 1.1, xray: 1.4, ir: 1.0 };

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
}

function viewCamera(view: CometViewId): CameraDefaults {
  const p = COMET_PRESETS.find((x) => x.params.view === view)?.params;
  return {
    distance: p?.cameraDistance ?? DISTANCE_RANGES[view].default,
    elevationDeg: p?.elevationDeg ?? 10,
    yawDeg: p?.yawDeg ?? 0,
  };
}

class CometShowcaseExperiment implements ExperimentModule {
  readonly id = 'comet-showcase';
  readonly titleKey = 'experiments.cometShowcase.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.sl9Observed', badge: 'OBSERVED' },
    { elementKey: 'badges.chObserved', badge: 'OBSERVED' },
    { elementKey: 'badges.sl9Tidal', badge: 'ESTABLISHED' },
    { elementKey: 'badges.cometBetaModel', badge: 'APPROXIMATION' },
    { elementKey: 'badges.cometAppearance', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'km' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: 1,
    descriptionKey: 'experiments.cometShowcase.units',
  };

  private view: CometViewId = 'earth_comet';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private betaDust = DUST_BETA_RANGE.default;
  private sunDistanceAu = SUN_DISTANCE_RANGE.default;
  private sl9StrengthPa = SL9_STRENGTH_RANGE.default;
  private rocheGuide = true;
  private entryAngleDeg = CH_ANGLE_RANGE.default;
  private strengthMPa = CH_STRENGTH_RANGE.default;
  private autoTimeScale = true;
  private playing = true;
  /** 一時停止中のコマ送りの要求（ADR 0019） */
  private stepRequested = false;
  private preset: CometPresetId | null = null;
  private cameraDefaults: CameraDefaults = viewCamera('earth_comet');

  private trajectory: EntryTrajectory = simulateEntry();
  private syndyne: SyndyneGrid = buildDustSyndyneGrid(SUN_DISTANCE_RANGE.default, DUST_BETA_RANGE.default);
  private scenario: Scenario = initialScenario('earth_comet', this.trajectory);
  private visualTime = 0;
  private flashGain = 1;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: CometScene | null = null;
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.05, 2000);

  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private realtimeBackup: {
    view: CometViewId;
    scenario: Scenario;
    visualTime: number;
    playing: boolean;
    cameraDefaults: CameraDefaults;
  } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raster = new CometScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    // 閃光への配慮（SPEC §2, WCAG 2.3.1）
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.flashGain = reduced ? 0.3 : 1;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.replay();
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映 */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    const num = (v: unknown, current: number, range: NumberRange) => (typeof v === 'number' && Number.isFinite(v) ? clampTo(range, v) : current);
    if (oneOf(COMET_VIEWS, c.view)) this.view = c.view;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    this.betaDust = num(c.betaDust, this.betaDust, DUST_BETA_RANGE);
    this.sunDistanceAu = num(c.sunDistanceAu, this.sunDistanceAu, SUN_DISTANCE_RANGE);
    this.sl9StrengthPa = num(c.sl9StrengthPa, this.sl9StrengthPa, SL9_STRENGTH_RANGE);
    this.entryAngleDeg = num(c.entryAngleDeg, this.entryAngleDeg, CH_ANGLE_RANGE);
    this.strengthMPa = num(c.strengthMPa, this.strengthMPa, CH_STRENGTH_RANGE);
    if (typeof c.rocheGuide === 'boolean') this.rocheGuide = c.rocheGuide;
    if (typeof c.autoTimeScale === 'boolean') this.autoTimeScale = c.autoTimeScale;
    if (oneOf(COMET_PRESET_IDS, c.preset)) this.preset = c.preset;
    const d = viewCamera(this.view);
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
    this.rebuildTrajectory();
    this.rebuildSyndyne();
  }

  private rebuildTrajectory(): void {
    const p = this.trajectory.params;
    const strength = this.strengthMPa * 1e6;
    if (p.entryAngleDeg === this.entryAngleDeg && p.tensileStrengthPa === strength) return;
    this.trajectory = simulateEntry({ entryAngleDeg: this.entryAngleDeg, tensileStrengthPa: strength });
  }

  private rebuildSyndyne(): void {
    this.syndyne = buildDustSyndyneGrid(this.sunDistanceAu, this.betaDust);
  }

  private replay(): void {
    this.scenario = initialScenario(this.view, this.trajectory);
    this.visualTime = 0;
    this.playing = true;
    this.post?.resetHistory();
  }

  private target(): [number, number, number] {
    return this.view === 'chelyabinsk' ? [0, this.trajectory.peakAltitudeKm / KM_PER_UNIT, 0] : [0, 0, 0];
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    const limits = DISTANCE_RANGES[this.view];
    rig.target = vec3(...this.target());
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

  private setView(ctx: EngineContext, view: CometViewId): void {
    this.view = view;
    this.cameraDefaults = viewCamera(view);
    this.replay();
    this.activateCamera(ctx);
  }

  /** 終わりまで進んだか（ADR 0019：このときの再生は最初から） */
  private playbackFinished(): boolean {
    return false;
  }

  /** 下の帯で止まって見えるか */
  private playbackPaused(): boolean {
    return !this.playing || this.playbackFinished();
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type === 'time') {
      // 下の帯（共通の時間制御）の操作を、この実験の再生の操作へ読み替える（ADR 0019）
      const intent = playbackIntent(command.action, this.playbackPaused(), this.playbackFinished());
      if (intent === 'step') this.stepRequested = true;
      else if (intent === 'replay') this.handleCommand(ctx, { type: 'experiment', name: 'replay' });
      else if (intent) this.handleCommand(ctx, { type: 'experiment', name: 'play', value: intent === 'play' });
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'preset': {
        const p = typeof v === 'string' ? cometPresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(cometPresetToConfig(p));
        this.replay();
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (COMET_VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.setView(ctx, v as CometViewId);
          this.preset = null;
        }
        return;
      case 'play':
        if (typeof v === 'boolean') this.playing = v;
        return;
      case 'replay':
        this.replay();
        return;
      case 'betaDust':
        if (typeof v !== 'number') return;
        this.betaDust = clampTo(DUST_BETA_RANGE, v);
        this.rebuildSyndyne();
        break;
      case 'sunDistanceAu':
        if (typeof v !== 'number') return;
        this.sunDistanceAu = clampTo(SUN_DISTANCE_RANGE, v);
        this.rebuildSyndyne();
        break;
      case 'sl9StrengthPa':
        if (typeof v !== 'number') return;
        this.sl9StrengthPa = clampTo(SL9_STRENGTH_RANGE, v);
        this.replay();
        break;
      case 'entryAngleDeg':
      case 'strengthMPa':
        if (typeof v !== 'number') return;
        if (command.name === 'entryAngleDeg') this.entryAngleDeg = clampTo(CH_ANGLE_RANGE, v);
        else this.strengthMPa = clampTo(CH_STRENGTH_RANGE, v);
        this.rebuildTrajectory();
        this.replay();
        if (this.view === 'chelyabinsk') ctx.cameraRig.target = vec3(...this.target());
        break;
      case 'rocheGuide':
        if (typeof v === 'boolean') this.rocheGuide = v;
        break;
      case 'autoTimeScale':
        if (typeof v === 'boolean') this.autoTimeScale = v;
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
    const act = this.scenario.act;
    // 一時停止中のコマ送りは 1/30 s ぶん進める（ADR 0019）。撮影中は決定的時刻のまま
    const pdt = playbackDt(this.playing, this.stepRequested && !ctx.capture, dt);
    this.stepRequested = false;
    if (pdt > 0) {
      this.visualTime += pdt;
      advanceScenario(this.scenario, pdt, {
        auto: this.autoTimeScale,
        sl9Broken: sl9Breaks(this.sl9StrengthPa),
        trajectory: this.trajectory,
      });
    }
    // 1992 年 → 1994 年の場面転換では TAA の履歴を捨てる
    if (act !== this.scenario.act) this.post?.resetHistory();

    if (this.view === 'chelyabinsk') ctx.cameraRig.pitch = Math.max(ctx.cameraRig.pitch, MIN_ENTRY_PITCH);
    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1);
      // 光点や火球が動く場面では履歴を少し弱める
      const scene = this.playing && (this.view === 'sl9' || this.view === 'chelyabinsk') ? 0.35 : 0;
      this.motion = Math.min(1, Math.max(scene, ((angle + moved) / pixelAngle - 0.25) / 3));
    }
    this.prevQuat.copy(this.camera.quaternion);
    this.prevPos.copy(this.camera.position);
    this.hasPrev = true;
  }

  private pixelAngle(heightPx: number): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(heightPx, 1);
  }

  private updateCamera(ctx: EngineContext, aspect: number): void {
    const rig = ctx.cameraRig;
    const cam = this.camera;
    cam.up.set(0, 1, 0);
    cam.aspect = aspect;
    cam.near = this.view === 'chelyabinsk' ? 0.5 : 0.05;
    if (this.view === 'surface_comet') {
      cam.fov = rig.distance;
      cam.position.set(0, 0, 0);
      const cp = Math.cos(rig.pitch);
      cam.lookAt(cp * Math.sin(rig.yaw), Math.sin(rig.pitch), -cp * Math.cos(rig.yaw));
    } else {
      const half = Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV_DEG) / 2);
      cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, aspect)));
      cam.position.set(...rig.position());
      cam.lookAt(...rig.target);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  private configurePost(post: HdrPostPipeline): void {
    post.exposure = BAND_EXPOSURE[this.band];
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = this.view === 'chelyabinsk' ? 0.55 : 0.4;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = 0.22;
  }

  private applySceneState(scene: CometScene, heightPx: number, rayQuality: QualityPreset | 'offline'): void {
    scene.shared.uBand.value = BAND_INDEX[this.band];
    scene.bandTheta.value = BAND_THETA[this.band];
    scene.pixelAngle.value = this.pixelAngle(heightPx);
    scene.update({
      view: this.view,
      visualTime: this.visualTime,
      simTime: this.scenario.clock.totalSeconds,
      act: this.scenario.act,
      syndyne: this.syndyne,
      activity: cometActivity(this.sunDistanceAu),
      sl9StrengthPa: this.sl9StrengthPa,
      rocheGuide: this.rocheGuide,
      trajectory: this.trajectory,
      flashGain: this.flashGain,
      ionAberrationDeg: this.ionAberrationDeg(),
      rayQuality,
    });
  }

  /** イオン尾の光行差の角 [deg]（反太陽方向と、太陽風 − 彗星の速度の向きの角） */
  private ionAberrationDeg(): number {
    const st = cometStateAtDistance(this.sunDistanceAu);
    const d = ionTailDirectionAberrated(st);
    const r = Math.hypot(st.position[0], st.position[1], st.position[2]);
    const c = (d[0] * st.position[0] + d[1] * st.position[1] + d[2] * st.position[2]) / r;
    return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
  }

  private bakeSky(renderer: THREE.WebGLRenderer): void {
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
  }

  render(ctx: EngineContext): void {
    const { post, raster } = this;
    if (!post || !raster) return;
    const w = Math.max(1, ctx.drawingBufferWidth);
    const h = Math.max(1, ctx.drawingBufferHeight);
    this.bakeSky(ctx.renderer);
    post.setQuality(ctx.quality);
    post.setSize(w, h);
    const j = post.beginFrame();
    this.configurePost(post);
    this.updateCamera(ctx, w / h);
    this.applySceneState(raster, h, ctx.quality);
    const target = post.sceneTarget;
    target.scissorTest = false;
    // TAA のサブピクセルジッタを投影行列に入れる（NDC → ピクセル）
    this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
    ctx.renderer.setRenderTarget(target);
    ctx.renderer.clear(true, true, false);
    ctx.renderer.render(raster.scene, this.camera);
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
      scenario: this.scenario,
      visualTime: this.visualTime,
      playing: this.playing,
      cameraDefaults: this.cameraDefaults,
    };
    // 再生の最初から撮る
    this.replay();
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.view = b.view;
      this.scenario = b.scenario;
      this.visualTime = b.visualTime;
      this.playing = b.playing;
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
      target: this.target(),
      fovDeg: this.view === 'surface_comet' ? rig.distance : ORBIT_FOV_DEG,
    };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験の視点で記録したキーフレームは無視する
    if (!(COMET_VIEWS as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) this.setView(ctx, f.view as CometViewId);
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster } = this;
    if (!post || !raster) throw new Error('comet-showcase: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.bakeSky(renderer);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post);
    this.updateCamera(ctx, W / Math.max(H, 1));
    this.applySceneState(raster, H, 'offline');
    const target = post.sceneTarget;
    const strips = stripTiles(H, OFFLINE_STRIP_ROWS);

    post.beginOfflineFrame();
    try {
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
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
    const items: CaptureSubtitleData['items'] = [];
    const add = (key: string, value: TelemetryValue | undefined) => {
      if (value !== undefined) items.push({ key, value });
    };
    if (this.view === 'sl9') {
      add('sl9Distance', v.sl9DistanceRj);
      add('sl9Ratio', v.sl9DistanceOverRoche);
      add('sl9Stress', v.sl9TidalStressPa);
      add('sl9Impacts', v.sl9ImpactCount);
    } else if (this.view === 'chelyabinsk') {
      add('chAltitude', v.chAltitudeKm);
      add('chSpeed', v.chSpeedKmS);
      add('chPressure', v.chDynamicPressureMPa);
      add('chEnergy', v.chEnergyReleasedKt);
    } else {
      add('cometSunDistance', v.cometSunDistanceAu);
      add('cometBeta', v.cometBeta);
    }
    add('cometTimeScale', v.cometTimeScale);
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  private values(): Record<string, TelemetryValue> {
    const t = this.scenario.clock.totalSeconds;
    const cometTimeScale = this.playing ? this.scenario.timeScale : 0;
    if (this.view === 'earth_comet' || this.view === 'surface_comet') {
      return {
        cometSunDistanceAu: this.sunDistanceAu,
        cometBeta: this.betaDust,
        cometActivity: cometActivity(this.sunDistanceAu),
        cometDustLagDeg: this.syndyne.lagDeg,
        cometIonAberrationDeg: this.ionAberrationDeg(),
        cometTimeScale,
      };
    }
    if (this.view === 'sl9') {
      const perijove = {
        sl9RocheRj: SL9_ROCHE_RJ,
        sl9PerijoveOverRoche: SL9.perijoveRj / SL9_ROCHE_RJ,
        sl9PerijoveStressPa: sl9TidalStressPa(SL9.perijoveRj),
        sl9StrengthPa: this.sl9StrengthPa,
      };
      if (this.scenario.act === 'impact') {
        let count = 0;
        while (count < SL9.fragmentCount && t >= sl9ImpactTimeSec(count)) count++;
        return {
          sl9Date: '@cometShowcase.sl9Dates.impact',
          sl9ImpactTimeH: t / 3600,
          sl9ImpactCount: count,
          sl9LastFragment: count > 0 ? SL9.fragmentLabels[count - 1] : '—',
          ...perijove,
          cometTimeScale,
        };
      }
      const r = sl9ParentState(t).r;
      const tb = sl9BreakupTimeSec(this.sl9StrengthPa);
      const status = tb === null ? 'survives' : t < tb ? 'intact' : 'broken';
      return {
        sl9Date: '@cometShowcase.sl9Dates.passage',
        sl9PerijoveTimeH: t / 3600,
        sl9DistanceRj: r,
        sl9DistanceOverRoche: r / SL9_ROCHE_RJ,
        sl9TidalStressPa: sl9TidalStressPa(r),
        sl9Status: `@cometShowcase.sl9Status.${status}`,
        ...perijove,
        cometTimeScale,
      };
    }
    const traj = this.trajectory;
    const now = sampleEntry(traj, t);
    const last = traj.samples[traj.samples.length - 1];
    const status =
      t < 0
        ? 'approach'
        : t >= last.t
          ? traj.reachedGround
            ? 'ground'
            : last.altitudeKm > 99
              ? 'skipped'
              : 'dispersed'
          : traj.fragmentation && t >= traj.fragmentation.t
            ? 'fragmenting'
            : 'entry';
    return {
      chStatus: `@cometShowcase.chStatus.${status}`,
      chTimeS: t,
      chAltitudeKm: now.altitudeKm,
      chSpeedKmS: now.speedKmS,
      chDynamicPressureMPa: now.ramPressurePa / 1e6,
      chStrengthMPa: this.strengthMPa,
      chRadiusFactor: now.radiusFactor,
      chEnergyReleasedKt: now.energyDepositedKt,
      chEnergyTotalKt: traj.initialEnergyKt,
      chPeakAltitudeKm: traj.peakAltitudeKm,
      chObservedPeakKm: CHELYABINSK.observedPeakAltitudeKm,
      cometTimeScale,
    };
  }

  telemetry(): TelemetryFrame {
    return {
      values: { observerKind: `@cometShowcase.observers.${this.view}`, ...this.values() },
      badges: this.currentBadges(),
      time: playbackTimeTelemetry(this.playbackPaused()),
      state: {
        view: this.view,
        betaDust: this.betaDust,
        sunDistanceAu: this.sunDistanceAu,
        sl9StrengthPa: this.sl9StrengthPa,
        rocheGuide: this.rocheGuide,
        entryAngleDeg: this.entryAngleDeg,
        strengthMPa: this.strengthMPa,
        autoTimeScale: this.autoTimeScale,
        playing: this.playing,
        band: this.band,
        toneMapping: this.toneMapping,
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
    switch (this.view) {
      case 'earth_comet':
      case 'surface_comet':
        add('ESTABLISHED', 'cometDynamics');
        add('APPROXIMATION', 'cometBetaModel', 'cometComaColor');
        add('ILLUSTRATIVE', 'cometAppearance', 'cometPlacement');
        if (this.view === 'earth_comet') {
          add('APPROXIMATION', 'earthAtmosphere');
          add('ILLUSTRATIVE', 'earthSurface', 'cityLights');
        }
        else {
          // 地表から見上げる空も同じ大気の式（ADR 0027 V3 第 2 段）
          add('APPROXIMATION', 'earthAtmosphere');
          add('ILLUSTRATIVE', 'nightLandscape');
        }
        break;
      case 'sl9':
        add('OBSERVED', 'sl9Observed');
        add('ESTABLISHED', 'sl9Tidal');
        add('APPROXIMATION', 'sl9Model');
        add('ILLUSTRATIVE', 'sl9Appearance');
        break;
      case 'chelyabinsk':
        // 突入角・強度を変えた場合は観測の再現ではない
        if (this.entryAngleDeg === CHELYABINSK.entryAngleDeg && this.strengthMPa * 1e6 === CHELYABINSK.tensileStrengthPa) {
          add('OBSERVED', 'chObserved');
        }
        add('ESTABLISHED', 'chDynamics');
        add('APPROXIMATION', 'chModel');
        add('ILLUSTRATIVE', 'chAppearance');
        break;
    }
    add('ILLUSTRATIVE', 'cometPlayback');
    if (this.band !== 'visible') add('ILLUSTRATIVE', 'falseColor', 'cometBands');
    if (this.toneMapping === 'scientific') add('APPROXIMATION', 'toneMapScientific');
    else add('ILLUSTRATIVE', 'toneMapCinematic');
    add('ILLUSTRATIVE', 'milkyWay', 'proceduralStars');
    return list;
  }

  dispose(): void {
    this.raster?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raster = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }
}

export default function createCometShowcase(): ExperimentModule {
  return new CometShowcaseExperiment();
}
