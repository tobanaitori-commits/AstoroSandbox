// mp4-muxer は書き出し開始時に動的 import（メインバンドルを増やさない, SPEC §2 読み込み）
import type { ArrayBufferTarget, Muxer } from 'mp4-muxer';

/**
 * 撮影モードの MP4 書き出し（SPEC §9.2, Milestone 1C, ADR 0005）。
 *
 *   WebGL2 で描いたフレーム → 2D 合成キャンバス（字幕オーバーレイ）→ VideoFrame
 *     → WebCodecs VideoEncoder（H.264 / AVC）→ mp4-muxer（MIT, ArrayBufferTarget, fastStart: 'in-memory'）→ Blob('video/mp4')
 *
 * このファイルはブラウザの WebGL・DOM に依存しない部分（プリセット・時刻計算・エンコーダ選択・エンコード／多重化・
 * フレーム駆動ループ）だけを持ち、WebCodecs は WebCodecsEnv として注入できる（Vitest ではモックで契約テストする）。
 *
 * 時刻：フレーム k のタイムスタンプは timestampUs = round(k·10⁶ / fps)、長さは次フレームとの差（隙間・重なりなし）。
 * 映像時刻は TimeController の決定的時刻 t = k / fps と一致する（壁時計に依存しない）。
 */

// ── プリセット ──────────────────────────────────────────────────────────

export type CaptureAspect = '16:9' | '9:16';
export const CAPTURE_ASPECTS: readonly CaptureAspect[] = ['16:9', '9:16'];
export type CaptureFps = 30 | 60;
export const CAPTURE_FPS_OPTIONS: readonly CaptureFps[] = [30, 60];
export type CaptureSamples = 2 | 4 | 8;
export const CAPTURE_SAMPLE_OPTIONS: readonly CaptureSamples[] = [2, 4, 8];
export const CAPTURE_DURATION_RANGE = { min: 1, max: 30, default: 3 } as const;

export interface CaptureResolution {
  width: number;
  height: number;
}

/** 初版は 1080p 固定（16:9 = YouTube 通常動画, 9:16 = YouTube Shorts）。4K は後続。 */
export const CAPTURE_PRESETS: Record<CaptureAspect, CaptureResolution> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

/**
 * 目標ビットレート [bit/s]。YouTube の推奨（1080p SDR：30 fps で 8 Mbps、60 fps で 12 Mbps）の 2 倍を取り、
 * 再エンコード前提のアップロード用に余裕を持たせる（星空の細かい点が潰れにくい）。
 */
export function captureBitrate(_aspect: CaptureAspect, fps: CaptureFps): number {
  return fps >= 60 ? 24_000_000 : 16_000_000;
}

export function frameTimestampUs(k: number, fps: number): number {
  return Math.round((k * 1_000_000) / fps);
}

export function frameDurationUs(k: number, fps: number): number {
  return frameTimestampUs(k + 1, fps) - frameTimestampUs(k, fps);
}

export function totalFrameCount(durationSec: number, fps: number): number {
  return Math.max(1, Math.round(durationSec * fps));
}

/** キーフレーム（IDR）は 1 秒ごと */
export function isKeyFrame(k: number, fps: number): boolean {
  return k % Math.max(1, Math.round(fps)) === 0;
}

export interface CaptureSettings {
  aspect: CaptureAspect;
  fps: CaptureFps;
  /** 尺 [s]（1〜30） */
  durationSec: number;
  /** 1 フレームあたりのサブピクセル・サンプル数 */
  samplesPerFrame: CaptureSamples;
  /** 乱数シード（uint32） */
  seed: number;
  /** 字幕用数値オーバーレイを焼き込む */
  subtitles: boolean;
  /** 書き出し中は HUD を隠す */
  hideHud: boolean;
}

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  aspect: '16:9',
  fps: 30,
  durationSec: CAPTURE_DURATION_RANGE.default,
  samplesPerFrame: 4,
  seed: 1,
  subtitles: true,
  hideHud: true,
};

