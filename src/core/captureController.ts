import { POST_SETTINGS } from '../render/post/autoExposure';
import { CameraPath, evaluateCameraPath, type CameraKeyframe } from './cameraPath';
import {
  CAPTURE_PRESETS,
  CancelFlag,
  CaptureCancelledError,
  DEFAULT_CAPTURE_SETTINGS,
  Mp4VideoRecorder,
  WebCodecsUnsupportedError,
  captureBitrate,
  captureFileName,
  runCaptureLoop,
  sanitizeCaptureSettings,
  selectH264EncoderConfig,
  totalFrameCount,
  type CaptureAspect,
  type CaptureProgress,
  type CaptureSettings,
} from './captureRecorder';
import type { CoreEngine } from './engine';
import type { CaptureSubtitleData } from './types';

/**
 * 撮影モードのコントローラ（Milestone 1C）。React の外に置き、UI は subscribe / getSnapshot（useSyncExternalStore）で購読する。
 *
 *   設定（アスペクト比・fps・尺・サンプル数・シード・字幕・HUD 非表示）とカメラキーフレームを保持し、
 *   start() で CoreEngine.runOffline（リアルタイムループ停止・決定的時刻）→ 各フレームを RGBA8 で受け取り
 *   → 2D 合成キャンバス（OffscreenCanvas）へ転写 → 字幕用数値オーバーレイ → VideoFrame → Mp4VideoRecorder（WebCodecs + mp4-muxer）。
 *   キャンセル・失敗時もエンコーダと一時レンダーターゲットを確実に解放してリアルタイム描画へ戻る。
 */

export type CapturePhase = 'idle' | 'preparing' | 'rendering' | 'finalizing' | 'done' | 'cancelled' | 'error';
export type CaptureSupport = 'unknown' | 'checking' | 'supported' | 'no-api' | 'no-h264';

export interface CaptureResult {
  url: string;
  fileName: string;
  sizeBytes: number;
  frames: number;
}

export interface CaptureState {
  settings: CaptureSettings;
  keyframes: readonly CameraKeyframe[];
  phase: CapturePhase;
  progress: CaptureProgress | null;
  result: CaptureResult | null;
  /** i18n キー（例 'capture.errors.no-h264'） */
  errorKey: string | null;
  errorDetail: string | null;
  support: CaptureSupport;
}

/** 字幕の行を作る関数（i18n を持つ UI 側が渡す） */
export type SubtitleFormatter = (data: CaptureSubtitleData | null, videoTimeSec: number) => string[];

const ACTIVE: readonly CapturePhase[] = ['preparing', 'rendering', 'finalizing'];

export function isCaptureActive(phase: CapturePhase): boolean {
  return ACTIVE.includes(phase);
}

type Canvas2D = { canvas: OffscreenCanvas | HTMLCanvasElement; g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D };

function createCompositeCanvas(width: number, height: number): Canvas2D {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d', { alpha: false });
    if (g) return { canvas, g };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { alpha: false });
  if (!g) throw new Error('2d-canvas-unavailable');
  return { canvas, g };
}

/**
 * 字幕用数値オーバーレイ（等幅・半透明の帯）。16:9 は下部、9:16（Shorts）は下部と右側にプレーヤー UI が重なるため上部に置く。
 */
function drawSubtitleOverlay(g: Canvas2D['g'], lines: string[], width: number, height: number, aspect: CaptureAspect): void {
  if (lines.length === 0) return;
  const font = Math.round(Math.min(width, height) * 0.024);
  const lineH = Math.round(font * 1.4);
  const pad = Math.round(font * 0.6);
  const boxH = lines.length * lineH + pad * 2;
  const x0 = Math.round(width * 0.04);
  const y0 = aspect === '9:16' ? Math.round(height * 0.07) : height - boxH - Math.round(height * 0.045);
  g.save();
  g.font = `${font}px ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans Mono", "Noto Sans JP", monospace`;
  g.textBaseline = 'top';
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, g.measureText(l).width);
  g.fillStyle = 'rgba(2, 6, 23, 0.62)';
  g.fillRect(x0 - pad, y0, Math.min(width - x0 + pad, maxW + pad * 2), boxH);
  g.fillStyle = '#e2e8f0';
  lines.forEach((l, i) => g.fillText(l, x0, y0 + pad + i * lineH));
  g.restore();
}

export class CaptureController {
  private state: CaptureState = {
    settings: DEFAULT_CAPTURE_SETTINGS,
    keyframes: [],
    phase: 'idle',
    progress: null,
    result: null,
    errorKey: null,
    errorDetail: null,
    support: 'unknown',
  };
  private readonly listeners = new Set<() => void>();
  private readonly path = new CameraPath();
  private cancelFlag: CancelFlag | null = null;
  private composite: Canvas2D | null = null;
  private disposed = false;

  constructor(private readonly engine: CoreEngine) {}

  getSnapshot = (): CaptureState => this.state;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  /** 直近に書き出したフレームの合成キャンバス（UI のプレビュー用） */
  get previewSource(): OffscreenCanvas | HTMLCanvasElement | null {
    return this.composite?.canvas ?? null;
  }

  setSettings(p: Partial<CaptureSettings>): void {
    if (isCaptureActive(this.state.phase)) return;
    const prev = this.state.settings;
    const next = sanitizeCaptureSettings({ ...prev, ...p });
    this.update({ settings: next });
    if (next.aspect !== prev.aspect || next.fps !== prev.fps) void this.checkSupport();
  }

