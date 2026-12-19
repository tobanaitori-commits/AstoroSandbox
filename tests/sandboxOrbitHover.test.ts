/**
 * ADR 0055 追記 5：軌道の線が OFF でも、カーソルの下の天体と選んだ天体の軌道は出す（撮影では出さない）。
 * 描画（WebGL）は使わず、描く天体の並び（renderBodies）だけを確かめる。
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { OrbitCameraRig } from '../src/core/cameraRig';
import type { EngineContext, ExperimentModule } from '../src/core/types';
import createSandbox from '../src/experiments/sandbox';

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

type Body = { id: number; orbit?: readonly number[]; highlight?: boolean };
const bodies = (m: ExperimentModule, capture = false): Body[] => (m as unknown as { renderBodies(c?: boolean): Body[] }).renderBodies(capture);
const withOrbit = (m: ExperimentModule, capture = false) => bodies(m, capture).filter((b) => (b.orbit?.length ?? 0) >= 6).map((b) => b.id);

describe('強調・選んだ天体の軌道（ADR 0055 追記 5）', () => {
  it('OFF なら軌道なし、カーソルの下・選んだ天体だけ軌道を出す、撮影では出さない', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'sun-earth' });
    m.step(ctx, 1 / 60);
    const s = m.telemetry().state ?? {};
    expect(s.ovOrbits).toBe(false);
    const ids = bodies(m).map((b) => b.id);
    const planet = ids[1]!;
    expect(withOrbit(m)).toEqual([]);
    m.handleCommand!(ctx, { type: 'experiment', name: 'hover', value: planet });
    expect(withOrbit(m)).toEqual([planet]);
    expect(withOrbit(m, true)).toEqual([]);
    m.handleCommand!(ctx, { type: 'experiment', name: 'hover', value: -1 });
    m.handleCommand!(ctx, { type: 'experiment', name: 'select', value: planet });
    expect(withOrbit(m)).toEqual([planet]);
  });

  it('今の太陽系（軌道のデータで動く天体）でも、カーソルの下の惑星・衛星・探査機に軌道を出す', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'solar-system' });
    m.step(ctx, 1 / 60);
    const s = m.telemetry().state ?? {};
    const n = Number(s.bodiesCount);
    const byName = new Map<string, number>();
    for (let i = 0; i < n; i++) byName.set(JSON.parse(String(s[`b${i}Spec`])).name, Number(s[`b${i}Id`]));
    for (const name of ['Earth', 'Moon', 'Mars', 'Io']) {
      const id = byName.get(name)!;
      m.handleCommand!(ctx, { type: 'experiment', name: 'hover', value: id });
      expect(withOrbit(m), name).toEqual([id]);
    }
  });

  it('日時のある太陽系では小惑星・彗星・探査機・人工衛星を既定で隠し、ほかのシーンを読めば戻る（ADR 0055 追記 6）', () => {
    const m = createSandbox();
    const ctx = makeCtx();
    m.setup(ctx, { preset: 'solar-system' });
    m.step(ctx, 1 / 60);
    const read = () => {
      const s = m.telemetry().state ?? {};
      const out = new Map<string, boolean>();
      for (let i = 0; i < Number(s.bodiesCount); i++) out.set(JSON.parse(String(s[`b${i}Spec`])).name, s[`b${i}Hidden`] === true);
      return out;
    };
    const h = read();
    for (const n of ['Earth', 'Moon', 'Jupiter', 'Io', 'Pluto', 'Ceres']) expect(h.get(n), n).toBe(false);
    for (const n of ['Vesta', '1P/Halley', 'Voyager 1']) expect(h.get(n), n).toBe(true);
    m.handleCommand!(ctx, { type: 'experiment', name: 'preset', value: 'sun-earth' });
    m.step(ctx, 1 / 60);
    expect([...read().values()].some((x) => x)).toBe(false);
  });
});
