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
import type { CameraKeyframe } from '../../core/cameraPath';
import {
  CONFIDENCE_BADGES,
  type BadgeEntry,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PresetConfig,
  type QualityPreset,
  type TelemetryFrame,
  type TelemetryValue,
} from '../../core/types';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import {
  HOVER_BLUESHIFT_DISPLAY_MAX,
  ISCO_RADIUS,
  PAGE_THORNE_PEAK_FLUX,
  PAGE_THORNE_PEAK_RADIUS,
  aberrateSourceDirection,
  accelerationToSI,
  advanceFreeFallFromRest,
  betaReferenceFrame,
  boostedTetrad,
  circularOrbitAngularVelocity,
  circularOrbitLocalSpeed,
  clampedHoverBlueshift,
  createFreeFallFromRest,
  dropFromRestProperTime,
  freeFallEtaAtRadius,
  freeFallFromRestTetrad,
  freeFallSchwarzschildClockRate,
  geometricTimeUnitSeconds,
  lowerIndex,
  maxHorizonToSingularityProperTime,
  pageThorneTemperatureK,
  photonMomentumFromLocalDirection,
  photonTemperatureFromKeV,
  photonTemperatureK,
  radialTidalAccelerationPerLength,
  relativeSpeedToRaindrop,
  relativeSpeedToStatic,
  schwarzschildRadiusKm,
  shadowAngularRadiusRad,
  skyFrequencyRatio,
  staticClockRate,
  staticProperAcceleration,
  staticTetrad,
  tidalGradientToSI,
  type FreeFallState,
  type Tetrad,
  type Vec4,
} from '../../physics/schwarzschild';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import {
  OFFLINE_RAY_QUALITY,
  OFFLINE_TILE_ROWS,
  offlineFrameSeed,
  offlineSampleJitter,
  stripTiles,
} from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { BhPhase1Raytracer } from '../../render/raytracer/bhPhase1Raytracer';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import {
  DEFAULT_MASS,
  INFALL_START_RANGE,
  MASSES,
  MASS_SOLAR,
  PLANET_ORBIT,
  PRESET_IDS,
  SINGULARITY_STOP_RADIUS,
  SPLIT_START_RANGE,
  VIEWS,
  clampStartRadius,
  presetById,
  type BhPresetId,
  type MassPreset,
  type ViewMode,
} from './params';

export { DEFAULT_MASS, MASS_SOLAR, PLANET_ORBIT, type MassPreset, type ViewMode };

/**
 * Phase 1 / Milestone 1A＋1B：ブラックホール看板シーン（SPEC §1.3-1, §11 Phase 1）。
 *
 * 単位系：R_s = 1, c = 1（時間 R_s/c）。表示時に BH 質量プリセットから km・秒・m/s² へ換算（SPEC §7）。
 * 座標系：PG デカルト座標（BH 中心、+y = 降着円盤の回転軸）。CPU は float64、GPU には観測者位置とテトラッドを float32 で渡す。
 *
 * 観測者モデル（SPEC §5.2）：
 *   - overview：静止観測者（ホバリング）。staticTetrad。
 *   - surface ：公転惑星の地表。静止系から公転方向へ局所円軌道速度 β = √(1/(2(r−1))) でブースト（circular-orbit 4 元速度）。
 *   - infall  （1B）：半径 r₀ から静止解放で動径方向に自由落下する観測者（freeFallFromRestTetrad、サイクロイド軌道）。
 *               地平面 r = 1 を PG 座標で連続に通過し、r = 0.12 R_s（特異点の手前）で自動停止する（SPEC §3）。
 *   - split   （1B）：左＝r₀ でホバリングする静止観測者、右＝同じ r₀ から同時（PG 座標時 T = 0）に静止解放した自由落下者。
 *               両者の固有時間を同じ PG 座標時 T で比較する（同時刻の選び方は規約。ホバリング側では T = t）。
 *   r ≤ 1 では静止観測者が存在しないので、β の基準を雨滴（自由落下）系へ切り替え、ホバリング加速度・静的時計の値は
 *   「定義不可」と表示する（SPEC §5.2）。
 *
 * 再生速度（落下・分割）：dT/dt_real = FALL_PLAYBACK · r^{3/2}（r は落下者の半径）。r^{3/2} は自由落下の力学時間の尺度で、
 *   どの開始半径・どの段階でも数秒ずつで進むようにする（再生速度の可変は演出 [ILLUSTRATIVE]、HUD に倍率を常時表示）。
 *
 * UI コマンド（EngineCommand type 'experiment'）：
 *   view: ViewMode、mass: MassPreset、band、toneMapping、disk、showGrid、
 *   preset: JSON プリセット ID、startRadius: number [R_s]、fallPlay: boolean、fallRestart
 *
 * 看板シーン 1 の基準配置（SPEC v3.1 §1.3）：10⁸ M☉、降着円盤 r = 3〜8.5 R_s、惑星軌道 r = 10 R_s（傾斜 10°）。
 *   惑星の中心は常に r = 10、半径 0.28 なので最内点 r = 9.72 > 8.5（円盤外縁）。全公転位相で円盤を突き抜けない。
 *   10⁸ M☉ では R_s/c ≈ 985 s、r = 10 R_s の公転周期 2π/Ω = 2π·√(2·10³) ≈ 281 R_s/c ≈ 3.2 日。
 */

