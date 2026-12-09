/**
 * ADR 0018：サンドボックスの撮影モード（SPEC §9.2、決定的時刻 t = k / fps）。
 * 撮影は「撮影を始めた時点の状態」から決定的に進め、終わったら撮影前のリアルタイムの状態（時刻・運動・時間制御・軌跡・選択）へ戻す。
 * 単位系：太陽単位（src/world/units.ts）。描画（WebGL）は使わず、step とテレメトリだけを確かめる。
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { OrbitCameraRig } from '../src/core/cameraRig';
import type { CaptureClock, EngineContext, ExperimentModule, TelemetryFrame } from '../src/core/types';
import createSandbox from '../src/experiments/sandbox';

function makeCtx(capture?: CaptureClock): EngineContext {
  return {
    renderer: null as unknown as EngineContext['renderer'],
    camera: new THREE.PerspectiveCamera(45, 16 / 9, 1e-3, 1e5),
    cameraRig: new OrbitCameraRig(),
    quality: 'low',
    renderScale: 1,
    drawingBufferWidth: 1600,
    drawingBufferHeight: 900,
    elapsedSeconds: capture?.timeSec ?? 0,
    capture,
  };
}

function withCapture(ctx: EngineContext, k: number, fps = 30): EngineContext {
  return { ...ctx, capture: { frameIndex: k, fps, timeSec: k / fps, seed: 1 }, elapsedSeconds: k / fps };
}

const state = (m: ExperimentModule): NonNullable<TelemetryFrame['state']> => m.telemetry().state ?? {};
const positions = (m: ExperimentModule): number[] => {
  const s = state(m);
  const n = Number(s.bodiesCount);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Number(s[`b${i}X`]), Number(s[`b${i}Y`]), Number(s[`b${i}Z`]));
  return out;
};

function runCapture(m: ExperimentModule, ctx: EngineContext, frames: number): number[] {
  m.beginCapture!(withCapture(ctx, 0));
  for (let k = 0; k < frames; k++) m.step(withCapture(ctx, k), k === 0 ? 0 : 1 / 30);
  const out = [Number(state(m).simTimeS), ...positions(m)];
  m.endCapture!(ctx);
  return out;
}

describe('sandbox の撮影モード', () => {
  it('撮影に必要な口をすべて持つ', () => {
    const m = createSandbox();
    expect(typeof m.beginCapture).toBe('function');
    expect(typeof m.endCapture).toBe('function');
    expect(typeof m.renderOfflineFrame).toBe('function');
    expect(typeof m.captureCameraSnapshot).toBe('function');
    expect(typeof m.applyCameraKeyframe).toBe('function');
    expect(typeof m.subtitleOverlayData).toBe('function');
  });

  it('撮影は今の状態から始まり、一時停止中でも進み、終わると撮影前の状態へ戻る', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'sun-earth' });
    for (let i = 0; i < 20; i++) m.step(ctx, 1 / 60);
    m.handleCommand!(ctx, { type: 'time', action: { kind: 'pause' } });
    m.step(ctx, 1 / 60);
    const before = { t: Number(state(m).simTimeS), pos: positions(m), paused: m.telemetry().time?.paused };
    expect(before.t).toBeGreaterThan(0);
    expect(before.paused).toBe(true);

    m.beginCapture!(withCapture(ctx, 0));
    m.step(withCapture(ctx, 0), 0);
    expect(Number(state(m).simTimeS)).toBeCloseTo(before.t, 6);
    for (let k = 1; k <= 30; k++) m.step(withCapture(ctx, k), 1 / 30);
    expect(Number(state(m).simTimeS)).toBeGreaterThan(before.t);
    m.endCapture!(ctx);

    expect(Number(state(m).simTimeS)).toBeCloseTo(before.t, 6);
    const after = positions(m);
    after.forEach((x, i) => expect(x).toBeCloseTo(before.pos[i]!, 9));
    expect(m.telemetry().time?.paused).toBe(true);
  });

  it('同じ状態から撮れば同じ結果（決定的）', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'figure-eight' });
    const a = runCapture(m, ctx, 45);
    const b = runCapture(m, ctx, 45);
    expect(b).toEqual(a);
  });

  it('撮影は元に戻すの履歴と巻き戻しの一覧を変えない', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'sun-earth' });
    m.handleCommand!(ctx, { type: 'experiment', name: 'addAuto', value: 'planet' });
    const edit = m.telemetry().edit;
    const snaps = m.telemetry().time?.snapshots?.length;
    runCapture(m, ctx, 20);
    expect(m.telemetry().edit).toEqual(edit);
    expect(m.telemetry().time?.snapshots?.length).toBe(snaps);
  });

  it('接触で止まっても撮影の後は撮影前に戻る（接触の知らせも残らない）', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'pythagorean' });
    expect(state(m).contact).toBe(false);
    runCapture(m, ctx, 10);
    expect(state(m).contact).toBe(false);
    expect(Number(state(m).simTimeS)).toBe(0);
  });

  it('カメラのキーフレーム：視点は sandbox、他の視点のキーフレームは無視、距離は範囲に収める', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'sun-earth' });
    ctx.cameraRig.yaw = 0.3;
    ctx.cameraRig.pitch = 0.2;
    const k = m.captureCameraSnapshot!(ctx);
    expect(k.view).toBe('sandbox');
    expect(k.yaw).toBeCloseTo(0.3);
    m.applyCameraKeyframe!(ctx, { ...k, view: 'overview', yaw: 1.5 });
    expect(ctx.cameraRig.yaw).toBeCloseTo(0.3);
    m.applyCameraKeyframe!(ctx, { ...k, yaw: 1.2, pitch: 3, distance: 1e30 });
    expect(ctx.cameraRig.yaw).toBeCloseTo(1.2);
    expect(ctx.cameraRig.pitch).toBeLessThan(Math.PI / 2);
    expect(ctx.cameraRig.distance).toBeLessThanOrEqual(ctx.cameraRig.maxDistance);
  });

  it('字幕：座標時・天体の数と、重複のない信頼度バッジ', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'sun-earth' });
    m.step(ctx, 1 / 60);
    const d = m.subtitleOverlayData!();
    const keys = d.items.map((i) => i.key);
    expect(keys).toContain('sbSimTime');
    expect(keys).toContain('sbBodies');
    expect(new Set(d.badges).size).toBe(d.badges.length);
    expect(d.badges).toContain('ESTABLISHED');
  });
});
