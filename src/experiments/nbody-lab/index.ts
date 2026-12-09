import * as THREE from 'three';
import { GwChirpAudio } from '../../audio/gwChirpAudio';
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
  type TelemetryFrame,
  type TelemetryValue,
} from '../../core/types';
import { playbackDt, playbackIntent, playbackTimeTelemetry } from '../../core/timeControl';
import { INTEGRATOR_KINDS, keplerPeriod, type IntegratorKind } from '../../physics/nbodyIntegrators';
import { MERCURY, arcsecPerCentury, precessionPerOrbit } from '../../physics/postNewtonian';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import { hillsMassSolar } from '../../physics/tde';
import { NbodyScene, type NbodySim } from '../../render/nbody/nbodyScene';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import {
  BH_MASS_RANGE,
  C_OVER_V_RANGE,
  DISTANCE_RANGES,
  MASS_RATIO_RANGE,
  NBODY_PRESETS,
  NBODY_PRESET_IDS,
  NBODY_SYSTEMS,
  NBODY_VIEWS,
  PENETRATION_RANGE,
  PYTHAGOREAN_CAMERA_DISTANCE,
  VOLUME_RANGE,
  clampTo,
  nbodyPresetById,
  nbodyPresetToConfig,
  type NbodyPresetId,
  type NbodySystemId,
  type NbodyViewId,
  type NumberRange,
} from './params';
import { BinarySim, PRECESSION_ECCENTRICITY, PrecessionSim, TdeSim, ThreeBodySim, integratorLocked, type NbodySettings } from './scenario';

/**
 * Phase 3 / Milestone 3B：多体系 N 体・ポストニュートン・複数 BH レンズ・潮汐破壊（SPEC §11）。
 *
 * 単位系・座標系：シミュレーションは scenario.ts、描画は src/render/nbody/nbodyShaders.ts の冒頭を参照。
 * 時間：step の dt（画面の秒）だけで進む。撮影中は dt = 1/fps なので再現できる。
 *
 * 音：既定は OFF。'audio' コマンド（ユーザー操作）でだけ ON になり、シーンの切替・プリセット適用・撮影・破棄で OFF に戻る。
 *
 * UI コマンド（type 'experiment'）：preset, view, play, replay, integrator, onePN, cOverV, massRatio, bhMassSolar,
 *   penetration, jet, system, audio, volume, band, toneMapping
 */

const ORBIT_FOV_DEG = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;
/** 重力波の周波数を実単位で示すときの全質量 [M☉]（GW150914 程度。選び方は演出） */
const REFERENCE_TOTAL_MASS_SOLAR = 65;
/** G M☉ / c³ [s] */
const SOLAR_MASS_SECONDS = 4.925490947e-6;

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 1.0, 'h-alpha': 1.1, uv: 1.1, xray: 1.4, ir: 1.0 };

const MERCURY_SHIFT_RAD = precessionPerOrbit(MERCURY.mu, MERCURY.a, MERCURY.e, MERCURY.c);
const MERCURY_ARCSEC = arcsecPerCentury(MERCURY_SHIFT_RAD, keplerPeriod(MERCURY.mu, MERCURY.a));
const MERCURY_C_OVER_V = MERCURY.c / Math.sqrt(MERCURY.mu / MERCURY.a);
const HILLS_MASS = hillsMassSolar(1, 1, 0);

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
}

function viewCamera(view: NbodyViewId): CameraDefaults {
  const p = NBODY_PRESETS.find((x) => x.params.view === view)?.params;
  return {
    distance: p?.cameraDistance ?? DISTANCE_RANGES[view].default,
    elevationDeg: p?.elevationDeg ?? 40,
    yawDeg: p?.yawDeg ?? 0,
  };
}