/** シミュレーション速度 [R_s/c（座標時）/ 実時間 s]。r = 10 の公転周期 ≈ 281 R_s/c → 実時間 約 35 秒で 1 周 */
const SIM_SPEED = 8;
/** 落下・分割の再生係数：dT/dt_real = FALL_PLAYBACK · r^{3/2} [R_s/c per s] */
const FALL_PLAYBACK = 0.55;
/** 降着円盤の外縁 [R_s]（内縁は ISCO r = 3） */
export const DISK_OUTER = 8.5;
/** 表示用の円盤最高温度 [K]（演出値 [ILLUSTRATIVE]。物理温度は帯域モードで使用） */
const DISK_DISPLAY_TEMP = 9000;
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
/**
 * 落下の動径方向（単位ベクトル）。円盤面から 25° 上：円盤（r = 3〜8.5、半厚 ≤ 0.43）の上空 y = 0.42r を通るので円盤に突入しない。
 */
const FALL_ELEVATION = (25 * Math.PI) / 180;
const FALL_AZIMUTH = 0.6;
const FALL_DIR: Float64Vec3 = [
  Math.sin(FALL_AZIMUTH) * Math.cos(FALL_ELEVATION),
  Math.sin(FALL_ELEVATION),
  Math.cos(FALL_AZIMUTH) * Math.cos(FALL_ELEVATION),
];
/**
 * GPU レイトレーサーの「内部モード」へ切り替える観測者半径。外部モードの捕獲半径 1.03 より十分外側で切り替え、
 * 観測者自身が捕獲半径の内側に入って画面が暗転する区間（1.02 < r < 1.03）を作らない。
 * （CPU 参照実装の切替は pgGeodesic.ts の INSIDE_MODE_OBSERVER_RADIUS = 1.02。外部の捕獲半径 1.001 より外側なので同じ理由で安全。）
 * どちらのモードでも外部の観測者の光線の運命は同じ（地平面を逆向きに越えられないため、過去地平面へ漸近して捕獲）。
 */
const GPU_INSIDE_MODE_RADIUS = 1.1;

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

/** 1 つの視点（観測者）の描画パラメータ */
interface ObserverView {
  pos: Float64Vec3;
  tetrad: Tetrad;
  fwd: Float64Vec3;
  right: Float64Vec3;
  up: Float64Vec3;
  fovDeg: number;
}

