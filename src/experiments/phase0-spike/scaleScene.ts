import * as THREE from 'three';
import {
  AU_KM,
  NEUTRON_STAR_RADIUS_KM,
  RED_SUPERGIANT_RADIUS_KM,
  float32Ulp,
  logarithmicDepth,
  vec3,
  vec3Add,
  vec3Distance,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  worldToCameraRelative,
  type Float64Vec3,
} from '../../core/floatingOrigin';
import type { BadgeEntry, EngineContext, TelemetryValue } from '../../core/types';

/**
 * Mode Scale：floating origin ＋ 対数深度バッファの検証シーン。
 * 単位系：km。座標系：中性子星中心を原点とするワールド座標（float64, CPU）。
 * GPU にはカメラ相対座標（worldToCameraRelative）のみを渡す。three.js カメラは常に原点。
 * 重力レンズ等の相対論効果は描画しない（平坦空間）。[APPROXIMATION]
 */

export type ScaleDisplay = 'real' | 'exaggerated';
export type ScaleCameraPreset = 'nearNeutronStar' | 'intermediate' | 'nearSupergiant';

const NS_CENTER: Float64Vec3 = vec3(0, 0, 0);
const RSG_CENTER: Float64Vec3 = vec3(10 * AU_KM, 0, 0);

/** 誇張表示の倍率（実寸ではないことを HUD に常時表示する） */
const EXAGGERATION = { ns: 1000, rsg: 0.1 } as const;

const bodyVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
out vec3 vNormalV;
out vec3 vPosV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vPosV = mv.xyz;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

