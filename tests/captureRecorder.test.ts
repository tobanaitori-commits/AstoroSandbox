import { describe, expect, it } from 'vitest';
import {
  CAPTURE_PRESETS,
  CancelFlag,
  CaptureCancelledError,
  DEFAULT_CAPTURE_SETTINGS,
  Mp4VideoRecorder,
  WebCodecsUnsupportedError,
  captureBitrate,
  captureFileName,
  estimateRemainingMs,
  frameDurationUs,
  frameTimestampUs,
  h264CodecCandidates,
  isKeyFrame,
  runCaptureLoop,
  sanitizeCaptureSettings,
  selectH264EncoderConfig,
  totalFrameCount,
  type VideoEncoderStatic,
  type VideoFrameLike,
  type WebCodecsEnv,
} from '../src/core/captureRecorder';

describe('capture presets (SPEC §9.2: 1080p 16:9 and 9:16)', () => {
  it('16:9 is 1920×1080 and 9:16 (Shorts) is 1080×1920', () => {
    expect(CAPTURE_PRESETS['16:9']).toEqual({ width: 1920, height: 1080 });
    expect(CAPTURE_PRESETS['9:16']).toEqual({ width: 1080, height: 1920 });
    // H.264 4:2:0 のため偶数
    for (const p of Object.values(CAPTURE_PRESETS)) {
      expect(p.width % 2).toBe(0);
      expect(p.height % 2).toBe(0);
    }
  });

  it('bitrate is sane for 1080p and higher at 60 fps', () => {
    for (const a of ['16:9', '9:16'] as const) {
      const b30 = captureBitrate(a, 30);
      const b60 = captureBitrate(a, 60);
      expect(b30).toBeGreaterThanOrEqual(8_000_000);
      expect(b60).toBeGreaterThan(b30);
      expect(b60).toBeLessThanOrEqual(50_000_000);
    }
  });

  it('timestamps follow Math.round(k·1e6 / fps) and durations tile without gaps', () => {
    for (const fps of [30, 60]) {
      let sum = 0;
      for (let k = 0; k < 3 * fps; k++) {
        expect(frameTimestampUs(k, fps)).toBe(Math.round((k * 1_000_000) / fps));
        expect(frameTimestampUs(k, fps) + frameDurationUs(k, fps)).toBe(frameTimestampUs(k + 1, fps));
        sum += frameDurationUs(k, fps);
      }
      expect(sum).toBe(3_000_000);
    }
    expect(frameTimestampUs(1, 30)).toBe(33333);
    expect(frameTimestampUs(2, 30)).toBe(66667);
  });

  it('frame counts and key frames (one per second)', () => {
    expect(totalFrameCount(3, 30)).toBe(90);
    expect(totalFrameCount(1, 60)).toBe(60);
    expect(totalFrameCount(0, 30)).toBe(1);
    expect(isKeyFrame(0, 30)).toBe(true);
    expect(isKeyFrame(29, 30)).toBe(false);
    expect(isKeyFrame(30, 30)).toBe(true);
    expect(isKeyFrame(60, 60)).toBe(true);
  });

  it('sanitizes UI settings into the allowed ranges', () => {
    expect(sanitizeCaptureSettings({})).toEqual(DEFAULT_CAPTURE_SETTINGS);
    const s = sanitizeCaptureSettings({ aspect: '4:3' as never, fps: 24 as never, durationSec: 999, samplesPerFrame: 3 as never, seed: -5.7 });
    expect(s.aspect).toBe('16:9');
    expect(s.fps).toBe(30);
    expect(s.durationSec).toBe(30);
    expect(s.samplesPerFrame).toBe(DEFAULT_CAPTURE_SETTINGS.samplesPerFrame);
    expect(Number.isInteger(s.seed) && s.seed >= 0).toBe(true);
    expect(sanitizeCaptureSettings({ durationSec: 0.1 }).durationSec).toBe(1);
    expect(sanitizeCaptureSettings({ fps: 60, samplesPerFrame: 8, aspect: '9:16' })).toMatchObject({ fps: 60, samplesPerFrame: 8, aspect: '9:16' });
  });

  it('file name encodes aspect, fps and seed', () => {
    const n = captureFileName('bh-showcase', { ...DEFAULT_CAPTURE_SETTINGS, aspect: '9:16', fps: 60, seed: 7 });
    expect(n).toMatch(/\.mp4$/);
    expect(n).toContain('9x16');
    expect(n).toContain('60fps');
    expect(n).toContain('seed7');
  });

  it('ETA estimate', () => {
    expect(estimateRemainingMs(0, 10, 0)).toBeNull();
    expect(estimateRemainingMs(5, 10, 1000)).toBe(1000);
    expect(estimateRemainingMs(10, 10, 1000)).toBe(0);
  });
});

// ── WebCodecs のモック（エンコーダ契約テスト）──────────────────────────────

interface FakeChunk {
  type: 'key' | 'delta';
  timestamp: number;
  duration: number | null;
  byteLength: number;
  copyTo(dst: Uint8Array): void;
}

