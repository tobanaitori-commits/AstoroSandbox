import * as THREE from 'three';
import type { CameraKeyframe } from '../../core/cameraPath';
import { vec3 } from '../../core/floatingOrigin';
import { planarLightEchoRadius, planarLightEchoSpeed } from '../../core/retardedTime';
import {
  CONFIDENCE_BADGES,
  type BadgeEntry,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PresetConfig,
  type TelemetryFrame,
  type TelemetryValue,
} from '../../core/types';
import { playbackDt, playbackIntent, playbackTimeTelemetry } from '../../core/timeControl';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import {
  DAY_S,
  LIGHT_SPEED,
  LIGHT_YEAR_M,
  NEUTRINO_REFERENCE_COUNTS,
  SHOCK_BREAKOUT_S,
  SN1987A,
  SN1987A_TAIL_START_DAYS,
  TYPE_IA,
  YEAR_S,
  dominantDecay,
  innerRingDelayRangeSec,
  innerRingLitFraction,
  neutrinoDetections,
  radioactiveLuminosityW,
  sn1987aLuminosityW,
  typeIaLuminosityW,
  typeIaWhiteDwarfMassSolar,
} from '../../physics/supernova';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import { ECHO_BODY_COUNT } from '../../render/supernova/supernovaLayout';
import { SupernovaScene } from '../../render/supernova/supernovaScene';
import {
  DISTANCE_RANGES,
  MANUAL_SCALES,
  SHEET_DISTANCE_RANGE,
  SUPERNOVA_PRESETS,
  SUPERNOVA_PRESET_IDS,
  SUPERNOVA_VIEWS,
  clampTo,
  supernovaPresetById,
  supernovaPresetToConfig,
  type SupernovaPresetId,
  type SupernovaViewId,
} from './params';
import { SupernovaSim } from './scenario';

/**
 * Phase 4 / Milestone 4A：超新星（SN 1987A・Ia 型）と光エコー（SPEC §11）。
 *
 * 単位系・座標系：時刻は src/physics/supernova.ts、描画は src/render/supernova/supernovaShaders.ts の冒頭を参照。
 * 時間：step の dt（画面の秒）だけで進む。撮影中は dt = 1/fps なので再現できる。
 *
 * UI コマンド（type 'experiment'）：preset, view, play, replay, autoTimeScale, manualScale, stage, sheetDistanceLy,
 *   earthView, band, toneMapping
 */

const ORBIT_FOV_DEG = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;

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

function viewCamera(view: SupernovaViewId): CameraDefaults {
  const p = SUPERNOVA_PRESETS.find((x) => x.params.view === view)?.params;
  return {
    distance: p?.cameraDistance ?? DISTANCE_RANGES[view].default,
    elevationDeg: p?.elevationDeg ?? 20,
    yawDeg: p?.yawDeg ?? 0,
  };
}

/** 時間の長さを読みやすい単位で（HUD で翻訳するキー） */
function formatDuration(seconds: number): string {
  const a = Math.abs(seconds);
  if (a < 120) return `@supernovaLab.duration.seconds|value=${seconds.toFixed(a < 15 ? 3 : 1)}`;
  if (a < 2 * DAY_S) return `@supernovaLab.duration.hours|value=${(seconds / 3600).toFixed(2)}`;
  return `@supernovaLab.duration.days|value=${(seconds / DAY_S).toFixed(1)}`;
}

