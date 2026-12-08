import * as THREE from 'three';
import {
  vec3,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type Float64Vec3,
} from '../../core/floatingOrigin';
import type {
  BadgeEntry,
  EngineCommand,
  EngineContext,
  ExperimentModule,
  PresetConfig,
  QualityPreset,
  TelemetryFrame,
  TelemetryValue,
} from '../../core/types';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import {
  ISCO_RADIUS,
  PAGE_THORNE_PEAK_FLUX,
  PAGE_THORNE_PEAK_RADIUS,
  aberrateSourceDirection,
  accelerationToSI,
  boostedTetrad,
  circularOrbitAngularVelocity,
  circularOrbitLocalSpeed,
  geometricTimeUnitSeconds,
  pageThorneTemperatureK,
  photonTemperatureFromKeV,
  photonTemperatureK,
  radialTidalAccelerationPerLength,
  schwarzschildRadiusKm,
  shadowAngularRadiusRad,
  skyFrequencyRatio,
  staticProperAcceleration,
  staticTetrad,
  tidalGradientToSI,
  type Tetrad,
  type Vec4,
} from '../../physics/schwarzschild';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { BhPhase1Raytracer } from '../../render/raytracer/bhPhase1Raytracer';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';

/**
 * Phase 1 / Milestone 1A：ブラックホール看板シーン（SPEC §1.3-1, §11 Phase 1）。
 *
 * 単位系：R_s = 1, c = 1（時間 R_s/c）。表示時に BH 質量プリセットから km・秒・m/s² へ換算（SPEC §7）。
 * 座標系：PG デカルト座標（BH 中心、+y = 降着円盤の回転軸）。CPU は float64、GPU には観測者位置とテトラッドを float32 で渡す。
 *
 * 観測者モデル（SPEC §5.2）：
 *   - overview：静止観測者（ホバリング）。staticTetrad。
 *   - surface ：公転惑星の地表。静止系から公転方向へ局所円軌道速度 β = √(1/(2(r−1))) でブースト（circular-orbit 4 元速度）。
 *     Milestone 1B では同じ Tetrad インターフェースで雨滴（自由落下）観測者に差し替えられる。
 *
 * UI コマンド（EngineCommand type 'experiment'）：
 *   view: 'overview' | 'surface'、mass: 'stellar' | 'sgrA' | 'supermassive'、band: ObservationBand、
 *   toneMapping: 'cinematic' | 'scientific'、disk: boolean、showGrid: boolean
 *
 * 看板シーン 1 の基準配置（SPEC v3.1 §1.3）：10⁸ M☉、降着円盤 r = 3〜8.5 R_s、惑星軌道 r = 10 R_s（傾斜 10°）。
 *   惑星の中心は常に r = 10、半径 0.28 なので最内点 r = 9.72 > 8.5（円盤外縁）。全公転位相で円盤を突き抜けない。
 *   10⁸ M☉ では R_s/c ≈ 985 s、r = 10 R_s の公転周期 2π/Ω = 2π·√(2·10³) ≈ 281 R_s/c ≈ 3.2 日。
 */

export type ViewMode = 'overview' | 'surface';
export type MassPreset = 'stellar' | 'sgrA' | 'supermassive';
const VIEWS: readonly ViewMode[] = ['overview', 'surface'];
const MASSES: readonly MassPreset[] = ['stellar', 'sgrA', 'supermassive'];
export const MASS_SOLAR: Record<MassPreset, number> = { stellar: 10, sgrA: 4e6, supermassive: 1e8 };
/** 基準プリセット（SPEC v3.1 §1.3） */
export const DEFAULT_MASS: MassPreset = 'supermassive';

/** シミュレーション速度 [R_s/c（座標時）/ 実時間 s]。r = 10 の公転周期 ≈ 281 R_s/c → 実時間 約 35 秒で 1 周 */
const SIM_SPEED = 8;
/** 降着円盤の外縁 [R_s]（内縁は ISCO r = 3） */
export const DISK_OUTER = 8.5;
/** 表示用の円盤最高温度 [K]（演出値 [ILLUSTRATIVE]。物理温度は帯域モードで使用） */
const DISK_DISPLAY_TEMP = 9000;
/** 惑星の軌道半径 [R_s] */
export const PLANET_ORBIT = 10;
/** 惑星半径 [R_s]（誇張表示 [ILLUSTRATIVE]：10⁸ M☉ で約 8×10⁷ km。実在の地球型惑星は ~2×10⁻⁵ R_s） */
export const PLANET_RADIUS = 0.28;
/** 惑星の軌道傾斜角（円盤面 y = 0 に対して） */
export const PLANET_INCLINATION = (10 * Math.PI) / 180;
const PLANET_PHASE0 = 2.2;
/** 地表観測者の位置：BH 直下点からの角距離（BH が地平線上 ~25° に見える） */
const SURFACE_ANGLE = (65 * Math.PI) / 180;
const SURFACE_HEIGHT = 0.0006;
const OVERVIEW_FOV_DEG = 50;
const GRAVITY_SI = 9.80665;