/** UI・外部入力の設定を許容範囲に丸める */
export function sanitizeCaptureSettings(p: Partial<CaptureSettings>): CaptureSettings {
  const d = DEFAULT_CAPTURE_SETTINGS;
  const dur = typeof p.durationSec === 'number' && Number.isFinite(p.durationSec) ? p.durationSec : d.durationSec;
  const seed = typeof p.seed === 'number' && Number.isFinite(p.seed) ? Math.floor(Math.abs(p.seed)) >>> 0 : d.seed;
  return {
    aspect: CAPTURE_ASPECTS.includes(p.aspect as CaptureAspect) ? (p.aspect as CaptureAspect) : d.aspect,
    fps: CAPTURE_FPS_OPTIONS.includes(p.fps as CaptureFps) ? (p.fps as CaptureFps) : d.fps,
    durationSec: Math.min(CAPTURE_DURATION_RANGE.max, Math.max(CAPTURE_DURATION_RANGE.min, dur)),
    samplesPerFrame: CAPTURE_SAMPLE_OPTIONS.includes(p.samplesPerFrame as CaptureSamples) ? (p.samplesPerFrame as CaptureSamples) : d.samplesPerFrame,
    seed,
    subtitles: typeof p.subtitles === 'boolean' ? p.subtitles : d.subtitles,
    hideHud: typeof p.hideHud === 'boolean' ? p.hideHud : d.hideHud,
  };
}

export function captureFileName(experimentId: string, s: CaptureSettings): string {
  const r = CAPTURE_PRESETS[s.aspect];
  const safeId = experimentId.replace(/[^a-z0-9-]/gi, '_');
  return `astrosandbox-${safeId}-${s.aspect.replace(':', 'x')}-${Math.min(r.width, r.height)}p-${s.fps}fps-${s.samplesPerFrame}spp-seed${s.seed}.mp4`;
}

export function estimateRemainingMs(done: number, total: number, elapsedMs: number): number | null {
  if (done <= 0) return null;
  return (elapsedMs / done) * Math.max(0, total - done);
}

// ── エラー・キャンセル ─────────────────────────────────────────────────────

export type WebCodecsUnsupportedReason = 'no-api' | 'no-h264';

/** このブラウザ環境では WebCodecs の H.264 エンコーダが使えない（UI は reason から i18n 文言を出す） */
export class WebCodecsUnsupportedError extends Error {
  constructor(readonly reason: WebCodecsUnsupportedReason) {
    super(`webcodecs-unsupported:${reason}`);
    this.name = 'WebCodecsUnsupportedError';
  }
}

export class CaptureCancelledError extends Error {
  constructor() {
    super('capture-cancelled');
    this.name = 'CaptureCancelledError';
  }
}

export class CancelFlag {
  cancelled = false;
  cancel(): void {
    this.cancelled = true;
  }
  throwIfCancelled(): void {
    if (this.cancelled) throw new CaptureCancelledError();
  }
}

// ── WebCodecs（注入可能な最小インターフェース）──────────────────────────────

export interface VideoFrameLike {
  readonly timestamp: number;
  readonly duration: number | null;
  close(): void;
}

export interface EncodedChunkLike {
  readonly type: 'key' | 'delta';
  readonly timestamp: number;
  readonly duration: number | null;
  readonly byteLength: number;
  copyTo(destination: Uint8Array): void;
}

export interface VideoEncoderLike {
  readonly state: string;
  readonly encodeQueueSize: number;
  configure(config: VideoEncoderConfig): void;
  encode(frame: VideoFrameLike, options?: { keyFrame?: boolean }): void;
  flush(): Promise<void>;
  close(): void;
}

export interface VideoEncoderStatic {
  new (init: { output: (chunk: EncodedChunkLike, meta?: EncodedVideoChunkMetadata) => void; error: (e: DOMException) => void }): VideoEncoderLike;
  isConfigSupported(config: VideoEncoderConfig): Promise<VideoEncoderSupport>;
}

