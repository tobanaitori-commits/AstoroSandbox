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
 * オービットカメラの画面の上向き：位置の向き (cos p sin y, sin p, cos p cos y) のピッチ p での微分。
 * |p| < 90° では +Y で上向きにした lookAt と同じ向きになり、極でも向きが決まって、極を越えると逆さまに続く
 */
export function orbitUp(yaw: number, pitch: number): [number, number, number] {
  const sp = Math.sin(pitch);
  return [-sp * Math.sin(yaw), Math.cos(pitch), -sp * Math.cos(yaw)];
}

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

  /**
   * 極を越えて回せる（ユーザーの要望 2026-12-11）。カメラの画面の上向きは orbitUp で決める（極で向きが飛ばない）。
   * 立つ視点・観測者の視線のように、ピッチを仰角として使うときは false のまま
   */
  freePitch = false;

  /** ドラッグ量 [px] → 回転 */
  rotate(dxPx: number, dyPx: number): void {
    const k = 0.005;
    if (this.freePitch) {
      // 極を越えて逆さまのときは横のドラッグを反転（画面で見て同じ向きに回る）
      this.yaw -= dxPx * k * (Math.cos(this.pitch) < 0 ? -1 : 1);
      let p = this.pitch + dyPx * k;
      p = p - 2 * Math.PI * Math.floor((p + Math.PI) / (2 * Math.PI));
      this.pitch = p === -Math.PI ? Math.PI : p;
      return;
    }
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
    const u = orbitUp(this.yaw, this.pitch);
    camera.up.set(u[0], u[1], u[2]);
    camera.lookAt(fwd[0], fwd[1], fwd[2]);
    camera.updateMatrixWorld(true);
  }

  private clampDistance(d: number): number {
    return Math.max(this.minDistance, Math.min(this.maxDistance, d));
  }
}