/** 最小の AVCDecoderConfigurationRecord 風バイト列（mp4-muxer はそのまま avcC に格納する） */
const FAKE_AVCC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);

function makeFakeEncoderClass(opts: { supported: (codec: string) => boolean; failEncode?: boolean }) {
  const log = { configured: [] as VideoEncoderConfig[], encoded: [] as { ts: number; key: boolean }[], closed: 0, flushed: 0, instances: 0 };
  class FakeVideoEncoder {
    state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
    encodeQueueSize = 0;
    private readonly output: (chunk: FakeChunk, meta?: EncodedVideoChunkMetadata) => void;
    private readonly onError: (e: DOMException) => void;
    private pending: Promise<void> = Promise.resolve();
    private first = true;
    constructor(init: { output: (chunk: FakeChunk, meta?: EncodedVideoChunkMetadata) => void; error: (e: DOMException) => void }) {
      this.output = init.output;
      this.onError = init.error;
      log.instances++;
    }
    static async isConfigSupported(config: VideoEncoderConfig): Promise<VideoEncoderSupport> {
      return { supported: opts.supported(config.codec), config };
    }
    configure(config: VideoEncoderConfig): void {
      log.configured.push(config);
      this.state = 'configured';
    }
    encode(frame: VideoFrameLike, options?: { keyFrame?: boolean }): void {
      if (this.state !== 'configured') throw new Error('InvalidStateError');
      const key = options?.keyFrame === true;
      log.encoded.push({ ts: frame.timestamp, key });
      const ts = frame.timestamp;
      const dur = frame.duration ?? null;
      this.encodeQueueSize++;
      this.pending = this.pending.then(async () => {
        await new Promise((r) => setTimeout(r, 0));
        this.encodeQueueSize--;
        if (opts.failEncode) {
          this.onError(new DOMException('encode failed'));
          return;
        }
        const bytes = new Uint8Array(32).fill(key ? 0x65 : 0x41);
        const chunk: FakeChunk = { type: key ? 'key' : 'delta', timestamp: ts, duration: dur, byteLength: bytes.byteLength, copyTo: (d) => d.set(bytes) };
        const meta: EncodedVideoChunkMetadata | undefined = this.first
          ? { decoderConfig: { codec: log.configured[0].codec, codedWidth: log.configured[0].width, codedHeight: log.configured[0].height, description: FAKE_AVCC } }
          : undefined;
        this.first = false;
        this.output(chunk, meta);
      });
    }
    async flush(): Promise<void> {
      log.flushed++;
      await this.pending;
    }
    close(): void {
      log.closed++;
      this.state = 'closed';
    }
  }
  return { Encoder: FakeVideoEncoder as unknown as VideoEncoderStatic, log };
}

class FakeFrame implements VideoFrameLike {
  closed = false;
  constructor(
    readonly timestamp: number,
    readonly duration: number,
  ) {}
  close(): void {
    this.closed = true;
  }
}

describe('WebCodecs support detection', () => {
  it('reports no-api when VideoEncoder is missing', async () => {
    const env: WebCodecsEnv = {};
    await expect(selectH264EncoderConfig(CAPTURE_PRESETS['16:9'], 30, 16e6, env)).rejects.toBeInstanceOf(WebCodecsUnsupportedError);
    await expect(selectH264EncoderConfig(CAPTURE_PRESETS['16:9'], 30, 16e6, env)).rejects.toMatchObject({ reason: 'no-api' });
  });

  it('reports no-h264 when every candidate is unsupported', async () => {
    const { Encoder } = makeFakeEncoderClass({ supported: () => false });
    await expect(selectH264EncoderConfig(CAPTURE_PRESETS['9:16'], 60, 24e6, { VideoEncoder: Encoder })).rejects.toMatchObject({ reason: 'no-h264' });
  });

  it('falls back through the H.264 candidates (High → Main → Baseline)', async () => {
    const cands = h264CodecCandidates(60);
    expect(cands.length).toBeGreaterThanOrEqual(3);
    expect(cands.every((c) => c.startsWith('avc1.'))).toBe(true);
    const baseline = cands.find((c) => c.startsWith('avc1.42'))!;
    const { Encoder } = makeFakeEncoderClass({ supported: (c) => c === baseline });
    const cfg = await selectH264EncoderConfig(CAPTURE_PRESETS['16:9'], 60, 24e6, { VideoEncoder: Encoder });
    expect(cfg.codec).toBe(baseline);
    expect(cfg.width).toBe(1920);
    expect(cfg.height).toBe(1080);
    expect(cfg.framerate).toBe(60);
    expect(cfg.bitrate).toBe(24e6);
    expect((cfg as VideoEncoderConfig & { avc?: { format: string } }).avc?.format).toBe('avc');
  });

  it('isConfigSupported throwing is treated as unsupported (no crash)', async () => {
    const Encoder = class {
      static isConfigSupported(): Promise<VideoEncoderSupport> {
        return Promise.reject(new TypeError('bad config'));
      }
    } as unknown as VideoEncoderStatic;
    await expect(selectH264EncoderConfig(CAPTURE_PRESETS['16:9'], 30, 16e6, { VideoEncoder: Encoder })).rejects.toMatchObject({ reason: 'no-h264' });
  });
});

