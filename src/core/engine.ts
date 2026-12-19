import { POST_SETTINGS } from '../render/post/autoExposure';
import { classifyGpu, initialQuality, loadSavedQuality, rendererString, saveQuality, type GpuClass } from './gpuTier';
import * as THREE from 'three';
import { evaluateCameraPath, type CameraKeyframe } from './cameraPath';
import { OrbitCameraRig } from './cameraRig';
import { DynamicResolutionController } from './dynamicResolution';
import type { Float64Vec3 } from './floatingOrigin';
import { nextMacrotask, waitForGpu } from './gpuYield';
import { createLoadProgressTracker, yieldToPaint, type LoadProgressCallback } from './loadProgress';
import { TelemetryStore } from './telemetryStore';
import { TimeController } from './timeController';
import {
  renderScaleForQuality,
  type CaptureClock,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type EngineTelemetry,
  type ExperimentModule,
  type PickInfo,
  type PresetConfig,
  type QualityPreset,
  type TelemetryFrame,
} from './types';

/** キャンバスのクリック（選択）と右クリック（メニュー）。HUD が受け取り、engine.pick で点を解釈する（ADR 0014） */
export interface CanvasPointerEvent {
  /** hover：ボタンを押していない移動（約 15 Hz に間引く）。leave：キャンバスの外へ */
  kind: 'click' | 'menu' | 'hover' | 'leave';
  clientX: number;
  clientY: number;
}

/** 撮影セッション（CoreEngine.runOffline）の設定 */
export interface OfflineSessionOptions {
  width: number;
  height: number;
  fps: number;
  seed: number;
  samplesPerFrame: number;
  cancel: { throwIfCancelled(): void };
}

/** 撮影セッション中に使える API。renderFrame は k = 0, 1, 2, … の順に呼ぶこと（落下は dt = 1/fps で逐次積分するため）。 */
export interface OfflineSessionApi {
  readonly width: number;
  readonly height: number;
  /**
   * フレーム k（映像時刻 k / fps）を描き、上から下への行順の RGBA8（sRGB 済み）を返す。
   * 戻り値のバッファは次の renderFrame で上書きされる（すぐに消費すること）。
   */
  renderFrame(k: number, keyframe: CameraKeyframe | null): Promise<Uint8ClampedArray>;
  /** 直前に描いたフレームの字幕用数値 */
  subtitleData(): CaptureSubtitleData | null;
}

const EMPTY_FRAME: TelemetryFrame = { values: {}, badges: [] };

export function initialEngineTelemetry(): EngineTelemetry {
  return {
    fps: 0,
    frameTimeMs: 0,
    cpuTimeMs: 0,
    renderScale: 0.75,
    drawingBufferWidth: 0,
    drawingBufferHeight: 0,
    quality: 'medium',
    physicsHz: 0,
    publishHz: 0,
    reactHz: 0,
    experimentId: null,
    experiment: EMPTY_FRAME,
    error: null,
    contextLost: false,
    dynamicResolution: false,
    captureSupported: false,
    pathPreviewing: false,
  };
}

export class WebGL2UnavailableError extends Error {
  constructor() {
    super('webgl2-unavailable');
  }
}

/**
 * Core Engine（SPEC §5）。React から完全に独立し、rAF ループで実験モジュールを駆動する。
 * UI との接点は dispatch()（コマンド入力）と TelemetryStore（出力）のみ。
 */