  /** 現在のカメラをキーフレームとして追加（timeSec は映像時刻 [s]）。撮影非対応なら false。 */
  addKeyframe(timeSec: number): boolean {
    const k = this.engine.snapshotCamera();
    if (!k || !Number.isFinite(timeSec) || timeSec < 0) return false;
    this.path.add({ ...k, timeSec });
    this.update({ keyframes: [...this.path.keyframes] });
    return true;
  }

  removeKeyframe(index: number): void {
    this.path.removeAt(index);
    this.update({ keyframes: [...this.path.keyframes] });
  }

  clearKeyframes(): void {
    this.path.clear();
    this.engine.dispatch({ type: 'previewCameraPath', keyframes: null });
    this.update({ keyframes: [] });
  }

  previewPath(): void {
    if (this.path.keyframes.length === 0) return;
    this.engine.dispatch({ type: 'previewCameraPath', keyframes: [...this.path.keyframes] });
  }

  stopPreview(): void {
    this.engine.dispatch({ type: 'previewCameraPath', keyframes: null });
  }

  /** WebCodecs H.264 エンコーダの対応確認（現在のアスペクト比・fps） */
  async checkSupport(): Promise<void> {
    const { aspect, fps } = this.state.settings;
    const stillCurrent = () => !this.disposed && this.state.settings.aspect === aspect && this.state.settings.fps === fps;
    this.update({ support: 'checking' });
    try {
      await selectH264EncoderConfig(CAPTURE_PRESETS[aspect], fps, captureBitrate(aspect, fps));
      if (stillCurrent()) this.update({ support: 'supported' });
    } catch (e) {
      if (stillCurrent()) this.update({ support: e instanceof WebCodecsUnsupportedError ? e.reason : 'no-h264' });
    }
  }

  cancel(): void {
    this.cancelFlag?.cancel();
  }

  /** 完了・失敗表示を閉じる（ダウンロード URL を解放） */
  dismissResult(): void {
    if (isCaptureActive(this.state.phase)) return;
    this.revokeResult();
    this.update({ phase: 'idle', progress: null, errorKey: null, errorDetail: null });
  }

  async start(formatSubtitles: SubtitleFormatter): Promise<void> {
    if (isCaptureActive(this.state.phase) || this.disposed) return;
    const s = this.state.settings;
    const res = CAPTURE_PRESETS[s.aspect];
    const total = totalFrameCount(s.durationSec, s.fps);
    POST_SETTINGS.captureFps = s.fps; // 自動露出の順応の刻み（決定的、ADR 0027）
    const keyframes = [...this.path.keyframes];
    const experimentId = this.engine.experimentId ?? 'experiment';
    this.revokeResult();
    const cancel = new CancelFlag();
    this.cancelFlag = cancel;
    this.update({ phase: 'preparing', progress: null, errorKey: null, errorDetail: null });

    let recorder: Mp4VideoRecorder | null = null;
    try {
      if (!this.engine.captureSupported) throw new Error('capture-unsupported');
      recorder = await Mp4VideoRecorder.create({ ...res, fps: s.fps, bitrate: captureBitrate(s.aspect, s.fps) });
      const rec = recorder;
      const comp = createCompositeCanvas(res.width, res.height);
      this.composite = comp;
      const image = new ImageData(res.width, res.height);
      this.update({ phase: 'rendering', support: 'supported', progress: { frame: 0, total, elapsedMs: 0, etaMs: null } });
      await this.engine.runOffline(
        { width: res.width, height: res.height, fps: s.fps, seed: s.seed, samplesPerFrame: s.samplesPerFrame, cancel },
        async (api) => {
          await runCaptureLoop({
            totalFrames: total,
            fps: s.fps,
            cancel,
            produceFrame: async (k, timestamp, duration) => {
              const t = k / s.fps;
              const key = keyframes.length > 0 ? evaluateCameraPath(keyframes, t) : null;
              const px = await api.renderFrame(k, key);
              image.data.set(px);
              comp.g.putImageData(image, 0, 0);
              if (s.subtitles) drawSubtitleOverlay(comp.g, formatSubtitles(api.subtitleData(), t), res.width, res.height, s.aspect);
              return new VideoFrame(comp.canvas, { timestamp, duration, alpha: 'discard' });
            },
            recorder: rec,
            onProgress: (p) => this.update({ progress: p }),
          });
        },
      );
      this.update({ phase: 'finalizing' });
      const blob = await rec.finish();
      recorder = null;
      const result: CaptureResult = {
        url: URL.createObjectURL(blob),
        fileName: captureFileName(experimentId, s),
        sizeBytes: blob.size,
        frames: total,
      };
      if (this.disposed) {
        URL.revokeObjectURL(result.url);
        return;
      }
      this.update({ phase: 'done', result });
    } catch (e) {
      recorder?.abort();
      if (e instanceof CaptureCancelledError) {
        this.update({ phase: 'cancelled' });
      } else if (e instanceof WebCodecsUnsupportedError) {
        this.update({ phase: 'error', support: e.reason, errorKey: `capture.errors.${e.reason}`, errorDetail: null });
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        const key =
          msg === 'context-lost'
            ? 'capture.errors.contextLost'
            : msg === 'capture-unsupported'
              ? 'capture.errors.unsupportedExperiment'
              : 'capture.errors.generic';
        this.update({ phase: 'error', errorKey: key, errorDetail: msg });
      }
    } finally {
      this.cancelFlag = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelFlag?.cancel();
    this.revokeResult();
    this.listeners.clear();
  }

  private revokeResult(): void {
    if (this.state.result) {
      URL.revokeObjectURL(this.state.result.url);
      this.state = { ...this.state, result: null };
    }
  }

  private update(p: Partial<CaptureState>): void {
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l();
  }
}