interface RayQuality {
  maxSteps: number;
  stepScale: number;
  volumeStep: number;
  maxVolumeSamples: number;
  fbmOctaves: number;
}

const QUALITY: Record<QualityPreset, RayQuality> = {
  low: { maxSteps: 120, stepScale: 0.13, volumeStep: 1.25, maxVolumeSamples: 18, fbmOctaves: 2 },
  medium: { maxSteps: 180, stepScale: 0.095, volumeStep: 0.95, maxVolumeSamples: 28, fbmOctaves: 2 },
  high: { maxSteps: 260, stepScale: 0.07, volumeStep: 0.75, maxVolumeSamples: 40, fbmOctaves: 3 },
  ultra: { maxSteps: 400, stepScale: 0.05, volumeStep: 0.55, maxVolumeSamples: 64, fbmOctaves: 4 },
};

/** 帯域の代表光子温度 hν/k [K]（Hα 656.28 nm, UV 200 nm, X 線 1 keV, IR 2.2 μm） */
const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(2.2e-6),
};

const BAND_EXPOSURE: Record<ObservationBand, number> = {
  visible: 0.44,
  'h-alpha': 1.6,
  uv: 1.1,
  xray: 1.1,
  ir: 1.0,
};

class BhShowcaseExperiment implements ExperimentModule {
  readonly id = 'bh-showcase';
  readonly titleKey = 'experiments.bhShowcase.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.pgGeodesics', badge: 'ESTABLISHED' },
    { elementKey: 'badges.diskPageThorne', badge: 'ESTABLISHED' },
    { elementKey: 'badges.diskTurbulence', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'R_s' as const,
    timeUnit: 'R_s/c' as const,
    kmPerLengthUnit: schwarzschildRadiusKm(MASS_SOLAR[DEFAULT_MASS]),
    descriptionKey: 'experiments.bhShowcase.units',
  };

  private view: ViewMode = 'overview';
  private mass: MassPreset = DEFAULT_MASS;
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private diskEnabled = true;
  private showGrid = false;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private raytracer: BhPhase1Raytracer | null = null;
  private post: HdrPostPipeline | null = null;

  private simTime = 0;
  private properTime = 0;
  private motion = 0;
  private prevFwd: Float64Vec3 | null = null;
  private prevPos: Float64Vec3 | null = null;
  private prevFov = 0;

  // テレメトリ用（step で更新）
  private obsPos: Float64Vec3 = vec3(0, 0, 30);
  private obsTetrad: Tetrad | null = null;
  private obsBeta = 0;
  private gForward = 1;
  private gMax = 1;
  private gMin = 1;
  private pixelAngle = 0.001;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.raytracer = new BhPhase1Raytracer(this.noise, this.bbLut);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raytracer.uniforms.uSkyCube.value = this.skyCube.texture;
    this.raytracer.uniforms.uSkyCubeLdr.value = this.skyCube.encodeLdr ? 1 : 0;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    const v = preset?.view;
    if (typeof v === 'string' && (VIEWS as readonly string[]).includes(v)) this.view = v as ViewMode;
    const m = preset?.mass;
    if (typeof m === 'string' && (MASSES as readonly string[]).includes(m)) this.mass = m as MassPreset;
    const b = preset?.band;
    if (typeof b === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(b)) this.band = b as ObservationBand;
    const tm = preset?.toneMapping;
    if (typeof tm === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(tm)) this.toneMapping = tm as ToneMappingMode;
    this.activateCamera(ctx);
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'view':
        if (typeof v === 'string' && (VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.view = v as ViewMode;
          this.activateCamera(ctx);
        }
        break;
      case 'mass':
        if (typeof v === 'string' && (MASSES as readonly string[]).includes(v)) this.mass = v as MassPreset;
        break;
      case 'band':
        if (typeof v === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(v)) this.band = v as ObservationBand;
        break;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        break;
      case 'disk':
        if (typeof v === 'boolean') this.diskEnabled = v;
        break;
      case 'showGrid':
        if (typeof v === 'boolean') this.showGrid = v;
        break;
      default:
        return;
    }
    this.post?.resetHistory();
  }

  step(ctx: EngineContext, dt: number): void {
    const rt = this.raytracer;
    if (!rt) return;
    const u = rt.uniforms;
    this.simTime += dt * SIM_SPEED;
    const T = this.simTime;

    // ── 惑星の円軌道（座標時 T に対して Ω = √(M/r³)、厳密）──
    const omegaP = circularOrbitAngularVelocity(PLANET_ORBIT);
    const phase = PLANET_PHASE0 + omegaP * T;
    const ci = Math.cos(PLANET_INCLINATION);
    const si = Math.sin(PLANET_INCLINATION);
    const nO: Float64Vec3 = [0, ci, -si];
    const e1: Float64Vec3 = [1, 0, 0];
    const e2 = vec3Cross(nO, e1);
    const xp = vec3Scale(
      [Math.cos(phase) * e1[0] + Math.sin(phase) * e2[0], Math.cos(phase) * e1[1] + Math.sin(phase) * e2[1], Math.cos(phase) * e1[2] + Math.sin(phase) * e2[2]],
      PLANET_ORBIT,
    );

    // ── 観測者とカメラ ──
    let pos: Float64Vec3;
    let tetrad: Tetrad;
    let fwd: Float64Vec3;
    let right: Float64Vec3;
    let up: Float64Vec3;
    let fovDeg: number;
    const rig = ctx.cameraRig;
    const diskLightBase = vec3Scale(blackbodyLinearRgb(7200), this.diskEnabled ? 1.35 : 0.03);

    if (this.view === 'overview') {
      pos = rig.position();
      tetrad = staticTetrad(pos);
      fwd = vec3Normalize(vec3Sub(rig.target, pos));
      right = vec3Normalize(vec3Cross(fwd, [0, 1, 0]));
      up = vec3Cross(right, fwd);
      fovDeg = OVERVIEW_FOV_DEG;
      this.obsBeta = 0;
      u.uSurfaceMode.value = 0;
      u.uPlanetEnabled.value = 1;
    } else {
      const rHat = vec3Normalize(xp);
      const nS = vec3Normalize([
        -Math.cos(SURFACE_ANGLE) * rHat[0] + Math.sin(SURFACE_ANGLE) * nO[0],
        -Math.cos(SURFACE_ANGLE) * rHat[1] + Math.sin(SURFACE_ANGLE) * nO[1],
        -Math.cos(SURFACE_ANGLE) * rHat[2] + Math.sin(SURFACE_ANGLE) * nO[2],
      ]);
      pos = [
        xp[0] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[0],
        xp[1] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[1],
        xp[2] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[2],
      ];
      // 地表の観測者は惑星と共に公転：静止系から公転方向へ局所円軌道速度でブースト（[APPROXIMATION]：
      // 地表の点は厳密には測地線ではないが、惑星半径 ≪ 軌道半径なので惑星中心の円軌道速度で代表させる）
      const tHat = vec3Normalize(vec3Cross(nO, xp));
      const beta = circularOrbitLocalSpeed(vec3Length(pos));
      const betaVec = vec3Scale(tHat, beta);
      tetrad = boostedTetrad(staticTetrad(pos), betaVec);
      this.obsBeta = beta;

      // 観測者系での BH の見かけの方向（光行差）と局所座標系（上・北・東）
      const toBh = vec3Normalize(vec3Scale(pos, -1));
      const bhApparent = vec3Normalize(aberrateSourceDirection(toBh, betaVec));
      const upL = nS;
      const north = vec3Normalize(vec3Sub(bhApparent, vec3Scale(upL, vec3Dot(bhApparent, upL))));
      const east = vec3Cross(north, upL);
      const a = rig.yaw;
      const e = rig.pitch;
      fwd = vec3Normalize([
        Math.cos(e) * (Math.cos(a) * north[0] + Math.sin(a) * east[0]) + Math.sin(e) * upL[0],
        Math.cos(e) * (Math.cos(a) * north[1] + Math.sin(a) * east[1]) + Math.sin(e) * upL[1],
        Math.cos(e) * (Math.cos(a) * north[2] + Math.sin(a) * east[2]) + Math.sin(e) * upL[2],
      ]);
      right = vec3Normalize(vec3Cross(fwd, upL));
      up = vec3Cross(right, fwd);
      fovDeg = rig.distance;

      u.uSurfaceMode.value = 1;
      u.uPlanetEnabled.value = 0;
      u.uHorizonDip.value = Math.acos(PLANET_RADIUS / (PLANET_RADIUS + SURFACE_HEIGHT));
      (u.uLocalUp.value as THREE.Vector3).set(upL[0], upL[1], upL[2]);
      (u.uLocalNorth.value as THREE.Vector3).set(north[0], north[1], north[2]);
      (u.uLocalEast.value as THREE.Vector3).set(east[0], east[1], east[2]);
      (u.uBhDirLocal.value as THREE.Vector3).set(bhApparent[0], bhApparent[1], bhApparent[2]);
      // BH 方向からの光が大気を通る路程（Kasten & Young 1989）で赤化
      const elevDeg = Math.max(0, THREE.MathUtils.radToDeg(Math.asin(vec3Dot(bhApparent, upL))));
      const airmass = 1 / (Math.sin(THREE.MathUtils.degToRad(elevDeg)) + 0.50572 * (elevDeg + 6.07995) ** -1.6364);
      const tau = u.uAtmoTau.value as THREE.Vector3;
      (u.uDiskLightAtmo.value as THREE.Vector3).set(
        diskLightBase[0] * Math.exp(-tau.x * airmass),
        diskLightBase[1] * Math.exp(-tau.y * airmass),
        diskLightBase[2] * Math.exp(-tau.z * airmass),
      );
    }

    // 観測者の固有時間 dτ = dT / u^T（PG 座標時 T、r 一定の観測者では dT = dt）
    this.properTime += (dt * SIM_SPEED) / tetrad.u[0];
    this.obsPos = pos;
    this.obsTetrad = tetrad;

    // 無限遠の静止光源（星）に対する周波数比（重力青方偏移＋ドップラー）
    this.gForward = skyFrequencyRatio(pos, tetrad, fwd);
    if (this.obsBeta > 0) {
      const tHat = vec3Normalize(vec3Cross(nO, xp));
      this.gMax = skyFrequencyRatio(pos, tetrad, tHat);
      this.gMin = skyFrequencyRatio(pos, tetrad, vec3Scale(tHat, -1));
    } else {
      this.gMax = this.gMin = this.gForward;
    }

    // ── uniform ──
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
    const aspect = ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1);
    this.pixelAngle = (2 * tanHalf) / Math.max(ctx.drawingBufferHeight, 1);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = aspect;
    u.uPixelAngle.value = this.pixelAngle;
    (u.uCamRight.value as THREE.Vector3).set(right[0], right[1], right[2]);
    (u.uCamUp.value as THREE.Vector3).set(up[0], up[1], up[2]);
    (u.uCamForward.value as THREE.Vector3).set(fwd[0], fwd[1], fwd[2]);
    (u.uObsPos.value as THREE.Vector3).set(pos[0], pos[1], pos[2]);
    // テトラッド [T, x, y, z] → GLSL vec4(x=T, y=x, z=y, w=z)（シェーダーは k.x を時間成分、k.yzw を空間成分として使う）
    const setV4 = (target: THREE.Vector4, v: Vec4) => target.set(v[0], v[1], v[2], v[3]);
    setV4(u.uObsU.value as THREE.Vector4, tetrad.u);
    setV4(u.uObsEx.value as THREE.Vector4, tetrad.e[0]);
    setV4(u.uObsEy.value as THREE.Vector4, tetrad.e[1]);
    setV4(u.uObsEz.value as THREE.Vector4, tetrad.e[2]);
    u.uTime.value = T;
    u.uEscapeRadius.value = Math.max(1.8 * vec3Length(pos), 120);

    const q = QUALITY[ctx.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    u.uVolumeStep.value = q.volumeStep;
    u.uMaxVolumeSamples.value = q.maxVolumeSamples;
    u.uFbmOctaves.value = q.fbmOctaves;

    const massSolar = MASS_SOLAR[this.mass];
    // 物理温度（Page & Thorne 1974、0.1 L_Edd）。GPU の温度分布も同じ F_PT(r)^{1/4} を使う
    const tPhysPeak = pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, massSolar, 0.1);
    u.uBand.value = BAND_INDEX[this.band];
    u.uBandTheta.value = BAND_THETA[this.band];
    u.uShowGrid.value = this.showGrid ? 1 : 0;
    u.uDiskEnabled.value = this.diskEnabled ? 1 : 0;
    u.uDiskInner.value = ISCO_RADIUS;
    u.uDiskOuter.value = DISK_OUTER;
    u.uDiskFluxPeak.value = PAGE_THORNE_PEAK_FLUX;
    u.uDiskTempDisplay.value = DISK_DISPLAY_TEMP;
    u.uDiskTempPhys.value = tPhysPeak;
    u.uDiskTempRef.value = 1.4 * tPhysPeak;

    u.uPlanetRadius.value = PLANET_RADIUS;
    u.uPlanetOrbitRadius.value = PLANET_ORBIT;
    u.uPlanetOmega.value = omegaP;
    u.uPlanetPhase.value = phase;
    (u.uPlanetE1.value as THREE.Vector3).set(e1[0], e1[1], e1[2]);
    (u.uPlanetE2.value as THREE.Vector3).set(e2[0], e2[1], e2[2]);
    (u.uPlanetN.value as THREE.Vector3).set(nO[0], nO[1], nO[2]);
    (u.uDiskLight.value as THREE.Vector3).set(diskLightBase[0], diskLightBase[1], diskLightBase[2]);

    // ── TAA 用の動き量（ピクセル単位の視線変化）──
    if (this.prevFwd && this.prevPos) {
      const ang = Math.acos(Math.min(1, Math.max(-1, vec3Dot(this.prevFwd, fwd))));
      const dPos = vec3Length(vec3Sub(pos, this.prevPos)) / Math.max(vec3Length(pos), 1);
      const px = (ang + dPos) / this.pixelAngle;
      this.motion = Math.min(1, Math.max(0, (px - 0.25) / 3));
    }
    if (Math.abs(fovDeg - this.prevFov) > 0.05) this.post?.resetHistory();
    this.prevFov = fovDeg;
    this.prevFwd = fwd;
    this.prevPos = pos;
  }

  render(ctx: EngineContext): void {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post) return;
    this.skyCube?.ensureBaked(ctx.renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality(ctx.quality);
    post.setSize(ctx.drawingBufferWidth, ctx.drawingBufferHeight);
    const j = post.beginFrame();
    (rt.uniforms.uJitterNdc.value as THREE.Vector2).copy(j);
    rt.uniforms.uFrame.value = post.frame;
    rt.uniforms.uEncodeLdr.value = post.encodeLdr ? 1 : 0;
    post.exposure = BAND_EXPOSURE[this.band] * (this.diskEnabled || this.band !== 'visible' ? 1 : 2.2);
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.4;
    post.bloomThreshold = 0.9;
    post.bloomKnee = 0.6;
    post.vignette = 0.3;
    rt.render(ctx.renderer, post.sceneTarget);
    post.render(ctx.renderer, this.motion);
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  telemetry(): TelemetryFrame {
    const massSolar = MASS_SOLAR[this.mass];
    const r = vec3Length(this.obsPos);
    const rsKm = schwarzschildRadiusKm(massSolar);
    const tUnit = geometricTimeUnitSeconds(massSolar);
    const clockRate = this.obsTetrad ? 1 / this.obsTetrad.u[0] : Number.NaN;
    const hover = staticProperAcceleration(r);
    const values: Record<string, TelemetryValue> = {
      observerKind: this.view === 'overview' ? 'static' : 'orbiting',
      blackHoleMassSolar: massSolar,
      schwarzschildRadiusKm: rsKm,
      cameraRadiusRs: r,
      cameraRadiusKm: r * rsKm,
      clockRate,
      localBeta: this.obsBeta,
      tidalAccel2m: tidalGradientToSI(radialTidalAccelerationPerLength(r), massSolar) * 2,
      hoverAccel: accelerationToSI(hover, massSolar),
      hoverAccelG: accelerationToSI(hover, massSolar) / GRAVITY_SI,
      gForward: this.gForward,
      gSkyMax: this.gMax,
      gSkyMin: this.gMin,
    };
    if (this.view === 'overview') {
      // 静止観測者から見た影の角半径（Synge）sin α = (3√3/2) √(1 − 1/r) / r
      values.shadowAngularRadiusDeg = THREE.MathUtils.radToDeg(shadowAngularRadiusRad(r));
    }
    values.coordTimeS = this.simTime * tUnit;
    values.properTimeS = this.properTime * tUnit;
    values.timeScale = SIM_SPEED * tUnit;
    values.planetPeriodS = ((2 * Math.PI) / circularOrbitAngularVelocity(PLANET_ORBIT)) * tUnit;
    if (this.diskEnabled) {
      values.diskDisplayTempK = DISK_DISPLAY_TEMP;
      values.diskPeakTempPhysK = pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, massSolar, 0.1);
    }
    return {
      values,
      badges: this.currentBadges(),
      state: {
        view: this.view,
        mass: this.mass,
        band: this.band,
        toneMapping: this.toneMapping,
        disk: this.diskEnabled,
        showGrid: this.showGrid,
        floatTargets: this.post?.supportsFloat ?? true,
      },
    };
  }

  dispose(): void {
    this.raytracer?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raytracer = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [
      { elementKey: 'badges.pgGeodesics', badge: 'ESTABLISHED' },
      { elementKey: 'badges.timeDilation', badge: 'ESTABLISHED' },
      { elementKey: 'badges.aberrationDoppler', badge: 'ESTABLISHED' },
      { elementKey: 'badges.lightTravelDelay', badge: 'ESTABLISHED' },
    ];
    if (this.view === 'surface') list.push({ elementKey: 'badges.circularOrbitVelocity', badge: 'ESTABLISHED' });
    if (this.diskEnabled) {
      list.push({ elementKey: 'badges.keplerianRotation', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.diskGravRedshift', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.diskPageThorne', badge: 'ESTABLISHED' });
      // 物理近似（簡略化した物理モデル）
      list.push({ elementKey: 'badges.diskRadiativeTransfer', badge: 'APPROXIMATION' });
      if (this.band === 'h-alpha') list.push({ elementKey: 'badges.hAlphaLine', badge: 'APPROXIMATION' });
      else if (this.band !== 'visible') list.push({ elementKey: 'badges.bandThermalPT', badge: 'APPROXIMATION' });
      // 視覚的演出
      list.push({ elementKey: 'badges.diskTurbulence', badge: 'ILLUSTRATIVE' });
      if (this.band === 'visible') list.push({ elementKey: 'badges.diskDisplayTemperature', badge: 'ILLUSTRATIVE' });
    }
    if (this.view === 'surface') list.push({ elementKey: 'badges.surfaceObserverApprox', badge: 'APPROXIMATION' });
    list.push({ elementKey: 'badges.milkyWay', badge: 'ILLUSTRATIVE' });
    list.push({ elementKey: 'badges.proceduralStars', badge: 'ILLUSTRATIVE' });
    if (this.view === 'overview') {
      list.push({ elementKey: 'badges.planetExaggerated', badge: 'ILLUSTRATIVE' });
    } else {
      list.push({ elementKey: 'badges.planetAtmosphere', badge: 'ILLUSTRATIVE' });
    }
    if (this.band !== 'visible') list.push({ elementKey: 'badges.falseColor', badge: 'ILLUSTRATIVE' });
    list.push(
      this.toneMapping === 'scientific'
        ? { elementKey: 'badges.toneMapScientific', badge: 'APPROXIMATION' }
        : { elementKey: 'badges.toneMapCinematic', badge: 'ILLUSTRATIVE' },
    );
    return list;
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    if (this.view === 'overview') {
      rig.setLimits(4.5, 400);
      // 円盤外縁 8.5 と惑星軌道 10 が画面いっぱいに収まる距離（FOV 50°）
      const d = 25;
      const el = (9 * Math.PI) / 180;
      rig.set(vec3(0, 0, 0), vec3(0, d * Math.sin(el), d * Math.cos(el)));
    } else {
      // 地表視点：rig.yaw / pitch = 視線の方位角・仰角、rig.distance = 視野角 [deg]
      rig.target = vec3(0, 0, 0);
      rig.setLimits(20, 100);
      rig.distance = 72;
      rig.yaw = 0;
      rig.pitch = THREE.MathUtils.degToRad(90 - THREE.MathUtils.radToDeg(SURFACE_ANGLE)) - 0.1;
    }
    this.prevFwd = null;
    this.prevPos = null;
    this.post?.resetHistory();
  }
}

export default function createBhShowcase(): ExperimentModule {
  return new BhShowcaseExperiment();
}

