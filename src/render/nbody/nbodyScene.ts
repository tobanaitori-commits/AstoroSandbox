import * as THREE from 'three';
import {
  PRECESSION_ECCENTRICITY,
  WAVE_SAMPLE_DT,
  type BinarySim,
  type PrecessionSim,
  type TdeSim,
  type ThreeBodySim,
  type TrailBuffer,
} from '../../experiments/nbody-lab/scenario';
import { TDE_DEBRIS_COUNT } from '../../physics/tde';
import { billboardVertex, glowFragment, lineFragment, lineVertex } from '../comet/cometShaders';
import {
  MAX_LENSES,
  WAVE_UNIFORMS,
  debrisFragment,
  debrisVertex,
  jetFragment,
  jetVertex,
  lensSkyFragment,
  lensSkyVertex,
  markerFragment,
  trailFragment,
  trailVertex,
  waveFragment,
  waveVertex,
} from './nbodyShaders';
import { tdeDebrisFrame } from './tdeLayout';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';

/**
 * nbody-lab のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。座標系・単位系は nbodyShaders.ts のとおり。
 * 表示は update() に渡すシミュレーションの状態だけで決まるので、撮影モードで再現できる。
 */

export type NbodySim =
  | { view: 'binary_bh'; sim: BinarySim }
  | { view: 'precession'; sim: PrecessionSim }
  | { view: 'tde'; sim: TdeSim }
  | { view: 'three_body'; sim: ThreeBodySim };

export interface NbodySceneState {
  scene: NbodySim;
  /** 見た目の流れに使う表示時間 [s] */
  visualTime: number;
  jet: boolean;
  /** 閃光の強さの倍率（prefers-reduced-motion で弱める） */
  flashGain: number;
}

/** 重力波の格子の半径 [GM/c²] と、表示上の波の速さ（実際の c より遅くして波面が見えるようにする）[ILLUSTRATIVE] */
const WAVE_RADIUS = 60;
const WAVE_SPEED = 0.12;
/** TDE の地平面の最小表示半径 [r_t]（小さすぎて見えないため）[ILLUSTRATIVE] */
const TDE_MIN_HORIZON = 0.08;

const BODY_COLORS = [new THREE.Color(1.0, 0.55, 0.25), new THREE.Color(0.35, 0.7, 1.0), new THREE.Color(0.55, 1.0, 0.6)];

interface Trail {
  line: THREE.Line;
  position: THREE.BufferAttribute;
  count: { value: number };
}

export class NbodyScene {
  readonly scene = new THREE.Scene();