class SupernovaLabExperiment implements ExperimentModule {
  readonly id = 'supernova-lab';
  readonly titleKey = 'experiments.supernovaLab.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.snNeutrinos', badge: 'OBSERVED' },
    { elementKey: 'badges.snRadioactive', badge: 'ESTABLISHED' },
    { elementKey: 'badges.snLightCurve', badge: 'APPROXIMATION' },
    { elementKey: 'badges.snEjectaAppearance', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'km' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: (SN1987A.ringRadiusLy * LIGHT_YEAR_M) / 1000,
    descriptionKey: 'experiments.supernovaLab.units',
  };

  private view: SupernovaViewId = 'sn1987a';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private autoTimeScale = true;
  private manualScale = MANUAL_SCALES[0].scale;
  private sheetDistanceLy = SHEET_DISTANCE_RANGE.default;
  private playing = true;
  /** 一時停止中のコマ送りの要求（ADR 0019） */
  private stepRequested = false;
  private preset: SupernovaPresetId | null = null;
  private cameraDefaults: CameraDefaults = viewCamera('sn1987a');

  private sim = new SupernovaSim('sn1987a');
  private visualTime = 0;
  private flashGain = 1;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: SupernovaScene | null = null;
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.05, 2000);

  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private realtimeBackup: {
    view: SupernovaViewId;
    sim: SupernovaSim;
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
    this.raster = new SupernovaScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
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
    if (oneOf(SUPERNOVA_VIEWS, c.view)) this.view = c.view;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (typeof c.autoTimeScale === 'boolean') this.autoTimeScale = c.autoTimeScale;
    if (typeof c.sheetDistanceLy === 'number') this.sheetDistanceLy = clampTo(SHEET_DISTANCE_RANGE, c.sheetDistanceLy);
    if (oneOf(SUPERNOVA_PRESET_IDS, c.preset)) this.preset = c.preset;
    const d = viewCamera(this.view);
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
  }

  private replay(): void {
    this.sim = new SupernovaSim(this.view);
    this.sim.autoTimeScale = this.autoTimeScale;
    this.sim.manualScale = this.manualScale;
    this.visualTime = 0;
    this.playing = true;
    this.post?.resetHistory();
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

  private setView(ctx: EngineContext, view: SupernovaViewId): void {
    this.view = view;
    this.cameraDefaults = viewCamera(view);
    this.replay();
    this.activateCamera(ctx);
  }

  /** 終わりまで進んだか（ADR 0019：このときの再生は最初から） */
  private playbackFinished(): boolean {
    return this.sim.finished;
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
        const p = typeof v === 'string' ? supernovaPresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(supernovaPresetToConfig(p));
        this.replay();
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (SUPERNOVA_VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.setView(ctx, v as SupernovaViewId);
          this.preset = null;
        }
        return;
      case 'play':
        if (typeof v === 'boolean') this.playing = v;
        return;
      case 'replay':
        this.replay();
        return;
      case 'autoTimeScale':
        if (typeof v !== 'boolean') return;
        this.autoTimeScale = v;
        this.sim.autoTimeScale = v;
        return;
      case 'manualScale': {
        if (!MANUAL_SCALES.some((m) => m.scale === v)) return;
        this.manualScale = v as number;
        this.autoTimeScale = false;
        this.sim.manualScale = this.manualScale;
        this.sim.autoTimeScale = false;
        return;
      }
      case 'stage':
        if (typeof v === 'string' && this.sim.jump(v)) this.post?.resetHistory();
        return;
      case 'earthView':
        // 観測者（地球）の方向 +z から見る
        ctx.cameraRig.yaw = 0;
        ctx.cameraRig.pitch = 0;
        this.resetMotion();
        return;
      case 'sheetDistanceLy':
        if (typeof v === 'number') this.sheetDistanceLy = clampTo(SHEET_DISTANCE_RANGE, v);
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
    // 一時停止中のコマ送りは 1/30 s ぶん進める（ADR 0019）。撮影中は決定的時刻のまま
    const pdt = playbackDt(this.playing, this.stepRequested && !ctx.capture, dt);
    this.stepRequested = false;
    if (pdt > 0) {
      this.visualTime += pdt;
      this.sim.advance(pdt);
    }

    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1);
      // 膨張や点灯が進む間は履歴を弱める
      this.motion = Math.min(1, Math.max(this.playing ? 0.4 : 0, ((angle + moved) / pixelAngle - 0.25) / 3));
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
    post.bloomStrength = 0.4;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = 0.22;
  }

  private applySceneState(scene: SupernovaScene, heightPx: number): void {
    scene.shared.uBand.value = BAND_INDEX[this.band];
    scene.bandTheta.value = BAND_THETA[this.band];
    scene.pixelAngle.value = this.pixelAngle(heightPx);
    scene.update({ sim: this.sim, visualTime: this.visualTime, sheetDistanceLy: this.sheetDistanceLy, flashGain: this.flashGain });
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
    this.applySceneState(raster, h);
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
      sim: this.sim,
      visualTime: this.visualTime,
      playing: this.playing,
      cameraDefaults: this.cameraDefaults,
    };
    // 再生の最初から撮る
    this.replay();
    this.resetMotion();
  }

  endCapture(ctx: EngineContext): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.view = b.view;
      this.sim = b.sim;
      this.visualTime = b.visualTime;
      this.playing = b.playing;
      this.cameraDefaults = b.cameraDefaults;
      const limits = DISTANCE_RANGES[b.view];
      ctx.cameraRig.setLimits(limits.min, limits.max);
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
    if (!(SUPERNOVA_VIEWS as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) this.setView(ctx, f.view as SupernovaViewId);
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster } = this;
    if (!post || !raster) throw new Error('supernova-lab: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.bakeSky(renderer);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post);
    this.updateCamera(ctx, W / Math.max(H, 1));
    this.applySceneState(raster, H);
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
    add('snTime', v.snElapsed);
    switch (this.view) {
      case 'sn1987a':
        add('snNeutrinos', v.snNeutrinoCount);
        add('snLuminosity', v.snLuminosityW);
        break;
      case 'type_ia':
        add('iaMass', v.iaWdMassSolar);
        add('snLuminosity', v.snLuminosityW);
        break;
      case 'light_echo':
        add('echoRadius', v.echoRadiusLy);
        add('echoSpeed', v.echoSpeedC);
        break;
    }
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  private values(): Record<string, TelemetryValue> {
    const t = this.sim.timeSec;
    const common = {
      snElapsed: formatDuration(t),
      snPhase: `@supernovaLab.phases.${this.sim.phaseId}`,
      snTimeScale: formatDuration(this.sim.timeScale),
    };
    switch (this.sim.view) {
      case 'sn1987a': {
        const nu = neutrinoDetections(t);
        const since = t - SHOCK_BREAKOUT_S;
        const days = since / DAY_S;
        const ring = innerRingDelayRangeSec();
        return {
          ...common,
          snNeutrinoCount: `${nu.count} / ${NEUTRINO_REFERENCE_COUNTS.kamiokandeII}`,
          snNeutrinoMeV: nu.latestEnergyMeV ?? '—',
          snOtherDetectors: `IMB ${NEUTRINO_REFERENCE_COUNTS.imb} / Baksan ${NEUTRINO_REFERENCE_COUNTS.baksan}`,
          snLuminosityW: sn1987aLuminosityW(t),
          snDecayStage: `@supernovaLab.decay.${since < 0 ? 'none' : days >= SN1987A_TAIL_START_DAYS ? 'coTail' : dominantDecay(days)}`,
          snHeatingW: since < 0 ? '—' : radioactiveLuminosityW(days, SN1987A.niMassSolar),
          snRingDelayRange: `@supernovaLab.ringRange|min=${(ring.min / DAY_S).toFixed(0)}|max=${(ring.max / DAY_S).toFixed(0)}`,
          snRingLitPercent: 100 * innerRingLitFraction(since),
          snDistanceLy: SN1987A.distanceLy,
        };
      }
      case 'type_ia': {
        const mass = typeIaWhiteDwarfMassSolar(t);
        return {
          ...common,
          iaWdMassSolar: mass,
          iaIgnitionMassSolar: TYPE_IA.ignitionMassSolar,
          snLuminosityW: typeIaLuminosityW(t),
          snDecayStage: `@supernovaLab.decay.${t < 0 ? 'none' : dominantDecay(t / DAY_S)}`,
          iaRemnantMassSolar: t < 0 ? '—' : TYPE_IA.remnantMassSolar,
          iaNiMassSolar: TYPE_IA.niMassSolar,
          iaEnergyJ: TYPE_IA.energyJ,
        };
      }
      case 'light_echo': {
        const d = this.sheetDistanceLy * LIGHT_YEAR_M;
        const rho = planarLightEchoRadius(t, d, LIGHT_SPEED);
        return {
          ...common,
          echoSheetLy: this.sheetDistanceLy,
          echoRadiusLy: rho / LIGHT_YEAR_M,
          echoSpeedC: t > 0 ? planarLightEchoSpeed(t, d, LIGHT_SPEED) / LIGHT_SPEED : '—',
          echoYears: t / YEAR_S,
          echoBodiesLit: `${t < 0 ? 0 : (this.raster?.echoBodiesLit ?? 0)} / ${ECHO_BODY_COUNT}`,
        };
      }
    }
  }

  telemetry(): TelemetryFrame {
    return {
      values: { observerKind: `@supernovaLab.observers.${this.view}`, ...this.values() },
      badges: this.currentBadges(),
      time: playbackTimeTelemetry(this.playbackPaused()),
      state: {
        view: this.view,
        autoTimeScale: this.autoTimeScale,
        manualScale: this.manualScale,
        sheetDistanceLy: this.sheetDistanceLy,
        neutrinoCount: this.view === 'sn1987a' ? neutrinoDetections(this.sim.timeSec).count : 0,
        playing: this.playing && !this.sim.finished,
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
      case 'sn1987a':
        add('OBSERVED', 'snProgenitor', 'snNeutrinos', 'snOpticalRise', 'snRings');
        add('ESTABLISHED', 'snRadioactive', 'snRingDelay');
        add('APPROXIMATION', 'snBreakoutTime', 'snLightCurve', 'snRingModel', 'snRingColor');
        add('ILLUSTRATIVE', 'snEjectaAppearance', 'snNeutrinoShell', 'snRemnant');
        break;
      case 'type_ia':
        add('ESTABLISHED', 'iaChandrasekhar', 'snRadioactive');
        add('APPROXIMATION', 'iaLightCurve');
        add('ILLUSTRATIVE', 'iaAccretion', 'iaAppearance');
        break;
      case 'light_echo':
        add('ESTABLISHED', 'echoParaboloid');
        add('APPROXIMATION', 'echoDust');
        add('ILLUSTRATIVE', 'echoAppearance', 'echoBodies');
        break;
    }
    add('ILLUSTRATIVE', 'snTimeCompression');
    if (this.band !== 'visible') add('ILLUSTRATIVE', 'falseColor');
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

export default function createSupernovaLab(): ExperimentModule {
  return new SupernovaLabExperiment();
}
