import * as THREE from 'three';
import type { CameraKeyframe } from '../../core/cameraPath';
import { vec3Cross, vec3Dot, vec3Normalize, vec3Sub, type Float64Vec3 } from '../../core/floatingOrigin';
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
import {
  WORMHOLE_SHAPES,
  buildWormholeLut,
  criticalPsi,
  wormholeNecMinimumSI,
  wormholeRadius,
  wormholeStressSI,
  type WormholeGeometry,
  type WormholeShape,
} from '../../physics/wormhole';
import {
  chronologyHorizonYears,
  lorentzFactor,
  loopTimeGain,
  mouthBPosition,
  mouthBProperTime,
  mouthClockLag,
  totalClockLag,
  type TimeMachineParams,
} from '../../physics/wormholeTimeMachine';
import { BAND_INDEX, HdrPostPipeline } from '../../render/post/hdrPostPipeline';
import { offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import { WormholeRaytracer } from '../../render/raytracer/wormholeRaytracer';
import { photonTemperatureK } from '../../physics/schwarzschild';
import {
  BETA_RANGE,
  CAMERA_ELL_RANGE,
  DNEG_A_RANGE,
  DNEG_M_RANGE,
  SEPARATION_RANGE,
  TIME_MACHINE_PLAY_SECONDS,
  TRAVEL_SECONDS,
  TRIP_RANGE,
  WORMHOLE_FOV_DEG,
  WORMHOLE_PRESET_IDS,
  WORMHOLE_VIEWS,
  clampSignedEll,
  clampTo,
  timeMachineYearsAt,
  travelEll,
  wormholePresetById,
  wormholePresetToConfig,
  type WormholePresetId,
  type WormholeViewId,
} from './params';

/**
 * Phase 5：理論ラボ — 通過可能ワームホールとワームホール・タイムマシン（SPEC §11）。
 *
 * 単位系：喉の半径 ρ = 1（カメラ距離・形状）。表示の物理量は ρ = 1 km として換算（エネルギー密度 ∝ 1/ρ²）。
 *         タイムマシンは 年・光年（c = 1）。
 * 座標系：カメラのいる側の局所ユークリッド埋め込み（喉が原点、+Y 上）。リグの距離 = カメラの |ℓ|、
 *         リグの方位・仰角 = 喉のまわりのカメラの角度位置 ω。喉のどちら側か（side = ±1）は別に持つ。
 *         光線の計算は src/physics/wormhole.ts（CPU で LUT）と src/render/raytracer/wormholeRaytracer.ts。
 *
 * 視線：既定は喉を向く（turn = 0）。通り抜け中は進行方向（喉を抜けた後は turn = π：向こう側の宇宙を前に見る）、
 *       到着後に turn を π → 0 へ滑らかに戻して振り返る。
 *
 * UI コマンド（type 'experiment'）：preset, view, shape, dnegA, dnegM, travel, lookBack, side, grid, toneMapping,
 *   tmPlay, tmReplay, beta, tripYears, separationLy
 */

/** 表示換算に使う喉の半径 [km] */
export const DISPLAY_THROAT_KM = 1;
/** 振り返りにかかる秒数 */
const TURN_SECONDS = 2.5;
/** 撮影時の横帯の行数（1 画素が軽いので大きめ） */
const OFFLINE_STRIP_ROWS = 360;
const VISIBLE_THETA = photonTemperatureK(550e-9);

/** 空 B の回転（同じ星野を別の向きにする演出）と近くの恒星の方向 */
function skyRotationB(): THREE.Matrix3 {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(1.1, 2.3, 0.4, 'XYZ'));
  return new THREE.Matrix3().setFromMatrix4(m);
}
const STAR_DIR_B = new THREE.Vector3(0.55, 0.25, 0.8).normalize();

interface Observer {
  outward: Float64Vec3;
  fwd: Float64Vec3;
  right: Float64Vec3;
  up: Float64Vec3;
}

const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

