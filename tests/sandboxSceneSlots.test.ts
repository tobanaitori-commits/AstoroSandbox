/**
 * ADR 0055 追記 5：描く天体の枠は天体の数に合わせて足す（前は 32 で、今の太陽系の 33 個目より後が 3D で描かれなかった）。
 * WebGL は使わず、シーンのオブジェクトの見え方だけを確かめる。
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAX_BODIES } from '../src/world/bodies';
import { MAX_SLOTS, SandboxScene, type SandboxRenderBody } from '../src/render/sandbox/sandboxScene';

function makeScene(): SandboxScene {
  const noise = new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2);
  const bb = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const cube = new THREE.CubeTexture();
  return new SandboxScene(noise, bb, cube, false, false);
}

describe('描く天体の枠', () => {
  it('上限は天体の上限と同じ', () => {
    expect(MAX_SLOTS).toBe(MAX_BODIES);
  });
  it('80 個の天体なら 80 個とも描き、80 個目の軌道の線も出る', () => {
    const scene = makeScene();
    const n = 80;
    const ring = Array.from({ length: 65 }, (_, k) => [Math.cos(k / 10) * 200, 0, Math.sin(k / 10) * 200]).flat();
    const bodies: SandboxRenderBody[] = Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      cls: 'planet',
      pos: [200 + i, 0, 0],
      radius: 0.01,
      teffK: null,
      trail: [],
      orbit: i === n - 1 ? ring : [],
    }));
    scene.update({ bodies, camPos: [0, 300, 0], scale: 300, pixelAngle: 1e-3, exaggerate: true, selectedId: null, grid: null, band: 0, bandTheta: 0 });
    const lines = scene.scene.children.filter((o): o is THREE.Line => o instanceof THREE.Line && o.visible && o.geometry.drawRange.count >= 2);
    expect(lines.length).toBeGreaterThanOrEqual(1);
  });
});