/** 無限遠の静止光源（星）の光の周波数比 g = 1/E_∞。E_∞ ≤ 0（地平面内側の一部の方向）は星の光が届かない → null */
function skyFrequencyRatioSafe(pos: Float64Vec3, tetrad: Tetrad, dir: Float64Vec3): number | null {
  const k = photonMomentumFromLocalDirection(pos, tetrad, dir);
  const eInf = -lowerIndex(pos, k)[0];
  return eInf > 1e-9 ? 1 / eInf : null;
}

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
  private preset: BhPresetId | null = null;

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

  // 落下・分割（1B）
  private infallStart = INFALL_START_RANGE.default;
  private splitStart = SPLIT_START_RANGE.default;
  private fall: FreeFallState = createFreeFallFromRest(INFALL_START_RANGE.default);
  private fallPlaying = true;
  private singularity = false;
  private hoverTau = 0;
  private playbackRate = 0;

  /** 今フレームの視点（split では [ホバリング, 自由落下]） */
  private observers: ObserverView[] = [];

  // 撮影モード（1C）
  /** 撮影開始前のリアルタイム状態（endCapture で戻す） */
  private realtimeBackup: {
    view: ViewMode;
    simTime: number;
    properTime: number;
    fall: FreeFallState;
    hoverTau: number;
    fallPlaying: boolean;
    singularity: boolean;
    infallStart: number;
    splitStart: number;
  } | null = null;
  /** 俯瞰・地表の撮影時刻の起点：simTime = sim + SIM_SPEED·(t − tVideo)。視点切替時に張り直す。 */
  private captureBase: { sim: number; tVideo: number } | null = null;

  // テレメトリ用（step で更新）
  private obsPos: Float64Vec3 = vec3(0, 0, 30);
  private obsTetrad: Tetrad | null = null;
  private obsBeta = 0;
  private gForward: number | null = 1;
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
    if (preset) this.applyConfig(preset);
    this.restartFall();
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL パーマリンク・コンテキスト復帰の state）を検証して反映 */
  private applyConfig(c: PresetConfig): void {
    const v = c.view;
    if (typeof v === 'string' && (VIEWS as readonly string[]).includes(v)) this.view = v as ViewMode;
    const m = c.mass;
    if (typeof m === 'string' && (MASSES as readonly string[]).includes(m)) this.mass = m as MassPreset;
    const b = c.band;
    if (typeof b === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(b)) this.band = b as ObservationBand;
    const tm = c.toneMapping;
    if (typeof tm === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(tm)) this.toneMapping = tm as ToneMappingMode;
    if (typeof c.disk === 'boolean') this.diskEnabled = c.disk;
    if (typeof c.showGrid === 'boolean') this.showGrid = c.showGrid;
    const p = c.preset;
    this.preset = typeof p === 'string' && (PRESET_IDS as readonly string[]).includes(p) ? (p as BhPresetId) : this.preset;
    if (typeof c.startRadius === 'number') this.setStartRadius(c.startRadius);
  }

  private setStartRadius(r: number): void {
    if (this.view === 'split') this.splitStart = clampStartRadius('split', r);
    else if (this.view === 'infall') this.infallStart = clampStartRadius('infall', r);
  }

  private get startRadius(): number {
    return this.view === 'split' ? this.splitStart : this.infallStart;
  }

  private get isFallView(): boolean {
    return this.view === 'infall' || this.view === 'split';
  }

  private restartFall(): void {
    this.fall = createFreeFallFromRest(this.startRadius);
    this.hoverTau = 0;
    this.singularity = false;
    this.fallPlaying = true;
    this.prevPos = null;
    this.post?.resetHistory();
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
          if (this.isFallView) this.restartFall();
          this.activateCamera(ctx);
        }
        break;
      case 'preset': {
        const p = typeof v === 'string' ? presetById(v) : undefined;
        if (!p) return;
        const { params } = p;
        this.applyConfig({
          preset: p.id,
          view: params.view,
          mass: params.mass,
          band: params.band,
          toneMapping: params.toneMapping,
          disk: params.disk,
          showGrid: params.showGrid,
          ...(params.startRadius !== undefined ? { startRadius: params.startRadius } : {}),
        });
        this.restartFall();
        this.activateCamera(ctx);
        break;
      }
      case 'startRadius':
        if (typeof v === 'number' && this.isFallView) {
          this.setStartRadius(v);
          this.restartFall();
        }
        break;
      case 'fallPlay':
        if (typeof v === 'boolean' && !this.singularity) this.fallPlaying = v;
        return;
      case 'fallRestart':
        this.restartFall();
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

    // ── 時間：俯瞰・地表は一定倍率、落下・分割は落下者の半径に応じた可変倍率（PG 座標時 T）──
    // 撮影中（ctx.capture）は壁時計を使わず、映像時刻 t = k / fps（dt = 1/fps 固定）だけで決定的に進める（SPEC §9.2）。
    let simDt = 0;
    if (this.isFallView) {
      const rate = this.fallPlaying && !this.singularity ? FALL_PLAYBACK * this.fall.r ** 1.5 : 0;
      this.playbackRate = rate;
      if (rate > 0) {
        const prevT = this.fall.T;
        this.fall = advanceFreeFallFromRest(this.fall, dt * rate, SINGULARITY_STOP_RADIUS);
        const dT = this.fall.T - prevT;
        this.simTime += dT;
        // ホバリング側の固有時間：dτ = √(1 − 1/r₀) dT（r 一定なので PG の T = シュワルツシルトの t）
        this.hoverTau += staticClockRate(this.fall.r0) * dT;
        if (this.fall.r <= SINGULARITY_STOP_RADIUS * (1 + 1e-9)) {
          this.singularity = true;
          this.fallPlaying = false;
        }
      }
    } else if (ctx.capture) {
      // 起点からの絶対計算（フレームごとの加算誤差を溜めない）：T = T₀ + SIM_SPEED·(t − t₀)
      if (!this.captureBase) this.captureBase = { sim: this.simTime, tVideo: ctx.capture.timeSec - dt };
      const next = this.captureBase.sim + SIM_SPEED * (ctx.capture.timeSec - this.captureBase.tVideo);
      simDt = next - this.simTime;
      this.simTime = next;
      this.playbackRate = SIM_SPEED;
    } else {
      simDt = dt * SIM_SPEED;
      this.simTime += simDt;
      this.playbackRate = SIM_SPEED;
    }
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
    const rig = ctx.cameraRig;
    const diskLightBase = vec3Scale(blackbodyLinearRgb(7200), this.diskEnabled ? 1.35 : 0.03);
    let main: ObserverView;

    if (this.view === 'overview') {
      const pos = rig.position();
      const fwd = vec3Normalize(vec3Sub(rig.target, pos));
      const right = vec3Normalize(vec3Cross(fwd, [0, 1, 0]));
      main = { pos, tetrad: staticTetrad(pos), fwd, right, up: vec3Cross(right, fwd), fovDeg: OVERVIEW_FOV_DEG };
      this.obsBeta = 0;
      u.uSurfaceMode.value = 0;
      u.uPlanetEnabled.value = 1;
      this.observers = [main];
    } else if (this.view === 'surface') {
      const rHat = vec3Normalize(xp);
      const nS = vec3Normalize([
        -Math.cos(SURFACE_ANGLE) * rHat[0] + Math.sin(SURFACE_ANGLE) * nO[0],
        -Math.cos(SURFACE_ANGLE) * rHat[1] + Math.sin(SURFACE_ANGLE) * nO[1],
        -Math.cos(SURFACE_ANGLE) * rHat[2] + Math.sin(SURFACE_ANGLE) * nO[2],
      ]);
      const pos: Float64Vec3 = [
        xp[0] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[0],
        xp[1] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[1],
        xp[2] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[2],
      ];
      // 地表の観測者は惑星と共に公転：静止系から公転方向へ局所円軌道速度でブースト（[APPROXIMATION]：
      // 地表の点は厳密には測地線ではないが、惑星半径 ≪ 軌道半径なので惑星中心の円軌道速度で代表させる）
      const tHat = vec3Normalize(vec3Cross(nO, xp));
      const beta = circularOrbitLocalSpeed(vec3Length(pos));
      const betaVec = vec3Scale(tHat, beta);
      const tetrad = boostedTetrad(staticTetrad(pos), betaVec);
      this.obsBeta = beta;

      // 観測者系での BH の見かけの方向（光行差）と局所座標系（上・北・東）
      const toBh = vec3Normalize(vec3Scale(pos, -1));
      const bhApparent = vec3Normalize(aberrateSourceDirection(toBh, betaVec));
      const upL = nS;
      const north = vec3Normalize(vec3Sub(bhApparent, vec3Scale(upL, vec3Dot(bhApparent, upL))));
      const east = vec3Cross(north, upL);
      const a = rig.yaw;
      const e = rig.pitch;
      const fwd = vec3Normalize([
        Math.cos(e) * (Math.cos(a) * north[0] + Math.sin(a) * east[0]) + Math.sin(e) * upL[0],
        Math.cos(e) * (Math.cos(a) * north[1] + Math.sin(a) * east[1]) + Math.sin(e) * upL[1],
        Math.cos(e) * (Math.cos(a) * north[2] + Math.sin(a) * east[2]) + Math.sin(e) * upL[2],
      ]);
      const right = vec3Normalize(vec3Cross(fwd, upL));
      main = { pos, tetrad, fwd, right, up: vec3Cross(right, fwd), fovDeg: rig.distance };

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
      this.observers = [main];
    } else {
      // 落下（infall）・分割（split）：動径方向 FALL_DIR 上の観測者。視線は BH 方向を基準に rig.yaw/pitch で回す。
      const fallPos = vec3Scale(FALL_DIR, this.fall.r);
      const fallTetrad = freeFallFromRestTetrad(fallPos, this.fall.r0);
      const cam = this.fallCamera(rig.yaw, rig.pitch);
      main = { pos: fallPos, tetrad: fallTetrad, ...cam, fovDeg: rig.distance };
      this.obsBeta = Number.NaN;
      u.uSurfaceMode.value = 0;
      u.uPlanetEnabled.value = 1;
      if (this.view === 'split') {
        const hoverPos = vec3Scale(FALL_DIR, this.fall.r0);
        const hover: ObserverView = { pos: hoverPos, tetrad: staticTetrad(hoverPos), ...cam, fovDeg: rig.distance };
        this.observers = [hover, main];
      } else {
        this.observers = [main];
      }
    }

    // 観測者の固有時間：俯瞰・地表は dτ = dT / u^T（r 一定の観測者では dT = dt）、落下はサイクロイドの閉形式
    if (this.isFallView) this.properTime = this.fall.tau;
    else this.properTime += simDt / main.tetrad.u[0];
    this.obsPos = main.pos;
    this.obsTetrad = main.tetrad;

    // 無限遠の静止光源（星）に対する周波数比（重力青方偏移＋ドップラー）
    if (this.isFallView) {
      this.gForward = skyFrequencyRatioSafe(main.pos, main.tetrad, main.fwd);
    } else {
      this.gForward = skyFrequencyRatio(main.pos, main.tetrad, main.fwd);
      if (this.obsBeta > 0) {
        const tHat = vec3Normalize(vec3Cross(nO, xp));
        this.gMax = skyFrequencyRatio(main.pos, main.tetrad, tHat);
        this.gMin = skyFrequencyRatio(main.pos, main.tetrad, vec3Scale(tHat, -1));
      } else {
        this.gMax = this.gMin = this.gForward;
      }
    }

    // ── 共通 uniform（観測者ごとの uniform は render で applyObserver が設定する）──
    // 撮影時はリアルタイムの制限を緩めた高ステップ品質（Ultra 以上）
    const q: RayQuality = ctx.capture ? OFFLINE_RAY_QUALITY : QUALITY[ctx.quality];
    u.uMaxSteps.value = q.maxSteps;
    u.uStepScale.value = q.stepScale;
    u.uVolumeStep.value = q.volumeStep;
    u.uMaxVolumeSamples.value = q.maxVolumeSamples;
    u.uFbmOctaves.value = q.fbmOctaves;
    u.uTime.value = T;
    u.uRealTime.value = ctx.elapsedSeconds;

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
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(main.fovDeg) / 2);
    this.pixelAngle = (2 * tanHalf) / Math.max(ctx.drawingBufferHeight, 1);
    const fwd = main.fwd;
    const pos = main.pos;
    if (this.prevFwd && this.prevPos) {
      const ang = Math.acos(Math.min(1, Math.max(-1, vec3Dot(this.prevFwd, fwd))));
      const dPos = vec3Length(vec3Sub(pos, this.prevPos)) / Math.max(vec3Length(pos), 1);
      const px = (ang + dPos) / this.pixelAngle;
      this.motion = Math.min(1, Math.max(0, (px - 0.25) / 3));
    }
    if (Math.abs(main.fovDeg - this.prevFov) > 0.05) this.post?.resetHistory();
    this.prevFov = main.fovDeg;
    this.prevFwd = fwd;
    this.prevPos = pos;
  }

  /** 落下・分割視点のカメラ：基準の前方 = BH 方向（−FALL_DIR）、基準の上 = 円盤の回転軸を視線に直交化したもの */
  private fallCamera(yaw: number, pitch: number): { fwd: Float64Vec3; right: Float64Vec3; up: Float64Vec3 } {
    const f0 = vec3Scale(FALL_DIR, -1);
    const u0 = vec3Normalize(vec3Sub([0, 1, 0], vec3Scale(f0, f0[1])));
    const r0 = vec3Cross(f0, u0);
    const cp = Math.cos(pitch);
    const fwd = vec3Normalize([
      cp * (Math.cos(yaw) * f0[0] + Math.sin(yaw) * r0[0]) + Math.sin(pitch) * u0[0],
      cp * (Math.cos(yaw) * f0[1] + Math.sin(yaw) * r0[1]) + Math.sin(pitch) * u0[1],
      cp * (Math.cos(yaw) * f0[2] + Math.sin(yaw) * r0[2]) + Math.sin(pitch) * u0[2],
    ]);
    const right = vec3Normalize(vec3Cross(fwd, u0));
    return { fwd, right, up: vec3Cross(right, fwd) };
  }

  /** 観測者ごとの uniform（カメラ・テトラッド・内部モード） */
  private applyObserver(obs: ObserverView, aspect: number, heightPx: number): void {
    const u = this.raytracer!.uniforms;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2);
    u.uTanHalfFov.value = tanHalf;
    u.uAspect.value = aspect;
    u.uPixelAngle.value = (2 * tanHalf) / Math.max(heightPx, 1);
    (u.uCamRight.value as THREE.Vector3).set(obs.right[0], obs.right[1], obs.right[2]);
    (u.uCamUp.value as THREE.Vector3).set(obs.up[0], obs.up[1], obs.up[2]);
    (u.uCamForward.value as THREE.Vector3).set(obs.fwd[0], obs.fwd[1], obs.fwd[2]);
    (u.uObsPos.value as THREE.Vector3).set(obs.pos[0], obs.pos[1], obs.pos[2]);
    // テトラッド [T, x, y, z] → GLSL vec4(x=T, y=x, z=y, w=z)（シェーダーは k.x を時間成分、k.yzw を空間成分として使う）
    const setV4 = (target: THREE.Vector4, v: Vec4) => target.set(v[0], v[1], v[2], v[3]);
    setV4(u.uObsU.value as THREE.Vector4, obs.tetrad.u);
    setV4(u.uObsEx.value as THREE.Vector4, obs.tetrad.e[0]);
    setV4(u.uObsEy.value as THREE.Vector4, obs.tetrad.e[1]);
    setV4(u.uObsEz.value as THREE.Vector4, obs.tetrad.e[2]);
    const r = vec3Length(obs.pos);
    u.uEscapeRadius.value = Math.max(1.8 * r, 120);
    u.uInsideMode.value = r <= GPU_INSIDE_MODE_RADIUS ? 1 : 0;
  }

  render(ctx: EngineContext): void {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || this.observers.length === 0) return;
    this.skyCube?.ensureBaked(ctx.renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality(ctx.quality);
    post.setSize(ctx.drawingBufferWidth, ctx.drawingBufferHeight);
    const j = post.beginFrame();
    rt.uniforms.uFrame.value = post.frame;
    rt.uniforms.uEncodeLdr.value = post.encodeLdr ? 1 : 0;
    this.configurePost(post);
    const W = post.sceneTarget.width;
    const H = post.sceneTarget.height;
    const jitter = rt.uniforms.uJitterNdc.value as THREE.Vector2;
    if (this.view === 'split' && this.observers.length === 2) {
      // 左右で同じピクセル単位のジッタ（半幅なので NDC の x は 2 倍）→ カメラ停止中は TAA が左右とも収束する
      const half = Math.floor(W / 2);
      jitter.set(j.x * 2, j.y);
      this.applyObserver(this.observers[0], half / Math.max(H, 1), H);
      rt.renderViewport(ctx.renderer, post.sceneTarget, 0, 0, half, H);
      this.applyObserver(this.observers[1], (W - half) / Math.max(H, 1), H);
      rt.renderViewport(ctx.renderer, post.sceneTarget, half, 0, W - half, H);
    } else {
      jitter.copy(j);
      this.applyObserver(this.observers[0], ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1), ctx.drawingBufferHeight);
      rt.render(ctx.renderer, post.sceneTarget);
    }
    post.render(ctx.renderer, this.motion);
  }

  /** 露出・帯域・トーンマップ・ブルームの設定（リアルタイムと撮影で共通） */
  private configurePost(post: HdrPostPipeline): void {
    post.exposure = BAND_EXPOSURE[this.band] * (this.diskEnabled || this.band !== 'visible' ? 1 : 2.2);
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.4;
    post.bloomThreshold = 0.9;
    post.bloomKnee = 0.6;
    post.vignette = 0.3;
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（Milestone 1C, SPEC §9.2）──────────────────────────────────

  beginCapture(): void {
    this.realtimeBackup = {
      view: this.view,
      simTime: this.simTime,
      properTime: this.properTime,
      fall: this.fall,
      hoverTau: this.hoverTau,
      fallPlaying: this.fallPlaying,
      singularity: this.singularity,
      infallStart: this.infallStart,
      splitStart: this.splitStart,
    };
    // 決定的な起点：座標時 T = 0（惑星の公転位相 = PLANET_PHASE0）、固有時間 0、落下は r₀ から静止解放し直す
    this.simTime = 0;
    this.properTime = 0;
    this.captureBase = { sim: 0, tVideo: 0 };
    this.restartFall();
    this.prevFwd = null;
    this.prevPos = null;
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    this.captureBase = null;
    if (b) {
      // カメラリグ（向き・距離・制限）はエンジンが撮影前の値に戻す
      this.view = b.view;
      this.simTime = b.simTime;
      this.properTime = b.properTime;
      this.fall = b.fall;
      this.hoverTau = b.hoverTau;
      this.fallPlaying = b.fallPlaying;
      this.singularity = b.singularity;
      this.infallStart = b.infallStart;
      this.splitStart = b.splitStart;
    }
    this.post?.releaseOffline();
    this.prevFwd = null;
    this.prevPos = null;
  }

  captureCameraSnapshot(ctx: EngineContext): CameraKeyframe {
    const rig = ctx.cameraRig;
    const k: CameraKeyframe = {
      timeSec: 0,
      view: this.view,
      distance: rig.distance,
      yaw: rig.yaw,
      pitch: rig.pitch,
      target: [rig.target[0], rig.target[1], rig.target[2]],
      position: this.view === 'overview' ? rig.position() : [this.obsPos[0], this.obsPos[1], this.obsPos[2]],
      fovDeg: this.view === 'overview' ? OVERVIEW_FOV_DEG : rig.distance,
    };
    if (this.isFallView) k.startRadius = this.startRadius;
    return k;
  }

  /**
   * 補間済みキーフレームを適用。視点モードが変わるときだけ視点を切り替え（落下はリスタート）、落下開始半径も
   * 変わったときだけリスタートする（カメラパスは区間内で startRadius を保持するので毎フレームは再始動しない）。
   */
  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験（kerr-bh）で記録したキーフレームは無視する
    if (!(VIEWS as readonly string[]).includes(f.view)) return;
    if (f.view !== this.view) {
      this.view = f.view as ViewMode;
      if (this.isFallView) this.restartFall();
      this.activateCamera(ctx);
      this.captureBase = null;
    }
    if (this.isFallView && f.startRadius !== undefined && Number.isFinite(f.startRadius)) {
      const r = clampStartRadius(this.view === 'split' ? 'split' : 'infall', f.startRadius);
      if (Math.abs(r - this.startRadius) > 1e-9 * r) {
        this.setStartRadius(r);
        this.restartFall();
      }
    }
    const rig = ctx.cameraRig;
    if (this.view === 'overview' && f.target) rig.target = [f.target[0], f.target[1], f.target[2]];
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /**
   * 決定的マルチサンプル HDR 蓄積（TAA 不使用, SPEC §9.1）。
   *   サンプル s = 0..N−1：Halton(2,3) ジッタ＋決定的 uFrame でシーン（split は左右 2 観測者）を横帯ごとに sceneTarget へ描き、
   *   帯ごとに GPU 完了待ち＋イールド（TDR 対策）→ 蓄積バッファへオンライン平均。
   *   最後にブルーム（Ultra：5 段）＋トーンマップ＋観測波長 LUT を掛けて options.outTarget へ。
   * 物理状態（惑星位相・落下・tBack 用の uTime・瞬きの uRealTime）は直前の step() が t = k / fps で決めたものを使う。
   */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const rt = this.raytracer;
    const post = this.post;
    if (!rt || !post || this.observers.length === 0) throw new Error('bh-showcase: not ready for offline rendering');
    const renderer = ctx.renderer;
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality('ultra');
    post.setSize(o.width, o.height);
    this.configurePost(post);
    rt.uniforms.uEncodeLdr.value = post.encodeLdr ? 1 : 0;

    const W = o.width;
    const H = o.height;
    const half = Math.floor(W / 2);
    const regions =
      this.view === 'split' && this.observers.length === 2
        ? [
            { obs: this.observers[0], x: 0, w: half },
            { obs: this.observers[1], x: half, w: W - half },
          ]
        : [{ obs: this.observers[0], x: 0, w: W }];
    const strips = stripTiles(H, OFFLINE_TILE_ROWS);
    const jitter = rt.uniforms.uJitterNdc.value as THREE.Vector2;

    post.beginOfflineFrame();
    for (let s = 0; s < o.samplesPerFrame; s++) {
      o.throwIfCancelled();
      const [jx, jy] = offlineSampleJitter(s);
      rt.uniforms.uFrame.value = offlineFrameSeed(o.seedOffset, o.frameIndex, o.samplesPerFrame, s);
      for (const reg of regions) {
        // ピクセル単位のジッタ → その領域の NDC（領域幅 w の NDC 1 単位 = w/2 px）
        jitter.set((2 * jx) / reg.w, (2 * jy) / H);
        this.applyObserver(reg.obs, reg.w / Math.max(H, 1), H);
        for (const strip of strips) {
          rt.renderRegion(
            renderer,
            post.sceneTarget,
            { x: reg.x, y: 0, width: reg.w, height: H },
            { x: reg.x, y: strip.y, width: reg.w, height: strip.height },
          );
          renderer.setRenderTarget(null);
          await o.yieldToBrowser();
          o.throwIfCancelled();
        }
      }
      post.accumulateSample(renderer, s);
    }
    post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
  }

  /** 字幕用数値オーバーレイ（座標時・固有時間・r・β・dτ/dt・BH 質量、分割時は両者の固有時間差） */
  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const v = frame.values;
    const items: CaptureSubtitleData['items'] = [];
    const push = (key: string, value: TelemetryValue | undefined) => {
      if (value !== undefined) items.push({ key, value });
    };
    if (this.isFallView) {
      push('coordTimePg', v.coordTimePgS);
      push('properTime', v.fallProperTimeS);
      push('radius', v.fallRadiusRs);
      if (v.localBeta !== undefined) push('beta', v.localBeta);
      else push('betaRaindrop', v.localBetaRaindrop);
      push('clockRate', v.fallClockRate);
      if (this.view === 'split') {
        push('hoverProperTime', v.hoverProperTimeS);
        push('properTimeDifference', v.properTimeDifferenceS);
      }
    } else {
      push('coordTime', v.coordTimeS);
      push('properTime', v.properTimeS);
      push('radius', v.cameraRadiusRs);
      push('beta', v.localBeta);
      push('clockRate', v.clockRate);
    }
    push('mass', v.blackHoleMassSolar);
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  telemetry(): TelemetryFrame {
    const massSolar = MASS_SOLAR[this.mass];
    const rsKm = schwarzschildRadiusKm(massSolar);
    const tUnit = geometricTimeUnitSeconds(massSolar);
    const values: Record<string, TelemetryValue> = this.isFallView
      ? this.fallTelemetry(massSolar, rsKm, tUnit)
      : this.orbitTelemetry(massSolar, rsKm, tUnit);
    if (this.diskEnabled) {
      values.diskDisplayTempK = DISK_DISPLAY_TEMP;
      values.diskPeakTempPhysK = pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, massSolar, 0.1);
    }
    const r = vec3Length(this.obsPos);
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
        preset: this.preset ?? '',
        startRadius: this.startRadius,
        fallPlaying: this.fallPlaying,
        singularity: this.isFallView && this.singularity,
        insideHorizon: this.isFallView && r <= 1,
      },
    };
  }

  /** 俯瞰・地表（1A と同じ項目） */
  private orbitTelemetry(massSolar: number, rsKm: number, tUnit: number): Record<string, TelemetryValue> {
    const r = vec3Length(this.obsPos);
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
      gForward: this.gForward ?? Number.NaN,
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
    return values;
  }

  /**
   * 落下・分割（1B）。r ≤ 1 では静止観測者が存在しないので、β は雨滴系基準（キー localBetaRaindrop）に切り替え、
   * 静的時計に対する dτ/dt・ホバリング加速度は「定義不可」の文字列（'@' で始まる i18n キー）を出す（SPEC §5.2）。
   */
  private fallTelemetry(massSolar: number, rsKm: number, tUnit: number): Record<string, TelemetryValue> {
    const st = this.fall;
    const r = st.r;
    const r0 = st.r0;
    const fallTetrad = this.obsTetrad;
    const frame = betaReferenceFrame(r);
    const values: Record<string, TelemetryValue> = {
      observerKind: this.view === 'split' ? 'split' : 'freeFall',
      blackHoleMassSolar: massSolar,
      schwarzschildRadiusKm: rsKm,
      startRadiusRs: r0,
    };
    // 分割：左（ホバリング, r = r₀ 固定）
    if (this.view === 'split') {
      const blue = clampedHoverBlueshift(r0);
      const aHover = staticProperAcceleration(r0);
      values.hoverRadiusRs = r0;
      values.hoverClockRate = staticClockRate(r0);
      values.hoverProperTimeS = this.hoverTau * tUnit;
      values.hoverBlueshift = blue.diverged ? `@bhShowcase.blueshiftDiverged|max=${HOVER_BLUESHIFT_DISPLAY_MAX}` : blue.value;
      values.hoverAccel = accelerationToSI(aHover, massSolar);
      values.hoverAccelG = accelerationToSI(aHover, massSolar) / GRAVITY_SI;
    }
    // 落下者
    values.fallRadiusRs = r;
    values.fallRadiusKm = r * rsKm;
    values.betaReference = `@bhShowcase.frame.${frame}`;
    if (fallTetrad) {
      if (frame === 'static') values.localBeta = relativeSpeedToStatic(fallTetrad, this.obsPos);
      else values.localBetaRaindrop = relativeSpeedToRaindrop(fallTetrad, this.obsPos);
    }
    values.fallClockRate = r > 1 ? freeFallSchwarzschildClockRate(r, r0) : '@bhShowcase.undefinedInside.clock';
    if (this.view === 'infall') {
      const aHover = staticProperAcceleration(r);
      values.hoverAccelHere = r > 1 ? accelerationToSI(aHover, massSolar) / GRAVITY_SI : '@bhShowcase.undefinedInside.hover';
    }
    values.tidalAccel2m = tidalGradientToSI(radialTidalAccelerationPerLength(r), massSolar) * 2;
    values.gForward = this.gForward ?? '@bhShowcase.noSkyLight';
    values.fallProperTimeS = st.tau * tUnit;
    if (this.view === 'split') values.properTimeDifferenceS = (this.hoverTau - st.tau) * tUnit;
    values.coordTimePgS = st.T * tUnit;
    // 特異点（r = 0）までの残り固有時間 τ(π) − τ(η)、この r₀ での地平面 → 特異点の固有時間（最大 π/2 R_s/c は r₀ → 1）
    const tauEnd = dropFromRestProperTime(r0, Math.PI);
    values.remainingProperTimeS = Math.max(0, tauEnd - st.tau) * tUnit;
    values.horizonToSingularityS = (tauEnd - dropFromRestProperTime(r0, freeFallEtaAtRadius(r0, 1))) * tUnit;
    values.maxInteriorProperTimeS = maxHorizonToSingularityProperTime() * tUnit;
    values.timeScale = this.playbackRate * tUnit;
    return values;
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
    if (this.isFallView) {
      list.push({ elementKey: 'badges.freeFallCycloid', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.horizonPenetration', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.betaFrameSwitch', badge: 'ESTABLISHED' });
      if (this.view === 'split') {
        list.push({ elementKey: 'badges.hoverObserver', badge: 'ESTABLISHED' });
        list.push({ elementKey: 'badges.simultaneityConvention', badge: 'ESTABLISHED' });
      }
    }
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
    if (this.isFallView) list.push({ elementKey: 'badges.pastHorizonDark', badge: 'APPROXIMATION' });
    list.push({ elementKey: 'badges.milkyWay', badge: 'ILLUSTRATIVE' });
    list.push({ elementKey: 'badges.proceduralStars', badge: 'ILLUSTRATIVE' });
    if (this.view === 'surface') {
      list.push({ elementKey: 'badges.planetAtmosphere', badge: 'ILLUSTRATIVE' });
    } else {
      list.push({ elementKey: 'badges.planetExaggerated', badge: 'ILLUSTRATIVE' });
    }
    if (this.isFallView) list.push({ elementKey: 'badges.fallPlaybackRate', badge: 'ILLUSTRATIVE' });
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
    } else if (this.view === 'surface') {
      // 地表視点：rig.yaw / pitch = 視線の方位角・仰角、rig.distance = 視野角 [deg]
      rig.target = vec3(0, 0, 0);
      rig.setLimits(20, 100);
      rig.distance = 72;
      rig.yaw = 0;
      rig.pitch = THREE.MathUtils.degToRad(90 - THREE.MathUtils.radToDeg(SURFACE_ANGLE)) - 0.1;
    } else {
      // 落下・分割：rig.yaw / pitch = BH 方向を基準にした視線の回転、rig.distance = 視野角 [deg]
      rig.target = vec3(0, 0, 0);
      rig.setLimits(30, 120);
      rig.distance = this.view === 'split' ? 70 : 80;
      rig.yaw = 0;
      rig.pitch = 0;
    }
    this.prevFwd = null;
    this.prevPos = null;
    this.post?.resetHistory();
  }
}

export default function createBhShowcase(): ExperimentModule {
  return new BhShowcaseExperiment();
}
