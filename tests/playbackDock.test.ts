/**
 * ADR 0019：再生だけの実験（comet・nbody・supernova・stellar・wormhole のタイムマシン）を下の帯（共通の時間制御）へ載せる。
 * 速さのつまみ（自動／手動）は出さず、再生／一時停止・コマ送り・最初から、だけを共通にする。
 * 描画（WebGL）は使わず、純粋な関数とテレメトリ・コマンドだけを確かめる。
 */
import { describe, expect, it } from 'vitest';
import { playbackDt, playbackIntent, playbackTimeTelemetry, STEP_REAL_SECONDS } from '../src/core/timeControl';

describe('playbackTimeTelemetry', () => {
  it('速さのつまみと巻き戻しを持たず、最初からを持つ', () => {
    const t = playbackTimeTelemetry(false);
    expect(t.paused).toBe(false);
    expect(t.rateControl).toBe(false);
    expect(t.replay).toBe(true);
    expect(t.rewind).toBe(false);
    expect(t.snapshots).toEqual([]);
    expect(playbackTimeTelemetry(true).paused).toBe(true);
  });
});

describe('playbackIntent（帯の操作 → 実験の再生の操作）', () => {
  it('再生中の切り替えは一時停止、停止中は再生', () => {
    expect(playbackIntent({ kind: 'toggle' }, false, false)).toBe('pause');
    expect(playbackIntent({ kind: 'toggle' }, true, false)).toBe('play');
  });
  it('終わりまで進んだあとの再生は最初から', () => {
    expect(playbackIntent({ kind: 'toggle' }, true, true)).toBe('replay');
    expect(playbackIntent({ kind: 'play' }, true, true)).toBe('replay');
  });
  it('コマ送りは停止中だけ、最初からはいつでも', () => {
    expect(playbackIntent({ kind: 'step' }, true, false)).toBe('step');
    expect(playbackIntent({ kind: 'step' }, false, false)).toBeNull();
    expect(playbackIntent({ kind: 'replay' }, false, false)).toBe('replay');
  });
  it('速さ・基準の時計・巻き戻しの操作は無視する', () => {
    expect(playbackIntent({ kind: 'mode', mode: 'manual' }, false, false)).toBeNull();
    expect(playbackIntent({ kind: 'rate', log10Rate: 3 }, false, false)).toBeNull();
    expect(playbackIntent({ kind: 'snapshot' }, false, false)).toBeNull();
  });
});

describe('playbackDt', () => {
  it('再生中はそのフレームの実時間、停止中は 0、コマ送りは 1/30 s', () => {
    expect(playbackDt(true, false, 0.016)).toBe(0.016);
    expect(playbackDt(false, false, 0.016)).toBe(0);
    expect(playbackDt(false, true, 0.016)).toBe(STEP_REAL_SECONDS);
  });
});

// ── 実験ごとの帯の操作（WebGL なし：handleCommand・step・telemetry だけ） ──
import * as THREE from 'three';
import { OrbitCameraRig } from '../src/core/cameraRig';
import type { EngineContext, ExperimentModule } from '../src/core/types';
import createComet from '../src/experiments/comet-showcase';
import createNbody from '../src/experiments/nbody-lab';
import createSupernova from '../src/experiments/supernova-lab';
import createStellar from '../src/experiments/stellar-evolution';
import createWormhole from '../src/experiments/wormhole-lab';

function makeCtx(): EngineContext {
  return {
    renderer: null as unknown as EngineContext['renderer'],
    camera: new THREE.PerspectiveCamera(45, 16 / 9, 1e-3, 1e5),
    cameraRig: new OrbitCameraRig(),
    quality: 'low',
    renderScale: 1,
    drawingBufferWidth: 1600,
    drawingBufferHeight: 900,
    elapsedSeconds: 0,
  };
}

/** [id, 作る, 時刻が表示の値に出る視点（なければ既定）] */
const PLAYBACK_EXPERIMENTS: [string, () => ExperimentModule, string | null][] = [
  // 彗星の既定の視点（地球と彗星）は表示の値に時刻が出ないので、SL9 の視点で確かめる
  ['comet-showcase', createComet, 'sl9'],
  ['nbody-lab', createNbody, null],
  ['supernova-lab', createSupernova, null],
  ['stellar-evolution', createStellar, null],
];

describe.each(PLAYBACK_EXPERIMENTS)('%s を下の帯で操作する（ADR 0019）', (_id, create, view) => {
  const time = (m: ExperimentModule) => m.telemetry().time!;
  const setupModule = () => {
    const m = create();
    const ctx = makeCtx();
    m.setup(ctx);
    if (view) m.handleCommand!(ctx, { type: 'experiment', name: 'view', value: view });
    return { m, ctx };
  };

  it('速さのつまみなし・最初からありの帯を出す', () => {
    const { m } = setupModule();
    const t = time(m);
    expect(t).toBeDefined();
    expect(t.rateControl).toBe(false);
    expect(t.replay).toBe(true);
    expect(t.paused).toBe(false);
  });

  it('切り替えで一時停止し、もう一度で再生する', () => {
    const { m, ctx } = setupModule();
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'toggle' } });
    expect(time(m).paused).toBe(true);
    expect(m.telemetry().state?.playing).toBe(false);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'toggle' } });
    expect(time(m).paused).toBe(false);
  });

  it('一時停止中は進まず、コマ送りで 1 コマだけ進む', () => {
    const { m, ctx } = setupModule();
    m.step(ctx, 1 / 60);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'pause' } });
    const snap = () => JSON.stringify(m.telemetry().values);
    const before = snap();
    m.step(ctx, 1 / 60);
    m.step(ctx, 1 / 60);
    expect(snap()).toBe(before);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'step' } });
    m.step(ctx, 1 / 60);
    expect(snap()).not.toBe(before);
    expect(time(m).paused).toBe(true);
    const after = snap();
    m.step(ctx, 1 / 60);
    expect(snap()).toBe(after);
  });

  it('最初からで再生し直す', () => {
    const { m, ctx } = setupModule();
    const start = JSON.stringify(m.telemetry().values);
    for (let i = 0; i < 30; i++) m.step(ctx, 1 / 30);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'pause' } });
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'replay' } });
    expect(time(m).paused).toBe(false);
    expect(JSON.stringify(m.telemetry().values)).toBe(start);
  });
});

describe('wormhole-lab：帯はタイムマシンの視点だけ（ADR 0019）', () => {
  it('他の視点では帯を出さず、タイムマシンでは出す', () => {
    const m = createWormhole();
    const ctx = makeCtx();
    m.setup(ctx);
    expect(m.telemetry().time).toBeUndefined();
    m.handleCommand!(ctx, { type: 'experiment', name: 'view', value: 'time_machine' });
    const t = m.telemetry().time;
    expect(t?.rateControl).toBe(false);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'toggle' } });
    expect(m.telemetry().time?.paused).toBe(true);
    expect(m.telemetry().state?.tmPlaying).toBe(false);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'replay' } });
    expect(m.telemetry().time?.paused).toBe(false);
  });
});
