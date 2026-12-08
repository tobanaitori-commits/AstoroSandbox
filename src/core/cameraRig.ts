import type { PerspectiveCamera } from 'three';
import {
  vec3,
  vec3Add,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type Float64Vec3,
} from './floatingOrigin';

/**
 * float64 のオービットカメラリグ。
 * 座標系：実験のワールド座標（右手系, +Y 上）。単位は実験の基準単位（R_s や km）。
 * three.js のカメラには「向き」だけを反映し、位置は常に原点（floating origin）。
 */
export class OrbitCameraRig {
  target: Float64Vec3 = vec3(0, 0, 0);
  yaw = 0;
  pitch = 0;
  distance = 10;
  minDistance = 1e-6;
  maxDistance = 1e12;

  /** ターゲットと位置からリグを設定 */
  set(target: Float64Vec3, position: Float64Vec3): void {
    this.target = [...target] as Float64Vec3;
    const off = vec3Sub(position, target);
    const d = vec3Length(off);
    this.distance = this.clampDistance(d);
    const n = vec3Normalize(off);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, n[1])));
    this.yaw = Math.atan2(n[0], n[2]);
  }

  setLimits(minDistance: number, maxDistance: number): void {
    this.minDistance = minDistance;
    this.maxDistance = maxDistance;
    this.distance = this.clampDistance(this.distance);
  }

  /** ドラッグ量 [px] → 回転 */
  rotate(dxPx: number, dyPx: number): void {
    const k = 0.005;
    this.yaw -= dxPx * k;
    const lim = Math.PI / 2 - 1e-3;
    this.pitch = Math.max(-lim, Math.min(lim, this.pitch + dyPx * k));
  }

  /** ホイール量 → 対数ズーム（距離を乗算的に変える） */
  zoom(deltaY: number): void {
    this.distance = this.clampDistance(this.distance * Math.exp(deltaY * 0.0015));
  }

  position(): Float64Vec3 {
    const cp = Math.cos(this.pitch);
    const off = vec3(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw));
    return vec3Add(this.target, vec3Scale(off, this.distance));
  }

  /** three.js カメラへ向きを反映（位置は原点） */
  applyTo(camera: PerspectiveCamera): void {
    const pos = this.position();
    const fwd = vec3Normalize(vec3Sub(this.target, pos));
    camera.position.set(0, 0, 0);
    camera.up.set(0, 1, 0);
    camera.lookAt(fwd[0], fwd[1], fwd[2]);
    camera.updateMatrixWorld(true);
  }

  private clampDistance(d: number): number {
    return Math.max(this.minDistance, Math.min(this.maxDistance, d));
  }
}