class NbodyLabExperiment implements ExperimentModule {
  readonly id = 'nbody-lab';
  readonly titleKey = 'experiments.nbodyLab.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.tdeObserved', badge: 'OBSERVED' },
    { elementKey: 'badges.nbPostNewtonian', badge: 'ESTABLISHED' },
    { elementKey: 'badges.nbLensSuperposition', badge: 'APPROXIMATION' },
    { elementKey: 'badges.nbLensRim', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'r_g' as const,
    timeUnit: 'r_g/c' as const,
    kmPerLengthUnit: REFERENCE_TOTAL_MASS_SOLAR * 1.4766,
    descriptionKey: 'experiments.nbodyLab.units',
  };

  private view: NbodyViewId = 'binary_bh';
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private readonly settings: NbodySettings = {
    integrator: 'dopri45',
    onePN: true,
    cOverV: C_OVER_V_RANGE.default,
    massRatio: MASS_RATIO_RANGE.default,
    bhMassSolar: BH_MASS_RANGE.default,
    penetration: PENETRATION_RANGE.default,
    system: 'figure8',
  };
  private jet = true;
  private playing = true;
  /** 一時停止中のコマ送りの要求（ADR 0019） */
  private stepRequested = false;
  private volume = VOLUME_RANGE.default;
  private preset: NbodyPresetId | null = null;
  private cameraDefaults: CameraDefaults = viewCamera('binary_bh');

  private current: NbodySim = { view: 'binary_bh', sim: new BinarySim(this.settings) };
  private visualTime = 0;
  private flashGain = 1;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: NbodyScene | null = null;
  private readonly audio = new GwChirpAudio();
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.05, 2000);

  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private realtimeBackup: {
    view: NbodyViewId;
    current: NbodySim;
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
    this.raster = new NbodyScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    // 閃光への配慮（SPEC §2, WCAG 2.3.1）
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.flashGain = reduced ? 0.3 : 1;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.replay();
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映。音の ON/OFF は読まない */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    const num = (v: unknown, current: number, range: NumberRange) => (typeof v === 'number' && Number.isFinite(v) ? clampTo(range, v) : current);
    const s = this.settings;
    if (oneOf(NBODY_VIEWS, c.view)) this.view = c.view;
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (oneOf(INTEGRATOR_KINDS, c.integrator)) s.integrator = c.integrator;
    if (oneOf(NBODY_SYSTEMS, c.system)) s.system = c.system;
    if (typeof c.onePN === 'boolean') s.onePN = c.onePN;
    if (typeof c.jet === 'boolean') this.jet = c.jet;
    s.cOverV = num(c.cOverV, s.cOverV, C_OVER_V_RANGE);
    s.massRatio = num(c.massRatio, s.massRatio, MASS_RATIO_RANGE);
    s.bhMassSolar = num(c.bhMassSolar, s.bhMassSolar, BH_MASS_RANGE);
    s.penetration = num(c.penetration, s.penetration, PENETRATION_RANGE);
    this.volume = num(c.volume, this.volume, VOLUME_RANGE);
    if (oneOf(NBODY_PRESET_IDS, c.preset)) this.preset = c.preset;
    const d = viewCamera(this.view);
    if (this.view === 'three_body' && s.system === 'pythagorean') d.distance = PYTHAGOREAN_CAMERA_DISTANCE;
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
  }

  private createSim(): NbodySim {
    const s = this.settings;
    switch (this.view) {
      case 'binary_bh':
        return { view: 'binary_bh', sim: new BinarySim(s) };
      case 'precession':
        return { view: 'precession', sim: new PrecessionSim(s) };
      case 'tde':
        return { view: 'tde', sim: new TdeSim(s) };
      case 'three_body':
        return { view: 'three_body', sim: new ThreeBodySim(s) };
    }
  }

  private replay(): void {
    this.current = this.createSim();
    this.visualTime = 0;
    this.playing = true;
    this.audio.silence();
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

  private setView(ctx: EngineContext, view: NbodyViewId): void {
    this.audio.setEnabled(false);
    this.view = view;
    this.cameraDefaults = viewCamera(view);
    if (view === 'three_body' && this.settings.system === 'pythagorean') this.cameraDefaults.distance = PYTHAGOREAN_CAMERA_DISTANCE;
    this.replay();
    this.activateCamera(ctx);
  }

  /** 終わりまで進んだか（ADR 0019：このときの再生は最初から） */
  private playbackFinished(): boolean {
    return 'finished' in this.current.sim && this.current.sim.finished === true;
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
    const s = this.settings;
    switch (command.name) {
      case 'preset': {
        const p = typeof v === 'string' ? nbodyPresetById(v) : undefined;
        if (!p) return;
        this.audio.setEnabled(false);
        this.applyConfig(nbodyPresetToConfig(p));
        this.replay();
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (NBODY_VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.setView(ctx, v as NbodyViewId);
          this.preset = null;
        }
        return;
      case 'play':
        if (typeof v === 'boolean') this.playing = v;
        if (!this.playing) this.audio.silence();
        return;
      case 'replay':
        this.replay();
        return;
      case 'audio':
        if (typeof v === 'boolean') this.audio.setEnabled(v && this.view === 'binary_bh' && !ctx.capture);
        return;
      case 'volume':
        if (typeof v === 'number') this.volume = clampTo(VOLUME_RANGE, v);
        return;
      case 'integrator':
        if (integratorLocked(this.view, s.onePN) || !(INTEGRATOR_KINDS as readonly unknown[]).includes(v)) return;
        s.integrator = v as IntegratorKind;
        this.replay();
        break;
      case 'onePN':
        if (typeof v !== 'boolean') return;
        s.onePN = v;
        this.replay();
        break;
      case 'cOverV':
      case 'massRatio':
      case 'bhMassSolar':
      case 'penetration': {
        if (typeof v !== 'number') return;
        const range = { cOverV: C_OVER_V_RANGE, massRatio: MASS_RATIO_RANGE, bhMassSolar: BH_MASS_RANGE, penetration: PENETRATION_RANGE };
        s[command.name] = clampTo(range[command.name], v);
        this.replay();
        break;
      }
      case 'system':
        if (!(NBODY_SYSTEMS as readonly unknown[]).includes(v) || v === s.system) return;
        s.system = v as NbodySystemId;
        if (this.view === 'three_body') this.setView(ctx, 'three_body');
        break;
      case 'jet':
        if (typeof v === 'boolean') this.jet = v;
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
      this.current.sim.advance(pdt);
    }
    if (this.current.view === 'binary_bh' && !ctx.capture) {
      const b = this.current.sim;
      // 停止中は鳴らさない
      if (this.playing && dt > 0) this.audio.update(b.gwFrequencyNorm, b.strainNorm, b.merged, b.ringdownAgeS, this.volume);
      else this.audio.silence();
    }

    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1);
      // 天体やレンズ像が動く場面では履歴を弱める
      const scene = this.playing && (this.view === 'binary_bh' || this.view === 'tde') ? 0.5 : this.playing ? 0.25 : 0;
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

  private applySceneState(scene: NbodyScene, heightPx: number): void {
    scene.shared.uBand.value = BAND_INDEX[this.band];
    scene.bandTheta.value = BAND_THETA[this.band];
    scene.pixelAngle.value = this.pixelAngle(heightPx);
    scene.update({ scene: this.current, visualTime: this.visualTime, jet: this.jet, flashGain: this.flashGain });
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
    this.audio.setEnabled(false);
    this.realtimeBackup = {
      view: this.view,
      current: this.current,
      visualTime: this.visualTime,
      playing: this.playing,
      cameraDefaults: this.cameraDefaults,
    };
    // 再生の最初から撮る
    this.replay();
    this.resetMotion();
  }

  endCapture(): void {
    this.audio.setEnabled(false);
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.view = b.view;
      this.current = b.current;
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
      target: [0, 0, 0],
      fovDeg: ORBIT_FOV_DEG,
    };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験の視点で記録したキーフレームは無視する
    if (!(NBODY_VIEWS as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) this.setView(ctx, f.view as NbodyViewId);
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster } = this;
    if (!post || !raster) throw new Error('nbody-lab: not ready for offline rendering');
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
    switch (this.view) {
      case 'binary_bh':
        add('gwFrequency', v.gwFrequencyHz);
        add('gwSeparation', v.gwSeparation);
        break;
      case 'precession':
        add('precShift', v.precMeasuredDeg);
        add('precMercury', v.precMercuryArcsec);
        break;
      case 'tde':
        add('tdeMass', v.tdeBhMassSolar);
        add('tdeRatio', v.tdeRtOverRplus);
        break;
      case 'three_body':
        add('tbEnergy', v.tbEnergyError);
        add('tbIntegrator', v.tbIntegrator);
        break;
    }
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  private values(): Record<string, TelemetryValue> {
    const integrator = `@nbodyLab.integrators.${this.current.view === 'tde' ? 'analytic' : this.current.sim.integratorKind}`;
    switch (this.current.view) {
      case 'binary_bh': {
        const b = this.current.sim;
        const seconds = REFERENCE_TOTAL_MASS_SOLAR * SOLAR_MASS_SECONDS;
        return {
          gwStatus: `@nbodyLab.gwStatus.${b.merged ? 'ringdown' : 'inspiral'}`,
          gwFrequencyHz: b.merged ? '—' : b.gwFrequency / seconds,
          gwSeparation: b.merged ? '—' : b.separation,
          gwOrbits: b.phase / (2 * Math.PI),
          gwStrain: b.strainNorm,
          gwTimeS: b.time * seconds,
          gwRemnantMass: b.merged ? b.remnantMass : '—',
          nbIntegratorName: integrator,
        };
      }
      case 'precession': {
        const p = this.current.sim;
        const deg = THREE.MathUtils.radToDeg;
        const measured = p.measuredShiftRad;
        return {
          precPredictedDeg: deg(p.predictedShiftRad),
          precMeasuredDeg: measured === null ? '—' : deg(measured),
          precOrbits: Math.max(p.passages - 1, 0),
          precEccentricity: PRECESSION_ECCENTRICITY,
          precMercuryRad: MERCURY_SHIFT_RAD,
          precMercuryArcsec: MERCURY_ARCSEC,
          precMercuryCOverV: MERCURY_C_OVER_V,
          nbIntegratorName: integrator,
        };
      }
      case 'tde': {
        const t = this.current.sim;
        const status = t.outcome === 'swallowed' ? 'swallowed' : t.plunges ? 'plunge' : 'disrupted';
        return {
          tdeOutcome: `@nbodyLab.tdeOutcome.${status}`,
          tdeBhMassSolar: this.settings.bhMassSolar,
          tdeHillsMassSolar: HILLS_MASS,
          tdeTidalRadiusKm: t.tidalRadiusM / 1000,
          tdeHorizonRadiusKm: t.horizonRadiusM / 1000,
          tdeRtOverRplus: t.tidalRadiusM / t.horizonRadiusM,
          tdePeriapsisKm: t.periapsisM / 1000,
          tdeFallbackDays: t.outcome === 'swallowed' || t.plunges ? '—' : t.fallbackTimeSec / 86400,
          tdeElapsedDays: t.elapsedSec / 86400,
          tdeFallbackRate: t.fallbackRate,
        };
      }
      case 'three_body': {
        const m = this.current.sim;
        return {
          tbIntegrator: integrator,
          tbEnergyError: m.energyError,
          tbAngularError: m.angularError,
          tbStep: m.lastStep,
          tbMinSeparation: m.minSeparation,
          tbTime: m.state.time,
        };
      }
    }
  }

  telemetry(): TelemetryFrame {
    const locked = integratorLocked(this.view, this.settings.onePN);
    return {
      values: { observerKind: `@nbodyLab.observers.${this.view}`, ...this.values() },
      badges: this.currentBadges(),
      time: playbackTimeTelemetry(this.playbackPaused()),
      state: {
        view: this.view,
        integrator: this.settings.integrator,
        integratorLocked: locked,
        activeIntegrator: locked ? 'dopri45' : this.settings.integrator,
        onePN: this.settings.onePN,
        cOverV: this.settings.cOverV,
        massRatio: this.settings.massRatio,
        bhMassSolar: this.settings.bhMassSolar,
        penetration: this.settings.penetration,
        system: this.settings.system,
        jet: this.jet,
        audio: this.audio.enabled,
        volume: this.volume,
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
      case 'binary_bh':
        add('ESTABLISHED', 'nbPostNewtonian');
        add('APPROXIMATION', 'nbLensSuperposition', 'nbInspiralModel');
        add('ILLUSTRATIVE', 'nbLensRim', 'nbWaveMesh', 'nbMergerFlash', 'nbChirpSound', 'nbBinaryPlayback');
        break;
      case 'precession':
        add('ESTABLISHED', this.settings.onePN ? 'nbPrecession' : 'nbNewtonian');
        add('APPROXIMATION', 'nbPrecessionModel');
        add('ILLUSTRATIVE', 'nbStrongFieldScale', 'nbBodyAppearance');
        break;
      case 'tde': {
        // 観測例（Swift J1644+57）に近い質量のときだけ
        if (this.settings.bhMassSolar <= 2e7) add('OBSERVED', 'tdeObserved');
        add('ESTABLISHED', 'tdeHills');
        add('APPROXIMATION', 'tdeDebrisModel', 'tdeDiskModel', 'nbLensSuperposition');
        add('ILLUSTRATIVE', 'tdeAppearance', 'nbLensRim');
        if (this.jet) add('ILLUSTRATIVE', 'tdeJet');
        break;
      }
      case 'three_body':
        add('ESTABLISHED', 'nbNewtonian', 'nbIntegrators');
        add('APPROXIMATION', 'nbLensSuperposition');
        add('ILLUSTRATIVE', 'nbThreeBodyScale', 'nbLensRim');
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

export default function createNbodyLab(): ExperimentModule {
  return new NbodyLabExperiment();
}
