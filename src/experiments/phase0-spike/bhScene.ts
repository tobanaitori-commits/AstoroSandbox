import * as THREE from 'three';
import { vec3, worldToCameraRelative, type Float64Vec3 } from '../../core/floatingOrigin';
import type { BadgeEntry, EngineContext, QualityPreset, TelemetryValue } from '../../core/types';
import { CRITICAL_IMPACT_PARAMETER, circularOrbitAngularVelocity } from '../../physics/schwarzschildPhoton';
import { createDustGeometry, createDustMaterial, type DustSharedUniforms, type LensUniforms } from '../../render/particles/dustDisk';
import { createPlanetMaterial, type PlanetSharedUniforms } from '../../render/raster/planetMaterial';
import { GeodesicRaytracer } from '../../render/raytracer/geodesicRaytracer';
import { LensLutTexture } from '../../render/raytracer/lensLutTexture';

/**
 * Phase 0 合成方式比較シーン（Mode A / B / C）。
 * 単位系：R_s = 1, c = 1。座標系：BH 中心のワールド座標（float64, CPU）→ カメラ相対（float32, GPU）。
 */
export type CompositingMode = 'A' | 'B' | 'C';

const PLANET_ORBIT_RADIUS = 7.5; // [R_s]（ISCO r = 3 より外側の円軌道）
const PLANET_RADIUS = 0.6; // [R_s]（見やすさ優先の演出サイズ）
const PLANET_INCLINATION = 0.22; // [rad]
const SIM_SPEED = 30; // シミュレーション時間 [R_s/c] / 実時間 [s]
const DUST_COUNT = 6000;

interface QualitySettings {
  maxSteps: number;
  stepScale: number;
  cubeSize: number;
}

const QUALITY: Record<QualityPreset, QualitySettings> = {
  low: { maxSteps: 160, stepScale: 0.09, cubeSize: 256 },
  medium: { maxSteps: 256, stepScale: 0.065, cubeSize: 384 },
  high: { maxSteps: 384, stepScale: 0.045, cubeSize: 512 },
  ultra: { maxSteps: 640, stepScale: 0.03, cubeSize: 768 },
};

export class BlackHoleCompositingScene {
  mode: CompositingMode = 'B';
  showGrid = true;

  private readonly mainScene = new THREE.Scene();
  private readonly cubeScene = new THREE.Scene();
  private readonly raytracer = new GeodesicRaytracer();
  private readonly lut = new LensLutTexture();
  private cubeTarget: THREE.WebGLCubeRenderTarget;
  private cubeCamera: THREE.CubeCamera;
  private cubeSize = 0;

  private readonly dustGeometry = createDustGeometry(DUST_COUNT, 7);
  private readonly planetGeometry = new THREE.SphereGeometry(1, 96, 48);
  private readonly dustShared: DustSharedUniforms;
  private readonly planetShared: PlanetSharedUniforms;
  private readonly lensUniforms: LensUniforms;
  private readonly pointScaleMain: THREE.IUniform<number> = { value: 500 };
  private readonly pointScaleCube: THREE.IUniform<number> = { value: 256 };

  private readonly dustB: THREE.Points;
  private readonly dustC: THREE.Points;
  private readonly planetC: THREE.Mesh;
  private readonly materials: THREE.Material[] = [];

  private simTime = 0;
  private planetWorld: Float64Vec3 = vec3(PLANET_ORBIT_RADIUS, 0, 0);
  private cameraRadius = 0;
  private drawCalls = 0;
  private quality: QualitySettings = QUALITY.high;
  private readonly clearColor = new THREE.Color();

  constructor() {
    this.dustShared = {
      uBhRel: { value: new THREE.Vector3() },
      uDiskBasis: { value: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationX(0.12)) },
      uSimTime: { value: 0 },
    };
    this.planetShared = {
      uPlanetRel: this.raytracer.uniforms.uPlanetRel,
      uPlanetRadius: this.raytracer.uniforms.uPlanetRadius,
      uPlanetRot: this.raytracer.uniforms.uPlanetRot,
      uSunDir: this.raytracer.uniforms.uSunDir,
    };
    this.planetShared.uPlanetRadius.value = PLANET_RADIUS;
    this.lensUniforms = {
      uLensLut: { value: this.lut.texture },
      uLutSize: { value: this.lut.size },
      uLensEnabled: { value: 0 },
    };

