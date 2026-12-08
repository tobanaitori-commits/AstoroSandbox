import * as THREE from 'three';
import { buildLensLut, LENS_LUT_ALPHA_SAMPLES, LENS_LUT_PSI_SAMPLES } from '../../physics/lensMap';

/**
 * Mode C の事前計算レンズ写像 LUT を GPU の R32F DataTexture として保持する。
 * LUT は観測者半径 ro に依存するため、カメラの BH からの距離が一定割合以上変化したら CPU で再計算する
 * （ズーム中は最短 intervalMs ごとに再計算して CPU 負荷を抑える）。
 */
export class LensLutTexture {
  readonly texture: THREE.DataTexture;
  readonly size = new THREE.Vector2(LENS_LUT_PSI_SAMPLES, LENS_LUT_ALPHA_SAMPLES);
  ro = -1;
  rebuildCount = 0;
  lastBuildMs = 0;
  private lastBuildAt = -Infinity;

  constructor(
    private readonly relTolerance = 0.01,
    private readonly intervalMs = 120,
  ) {
    const data = new Float32Array(LENS_LUT_PSI_SAMPLES * LENS_LUT_ALPHA_SAMPLES);
    this.texture = new THREE.DataTexture(
      data,
      LENS_LUT_PSI_SAMPLES,
      LENS_LUT_ALPHA_SAMPLES,
      THREE.RedFormat,
      THREE.FloatType,
    );
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  /** 必要なら再計算。戻り値：LUT が有効（ro に十分近い）か */
  update(ro: number, nowMs: number, force = false): boolean {
    const stale = this.ro < 0 || Math.abs(ro - this.ro) / ro > this.relTolerance;
    if (force || (stale && nowMs - this.lastBuildAt >= this.intervalMs)) {
      const t0 = performance.now();
      const lut = buildLensLut(ro, LENS_LUT_ALPHA_SAMPLES, LENS_LUT_PSI_SAMPLES);
      (this.texture.image.data as Float32Array).set(lut.data);
      this.texture.needsUpdate = true;
      this.ro = ro;
      this.rebuildCount++;
      this.lastBuildMs = performance.now() - t0;
      this.lastBuildAt = nowMs;
    }
    return this.ro > 0;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