describe('Mp4VideoRecorder (mp4-muxer + mocked VideoEncoder)', () => {
  const settings = { ...CAPTURE_PRESETS['16:9'], fps: 30, bitrate: 16e6 };

  it('produces a valid MP4 container (ftyp first, moov present) and closes every frame', async () => {
    const { Encoder, log } = makeFakeEncoderClass({ supported: (c) => c.startsWith('avc1.64') });
    const rec = await Mp4VideoRecorder.create(settings, { VideoEncoder: Encoder });
    const frames: FakeFrame[] = [];
    const n = 45;
    for (let k = 0; k < n; k++) {
      const f = new FakeFrame(frameTimestampUs(k, 30), frameDurationUs(k, 30));
      frames.push(f);
      await rec.addFrame(f, k);
    }
    const blob = await rec.finish();
    expect(blob.type).toBe('video/mp4');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(n * 32);
    const ascii = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    expect(ascii(4)).toBe('ftyp');
    const text = Array.from(bytes, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    expect(text).toContain('moov');
    expect(text).toContain('mdat');
    expect(text).toContain('avcC');
    expect(frames.every((f) => f.closed)).toBe(true);
    expect(log.encoded.map((e) => e.key)).toEqual(Array.from({ length: n }, (_, k) => k % 30 === 0));
    expect(log.encoded.map((e) => e.ts)).toEqual(Array.from({ length: n }, (_, k) => frameTimestampUs(k, 30)));
    expect(log.flushed).toBe(1);
    expect(log.closed).toBe(1);
  });

  it('applies back-pressure when the encode queue grows', async () => {
    const { Encoder } = makeFakeEncoderClass({ supported: () => true });
    const rec = await Mp4VideoRecorder.create(settings, { VideoEncoder: Encoder });
    let maxQueue = 0;
    for (let k = 0; k < 40; k++) {
      await rec.addFrame(new FakeFrame(frameTimestampUs(k, 30), frameDurationUs(k, 30)), k);
      maxQueue = Math.max(maxQueue, rec.encodeQueueSize);
    }
    expect(maxQueue).toBeLessThanOrEqual(Mp4VideoRecorder.MAX_ENCODE_QUEUE + 1);
    await rec.finish();
  });

  it('abort() closes the encoder and later frames are closed without encoding', async () => {
    const { Encoder, log } = makeFakeEncoderClass({ supported: () => true });
    const rec = await Mp4VideoRecorder.create(settings, { VideoEncoder: Encoder });
    await rec.addFrame(new FakeFrame(0, 33333), 0);
    rec.abort();
    rec.abort(); // 冪等
    expect(log.closed).toBe(1);
    const late = new FakeFrame(33333, 33333);
    await expect(rec.addFrame(late, 1)).rejects.toBeInstanceOf(Error);
    expect(late.closed).toBe(true);
  });

  it('surfaces encoder errors instead of hanging', async () => {
    const { Encoder } = makeFakeEncoderClass({ supported: () => true, failEncode: true });
    const rec = await Mp4VideoRecorder.create(settings, { VideoEncoder: Encoder });
    await rec.addFrame(new FakeFrame(0, 33333), 0);
    await expect(rec.finish()).rejects.toBeInstanceOf(Error);
  });
});

describe('runCaptureLoop (deterministic frame driver)', () => {
  it('produces frames 0..N−1 with exact timestamps and reports progress', async () => {
    const produced: number[] = [];
    const added: number[] = [];
    const progress: number[] = [];
    let clock = 0;
    await runCaptureLoop({
      totalFrames: 12,
      fps: 60,
      cancel: new CancelFlag(),
      now: () => (clock += 10),
      produceFrame: async (k, ts, dur) => {
        produced.push(k);
        expect(ts).toBe(frameTimestampUs(k, 60));
        expect(dur).toBe(frameDurationUs(k, 60));
        return new FakeFrame(ts, dur);
      },
      recorder: {
        addFrame: async (f, k) => {
          added.push(k);
          f.close();
        },
      },
      onProgress: (p) => progress.push(p.frame),
    });
    expect(produced).toEqual([...Array(12).keys()]);
    expect(added).toEqual([...Array(12).keys()]);
    expect(progress).toEqual([...Array(12).keys()].map((k) => k + 1));
  });

  it('stops promptly on cancel and throws CaptureCancelledError', async () => {
    const cancel = new CancelFlag();
    const produced: number[] = [];
    await expect(
      runCaptureLoop({
        totalFrames: 100,
        fps: 30,
        cancel,
        produceFrame: async (k, ts, dur) => {
          produced.push(k);
          if (k === 4) cancel.cancel();
          return new FakeFrame(ts, dur);
        },
        recorder: { addFrame: async (f) => f.close() },
      }),
    ).rejects.toBeInstanceOf(CaptureCancelledError);
    expect(produced.length).toBeLessThanOrEqual(5);
    expect(cancel.cancelled).toBe(true);
    expect(() => cancel.throwIfCancelled()).toThrow(CaptureCancelledError);
  });
});