    // メインシーン：レイトレーサー（常時）＋ Mode B/C のラスタ要素
    this.mainScene.add(this.raytracer.mesh);
    const matB = createDustMaterial(this.dustShared, this.pointScaleMain);
    const matC = createDustMaterial(this.dustShared, this.pointScaleMain, this.lensUniforms);
    const matPlanetC = createPlanetMaterial(this.planetShared, { ...this.lensUniforms, uBhRel: this.dustShared.uBhRel });
    this.dustB = new THREE.Points(this.dustGeometry, matB);
    this.dustC = new THREE.Points(this.dustGeometry, matC);
    this.planetC = new THREE.Mesh(this.planetGeometry, matPlanetC);
    for (const o of [this.dustB, this.dustC, this.planetC]) {
      o.frustumCulled = false;
      this.mainScene.add(o);
    }

    // キューブシーン（Mode A）：カメラ位置（原点）から全方位に描く
    const matCubeDust = createDustMaterial(this.dustShared, this.pointScaleCube);
    const matCubePlanet = createPlanetMaterial(this.planetShared);
    const cubeDust = new THREE.Points(this.dustGeometry, matCubeDust);
    const cubePlanet = new THREE.Mesh(this.planetGeometry, matCubePlanet);
    cubeDust.frustumCulled = false;
    cubePlanet.frustumCulled = false;
    this.cubeScene.add(cubeDust, cubePlanet);
    this.materials.push(matB, matC, matPlanetC, matCubeDust, matCubePlanet);

