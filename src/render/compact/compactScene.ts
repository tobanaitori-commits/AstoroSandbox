import * as THREE from 'three';
import { planetMapUniforms, requestPlanetMap } from '../rocky/planetMapTexture';
import type { PlanetMap } from '../sandbox/closeRouting';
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
  ringVertex,
  whiteDwarfFragment,
  wireFragment,
  wireVertex,
} from './compactShaders';
import { auroraPoleFromTiltDeg } from '../../physics/aurora';
import { RING_PARTICLE_COUNT, buildRingParticles } from './ringLayout';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';

/**
 * 白色矮星・褐色矮星・ガス惑星のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。
 * 座標系・単位系は compactShaders.ts のとおり（長さは天体の赤道半径 = 1、環は y = 0 面）。
 * すべて uTime の解析関数なので、撮影モードで同じ時刻から同じ画像を再現できる（SPEC §12）。
 */

export type CompactSceneView = 'white_dwarf' | 'brown_dwarf' | 'gas_giant';

/** ガス惑星の再生速度：表示 1 秒 = 1200 秒（自転約 32 秒）[ILLUSTRATIVE] */
export const GAS_GIANT_TIME_SCALE = 1200;

/** ガス惑星を照らす向き（固定の演出 [ILLUSTRATIVE]） */
export const SUN_DIR = new THREE.Vector3(0.8, 0.3, 0.5).normalize();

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
  private readonly planet: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  /** 天体ごとに変えられる値（既定は compact-objects のカタログ。sandbox の近接描画が setBody で変える、ADR 0024） */
  private readonly body = {
    wdTemp: { value: WHITE_DWARF.tempK as number },
    bdTemp: { value: BROWN_DWARF.tempK as number },
    oblate: { value: 1 - GAS_GIANT.flattening },
    spinRate: { value: (2 * Math.PI * GAS_GIANT_TIME_SCALE) / GAS_GIANT.rotationPeriodS },
    omega1: { value: 0 },
    sunDir: { value: SUN_DIR.clone() },
    /** 0：作った模様、1：木星の画像、2：土星の縞（ADR 0050） */
    mapMode: { value: 0 },
    ringParams: { value: new THREE.Vector4(RING_INNER_RP, RING_OUTER_RP, 1, 1) },
    auroraKp: { value: -1 },
    auroraPole: { value: new THREE.Vector3(0, 1, 0) },
    auroraPalette: { value: 1 },
    auroraMode: { value: 0 },
    auroraOffset: { value: new THREE.Vector3(0, 0, 0) },
    auroraSpot: { value: new THREE.Vector4(0, 0, 1, 0) },
  };
  private readonly earthBaseScale = EARTH_RADIUS_KM / WHITE_DWARF.radiusKm;
  private ringOn = true;
  private particlesOn = true;
  /** 環が土星型か（環の粒を出すのは土星型だけ） */
  private particlesKind = true;
  /** 全天背景の uniform（sandbox は自分のキューブマップに差し替える） */
  readonly sky: { uSkyCube: THREE.IUniform; uSkyCubeLdr: THREE.IUniform; uSkyGain: THREE.IUniform };
  /** 全天背景の球（回転させると表示の向きだけ回る：sandbox の傾いた惑星、ADR 0027 V4） */
  readonly skyDome: THREE.Mesh;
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
    this.sky = { uSkyCube: { value: skyCube }, uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 }, uSkyGain: { value: 0.6 } };
    // 実在の星表（ADR 0028）。this.sky を広げるマテリアルへ一緒に渡す
    Object.assign(this.sky, skyCatalogUniforms);
    this.skyDome = mesh(
      new THREE.SphereGeometry(50, 48, 32),
      material(
        skyVertex,
        skyFragment,
        {
          ...this.sky,
          uPixelAngle: this.pixelAngle,
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    const sphere = () => new THREE.SphereGeometry(1, 192, 128);
    mesh(sphere(), material(bodyVertex, whiteDwarfFragment, { uTempK: this.body.wdTemp }), this.groups.white_dwarf);

    // 地球の大きさのワイヤー球（半径は earthBaseScale。setBody で拡大縮小する）
    const earthGeometry = buildWireSphere(this.earthBaseScale);
    this.geometries.push(earthGeometry);
    this.earth = new THREE.LineSegments(earthGeometry, material(wireVertex, wireFragment));
    this.earth.frustumCulled = false;
    this.groups.white_dwarf.add(this.earth);

    mesh(sphere(), material(bodyVertex, brownDwarfFragment, { uTempK: this.body.bdTemp }), this.groups.brown_dwarf);

    const oblate = this.body.oblate;
    const sunDir = this.body.sunDir;
    this.planet = mesh(
      sphere(),
      material(bodyVertex, gasGiantFragment, {
        uOblate: oblate,
        uSunDir: sunDir,
        uSpinRate: this.body.spinRate,
        uMapMode: this.body.mapMode,
        uRingParams: this.body.ringParams,
        uAuroraKp: this.body.auroraKp,
        uAuroraPole: this.body.auroraPole,
        uAuroraPalette: this.body.auroraPalette,
        uAuroraMode: this.body.auroraMode,
        uAuroraOffset: this.body.auroraOffset,
        uAuroraSpot: this.body.auroraSpot,
        ...planetMapUniforms,
      }),
      this.groups.gas_giant,
    );
    this.planet.scale.y = oblate.value;

    const ringGeometry = new THREE.RingGeometry(0.5, 1.0, 256, 4);
    ringGeometry.rotateX(-Math.PI / 2);
    this.ring = mesh(
      ringGeometry,
      material(
        ringVertex,
        ringFragment,
        { uOblate: oblate, uSunDir: sunDir, uRingParams: this.body.ringParams },
        { transparent: true, depthWrite: false, side: THREE.DoubleSide },
      ),
      this.groups.gas_giant,
      1,
    );

    const grain = new THREE.IcosahedronGeometry(1, 0);
    grain.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(buildRingParticles(RING_PARTICLE_COUNT).orbit, 4));
    this.geometries.push(grain);
    this.body.omega1.value = keplerAngularVelocity(GAS_GIANT.equatorialRadiusKm, gasGiantProperties().gm) * GAS_GIANT_TIME_SCALE;
    this.particles = new THREE.InstancedMesh(
      grain,
      material(particleVertex, particleFragment, { uOmega1: this.body.omega1, uOblate: oblate, uSunDir: sunDir, uRingParams: this.body.ringParams }),
      RING_PARTICLE_COUNT,
    );
    this.particles.frustumCulled = false;
    this.groups.gas_giant.add(this.particles);

    this.scene.add(this.groups.white_dwarf, this.groups.brown_dwarf, this.groups.gas_giant);
    this.setView('white_dwarf');
  }

  /** 見え方の材質（天体ごとの準備の印、ユーザーの要望 2026-12-19） */
  materialsOf(view: CompactSceneView): THREE.Material[] {
    const out: THREE.Material[] = [];
    this.groups[view].traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) out.push(...(Array.isArray(m) ? m : [m]));
    });
    return out;
  }

  /** 見え方の根（裏の先回りコンパイル、ADR 0054 追記 3） */
  viewRoot(view: CompactSceneView): THREE.Object3D {
    return this.groups[view];
  }

  setView(view: CompactSceneView): void {
    for (const key of Object.keys(this.groups) as CompactSceneView[]) this.groups[key].visible = key === view;
  }

  setOptions(o: { earthCompare: boolean; ringParticles: boolean }): void {
    this.earth.visible = o.earthCompare;
    this.particlesOn = o.ringParticles;
    this.particles.visible = this.ringOn && this.particlesOn && this.particlesKind;
  }

  /**
   * 天体の値を変える（sandbox の近接描画、ADR 0024）。tempK は白色矮星・褐色矮星の温度、earthScale は地球の半径 / 天体の半径、
   * oblate は極半径 / 赤道半径、spinRate・ringOmega1 は表示時間あたりの角速度、sunDir は光源の向き（天体の座標系、単位ベクトル）。
   */
  setBody(p: {
    tempK: number;
    earthScale: number;
    oblate: number;
    spinRate: number;
    ringOmega1: number;
    ring: boolean;
    ringParams?: readonly [number, number, number, number];
    sunDir: readonly [number, number, number];
    map?: PlanetMap | null;
    ice?: boolean;
    aurora?: {
      strength: number;
      tiltDeg: number;
      palette: number;
      mode?: number;
      offset?: readonly [number, number, number];
      spot?: readonly [number, number, number, number] | null;
    } | null;
  }): void {
    this.body.wdTemp.value = p.tempK;
    this.body.bdTemp.value = p.tempK;
    this.earth.scale.setScalar(p.earthScale / this.earthBaseScale);
    this.body.oblate.value = p.oblate;
    this.planet.scale.y = p.oblate;
    this.body.spinRate.value = p.spinRate;
    this.body.omega1.value = p.ringOmega1;
    this.body.sunDir.value.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
    const rp = p.ringParams ?? [RING_INNER_RP, RING_OUTER_RP, 1, 1];
    this.body.ringParams.value.set(rp[0], rp[1], rp[2], rp[3]);
    // 3 天王星・4 海王星・5 ほかの氷惑星（ADR 0058）
    this.body.mapMode.value = p.map === 'jupiter' ? 1 : p.map === 'saturn' ? 2 : p.map === 'uranus' ? 3 : p.map === 'neptune' ? 4 : p.ice ? 5 : 0;
    this.body.auroraKp.value = p.aurora && p.aurora.strength > 0 ? p.aurora.strength : -1;
    const pole = auroraPoleFromTiltDeg(p.aurora?.tiltDeg ?? 9.6);
    this.body.auroraPole.value.set(pole[0], pole[1], pole[2]);
    this.body.auroraPalette.value = p.aurora?.palette ?? 1;
    this.body.auroraMode.value = p.aurora?.mode ?? 0;
    const off = p.aurora?.offset ?? [0, 0, 0];
    this.body.auroraOffset.value.set(off[0], off[1], off[2]);
    const sp = p.aurora?.spot ?? [0, 0, 1, 0];
    this.body.auroraSpot.value.set(sp[0], sp[1], sp[2], sp[3]);
    requestPlanetMap(p.map);
    // 環の粒は土星型の分布で並べた氷の粒なので、土星型の環（4 つ目の値の種類 0）だけ（ADR 0095）
    this.ringOn = p.ring;
    this.ring.visible = p.ring;
    this.particlesKind = Math.floor(rp[3] * 0.5) === 0;
    this.particles.visible = this.ringOn && this.particlesOn && this.particlesKind;
  }

  dispose(): void {
    this.particles.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