export interface WebCodecsEnv {
  VideoEncoder?: VideoEncoderStatic;
}

/** 実行中のブラウザの WebCodecs（無ければ空） */
export function browserWebCodecsEnv(): WebCodecsEnv {
  const g = globalThis as { VideoEncoder?: unknown };
  return typeof g.VideoEncoder === 'function' ? { VideoEncoder: g.VideoEncoder as VideoEncoderStatic } : {};
}

/**
 * H.264 コーデック文字列の候補（RFC 6381 'avc1.PPCCLL'）。High → Main → Constrained Baseline の順。
 * レベル：1080p30 は 4.0（0x28, MaxMBPS 245 760 ≥ 8160 MB × 30）、1080p60 は 4.2（0x2a, 522 240 ≥ 8160 × 60）。
 * 1080×1920（縦）も 8160 MB で同じ。最後に余裕のあるレベル 5.1（0x33）も試す。
 */
export function h264CodecCandidates(fps: number): string[] {
  const level = fps > 30 ? '2a' : '28';
  const list = [`avc1.6400${level}`, `avc1.4d00${level}`, `avc1.42e0${level}`, 'avc1.640033', 'avc1.4d0033', 'avc1.42e033'];
  return [...new Set(list)];
}

/** 使える H.264 エンコーダ設定を探す。見つからなければ WebCodecsUnsupportedError（クラッシュさせない）。 */
export async function selectH264EncoderConfig(
  res: CaptureResolution,
  fps: number,
  bitrate: number,
  env: WebCodecsEnv = browserWebCodecsEnv(),
): Promise<VideoEncoderConfig> {
  const VE = env.VideoEncoder;
  if (!VE || typeof VE.isConfigSupported !== 'function') throw new WebCodecsUnsupportedError('no-api');
  for (const codec of h264CodecCandidates(fps)) {
    const config: VideoEncoderConfig = {
      codec,
      width: res.width,
      height: res.height,
      bitrate,
      framerate: fps,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      hardwareAcceleration: 'no-preference',
      // mp4 には Annex B ではなく AVCC 形式（avcC ボックスに SPS/PPS）で格納する
      avc: { format: 'avc' },
    };
    try {
      const support = await VE.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      // 不正な設定として扱い、次の候補へ
    }
  }
  throw new WebCodecsUnsupportedError('no-h264');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * VideoEncoder（H.264）＋ mp4-muxer。フレームは addFrame の中で必ず close() する（GPU メモリリーク防止）。
 */
export class Mp4VideoRecorder {
  /** エンコード待ち行列がこれを超えたら次フレームを渡す前に待つ（バックプレッシャ） */
  static readonly MAX_ENCODE_QUEUE = 8;

  private error: Error | null = null;
  private aborted = false;
  private finished = false;

  private constructor(
    private readonly encoder: VideoEncoderLike,
    private readonly muxer: Muxer<ArrayBufferTarget>,
    private readonly target: ArrayBufferTarget,
    private readonly fps: number,
  ) {}

  static async create(
    s: CaptureResolution & { fps: number; bitrate: number },
    env: WebCodecsEnv = browserWebCodecsEnv(),
  ): Promise<Mp4VideoRecorder> {
    const config = await selectH264EncoderConfig(s, s.fps, s.bitrate, env);
    const mp4 = await import('mp4-muxer');
    const target = new mp4.ArrayBufferTarget();
    const muxer = new mp4.Muxer({
      target,
      video: { codec: 'avc', width: s.width, height: s.height, frameRate: s.fps },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'strict',
    });
    let rec: Mp4VideoRecorder | null = null;
    const encoder = new env.VideoEncoder!({
      output: (chunk, meta) => rec?.onChunk(chunk, meta),
      error: (e) => rec?.onError(e),
    });
    rec = new Mp4VideoRecorder(encoder, muxer, target, s.fps);
    encoder.configure(config);
    return rec;
  }

  get encodeQueueSize(): number {
    return this.encoder.encodeQueueSize;
  }

  /** フレーム k をエンコードに回す（1 秒ごとにキーフレーム）。成功・失敗にかかわらず frame は close される。 */
  async addFrame(frame: VideoFrameLike, k: number): Promise<void> {
    try {
      if (this.aborted || this.finished) throw new Error('recorder-closed');
      if (this.error) throw this.error;
      while (this.encoder.encodeQueueSize > Mp4VideoRecorder.MAX_ENCODE_QUEUE && !this.error && !this.aborted) await sleep(2);
      if (this.aborted) throw new Error('recorder-closed');
      if (this.error) throw this.error;
      this.encoder.encode(frame, { keyFrame: isKeyFrame(k, this.fps) });
    } finally {
      frame.close();
    }
  }

  /** flush → close → finalize。MP4 の Blob を返す。 */
  async finish(): Promise<Blob> {
    if (this.aborted || this.finished) throw new Error('recorder-closed');
    try {
      await this.encoder.flush();
    } catch (e) {
      this.error ??= e instanceof Error ? e : new Error(String(e));
    }
    if (this.error) {
      const err = this.error;
      this.abort();
      throw err;
    }
    this.encoder.close();
    this.muxer.finalize();
    this.finished = true;
    return new Blob([this.target.buffer], { type: 'video/mp4' });
  }

  /** 中断：エンコーダを閉じる（冪等）。出力は破棄。 */
  abort(): void {
    if (this.aborted || this.finished) return;
    this.aborted = true;
    try {
      if (this.encoder.state !== 'closed') this.encoder.close();
    } catch {
      // 既に閉じている
    }
  }

  private onChunk(chunk: EncodedChunkLike, meta?: EncodedVideoChunkMetadata): void {
    if (this.aborted || this.error) return;
    try {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const duration = chunk.duration ?? Math.round(1_000_000 / this.fps);
      this.muxer.addVideoChunkRaw(data, chunk.type, chunk.timestamp, duration, meta);
    } catch (e) {
      this.error = e instanceof Error ? e : new Error(String(e));
    }
  }

  private onError(e: DOMException): void {
    this.error ??= new Error(e.message || 'video-encoder-error');
  }
}

// ── フレーム駆動ループ ───────────────────────────────────────────────────

export interface CaptureProgress {
  /** 書き出し済みフレーム数（1..total） */
  frame: number;
  total: number;
  elapsedMs: number;
  /** 残り時間の目安 [ms]（不明なら null） */
  etaMs: number | null;
}

export interface CaptureLoopOptions {
  totalFrames: number;
  fps: number;
  cancel: CancelFlag;
  /** フレーム k（映像時刻 k / fps）を描いて VideoFrame を返す */
  produceFrame: (k: number, timestampUs: number, durationUs: number) => Promise<VideoFrameLike>;
  recorder: { addFrame(frame: VideoFrameLike, k: number): Promise<void> };
  onProgress?: (p: CaptureProgress) => void;
  /** 進捗表示専用の時計 [ms]（描画内容には使わない） */
  now?: () => number;
}

/** フレーム 0..N−1 を順に描いてエンコーダへ渡す。キャンセル時は CaptureCancelledError。 */
export async function runCaptureLoop(o: CaptureLoopOptions): Promise<void> {
  const now = o.now ?? (() => performance.now());
  const t0 = now();
  for (let k = 0; k < o.totalFrames; k++) {
    o.cancel.throwIfCancelled();
    const ts = frameTimestampUs(k, o.fps);
    const frame = await o.produceFrame(k, ts, frameDurationUs(k, o.fps));
    if (o.cancel.cancelled) {
      frame.close();
      throw new CaptureCancelledError();
    }
    await o.recorder.addFrame(frame, k);
    const elapsedMs = now() - t0;
    o.onProgress?.({ frame: k + 1, total: o.totalFrames, elapsedMs, etaMs: estimateRemainingMs(k + 1, o.totalFrames, elapsedMs) });
  }
}