class WormholeLabExperiment implements ExperimentModule {
  readonly id = 'wormhole-lab';
  readonly titleKey = 'experiments.wormholeLab.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.whMetric', badge: 'THEORETICAL' },
    { elementKey: 'badges.whExoticMatter', badge: 'THEORETICAL' },
  ];
  readonly unitSystem = {
    lengthUnit: 'km' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: DISPLAY_THROAT_KM,
    descriptionKey: 'experiments.wormholeLab.units',
  };

  private view: WormholeViewId = 'traverse';
  private shape: WormholeShape = 'ellis';
  private dnegA = DNEG_A_RANGE.default;
  private dnegM = DNEG_M_RANGE.default;
  /** カメラが喉のどちら側か（+1：A、−1：B） */
  private side = 1;
  private grid = false;
  private toneMapping: ToneMappingMode = 'cinematic';
  private preset: WormholePresetId | null = null;
  private cameraDefaults = { ell: CAMERA_ELL_RANGE.default, elevationDeg: 8, yawDeg: 0 };
  // タイムマシン
  private tm: TimeMachineParams = { beta: BETA_RANGE.default, tripYears: TRIP_RANGE.default, separationLy: SEPARATION_RANGE.default };
  private tmElapsed = 0;
  private tmPlaying = true;
  /** タイムマシンの一時停止中のコマ送りの要求（ADR 0019） */
  private stepRequested = false;
  // 通り抜け・振り返り
  private travel: { l0: number; t: number } | null = null;
  private turn = 0;
  private turnTarget = 0;
  private turnFrom = 0;
  private turnT = 1;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private raytracer: WormholeRaytracer | null = null;
  private post: HdrPostPipeline | null = null;
  private lutKey = '';
  /** 直近の step で使ったカメラの符号付き ℓ [ρ] */
  private currentEll = CAMERA_ELL_RANGE.default;
  private observer: Observer | null = null;
  private prevFwd: Float64Vec3 | null = null;
  private motion = 0;
  private realtimeBackup: { tmElapsed: number; tmPlaying: boolean } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.raytracer = new WormholeRaytracer(this.noise, this.bbLut);
    this.post = new HdrPostPipeline(ctx.renderer);
    const u = this.raytracer.uniforms;
    u.uSkyCube.value = this.skyCube.texture;
    u.uSkyCubeLdr.value = this.skyCube.encodeLdr ? 1 : 0;
    u.uBandTheta.value = VISIBLE_THETA;
    (u.uSkyRotB.value as THREE.Matrix3).copy(skyRotationB());
    (u.uStarDirB.value as THREE.Vector3).copy(STAR_DIR_B);
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    this.activateCamera(ctx);
  }

  private geometry(): WormholeGeometry {
    return { shape: this.shape, a: this.dnegA, M: this.dnegM };
  }

  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    if (oneOf(WORMHOLE_VIEWS, c.view)) this.view = c.view;
    if (oneOf(WORMHOLE_SHAPES, c.shape)) this.shape = c.shape;
    if (oneOf(WORMHOLE_PRESET_IDS, c.preset)) this.preset = c.preset;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (typeof c.dnegA === 'number') this.dnegA = clampTo(DNEG_A_RANGE, c.dnegA);
    if (typeof c.dnegM === 'number') this.dnegM = clampTo(DNEG_M_RANGE, c.dnegM);
    if (typeof c.grid === 'boolean') this.grid = c.grid;
    if (typeof c.beta === 'number') this.tm = { ...this.tm, beta: clampTo(BETA_RANGE, c.beta) };
    if (typeof c.tripYears === 'number') this.tm = { ...this.tm, tripYears: clampTo(TRIP_RANGE, c.tripYears) };
    if (typeof c.separationLy === 'number') this.tm = { ...this.tm, separationLy: clampTo(SEPARATION_RANGE, c.separationLy) };
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      ell: typeof c.cameraEll === 'number' ? clampSignedEll(c.cameraEll) : this.cameraDefaults.ell,
      elevationDeg: pick(c.elevationDeg, 8),
      yawDeg: pick(c.yawDeg, 0),
    };
    this.tmElapsed = 0;
    this.tmPlaying = true;
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    rig.target = [0, 0, 0];
    rig.setLimits(CAMERA_ELL_RANGE.min, CAMERA_ELL_RANGE.max);
    rig.distance = Math.abs(d.ell);
    rig.yaw = THREE.MathUtils.degToRad(d.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(d.elevationDeg);
    this.side = d.ell < 0 ? -1 : 1;
    this.travel = null;
    this.turn = 0;
    this.turnTarget = 0;
    this.turnT = 1;
    this.resetMotion();
  }

  private resetMotion(): void {
    this.prevFwd = null;
    this.post?.resetHistory();
  }

  private startTurn(target: number): void {
    this.turnFrom = this.turn;
    this.turnTarget = target;
    this.turnT = 0;
  }

  /** タイムマシンの再生が終わりまで進んだか（ADR 0019） */
  private tmFinished(): boolean {
    return this.tmElapsed >= TIME_MACHINE_PLAY_SECONDS;
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type === 'time') {
      // 下の帯はタイムマシンの視点だけ（ADR 0019）。帯の操作を tmPlay／tmReplay へ読み替える
      if (this.view !== 'time_machine') return;
      const finished = this.tmFinished();
      const intent = playbackIntent(command.action, !this.tmPlaying || finished, finished);
      if (intent === 'step') this.stepRequested = true;
      else if (intent === 'replay') this.handleCommand(ctx, { type: 'experiment', name: 'tmReplay' });
      else if (intent) this.handleCommand(ctx, { type: 'experiment', name: 'tmPlay', value: intent === 'play' });
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    const num = (r: { min: number; max: number; default: number }) => (typeof v === 'number' ? clampTo(r, v) : null);
    switch (command.name) {
      case 'preset': {
        const p = typeof v === 'string' ? wormholePresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(wormholePresetToConfig(p));
        this.activateCamera(ctx);
        return;
      }
      case 'view':
        if (typeof v === 'string' && (WORMHOLE_VIEWS as readonly string[]).includes(v)) {
          this.view = v as WormholeViewId;
          this.preset = null;
          if (this.view === 'time_machine') {
            this.tmElapsed = 0;
            this.tmPlaying = true;
          }
        }
        return;
      case 'shape':
        if (typeof v === 'string' && (WORMHOLE_SHAPES as readonly string[]).includes(v)) this.shape = v as WormholeShape;
        break;
      case 'dnegA': {
        const x = num(DNEG_A_RANGE);
        if (x !== null) this.dnegA = x;
        break;
      }
      case 'dnegM': {
        const x = num(DNEG_M_RANGE);
        if (x !== null) this.dnegM = x;
        break;
      }
      case 'travel':
        if (!this.travel) {
          this.travel = { l0: this.side * Math.max(ctx.cameraRig.distance, 2), t: 0 };
          this.turn = 0;
          this.turnTarget = 0;
          this.turnT = 1;
        }
        return;
      case 'lookBack':
        if (!this.travel) this.startTurn(this.turnTarget > Math.PI / 2 ? 0 : Math.PI);
        return;
      case 'side':
        if (!this.travel && (v === 1 || v === -1)) this.side = v;
        break;
      case 'grid':
        if (typeof v === 'boolean') this.grid = v;
        break;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        break;
      case 'tmPlay':
        if (typeof v === 'boolean') {
          this.tmPlaying = v;
          if (v && this.tmElapsed >= TIME_MACHINE_PLAY_SECONDS) this.tmElapsed = 0;
        }
        return;
      case 'tmReplay':
        this.tmElapsed = 0;
        this.tmPlaying = true;
        return;
      case 'beta': {
        const x = num(BETA_RANGE);
        if (x !== null) this.tm = { ...this.tm, beta: x };
        return;
      }
      case 'tripYears': {
        const x = num(TRIP_RANGE);
        if (x !== null) this.tm = { ...this.tm, tripYears: x };
        return;
      }
      case 'separationLy': {
        const x = num(SEPARATION_RANGE);
        if (x !== null) this.tm = { ...this.tm, separationLy: x };
        return;
      }
      default:
        return;
    }
    this.preset = null;
    this.post?.resetHistory();
  }

  /** 符号付きのカメラ位置 ℓ [ρ] */
  private cameraEll(ctx: EngineContext): number {
    if (this.travel) return travelEll(this.travel.l0, this.travel.t / TRAVEL_SECONDS);
    return this.side * ctx.cameraRig.distance;
  }

  private buildObserver(ctx: EngineContext): Observer {
    const rig = ctx.cameraRig;
    const outward = vec3Normalize(vec3Sub(rig.position(), rig.target));
    const f0: Float64Vec3 = [-outward[0], -outward[1], -outward[2]];
    const r0 = vec3Normalize(vec3Cross(f0, [0, 1, 0]));
    const up = vec3Cross(r0, f0);
    const c = Math.cos(this.turn);
    const s = Math.sin(this.turn);
    const fwd: Float64Vec3 = [c * f0[0] + s * r0[0], c * f0[1] + s * r0[1], c * f0[2] + s * r0[2]];
    const right: Float64Vec3 = [c * r0[0] - s * f0[0], c * r0[1] - s * f0[1], c * r0[2] - s * f0[2]];
    return { outward, fwd, right, up };
  }

  /** LUT は |ℓ| を量子化してから作る（通り抜け中も毎フレーム数 ms で済むように。0.4 % の差は画面上で見えない） */
  private updateLut(s: number): void {
    const rt = this.raytracer;
    if (!rt) return;
    const sq = s < 0.05 ? Math.round(s / 0.001) * 0.001 : Math.exp(Math.round(Math.log(s) / 0.004) * 0.004);
    const key = `${this.shape}|${this.dnegA}|${this.dnegM}|${sq}`;
    if (key === this.lutKey) return;
    const lut = buildWormholeLut(sq, this.geometry());
    rt.setLut(lut.data, lut.half, lut.psiCrit);
    this.lutKey = key;
  }

  step(ctx: EngineContext, dt: number): void {
    const rt = this.raytracer;
    if (!rt) return;
    const rig = ctx.cameraRig;

    if (this.travel) {
      const prevEll = this.cameraEll(ctx);
      this.travel.t += dt;
      const ell = this.cameraEll(ctx);
      if (Math.sign(ell) !== Math.sign(prevEll) && ell !== 0) {
        // 喉を抜けた：向こう側の局所埋め込みでは進行方向が外向きになる（turn = π）
        this.side = ell < 0 ? -1 : 1;
        this.turn = Math.PI;
        this.turnTarget = Math.PI;
      }
      rig.distance = Math.max(CAMERA_ELL_RANGE.min, Math.abs(ell));
      if (this.travel.t >= TRAVEL_SECONDS) {
        this.side = ell < 0 ? -1 : 1;
        this.travel = null;
        this.startTurn(0);
      }
    }
    if (this.turnT < 1) {
      this.turnT = Math.min(1, this.turnT + dt / TURN_SECONDS);
      this.turn = this.turnFrom + (this.turnTarget - this.turnFrom) * smooth(this.turnT);
    }
    const tmDt = playbackDt(this.tmPlaying, this.stepRequested && !ctx.capture, dt);
    this.stepRequested = false;
    if (this.view === 'time_machine' && tmDt > 0) {
      this.tmElapsed = Math.min(TIME_MACHINE_PLAY_SECONDS, this.tmElapsed + tmDt);
      if (this.tmElapsed >= TIME_MACHINE_PLAY_SECONDS) this.tmPlaying = false;
    }

    this.currentEll = this.cameraEll(ctx);
    this.updateLut(Math.abs(this.currentEll));
    const obs = this.buildObserver(ctx);
    this.observer = obs;
    const u = rt.uniforms;
    u.uSide.value = this.side;
    u.uGrid.value = this.grid ? 1 : 0;

    // TAA 用の動き量（視線の変化 ＋ 通り抜け・ズーム中は常に動いているとみなす）
    const pixelAngle = (2 * Math.tan(THREE.MathUtils.degToRad(WORMHOLE_FOV_DEG) / 2)) / Math.max(ctx.drawingBufferHeight, 1);
    if (this.prevFwd) {
      const ang = Math.acos(Math.min(1, Math.max(-1, vec3Dot(this.prevFwd, obs.fwd))));
      this.motion = Math.min(1, Math.max(0, (ang / pixelAngle - 0.25) / 3));
    }
    if (this.travel) this.motion = 1;
    this.prevFwd = obs.fwd;
  }

  private applyObserver(obs: Observer, aspect: number, heightPx: number): void {
    const u = this.raytracer!.uniforms;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(WORMHOLE_FOV_DEG) / 2);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = aspect;
    u.uPixelAngle.value = (2 * tanHalf) / Math.max(heightPx, 1);
    (u.uCamRight.value as THREE.Vector3).set(...obs.right);
    (u.uCamUp.value as THREE.Vector3).set(...obs.up);
    (u.uCamForward.value as THREE.Vector3).set(...obs.fwd);
    (u.uOutward.value as THREE.Vector3).set(...obs.outward);
  }

  private configurePost(post: HdrPostPipeline): void {
    post.exposure = 0.9;
    post.band = BAND_INDEX.visible;
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.35;
    post.bloomThreshold = 0.9;
    post.bloomKnee = 0.6;
    post.vignette = 0.3;
  }

  render(ctx: EngineContext): void {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || !this.observer) return;
    this.skyCube?.ensureBaked(ctx.renderer, BAND_INDEX.visible, VISIBLE_THETA);
    post.setQuality(ctx.quality);
    post.setSize(ctx.drawingBufferWidth, ctx.drawingBufferHeight);
    const j = post.beginFrame();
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

  // ── 撮影モード ──────────────────────────────────────────────

  beginCapture(): void {
    this.realtimeBackup = { tmElapsed: this.tmElapsed, tmPlaying: this.tmPlaying };
    this.tmElapsed = 0;
    this.tmPlaying = true;
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.tmElapsed = b.tmElapsed;
      this.tmPlaying = b.tmPlaying;
    }
    this.post?.releaseOffline();
    this.resetMotion();
  }

  captureCameraSnapshot(ctx: EngineContext): CameraKeyframe {
    const rig = ctx.cameraRig;
    return { timeSec: 0, view: 'wormhole', distance: rig.distance, yaw: rig.yaw, pitch: rig.pitch, target: [0, 0, 0] };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    if (f.view !== 'wormhole' || this.travel) return;
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || !this.observer) throw new Error('wormhole-lab: not ready for offline rendering');
    const renderer = ctx.renderer;
    this.skyCube?.ensureBaked(renderer, BAND_INDEX.visible, VISIBLE_THETA);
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
    if (this.view === 'time_machine') {
      push('tmClockA', v.tmClockA);
      push('tmClockB', v.tmClockB);
      push('tmLag', v.tmLag);
      push('tmStatus', v.tmStatus);
    } else {
      push('whSide', v.whSide);
      push('whEll', v.whEll);
      push('whThroatAngleDeg', v.whThroatAngleDeg);
    }
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  telemetry(): TelemetryFrame {
    const g = this.geometry();
    const ell = this.currentEll;
    const values: Record<string, TelemetryValue> = {
      whShape: `@wormholeLab.shapes.${this.shape}`,
      whSide: `@wormholeLab.sides.${this.side > 0 ? 'a' : 'b'}`,
      whEll: ell,
      whEllKm: ell * DISPLAY_THROAT_KM,
      whRadius: wormholeRadius(ell, g),
      whThroatAngleDeg: THREE.MathUtils.radToDeg(criticalPsi(Math.abs(ell), g)),
      whClockRate: 1,
    };
    const throat = wormholeStressSI(0, g, DISPLAY_THROAT_KM * 1000);
    const here = wormholeStressSI(ell, g, DISPLAY_THROAT_KM * 1000);
    values.whThroatEnergyDensity = throat.energyDensityJm3;
    values.whNecHere = here.energyDensityJm3 + here.radialPressurePa;
    const necMin = wormholeNecMinimumSI(g, DISPLAY_THROAT_KM * 1000);
    values.whNecMin = necMin.valueJm3;
    values.whNecMinEll = necMin.ell;
    if (this.travel) values.whTravelProgress = Math.min(1, this.travel.t / TRAVEL_SECONDS);

    const tmYears = timeMachineYearsAt(this.tm, this.tmElapsed);
    const horizon = chronologyHorizonYears(this.tm);
    if (this.view === 'time_machine') {
      values.tmClockA = tmYears;
      values.tmClockB = mouthBProperTime(this.tm, tmYears);
      values.tmLag = mouthClockLag(this.tm, tmYears);
      values.tmTotalLag = totalClockLag(this.tm);
      values.tmGamma = lorentzFactor(this.tm.beta);
      values.tmLightTime = this.tm.separationLy;
      values.tmMouthDistance = mouthBPosition(this.tm, tmYears);
      values.tmLoopGain = loopTimeGain(this.tm, tmYears);
      values.tmHorizon = horizon ?? '@wormholeLab.noHorizon';
      values.tmStatus =
        horizon === null
          ? '@wormholeLab.status.never'
          : tmYears >= horizon
            ? '@wormholeLab.status.ctc'
            : '@wormholeLab.status.before';
    }
    return {
      values,
      badges: this.currentBadges(),
      time: this.view === 'time_machine' ? playbackTimeTelemetry(!this.tmPlaying || this.tmFinished()) : undefined,
      state: {
        view: this.view,
        shape: this.shape,
        dnegA: this.dnegA,
        dnegM: this.dnegM,
        cameraEll: Number(ell.toFixed(3)),
        side: this.side,
        traveling: this.travel !== null,
        lookingBack: this.turnTarget > Math.PI / 2,
        grid: this.grid,
        toneMapping: this.toneMapping,
        preset: this.preset ?? '',
        beta: this.tm.beta,
        tripYears: this.tm.tripYears,
        separationLy: this.tm.separationLy,
        tmYears,
        tmHorizon: horizon ?? -1,
        tmPlaying: this.tmPlaying,
        floatTargets: this.post?.supportsFloat ?? true,
      },
    };
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [];
    const add = (badge: BadgeEntry['badge'], ...keys: string[]) => {
      for (const k of keys) list.push({ elementKey: `badges.${k}`, badge });
    };
    if (this.view === 'time_machine') add('ESTABLISHED', 'tmTwinClock', 'tmLightTravel');
    add('THEORETICAL', 'whMetric', 'whGeodesics', 'whExoticMatter');
    if (this.view === 'time_machine') add('THEORETICAL', 'tmThroatSync', 'tmCtc', 'tmChronologyProtection');
    add('APPROXIMATION', 'whNoDoppler');
    if (this.view === 'time_machine') add('APPROXIMATION', 'tmInstantTurn');
    add(this.toneMapping === 'scientific' ? 'APPROXIMATION' : 'ILLUSTRATIVE', this.toneMapping === 'scientific' ? 'toneMapScientific' : 'toneMapCinematic');
    add('ILLUSTRATIVE', 'whSkyB', 'milkyWay', 'proceduralStars');
    if (this.grid) add('ILLUSTRATIVE', 'whGrid');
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

export default function createWormholeLab(): ExperimentModule {
  return new WormholeLabExperiment();
}
