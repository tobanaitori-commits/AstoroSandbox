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
  DEFAULT_TIME_CONTROL,
  SnapshotRing,
  advanceForFrame,
  applyTimeAction,
  type FrameAdvance,
  type TimeControlState,
} from '../../core/timeControl';
import {
  CONFIDENCE_BADGES,
  type BadgeEntry,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PickInfo,
  type PresetConfig,
  type QualityPreset,
  type TelemetryFrame,
  type TelemetryValue,
  type TimeTelemetry,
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
import {
  createClockWorldline,
  distantClockFinalSeen,
  distantClockSeenBy,
  seenByDistantObserver,
  seenDistantFromInfinity,
  type ClockEvent,
  type ClockWorldline,
  type SeenEmission,
} from '../../physics/schwarzschildClocks';
import { pickAlongPgRay, type PickTarget } from '../../physics/pgRayPick';
import { BhPhase1Raytracer } from '../../render/raytracer/bhPhase1Raytracer';
import { ClockBoard, placedClockPosition, placedClockTetrad, circularPlaneE2, clockLocalTime, splitViewportNdc, type PlacedClock } from './clockBoard';
import { ClockProbeLut } from '../../render/raytracer/clockProbeLut';
import { clockRowsState } from '../../world/sceneClocks';
import { PROBE_DISPLAY_RADIUS, nextProbeTick, writeClockBeacons } from '../../render/raytracer/clockBeacons';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import {
  CLOCK_KINDS,
  DEFAULT_CLOCKS,
  DEFAULT_MASS,
  DISTANT_RADIUS_RANGE,
  INFALL_START_RANGE,
  MASSES,
  MASS_SOLAR,
  PLANET_ORBIT,
  PRESET_IDS,
  SINGULARITY_STOP_RADIUS,
  SPLIT_START_RANGE,
  VIEWS,
  clampDistantRadius,
  clampStartRadius,
  type ClockKind,
  presetById,
  type BhPresetId,
  type MassPreset,
  type ViewMode,
  DISK_DISPLAY_TEMP,
  DISK_OUTER,
  CLOCK_SPACING,
  CLOCKS_DISTANT_FOV,
  FALL_DIR,
  PLANET_INCLINATION,
  PLANET_PHASE0,
  PLANET_RADIUS,
  SURFACE_ANGLE,
  SURFACE_HEIGHT,
} from './params';

export { PLANET_INCLINATION, PLANET_RADIUS };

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
 *   clocks（Phase 6 / 6A, ADR 0013）：時計（静止・静止落下・雨滴・円軌道、最大 4 個）を置き、同じ PG 座標時 T で進める。
 *               カメラは遠方の静止観測者（r_d）か、任意の時計に乗せる。時計は放射時刻 T_emit で参照するビーコンとして描く。
 *               HUD には動径方向の光（src/physics/schwarzschildClocks.ts）で結んだ「見えている時刻」を出す。
 *
 * 時間制御（Phase 6 / 6A）：EngineCommand type 'time'（src/core/timeControl.ts）。全視点で一時停止・コマ送り・速度（自動／手動）・
 *   基準時計（無限遠の静止時計／カメラ）・巻き戻し（スナップショット）。状態はすべて PG 座標時 T で進める（同時刻の約束）。
 *
 * UI コマンド（EngineCommand type 'experiment'）：
 *   view: ViewMode、mass: MassPreset、band、toneMapping、disk、showGrid、
 *   preset: JSON プリセット ID、startRadius: number [R_s]、fallPlay: boolean（時間制御の再生／一時停止）、fallRestart、
 *   clockAdd: ClockKind、clockAddAt: { kind, x, y, z, nx, ny, nz }（その点に置く、ADR 0014）、clockRemove: index、clockSelect: index、
 *   clockKind: ClockKind（選択中）、clockRadius: number（選択中）、clockCopy: index、clockPaste: 省略 or { x, y, z, nx, ny, nz }、
 *   cameraOn: index（−1 = 遠方の観測者）、distantRadius: number、clocksRestart
 * 配置の編集の取り消し（EngineCommand type 'edit'）：undo / redo（時刻の巻き戻しとは別物、ADR 0014 §2.3）。
 * 画面上の点の解釈（pick）：時計視点で、描画と同じ光線を CPU でたどり、時計（放射時刻の位置）か置く面（赤道面）の点を返す。
 *
 * 看板シーン 1 の基準配置（SPEC v3.1 §1.3）：10⁸ M☉、降着円盤 r = 3〜8.5 R_s、惑星軌道 r = 10 R_s（傾斜 10°）。
 *   惑星の中心は常に r = 10、半径 0.28 なので最内点 r = 9.72 > 8.5（円盤外縁）。全公転位相で円盤を突き抜けない。
 *   10⁸ M☉ では R_s/c ≈ 985 s、r = 10 R_s の公転周期 2π/Ω = 2π·√(2·10³) ≈ 281 R_s/c ≈ 3.2 日。
 */

/** シミュレーション速度 [R_s/c（座標時）/ 実時間 s]。r = 10 の公転周期 ≈ 281 R_s/c → 実時間 約 35 秒で 1 周 */
const SIM_SPEED = 8;
/** 落下・分割の再生係数：dT/dt_real = FALL_PLAYBACK · r^{3/2} [R_s/c per s] */
const FALL_PLAYBACK = 0.55;
const OVERVIEW_FOV_DEG = 50;
const GRAVITY_SI = 9.80665;
/**
 * GPU レイトレーサーの「内部モード」へ切り替える観測者半径。外部モードの捕獲半径 1.03 より十分外側で切り替え、
 * 観測者自身が捕獲半径の内側に入って画面が暗転する区間（1.02 < r < 1.03）を作らない。
 * （CPU 参照実装の切替は pgGeodesic.ts の INSIDE_MODE_OBSERVER_RADIUS = 1.02。外部の捕獲半径 1.001 より外側なので同じ理由で安全。）
 * どちらのモードでも外部の観測者の光線の運命は同じ（地平面を逆向きに越えられないため、過去地平面へ漸近して捕獲）。
 */
const GPU_INSIDE_MODE_RADIUS = 1.1;

/** 遠方の観測者・時計に乗った観測者の既定の視野角 [deg] */
const CLOCKS_RIDE_FOV = 75;
/** 巻き戻し直後に「ツール操作」表示を出す実時間 [s] */
const REWIND_NOTICE_SECONDS = 6;


function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null;
}

