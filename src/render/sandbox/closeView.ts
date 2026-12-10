/**
 * sandbox の近接描画（ADR 0024）：白色矮星・褐色矮星・ガス惑星を compact-objects と同じシェーダー（CompactScene）で描く。
 *
 * 座標系：天体の中心が原点、長さの単位は天体の赤道半径、軸は sandbox の慣性系と同じ（y が上）。
 * 他の天体と空は ExactView の全天キューブマップ（カメラの位置から、描く天体を除いて描いたもの）を背景にする。
 */
import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { CompactScene } from '../compact/compactScene';
import type { CloseViewParams } from './closeRouting';

export class CloseView {
  private readonly compact: CompactScene;
  /** compact-objects と同じ near・far（天体の半径の単位） */
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);

  constructor(noise: THREE.Data3DTexture, blackbody: THREE.DataTexture, encodeLdr: boolean) {
    // 背景は描くたびに差し替える（それまでは空のキューブ）
    this.compact = new CompactScene(noise, blackbody, new THREE.CubeTexture(), encodeLdr, encodeLdr);
  }

  /**
   * 描く。camRel はカメラの位置（天体から、赤道半径の単位）、quaternion・fovDeg・aspect は sandbox のカメラのもの。
   * time は CompactScene の表示時間 [s]、sunDir は光源の向き（天体の座標系）。
   */
  render(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
    o: {
      params: CloseViewParams;
      camRel: Float64Vec3;
      quaternion: THREE.Quaternion;
      fovDeg: number;
      aspect: number;
      heightPx: number;
      time: number;
      band: number;
      bandTheta: number;
      sky: THREE.CubeTexture | null;
      skyLdr: boolean;
      sunDir: readonly [number, number, number];
      earthCompare: boolean;
      jitter: { x: number; y: number } | null;
      viewport?: { width: number; height: number };
      strip?: { y: number; height: number } | null;
    },
  ): void {
    const c = this.compact;
    const p = o.params;
    c.setView(p.view);
    c.setOptions({ earthCompare: o.earthCompare, ringParticles: true });
    c.setBody({ tempK: p.tempK, earthScale: p.earthScale, oblate: p.oblate, spinRate: p.spinRate, ringOmega1: p.ringOmega1, ring: p.ring, sunDir: o.sunDir });
    c.shared.uTime.value = o.time;
    c.shared.uBand.value = o.band;
    c.shared.uBandTheta.value = o.bandTheta;
    if (o.sky) c.sky.uSkyCube.value = o.sky;
    c.sky.uSkyCubeLdr.value = o.skyLdr ? 1 : 0;
    const cam = this.camera;
    cam.fov = o.fovDeg;
    cam.aspect = o.aspect;
    cam.position.set(o.camRel[0], o.camRel[1], o.camRel[2]);
    cam.quaternion.copy(o.quaternion);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    c.pixelAngle.value = (2 * Math.tan(THREE.MathUtils.degToRad(o.fovDeg) / 2)) / Math.max(o.heightPx, 1);
    const W = o.viewport?.width ?? target.width;
    const H = o.viewport?.height ?? target.height;
    if (o.jitter) cam.setViewOffset(W, H, (o.jitter.x * W) / 2, (o.jitter.y * H) / 2, W, H);
    renderer.setRenderTarget(target);
    if (o.strip) {
      target.scissor.set(0, o.strip.y, W, o.strip.height);
      target.scissorTest = true;
    } else target.scissorTest = false;
    renderer.clear(true, true, false);
    renderer.render(c.scene, cam);
    target.scissorTest = false;
    if (o.jitter) cam.clearViewOffset();
  }

  dispose(): void {
    this.compact.dispose();
  }
}
