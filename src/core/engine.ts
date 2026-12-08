import * as THREE from 'three';
import { OrbitCameraRig } from './cameraRig';
import { DynamicResolutionController } from './dynamicResolution';
import { TelemetryStore } from './telemetryStore';
import {
  renderScaleForQuality,
  type EngineCommand,
  type EngineContext,
  type EngineTelemetry,
  type ExperimentModule,
  type PresetConfig,
  type QualityPreset,
  type TelemetryFrame,
} from './types';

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
    this.applyQuality(this.quality);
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

  /** 実験モジュールを（動的 import 済みのファクトリから）読み込む */
  async loadExperiment(factory: () => Promise<ExperimentModule>, preset?: PresetConfig): Promise<void> {
    this.lastFactory = factory;
    this.lastPreset = preset;
    const token = ++this.loadToken;
    const mod = await factory();
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }
    await mod.load(this.context);
    if (this.disposed || token !== this.loadToken) {
      mod.dispose();
      return;
    }
    this.module?.dispose();
    this.module = mod;
    mod.setup(this.context, preset);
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
    if (this.dynamicResolution) {
      const s = this.dynRes.update(frameMs);
      if (s !== this.renderScale) this.setRenderScale(s);
    }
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
      physicsHz: this.physicsHz,
      publishHz: this.store.publishCountPerSec,
      reactHz: this.store.notifyCountPerSec,
      experimentId: this.module?.id ?? null,
      experiment: this.module ? this.module.telemetry() : EMPTY_FRAME,
      error,
      contextLost: false,
      dynamicResolution: this.dynamicResolution,
    });
  };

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
      this.start();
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
          break;
        case 'setDynamicResolution':
          this.dynamicResolution = cmd.enabled;
          // ON/OFF どちらでも品質プリセットの倍率から始める（OFF では従来どおり固定倍率）
          this.dynRes.reset();
          this.setRenderScale(this.dynRes.scale);
          break;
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
    const down = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      c.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      this.rig.rotate(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = (e: PointerEvent) => {
      dragging = false;
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.rig.zoom(e.deltaY);
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    this.cleanupFns.push(() => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('wheel', wheel);
    });
  }
}
