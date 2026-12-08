import * as THREE from 'three';
import {
  BROWN_DWARF,
  EARTH_RADIUS_KM,
  GAS_GIANT,
  RING_INNER_RP,
  RING_OUTER_RP,
  WHITE_DWARF,
  gasGiantProperties,
  keplerAngularVelocity,
} from '../../physics/compactCatalog';
import { skyFragment, skyVertex } from '../sun/sunShaders';
import {
  bodyVertex,
  brownDwarfFragment,
  gasGiantFragment,
  particleFragment,
  particleVertex,
  ringFragment,
  whiteDwarfFragment,
  wireFragment,
  wireVertex,
} from './compactShaders';
import { RING_PARTICLE_COUNT, buildRingParticles } from './ringLayout';

/**
 * 白色矮星・褐色矮星・ガス惑星のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。
 * 座標系・単位系は compactShaders.ts のとおり（長さは天体の赤道半径 = 1、環は y = 0 面）。
 * すべて uTime の解析関数なので、撮影モードで同じ時刻から同じ画像を再現できる（SPEC §12）。
 */

export type CompactSceneView = 'white_dwarf' | 'brown_dwarf' | 'gas_giant';

/** ガス惑星の再生速度：表示 1 秒 = 1200 秒（自転約 32 秒）[ILLUSTRATIVE] */
export const GAS_GIANT_TIME_SCALE = 1200;

const SUN_DIR = new THREE.Vector3(0.8, 0.3, 0.5).normalize();

/** 緯線・経線のワイヤー球。aAccent = 1 は赤道 */
function buildWireSphere(radius: number, segments = 96): THREE.BufferGeometry {
  const pos: number[] = [];
  const accent: number[] = [];
  const add = (at: (t: number) => [number, number, number], value: number) => {
    for (let i = 0; i < segments; i++) {
      pos.push(...at(i / segments), ...at((i + 1) / segments));
      accent.push(value, value);
    }
  };
  for (let k = -2; k <= 2; k++) {
    const lat = (k * Math.PI) / 6;
    const y = radius * Math.sin(lat);
    const rr = radius * Math.cos(lat);
    add((t) => [rr * Math.sin(2 * Math.PI * t), y, rr * Math.cos(2 * Math.PI * t)], k === 0 ? 1 : 0);
  }
  for (let k = 0; k < 6; k++) {
    const lon = (k * Math.PI) / 6;
    add((t) => {
      const a = 2 * Math.PI * t;
      return [radius * Math.sin(a) * Math.sin(lon), radius * Math.cos(a), radius * Math.sin(a) * Math.cos(lon)];
    }, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aAccent', new THREE.Float32BufferAttribute(accent, 1));
  return g;
}

export class CompactScene {
  readonly scene = new THREE.Scene();

  /** 全マテリアルで共有する uniform */
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uBandTheta: { value: 1 },
    uEncodeLdr: { value: 0 },
  };
  readonly pixelAngle = { value: 0.001 };

  private readonly groups: Record<CompactSceneView, THREE.Group> = {
    white_dwarf: new THREE.Group(),
    brown_dwarf: new THREE.Group(),
    gas_giant: new THREE.Group(),
  };
  private readonly earth: THREE.LineSegments;
  private readonly particles: THREE.InstancedMesh;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];

  constructor(
    noise: THREE.Data3DTexture,
    blackbody: THREE.DataTexture,
    skyCube: THREE.CubeTexture,
    skyCubeLdr: boolean,
    encodeLdr: boolean,
  ) {
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;

    const material = (
      vertexShader: string,
      fragmentShader: string,
      uniforms: Record<string, THREE.IUniform> = {},
      extra: THREE.ShaderMaterialParameters = {},
    ) => {
      const m = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: { ...this.shared, ...uniforms },
        ...extra,
      });
      this.materials.push(m);
      return m;
    };
    const mesh = (geometry: THREE.BufferGeometry, mat: THREE.ShaderMaterial, parent: THREE.Object3D, order = 0) => {
      this.geometries.push(geometry);
      const m = new THREE.Mesh(geometry, mat);
      m.frustumCulled = false;
      m.renderOrder = order;
      parent.add(m);
      return m;
    };

    // 全天背景
    mesh(
      new THREE.SphereGeometry(50, 48, 32),
      material(
        skyVertex,
        skyFragment,
        {
          uSkyCube: { value: skyCube },
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uSkyGain: { value: 0.6 },
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    const sphere = () => new THREE.SphereGeometry(1, 192, 128);
    mesh(sphere(), material(bodyVertex, whiteDwarfFragment, { uTempK: { value: WHITE_DWARF.tempK } }), this.groups.white_dwarf);

    const earthGeometry = buildWireSphere(EARTH_RADIUS_KM / WHITE_DWARF.radiusKm);
    this.geometries.push(earthGeometry);
    this.earth = new THREE.LineSegments(earthGeometry, material(wireVertex, wireFragment));
    this.earth.frustumCulled = false;
    this.groups.white_dwarf.add(this.earth);

    mesh(sphere(), material(bodyVertex, brownDwarfFragment, { uTempK: { value: BROWN_DWARF.tempK } }), this.groups.brown_dwarf);

    const oblate = { value: 1 - GAS_GIANT.flattening };
    const sunDir = { value: SUN_DIR.clone() };
    const planet = mesh(
      sphere(),
      material(bodyVertex, gasGiantFragment, {
        uOblate: oblate,
        uSunDir: sunDir,
        uSpinRate: { value: (2 * Math.PI * GAS_GIANT_TIME_SCALE) / GAS_GIANT.rotationPeriodS },
      }),
      this.groups.gas_giant,
    );
    planet.scale.y = oblate.value;

    const ring = new THREE.RingGeometry(RING_INNER_RP - 0.01, RING_OUTER_RP + 0.01, 256, 4);
    ring.rotateX(-Math.PI / 2);
    mesh(
      ring,
      material(
        bodyVertex,
        ringFragment,
        { uOblate: oblate, uSunDir: sunDir },
        { transparent: true, depthWrite: false, side: THREE.DoubleSide },
      ),
      this.groups.gas_giant,
      1,
    );

    const grain = new THREE.IcosahedronGeometry(1, 0);
    grain.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(buildRingParticles(RING_PARTICLE_COUNT).orbit, 4));
    this.geometries.push(grain);
    const omega1 = keplerAngularVelocity(GAS_GIANT.equatorialRadiusKm, gasGiantProperties().gm) * GAS_GIANT_TIME_SCALE;
    this.particles = new THREE.InstancedMesh(
      grain,
      material(particleVertex, particleFragment, { uOmega1: { value: omega1 }, uOblate: oblate, uSunDir: sunDir }),
      RING_PARTICLE_COUNT,
    );
    this.particles.frustumCulled = false;
    this.groups.gas_giant.add(this.particles);

    this.scene.add(this.groups.white_dwarf, this.groups.brown_dwarf, this.groups.gas_giant);
    this.setView('white_dwarf');
  }

  setView(view: CompactSceneView): void {
    for (const key of Object.keys(this.groups) as CompactSceneView[]) this.groups[key].visible = key === view;
  }

  setOptions(o: { earthCompare: boolean; ringParticles: boolean }): void {
    this.earth.visible = o.earthCompare;
    this.particles.visible = o.ringParticles;
  }

  dispose(): void {
    this.particles.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
