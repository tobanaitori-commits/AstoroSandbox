import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOAD_DETAIL_KEYS,
  ShaderCompileTracker,
  clampProgress,
  createLoadProgressTracker,
  formatLoadPercent,
  recommendedShaderConcurrency,
  yieldToPaint,
  type LoadProgress,
} from '../src/core/loadProgress';
import { buildNoiseVolumeData, buildNoiseVolumeDataAsync } from '../src/render/raytracer/noiseVolume';

describe('loadProgress', () => {
  it('clampProgress clamps values to [0, 1] and treats non-finite values as 0', () => {
    expect(clampProgress(-0.5)).toBe(0);
    expect(clampProgress(0)).toBe(0);
    expect(clampProgress(0.42)).toBe(0.42);
    expect(clampProgress(1)).toBe(1);
    expect(clampProgress(1.8)).toBe(1);
    expect(clampProgress(Number.NaN)).toBe(0);
    expect(clampProgress(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampProgress(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('formatLoadPercent rounds clamped progress to integer percentages', () => {
    expect(formatLoadPercent(-1)).toBe(0);
    expect(formatLoadPercent(0.254)).toBe(25);
    expect(formatLoadPercent(0.255)).toBe(26);
    expect(formatLoadPercent(1.2)).toBe(100);
  });

  it('createLoadProgressTracker enforces monotonic progress, default detailKeys, custom overrides, and reportSub mapping', () => {
    const events: LoadProgress[] = [];
    const tracker = createLoadProgressTracker((p) => events.push(p));

    tracker.report('module', 0.1);
    tracker.report('resources', 0.05); // 後退しない
    tracker.reportSub('resources', 0.2, 0.8, 0.5, 'app.loadingStages.noise');
    tracker.report('setup', 0.9);
    tracker.report('done', 1);

    expect(events).toEqual([
      { phase: 'module', progress: 0.1, detailKey: DEFAULT_LOAD_DETAIL_KEYS.module },
      { phase: 'resources', progress: 0.1, detailKey: DEFAULT_LOAD_DETAIL_KEYS.resources },
      { phase: 'resources', progress: 0.5, detailKey: 'app.loadingStages.noise' },
      { phase: 'setup', progress: 0.9, detailKey: DEFAULT_LOAD_DETAIL_KEYS.setup },
      { phase: 'done', progress: 1, detailKey: DEFAULT_LOAD_DETAIL_KEYS.done },
    ]);
  });

  it('yieldToPaint resolves promptly in Node', async () => {
    await expect(yieldToPaint(10)).resolves.toBeUndefined();
  });

  it('buildNoiseVolumeDataAsync(false) matches buildNoiseVolumeData(false) and reports progress ending at 1', async () => {
    const expected = buildNoiseVolumeData(false);
    const progress: number[] = [];
    const actual = await buildNoiseVolumeDataAsync(false, (p) => progress.push(p), async () => {});

    expect(actual).toEqual(expected);
    expect(progress).toEqual([1]);
  });

  it(
    'buildNoiseVolumeDataAsync(true) matches buildNoiseVolumeData(true) byte-for-byte with monotonic progress ending at 1',
    async () => {
      const expected = buildNoiseVolumeData(true);
      const progress: number[] = [];
      const actual = await buildNoiseVolumeDataAsync(true, (p) => progress.push(p), async () => {});

      expect(actual.length).toBe(expected.length);
      expect(actual).toEqual(expected);
      expect(progress.length).toBeGreaterThan(1);
      for (let i = 1; i < progress.length; i++) {
        expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
      }
      expect(progress[progress.length - 1]).toBe(1);
    },
    15_000,
  );
});

describe('ShaderCompileTracker', () => {
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('launches unique materials in parallel, updates per completion, and resets when finished', async () => {
    const tracker = new ShaderCompileTracker<{ name: string }>();
    const matA = { name: 'A' };
    const matB = { name: 'B' };
    const matC = { name: 'C' };

    const dA = deferred();
    const dB = deferred();
    const dC = deferred();
    const map = new Map([
      [matA, dA],
      [matB, dB],
      [matC, dC],
    ]);
    const launched: string[] = [];

    tracker.compileEntries(
      [
        { item: matA, mat: matA },
        { item: matB, mat: matB },
        { item: matA, mat: matA }, // 重複はスキップ
        { item: matC, mat: matC },
      ],
      (m) => {
        launched.push(m.name);
        return map.get(m)!.promise;
      },
    );

    expect(launched).toEqual(['A', 'B', 'C']);
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 3 });
    expect(tracker.isCompiled(matA)).toBe(false);

    // 進行中の重複投入は無視
    tracker.compileEntries([{ item: matB, mat: matB }], () => {
      launched.push('B-dup');
      return Promise.resolve();
    });
    expect(launched).toEqual(['A', 'B', 'C']);
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 3 });

    // B だけ先に完了
    dB.resolve();
    await flush();
    expect(tracker.isCompiled(matB)).toBe(true);
    expect(tracker.isCompiled(matA)).toBe(false);
    expect(tracker.progress).toEqual({ active: true, done: 1, total: 3 });

    // 残りも完了するとリセット
    dA.resolve();
    dC.resolve();
    await flush();
    expect(tracker.isCompiled(matA)).toBe(true);
    expect(tracker.isCompiled(matC)).toBe(true);
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });

    // 2 回目のバッチ（既コンパイル済みは除外され新規のみ対象）
    const matD = { name: 'D' };
    const dD = deferred();
    tracker.compileEntries(
      [
        { item: matA, mat: matA },
        { item: matD, mat: matD },
      ],
      () => dD.promise,
    );
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 1 });
    dD.resolve();
    await flush();
    expect(tracker.isCompiled(matD)).toBe(true);
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });
  });

  it('handles promise rejections and dispose cleanly without getting stuck active', async () => {
    const tracker = new ShaderCompileTracker<{ id: number }>();
    const mat1 = { id: 1 };
    const mat2 = { id: 2 };
    const d1 = deferred();
    const d2 = deferred();

    tracker.compileEntries(
      [
        { item: mat1, mat: mat1 },
        { item: mat2, mat: mat2 },
      ],
      (m) => (m === mat1 ? d1.promise : d2.promise),
    );
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 2 });

    d1.reject(new Error('compile failed'));
    await flush();
    expect(tracker.isCompiled(mat1)).toBe(false);
    expect(tracker.progress).toEqual({ active: true, done: 1, total: 2 });

    tracker.dispose();
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });

    d2.resolve();
    await flush();
    expect(tracker.isCompiled(mat2)).toBe(false);
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });
  });

  it('recommendedShaderConcurrency caps concurrency based on parallel extension and cores', () => {
    expect(recommendedShaderConcurrency(false, 16)).toBe(1);
    expect(recommendedShaderConcurrency(false, undefined)).toBe(1);
    expect(recommendedShaderConcurrency(true, 2)).toBe(1);
    expect(recommendedShaderConcurrency(true, 4)).toBe(2);
    expect(recommendedShaderConcurrency(true, undefined)).toBe(2);
    expect(recommendedShaderConcurrency(true, 8)).toBe(3);
    expect(recommendedShaderConcurrency(true, 16)).toBe(3);
  });

  it('caps in-flight compilations with maxConcurrent and drains the queue cleanly', async () => {
    const tracker = new ShaderCompileTracker<{ name: string }>({ maxConcurrent: 2 });
    const mats = ['A', 'B', 'C', 'D'].map((name) => ({ name }));
    const defs = new Map(mats.map((m) => [m, deferred()]));
    const launched: string[] = [];

    tracker.compileEntries(
      mats.map((m) => ({ item: m, mat: m })),
      (m) => {
        launched.push(m.name);
        return defs.get(m)!.promise;
      },
    );

    expect(launched).toEqual(['A', 'B']);
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 4 });

    // キュー待機中の重複投入も弾く
    tracker.compileEntries([{ item: mats[2], mat: mats[2] }], () => {
      launched.push('C-dup');
      return Promise.resolve();
    });
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 4 });

    defs.get(mats[0])!.resolve();
    await flush();
    expect(tracker.isCompiled(mats[0])).toBe(true);
    expect(launched).toEqual(['A', 'B', 'C']);
    expect(tracker.progress).toEqual({ active: true, done: 1, total: 4 });

    defs.get(mats[1])!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'B', 'C', 'D']);
    expect(tracker.progress).toEqual({ active: true, done: 2, total: 4 });

    defs.get(mats[2])!.resolve();
    defs.get(mats[3])!.resolve();
    await flush();
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });
  });

  it('staggers launches across yieldBeforeLaunch and cancels queued launches on dispose', async () => {
    const yieldQueue: ReturnType<typeof deferred>[] = [];
    const tracker = new ShaderCompileTracker<{ name: string }>({
      maxConcurrent: 2,
      yieldBeforeLaunch: () => {
        const d = deferred();
        yieldQueue.push(d);
        return d.promise;
      },
    });
    const mats = ['A', 'B', 'C'].map((name) => ({ name }));
    const defs = new Map(mats.map((m) => [m, deferred()]));
    const launched: string[] = [];

    tracker.compileEntries(
      mats.map((m) => ({ item: m, mat: m })),
      (m) => {
        launched.push(m.name);
        return defs.get(m)!.promise;
      },
    );

    // 同期では 1 本も投入されない
    expect(launched).toEqual([]);
    expect(yieldQueue).toHaveLength(1);
    expect(tracker.progress).toEqual({ active: true, done: 0, total: 3 });

    // 1 回目の yield 後に 1 本目投入、次の yield 待ちへ
    yieldQueue.shift()!.resolve();
    await flush();
    expect(launched).toEqual(['A']);
    expect(yieldQueue).toHaveLength(1);

    // 2 回目の yield 後に 2 本目投入、上限 2 に達したので C はまだ yield 待ちに入らない
    yieldQueue.shift()!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'B']);
    expect(yieldQueue).toHaveLength(0);

    // A が完了すると C のための yield が始まる
    defs.get(mats[0])!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'B']);
    expect(yieldQueue).toHaveLength(1);

    // yield 待ちの間に dispose しても C は投入されない
    tracker.dispose();
    yieldQueue.shift()!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'B']);
    expect(tracker.progress).toEqual({ active: false, done: 0, total: 0 });
  });

  it('places priority front entries ahead of queued back entries while preserving order', async () => {
    const tracker = new ShaderCompileTracker<{ name: string }>({ maxConcurrent: 1 });
    const bg1 = { name: 'BG1' };
    const bg2 = { name: 'BG2' };
    const fg1 = { name: 'FG1' };
    const fg2 = { name: 'FG2' };
    const defs = new Map([bg1, bg2, fg1, fg2].map((m) => [m, deferred()]));
    const launched: string[] = [];

    tracker.compileEntries(
      [
        { item: bg1, mat: bg1 },
        { item: bg2, mat: bg2 },
      ],
      (m) => {
        launched.push(m.name);
        return defs.get(m)!.promise;
      },
      { priority: 'back' },
    );
    expect(launched).toEqual(['BG1']);

    tracker.compileEntries(
      [
        { item: fg1, mat: fg1 },
        { item: fg2, mat: fg2 },
      ],
      (m) => {
        launched.push(m.name);
        return defs.get(m)!.promise;
      },
      { priority: 'front' },
    );

    defs.get(bg1)!.resolve();
    await flush();
    expect(launched).toEqual(['BG1', 'FG1']);

    defs.get(fg1)!.resolve();
    await flush();
    expect(launched).toEqual(['BG1', 'FG1', 'FG2']);

    defs.get(fg2)!.resolve();
    await flush();
    expect(launched).toEqual(['BG1', 'FG1', 'FG2', 'BG2']);
  });

  it('promotes an already-queued back entry when it is requested again with priority front, without double counting', async () => {
    // 裏の先回り（地球→ほかの区分、ADR 0053 追記 2）で待機中の材質に近づいたら、その材質を列の先頭へ移す
    const tracker = new ShaderCompileTracker<{ name: string }>({ maxConcurrent: 1 });
    const a = { name: 'A' };
    const b = { name: 'B' };
    const c = { name: 'C' };
    const defs = new Map([a, b, c].map((m) => [m, deferred()]));
    const launched: string[] = [];
    const launch = (m: { name: string }) => {
      launched.push(m.name);
      return defs.get(m)!.promise;
    };

    tracker.compileEntries(
      [
        { item: a, mat: a },
        { item: b, mat: b },
        { item: c, mat: c },
      ],
      launch,
      { priority: 'back' },
    );
    expect(launched).toEqual(['A']);
    expect(tracker.progress.total).toBe(3);

    tracker.compileEntries([{ item: c, mat: c }], launch, { priority: 'front' });
    expect(tracker.progress.total).toBe(3);

    defs.get(a)!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'C']);

    defs.get(c)!.resolve();
    await flush();
    expect(launched).toEqual(['A', 'C', 'B']);

    defs.get(b)!.resolve();
    await flush();
    expect(tracker.progress.active).toBe(false);
  });
});