    this.cubeTarget = new THREE.WebGLCubeRenderTarget(16);
    this.cubeCamera = new THREE.CubeCamera(0.01, 1e4, this.cubeTarget);
  }

  resetCamera(ctx: EngineContext): void {
    ctx.cameraRig.setLimits(2.5, 400);
    ctx.cameraRig.set(vec3(0, 0, 0), vec3(4, 3.2, 24));
  }

  activate(ctx: EngineContext): void {
    ctx.camera.near = 0.01;
    ctx.camera.far = 1e4;
    ctx.camera.updateProjectionMatrix();
    this.resetCamera(ctx);
  }

  step(ctx: EngineContext, dt: number): void {
    this.simTime += dt * SIM_SPEED;
    // 惑星：傾いた円軌道（座標時 t に対する厳密な角速度 Ω = √(M/r³)）
    const omega = circularOrbitAngularVelocity(PLANET_ORBIT_RADIUS);
    const ph = omega * this.simTime;
    const x = PLANET_ORBIT_RADIUS * Math.cos(ph);
    const z = PLANET_ORBIT_RADIUS * Math.sin(ph);
    this.planetWorld = vec3(x, -z * Math.sin(PLANET_INCLINATION), z * Math.cos(PLANET_INCLINATION));

    // floating origin：float64 で差を取り、float32 のカメラ相対座標として GPU へ
    const cam = ctx.cameraRig.position();
    const bhRel = worldToCameraRelative(vec3(0, 0, 0), cam);
    const plRel = worldToCameraRelative(this.planetWorld, cam);
    this.cameraRadius = Math.hypot(cam[0], cam[1], cam[2]);

    const u = this.raytracer.uniforms;
    u.uBhRel.value.set(bhRel[0], bhRel[1], bhRel[2]);
    this.dustShared.uBhRel.value.copy(u.uBhRel.value);
    u.uPlanetRel.value.set(plRel[0], plRel[1], plRel[2]);
    u.uPlanetRot.value.setFromMatrix4(new THREE.Matrix4().makeRotationY(-this.simTime * 0.02));
    this.dustShared.uSimTime.value = this.simTime;

    // 品質
    this.quality = QUALITY[ctx.quality];
    u.uMaxSteps.value = this.quality.maxSteps;
    u.uStepScale.value = this.quality.stepScale;
    u.uShowGrid.value = this.showGrid ? 1 : 0;
    u.uMode.value = this.mode === 'A' ? 0 : this.mode === 'B' ? 1 : 2;

    // Mode C：観測者半径に合わせて LUT を更新
    if (this.mode === 'C') {
      const ok = this.lut.update(this.cameraRadius, performance.now());
      this.lensUniforms.uLensEnabled.value = ok ? 1 : 0;
    }
  }

  render(ctx: EngineContext): void {
    const { renderer, camera } = ctx;
    renderer.info.autoReset = false;
    renderer.info.reset();

    this.raytracer.updateCamera(camera, ctx.drawingBufferHeight);
    this.pointScaleMain.value = ctx.drawingBufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));

    if (this.mode === 'A') {
      this.ensureCubeSize(this.quality.cubeSize);
      this.pointScaleCube.value = this.cubeSize / 2;
      renderer.getClearColor(this.clearColor);
      const alpha = renderer.getClearAlpha();
      const autoClear = renderer.autoClear;
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      this.cubeCamera.position.set(0, 0, 0);
      this.cubeCamera.update(renderer, this.cubeScene);
      renderer.autoClear = autoClear;
      renderer.setClearColor(this.clearColor, alpha);
      renderer.setRenderTarget(null);
      this.raytracer.uniforms.uSceneCube.value = this.cubeTarget.texture;
    }

    this.dustB.visible = this.mode === 'B';
    this.dustC.visible = this.mode === 'C';
    this.planetC.visible = this.mode === 'C';
    renderer.render(this.mainScene, camera);
    this.drawCalls = renderer.info.render.calls;
  }

  telemetryValues(): Record<string, TelemetryValue> {
    const r = this.cameraRadius;
    // 静止観測者から見た BH の影の角半径：sin α = b_c √(1 − 1/r) / r（MTW §25.6）[ESTABLISHED]
    const shadowDeg = r > 1 ? THREE.MathUtils.radToDeg(Math.asin(Math.min(1, (CRITICAL_IMPACT_PARAMETER * Math.sqrt(1 - 1 / r)) / r))) : 180;
    const passes = this.mode === 'A' ? 7 : this.mode === 'B' ? 2 : 3;
    const values: Record<string, TelemetryValue> = {
      cameraRadiusRs: r,
      shadowAngularRadiusDeg: shadowDeg,
      simTimeRs: this.simTime,
      maxRaySteps: this.quality.maxSteps,
      renderPasses: passes,
      drawCalls: this.drawCalls,
    };
    if (this.mode === 'A') values.cubeFaceSize = this.cubeSize;
    if (this.mode === 'C') {
      values.lutRebuilds = this.lut.rebuildCount;
      values.lutBuildMs = this.lut.lastBuildMs;
      values.lutObserverRadiusRs = this.lut.ro;
    }
    return values;
  }

  badges(): BadgeEntry[] {
    const list: BadgeEntry[] = [
      { elementKey: 'badges.schwarzschildLensing', badge: 'ESTABLISHED' },
      { elementKey: 'badges.circularOrbits', badge: 'ESTABLISHED' },
      // 視覚的演出（SPEC §3 [ILLUSTRATIVE]）
      { elementKey: 'badges.photonRingGlow', badge: 'ILLUSTRATIVE' },
      { elementKey: 'badges.proceduralStars', badge: 'ILLUSTRATIVE' },
      { elementKey: 'badges.planetShading', badge: 'ILLUSTRATIVE' },
    ];
    if (this.mode === 'A') list.push({ elementKey: 'badges.modeA', badge: 'APPROXIMATION' });
    if (this.mode === 'B') {
      list.push({ elementKey: 'badges.modeBPlanet', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.modeBParticles', badge: 'APPROXIMATION' });
    }
    if (this.mode === 'C') list.push({ elementKey: 'badges.modeC', badge: 'APPROXIMATION' });
    return list;
  }

  private ensureCubeSize(size: number): void {
    if (size === this.cubeSize) return;
    this.cubeTarget.dispose();
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: false });
    this.cubeCamera = new THREE.CubeCamera(0.01, 1e4, this.cubeTarget);
    this.cubeSize = size;
  }

  dispose(): void {
    this.raytracer.dispose();
    this.lut.dispose();
    this.cubeTarget.dispose();
    this.dustGeometry.dispose();
    this.planetGeometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