  /** 全マテリアルで共有する uniform */
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uEncodeLdr: { value: 0 },
  };
  readonly pixelAngle = { value: 0.001 };
  readonly bandTheta = { value: 26000 };

  private readonly lenses = Array.from({ length: MAX_LENSES }, () => new THREE.Vector4());
  private readonly rimGain = { value: 0.5 };
  private readonly skyGain = { value: 0.8 };

  private readonly binary = new THREE.Group();
  private readonly precession = new THREE.Group();
  private readonly tde = new THREE.Group();
  private readonly three = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];

  private readonly binaryTrails: Trail[];
  private readonly waveU = {
    uWave: { value: Array.from({ length: WAVE_UNIFORMS }, () => new THREE.Vector2()) },
    uWaveFraction: { value: 0 },
    uSampleDt: { value: WAVE_SAMPLE_DT },
    uWaveSpeed: { value: WAVE_SPEED },
    uHeight: { value: 9 },
    uRadius: { value: WAVE_RADIUS },
  };
  private readonly mergerFlash = this.glow(0xdfeaff, 3, 0);

  private readonly rosette: Trail;
  private readonly star = this.glow(0xffd9a0, 5, 0);
  private readonly planet = this.glow(0x8fd0ff, 6, 0);

  private readonly threeTrails: Trail[];
  private readonly markers = BODY_COLORS.map((color) => ({
    uCenter: { value: new THREE.Vector3() },
    uSize: { value: 0.1 },
    uColor: { value: color },
    uIntensity: { value: 1.6 },
  }));

  private readonly debrisPosition: THREE.InstancedBufferAttribute;
  private readonly debrisInfo: THREE.InstancedBufferAttribute;
  private readonly debrisU = { uSize: { value: 0.035 }, uIntensity: { value: 0.35 } };
  private readonly horizon: THREE.Mesh;
  private readonly accretion = this.glow(0xbfd4ff, 0, 0);
  private readonly stellar = this.glow(0xffe2b0, 0, 0);
  private readonly jets: THREE.Mesh[] = [];
  private readonly jetU = { uLength: { value: 7 }, uWidth: { value: 0.2 }, uIntensity: { value: 0 } };

  constructor(
    noise: THREE.Data3DTexture,
    blackbody: THREE.DataTexture,
    skyCube: THREE.CubeTexture,
    skyCubeLdr: boolean,
    private readonly encodeLdr: boolean,
  ) {
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;

    // 全天背景と複数 BH のレンズ
    this.mesh(
      new THREE.SphereGeometry(50, 64, 48),
      this.material(
        lensSkyVertex,
        lensSkyFragment,
        {
          uSkyCube: { value: skyCube },
          // 実在の星表（ADR 0028）
          ...skyCatalogUniforms,
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uBandTheta: this.bandTheta,
          uSkyGain: this.skyGain,
          uBh: { value: this.lenses },
          uRimGain: this.rimGain,
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    // ── 連星 BH ──
    const wave = new THREE.PlaneGeometry(2 * WAVE_RADIUS, 2 * WAVE_RADIUS, 200, 200);
    this.mesh(wave, this.additive(waveVertex, waveFragment, this.waveU, { side: THREE.DoubleSide }), this.binary, 1);
    this.binaryTrails = [0, 1].map((i) => this.trail(220, BODY_COLORS[i], 1.4, this.binary));
    this.billboard(glowFragment, this.mergerFlash, this.binary, 5);

    // ── 近点移動 ──
    const guide = Array.from({ length: 256 }, (_, i) => {
      const E = (2 * Math.PI * i) / 256;
      const e = PRECESSION_ECCENTRICITY;
      return new THREE.Vector3(Math.cos(E) - e, 0, -Math.sqrt(1 - e * e) * Math.sin(E));
    });
    const guideGeometry = new THREE.BufferGeometry().setFromPoints(guide);
    this.geometries.push(guideGeometry);
    const guideLine = new THREE.LineLoop(
      guideGeometry,
      this.material(lineVertex, lineFragment, { uColor: { value: new THREE.Color(0.14, 0.18, 0.24) } }),
    );
    guideLine.frustumCulled = false;
    this.precession.add(guideLine);
    this.rosette = this.trail(2520, new THREE.Color(1.0, 0.62, 0.3), 1.8, this.precession);
    this.billboard(glowFragment, this.star, this.precession, 4);
    this.billboard(glowFragment, this.planet, this.precession, 4);

    // ── 3 体 ──
    this.threeTrails = BODY_COLORS.map((c) => this.trail(480, c, 1.5, this.three));
    for (const u of this.markers) this.billboard(markerFragment, u, this.three, 4);

    // ── 潮汐破壊 ──
    this.horizon = this.mesh(
      new THREE.SphereGeometry(1, 64, 48),
      this.material(lineVertex, lineFragment, { uColor: { value: new THREE.Color(0, 0, 0) } }),
      this.tde,
      -5,
    );
    this.debrisPosition = new THREE.InstancedBufferAttribute(new Float32Array(3 * TDE_DEBRIS_COUNT), 3);
    this.debrisInfo = new THREE.InstancedBufferAttribute(new Float32Array(2 * TDE_DEBRIS_COUNT), 2);
    this.debrisPosition.setUsage(THREE.DynamicDrawUsage);
    this.debrisInfo.setUsage(THREE.DynamicDrawUsage);
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.setAttribute('aPos', this.debrisPosition);
    quad.setAttribute('aInfo', this.debrisInfo);
    this.geometries.push(quad);
    const debris = new THREE.InstancedMesh(quad, this.additive(debrisVertex, debrisFragment, this.debrisU), TDE_DEBRIS_COUNT);
    debris.frustumCulled = false;
    debris.renderOrder = 3;
    this.instanced.push(debris);
    this.tde.add(debris);
    this.billboard(glowFragment, this.accretion, this.tde, 4);
    this.billboard(glowFragment, this.stellar, this.tde, 4);
    for (const sign of [1, -1]) {
      this.jets.push(
        this.mesh(
          new THREE.PlaneGeometry(1, 1, 1, 48),
          this.additive(jetVertex, jetFragment, { uAxis: { value: new THREE.Vector3(0, sign, 0) }, ...this.jetU }, { side: THREE.DoubleSide }),
          this.tde,
          2,
        ),
      );
    }

    this.scene.add(this.binary, this.precession, this.tde, this.three);
  }

  update(s: NbodySceneState): void {
    const { view } = s.scene;
    this.shared.uTime.value = s.visualTime;
    this.binary.visible = view === 'binary_bh';
    this.precession.visible = view === 'precession';
    this.tde.visible = view === 'tde';
    this.three.visible = view === 'three_body';
    for (const l of this.lenses) l.set(0, 0, 0, 0);
    this.rimGain.value = 0.5;
    switch (s.scene.view) {
      case 'binary_bh':
        this.updateBinary(s.scene.sim, s.flashGain);
        break;
      case 'precession':
        this.updatePrecession(s.scene.sim);
        break;
      case 'tde':
        this.updateTde(s.scene.sim, s.jet);
        break;
      case 'three_body':
        this.updateThree(s.scene.sim);
        break;
    }
  }

  private updateBinary(sim: BinarySim, flashGain: number): void {
    if (sim.merged) {
      // リングダウン：影の大きさがわずかに揺れて落ち着く [ILLUSTRATIVE]
      const wobble = 1 + 0.08 * Math.exp(-sim.ringdownAgeS / 0.7) * Math.sin(14 * sim.ringdownAgeS);
      this.lenses[0].set(0, 0, 0, 2 * sim.remnantMass * wobble);
    } else {
      for (let i = 0; i < 2; i++) {
        const [x, y] = sim.position(i);
        this.lenses[i].set(x, 0, -y, 2 * sim.state.mass[i]);
      }
    }
    for (let i = 0; i < 2; i++) this.writeTrail(this.binaryTrails[i], sim.trails[i]);
    this.waveU.uWave.value.forEach((v, i) => v.set(sim.wave[2 * i], sim.wave[2 * i + 1]));
    this.waveU.uWaveFraction.value = sim.waveFraction;
    const age = sim.ringdownAgeS;
    // 1 回だけの緩やかな閃光（WCAG 2.3.1）
    this.mergerFlash.uIntensity.value = sim.merged ? 2.2 * flashGain * Math.min(1, age / 0.15) * Math.exp(-age / 0.8) : 0;
    this.mergerFlash.uSize.value = 8 + 14 * (1 - Math.exp(-age));
  }

  private updatePrecession(sim: PrecessionSim): void {
    const [x, y] = sim.position();
    this.writeTrail(this.rosette, sim.trail);
    this.star.uIntensity.value = 1.4;
    this.star.uSize.value = 0.22;
    this.planet.uCenter.value.set(x, 0, -y);
    this.planet.uIntensity.value = 1.2;
    this.planet.uSize.value = 0.09;
  }

  private updateThree(sim: ThreeBodySim): void {
    this.rimGain.value = 0.25;
    const s = sim.state;
    // 表示上の大きさ（質量に比例）。実際の半径ではない [ILLUSTRATIVE]
    const M = s.mass[0] + s.mass[1] + s.mass[2];
    for (let i = 0; i < 3; i++) {
      const rs = (0.09 * s.mass[i]) / M;
      this.lenses[i].set(s.x[i], 0, -s.y[i], rs);
      this.markers[i].uCenter.value.set(s.x[i], 0, -s.y[i]);
      this.markers[i].uSize.value = 6.5 * rs;
      this.writeTrail(this.threeTrails[i], sim.trails[i]);
    }
  }

  private updateTde(sim: TdeSim, jet: boolean): void {
    const horizon = Math.max(sim.horizon, TDE_MIN_HORIZON);
    this.lenses[0].set(0, 0, 0, horizon);
    this.horizon.scale.setScalar(horizon);
    tdeDebrisFrame(sim, this.debrisPosition.array as Float32Array, this.debrisInfo.array as Float32Array);
    this.debrisPosition.needsUpdate = true;
    this.debrisInfo.needsUpdate = true;

    // 星の光（近点の前、破壊されるまで）
    const info = this.debrisInfo.array as Float32Array;
    const p = this.debrisPosition.array as Float32Array;
    let x = 0;
    let z = 0;
    let light = 0;
    for (let i = 0; i < TDE_DEBRIS_COUNT; i++) {
      const w = info[2 * i + 1];
      x += w * p[3 * i];
      z += w * p[3 * i + 2];
      light += w;
    }
    const intact = sim.tau < 0 && light > 0;
    if (intact) this.stellar.uCenter.value.set(x / light, 0, z / light);
    const fade = sim.outcome === 'swallowed' ? 1 : Math.min(1, Math.max(0, -sim.tau / 2));
    this.stellar.uIntensity.value = intact ? 0.9 * fade * (light / TDE_DEBRIS_COUNT) : 0;
    this.stellar.uSize.value = 0.35;

    const level = sim.accretionLevel;
    this.accretion.uIntensity.value = 2.0 * level ** 0.5;
    this.accretion.uSize.value = 1.2;
    this.jetU.uIntensity.value = jet ? 1.6 * level ** 0.5 : 0;
    for (const m of this.jets) m.visible = jet && level > 0;
  }

  private writeTrail(trail: Trail, source: TrailBuffer): void {
    const n = source.copyTo(trail.position.array as Float32Array);
    trail.position.needsUpdate = true;
    trail.count.value = n;
    trail.line.geometry.setDrawRange(0, n);
    trail.line.visible = n > 1;
  }

  dispose(): void {
    for (const m of this.instanced) m.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private glow(color: number, core: number, size: number) {
    return {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: size },
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0 },
      uCore: { value: core },
      uGains: { value: new THREE.Vector4(0.7, 0.8, 0.5, 0.8) },
    };
  }

  private trail(capacity: number, color: THREE.Color, intensity: number, parent: THREE.Object3D): Trail {
    const position = new THREE.BufferAttribute(new Float32Array(3 * capacity), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setDrawRange(0, 0);
    this.geometries.push(geometry);
    const count = { value: 0 };
    const line = new THREE.Line(
      geometry,
      this.additive(trailVertex, trailFragment, { uColor: { value: color }, uIntensity: { value: intensity }, uCount: count }),
    );
    line.frustumCulled = false;
    line.renderOrder = 2;
    parent.add(line);
    return { line, position, count };
  }

  private billboard(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, parent: THREE.Object3D, order: number): void {
    this.mesh(new THREE.PlaneGeometry(1, 1), this.additive(billboardVertex, fragmentShader, uniforms), parent, order);
  }

  private material(
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    extra: THREE.ShaderMaterialParameters = {},
  ): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { ...this.shared, ...uniforms },
      ...extra,
    });
    this.materials.push(m);
    return m;
  }

  /** 加算合成（LDR 代替パスはスクリーン合成） */
  private additive(
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    extra: THREE.ShaderMaterialParameters = {},
  ): THREE.ShaderMaterial {
    const blend: THREE.ShaderMaterialParameters = this.encodeLdr
      ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor }
      : { blending: THREE.AdditiveBlending };
    return this.material(vertexShader, fragmentShader, uniforms, { transparent: true, depthWrite: false, ...blend, ...extra });
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, parent: THREE.Object3D, order = 0): THREE.Mesh {
    this.geometries.push(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    parent.add(m);
    return m;
  }
}
