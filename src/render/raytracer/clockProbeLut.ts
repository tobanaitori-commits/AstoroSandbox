import * as THREE from 'three';
import type { ClockWorldline } from '../../physics/schwarzschildClocks';

/**
 * 時計のビーコンの表（Phase 6 / 6A、ADR 0013 §1.4）。bhPhase1Raytracer.ts の GLSL（PROBE_LUT_WIDTH / PROBE_LUT_ROWS）と同じ配置。
 *   時計 i の年齢 a（= T − T_release、R_s/c）を等間隔 span = endAge / (N − 1) で N = 2048 × 4 点サンプルし、
 *   (r, τ, u^T, u^r) を RGBA32F で行 4i〜4i+3 に格納する。静止落下の時計だけが使う（他の種類はシェーダー内の閉形式）。
 * 値は src/physics/schwarzschildClocks.ts の世界線 at() そのもの（テストと同じ CPU の float64 計算を float32 に丸めたもの）。
 */
export const PROBE_LUT_WIDTH = 2048;
export const PROBE_LUT_ROWS = 4;
export const MAX_PROBES = 4;
const SAMPLES = PROBE_LUT_WIDTH * PROBE_LUT_ROWS;

export class ClockProbeLut {
  readonly texture: THREE.DataTexture;
  private readonly data: Float32Array;

  constructor() {
    this.data = new Float32Array(PROBE_LUT_WIDTH * PROBE_LUT_ROWS * MAX_PROBES * 4);
    this.texture = new THREE.DataTexture(this.data, PROBE_LUT_WIDTH, PROBE_LUT_ROWS * MAX_PROBES, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  /** 時計 i の表を作り直し、年齢の刻み span を返す（GPU へは次の描画で転送） */
  fill(i: number, wl: ClockWorldline): number {
    const endAge = Number.isFinite(wl.endT) ? wl.endT : 1;
    const span = endAge / (SAMPLES - 1);
    const base = i * SAMPLES * 4;
    for (let k = 0; k < SAMPLES; k++) {
      const e = wl.at(k * span);
      const o = base + k * 4;
      this.data[o] = e.r;
      this.data[o + 1] = e.tau;
      this.data[o + 2] = e.uT;
      this.data[o + 3] = Number.isFinite(e.uR) ? e.uR : -1e6;
    }
    this.texture.needsUpdate = true;
    return span;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