// 周縁減光：I(μ)/I(1) = 1 − u(1 − μ)（線形周縁減光則。教科書例: D. F. Gray, "The Observation and
// Analysis of Stellar Photospheres"）。μ = cos(視線と法線のなす角)。係数 u は演出値。[APPROXIMATION]
const bodyFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform float uLimbU;
in vec3 vNormalV;
in vec3 vPosV;
layout(location = 0) out highp vec4 fragColor;
void main() {
  float mu = clamp(dot(normalize(vNormalV), normalize(-vPosV)), 0.0, 1.0);
  float limb = 1.0 - uLimbU * (1.0 - mu);
  fragColor = vec4(pow(uColor * limb, vec3(1.0 / 2.2)), 1.0);
  #include <logdepthbuf_fragment>
}
`;

function bodyMaterial(color: THREE.Color, limbU: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: bodyVertex,
    fragmentShader: bodyFragment,
    uniforms: { uColor: { value: color }, uLimbU: { value: limbU } },
  });
}

export class ScaleScene {
  display: ScaleDisplay = 'real';
  preset: ScaleCameraPreset = 'nearNeutronStar';

  private readonly scene = new THREE.Scene();
  private readonly sphere = new THREE.SphereGeometry(1, 128, 64);
  private readonly nsMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly rsgMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly markers: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly markerWorld: Float64Vec3[] = [];
  private readonly line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly tmp = new Float32Array(3);

  private camPos: Float64Vec3 = vec3(0, 0, 0);

  constructor() {
    this.nsMesh = new THREE.Mesh(this.sphere, bodyMaterial(new THREE.Color(0.75, 0.85, 1.4), 0.3));
    this.rsgMesh = new THREE.Mesh(this.sphere, bodyMaterial(new THREE.Color(1.3, 0.45, 0.18), 0.6));

    // 距離マーカー：中性子星から赤色超巨星方向へ 10^k km（k = 2..8）＋ 両天体の中心（サブピクセル時の目印）
    const colors: number[] = [];
    for (let k = 2; k <= 8; k++) {
      this.markerWorld.push(vec3(10 ** k, 0, 0));
      colors.push(0.3, 0.8, 0.9);
    }
    this.markerWorld.push(NS_CENTER, RSG_CENTER);
    colors.push(0.8, 0.9, 1.0, 1.0, 0.5, 0.3);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.markerWorld.length * 3), 3));
    mg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    this.markers = new THREE.Points(
      mg,
      new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true, depthWrite: false }),
    );

    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x2a6f7a, transparent: true, opacity: 0.6 }));

    for (const o of [this.nsMesh, this.rsgMesh, this.markers, this.line]) {
      o.frustumCulled = false;
      this.scene.add(o);
    }
  }

  get nsRadius(): number {
    return NEUTRON_STAR_RADIUS_KM * (this.display === 'exaggerated' ? EXAGGERATION.ns : 1);
  }

  get rsgRadius(): number {
    return RED_SUPERGIANT_RADIUS_KM * (this.display === 'exaggerated' ? EXAGGERATION.rsg : 1);
  }

  activate(ctx: EngineContext): void {
    ctx.camera.near = 1e-3; // km
    ctx.camera.far = 1e11; // km（対数深度バッファ前提）
    ctx.camera.updateProjectionMatrix();
    this.applyPreset(ctx, this.preset);
  }

  applyPreset(ctx: EngineContext, preset: ScaleCameraPreset): void {
    this.preset = preset;
    const rig = ctx.cameraRig;
    switch (preset) {
      case 'nearNeutronStar': {
        // 中性子星表面から高度 50 km（誇張表示では半径と同じ倍率で高度も拡大）。
        // 超巨星と反対側からほぼ +x 方向を見るので、10 AU 先の超巨星が中性子星の背後に入る。
        const alt = 50 * (this.nsRadius / NEUTRON_STAR_RADIUS_KM);
        const dir = vec3Normalize(vec3(-1, 0.42, 0.3));
        rig.setLimits(this.nsRadius * 1.001, 1e11);
        rig.set(NS_CENTER, vec3Add(NS_CENTER, vec3Scale(dir, this.nsRadius + alt)));
        break;
      }
      case 'intermediate': {
        const target = vec3(5 * AU_KM, 0, 0);
        rig.setLimits(1, 1e11);
        rig.set(target, vec3Add(target, vec3(-2 * AU_KM, 3 * AU_KM, 11 * AU_KM)));
        break;
      }
      case 'nearSupergiant': {
        const dir = vec3Normalize(vec3(-1, 0.25, 0.55));
        rig.setLimits(this.rsgRadius * 1.0001, 1e11);
        rig.set(RSG_CENTER, vec3Add(RSG_CENTER, vec3Scale(dir, this.rsgRadius * 1.06)));
        break;
      }
    }
  }

  setDisplay(ctx: EngineContext, display: ScaleDisplay): void {
    this.display = display;
    this.applyPreset(ctx, this.preset);
  }

  step(ctx: EngineContext): void {
    this.camPos = ctx.cameraRig.position();
    const cam = this.camPos;
    // floating origin：各オブジェクトの位置をカメラ相対（float64 で差 → float32）で設定
    const ns = worldToCameraRelative(NS_CENTER, cam, this.tmp);
    this.nsMesh.position.set(ns[0], ns[1], ns[2]);
    this.nsMesh.scale.setScalar(this.nsRadius);
    const rsg = worldToCameraRelative(RSG_CENTER, cam, this.tmp);
    this.rsgMesh.position.set(rsg[0], rsg[1], rsg[2]);
    this.rsgMesh.scale.setScalar(this.rsgRadius);

    const mp = this.markers.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = mp.array as Float32Array;
    for (let i = 0; i < this.markerWorld.length; i++) {
      worldToCameraRelative(this.markerWorld[i], cam, this.tmp);
      arr[i * 3] = this.tmp[0];
      arr[i * 3 + 1] = this.tmp[1];
      arr[i * 3 + 2] = this.tmp[2];
    }
    mp.needsUpdate = true;

    const lp = this.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const la = lp.array as Float32Array;
    la.set(worldToCameraRelative(NS_CENTER, cam, this.tmp), 0);
    la.set(worldToCameraRelative(RSG_CENTER, cam, this.tmp), 3);
    lp.needsUpdate = true;
  }

  render(ctx: EngineContext): void {
    ctx.renderer.render(this.scene, ctx.camera);
  }

  telemetryValues(ctx: EngineContext): Record<string, TelemetryValue> {
    const cam = this.camPos;
    const dNs = vec3Distance(cam, NS_CENTER);
    const dRsg = vec3Distance(cam, RSG_CENTER);
    const maxAbs = Math.max(Math.abs(cam[0]), Math.abs(cam[1]), Math.abs(cam[2]));
    const fwd = vec3Normalize(vec3Sub(ctx.cameraRig.target, cam));
    const viewDepth = (p: Float64Vec3) => {
      const d = vec3Sub(p, cam);
      return d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
    };
    return {
      displayMode: this.display,
      nsRadiusShownKm: this.nsRadius,
      rsgRadiusShownKm: this.rsgRadius,
      distToNsSurfaceKm: dNs - this.nsRadius,
      distToRsgSurfaceKm: dRsg - this.rsgRadius,
      nsAngularDiameterDeg: THREE.MathUtils.radToDeg(2 * Math.asin(Math.min(1, this.nsRadius / dNs))),
      rsgAngularDiameterDeg: THREE.MathUtils.radToDeg(2 * Math.asin(Math.min(1, this.rsgRadius / dRsg))),
      f32UlpNsM: float32Ulp(dNs) * 1000,
      f32UlpRsgKm: float32Ulp(dRsg),
      naiveF32UlpKm: float32Ulp(maxAbs),
      logDepthNs: logarithmicDepth(viewDepth(NS_CENTER) - this.nsRadius, ctx.camera.far),
      logDepthRsg: logarithmicDepth(viewDepth(RSG_CENTER) - this.rsgRadius, ctx.camera.far),
    };
  }

  badges(): BadgeEntry[] {
    return [
      { elementKey: 'badges.radiiRepresentative', badge: 'APPROXIMATION' },
      this.display === 'real'
        ? { elementKey: 'badges.realScale', badge: 'ESTABLISHED' }
        : { elementKey: 'badges.exaggeratedScale', badge: 'ILLUSTRATIVE' },
      { elementKey: 'badges.flatSpace', badge: 'APPROXIMATION' },
      // 線形周縁減光の法則は近似だが、係数は演出値
      { elementKey: 'badges.limbDarkening', badge: 'ILLUSTRATIVE' },
    ];
  }

  dispose(): void {
    this.sphere.dispose();
    this.nsMesh.material.dispose();
    this.rsgMesh.material.dispose();
    this.markers.geometry.dispose();
    this.markers.material.dispose();
    this.line.geometry.dispose();
    this.line.material.dispose();
  }
}