export class CoreEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly rig = new OrbitCameraRig();
  readonly store: TelemetryStore<EngineTelemetry>;

  private readonly canvas: HTMLCanvasElement;
  private module: ExperimentModule | null = null;
  private loadToken = 0;
  private rafId = 0;
  private running = false;
  private disposed = false;
  private quality: QualityPreset = 'medium';
  private gpuClass: GpuClass = 'unknown';
  private qualitySource: 'saved' | 'gpu' | 'user' = 'gpu';
  private renderScale = 0.75;
  private readonly commandQueue: EngineCommand[] = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly cleanupFns: (() => void)[] = [];
  private startTime = 0;
  private lastFrameTime = -1;
  /** コンテキスト喪失復帰のため、最後に読み込んだ実験のファクトリとプリセットを保持 */
  private lastFactory: (() => Promise<ExperimentModule>) | null = null;
  private lastPreset: PresetConfig | undefined = undefined;
  private contextLost = false;
  /** 動的解像度（SPEC §2）。既定は OFF。ON の間は品質プリセットの倍率を上限として段階的に増減する。 */
  private dynamicResolution = false;
  private readonly dynRes = new DynamicResolutionController({ targetMs: 33.3, minScale: 0.4 });
  /** 時間制御（SPEC §5.2）：リアルタイムでは実時間で進み、撮影中は決定的時刻 t = k / fps（固定シード）に切り替わる */
  readonly time = new TimeController();
  /** カメラパスのリアルタイム・プレビュー（映像時刻 t は実時間で進める） */
  private pathPreview: { frames: CameraKeyframe[]; t: number; end: number } | null = null;
  /** 撮影セッション中（rAF ループは停止している） */
  private offlineActive = false;
  /** 撮影中にコンテキスト喪失→復帰した（撮影は中断させる） */
  private offlineAborted = false;
  private frameWaiters: (() => void)[] = [];

  // 計測
  private frameTimeEma = 16.7;
  private cpuTimeEma = 0;
  private fps = 0;
  private physicsHz = 0;
  private framesInWindow = 0;
  private stepsInWindow = 0;
  private windowStart = 0;

  constructor(canvas: HTMLCanvasElement, store?: TelemetryStore<EngineTelemetry>) {
    this.canvas = canvas;
    this.store = store ?? new TelemetryStore<EngineTelemetry>(initialEngineTelemetry());

    // WebGL2 の確認（three.js r163+ は WebGL2 専用だが、明示的に確認してわかりやすいエラーにする）
    const probe = typeof WebGL2RenderingContext !== 'undefined';
    if (!probe) throw new WebGL2UnavailableError();
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
        logarithmicDepthBuffer: true,
        alpha: false,
      });
    } catch {
      throw new WebGL2UnavailableError();
    }
    if (!(this.renderer.getContext() instanceof WebGL2RenderingContext)) {
      this.renderer.dispose();
      throw new WebGL2UnavailableError();
    }
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.01, 1e4);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(canvas);
    this.installInput();
    this.installContextLossHandlers();
    // 品質の既定：保存した選択、なければ GPU の種類から（ADR 0027 §2.1）
    this.gpuClass = classifyGpu(rendererString(this.renderer.getContext()));
    const init = initialQuality(loadSavedQuality(), this.gpuClass);
    this.qualitySource = init.source;
    this.applyQuality(init.quality);
  }

  get context(): EngineContext {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return {
      renderer: this.renderer,
      camera: this.camera,
      cameraRig: this.rig,
      quality: this.quality,
      renderScale: this.renderScale,
      drawingBufferWidth: size.x,
      drawingBufferHeight: size.y,
      elapsedSeconds: (performance.now() - this.startTime) / 1000,
    };
  }

  private flushFrameWaiters(): void {
    if (this.frameWaiters.length === 0) return;
    const waiters = this.frameWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  private waitForNextFrame(): Promise<void> {
    if (!this.running || this.disposed || this.contextLost) return Promise.resolve();
    return new Promise((resolve) => {
      this.frameWaiters.push(resolve);
    });
  }

  /** 実験モジュールを（動的 import 済みのファクトリから）読み込む */
  async loadExperiment(
    factory: () => Promise<ExperimentModule>,
    preset?: PresetConfig,
    onProgress?: LoadProgressCallback,
  ): Promise<void> {
    this.lastFactory = factory;
    this.lastPreset = preset;
    const token = ++this.loadToken;
    this.flushFrameWaiters();

    const tracker = createLoadProgressTracker((p) => {
      if (!this.disposed && token === this.loadToken) onProgress?.(p);
    });

    tracker.report('module', 0.06);
    const mod = await factory();
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }

    tracker.report('resources', 0.2);
    await yieldToPaint();
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }

    await mod.load(this.context, (sub, detailKey) => tracker.reportSub('resources', 0.2, 0.7, sub, detailKey));
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }

    tracker.report('setup', 0.72);
    await yieldToPaint();
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }

    this.module?.dispose();
    this.module = null;
    try {
      mod.setup(this.context, preset);
    } catch (e) {
      mod.dispose();
      throw e;
    }

    tracker.report('render', 0.8);
    await yieldToPaint();
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }

    this.module = mod;
    await this.waitForNextFrame();
    if (this.disposed || token !== this.loadToken) return;

    tracker.report('done', 1);
  }

  start(): void {
    if (this.running || this.disposed || this.contextLost) return;
    this.running = true;
    this.lastFrameTime = -1;
    this.startTime = performance.now();
    this.windowStart = this.startTime;
    this.rafId = requestAnimationFrame(this.frame);
  }

  /** UI からのコマンド。次フレームの先頭で処理する（ループ外の状態を直接書き換えない）。 */
  dispatch(command: EngineCommand): void {
    this.commandQueue.push(command);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.flushFrameWaiters();
    this.resizeObserver.disconnect();
    for (const fn of this.cleanupFns) fn();
    this.module?.dispose();
    this.module = null;
    this.store.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);
    const cpuStart = performance.now();

    const dt = this.lastFrameTime < 0 ? 1 / 60 : Math.min((now - this.lastFrameTime) / 1000, 0.1);
    const frameMs = this.lastFrameTime >= 0 ? now - this.lastFrameTime : Number.NaN;
    if (this.lastFrameTime >= 0) {
      this.frameTimeEma += (frameMs - this.frameTimeEma) * 0.1;
    }
    this.lastFrameTime = now;

    this.processCommands();
    this.time.advanceRealtime(dt);
    if (this.dynamicResolution) {
      const s = this.dynRes.update(frameMs);
      if (s !== this.renderScale) this.setRenderScale(s);
    }
    this.updatePathPreview(dt);
    this.rig.applyTo(this.camera);

    const ctx = this.context;
    let error: string | null = null;
    if (this.module) {
      try {
        this.module.step(ctx, dt);
        this.stepsInWindow++;
        this.renderer.setRenderTarget(null);
        this.renderer.clear(true, true, true);
        this.module.render?.(ctx);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    } else {
      this.renderer.clear(true, true, true);
    }
    this.flushFrameWaiters();

    const cpu = performance.now() - cpuStart;
    this.cpuTimeEma += (cpu - this.cpuTimeEma) * 0.1;
    this.framesInWindow++;
    const elapsed = now - this.windowStart;
    if (elapsed >= 1000) {
      this.fps = (this.framesInWindow * 1000) / elapsed;
      this.physicsHz = (this.stepsInWindow * 1000) / elapsed;
      this.framesInWindow = 0;
      this.stepsInWindow = 0;
      this.windowStart = now;
    }

    this.store.publish({
      fps: this.fps,
      frameTimeMs: this.frameTimeEma,
      cpuTimeMs: this.cpuTimeEma,
      renderScale: this.renderScale,
      drawingBufferWidth: ctx.drawingBufferWidth,
      drawingBufferHeight: ctx.drawingBufferHeight,
      quality: this.quality,
      gpuClass: this.gpuClass,
      qualitySource: this.qualitySource,
      autoExposure: POST_SETTINGS.autoExposure,
      exposureEv: POST_SETTINGS.exposureEv,
      physicsHz: this.physicsHz,
      publishHz: this.store.publishCountPerSec,
      reactHz: this.store.notifyCountPerSec,
      experimentId: this.module?.id ?? null,
      experiment: this.module ? this.module.telemetry() : EMPTY_FRAME,
      error,
      contextLost: false,
      dynamicResolution: this.dynamicResolution,
      captureSupported: this.captureSupported,
      pathPreviewing: this.pathPreview !== null,
    });
  };

  // ── 撮影モード（Milestone 1C, SPEC §9.2）──────────────────────────────────

  /** 読み込み中の実験が撮影（オフライン描画＋カメラキーフレーム）に対応しているか */
  get captureSupported(): boolean {
    const m = this.module;
    return (
      !!m &&
      typeof m.renderOfflineFrame === 'function' &&
      typeof m.applyCameraKeyframe === 'function' &&
      typeof m.captureCameraSnapshot === 'function'
    );
  }

  get experimentId(): string | null {
    return this.module?.id ?? null;
  }

  get isOfflineActive(): boolean {
    return this.offlineActive;
  }

  /** 現在のカメラリグ＋視点状態をキーフレームとして取得（読み取りのみ。撮影非対応の実験では null） */
  snapshotCamera(): CameraKeyframe | null {
    const m = this.module;
    if (!m?.captureCameraSnapshot) return null;
    return m.captureCameraSnapshot(this.context);
  }

  /** リアルタイムループ（rAF）を一時停止（撮影中に rAF と GPU を取り合わないため） */
  pauseLoop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  /** 一時停止したループを再開（経過時間の起点 startTime は保つ） */
  resumeLoop(): void {
    if (this.running || this.disposed || this.contextLost) return;
    this.running = true;
    this.lastFrameTime = -1;
    this.rafId = requestAnimationFrame(this.frame);
  }

  /**
   * 撮影セッション。リアルタイムループを止め、TimeController を決定的モード（t = k / fps, 固定シード）へ切り替え、
   * オフライン出力ターゲット（RGBA8, width×height）を確保してから body を実行する。
   * 終了時（成功・キャンセル・例外のいずれでも）は実験の状態・カメラリグ（向き・距離・制限）・カメラのアスペクト比を
   * 撮影前に戻し、一時ターゲットを解放してリアルタイムループを再開する。表示中のキャンバスの解像度は変更しない。
   */
  async runOffline<T>(opts: OfflineSessionOptions, body: (api: OfflineSessionApi) => Promise<T>): Promise<T> {
    const mod = this.module;
    if (!mod || !this.captureSupported) throw new Error('capture-unsupported');
    if (this.offlineActive) throw new Error('capture-busy');
    if (this.contextLost || this.disposed) throw new Error('context-lost');
    const { width, height, fps, seed, samplesPerFrame, cancel } = opts;

    this.offlineActive = true;
    this.offlineAborted = false;
    const wasRunning = this.running;
    this.pauseLoop();
    this.pathPreview = null;
    // 撮影前に溜まっていた UI コマンドは先に反映しておく（撮影中は処理しない）
    this.processCommands();

    const rig = this.rig;
    const rigBackup = {
      target: [rig.target[0], rig.target[1], rig.target[2]] as Float64Vec3,
      yaw: rig.yaw,
      pitch: rig.pitch,
      distance: rig.distance,
      minDistance: rig.minDistance,
      maxDistance: rig.maxDistance,
    };
    const aspectBackup = this.camera.aspect;
    const outTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      generateMipmaps: false,
    });
    const raw = new Uint8Array(width * height * 4);
    const pixels = new Uint8ClampedArray(width * height * 4);
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const yieldToBrowser = async () => {
      await waitForGpu(gl);
      await nextMacrotask();
    };

    this.time.setDeterministic(fps, seed);
    // ボリューム開始位置・ディザの決定的オフセット（固定シードの最初の乱数）
    const seedOffset = Math.floor(this.time.random() * 64);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    let began = false;
    try {
      mod.beginCapture?.(this.offlineContext(width, height, { frameIndex: 0, fps, timeSec: 0, seed }));
      began = true;
      const api: OfflineSessionApi = {
        width,
        height,
        renderFrame: async (k, keyframe) => {
          cancel.throwIfCancelled();
          if (this.disposed || this.contextLost || this.offlineAborted || this.module !== mod) throw new Error('context-lost');
          this.time.setFrame(k);
          const capture: CaptureClock = { frameIndex: k, fps, timeSec: this.time.frameTime(k), seed };
          const ctx = this.offlineContext(width, height, capture);
          if (keyframe) mod.applyCameraKeyframe?.(ctx, keyframe);
          this.rig.applyTo(this.camera);
          mod.step(ctx, k === 0 ? 0 : 1 / fps);
          await mod.renderOfflineFrame!(ctx, {
            width,
            height,
            samplesPerFrame,
            frameIndex: k,
            seedOffset,
            outTarget,
            yieldToBrowser,
            throwIfCancelled: () => cancel.throwIfCancelled(),
          });
          if (this.contextLost || this.offlineAborted) throw new Error('context-lost');
          await waitForGpu(gl);
          await this.readPixels(outTarget, width, height, raw);
          // WebGL は下の行から → 2D キャンバス（ImageData）は上の行から
          const row = width * 4;
          for (let y = 0; y < height; y++) pixels.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
          return pixels;
        },
        subtitleData: () => mod.subtitleOverlayData?.() ?? null,
      };
      return await body(api);
    } finally {
      if (began) {
        try {
          mod.endCapture?.(this.context);
        } catch {
          // 破棄済みモジュール（コンテキスト復帰後）でも復帰処理を続ける
        }
      }
      outTarget.dispose();
      this.time.setRealtime();
      rig.target = rigBackup.target;
      rig.yaw = rigBackup.yaw;
      rig.pitch = rigBackup.pitch;
      rig.setLimits(rigBackup.minDistance, rigBackup.maxDistance);
      rig.distance = rigBackup.distance;
      this.camera.aspect = aspectBackup;
      this.camera.updateProjectionMatrix();
      this.renderer.setRenderTarget(null);
      this.offlineActive = false;
      if ((wasRunning || this.offlineAborted) && !this.disposed && !this.contextLost) this.resumeLoop();
      this.offlineAborted = false;
    }
  }

  private offlineContext(width: number, height: number, capture: CaptureClock): EngineContext {
    return {
      renderer: this.renderer,
      camera: this.camera,
      cameraRig: this.rig,
      quality: this.quality,
      renderScale: 1,
      drawingBufferWidth: width,
      drawingBufferHeight: height,
      elapsedSeconds: capture.timeSec,
      capture,
    };
  }

  private async readPixels(target: THREE.WebGLRenderTarget, width: number, height: number, out: Uint8Array): Promise<void> {
    const r = this.renderer as THREE.WebGLRenderer & { readRenderTargetPixelsAsync?: THREE.WebGLRenderer['readRenderTargetPixelsAsync'] };
    if (typeof r.readRenderTargetPixelsAsync === 'function') {
      await r.readRenderTargetPixelsAsync(target, 0, 0, width, height, out);
    } else {
      this.renderer.readRenderTargetPixels(target, 0, 0, width, height, out);
    }
  }

  /** カメラパスのプレビュー：実時間で映像時刻を進め、補間したキーフレームを実験へ適用 */
  private updatePathPreview(dt: number): void {
    const p = this.pathPreview;
    if (!p) return;
    const m = this.module;
    if (!m?.applyCameraKeyframe) {
      this.pathPreview = null;
      return;
    }
    p.t = Math.min(p.t + dt, p.end);
    const k = evaluateCameraPath(p.frames, p.t);
    if (k) m.applyCameraKeyframe(this.context, k);
    if (p.t >= p.end) this.pathPreview = null;
  }

  /**
   * WebGL コンテキスト喪失と復帰（SPEC §2）。
   *   lost    ：preventDefault()（復帰を許可）→ rAF ループ停止 → TelemetryStore に contextLost を通知。
   *   restored：three.js は内部状態（拡張・キャッシュ）を自前で再初期化するが、実験モジュールが持つ GPU リソース
   *             （ベイク済みキューブマップ・LUT・HDR レンダーターゲット・TAA 履歴）の中身は失われているため、
   *             実験モジュールを破棄し、直前の状態（telemetry().state をプリセットに上書き）で読み込み直してからループを再開する。
   */
  private installContextLossHandlers(): void {
    const c = this.canvas;
    const lost = (e: Event) => {
      e.preventDefault();
      if (this.disposed) return;
      this.contextLost = true;
      this.running = false;
      cancelAnimationFrame(this.rafId);
      this.flushFrameWaiters();
      this.store.publish({ ...this.store.getLatest(), contextLost: true, error: null });
    };
    const restored = () => {
      if (this.disposed) return;
      const factory = this.lastFactory;
      const state = this.module?.telemetry().state;
      const preset: PresetConfig | undefined = state ? { ...this.lastPreset, ...state } : this.lastPreset;
      // 失われたコンテキストに対する dispose は no-op だが、JS 側の参照を確実に解放する
      this.module?.dispose();
      this.module = null;
      this.contextLost = false;
      this.renderer.setPixelRatio(this.renderScale);
      this.handleResize();
      // 撮影中なら撮影を中断させ、ループの再開は runOffline の終了処理に任せる（rAF と撮影を競合させない）
      if (this.offlineActive) this.offlineAborted = true;
      else this.start();
      if (factory) {
        this.loadExperiment(factory, preset).catch((err: unknown) => {
          this.store.publish({ ...this.store.getLatest(), error: err instanceof Error ? err.message : String(err) });
        });
      }
    };
    c.addEventListener('webglcontextlost', lost, false);
    c.addEventListener('webglcontextrestored', restored, false);
    this.cleanupFns.push(() => {
      c.removeEventListener('webglcontextlost', lost, false);
      c.removeEventListener('webglcontextrestored', restored, false);
    });
  }

  private processCommands(): void {
    while (this.commandQueue.length > 0) {
      const cmd = this.commandQueue.shift()!;
      switch (cmd.type) {
        case 'setQuality':
          this.applyQuality(cmd.quality);
          this.qualitySource = 'user';
          saveQuality(cmd.quality);
          break;
        case 'setAutoExposure':
          POST_SETTINGS.autoExposure = cmd.enabled;
          POST_SETTINGS.exposureEv = Math.max(-4, Math.min(4, Number.isFinite(cmd.ev) ? cmd.ev : 0));
          break;
        case 'setDynamicResolution':
          this.dynamicResolution = cmd.enabled;
          // ON/OFF どちらでも品質プリセットの倍率から始める（OFF では従来どおり固定倍率）
          this.dynRes.reset();
          this.setRenderScale(this.dynRes.scale);
          break;
        case 'previewCameraPath': {
          const frames = cmd.keyframes ? [...cmd.keyframes] : [];
          this.pathPreview =
            frames.length > 0 && this.module?.applyCameraKeyframe ? { frames, t: 0, end: frames[frames.length - 1].timeSec } : null;
          break;
        }
        default:
          this.module?.handleCommand?.(this.context, cmd);
      }
    }
  }

  private applyQuality(q: QualityPreset): void {
    this.quality = q;
    const maxScale = renderScaleForQuality(q, window.devicePixelRatio || 1);
    this.dynRes.setMaxScale(maxScale);
    this.dynRes.reset();
    this.setRenderScale(maxScale);
  }

  private setRenderScale(scale: number): void {
    this.renderScale = scale;
    this.renderer.setPixelRatio(scale);
    this.handleResize();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.module?.onResize?.(this.context);
  }

  private installInput(): void {
    const c = this.canvas;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    // クリック（押してから 3 px 未満しか動かさずに離す）は選択として HUD に知らせる（ADR 0014 §2.1）。ドラッグは従来どおり視線
    let downX = 0;
    let downY = 0;
    let moved = false;
    // 実験が物をつかんでいるとき（ADR 0017 §2.1）：動きは視線の回転ではなく実験へ
    let grabbing = false;
    const mods = (e: PointerEvent) => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    const down = (e: PointerEvent) => {
      // 視線のドラッグは左ボタン（タッチ・ペンを含む）だけ。右ボタンはメニュー
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      grabbing = false;
      const mod = this.module;
      if (mod?.dragStart && !this.offlineActive) {
        const ndc = this.toNdc(e.clientX, e.clientY);
        try {
          grabbing = ndc !== null && mod.dragStart(ndc[0], ndc[1], mods(e));
        } catch {
          grabbing = false;
        }
      }
      lastX = downX = e.clientX;
      lastY = downY = e.clientY;
      c.setPointerCapture(e.pointerId);
    };
    let lastHover = 0;
    const move = (e: PointerEvent) => {
      if (!dragging) {
        const now = performance.now();
        if (e.pointerType === 'mouse' && now - lastHover > 66 && this.canvasListeners.size > 0 && !this.offlineActive) {
          lastHover = now;
          this.emitCanvasPointer({ kind: 'hover', clientX: e.clientX, clientY: e.clientY });
        }
        return;
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 3) moved = true;
      if (grabbing) {
        const ndc = this.toNdc(e.clientX, e.clientY, true);
        if (ndc && moved) this.module?.dragMove?.(ndc[0], ndc[1], mods(e));
        return;
      }
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (!(e.shiftKey && !this.offlineActive && this.module?.pan?.(dx, dy))) {
        const k = this.module?.rotateScale?.() ?? 1;
        this.rig.rotate(dx * k, dy * k);
      }
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = (e: PointerEvent) => {
      const wasClick = dragging && !moved && e.type === 'pointerup';
      dragging = false;
      if (grabbing) {
        grabbing = false;
        if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
        this.module?.dragEnd?.();
        // つかんだが動かさなかった：クリック（選んだ天体のダブルクリックで降りる、ADR 0035）
        if (!moved && e.type === 'pointerup') this.emitCanvasPointer({ kind: 'click', clientX: e.clientX, clientY: e.clientY });
        return;
      }
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      if (wasClick) this.emitCanvasPointer({ kind: 'click', clientX: e.clientX, clientY: e.clientY });
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const ndc = this.toNdc(e.clientX, e.clientY);
      if (ndc && !this.offlineActive && this.module?.wheel?.(ndc[0], ndc[1], e.deltaY, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })) return;
      this.rig.zoom(e.deltaY);
    };
    const menu = (e: MouseEvent) => {
      // 右クリックのメニュー：画面上の点の解釈（pick）に対応した実験だけ、ブラウザのメニューの代わりに HUD のメニューを出す
      if (!this.module?.pick || this.offlineActive || this.canvasListeners.size === 0) return;
      e.preventDefault();
      this.emitCanvasPointer({ kind: 'menu', clientX: e.clientX, clientY: e.clientY });
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('contextmenu', menu);
    const leave = (e: PointerEvent) => this.emitCanvasPointer({ kind: 'leave', clientX: e.clientX, clientY: e.clientY });
    c.addEventListener('pointerleave', leave);
    this.cleanupFns.push(() => {
      c.removeEventListener('pointerleave', leave);
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('contextmenu', menu);
    });
  }

  // ── 画面上の点の解釈（ADR 0014 §2.2）──────────────────────────────────────

  private readonly canvasListeners = new Set<(e: CanvasPointerEvent) => void>();

  /** キャンバスのクリック（選択）と右クリック（メニュー）を受け取る。戻り値で解除 */
  onCanvasPointer(listener: (e: CanvasPointerEvent) => void): () => void {
    this.canvasListeners.add(listener);
    return () => this.canvasListeners.delete(listener);
  }

  private emitCanvasPointer(e: CanvasPointerEvent): void {
    for (const fn of this.canvasListeners) fn(e);
  }

  /** クライアント座標 → 描画の NDC（キャンバスの外は null。allowOutside ならキャンバスの外も返す：ドラッグ中） */
  private toNdc(clientX: number, clientY: number, allowOutside = false): [number, number] | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (2 * (clientX - rect.left)) / rect.width - 1;
    const y = 1 - (2 * (clientY - rect.top)) / rect.height;
    if (!allowOutside && (Math.abs(x) > 1 || Math.abs(y) > 1)) return null;
    return [x, y];
  }

  /** 実験が画面上の点（クライアント座標）を解釈する。撮影中・未対応の実験・キャンバスの外は null */
  pick(clientX: number, clientY: number): PickInfo | null {
    const mod = this.module;
    if (!mod?.pick || this.offlineActive) return null;
    const ndc = this.toNdc(clientX, clientY);
    if (!ndc) return null;
    const [x, y] = ndc;
    try {
      return mod.pick(x, y);
    } catch {
      return null;
    }
  }
}