describe('ShaderCompileTracker.statusOf（天体ごとの準備の印、ユーザーの要望 2026-12-19）', () => {
  it('材質がなければ none、どれかが待機・コンパイル中なら compiling、すべて済めば ready', async () => {
    const tracker = new ShaderCompileTracker<object>({ maxConcurrent: 1 });
    const a = {};
    const b = {};
    expect(tracker.statusOf([])).toBe('none');
    expect(tracker.statusOf([a, b])).toBe('none');
    let ra!: () => void;
    let rb!: () => void;
    const pa = new Promise<void>((r) => (ra = r));
    const pb = new Promise<void>((r) => (rb = r));
    tracker.compileEntries(
      [
        { item: a, mat: a },
        { item: b, mat: b },
      ],
      (it) => (it === a ? pa : pb),
    );
    expect(tracker.statusOf([a, b])).toBe('compiling');
    ra();
    await new Promise((r) => setTimeout(r, 0));
    expect(tracker.statusOf([a])).toBe('ready');
    expect(tracker.statusOf([a, b])).toBe('compiling');
    rb();
    await new Promise((r) => setTimeout(r, 0));
    expect(tracker.statusOf([a, b])).toBe('ready');
  });
});

describe('ShaderCompileTracker.compilingNow（進捗バーに何をコンパイルしているか、ユーザーの要望 2026-12-19）', () => {
  it('投入済みでまだ済んでいない材質だけを返す（待機列のものは含めない）', async () => {
    const tracker = new ShaderCompileTracker<object>({ maxConcurrent: 1 });
    const a = {};
    const b = {};
    let ra!: () => void;
    const pa = new Promise<void>((r) => (ra = r));
    tracker.compileEntries(
      [
        { item: a, mat: a },
        { item: b, mat: b },
      ],
      (it) => (it === a ? pa : new Promise<void>(() => {})),
    );
    expect(tracker.compilingNow()).toEqual([a]);
    ra();
    await new Promise((r) => setTimeout(r, 0));
    expect(tracker.compilingNow()).toEqual([b]);
  });
});