/** コマンドの値 { x, y, z, nx, ny, nz } を置く点と面の法線に（どれかが有限の数でなければ null） */
function readPlaceAt(v: unknown): { point: Float64Vec3; normal: Float64Vec3 } | null {
  if (!isRecord(v)) return null;
  const n = ['x', 'y', 'z', 'nx', 'ny', 'nz'].map((k) => v[k]);
  if (!n.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const [x, y, z, nx, ny, nz] = n as number[];
  if (!(Math.hypot(nx, ny, nz) > 0)) return null;
  return { point: [x, y, z], normal: [nx, ny, nz] };
}

/** 置く面（ADR 0014 §2.2：6A は赤道面 y = 0 の 1 つ） */
const PLACE_PLANE_NORMAL: Float64Vec3 = [0, 1, 0];
/** 当たり判定の画面上の許容 [px]（描画バッファの画素） */
const PICK_TOLERANCE_PX = 6;


/**
 * 巻き戻し用のスナップショット（ADR 0012 (a)）。状態は PG 座標時と少数の設定で決まる。
 * 時計の配置は持たない（配置は「元に戻す」で扱い、巻き戻しでは変えない：ADR 0014 §2.3）。カメラの時計は ID で覚える。
 */
interface BhSnapshot {
  view: ViewMode;
  simTime: number;
  properTime: number;
  fall: FreeFallState;
  hoverTau: number;
  singularity: boolean;
  infallStart: number;
  splitStart: number;
  cameraOnId: number | null;
  distantRadius: number;
}

/** 時計の今の状態（step で更新、テレメトリで使う） */
interface ClockNow {
  event: ClockEvent;
  pos: Float64Vec3;
  /** 遠方の観測者（同じ動径上）がいま見ている放射（円軌道は null） */
  seen: SeenEmission | null;
}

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
  private singularity = false;
  private hoverTau = 0;
  private playbackRate = 0;

  // 時間制御（Phase 6 / 6A）
  private time: TimeControlState = { ...DEFAULT_TIME_CONTROL };
  private stepRequested = false;
  private lastAdvance: FrameAdvance = { dT: 0, limited: false, referenceSecondsPerRealSecond: 0 };
  private lastDtReal = 0;
  private readonly snapshots = new SnapshotRing<BhSnapshot>(12);
  private rewoundUntil = -Infinity;
  private elapsed = 0;
  /** 直前に保存した「開始」のスナップショット（リスタートが続くときは上書きして、他の保存を押し出さない） */
  private startSnapshotId: number | null = null;
  /** 前フレームのカメラの識別（視点・乗っている時計）。切り替えたフレームでは地平面の通過を判定しない */
  private prevCameraKey = '';

  // 時計（Phase 6 / 6A）
  /** 時計の配置（種類・半径・方向・解放時刻）と、元に戻す／やり直しの履歴（ADR 0014） */
  private readonly board = new ClockBoard(FALL_DIR, CLOCK_SPACING);
  /** clockLines などを作った配置の版（board.version と違えば作り直す） */
  private builtVersion = -1;
  private clockLines: ClockWorldline[] = [];
  private clockDirs: Float64Vec3[] = [];
  private clockE2: Float64Vec3[] = [];
  private clockLutSpan: number[] = [];
  private clockNow: ClockNow[] = [];
  /** カメラを乗せた時計の番号（−1 = 遠方の観測者）と ID（配置の編集で番号がずれても同じ時計に乗り続ける） */
  private cameraOn = -1;
  private cameraOnId: number | null = null;
  /** 画面上の点の解釈（pick）に使う、最後に描いたフレームの視点ごとの縦横比と、画面分割の左の幅の割合（分割なしは null） */
  private pickAspects: number[] = [1];
  private pickSplitFrac: number | null = null;
  private distantRadius = DISTANT_RADIUS_RANGE.default;
  private selectedClock = 0;
  private watchTarget: { kind: 'camera' } | { kind: 'clock'; index: number } = { kind: 'camera' };
  private probeLut: ClockProbeLut | null = null;
  private probeTick = 1;

  /** 今フレームの視点（split では [ホバリング, 自由落下]） */
  private observers: ObserverView[] = [];

  // 撮影モード（1C）
  /** 撮影開始前のリアルタイム状態（endCapture で戻す） */
  private realtimeBackup: { snap: BhSnapshot; time: TimeControlState } | null = null;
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
    this.probeLut = new ClockProbeLut();
    this.raytracer.uniforms.uProbeLut.value = this.probeLut.texture;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    // 時計は時計視点のプリセットだけ既定の 3 個から、他は 0 個から（どの視点でも右クリックで置ける、ADR 0014）。
    // 一度でも配置が変わったあと（コンテキスト復帰など）は配置を残す
    if (this.board.version === 0 && this.view !== 'clocks') this.board.reset([], this.simTime);
    this.rebuildClocks();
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
    if (typeof c.distantRadius === 'number') this.distantRadius = clampDistantRadius(c.distantRadius);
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

  /** 落下・分割のリスタート。restartClocks なら時計もすべて今の時刻で解放し直す（視点の切り替えでは時計はそのまま続ける） */
  private restartFall(restartClocks = true): void {
    this.fall = createFreeFallFromRest(this.startRadius);
    this.hoverTau = 0;
    this.singularity = false;
    if (restartClocks) this.board.restart(this.simTime, false);
    this.syncClocks(null);
    if (this.view === 'clocks') this.properTime = 0;
    this.time = { ...this.time, paused: false };
    this.prevPos = null;
    this.post?.resetHistory();
    if (this.isFallView || this.view === 'clocks') {
      if (this.startSnapshotId !== null && this.snapshots.latestId() === this.startSnapshotId) this.snapshots.remove(this.startSnapshotId);
      this.startSnapshotId = this.snapshots.push('time.snapshot.start', this.simTime, this.makeSnapshot());
    }
  }

  // ── 時計（Phase 6 / 6A）──────────────────────────────────────────────

  /** 時計の配置（種類・半径・方向・解放時刻） */
  private get clockSpecs(): readonly PlacedClock[] {
    return this.board.clocks;
  }

  /** 時計の世界線・方向・静止落下の表を作り直す（時計の構成が変わったときだけ） */
  private rebuildClocks(): void {
    const n = this.clockSpecs.length;
    this.clockLines = this.clockSpecs.map((c) => createClockWorldline(c, SINGULARITY_STOP_RADIUS));
    this.clockDirs = [];
    this.clockE2 = [];
    this.clockLutSpan = [];
    for (let i = 0; i < n; i++) {
      const c = this.clockSpecs[i];
      this.clockDirs.push(c.dir);
      // 円軌道の面：動径方向と、置く面の中でそれに直交する方向（法線 = E1 × E2）
      this.clockE2.push(circularPlaneE2(c.dir, c.normal));
      this.clockLutSpan.push(c.kind === 'dropFromRest' && this.probeLut ? this.probeLut.fill(i, this.clockLines[i]) : 1);
    }
    this.clockNow = [];
    this.selectedClock = Math.min(this.selectedClock, Math.max(0, n - 1));
    this.builtVersion = this.board.version;
  }

  /**
   * 配置が変わったら世界線を作り直し、カメラを乗せた時計の番号を ID から引き直す（消えていれば遠方の観測者へ）。
   * カメラの時計が消えた・種類が変わったときはカメラを付け直す（ctx が null なら付け直さない：setup 前など）。
   */
  private syncClocks(ctx: EngineContext | null): void {
    if (this.builtVersion === this.board.version) return;
    const prevKind = this.cameraOn >= 0 ? this.clockSpecs[this.cameraOn]?.kind : undefined;
    const prevCam = this.cameraOn;
    this.rebuildClocks();
    const idx = this.cameraOnId === null ? -1 : this.board.indexOf(this.cameraOnId);
    if (idx < 0) this.cameraOnId = null;
    this.cameraOn = idx;
    const kindChanged = idx >= 0 && this.clockSpecs[idx].kind !== prevKind;
    if (ctx && this.view === 'clocks' && ((prevCam >= 0 && idx < 0) || kindChanged)) {
      this.singularity = false;
      this.activateCamera(ctx);
    }
  }

  /** 置いた時計を選ぶ */
  private selectAfterAdd(ctx: EngineContext, id: number): void {
    this.syncClocks(ctx);
    const i = this.board.indexOf(id);
    if (i >= 0) this.selectedClock = i;
  }

  /** 時空図・表の時刻（最後のリスタートから）：T − origin */
  private get clockT(): number {
    return this.simTime - this.board.state.origin;
  }

  private clockPosition(i: number, ev: ClockEvent): Float64Vec3 {
    return placedClockPosition(this.clockSpecs[i], this.clockE2[i], ev);
  }

  /** 時計 i に乗った観測者のテトラッド */
  private clockTetrad(i: number, ev: ClockEvent, pos: Float64Vec3): Tetrad {
    return placedClockTetrad(this.clockSpecs[i], this.clockE2[i], ev, pos);
  }

  private isFalling(kind: ClockKind): boolean {
    return kind === 'dropFromRest' || kind === 'raindrop';
  }

  // ── 巻き戻し（ADR 0012 (a)）──────────────────────────────────────────

  private makeSnapshot(): BhSnapshot {
    return {
      view: this.view,
      simTime: this.simTime,
      properTime: this.properTime,
      fall: this.fall,
      hoverTau: this.hoverTau,
      singularity: this.singularity,
      infallStart: this.infallStart,
      splitStart: this.splitStart,
      cameraOnId: this.cameraOnId,
      distantRadius: this.distantRadius,
    };
  }

  private applySnapshot(ctx: EngineContext | null, b: BhSnapshot): void {
    const viewChanged = b.view !== this.view;
    const camIdx = b.cameraOnId === null ? -1 : this.board.indexOf(b.cameraOnId);
    const cameraChanged = camIdx !== this.cameraOn;
    this.view = b.view;
    this.simTime = b.simTime;
    this.properTime = b.properTime;
    this.fall = b.fall;
    this.hoverTau = b.hoverTau;
    this.singularity = b.singularity;
    this.infallStart = b.infallStart;
    this.splitStart = b.splitStart;
    this.distantRadius = b.distantRadius;
    this.cameraOn = camIdx;
    this.cameraOnId = camIdx >= 0 ? b.cameraOnId : null;
    if (ctx && (viewChanged || cameraChanged)) this.activateCamera(ctx);
    this.prevPos = null;
    this.post?.resetHistory();
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type === 'time') {
      const a = command.action;
      if (a.kind === 'step') this.stepRequested = true;
      else if (a.kind === 'snapshot') this.snapshots.push('time.snapshot.manual', this.simTime, this.makeSnapshot());
      else if (a.kind === 'restore') {
        const e = this.snapshots.get(a.id);
        if (!e) return;
        this.applySnapshot(ctx, e.data);
        this.time = { ...this.time, paused: true };
        this.rewoundUntil = this.elapsed + REWIND_NOTICE_SECONDS;
      } else this.time = applyTimeAction(this.time, a);
      return;
    }
    if (command.type === 'edit') {
      if (command.action === 'undo' ? this.board.undo() : this.board.redo()) this.syncClocks(ctx);
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'view':
        if (typeof v === 'string' && (VIEWS as readonly string[]).includes(v) && v !== this.view) {
          this.view = v as ViewMode;
          this.watchTarget = { kind: 'camera' };
          if (this.isFallView || this.view === 'clocks') this.restartFall(false);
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
        // プリセットは時計の配置も決める（時計視点のプリセットだけ既定の 3 個、他は 0 個）
        this.board.reset(params.view === 'clocks' ? DEFAULT_CLOCKS : [], this.simTime);
        this.cameraOnId = null;
        this.watchTarget = { kind: 'camera' };
        this.restartFall();
        this.activateCamera(ctx);
        break;
      }
      case 'watchTarget': {
        const rec = isRecord(v) ? v : null;
        if (rec?.kind === 'clock' && typeof rec.index === 'number') {
          const index = Math.floor(rec.index);
          if (index >= 0 && index < this.clockSpecs.length) this.watchTarget = { kind: 'clock', index };
          return;
        }
        this.watchTarget = { kind: 'camera' };
        return;
      }
      case 'startRadius':
        if (typeof v === 'number' && this.isFallView) {
          this.setStartRadius(v);
          this.restartFall();
        }
        break;
      case 'fallPlay':
        if (typeof v === 'boolean' && !this.singularity) this.time = { ...this.time, paused: !v };
        return;
      case 'fallRestart':
        this.restartFall();
        break;
      case 'clocksRestart':
        // リスタートは配置の編集として記録する（元に戻すで解放時刻が戻る）
        this.board.restart(this.simTime, true);
        this.restartFall();
        break;
      case 'clockAdd':
        if (typeof v === 'string' && (CLOCK_KINDS as readonly string[]).includes(v)) {
          const res = this.board.add(v as ClockKind, this.simTime);
          if (res.ok) this.selectAfterAdd(ctx, res.id);
        }
        return;
      case 'clockAddAt': {
        const at = readPlaceAt(v);
        const kind = isRecord(v) ? v.kind : undefined;
        if (at && typeof kind === 'string' && (CLOCK_KINDS as readonly string[]).includes(kind)) {
          const res = this.board.add(kind as ClockKind, this.simTime, at);
          if (res.ok) this.selectAfterAdd(ctx, res.id);
        }
        return;
      }
      case 'clockCopy':
        if (typeof v === 'number' && Number.isInteger(v)) this.board.copy(v);
        return;
      case 'clockPaste': {
        const res = this.board.paste(this.simTime, readPlaceAt(v) ?? undefined);
        if (res.ok) this.selectAfterAdd(ctx, res.id);
        return;
      }
      case 'clockRemove':
        if (typeof v === 'number' && Number.isInteger(v) && this.board.remove(v)) this.syncClocks(ctx);
        return;
      case 'clockSelect':
        if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < this.clockSpecs.length) this.selectedClock = v;
        return;
      case 'clockKind':
        if (typeof v === 'string' && (CLOCK_KINDS as readonly string[]).includes(v) && this.board.setKind(this.selectedClock, v as ClockKind)) {
          this.syncClocks(ctx);
        }
        return;
      case 'clockRadius':
        if (typeof v === 'number' && this.board.setRadius(this.selectedClock, v)) this.syncClocks(ctx);
        return;
      case 'cameraOn':
        if (typeof v === 'number' && Number.isInteger(v) && v >= -1 && v < this.clockSpecs.length && v !== this.cameraOn) {
          this.cameraOn = v;
          this.cameraOnId = v >= 0 ? this.clockSpecs[v].id : null;
          this.singularity = false;
          this.activateCamera(ctx);
        }
        break;
      case 'distantRadius':
        if (typeof v === 'number') this.distantRadius = clampDistantRadius(v);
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

    // ── 時間（Phase 6 / 6A の共通時間制御, ADR 0013）──
    // 状態はすべて PG 座標時 T で進める。自動の速度は従来どおり（俯瞰・地表は一定倍率、落下は r^{3/2} に比例）。
    // 撮影中（ctx.capture）は壁時計を使わず dt = 1/fps だけで決定的に進め、一時停止・コマ送りは無視する（SPEC §9.2）。
    this.elapsed = ctx.elapsedSeconds;
    this.lastDtReal = dt;
    const tUnit = geometricTimeUnitSeconds(MASS_SOLAR[this.mass]);
    const preFrame = this.isFallView || this.view === 'clocks' ? this.makeSnapshot() : null;
    const prevCamR = vec3Length(this.obsPos);
    const refRate = this.time.reference === 'camera' && this.obsTetrad ? 1 / this.obsTetrad.u[0] : 1;
    let adv: FrameAdvance;
    if (ctx.capture && this.time.mode === 'auto' && (this.view === 'overview' || this.view === 'surface')) {
      // 起点からの絶対計算（フレームごとの加算誤差を溜めない）：T = T₀ + SIM_SPEED·(t − t₀)
      if (!this.captureBase) this.captureBase = { sim: this.simTime, tVideo: ctx.capture.timeSec - dt };
      const next = this.captureBase.sim + SIM_SPEED * (ctx.capture.timeSec - this.captureBase.tVideo);
      adv = { dT: next - this.simTime, limited: false, referenceSecondsPerRealSecond: SIM_SPEED * refRate * tUnit };
    } else {
      const st = ctx.capture ? { ...this.time, paused: false } : this.time;
      adv = advanceForFrame(st, {
        dtReal: dt,
        autoDT: this.autoDT(dt),
        refRate,
        timeUnitSeconds: tUnit,
        stepRequested: this.stepRequested && !ctx.capture,
      });
    }
    this.stepRequested = false;
    this.lastAdvance = adv;
    let simDt = adv.dT;
    if (this.isFallView) {
      simDt = 0;
      if (adv.dT > 0 && !this.singularity) {
        const prevT = this.fall.T;
        this.fall = advanceFreeFallFromRest(this.fall, adv.dT, SINGULARITY_STOP_RADIUS);
        simDt = this.fall.T - prevT;
        // ホバリング側の固有時間：dτ = √(1 − 1/r₀) dT（r 一定なので PG の T = シュワルツシルトの t）
        this.hoverTau += staticClockRate(this.fall.r0) * simDt;
        if (this.fall.r <= SINGULARITY_STOP_RADIUS * (1 + 1e-9)) {
          this.singularity = true;
          if (!ctx.capture) this.time = { ...this.time, paused: true };
        }
      }
    }
    this.simTime += simDt;
    this.playbackRate = dt > 0 ? simDt / dt : 0;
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

    // ── 時計（どの視点でも置ける・見える、ADR 0014）──
    this.updateClocks(ctx, simDt);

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
    } else if (this.view === 'clocks') {
      main = this.clocksCamera(ctx, rig.yaw, rig.pitch, rig.distance);
      this.obsBeta = Number.NaN;
      u.uSurfaceMode.value = 0;
      u.uPlanetEnabled.value = 0;
      this.observers = [main];
    } else {
      // 落下（infall）・分割（split）：動径方向 FALL_DIR 上の観測者。視線は BH 方向を基準に rig.yaw/pitch で回す。
      const fallPos = vec3Scale(FALL_DIR, this.fall.r);
      const fallTetrad = freeFallFromRestTetrad(fallPos, this.fall.r0);
      const cam = this.fallCamera(rig.yaw, rig.pitch, FALL_DIR);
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

    // 観測者の固有時間：俯瞰・地表は dτ = dT / u^T（r 一定の観測者では dT = dt）、落下はサイクロイドの閉形式、
    // 時計に乗ったカメラは時計の固有時間（clocksCamera で設定）
    if (this.isFallView) this.properTime = this.fall.tau;
    else if (this.view !== 'clocks' || this.cameraOn < 0) this.properTime += simDt / main.tetrad.u[0];
    this.obsPos = main.pos;
    this.obsTetrad = main.tetrad;

    // 地平面を越えた瞬間：越える直前（前フレーム）の状態を巻き戻し用に自動保存（ADR 0012 (a)）
    const camR = vec3Length(main.pos);
    const cameraKey = `${this.view}:${this.cameraOn}`;
    if (preFrame && cameraKey === this.prevCameraKey && prevCamR > 1 && camR <= 1 && !ctx.capture) {
      this.snapshots.push('time.snapshot.horizon', preFrame.simTime, preFrame);
    }
    this.prevCameraKey = cameraKey;

    // 無限遠の静止光源（星）に対する周波数比（重力青方偏移＋ドップラー）
    if (this.isFallView || this.view === 'clocks') {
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

  /** 落下・分割・時計視点のカメラ：基準の前方 = BH 方向（−dir）、基準の上 = 円盤の回転軸を視線に直交化したもの */
  private fallCamera(yaw: number, pitch: number, dir: Float64Vec3): { fwd: Float64Vec3; right: Float64Vec3; up: Float64Vec3 } {
    const f0 = vec3Scale(dir, -1);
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

  /** 自動速度で 1 フレームに進める PG 座標時（従来の演出的な再生速度 [ILLUSTRATIVE]） */
  private autoDT(dt: number): number {
    if (this.isFallView) return this.singularity ? 0 : FALL_PLAYBACK * this.fall.r ** 1.5 * dt;
    if (this.view === 'clocks') {
      // カメラが乗っている落下時計、なければ落下中の時計の最小半径に合わせて減速（地平面付近を数秒ずつ見せる）
      let rRef = Infinity;
      const cam = this.cameraOn >= 0 ? this.clockNow[this.cameraOn] : undefined;
      if (cam && this.isFalling(this.clockSpecs[this.cameraOn].kind) && !cam.event.ended) rRef = cam.event.r;
      else {
        this.clockNow.forEach((c, i) => {
          if (this.isFalling(this.clockSpecs[i]?.kind) && !c.event.ended) rRef = Math.min(rRef, c.event.r);
        });
      }
      return (Number.isFinite(rRef) ? FALL_PLAYBACK * Math.max(rRef, 0.3) ** 1.5 : SIM_SPEED) * dt;
    }
    return SIM_SPEED * dt;
  }

  /**
   * 時計の状態（T の関数）、遠方の観測者が見ている放射、ビーコンの uniform。どの視点でも毎フレーム更新する。
   * 時計視点でカメラが乗っている時計は描かない（カメラを包むため）。
   */
  private updateClocks(ctx: EngineContext, simDt: number): void {
    this.syncClocks(ctx);
    const T = this.simTime;
    const rd = this.distantRadius;
    // 時計 i の時刻は解放から T − epoch_i（PG 座標時の平行移動不変性、ADR 0014 §2.3）
    this.clockNow = this.clockLines.map((wl, i) => {
      const local = clockLocalTime(this.clockSpecs[i], T);
      const event = wl.at(local);
      return { event, pos: this.clockPosition(i, event), seen: seenByDistantObserver(wl, rd, local) };
    });
    const ridden = this.view === 'clocks' ? this.cameraOn : -1;
    this.probeTick = nextProbeTick(this.probeTick, simDt, this.lastDtReal);
    writeClockBeacons(this.raytracer!.uniforms, {
      clocks: this.clockSpecs,
      e2: this.clockE2,
      lines: this.clockLines,
      lutSpans: this.clockLutSpan,
      T,
      ridden,
      tick: this.probeTick,
    });
  }

  /** 時計視点のカメラ：乗っている時計、なければ遠方の静止観測者 */
  private clocksCamera(ctx: EngineContext, yaw: number, pitch: number, fovDeg: number): ObserverView {
    const rd = this.distantRadius;
    let main: ObserverView;
    const ride = this.cameraOn >= 0 ? this.clockNow[this.cameraOn] : undefined;
    if (ride) {
      const tetrad = this.clockTetrad(this.cameraOn, ride.event, ride.pos);
      main = { pos: ride.pos, tetrad, ...this.fallCamera(yaw, pitch, vec3Normalize(ride.pos)), fovDeg };
      this.properTime = ride.event.tau;
      if (ride.event.ended && !this.singularity) {
        this.singularity = true;
        if (!ctx.capture) this.time = { ...this.time, paused: true };
      }
    } else {
      const pos = vec3Scale(FALL_DIR, rd);
      main = { pos, tetrad: staticTetrad(pos), ...this.fallCamera(yaw, pitch, FALL_DIR), fovDeg };
      this.singularity = false;
    }
    return main;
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

  /**
   * 画面上の点の解釈（ADR 0014 §2.2）。どの視点でも、描画と同じ光線（観測者の位置・テトラッド・視線）を CPU でたどり、
   * 時計（放射時刻での位置。時計視点でカメラを乗せた時計は描かないので除く）か置く面（赤道面）の実際の点を返す。
   * 画面分割は左右どちらの視点の点かを描画と同じ境界で決める。地表視点で地面に向いた点は置けない（地形の起伏は無視し、
   * 見かけの地平線 −uHorizonDip より下を地面とする [APPROXIMATION]）。惑星による遮蔽は考えない（惑星は小さい）。
   */
  pick(ndcX: number, ndcY: number): PickInfo | null {
    const vp = splitViewportNdc(ndcX, this.observers.length === 2 ? this.pickSplitFrac : null);
    const obs = this.observers[vp.index];
    if (!obs) return null;
    const aspect = this.pickAspects[vp.index] ?? this.pickAspects[0] ?? 1;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(obs.fovDeg) / 2);
    const x = vp.ndcX * tanHalf * aspect;
    const y = ndcY * tanHalf;
    const d = vec3Normalize([
      obs.fwd[0] + x * obs.right[0] + y * obs.up[0],
      obs.fwd[1] + x * obs.right[1] + y * obs.up[1],
      obs.fwd[2] + x * obs.right[2] + y * obs.up[2],
    ]);
    if (this.view === 'surface' && this.raytracer) {
      const u = this.raytracer.uniforms;
      const up = u.uLocalUp.value as THREE.Vector3;
      const elev = Math.asin(Math.min(1, Math.max(-1, d[0] * up.x + d[1] * up.y + d[2] * up.z)));
      if (elev < -(u.uHorizonDip.value as number)) return { target: null, point: null, normal: null, reasonKey: 'bhShowcase.pick.ground' };
    }
    const ridden = this.view === 'clocks' ? this.cameraOn : -1;
    const T = this.simTime;
    const targets: PickTarget[] = [];
    this.clockSpecs.forEach((c, i) => {
      if (i === ridden || !this.clockLines[i]) return;
      const wl = this.clockLines[i];
      const local = clockLocalTime(c, T);
      targets.push({ id: i, radius: PROBE_DISPLAY_RADIUS, centerAt: (tBack) => this.clockPosition(i, wl.at(local - tBack)) });
    });
    const r = vec3Length(obs.pos);
    const hit = pickAlongPgRay(obs.pos, obs.tetrad, d, {
      targets,
      planeNormal: PLACE_PLANE_NORMAL,
      toleranceAngle: PICK_TOLERANCE_PX * this.pixelAngle,
      escapeRadius: Math.max(1.8 * r, 120),
      maxSteps: 20_000,
    });
    const n = PLACE_PLANE_NORMAL;
    switch (hit.kind) {
      case 'target':
        return { target: { kind: 'clock', index: hit.id }, point: null, normal: null };
      case 'plane':
        return { target: null, point: [hit.point[0], hit.point[1], hit.point[2]], normal: [n[0], n[1], n[2]] };
      case 'captured':
        return { target: null, point: null, normal: null, reasonKey: 'bhShowcase.pick.shadow' };
      default:
        return { target: null, point: null, normal: null, reasonKey: 'bhShowcase.pick.noPlane' };
    }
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
      this.pickAspects = [half / Math.max(H, 1), (W - half) / Math.max(H, 1)];
      this.pickSplitFrac = half / Math.max(W, 1);
      this.applyObserver(this.observers[0], half / Math.max(H, 1), H);
      rt.renderViewport(ctx.renderer, post.sceneTarget, 0, 0, half, H);
      this.applyObserver(this.observers[1], (W - half) / Math.max(H, 1), H);
      rt.renderViewport(ctx.renderer, post.sceneTarget, half, 0, W - half, H);
    } else {
      jitter.copy(j);
      this.pickAspects = [ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1)];
      this.pickSplitFrac = null;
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
    this.realtimeBackup = { snap: this.makeSnapshot(), time: { ...this.time } };
    // 決定的な起点：座標時 T = 0（惑星の公転位相 = PLANET_PHASE0）、固有時間 0、落下・時計は解放し直す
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
      this.applySnapshot(null, b.snap);
      this.time = b.time;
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
    } else if (this.view === 'clocks') {
      push('coordTimePg', v.clocksCoordTimeS);
      push('properTime', v.properTimeS);
      push('radius', v.cameraRadiusRs);
      push('clockRate', v.cameraClockRate);
      if (v.seenDistantTauS !== undefined) push('seenDistantTau', v.seenDistantTauS);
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
      : this.view === 'clocks'
        ? this.clocksTelemetry(massSolar, rsKm, tUnit)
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
        fallPlaying: !this.time.paused,
        singularity: (this.isFallView || this.view === 'clocks') && this.singularity,
        insideHorizon: (this.isFallView || this.view === 'clocks') && r <= 1,
        ...this.clocksState(tUnit),
        ...this.watchState(tUnit),
      },
      time: this.timeTelemetry(tUnit),
      edit: { canUndo: this.board.canUndo, canRedo: this.board.canRedo, canPaste: this.board.canPaste },
    };
  }

  private timeTelemetry(tUnit: number): TimeTelemetry {
    let cam: string;
    if (this.view === 'overview') cam = 'static';
    else if (this.view === 'surface') cam = 'orbiting';
    else if (this.view === 'clocks') cam = this.cameraOn >= 0 ? (this.clockSpecs[this.cameraOn]?.kind ?? 'distant') : 'distant';
    else cam = 'freeFall';
    return {
      paused: this.time.paused,
      mode: this.time.mode,
      log10Rate: this.time.log10Rate,
      reference: this.time.reference,
      references: ['distant', 'camera'],
      referenceSecondsPerRealSecond: this.lastAdvance.referenceSecondsPerRealSecond,
      limited: this.lastAdvance.limited,
      referenceClockRate: this.time.reference === 'camera' && this.obsTetrad ? 1 / this.obsTetrad.u[0] : 1,
      cameraClockKey: `bhShowcase.cameraClock.${cam}`,
      rewind: true,
      snapshots: this.snapshots.list().map((e) => ({ id: e.id, labelKey: e.labelKey, simTimeS: e.simTime * tUnit })),
      rewound: this.elapsed < this.rewoundUntil,
    };
  }

  /** 時計表（UI）用の状態。時間は秒（選択した質量で換算）、時計の時刻 T は R_s/c（時空図用） */
  private clocksState(tUnit: number): Record<string, TelemetryValue> {
    const st: Record<string, TelemetryValue> = {
      clocksCount: this.clockSpecs.length,
      cameraOn: this.cameraOn,
      selectedClock: this.selectedClock,
      distantRadius: this.distantRadius,
      clocksT: this.clockT,
      placeNx: PLACE_PLANE_NORMAL[0],
      placeNy: PLACE_PLANE_NORMAL[1],
      placeNz: PLACE_PLANE_NORMAL[2],
      // 遠方の観測者の方向（配置図の矢印。赤道面へ射影）
      distantDirX: FALL_DIR[0],
      distantDirZ: FALL_DIR[2],
      tUnitS: tUnit,
      clockTickS: this.probeTick * tUnit,
    };
    Object.assign(st, clockRowsState(this.clockSpecs, this.clockNow, this.board.state.origin, tUnit));
    return st;
  }

  /** デュアル懐中時計 HUD 用の統一テレメトリ */
  private watchState(tUnit: number): Record<string, TelemetryValue> {
    if (this.watchTarget.kind === 'clock') {
      const idx = this.watchTarget.index;
      const ride = this.clockNow[idx];
      const spec = this.clockSpecs[idx];
      const wl = this.clockLines[idx];
      if (ride && spec && wl) {
        const localT = Math.min(clockLocalTime(spec, this.simTime), wl.endT);
        const coordS = localT * tUnit;
        const localTauS = ride.event.tau * tUnit;
        const rate = 1 / ride.event.uT;
        const uR = ride.event.ended ? 0 : ride.event.uR;
        const inf = seenDistantFromInfinity(localT, ride.event.r, spec.radius, ride.event.uT, uR);
        return {
          watchCoordS: coordS,
          watchLocalTauS: localTauS,
          watchLagS: localTauS - coordS,
          watchRate: rate,
          watchRateMinus1: rate - 1,
          watchSeenDistantS: inf.elapsedDistant * tUnit,
          watchSeenDistantRate: ride.event.ended ? Number.NaN : inf.freqRatio,
          watchMode: spec.kind,
          watchInsideHorizon: ride.event.r <= 1,
          watchRadiusRs: ride.event.r,
          watchStrong: true,
          watchScaleS: Math.abs(this.clockT * tUnit),
          watchTargetKind: 'clock',
          watchTargetId: idx,
        };
      }
      this.watchTarget = { kind: 'camera' };
    }
    if (this.view === 'clocks') {
      const ride = this.cameraOn >= 0 ? this.clockNow[this.cameraOn] : undefined;
      const spec = this.cameraOn >= 0 ? this.clockSpecs[this.cameraOn] : undefined;
      const wl = this.cameraOn >= 0 ? this.clockLines[this.cameraOn] : undefined;
      if (ride && spec && wl) {
        const localT = Math.min(clockLocalTime(spec, this.simTime), wl.endT);
        const coordS = localT * tUnit;
        const localTauS = ride.event.tau * tUnit;
        const rate = 1 / ride.event.uT;
        const uR = ride.event.ended ? 0 : ride.event.uR;
        const inf = seenDistantFromInfinity(localT, ride.event.r, spec.radius, ride.event.uT, uR);
        return {
          watchCoordS: coordS,
          watchLocalTauS: localTauS,
          watchLagS: localTauS - coordS,
          watchRate: rate,
          watchRateMinus1: rate - 1,
          watchSeenDistantS: inf.elapsedDistant * tUnit,
          watchSeenDistantRate: ride.event.ended ? Number.NaN : inf.freqRatio,
          watchMode: spec.kind,
          watchInsideHorizon: ride.event.r <= 1,
          watchRadiusRs: ride.event.r,
          watchStrong: true,
          watchScaleS: Math.abs(this.clockT * tUnit),
          watchTargetKind: 'camera',
          watchTargetId: -1,
        };
      }
      const coordS = this.clockT * tUnit;
      const rate = staticClockRate(this.distantRadius);
      const localTauS = coordS * rate;
      return {
        watchCoordS: coordS,
        watchLocalTauS: localTauS,
        watchLagS: localTauS - coordS,
        watchRate: rate,
        watchRateMinus1: rate - 1,
        watchSeenDistantS: coordS,
        watchSeenDistantRate: 1 / rate,
        watchMode: 'hover',
        watchInsideHorizon: false,
        watchRadiusRs: this.distantRadius,
        watchStrong: true,
        watchScaleS: Math.abs(coordS),
        watchTargetKind: 'camera',
        watchTargetId: -1,
      };
    }
    if (this.isFallView) {
      const coordS = this.fall.T * tUnit;
      const localTauS = this.fall.tau * tUnit;
      const uT = this.obsTetrad ? this.obsTetrad.u[0] : Number.NaN;
      const rate = Number.isFinite(uT) && uT > 0 ? 1 / uT : Number.NaN;
      const uR = this.singularity ? 0 : -Math.sqrt(Math.max(0, 1 / this.fall.r - 1 / this.fall.r0));
      const inf = Number.isFinite(uT) ? seenDistantFromInfinity(this.fall.T, this.fall.r, this.fall.r0, uT, uR) : null;
      return {
        watchCoordS: coordS,
        watchLocalTauS: localTauS,
        watchLagS: localTauS - coordS,
        watchRate: rate,
        watchRateMinus1: Number.isFinite(rate) ? rate - 1 : Number.NaN,
        watchSeenDistantS: inf ? inf.elapsedDistant * tUnit : Number.NaN,
        watchSeenDistantRate: inf && !this.singularity ? inf.freqRatio : Number.NaN,
        watchMode: 'fall',
        watchInsideHorizon: this.fall.r <= 1,
        watchRadiusRs: this.fall.r,
        watchStrong: true,
        watchScaleS: Math.abs(coordS),
        watchTargetKind: 'camera',
        watchTargetId: -1,
      };
    }
    const r = vec3Length(this.obsPos);
    const coordS = this.simTime * tUnit;
    const localTauS = this.properTime * tUnit;
    const uT = this.obsTetrad ? this.obsTetrad.u[0] : Number.NaN;
    const rate = Number.isFinite(uT) && uT > 0 ? 1 / uT : Number.NaN;
    return {
      watchCoordS: coordS,
      watchLocalTauS: localTauS,
      watchLagS: localTauS - coordS,
      watchRate: rate,
      watchRateMinus1: Number.isFinite(rate) ? rate - 1 : Number.NaN,
      watchSeenDistantS: coordS,
      watchSeenDistantRate: uT,
      watchMode: this.view === 'overview' ? 'hover' : 'surface',
      watchInsideHorizon: false,
      watchRadiusRs: r,
      watchStrong: true,
      watchScaleS: Math.abs(coordS),
      watchTargetKind: 'camera',
      watchTargetId: -1,
    };
  }

  /** 時計視点（Phase 6 / 6A）：カメラの観測者の値と、カメラから見た遠方の時計 */
  private clocksTelemetry(massSolar: number, rsKm: number, tUnit: number): Record<string, TelemetryValue> {
    const r = vec3Length(this.obsPos);
    const values: Record<string, TelemetryValue> = {
      observerKind: this.cameraOn >= 0 ? `clock_${this.clockSpecs[this.cameraOn]?.kind}` : 'distant',
      blackHoleMassSolar: massSolar,
      schwarzschildRadiusKm: rsKm,
      clocksCoordTimeS: this.clockT * tUnit,
      cameraRadiusRs: r,
      cameraRadiusKm: r * rsKm,
      cameraClockRate: this.obsTetrad ? 1 / this.obsTetrad.u[0] : Number.NaN,
      properTimeS: this.properTime * tUnit,
      distantRadiusRs: this.distantRadius,
    };
    const ride = this.cameraOn >= 0 ? this.clockNow[this.cameraOn] : undefined;
    if (ride) {
      // 遠方の時計の時刻の起点は最後のリスタート（origin）。乗っている時計の世界線は自分の解放時刻 epoch が起点なので、
      // 特異点までに見える最終時刻は (epoch − origin) だけずらす（遠方の静止時計の固有時間は √(1 − 1/r_d) dT）
      const view = distantClockSeenBy(ride.event, this.clockT, this.distantRadius);
      values.seenDistantTauS = view.tauDistant * tUnit;
      values.seenDistantRatio = view.freqRatio;
      const fin = distantClockFinalSeen(this.clockLines[this.cameraOn], this.distantRadius);
      const shift = staticClockRate(this.distantRadius) * (this.clockSpecs[this.cameraOn].epoch - this.board.state.origin);
      if (fin) values.finalDistantTauS = (fin.tauDistant + shift) * tUnit;
      values.tidalAccel2m = tidalGradientToSI(radialTidalAccelerationPerLength(Math.max(r, SINGULARITY_STOP_RADIUS)), massSolar) * 2;
    }
    values.gForward = this.gForward ?? '@bhShowcase.noSkyLight';
    values.timeScale = this.playbackRate * tUnit;
    values.clockTickS = this.probeTick * tUnit;
    return values;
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
    values.timeScale = this.playbackRate * tUnit;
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
    this.probeLut?.dispose();
    this.probeLut = null;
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
    // 時計はどの視点にも置ける（ADR 0014）。時計があるときだけ時計の項目を出す
    const hasClocks = this.clockSpecs.length > 0;
    if (hasClocks) {
      list.push({ elementKey: 'badges.clockWorldlines', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.clockSignals', badge: 'ESTABLISHED' });
      list.push({ elementKey: 'badges.beaconEmission', badge: 'ESTABLISHED' });
    }
    if (this.view === 'clocks') {
      list.push({ elementKey: 'badges.simultaneityConvention', badge: 'ESTABLISHED' });
      if (this.cameraOn >= 0) list.push({ elementKey: 'badges.horizonPenetration', badge: 'ESTABLISHED' });
    }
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
    if (this.isFallView || (this.view === 'clocks' && this.cameraOn >= 0)) {
      list.push({ elementKey: 'badges.pastHorizonDark', badge: 'APPROXIMATION' });
    }
    list.push({ elementKey: 'badges.milkyWay', badge: 'ILLUSTRATIVE' });
    list.push({ elementKey: 'badges.proceduralStars', badge: 'ILLUSTRATIVE' });
    if (this.view === 'surface') {
      list.push({ elementKey: 'badges.surfaceSky', badge: 'APPROXIMATION' });
      list.push({ elementKey: 'badges.planetAtmosphere', badge: 'ILLUSTRATIVE' });
    } else if (this.view !== 'clocks') {
      list.push({ elementKey: 'badges.planetExaggerated', badge: 'ILLUSTRATIVE' });
    }
    if (hasClocks) list.push({ elementKey: 'badges.beaconExaggerated', badge: 'ILLUSTRATIVE' });
    if (this.time.mode === 'auto' && (this.isFallView || this.view === 'clocks')) {
      list.push({ elementKey: 'badges.fallPlaybackRate', badge: 'ILLUSTRATIVE' });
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
    } else if (this.view === 'surface') {
      // 地表視点：rig.yaw / pitch = 視線の方位角・仰角、rig.distance = 視野角 [deg]
      rig.target = vec3(0, 0, 0);
      rig.setLimits(20, 100);
      rig.distance = 72;
      rig.yaw = 0;
      rig.pitch = THREE.MathUtils.degToRad(90 - THREE.MathUtils.radToDeg(SURFACE_ANGLE)) - 0.1;
    } else if (this.view === 'clocks') {
      // 時計視点：rig.yaw / pitch = BH 方向を基準にした視線の回転、rig.distance = 視野角 [deg]
      rig.target = vec3(0, 0, 0);
      rig.setLimits(4, 120);
      rig.distance = this.cameraOn >= 0 ? CLOCKS_RIDE_FOV : CLOCKS_DISTANT_FOV;
      rig.yaw = 0;
      rig.pitch = 0;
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
