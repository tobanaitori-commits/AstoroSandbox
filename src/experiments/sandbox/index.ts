import type { PlanetRegime } from '../../physics/planetClimate';
import { streamFallbackRate, streamPositions } from '../../world/tdeStream';
import { GwChirpAudio } from '../../audio/gwChirpAudio';
import { BH_MERGE_SEPARATION_GM, circularStrain, petersMergeTime } from '../../physics/bhMerger';
import { choosePrimaries, orbitPolyline } from '../../physics/orbitPath';
import { CLOUD_AMOUNT_DEFAULT, standSiteBody } from '../../render/rocky/cloudAmount';
import { DEFAULT_STAND_SITE, clampStandSite, type StandSite, LANDSCAPES, landscapeIndex, withLandscape, type Landscape } from '../../world/standSite';
import { DEFAULT_OVERLAY, SkyOverlay, type OverlayFrame, type OverlayOptions } from '../../render/sandbox/skyOverlay';
import { translate, type Language } from '../../i18n';
import { displayBodyName } from '../../i18n/bodyNames';
import { orbitUp } from '../../core/cameraRig';
import { dragRotateScale, panTarget, zoomAboutCursor } from '../../core/cameraZoom';
import * as THREE from 'three';
import type { CameraKeyframe } from '../../core/cameraPath';
import type { Float64Vec3 } from '../../core/floatingOrigin';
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
  type DragModifiers,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PickInfo,
  type PresetConfig,
  type TelemetryFrame,
  type TelemetryValue,
  type TimeTelemetry,
} from '../../core/types';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { offlineFrameSeed, offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { skyCatalogUniforms } from '../../render/raytracer/skyCatalogGpu';
import { DESCENT_HANDOFF_M, DESCENT_NADIR_PITCH, descentPose, landingPose, orbitAnglesOf, raySphereHit, standLookBasis, yawFromScreenUp, type OrbitPose } from '../../world/landing';
import { pointInFront, selectSkyBodies, skyBodyLook, skyBodyMinRad, skyPointFlux } from '../../render/sandbox/skyBodies';
import type { CloseSkyBody } from '../../render/sandbox/closeView';
import { galacticFromSandbox } from '../../physics/starCatalog';
import {
  cameraObserver,
  chooseExactBody,
  exactKindOf,
  kerrCameraObserver,
  toRaytracerUnits,
  type CameraObserverKind,
} from '../../render/sandbox/exactRouting';
import { ExactView, skyCubeSize, type ExactBody } from '../../render/sandbox/exactView';
import { BEAM_HALF_ANGLE } from '../compact-objects/params';
import { PRECESSION_RADIUS } from '../kerr-bh/params';
import { lenseThirringPrecessionRate } from '../../physics/kerr';
import { compactness, equatorialSurfaceSpeed, pulsarBeamFlux } from '../../physics/neutronStar';
import { formatGridValue, gridRings } from '../../render/sandbox/distanceGrid';
import { altAzOf, formatDec, formatRa, raDecOf, sandboxDirFromRaDec, slewStep, SLEW_RATE } from '../../world/pointing';
import { gotoFixedName, gotoFixedTarget, gotoTargetKey, parseGotoTarget, type GotoTarget } from '../../world/gotoTargets';
import { ORBIT_CAPACITY, SandboxScene, type SandboxRenderBody } from '../../render/sandbox/sandboxScene';
import { MAX_COMETS, type CometRenderInput } from '../../render/sandbox/cometLayer';
import { Fireball, SUN_IRRADIANCE_W_M2 } from '../../physics/fireball';
import { METEOR_MAX, MeteorField, SPORADIC_CONE_RAD, SPORADIC_ZHR, type MeteorDraw, type MeteorSource } from '../../render/sandbox/meteorView';
import { GM_SUN_KM3_S2, METEOR_STREAMS, entrySpeed, fromSandbox, streamEncounter, toSandbox, zenithAttraction } from '../../physics/meteorShower';
import { GAUSS_K, ION_SCALE_KM, cometModel, type CometModel } from '../../physics/cometTail';
import { tailView } from '../../physics/tailPerspective';
import { RIBBON_START_KM, RIBBON_TAU_S, flareObserverDir, flareSiteFrame, flareState, ribbonHalfLengthKm, ribbonSpeedKmS, type FlareState } from '../../physics/solarFlare';
import type { SunFlareRender } from '../../render/sun/sunScene';
import { CME_RANGES, C_KM_S, flareClass, radioBlackoutScale, stormAt, stormScale, stormTimeline, type CmeSpec, type StormTimeline } from '../../physics/spaceWeather';
import { KP_RANGE, auroraSightAtMidnight, bodyVector, magLatDeg, ovalBoundsDeg } from '../../physics/aurora';
import { FWHM_PER_SIGMA, clampTelescope, defaultTelescope, telescopeView, type TelescopeSetup, type TelescopeView } from '../../physics/telescope';
import { airyRings, scopePsfPost, seeingJitter, spiderSpikes, tiltSigmaArcsec, tiltTimeS } from '../../physics/telescopePsf';
import { AU_KM } from '../../physics/cometImpact';
import { entrySummary } from '../../physics/atmosphericEntry';
import { BODY_CLASSES, defaultSpec, type BodyClass, type BodySpec, type NewBodySpec } from '../../world/bodies';
import { METEOR_BOOST_MAX, VIEW_FOV_RANGE, parseEpoch, parseScene, serializeScene, type SceneDisplay, type SceneImpact, type SceneDoc, type Vec3 } from '../../world/scene';
import { SOLAR_GROUP_KEYS, solarSystemScene, type SolarGroups } from '../../world/solarSystem';
import { decodeSceneCode, encodeSceneCode, parseSceneText } from '../../world/sceneCode';
import {
  advanceObserver,
  observerAutoRate,
  observerLookBasis,
  observerPose,
  parseObserver,
  splitHoverPose,
  surfaceLookBasis,
  surfacePose,
  startObserver,
  type ObserverBodyKind,
  type ObserverPose,
  type ObserverRuntime,
  type SceneObserver,
} from '../../world/observer';
import { buildClockSet, clockRowsState, clocksAutoRate, clocksNow, type ClockNow, type ClockSet, type SceneClock } from '../../world/sceneClocks';
import { nextProbeTick } from '../../render/raytracer/clockBeacons';
import { CloseView } from '../../render/sandbox/closeView';
import { chooseCloseBody, closeKindOf, closeViewParams, rockyEyeHeight, rockyStandPose, siteFromDirection, spinAxisOf, planetMapOf, standKindOf, sunCloseBand, sunCloseMode, type PlanetLight, type PlanetMap } from '../../render/sandbox/closeRouting';
import { aberrationCameraForward, lightTimePosition } from '../../core/retardedTime';
import { ATMOSPHERE_STEPS } from '../../render/atmosphere/atmosphereGlsl';
import { eclipseOccluders, eclipseVisibility } from '../../physics/eclipse';
import { DEFAULT_PROBE_STD_MAG, SATELLITE_STD_MAG, absoluteMagnitude, hgPhase, lambertPhase, reflectedMagnitude, satelliteMagnitude, type PhaseLaw } from '../../physics/apparentMagnitude';
import { EYE_HEIGHT } from '../../render/sun/sunLayout';
import {
  BAND_EXPOSURE as SUN_BAND_EXPOSURE,
  OFFLINE_QUALITY as SUN_OFFLINE_QUALITY,
  QUALITY as SUN_QUALITY,
  ROTATION_RATE as SUN_ROTATION_RATE,
  WALK_MAX_STEPS,
  WALK_STEPS_PER_SEC,
} from '../sun-showcase/params';
import { SUN_DIR } from '../../render/compact/compactScene';
import { AU, C, KM, KM_PER_S_PER_UNIT, R_SUN_M, T0_SECONDS, YEAR, schwarzschildRadius } from '../../world/units';
import { STRONG_FIELD_COMPACTNESS, World, type PlaceIssue, type PlaceMotion, type WorldSnapshot } from '../../world/world';
import {
  AUTO_SECONDS_PER_DYNAMICAL_TIME,
  DEFAULT_SANDBOX_PRESET_ID,
  PLACE_PLANES,
  PLANE_NORMAL,
  isSandboxPresetId,
  sandboxPresetScene,
  SOLAR_SYSTEM_PRESET_EXTRA,
  type PlacePlane,
  type SandboxPresetId,
  DEFAULT_SCENE_CAMERA,
  sceneCamera,
} from './params';
import { DragSession } from './drag';

/**
 * Phase 6 / Milestone 6B：サンドボックス（ADR 0016）。BH・恒星・中性子星・白色矮星・惑星・時計を 1 つの世界に自由に置く。
 *
 * 単位系・座標系：太陽単位（src/world/units.ts：長さ R☉、質量 M☉、時間 t₀ = √(R☉³/GM☉) ≈ 1593 s、G = 1、c ≈ 686.4）。
 * 慣性系のデカルト座標（y が上）。重力・時計・接触は src/world/world.ts、描画は src/render/sandbox/ の冒頭を参照。
 *
 * 時間：共通の時間制御（ADR 0013）。座標時 t で進める。自動の速さは「いちばん短い力学的な時間が画面で 20 秒」。
 * 接触したら止める（接触の物理は未計算。元に戻す・巻き戻しで続ける）。
 *
 * UI コマンド（type 'experiment'）：preset, add, addAuto, select, focus, remove, copy, paste, update（name を含む）, circular, onePN,
 *   exaggerate, plane, loadScene（シーン JSON の文字列）
 *
 * ドラッグ（ADR 0017 §2.2）：選んだ天体を、置く面に平行な面の上で動かす（Shift で 1 軸、Ctrl で格子の 1/4 に吸い付く）。
 * 速度は変えない。ドラッグの間は時間を進めず、カメラの注視点も止める。1 回のドラッグは 1 回の「元に戻す」。
 *
 * 撮影モード（ADR 0018）：撮影を始めた時点の状態から決定的時刻 t = k / fps で進め、終わったら撮影前の状態へ戻す。
 * 撮影の映像には選択の ◆ と置く面の格子を描かない。
 *
 * 描画の振り分け（ADR 0021、6C-1）：カメラが BH に近い（d ≤ 1000 r_s）ときは、その BH を PG レイトレーサーで厳密に描き、
 * 他の天体と空はカメラの位置からの全天キューブマップ（ラスタ）にしてレイトレーサーの空にする。カメラは静止した観測者
 * （1.05 r_s より内側は雨滴の観測者）。
 */

const FOV_DEG = DEFAULT_SCENE_CAMERA.fovDeg;
/** 望遠鏡の視野の円の半径（画面の縦の半分 = 1） */
const SCOPE_CIRCLE = 0.96;
/** 光球に立つときの露出の倍率（ADR 0055 追記） */
const PHOTOSPHERE_STAND_EXPOSURE = 1.5;
const NEAR = 1e-3;
const FAR = 1e5;
/** カメラの距離の範囲 [R☉]（中性子星の近く 〜 数千 au） */
const DISTANCE_LIMITS = { min: 2e-6, max: 1e8 };
/** 1 回目のダブルクリックで寄る距離（半径の何倍か、ADR 0035） */
const LANDING_ZOOM_RADII = 3;
const TRAIL_POINTS = 1024;
/** 軌跡の点の間隔：いちばん短い力学的な時間のこの割合 */
const TRAIL_SAMPLE_FRACTION = 1 / 240;
/** 重力のある組がないときの自動の速さ [t₀/実秒]（1 日/秒） */
const IDLE_AUTO_RATE = 86400 / T0_SECONDS;
/** 近接描画の露出（compact-objects の BAND_EXPOSURE と同じ値、ADR 0024 §2.4） */
const CLOSE_BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 0.9, 'h-alpha': 1.0, uv: 1.0, xray: 1.0, ir: 0.95 };
const REWIND_NOTICE_SECONDS = 2.5;
/** フレアを描く時間（始まりから）[s]。Hα のループが消えるまで（ADR 0049） */
const FLARE_SHOW_S = 6 * 3600;
/** ループのアーケードの明るさの係数 [ILLUSTRATIVE] */
const FLARE_ARCADE_GAIN = 0.3;
/** フレアを見る地点：中性線に垂直な向きから回す角 [rad]（アーケードを斜めから見渡す） */
const FLARE_VIEW_BETA = 0.75;
/** 画面で天体を選べる最小の半径 [px] */
const PICK_MIN_PX = 9;
/** 格子の目盛り（注視距離に対する割合）と、吸い付きの目盛り（格子の目盛りに対する割合） */
const GRID_STEP_FRACTION = 0.2;
const SNAP_FRACTION = 0.25;
/** 撮影の横帯の行数（nbody-lab と同じ。Windows TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;

/** 撮影の前のリアルタイムの状態（ADR 0018 §2.2） */
/** 巻き戻しの状態：世界と観測者（ADR 0022 §2.3） */
interface SandboxSnapshot {
  world: WorldSnapshot;
  obs: ObserverRuntime | null;
}

interface RealtimeBackup {
  world: WorldSnapshot;
  obs: ObserverRuntime | null;
  contact: World['contact'];
  time: TimeControlState;
  lastAdvance: FrameAdvance;
  compactness: number;
  trails: Map<number, number[]>;
  trailClock: number;
  trailsCurrent: boolean;
  selectedId: number | null;
  focusId: number | null;
  center: Float64Vec3;
}

const len = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);

class SandboxExperiment implements ExperimentModule {
  readonly id = 'sandbox';
  readonly titleKey = 'experiments.sandbox.title';
  badges: BadgeEntry[] = [];
  readonly unitSystem = {
    lengthUnit: 'R_sun' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: 695700,
    descriptionKey: 'experiments.sandbox.units',
  };

  private readonly world = new World();
  private preset: SandboxPresetId | null = DEFAULT_SANDBOX_PRESET_ID;
  private time: TimeControlState = { ...DEFAULT_TIME_CONTROL };
  private readonly snapshots = new SnapshotRing<SandboxSnapshot>(12);
  private startSnapshotId: number | null = null;
  private stepRequested = false;
  private lastAdvance: FrameAdvance = { dT: 0, limited: false, referenceSecondsPerRealSecond: 0 };
  private elapsed = 0;
  private rewoundUntil = -1;
  private compactness = 0;

  private selectedId: number | null = null;
  private focusId: number | null = null;
  /** 天体を追わないときの注視点 */
  private center: Float64Vec3 = [0, 0, 0];
  private viewDistance: number = DEFAULT_SCENE_CAMERA.distance;
  /** 開いたときの視点の向き [deg] と縦の視野角（シーンの view、ADR 0021 §6） */
  private viewYawDeg: number = DEFAULT_SCENE_CAMERA.yawDeg;
  private viewElevationDeg: number = DEFAULT_SCENE_CAMERA.elevationDeg;
  private fovDeg: number = FOV_DEG;
  /** 今の視点の向き（シーンへ書き出す用。step で rig から写す） */
  private camYaw = 0;
  private camPitch = 0;
  private exaggerate = true;
  /** 表示（シーンの display、ADR 0021 §7） */
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private grid = false;
  private plane: PlacePlane = 'xz';
  private clipboard: NewBodySpec | null = null;
  /** ドラッグ中（ADR 0017 §2.2） */
  private drag: { session: DragSession; id: number; key: string; timeMs: number; target: Float64Vec3 } | null = null;
  private dragSerial = 0;
  /** 読み込みに失敗したシーン JSON（知らせの表示用） */
  private sceneError = false;
  /** 円軌道の近似で始めたプリセット（太陽系の内側）を開いた（バッジ用） */
  private circularApprox = false;

  private readonly trails = new Map<number, number[]>();
  private trailClock = 0;
  private trailVersion = -1;

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: SandboxScene | null = null;
  /** 厳密に描く BH（ADR 0021）。null ならラスタだけ */
  private exact: ExactView | null = null;
  /** 近接描画（白色矮星・褐色矮星・ガス惑星、ADR 0024）。closeId は描く天体 */
  private close: CloseView | null = null;
  private closeId: number | null = null;
  /** 白色矮星の近接描画に地球の大きさを重ねる（display.earthCompare） */
  private earthCompare = false;
  /** 近接描画の表面の演出の時計 [s]（compact-objects と同じく step の dt を足す。撮影でも決定的） */
  private closeClock = 0;
  /** 太陽の近接描画（ADR 0025）：黒点・コロナ・断面・探針の半径 r/R・光子の酔歩を始めた時計・光球に立つ恒星 */
  private spots = true;
  private corona = true;
  private starInterior = false;
  private probeRadius = 0.5;
  /** 岩石惑星の雲の量（0〜1、既定 0.5 = 気候のまま） */
  private cloudAmount = CLOUD_AMOUNT_DEFAULT;
  /** 流星（ADR 0030）：作った流星のとっておき、数の倍率（1 が実際の数）、いまの流星群（テレメトリ） */
  private meteorField = new MeteorField();
  private meteorBoost = 1;
  private meteorInfo = '';
  /** 小惑星の大気突入の場面（ADR 0039）と、その軌跡の計算のとっておき */
  private impact: SceneImpact | null = null;
  /** シーンの時刻 0 の日時 [ms、UTC]（日時を指定した太陽系、ADR 0040）。なければ null */
  private epochMs: number | null = null;
  /** 日時を指定した太陽系に入れる天体の組（ADR 0042、既定はすべて） */
  private solarGroups: SolarGroups = {};
  private fireball: { key: string; fb: Fireball } | null = null;
  /** 時間を過去へ進める（ADR 0033、World.advance の dt < 0） */
  private reverse = false;
  /** 空の重ね描き（方位・経緯線・名前、ADR 0033） */
  private overlay: SkyOverlay | null = null;
  private overlayOpts: OverlayOptions = { ...DEFAULT_OVERLAY };
  /** 自動導入（ADR 0056）：目標・状態・最後に自分で合わせた視線（手で動かしたら止める） */
  private gotoTarget: GotoTarget | null = null;
  /** 一覧で隠した天体（描かない・名前を出さない・選べない。重力の計算は続ける。シーンには残さない） */
  private hidden = new Set<number>();
  /** カーソルの下の天体（一覧・画面）：輪の印と明るい軌道で強調 */
  private hoverId: number | null = null;
  private gotoState: 'slewing' | 'tracking' | 'below' | null = null;
  private gotoLastSet: { yaw: number; pitch: number } | null = null;
  /** 地表に立つ地点の東・北・上（重ね描きの方位と地平座標の線） */
  private standLocal: { east: readonly number[]; north: readonly number[]; up: readonly number[] } | null = null;
  /** 地表に立つ地点（ADR 0033） */
  private site: StandSite = { ...DEFAULT_STAND_SITE };
  private walkStart = 0;
  private standOn: number | null = null;
  /** 天体に降りるアニメーション（ADR 0035）：降りる天体・経過時間 [s]・始めのカメラ */
  private landing: { id: number; t: number; from: OrbitPose; to: OrbitPose | null } | null = null;
  /** 最後に pick した光線（ダブルクリックした地表の点を求める、ADR 0035） */
  private lastPickRay: { origin: Float64Vec3; dir: Vec3 } | null = null;
  private exactId: number | null = null;
  private exactKind: CameraObserverKind | null = null;
  /** シーンの観測者（ADR 0022）。null なら自由なカメラ */
  private observer: SceneObserver | null = null;
  private obsRt: ObserverRuntime | null = null;
  /** 観測者の今の姿勢（step で更新） */
  private obsPose: ObserverPose | null = null;
  /** 画面の分割の左（開始の半径でホバリング、ADR 0022 §2.4）。分割しなければ null */
  private splitPose: (ObserverPose & { properTime: number }) | null = null;
  /** 観測者の基準の天体の性質（変わったら観測者を置き直す） */
  private obsKey = '';
  /** 観測者のカメラ（rig.distance を視野角 [deg] として使う、ホイールで視野角）にしているか */
  private obsCamActive = false;
  /** BH のまわりの時計（ADR 0023）。clockSet は基準の天体が描けないとき null */
  private clocks: SceneClock[] | null = null;
  private clockSet: ClockSet | null = null;
  /** 時計の世界線を作り直すたびに増える（ビーコンの表の作り直しの判定） */
  private clockVersion = 0;
  /** 時計を解放した世界の時刻 [t₀] */
  private clockStart = 0;
  private clockNow: ClockNow[] = [];
  /** 時計の座標時 T [r_s/c]・遠方の観測者の半径 [r_s]（いなければ NaN）・懐中時計の目盛 1 つの固有時間 [r_s/c] */
  private clockT = 0;
  private clockRd = Number.NaN;
  private clockTick = 1;
  private readonly camera = new THREE.PerspectiveCamera(FOV_DEG, 1, NEAR, FAR);
  private camPos: Float64Vec3 = [0, 0, 0];
  private scale = 1;
  private heightPx = 1;
  /** 望遠鏡（ADR 0046）：入り切り・光学・正立（false なら倒立像） */
  /** オーロラの Kp（ADR 0047、地球だけ）。null なら描かない。日時の実際の記録ではなく設定の値 */
  private auroraKp: number | null = KP_RANGE.default;
  /** 宇宙天気（ADR 0048）：打ち出した CME と、次に打ち出す設定 */
  private cme: CmeSpec | null = null;
  private cmeDraft: Omit<CmeSpec, 't0S'> = {
    flareFlux: CME_RANGES.flareFlux.default,
    v0KmS: CME_RANGES.v0KmS.default,
    bsNt: CME_RANGES.bsNt.default,
    halfWidthDeg: CME_RANGES.halfWidthDeg.default,
    offsetDeg: CME_RANGES.offsetDeg.default,
  };
  /** 磁気嵐の時系列（CME と太陽–地球の距離ごとに作り直す） */
  private stormCache: { key: string; tl: StormTimeline; dKm: number } | null = null;
  private scopeOn = false;
  private scopeSetup: TelescopeSetup = defaultTelescope();
  private scopeErect = false;
  /** ホイール・平行移動（ADR 0031）で触るカメラのリグ（step で受け取る） */
  private rigRef: EngineContext['cameraRig'] | null = null;
  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private hasPrev = false;
  private prevScale = 1;
  private realtimeBackup: RealtimeBackup | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    // sandbox の座標系は黄道 J2000（x → 春分点、y → 黄道の北極、ADR 0028）。天の川・星・深宇宙天体を実際の向きに
    g.set(...(galacticFromSandbox() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raster = new SandboxScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    this.exact = new ExactView(this.noise, this.bbLut, this.post.encodeLdr, NEAR, FAR);
    this.close = new CloseView(this.noise, this.bbLut, this.post.encodeLdr);
    this.overlay = new SkyOverlay(ctx.renderer.domElement.parentElement, ctx.renderer.domElement);
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    const id = isSandboxPresetId(preset?.preset) ? preset.preset : DEFAULT_SANDBOX_PRESET_ID;
    if (typeof preset?.exaggerate === 'boolean') this.exaggerate = preset.exaggerate;
    if (typeof preset?.plane === 'string' && (PLACE_PLANES as readonly string[]).includes(preset.plane))
      this.plane = preset.plane as PlacePlane;
    // 共有されたシーン（ADR 0017 §2.5）：読めればそれを、壊れていればプリセットを開く
    const shared = typeof preset?.scene === 'string' ? decodeSceneCode(preset.scene) : null;
    if (shared) this.loadDoc(ctx, shared, null);
    else this.loadPreset(ctx, id);
  }

  private loadPreset(ctx: EngineContext, id: SandboxPresetId): void {
    this.loadDoc(ctx, sandboxPresetScene(id), id);
  }

  private loadDoc(ctx: EngineContext, doc: SceneDoc, id: SandboxPresetId | null): void {
    this.drag = null;
    this.sceneError = false;
    this.circularApprox = id === 'inner-solar-system';
    this.preset = id;
    this.world.load(doc);
    this.selectedId = null;
    this.focusId = doc.view?.focus ?? null;
    this.center = this.massCenter();
    const cam = sceneCamera(doc.view);
    this.viewDistance = cam.distance;
    this.viewYawDeg = cam.yawDeg;
    this.viewElevationDeg = cam.elevationDeg;
    this.fovDeg = cam.fovDeg;
    this.band = doc.display?.band ?? 'visible';
    this.toneMapping = doc.display?.toneMapping ?? 'cinematic';
    this.grid = doc.display?.grid ?? false;
    this.earthCompare = doc.display?.earthCompare ?? false;
    this.spots = doc.display?.spots ?? true;
    this.corona = doc.display?.corona ?? true;
    this.starInterior = doc.display?.starInterior ?? false;
    this.probeRadius = doc.display?.probeRadius ?? 0.5;
    this.cloudAmount = doc.display?.cloudAmount ?? CLOUD_AMOUNT_DEFAULT;
    this.cme = doc.cme ? { ...doc.cme } : null;
    this.stormCache = null;
    const ak = doc.display?.auroraKp;
    this.auroraKp = ak === undefined ? KP_RANGE.default : ak < 0 ? null : ak;
    const tel = doc.display?.telescope;
    this.scopeOn = tel !== undefined;
    this.scopeSetup = tel ? clampTelescope(tel) : defaultTelescope();
    this.scopeErect = tel?.erect === true;
    this.meteorBoost = doc.display?.meteorBoost ?? 1;
    this.impact = doc.impact ? { ...doc.impact } : null;
    this.epochMs = doc.epoch ? Date.parse(doc.epoch) : null;
    // 重ね書きはシーンが書いていれば従い、なければ今の設定のまま（プリセットを切り替えても星座の名前などが消えない）
    if (doc.display?.overlay) this.overlayOpts = { ...DEFAULT_OVERLAY, ...doc.display.overlay };
    this.walkStart = this.closeClock;
    this.standOn = doc.standOn ?? null;
    this.site = doc.site ? { ...doc.site } : { ...DEFAULT_STAND_SITE };
    // シーンが速さを決めていれば手動、なければ自動（ADR 0021 §6）
    this.time = doc.time
      ? applyTimeAction({ ...this.time, paused: false }, { kind: 'rate', log10Rate: doc.time.log10Rate })
      : { ...this.time, paused: false, mode: 'auto' };
    this.trails.clear();
    this.setObserver(doc.observer ?? null);
    this.setClocks(doc.clocks ?? null);
    this.snapshots.clear();
    this.startSnapshotId = this.snapshots.push('time.snapshot.start', this.world.time, this.snap());
    this.activateCamera(ctx);
  }

  private snap(): SandboxSnapshot {
    return { world: this.world.snapshot(), obs: this.obsRt };
  }

  // ── 観測者（ADR 0022）────────────────────────────────────────

  /** 観測者の基準の天体：描き方・スピン・半径 [r_s]・r_s [R☉]。観測者を置けない天体なら null */
  private observerBody(): { kind: ObserverBodyKind; chi: number; starRadiusRs: number; rs: number } | null {
    const o = this.observer;
    const b = o ? this.world.body(o.body) : undefined;
    if (!b) return null;
    const chi = b.spec.class === 'black_hole' ? b.spec.spin : 0;
    const kind = exactKindOf(b.spec.class, chi);
    if (!kind) return null;
    const rs = schwarzschildRadius(b.derived.mass);
    return { kind, chi, starRadiusRs: kind === 'neutron_star' ? b.derived.radius / rs : 0, rs };
  }

  /** 観測者を置く（null で自由なカメラ）。置けない天体なら自由なカメラ */
  private setObserver(o: SceneObserver | null): void {
    this.observer = o;
    this.obsRt = null;
    this.obsPose = null;
    this.splitPose = null;
    this.obsKey = '';
    const ob = this.observerBody();
    if (!o || !ob) {
      this.observer = null;
      return;
    }
    this.obsRt = startObserver(o, ob.kind, ob.chi, ob.starRadiusRs);
    this.obsKey = `${ob.kind}|${ob.chi}|${ob.rs}|${ob.starRadiusRs}`;
    this.post?.resetHistory();
  }

  /**
   * 観測者のカメラでは rig.distance を視野角 [deg] に読み替える（ホイールで視野角、bh-showcase・kerr-bh と同じ）。
   * 自由なカメラへ戻るときは、観測者のいた距離から見る。
   */
  /** 地表に立つ前の宇宙のカメラの向き（戻ったときに元に戻す） */
  private orbitAngles: { yaw: number; pitch: number } | null = null;

  private syncObserverCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    // 観測者・光球に立つ（ADR 0025）ではホイールで視野角
    const on = this.observer !== null || this.standBody() !== null;
    if (on && !this.obsCamActive) {
      rig.setLimits(VIEW_FOV_RANGE.min, VIEW_FOV_RANGE.max);
      rig.distance = Math.max(VIEW_FOV_RANGE.min, Math.min(VIEW_FOV_RANGE.max, this.fovDeg));
      this.obsCamActive = true;
    } else if (!on && this.obsCamActive) {
      rig.setLimits(DISTANCE_LIMITS.min, DISTANCE_LIMITS.max);
      rig.distance = Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, this.scale));
      this.obsCamActive = false;
      if (this.orbitAngles) {
        rig.yaw = this.orbitAngles.yaw;
        rig.pitch = this.orbitAngles.pitch;
        this.orbitAngles = null;
      }
    }
    // 宇宙のオービットカメラだけ極を越えて回せる（立つ視点・観測者ではピッチが仰角）
    rig.freePitch = !this.obsCamActive;
    if (!rig.freePitch && Math.abs(rig.pitch) > Math.PI / 2) rig.pitch = Math.sign(rig.pitch) * (Math.PI / 2 - 1e-3);
    if (this.obsCamActive) this.fovDeg = rig.distance;
  }

  // ── 時計（ADR 0023）────────────────────────────────────────

  /** 時計の基準の天体（シュワルツシルトの BH）：ID・r_s [R☉]。描けなければ null */
  private clockBody(): { id: number; rs: number } | null {
    const c = this.clocks?.[0];
    const b = c ? this.world.body(c.body) : undefined;
    if (!b || b.spec.class !== 'black_hole' || exactKindOf('black_hole', b.spec.spin) !== 'schwarzschild') return null;
    return { id: b.spec.id, rs: schwarzschildRadius(b.derived.mass) };
  }

  /** 時計を置く（今の世界の時刻で解放）。null で消す */
  private setClocks(c: SceneClock[] | null): void {
    this.clocks = c && c.length > 0 ? c : null;
    this.clockStart = this.world.time;
    this.clockSet = null;
    this.clockNow = [];
    this.syncClocks();
  }

  /** 天体の編集のあと：基準の天体が描けなくなったら時計を隠し、戻れば作り直す */
  private syncClocks(): void {
    const ok = this.clocks !== null && this.clockBody() !== null;
    if (!ok) {
      this.clockSet = null;
      this.clockNow = [];
    } else if (!this.clockSet) {
      this.clockSet = buildClockSet(this.clocks!);
      this.clockVersion++;
      // 最初のフレームの自動の速さを決めるため、いまの時刻の状態を先に求める
      const cb = this.clockBody()!;
      this.clockT = ((this.world.time - this.clockStart) * C) / cb.rs;
      this.clockNow = clocksNow(this.clockSet, this.clockT, this.clockRd);
    }
  }

  /** 時計の状態：T = (t − t_解放) c / r_s、遠方の観測者は自由なカメラ（BH からの半径 r_d、ADR 0023 §2.2） */
  private updateClocks(dT: number, dtReal: number): void {
    const cb = this.clockBody();
    if (!cb || !this.clockSet) return;
    this.clockT = ((this.world.time - this.clockStart) * C) / cb.rs;
    const bp = this.world.position(cb.id);
    const rd = Math.hypot(this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]) / cb.rs;
    this.clockRd = !this.observer && rd > 1 ? rd : Number.NaN;
    this.clockNow = clocksNow(this.clockSet, this.clockT, this.clockRd);
    this.clockTick = nextProbeTick(this.clockTick, (dT * C) / cb.rs, dtReal);
  }

  /** 天体の編集のあと：基準の天体が消えたら自由なカメラへ、性質が変わったら置き直す */
  private syncObserver(): void {
    if (!this.observer) return;
    const ob = this.observerBody();
    if (!ob) this.setObserver(null);
    else if (`${ob.kind}|${ob.chi}|${ob.rs}|${ob.starRadiusRs}` !== this.obsKey) this.setObserver(this.observer);
  }

  /** 質量中心（質量がなければ原点） */
  private massCenter(): Float64Vec3 {
    let m = 0;
    const c: Float64Vec3 = [0, 0, 0];
    for (const b of this.world.bodies) {
      const p = this.world.position(b.spec.id);
      const w = b.derived.mass;
      m += w;
      c[0] += w * p[0];
      c[1] += w * p[1];
      c[2] += w * p[2];
    }
    return m > 0 ? [c[0] / m, c[1] / m, c[2] / m] : [0, 0, 0];
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    rig.setLimits(DISTANCE_LIMITS.min, DISTANCE_LIMITS.max);
    rig.distance = Math.min(DISTANCE_LIMITS.max, Math.max(DISTANCE_LIMITS.min, this.viewDistance));
    this.obsCamActive = false;
    this.orbitAngles = null;
    rig.yaw = THREE.MathUtils.degToRad(this.viewYawDeg);
    rig.pitch = THREE.MathUtils.degToRad(this.viewElevationDeg);
    this.camYaw = rig.yaw;
    this.camPitch = rig.pitch;
    rig.target = this.target();
    this.resetMotion();
  }

  /**
   * 見える位置（光時間、ADR 0042）：カメラに今届いている光が出た時の位置 x − v τ。立っている天体はそのまま
   */
  private seenPos(id: number): Float64Vec3 {
    const p = this.world.position(id);
    if (id === this.standOn) return [...p] as Float64Vec3;
    return lightTimePosition(p, this.world.velocity(id), this.camPos, C);
  }

  /**
   * 観測者の速度（光行差、ADR 0042）：天体に立っていればその天体の速度 + 自転で地面が動く速さ ω × r、
   * 天体を追っていればその天体の速度、どちらでもなければ 0（自由なカメラは静止した観測者とみなす）
   */
  private observerVelocity(): Vec3 {
    const st = this.standBody();
    if (st) {
      const v = this.world.velocity(st.id);
      const b = this.world.body(st.id)!;
      if (b.spec.class !== 'planet') return [...v] as Vec3;
      const axis = spinAxisOf(b.spec.obliquityDeg, b.spec.poleLonDeg);
      const w = ((2 * Math.PI) / (b.spec.rotationHours * 3600)) * T0_SECONDS;
      const bp = this.world.position(st.id);
      const r = [this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]];
      return [v[0] + w * (axis[1] * r[2] - axis[2] * r[1]), v[1] + w * (axis[2] * r[0] - axis[0] * r[2]), v[2] + w * (axis[0] * r[1] - axis[1] * r[0])];
    }
    if (this.focusId !== null && this.world.indexOf(this.focusId) >= 0) return [...this.world.velocity(this.focusId)] as Vec3;
    return [0, 0, 0];
  }

  private target(): Float64Vec3 {
    if (this.drag) return [...this.drag.target] as Float64Vec3;
    if (this.focusId !== null && this.world.indexOf(this.focusId) >= 0) return [...this.world.position(this.focusId)] as Float64Vec3;
    return [...this.center] as Float64Vec3;
  }

  private resetMotion(): void {
    this.hasPrev = false;
    this.motion = 0;
    this.post?.resetHistory();
  }

  // ── コマンド ──────────────────────────────────────────────

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type === 'time') {
      const a = command.action;
      if (a.kind === 'step') this.stepRequested = true;
      else if (a.kind === 'direction') {
        this.reverse = a.reverse;
        this.post?.resetHistory();
      }
      else if (a.kind === 'snapshot') this.snapshots.push('time.snapshot.manual', this.world.time, this.snap());
      else if (a.kind === 'restore') {
        const e = this.snapshots.get(a.id);
        if (!e) return;
        this.world.restore(e.data.world);
        this.obsRt = e.data.obs;
        this.trails.clear();
        this.time = { ...this.time, paused: true };
        this.rewoundUntil = this.elapsed + REWIND_NOTICE_SECONDS;
        this.post?.resetHistory();
      } else {
        const wasPaused = this.time.paused;
        this.time = applyTimeAction(this.time, a);
        if (wasPaused && !this.time.paused) this.pushStartSnapshot();
      }
      return;
    }
    if (command.type === 'edit') {
      if (command.action === 'undo' ? this.world.undo() : this.world.redo()) this.afterEdit();
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    const rec = typeof v === 'object' && v !== null ? (v as Readonly<Record<string, string | number | boolean>>) : null;
    const idOf = (x: unknown) => (typeof x === 'number' && this.world.indexOf(x) >= 0 ? x : null);
    switch (command.name) {
      case 'preset':
        this.gwAudio.setEnabled(false);
        if (isSandboxPresetId(v)) this.loadPreset(ctx, v);
        return;
      case 'gwAudio':
        // 重力波のチャープ音（nbody-lab と同じ部品）。ユーザーの操作でだけ ON、撮影中は OFF
        if (typeof v === 'boolean') this.gwAudio.setEnabled(v && !ctx.capture);
        return;
      case 'add': {
        // { class, x, y, z, nx, ny, nz, motion }
        if (!rec) return;
        const cls = rec.class;
        if (typeof cls !== 'string' || !(BODY_CLASSES as readonly string[]).includes(cls)) return;
        const point = this.vecOf(rec, 'x', 'y', 'z');
        if (!point) return;
        const normal = this.vecOf(rec, 'nx', 'ny', 'nz') ?? this.planeNormal();
        const motion: PlaceMotion = rec.motion === 'rest' ? 'rest' : 'circular';
        this.place(defaultSpec(cls as BodyClass), point, normal, motion);
        return;
      }
      case 'addAuto':
        if (typeof v === 'string' && (BODY_CLASSES as readonly string[]).includes(v)) this.placeAuto(defaultSpec(v as BodyClass));
        return;
      case 'select':
        this.selectedId = idOf(v);
        return;
      case 'focus': {
        const id = idOf(v);
        if (id === null) {
          // 追うのをやめる：今の注視点のまま
          this.center = this.target();
          this.focusId = null;
        } else {
          this.focusId = id;
          this.selectedId = id;
          // 天体の大きさが見える距離へ（遠すぎるときだけ寄る）
          const r = this.world.body(id)?.derived.radius ?? 0;
          if (r > 0 && ctx.cameraRig.distance > 400 * r) ctx.cameraRig.distance = Math.max(DISTANCE_LIMITS.min, 8 * r);
        }
        this.resetMotion();
        return;
      }
      case 'observer': {
        // 観測者を置く／外す（ADR 0022）。value：{ mode, body, radiusRs, yawDeg?, elevationDeg?, split? } か 'free'
        const rig = ctx.cameraRig;
        if (!rec) {
          const o = this.observer;
          if (!o) return;
          // 自由なカメラへ：観測者のいた方向から、その天体を見る
          this.setObserver(null);
          this.syncObserverCamera(ctx);
          this.focusId = o.body;
          rig.yaw = THREE.MathUtils.degToRad(o.yawDeg);
          rig.pitch = THREE.MathUtils.degToRad(o.elevationDeg);
          rig.distance = Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, this.scale));
          this.preset = null;
          this.resetMotion();
          return;
        }
        // 向きを書かなければ、今のカメラの向き（注視する天体から見た方向）に置く
        const same = this.observer && this.observer.body === rec.body;
        const raw = {
          ...rec,
          split: rec.split === 1 || rec.split === true,
          surface: rec.surface === 1 || rec.surface === true,
          phaseDeg: rec.phaseDeg ?? (same ? this.observer!.phaseDeg : undefined),
          yawDeg: rec.yawDeg ?? (same ? this.observer!.yawDeg : THREE.MathUtils.radToDeg(rig.yaw)),
          elevationDeg: rec.elevationDeg ?? (same ? this.observer!.elevationDeg : THREE.MathUtils.radToDeg(rig.pitch)),
        };
        const o = parseObserver(raw, new Set(this.world.bodies.map((b) => b.spec.id)));
        if (!o) return;
        const wasFree = !this.observer;
        this.setObserver(o);
        if (this.observer) this.standOn = null;
        if (!this.observer) return;
        this.focusId = o.body;
        this.selectedId = o.body;
        if (wasFree) {
          // 天体の方向を向く
          rig.yaw = 0;
          rig.pitch = 0;
        }
        this.time = { ...this.time, paused: false };
        this.pushStartSnapshot();
        this.preset = null;
        this.resetMotion();
        return;
      }
      case 'remove': {
        const id = idOf(v);
        if (id !== null && this.world.remove(id)) this.afterEdit();
        return;
      }
      case 'copy': {
        const b = this.world.body(idOf(v) ?? -1);
        if (b) {
          const { id: _id, name: _name, ...rest } = b.spec;
          this.clipboard = rest as NewBodySpec;
        }
        return;
      }
      case 'paste': {
        if (!this.clipboard) return;
        const point = rec ? this.vecOf(rec, 'x', 'y', 'z') : null;
        if (point) this.place(this.clipboard, point, (rec && this.vecOf(rec, 'nx', 'ny', 'nz')) ?? this.planeNormal(), 'circular');
        else this.placeAuto(this.clipboard);
        return;
      }
      case 'update': {
        // { id, ...パラメータ }
        if (!rec) return;
        const id = idOf(rec.id);
        if (id === null) return;
        const patch: Record<string, number | string> = {};
        for (const [k, x] of Object.entries(rec)) {
          if (k === 'id' || k === 'class') continue;
          if (typeof x === 'number' || typeof x === 'string') patch[k] = x;
        }
        if (this.world.update(id, patch, performance.now())) this.afterEdit();
        return;
      }
      case 'circular': {
        const id = idOf(v);
        if (id !== null && this.world.setMotion(id, null, 'circular', undefined, undefined, this.planeNormal())) this.afterEdit();
        return;
      }
      case 'onePN':
        if (typeof v === 'boolean') {
          this.world.setOnePN(v);
          this.preset = null;
        }
        return;
      case 'radiationReaction':
        if (typeof v === 'boolean') {
          this.world.setRadiationReaction(v);
          this.preset = null;
        }
        return;
      case 'exaggerate':
        if (typeof v === 'boolean') this.exaggerate = v;
        return;
      case 'band':
        if (typeof v === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(v)) this.band = v as ObservationBand;
        this.post?.resetHistory();
        return;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        return;
      case 'grid':
        if (typeof v === 'boolean') this.grid = v;
        this.post?.resetHistory();
        return;
      case 'earthCompare':
        if (typeof v === 'boolean') this.earthCompare = v;
        this.post?.resetHistory();
        return;
      case 'spots':
        if (typeof v === 'boolean') this.spots = v;
        this.post?.resetHistory();
        return;
      case 'corona':
        if (typeof v === 'boolean') this.corona = v;
        this.post?.resetHistory();
        return;
      case 'starInterior':
        if (typeof v === 'boolean') {
          // 断面を開くたびに光子は中心から出発する（sun-showcase と同じ）
          if (v && !this.starInterior) this.walkStart = this.closeClock;
          this.starInterior = v;
        }
        this.post?.resetHistory();
        return;
      case 'meteorBoost':
        if (typeof v === 'number' && Number.isFinite(v)) this.meteorBoost = Math.max(1, Math.min(METEOR_BOOST_MAX, v));
        return;
      case 'cmeDraft': {
        if (typeof v !== 'object' || v === null) break;
        const rec = v as Record<string, unknown>;
        for (const k of ['flareFlux', 'v0KmS', 'bsNt', 'halfWidthDeg', 'offsetDeg'] as const) {
          const x = rec[k];
          if (typeof x === 'number' && Number.isFinite(x)) this.cmeDraft[k] = Math.max(CME_RANGES[k].min, Math.min(CME_RANGES[k].max, x));
        }
        break;
      }
      case 'cmeLaunch':
        if (this.earthAndSun()) {
          this.cme = { t0S: this.world.time * T0_SECONDS, ...this.cmeDraft };
          this.stormCache = null;
        }
        break;
      case 'cmeClear':
        this.cme = null;
        this.stormCache = null;
        break;
      case 'flareStand': {
        // フレアの近くの光球に立ち、アーケードを斜めから見る（ADR 0049）
        const fl = this.flareNow();
        if (!fl || !this.cme) break;
        const delta = Math.min(0.14, Math.max(0.06, (1.6 * ribbonHalfLengthKm(this.cme.flareFlux)) / fl.radiusKm));
        const o = flareObserverDir(fl.site, fl.axis, delta, FLARE_VIEW_BETA);
        const st = siteFromDirection(0, 0, o);
        this.site = clampStandSite({ ...this.site, latDeg: st.latDeg, lonDeg: st.lonDeg });
        this.handleCommand(ctx, { type: 'experiment', name: 'standOn', value: fl.sunId });
        const pose = rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg);
        const t = fl.site;
        ctx.cameraRig.yaw = Math.atan2(t[0] * pose.east[0] + t[1] * pose.east[1] + t[2] * pose.east[2], t[0] * pose.north[0] + t[1] * pose.north[1] + t[2] * pose.north[2]);
        ctx.cameraRig.pitch = 0.08;
        this.post?.resetHistory();
        break;
      }
      case 'auroraKp':
        if (typeof v === 'number' && Number.isFinite(v)) this.auroraKp = v < 0 ? null : Math.max(KP_RANGE.min, Math.min(KP_RANGE.max, v));
        break;
      case 'cloudAmount':
        if (typeof v === 'number' && Number.isFinite(v)) this.cloudAmount = Math.max(0, Math.min(1, v));
        this.post?.resetHistory();
        return;
      case 'probeRadius':
        if (typeof v === 'number' && Number.isFinite(v)) this.probeRadius = Math.max(0, Math.min(1, v));
        this.post?.resetHistory();
        return;
      case 'overlay': {
        // 重ね描きの切り替え：{ compass|gridAltAz|gridEq|bodyNames|constellationNames|dsoNames: 1 | 0 }
        if (!rec) return;
        for (const key of Object.keys(DEFAULT_OVERLAY) as (keyof OverlayOptions)[]) if (typeof rec[key] === 'number') this.overlayOpts[key] = rec[key] !== 0;
        return;
      }
      case 'hide': {
        // 一覧のチェック：value { ids: '1,2,3', on: 1（見せる）| 0（隠す） }
        if (!rec || typeof rec.ids !== 'string') return;
        const ids = rec.ids.split(',').map(Number).filter((x) => Number.isInteger(x));
        for (const id of ids) {
          if (Number(rec.on) !== 0) this.hidden.delete(id);
          else this.hidden.add(id);
        }
        if (this.selectedId !== null && this.hidden.has(this.selectedId)) this.selectedId = null;
        this.post?.resetHistory();
        return;
      }
      case 'hover': {
        // 一覧・画面でカーソルの下の天体（強調）。−1 で外す
        const id = idOf(v);
        this.hoverId = id !== null && id >= 0 ? id : null;
        return;
      }
      case 'goto': {
        // 自動導入（ADR 0056）。value：'body:3'・'star:Sirius'・'dso:M42'、止めるのは 'off'
        this.gotoTarget = typeof v === 'string' ? parseGotoTarget(v) : null;
        this.gotoState = null;
        this.gotoLastSet = null;
        return;
      }
      case 'telescope': {
        // 望遠鏡（ADR 0046・0050）。value：{ on?（1／0）, erect?（1／0）, apertureMm?, focalMm?, eyepieceMm?, afovDeg?, seeingArcsec?, obstruction?, vaneMm? }
        if (!rec) return;
        if (typeof rec.on === 'number' || typeof rec.on === 'boolean') this.scopeOn = Number(rec.on) !== 0;
        if (typeof rec.erect === 'number' || typeof rec.erect === 'boolean') this.scopeErect = Number(rec.erect) !== 0;
        this.scopeSetup = clampTelescope(rec as Partial<TelescopeSetup>, this.scopeSetup);
        this.post?.resetHistory();
        return;
      }
      case 'siteLat':
      case 'siteLon':
      case 'siteAlt': {
        // 立つ地点（ADR 0033）
        if (typeof v !== 'number' || !Number.isFinite(v)) return;
        const key = command.name === 'siteLat' ? 'latDeg' : command.name === 'siteLon' ? 'lonDeg' : 'altitudeM';
        this.site = clampStandSite({ ...this.site, [key]: v });
        this.post?.resetHistory();
        return;
      }
      case 'landscape': {
        // 地上の風景（ADR 0034）。山頂は低い高度を 3,000 m に上げる
        if (typeof v !== 'string' || !(LANDSCAPES as readonly string[]).includes(v)) return;
        this.site = withLandscape(this.site, v as Landscape);
        this.post?.resetHistory();
        return;
      }
      case 'viewAxis': {
        // 軸のガイド（ADR 0033）：その軸の + 側（または − 側）から注視点を見る。地表に立つとき・観測者に乗るときは効かない
        if (typeof v !== 'string' || this.standBody() || this.observer) return;
        const lim = Math.PI / 2 - 1e-3;
        const rig = ctx.cameraRig;
        const set: Record<string, [number, number]> = { x: [Math.PI / 2, 0], '-x': [-Math.PI / 2, 0], z: [0, 0], '-z': [Math.PI, 0], y: [rig.yaw, lim], '-y': [rig.yaw, -lim] };
        const a = set[v];
        if (!a) return;
        rig.yaw = a[0];
        rig.pitch = a[1];
        this.post?.resetHistory();
        return;
      }
      case 'zoomTo': {
        // 天体の一覧のダブルクリック（ユーザーの要望 2026-12-12）：その天体を追い、半径の 3 倍まで寄る（降りない）。地上に立っていれば宇宙へ戻る
        const id = idOf(v);
        const b = id !== null ? this.world.body(id) : undefined;
        if (id === null || !b) return;
        if (this.standOn !== null) this.handleCommand(ctx, { type: 'experiment', name: 'standOn', value: -1 });
        this.selectedId = id;
        const bp = this.world.position(id);
        const rel = [this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]];
        const dist = Math.hypot(rel[0], rel[1], rel[2]);
        const ang = orbitAnglesOf(rel);
        this.focusId = id;
        this.landing = {
          id,
          t: 0,
          from: { distance: Math.max(dist, DISTANCE_LIMITS.min), yaw: ang.yaw, pitch: ang.pitch },
          to: { distance: Math.max(DISTANCE_LIMITS.min, LANDING_ZOOM_RADII * b.derived.radius), yaw: ang.yaw, pitch: ang.pitch },
        };
        this.resetMotion();
        return;
      }
      case 'land': {
        // ダブルクリックで天体に降りる（ADR 0035）。立てない天体は追うだけ。立っているとき・観測者に乗っているときはすぐ切り替える
        const id = idOf(v);
        const b = id !== null ? this.world.body(id) : undefined;
        if (id === null || !b) return;
        this.selectedId = id;
        if (standKindOf(b.spec) === null) {
          this.handleCommand(ctx, { type: 'experiment', name: 'focus', value: id });
          return;
        }
        if (this.standOn !== null || this.observer) {
          this.handleCommand(ctx, { type: 'experiment', name: 'standOn', value: id });
          return;
        }
        // 1 回目：天体を拡大（半径の 3 倍まで寄る、見る向きはそのまま）。拡大しているとき：ダブルクリックした地表の点に降りる
        const bp = this.world.position(id);
        const rel = [this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]];
        const dist = Math.hypot(rel[0], rel[1], rel[2]);
        const R = b.derived.radius;
        const ang = orbitAnglesOf(rel);
        const from: OrbitPose = { distance: Math.max(dist, DISTANCE_LIMITS.min), yaw: ang.yaw, pitch: ang.pitch };
        const close = this.focusId === id && dist <= LANDING_ZOOM_RADII * 2 * R;
        this.focusId = id;
        if (!close) {
          this.landing = { id, t: 0, from, to: { distance: LANDING_ZOOM_RADII * R, yaw: ang.yaw, pitch: ang.pitch } };
        } else {
          const ray = this.lastPickRay;
          const hit = ray ? raySphereHit(ray.origin, ray.dir, bp, R) : null;
          if (hit) {
            const rocky = standKindOf(b.spec) === 'rocky';
            const spin = rocky ? (closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id)).rocky?.spin ?? 0) : 0;
            const obl = rocky && b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
            const pl = rocky && b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
            const st = siteFromDirection(obl, spin, [hit[0] - bp[0], hit[1] - bp[1], hit[2] - bp[2]], pl);
            this.site = clampStandSite({ ...this.site, latDeg: st.latDeg, lonDeg: st.lonDeg });
          }
          this.landing = { id, t: 0, from, to: null };
        }
        this.resetMotion();
        return;
      }
      case 'standOn': {
        this.landing = null;
        // 光球に立つ（ADR 0025 §2.2）・岩石惑星の地表に立つ（ADR 0027 V4）：天体の ID、−1 で降りる
        const b = typeof v === 'number' ? this.world.body(v) : undefined;
        const wasStanding = this.standBody() !== null;
        this.standOn = b && standKindOf(b.spec) !== null ? v as number : null;
        if (!wasStanding && this.standOn !== null && !this.obsCamActive) {
          // 宇宙から地表・光球に立つ：宇宙のカメラの向きを覚えておき、視線は地平線を少し見上げる向きから
          // （ピッチをそのまま仰角に使うと、宇宙で見下ろしていた向きのまま地面を向いた。ユーザーの指摘 2026-12-11）。降下（ADR 0052）はこの後で真下に向け直す
          this.orbitAngles = { yaw: ctx.cameraRig.yaw, pitch: ctx.cameraRig.pitch };
          ctx.cameraRig.pitch = SandboxExperiment.DESCENT_END_PITCH;
        }
        if (this.standOn !== null && this.observer) this.setObserver(null);
        this.syncObserverCamera(ctx);
        this.post?.resetHistory();
        return;
      }
      case 'plane':
        if (typeof v === 'string' && (PLACE_PLANES as readonly string[]).includes(v)) this.plane = v as PlacePlane;
        return;
      case 'solarDate': {
        // 日時を指定した太陽系（ADR 0040）。今が日時のあるシーンなら視点・立つ地点・表示を引き継ぐ
        const iso = parseEpoch(v);
        if (!iso) return;
        const keep = this.epochMs !== null ? serializeScene(this.currentScene()) : null;
        const extra = keep
          ? { view: keep.view, standOn: keep.standOn, site: keep.site, display: keep.display, time: keep.time } as Parameters<typeof solarSystemScene>[1]
          : SOLAR_SYSTEM_PRESET_EXTRA;
        const id = this.preset === 'solar-system' ? 'solar-system' : null;
        this.loadDoc(ctx, parseScene(solarSystemScene(new Date(iso), { ...extra, groups: this.solarGroups })), id);
        return;
      }
      case 'solarGroup': {
        // 天体の組の入り切り（"comets:0" の形）。日時のあるシーンなら今の日時で作り直す（視点・立つ地点・表示は引き継ぐ）
        const m = typeof v === 'string' ? /^([a-z]+):([01])$/.exec(v) : null;
        if (!m || !(SOLAR_GROUP_KEYS as readonly string[]).includes(m[1])) return;
        this.solarGroups = { ...this.solarGroups, [m[1]]: m[2] === '1' };
        const ms = this.currentDateMs();
        if (ms !== null) this.handleCommand(ctx, { type: 'experiment', name: 'solarDate', value: new Date(ms).toISOString() });
        return;
      }
      case 'loadScene': {
        // ファイルから読み込んだシーン JSON（ADR 0017 §2.5）。形式が違えば今のシーンのまま知らせる
        const doc = typeof v === 'string' ? parseSceneText(v) : null;
        if (doc) this.loadDoc(ctx, doc, null);
        else this.sceneError = true;
        return;
      }
      default:
        return;
    }
  }

  /** 降りる先のカメラ：立つ地点の上向きの真上、半径の 1.05 倍 */
  private landingTarget(id: number): OrbitPose | null {
    const b = this.world.body(id);
    if (!b) return null;
    const kind = standKindOf(b.spec);
    let up: readonly number[] = [0, 1, 0];
    if (kind === 'rocky') {
      const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id)).rocky?.spin ?? 0;
      const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
      const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
      up = rockyStandPose(obl, spin, this.site.latDeg, 1, 0, this.site.lonDeg, pl).up;
    } else if (kind === 'sun') {
      up = rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg).up;
    }
    const a = orbitAnglesOf(up);
    // 岩石惑星は地表に立つ描画へ引き継ぐ高度まで（ADR 0052）。光球は半径の 1.05 倍
    const distance = kind === 'rocky' ? b.derived.radius + (DESCENT_HANDOFF_M / 1000) * KM : b.derived.radius * 1.05;
    return { distance, yaw: a.yaw, pitch: Math.max(-1.5, Math.min(1.5, a.pitch)) };
  }

  private stepLanding(ctx: EngineContext, dt: number): void {
    const L = this.landing!;
    const to = L.to ?? this.landingTarget(L.id);
    if (!to || ctx.capture) {
      this.landing = null;
      return;
    }
    this.focusId = L.id;
    L.t += Math.min(dt, 0.1);
    const p = landingPose(L.t, L.from, to);
    const rig = ctx.cameraRig;
    rig.distance = p.distance;
    rig.yaw = p.yaw;
    rig.pitch = p.pitch;
    if (p.done && L.to) {
      // 拡大だけ（1 回目のダブルクリック）
      this.landing = null;
    } else if (p.done) {
      this.landing = null;
      // 宇宙のカメラの画面の上向き（立つ視点の方位を合わせて、引き継ぐ瞬間に画面が回らないように）
      const screenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this.handleCommand(ctx, { type: 'experiment', name: 'standOn', value: L.id });
      const st = this.standBody();
      if (st && st.kind === 'rocky') {
        // 真下を見下ろす立つ視点に引き継ぎ、立つ高度まで降りながら地平線へ起こす（ADR 0052）
        const b = this.world.body(st.id)!;
        const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(st.id)).rocky?.spin ?? 0;
        const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
        const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
        const pose = rockyStandPose(obl, spin, this.site.latDeg, 1, 0, this.site.lonDeg, pl);
        rig.yaw = yawFromScreenUp([screenUp.x, screenUp.y, screenUp.z], pose.east, pose.north, pose.up);
        rig.pitch = -DESCENT_NADIR_PITCH;
        this.descent = { t: 0, from: Math.max(DESCENT_HANDOFF_M, this.site.altitudeM) };
      } else {
        // 地平線を北へ少し見上げる
        rig.yaw = 0;
        rig.pitch = 0.15;
      }
    }
  }

  /** 地表への降下の途中（ADR 0052）：経過時間と始めの高度 [m]。高度は eyeAltitudeM、視線のピッチは cameraRig */
  private descent: { t: number; from: number } | null = null;
  /** 着いたときに地平線を見上げる仰角 [rad] */
  private static readonly DESCENT_END_PITCH = 0.15;

  /** 立つ目の高さ [m]：降りている途中はその高度、ふだんは視点パネルの高度 */
  private eyeAltitudeM(): number {
    if (!this.descent) return this.site.altitudeM;
    return descentPose(this.descent.t, this.descent.from, this.site.altitudeM, SandboxExperiment.DESCENT_END_PITCH).altitudeM;
  }

  private stepDescent(ctx: EngineContext, dt: number): void {
    const D = this.descent!;
    if (ctx.capture || !this.standBody()) {
      this.descent = null;
      return;
    }
    D.t += Math.min(dt, 0.1);
    const p = descentPose(D.t, D.from, this.site.altitudeM, SandboxExperiment.DESCENT_END_PITCH);
    ctx.cameraRig.pitch = p.pitch;
    if (p.done) this.descent = null;
  }

  private vecOf(rec: Readonly<Record<string, unknown>>, a: string, b: string, c: string): Vec3 | null {
    const v = [rec[a], rec[b], rec[c]];
    return v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as Vec3) : null;
  }

  private lastIssue: PlaceIssue | null = null;

  /** 視線の向き（カメラから注視点へ、単位ベクトル） */
  private viewDir(): Vec3 {
    const t = this.target();
    const d: Vec3 = [t[0] - this.camPos[0], t[1] - this.camPos[1], t[2] - this.camPos[2]];
    const l = len(d);
    return l > 0 ? [d[0] / l, d[1] / l, d[2] / l] : [0, 0, -1];
  }

  /** 置く面の法線（view は視線の向き、ADR 0017 §2.3） */
  private planeNormal(): Vec3 {
    return this.plane === 'view' ? this.viewDir() : [...PLANE_NORMAL[this.plane]];
  }

  private place(spec: NewBodySpec, point: Vec3, normal: Vec3, motion: PlaceMotion): boolean {
    const r = this.world.add(spec, { point, normal }, motion);
    this.lastIssue = r.ok ? null : r.issue;
    if (!r.ok) return false;
    this.selectedId = r.id;
    this.afterEdit();
    return true;
  }

  /** 場所を指定しないで置く：注視点のまわり（置く面の中）の空いている所に、円軌道で */
  private placeAuto(spec: NewBodySpec): void {
    const n = this.planeNormal();
    const a: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u: Vec3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const ul = len(u);
    const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const c = this.target();
    const base = Math.max(this.scale, 1e-6);
    // まず注視点（何もなければそこ）、次に注視距離の 0.3〜1.2 倍の円の上を順に試す
    const candidates: Vec3[] = [[c[0], c[1], c[2]]];
    for (const k of [0.3, 0.5, 0.8, 1.2]) {
      for (let q = 0; q < 8; q++) {
        const ang = (q / 8) * 2 * Math.PI + k;
        const cs = (Math.cos(ang) * k * base) / ul;
        const sn = (Math.sin(ang) * k * base) / ul;
        candidates.push([c[0] + cs * u[0] + sn * v[0], c[1] + cs * u[1] + sn * v[1], c[2] + cs * u[2] + sn * v[2]]);
      }
    }
    for (const p of candidates) if (this.place(spec, p, n, 'circular')) return;
  }

  /** 配置・パラメータの変更のあと：消えた天体の選択・追跡・軌跡を外す */
  private afterEdit(): void {
    const has = (id: number | null) => id !== null && this.world.indexOf(id) >= 0;
    if (!has(this.selectedId)) this.selectedId = null;
    if (!has(this.focusId)) {
      if (this.focusId !== null) this.center = this.massCenter();
      this.focusId = null;
    }
    for (const id of [...this.trails.keys()]) if (!has(id)) this.trails.delete(id);
    this.syncObserver();
    this.syncClocks();
    this.preset = null;
    this.post?.resetHistory();
  }

  private pushStartSnapshot(): void {
    if (this.startSnapshotId !== null && this.snapshots.latestId() === this.startSnapshotId) this.snapshots.remove(this.startSnapshotId);
    this.startSnapshotId = this.snapshots.push('time.snapshot.start', this.world.time, this.snap());
  }

  // ── 時間 ──────────────────────────────────────────────────

  private dynamicalTime(): number {
    return this.world.shortestDynamicalTime();
  }

  step(ctx: EngineContext, dt: number): void {
    this.rigRef = ctx.cameraRig;
    this.elapsed = ctx.elapsedSeconds;
    this.closeClock += dt;
    const T = this.dynamicalTime();
    // 観測者がいれば、その運動に合わせた自動の速さ（落下：0.55 r^{3/2} r_s/c 毎秒、周回：1 周 20 秒、ADR 0022 §2.3）
    const ob = this.observerBody();
    const obsRate = ob && this.obsRt ? observerAutoRate(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs) : null;
    // 落下中の時計があれば、その最小の半径に合わせて減速（bh-showcase と同じ、ADR 0023 §2.2）。観測者が優先
    const cb = this.clockBody();
    const clockRate = cb && this.clockSet ? clocksAutoRate(this.clockSet, this.clockNow) : null;
    const autoRate =
      obsRate !== null && ob
        ? (obsRate * ob.rs) / C
        : clockRate !== null && cb
          ? (clockRate * cb.rs) / C
          : Number.isFinite(T)
            ? T / AUTO_SECONDS_PER_DYNAMICAL_TIME
            : IDLE_AUTO_RATE;
    // 1 フレームの上限：力学的な時間の半分（数値積分の手間を抑える。適応刻みなので精度は変わらない）
    const maxDT = Number.isFinite(T) ? 0.5 * T : 100 * YEAR;
    const st = ctx.capture ? { ...this.time, paused: false } : this.time;
    const blocked = this.world.contact !== null || this.drag !== null;
    const adv = advanceForFrame(st, {
      dtReal: dt,
      autoDT: autoRate * dt,
      refRate: 1,
      timeUnitSeconds: T0_SECONDS,
      stepRequested: this.stepRequested && !ctx.capture && !this.drag,
      maxDT,
    });
    this.stepRequested = false;
    this.lastAdvance = adv;
    if (adv.dT > 0 && !blocked) {
      const r = this.world.advance(this.reverse ? -adv.dT : adv.dT);
      this.compactness = r.maxCompactness;
      if (r.contact && !ctx.capture) {
        // 撮影中は時間制御も巻き戻しの一覧も変えない（世界が進まないだけ、ADR 0018 §2.1）
        this.time = { ...this.time, paused: true };
        this.snapshots.push('time.snapshot.contact', this.world.time, this.snap());
      }
      this.sampleTrails(adv.dT, T);
      if (this.gwAudio.enabled && !ctx.capture) this.updateGwAudio();
      if (ob && this.obsRt && !this.reverse) this.obsRt = advanceObserver(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs, (adv.dT * C) / ob.rs);
    } else {
      this.compactness = this.world.maxCompactness();
      this.gwAudio.silence();
    }
    if (ctx.capture && this.gwAudio.enabled) this.gwAudio.setEnabled(false);

    // 天体に降りるアニメーション（ADR 0035）：立つ地点の真上（半径の 1.05 倍）まで寄り、着いたら地表に立つ
    if (this.landing) this.stepLanding(ctx, dt);
    else if (this.descent) this.stepDescent(ctx, dt);
    // 追う天体に注視点を合わせる
    ctx.cameraRig.target = this.target();
    this.scale = ctx.cameraRig.distance;
    this.camYaw = ctx.cameraRig.yaw;
    this.camPitch = ctx.cameraRig.pitch;
    this.camPos = ctx.cameraRig.position();
    this.obsPose = ob && this.obsRt ? observerPose(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs) : null;
    this.splitPose = ob && this.obsRt ? splitHoverPose(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs) : null;
    this.syncObserverCamera(ctx);
    let look: { fwd: Float64Vec3; up: Float64Vec3 } | null = null;
    if (this.obsPose && ob) {
      // 観測者に乗ったカメラ：位置は観測者、ドラッグ（rig の yaw・pitch）は視線の向き（ADR 0022 §2.2）
      const unit = ob.kind === 'kerr' ? ob.rs / 2 : ob.rs;
      const bp = this.world.position(this.observer!.body);
      const q = this.obsPose.pos;
      this.camPos = [bp[0] + q[0] * unit, bp[1] + q[1] * unit, bp[2] + q[2] * unit];
      this.scale = Math.hypot(q[0], q[1], q[2]) * unit;
      const sp = ob.kind === 'schwarzschild' ? surfacePose(this.obsRt!, this.observer!) : null;
      look = sp ? surfaceLookBasis(sp, ctx.cameraRig.yaw, ctx.cameraRig.pitch) : observerLookBasis(this.obsPose.dir, ctx.cameraRig.yaw, ctx.cameraRig.pitch);
    } else {
      const stand = this.standBody();
      if (stand && stand.kind === 'rocky') {
        // 岩石惑星の地表に立つ（ADR 0027 V4）：緯度 35°・経度 0 の地点が実際の自転で回る。目の高さ 50 m。
        // 視線はその地点の東・北・上で、ヨー 0 が北、ピッチが仰角
        const b = this.world.body(stand.id)!;
        const bp = this.world.position(stand.id);
        const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(stand.id)).rocky?.spin ?? 0;
        const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
        const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
        const pose = rockyStandPose(obl, spin, this.site.latDeg, stand.radius, rockyEyeHeight(b.derived, this.eyeAltitudeM()), this.site.lonDeg, pl);
        this.camPos = [bp[0] + pose.pos[0], bp[1] + pose.pos[1], bp[2] + pose.pos[2]];
        this.standLocal = { east: pose.east, north: pose.north, up: pose.up };
        this.scale = stand.radius;
        this.applyGoto(ctx, dt);
        // 真下を見下ろしても画面の上向きが決まる（降下の引き継ぎ、ADR 0052）
        look = standLookBasis(ctx.cameraRig.yaw, ctx.cameraRig.pitch, pose.east, pose.north, pose.up);
      } else if (stand) {
        // 光球に立つ（ADR 0025 §2.2、緯度・経度は ADR 0036 追記）：視点パネルの緯度・経度（恒星に固定、自転は見ない）、目の高さ EYE_HEIGHT。
        // 視線はその地点の東・北・上で、ヨー 0 が北、ピッチが仰角（岩石惑星と同じ）
        const sp = this.world.position(stand.id);
        const pose = rockyStandPose(0, 0, this.site.latDeg, stand.radius, EYE_HEIGHT, this.site.lonDeg);
        this.camPos = [sp[0] + pose.pos[0], sp[1] + pose.pos[1], sp[2] + pose.pos[2]];
        this.standLocal = { east: pose.east, north: pose.north, up: pose.up };
        this.scale = stand.radius;
        this.applyGoto(ctx, dt);
        look = standLookBasis(ctx.cameraRig.yaw, ctx.cameraRig.pitch, pose.east, pose.north, pose.up);
      }
    }
    this.look = look;
    if (!look || !this.standBody()) this.standLocal = null;
    this.updateCamera(ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1), look);
    this.updateClocks(adv.dT > 0 && !blocked ? adv.dT : 0, dt);
    this.routeExact();
    const pa = this.pixelAngle();
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const zoom = Math.abs(Math.log(this.scale / this.prevScale));
      const scene = !this.time.paused && this.world.bodies.length > 0 ? 0.4 : 0;
      this.motion = Math.min(1, Math.max(scene, ((angle + zoom * 0.05) / pa - 0.25) / 3));
    }
    this.prevQuat.copy(this.camera.quaternion);
    this.prevScale = this.scale;
    this.hasPrev = true;
  }

  private sampleTrails(dT: number, T: number): void {
    if (this.trailVersion !== this.world.version) {
      // 配置が変わったら軌跡を描き直す（元に戻す・置き直しで線が飛ばないように）
      this.trails.clear();
      this.trailVersion = this.world.version;
    }
    const every = Number.isFinite(T) ? T * TRAIL_SAMPLE_FRACTION : Infinity;
    this.trailClock += dT;
    if (this.trailClock < every && this.trails.size > 0) return;
    this.trailClock = 0;
    for (const b of this.world.bodies) {
      const id = b.spec.id;
      const p = this.world.position(id);
      let tr = this.trails.get(id);
      if (!tr) this.trails.set(id, (tr = []));
      tr.push(p[0], p[1], p[2]);
      if (tr.length > 3 * TRAIL_POINTS) tr.splice(0, tr.length - 3 * TRAIL_POINTS);
    }
  }

  // ── カメラの操作（ADR 0031）────────────────────────────────

  private rigOffsetDir(): [number, number, number] {
    const rig = this.rigRef!;
    const cp = Math.cos(rig.pitch);
    return [cp * Math.sin(rig.yaw), Math.sin(rig.pitch), cp * Math.cos(rig.yaw)];
  }

  /** ホイール：Ctrl で視野角（背景も拡大）。自由なカメラではカーソルの下の点を中心に寄る・離れる（天体を追っているときは注視点へ） */
  wheel(ndcX: number, ndcY: number, deltaY: number, mods: DragModifiers): boolean {
    const rig = this.rigRef;
    if (!rig) return false;
    const f = Math.exp(deltaY * 0.0015);
    if (mods.ctrl) {
      // 望遠鏡のときは接眼レンズの焦点距離を変える（倍率が変わる）
      if (this.scopeOn) {
        this.scopeSetup = clampTelescope({ eyepieceMm: this.scopeSetup.eyepieceMm * f }, this.scopeSetup);
        this.post?.resetHistory();
        return true;
      }
      if (this.obsCamActive) return false;
      this.fovDeg = Math.max(VIEW_FOV_RANGE.min, Math.min(VIEW_FOV_RANGE.max, this.fovDeg * f));
      this.post?.resetHistory();
      return true;
    }
    if (this.obsCamActive || this.focusId !== null || this.drag) return false;
    const d2 = Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, rig.distance * f));
    const z = zoomAboutCursor(this.target(), rig.distance, this.rigOffsetDir(), [ndcX, ndcY], this.camera.fov, this.camera.aspect, d2 / rig.distance);
    this.center = z.target;
    rig.target = z.target;
    rig.distance = d2;
    this.post?.resetHistory();
    return true;
  }

  /** ドラッグで視線を回す量：拡大したとき（視野角が狭い）は画面の角度に合わせて小さく */
  rotateScale(): number {
    return dragRotateScale(this.camera.fov);
  }

  /** Shift＋ドラッグ：注視点を平行に動かす（天体を追っていたら追うのをやめる） */
  pan(dxPx: number, dyPx: number): boolean {
    const rig = this.rigRef;
    if (!rig || this.obsCamActive) return false;
    if (this.focusId !== null) {
      this.center = this.target();
      this.focusId = null;
    }
    const t = panTarget(this.center, rig.distance, this.rigOffsetDir(), dxPx, dyPx, this.camera.fov, this.heightPx);
    this.center = t;
    rig.target = t;
    this.post?.resetHistory();
    return true;
  }

  // ── 描画 ──────────────────────────────────────────────────

  private pixelAngle(): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(this.heightPx, 1);
  }

  /** 観測者・光球に立つときの視線（step で決め、描画でも同じ向きを使う）。null なら注視点を向く */
  private look: { fwd: Float64Vec3; up: Float64Vec3 } | null = null;

  private updateCamera(aspect: number, look: { fwd: Float64Vec3; up: Float64Vec3 } | null = this.look): void {
    const cam = this.camera;
    // 望遠鏡：画面の縦に視野の円（半径 SCOPE_CIRCLE）が実視野になるよう
    const fovDeg = this.scopeOn ? this.scopeView().trueFovDeg / SCOPE_CIRCLE : this.fovDeg;
    const half = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
    cam.aspect = aspect;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, aspect)));
    const t = this.target();
    // 光行差（ADR 0042）：観測者の速度でカメラを向点と反対へ β⊥ だけ傾ける（星も天体も一緒に向点へ寄って見える）
    const fwd = aberrationCameraForward(look ? look.fwd : [t[0] - this.camPos[0], t[1] - this.camPos[1], t[2] - this.camPos[2]], this.observerVelocity(), C);
    cam.position.set(0, 0, 0);
    if (look) cam.up.set(look.up[0], look.up[1], look.up[2]);
    else if (this.rigRef) {
      // 極を越えて回せるオービットカメラ（orbitUp）
      const u = orbitUp(this.rigRef.yaw, this.rigRef.pitch);
      cam.up.set(u[0], u[1], u[2]);
    } else cam.up.set(0, 1, 0);
    cam.lookAt(fwd[0], fwd[1], fwd[2]);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  /** 彗星の形と明るさの前の計算（天体ごと。時刻と照らす恒星が同じなら使い回す） */
  private cometCache = new Map<number, { key: string; model: CometModel; starId: number }>();

  /**
   * 彗星のコマと尾（ADR 0032）：いちばん強く照らす恒星（L/d² が最大）に対する位置・速度から cometTail.cometModel。
   * 単位の換算：位置 R☉ → au、速度 R☉/t₀ → km/s → au/day、μ = k² M。
   */
  private cometInputs(): CometRenderInput[] {
    const out: CometRenderInput[] = [];
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'comet' || out.length >= MAX_COMETS) continue;
      const id = b.spec.id;
      const p = this.world.position(id);
      let best: { flux: number; id: number; L: number; mass: number; teff: number } | null = null;
      for (const s of this.world.bodies) {
        if (s.spec.class !== 'star' || s.derived.luminosity === null || s.derived.teffK === null) continue;
        const q = this.world.position(s.spec.id);
        const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
        const flux = s.derived.luminosity / Math.max(d2, 1e-30);
        if (!best || flux > best.flux) best = { flux, id: s.spec.id, L: s.derived.luminosity, mass: s.derived.mass, teff: s.derived.teffK };
      }
      if (!best) continue;
      const sp = this.world.position(best.id);
      const v = this.world.velocity(id);
      const sv = this.world.velocity(best.id);
      const toAuDay = (KM_PER_S_PER_UNIT * 86400) / AU_KM;
      const state = {
        position: [(p[0] - sp[0]) / AU, (p[1] - sp[1]) / AU, (p[2] - sp[2]) / AU] as [number, number, number],
        velocity: [(v[0] - sv[0]) * toAuDay, (v[1] - sv[1]) * toAuDay, (v[2] - sv[2]) * toAuDay] as [number, number, number],
      };
      const spec = b.spec;
      const key = `${this.world.time}|${best.id}|${spec.absMag}|${spec.activityN}|${spec.dust}|${state.position.join(',')}`;
      let cached = this.cometCache.get(id);
      if (!cached || cached.key !== key) {
        const rAu = Math.hypot(...state.position);
        const model = cometModel({ H: spec.absMag, n: spec.activityN, dust: spec.dust, rAu, state, mu: GAUSS_K * GAUSS_K * best.mass, luminosity: best.L, timeDays: (this.world.time * T0_SECONDS) / 86400 });
        cached = { key, model, starId: best.id };
        this.cometCache.set(id, cached);
      }
      out.push({ pos: [...p] as Float64Vec3, starPos: [...sp] as Float64Vec3, starTeffK: best.teff, vel: [v[0] - sv[0], v[1] - sv[1], v[2] - sv[2]], model: cached.model, timeSec: this.world.time * T0_SECONDS });
    }
    return out;
  }

  private renderBodies(capture = false): SandboxRenderBody[] {
    // 軌跡の表の範囲の外（打ち上げ前・データの後の探査機、ADR 0042）は描かない
    // 位置は光時間の分だけ前（見える位置、ADR 0042）
    const shown = this.world.bodies.filter((b) => this.world.inRailRange(b.spec.id));
    // 軌道の線が OFF でも、カーソルの下の天体と選んだ天体の軌道は出す（ユーザーの要望 2026-12-12、ADR 0055 追記 5）
    // 撮影では選択・カーソルの軌道は描かない（ADR 0018 §2.3 の選択の ◆ と同じ）
    const only = this.overlayOpts.orbits
      ? undefined
      : new Set((capture ? [] : [this.hoverId, this.selectedId]).filter((x): x is number => x !== null && !this.hidden.has(x)));
    const orbits = only === undefined || only.size > 0 ? this.orbitLines(shown.map((b) => b.spec.id), only) : null;
    // 隠した天体（一覧のチェック）は描かない。軌道の親は隠した天体も含めて決める
    return shown.flatMap((b, i) => (this.hidden.has(b.spec.id) ? [] : [{
      id: b.spec.id,
      cls: b.spec.class,
      pos: this.seenPos(b.spec.id),
      radius: b.derived.radius,
      teffK: b.derived.teffK,
      trail: this.trails.get(b.spec.id) ?? [],
      orbit: orbits?.[i] ?? [],
      highlight: !capture && b.spec.id === this.hoverId,
    }]));
  }

  /**
   * 軌道の線（ユーザーの要望 2026-12-12、physics/orbitPath）：影響圏の入れ子で決めた親の天体のまわりの接触軌道。
   * 単位は G = 1（R☉・M☉・t₀）なので μ = m + M。線は親の見える位置に付ける。親のない天体（いちばん重い恒星）は線なし
   */
  private orbitLines(ids: readonly number[], only?: ReadonlySet<number>): number[][] {
    const bs = ids.map((id) => ({ id, mass: this.world.body(id)!.derived.mass, pos: this.world.position(id) }));
    // 親はすべての天体から決め、線は only の天体だけ（なければすべて）
    const par = choosePrimaries(bs);
    return bs.map((b, i) => {
      const j = par[i];
      if (j < 0 || (only && !only.has(b.id))) return [];
      const q = bs[j];
      const v = this.world.velocity(b.id);
      const w = this.world.velocity(q.id);
      const rel = orbitPolyline(
        [b.pos[0] - q.pos[0], b.pos[1] - q.pos[1], b.pos[2] - q.pos[2]],
        [v[0] - w[0], v[1] - w[1], v[2] - w[2]],
        b.mass + q.mass,
        ORBIT_CAPACITY - 1,
      );
      const c = this.seenPos(q.id);
      for (let k = 0; k < rel.length; k += 3) {
        rel[k] += c[0];
        rel[k + 1] += c[1];
        rel[k + 2] += c[2];
      }
      return rel;
    });
  }

  /** 置く面・格子の中心：view では選んだ天体（なければ注視点）、ほかは注視点 */
  private gridCenter(): Float64Vec3 {
    if (this.plane === 'view' && this.selectedId !== null && this.world.indexOf(this.selectedId) >= 0)
      return [...this.world.position(this.selectedId)] as Float64Vec3;
    return this.target();
  }

  render(ctx: EngineContext): void {
    const { post, raster } = this;
    if (!post || !raster) return;
    const w = Math.max(1, ctx.drawingBufferWidth);
    const h = Math.max(1, ctx.drawingBufferHeight);
    this.heightPx = h;
    this.skyCube?.ensureBaked(ctx.renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality(ctx.quality);
    post.setSize(w, h);
    const j = post.beginFrame();
    this.configurePost(post);
    // 岩石惑星の地表の空のシェーダーを近づく前から裏でコンパイルする（ADR 0053）
    if (this.close && !ctx.capture && !this.close.prewarmDone) this.close.prewarm(ctx.renderer, post.sceneTarget, this.rockyRegimes());
    this.updateCamera(w / h);
    // 反応マスク（流星、ADR 0030）は renderClose が流星を描くときだけ入れる
    post.reactiveAlpha = false;
    if (this.exact && this.exactId !== null) {
      this.renderExactSky(ctx.renderer, raster, skyCubeSize(ctx.quality, false));
      if (this.splitPose && this.renderSplit(ctx, this.exact, post.sceneTarget, w, h, j)) {
        // 画面の分割（左：ホバリング、右：落下、ADR 0022 §2.4）
      } else if (this.prepareExact(this.exact, ctx, false, w / h, h)) {
        this.exact.setJitter(j.x, j.y, post.frame);
        this.exact.render(ctx.renderer, post.sceneTarget);
      } else {
        this.clearScene(ctx.renderer, post.sceneTarget);
      }
      post.render(ctx.renderer, this.motion);
      this.drawOverlay();
      return;
    }
    if (this.close && this.closeId !== null) {
      this.renderExactSky(ctx.renderer, raster, skyCubeSize(ctx.quality, false));
      this.renderClose(ctx, post.sceneTarget, w, h, j);
      post.render(ctx.renderer, this.motion);
      this.drawOverlay();
      return;
    }
    this.updateRaster(raster, false);
    const target = post.sceneTarget;
    target.scissorTest = false;
    this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
    ctx.renderer.setRenderTarget(target);
    ctx.renderer.clear(true, true, false);
    ctx.renderer.render(raster.scene, this.camera);
    this.camera.clearViewOffset();
    post.render(ctx.renderer, this.motion);
    this.drawOverlay();
  }

  /** 空の重ね描き（ADR 0033）：天体の名前は立っている天体を除き、カメラからの向きで */
  private drawOverlay(): void {
    if (!this.overlay) return;
    const standId = this.standBody()?.id ?? null;
    const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
    const color: Partial<Record<string, string>> = { star: '#fde68a', planet: '#93c5fd', comet: '#a7f3d0', black_hole: '#e9d5ff', neutron_star: '#bae6fd', white_dwarf: '#e0f2fe' };
    const bodies = this.overlayOpts.bodyNames
      ? this.world.bodies
          .filter((b) => b.spec.id !== standId && this.world.inRailRange(b.spec.id) && !this.hidden.has(b.spec.id))
          // 重い天体から（名前が重なれば重い方を出す）。カーソルの下の天体はいちばん先（近くの重い天体に隠されないように）
          .slice()
          .sort((a, b) => Number(b.spec.id === this.hoverId) - Number(a.spec.id === this.hoverId) || b.derived.mass - a.derived.mass)
          .map((b) => {
            const p = this.seenPos(b.spec.id);
            return {
              dir: [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]],
              name: b.spec.name ? displayBodyName(b.spec.name, lang) : `${translate(lang, `sandbox.classes.${b.spec.class}`)} ${b.spec.id}`,
              color: color[b.spec.class] ?? '#cbd5e1',
              highlight: b.spec.id === this.hoverId,
            };
          })
      : [];
    this.overlay.draw({ camera: this.camera, local: this.standLocal, bodies, marks: this.gridMarks(lang), options: this.overlayOpts, pointing: this.pointingReadout(lang) });
  }

  // ── 自動導入と向きの読み（ADR 0056）────────────────────────

  /** 目標の向き（カメラから、ワールド）。見つからなければ null */
  private gotoDir(t: GotoTarget): number[] | null {
    if (t.kind === 'body') {
      if (!this.world.body(t.id) || t.id === this.standOn) return null;
      const p = this.seenPos(t.id);
      return [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
    }
    const fixed = gotoFixedTarget(t);
    return fixed ? sandboxDirFromRaDec(fixed.raDeg, fixed.decDeg) : null;
  }

  /**
   * 地表・光球に立っているとき、視線（rig の yaw = 方位・pitch = 高度）を目標へ 6°/s で回し、着いたら追い続ける（日周運動・天体の動き）。
   * 手で動かしたら止める。地平線の下なら待つ
   */
  private applyGoto(ctx: EngineContext, dtReal: number): void {
    const t = this.gotoTarget;
    const L = this.standLocal;
    if (!t || !L) return;
    const rig = ctx.cameraRig;
    const last = this.gotoLastSet;
    if (last && (Math.abs(rig.yaw - last.yaw) > 1e-9 || Math.abs(rig.pitch - last.pitch) > 1e-9)) {
      this.gotoTarget = null;
      this.gotoState = null;
      this.gotoLastSet = null;
      return;
    }
    const dir = this.gotoDir(t);
    if (!dir) {
      this.gotoTarget = null;
      this.gotoState = null;
      return;
    }
    const aa = altAzOf(dir, L);
    if (aa.alt < -0.5 * (Math.PI / 180)) {
      this.gotoState = 'below';
      this.gotoLastSet = { yaw: rig.yaw, pitch: rig.pitch };
      return;
    }
    const step = slewStep({ yaw: rig.yaw, pitch: rig.pitch }, { yaw: aa.az, pitch: aa.alt }, this.gotoState === 'tracking' ? Math.PI : SLEW_RATE * Math.max(dtReal, 1e-3));
    rig.yaw = step.yaw;
    rig.pitch = step.pitch;
    this.gotoState = this.gotoState === 'tracking' || step.arrived ? 'tracking' : 'slewing';
    if (step.arrived) this.post?.resetHistory();
    this.gotoLastSet = { yaw: rig.yaw, pitch: rig.pitch };
  }

  /** テレメトリ：視線の方位・高度・赤経・赤緯 [deg] と導入の目標・状態 */
  private pointingState(): Record<string, TelemetryValue> {
    const out: Record<string, TelemetryValue> = { gotoTarget: this.gotoTarget ? gotoTargetKey(this.gotoTarget) : '', gotoState: this.gotoState ?? '' };
    const L = this.standLocal;
    const f = this.look?.fwd;
    if (!L || !f) return out;
    const aa = altAzOf(f, L);
    const rd = raDecOf(f);
    const DEG = 180 / Math.PI;
    return { ...out, pointAz: aa.az * DEG, pointAlt: aa.alt * DEG, pointRa: rd.ra * DEG, pointDec: rd.dec * DEG };
  }

  /** 画面の左上の向きの読み（地表・光球に立つときだけ）と、目標の印 */
  private pointingReadout(lang: Language): OverlayFrame['pointing'] {
    const L = this.standLocal;
    const f = this.look?.fwd;
    if (!L || !f) return undefined;
    const aa = altAzOf(f, L);
    const rd = raDecOf(f);
    const DEG = 180 / Math.PI;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
    const dirName = translate(lang, `sandbox.overlay.dir.${dirs[Math.round((aa.az * DEG) / 45) % 8]}`);
    const lines = [
      translate(lang, 'sandbox.goto.readAltAz', { az: (aa.az * DEG).toFixed(1), dir: dirName, alt: (aa.alt * DEG).toFixed(1) }),
      translate(lang, 'sandbox.goto.readRaDec', { ra: formatRa(rd.ra), dec: formatDec(rd.dec) }),
    ];
    let target: { dir: number[]; label: string } | undefined;
    const t = this.gotoTarget;
    if (t) {
      const name = this.gotoName(t, lang);
      lines.push(translate(lang, `sandbox.goto.state.${this.gotoState ?? 'slewing'}`, { name }));
      const d = this.gotoDir(t);
      if (d) target = { dir: d, label: name };
    }
    return { lines, target };
  }

  private gotoName(t: GotoTarget, lang: Language): string {
    if (t.kind === 'body') {
      const b = this.world.body(t.id);
      return b ? (b.spec.name ? displayBodyName(b.spec.name, lang) : `${translate(lang, `sandbox.classes.${b.spec.class}`)} ${b.spec.id}`) : '';
    }
    return gotoFixedName(t, lang);
  }

  /** 距離の目盛りの円の値（円の手前側、カメラに近い所）。目盛りの線を描くとき（宇宙から見る・撮影でない）だけ */
  private gridMarks(lang: Language): { dir: number[]; text: string }[] {
    if (!this.overlayOpts.distanceGrid || this.closeId !== null || this.exactId !== null || this.obsCamActive) return [];
    const c = this.gridCenter();
    const n = this.planeNormal();
    // 面の中で中心からカメラへ向かう向き（真上から見るときは画面の下向き）
    const rel = [this.camPos[0] - c[0], this.camPos[1] - c[1], this.camPos[2] - c[2]];
    const k = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2];
    let u = [rel[0] - k * n[0], rel[1] - k * n[1], rel[2] - k * n[2]];
    let ul = Math.hypot(u[0]!, u[1]!, u[2]!);
    if (ul < 1e-3 * Math.hypot(rel[0]!, rel[1]!, rel[2]!)) {
      const down = new THREE.Vector3(0, -1, 0).applyQuaternion(this.camera.quaternion);
      const d = down.x * n[0] + down.y * n[1] + down.z * n[2];
      u = [down.x - d * n[0], down.y - d * n[1], down.z - d * n[2]];
      ul = Math.hypot(u[0]!, u[1]!, u[2]!);
    }
    if (!(ul > 0)) return [];
    const key = { km: 'km', rsun: 'rsun', au: 'au', ly: 'ly' } as const;
    return gridRings(this.scale * GRID_STEP_FRACTION).map((r) => {
      const p = [c[0] + (r.radius * u[0]!) / ul, c[1] + (r.radius * u[1]!) / ul, c[2] + (r.radius * u[2]!) / ul];
      return {
        dir: [p[0]! - this.camPos[0], p[1]! - this.camPos[1], p[2]! - this.camPos[2]],
        text: translate(lang, `sandbox.units.${key[r.unit]}`, { v: formatGridValue(r.value) }),
      };
    });
  }

  /**
   * 画面の分割：左半分にホバリング、右半分に落下の観測者を描く（bh-showcase の split と同じ。ポストプロセスは 1 回）。
   * 中性子星のレイトレーサーなど矩形に描けなければ false（全面に落下だけを描く）。
   * strip を与えると撮影の横帯（その行だけ）。
   */
  private renderSplit(
    ctx: EngineContext,
    exact: ExactView,
    target: THREE.WebGLRenderTarget,
    w: number,
    h: number,
    j: { x: number; y: number },
    capture = false,
    seed = 0,
    strip: { y: number; height: number } | null = null,
  ): boolean {
    const half = Math.floor(w / 2);
    const halves = [
      { pose: this.splitPose, x: 0, width: half },
      { pose: null, x: half, width: w - half },
    ];
    for (const hv of halves) {
      if (!this.prepareExact(exact, ctx, capture, hv.width / h, h, hv.pose)) return false;
      // ジッタは半分の幅の NDC で（全面の値を幅の比で直す）
      exact.setJitter((j.x * w) / hv.width, j.y, capture ? seed : this.post?.frame ?? 0);
      const viewport = { x: hv.x, y: 0, width: hv.width, height: h };
      const scissor = strip ? { x: hv.x, y: strip.y, width: hv.width, height: strip.height } : viewport;
      if (!exact.renderRegion(ctx.renderer, target, viewport, scissor)) return false;
    }
    return true;
  }

  // ── 描画の振り分け（ADR 0021）────────────────────────────

  /** 厳密に描ける天体（BH・中性子星）の一覧（id・位置・シュワルツシルト半径 r_s） */
  private exactCandidates(): { id: number; pos: Float64Vec3; rs: number }[] {
    return this.world.bodies
      .filter((b) => exactKindOf(b.spec.class, b.spec.class === 'black_hole' ? b.spec.spin : 0) !== null)
      .map((b) => ({
        id: b.spec.id,
        pos: [...this.world.position(b.spec.id)] as Float64Vec3,
        rs: schwarzschildRadius(b.derived.mass),
      }));
  }

  /** 描画先を黒で消す（未計算の場所にカメラがあるとき） */
  private clearScene(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
  }

  /** どの BH を厳密に描くか（step ごと） */
  private routeExact(): void {
    const prev = this.exactId;
    // 観測者がいれば、その基準の天体を距離に関係なく厳密に描く（ADR 0022 §2.1）
    if (this.exact && this.obsPose && this.observer) this.exactId = this.observer.body;
    else this.exactId = this.exact ? chooseExactBody(this.exactCandidates(), this.camPos, prev) : null;
    if (this.exactId === null) this.exactKind = null;
    // 近接描画（ADR 0024 §2.2）：厳密に描く BH・中性子星がなければ、近い白色矮星・褐色矮星・ガス惑星
    const prevClose = this.closeId;
    const stand = this.standBody();
    if (stand && this.close && !(this.obsPose && this.observer)) {
      // 光球に立つ恒星は距離に関係なく近接描画（厳密な描画より優先）
      this.exactId = null;
      this.exactKind = null;
      this.closeId = stand.id;
    } else this.closeId = this.close && this.exactId === null ? chooseCloseBody(this.closeCandidates(), this.camPos, prevClose) : null;
    if (prev !== this.exactId || prevClose !== this.closeId) this.post?.resetHistory();
  }

  /** 立っている天体：光球（太陽に似た恒星、ADR 0025）か岩石惑星の地表（ADR 0027 V4）。立てなくなったら null */
  private standBody(): { id: number; radius: number; kind: 'sun' | 'rocky' } | null {
    const b = this.standOn !== null ? this.world.body(this.standOn) : undefined;
    const kind = b ? standKindOf(b.spec) : null;
    return b && kind ? { id: b.spec.id, radius: b.derived.radius, kind } : null;
  }

  /** 近接描画できる天体（位置・赤道半径 R☉） */
  private closeCandidates(): { id: number; pos: Float64Vec3; radius: number }[] {
    return this.world.bodies
      .filter((b) => closeKindOf(b.spec) !== null)
      .map((b) => ({ id: b.spec.id, pos: [...this.world.position(b.spec.id)] as Float64Vec3, radius: b.derived.radius }));
  }

  private closeKind(): string | null {
    const b = this.closeId !== null ? this.world.body(this.closeId) : undefined;
    return b ? closeKindOf(b.spec) : null;
  }

  /** 太陽の断面はモデル図なので常に可視光の配色（sun-showcase と同じ、ADR 0025 §2.2） */
  private closeBand(): ObservationBand {
    if (this.closeKind() !== 'sun') return this.band;
    return sunCloseBand(sunCloseMode(this.standBody()?.id === this.closeId, this.starInterior), this.band);
  }

  /** 近接描画のガス惑星を照らす向き：いちばん明るい恒星（R² T⁴ が最大）、なければ compact-objects の固定の向き [ILLUSTRATIVE] */
  private closeLightDir(id: number): [number, number, number] {
    const p = this.world.position(id);
    let best: { L: number; d: [number, number, number] } | null = null;
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || b.derived.teffK === null) continue;
      const L = b.derived.radius ** 2 * b.derived.teffK ** 4;
      const q = this.world.position(b.spec.id);
      const d: [number, number, number] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      if (Math.hypot(...d) > 0 && (!best || L > best.L)) best = { L, d };
    }
    if (!best) return [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z];
    const n = Math.hypot(...best.d);
    return [best.d[0] / n, best.d[1] / n, best.d[2] / n];
  }

  /** 近接描画の岩石惑星に日食の影を落としうる天体（ADR 0029）：いちばん明るい恒星の前にある、恒星・BH 以外の天体 */
  private closeOccluders(id: number): { light: number | null; occ: { pos: [number, number, number]; radius: number; id?: number }[] } {
    const p = this.world.position(id);
    const self = this.world.body(id);
    let star: { L: number; pos: Float64Vec3; radius: number; id: number } | null = null;
    const others: { pos: Float64Vec3; radius: number; id: number }[] = [];
    for (const b of this.world.bodies) {
      if (b.spec.id === id) continue;
      if (b.spec.class === 'star') {
        if (b.derived.teffK === null) continue;
        const L = b.derived.radius ** 2 * b.derived.teffK ** 4;
        if (!star || L > star.L) star = { L, pos: this.world.position(b.spec.id), radius: b.derived.radius, id: b.spec.id };
      } else if (b.spec.class !== 'black_hole' && b.derived.radius > 0) {
        others.push({ pos: this.world.position(b.spec.id), radius: b.derived.radius, id: b.spec.id });
      }
    }
    if (!star || !self) return { light: null, occ: [] };
    return { light: star.id, occ: eclipseOccluders(p, self.derived.radius, star, others) };
  }

  /** 近接描画の岩石惑星の気候（テレメトリ） */
  /** 規則で天体が変わった出来事の知らせ（ADR 0044）：新しい出来事から 8 秒（実時間）出す */
  private eventNotice: { json: string; untilMs: number; serial: number } = { json: '', untilMs: 0, serial: 0 };

  private eventState(): Record<string, TelemetryValue> {
    const w = this.world;
    const now = performance.now();
    if (w.eventSerial !== this.eventNotice.serial) {
      const ev = w.events[w.events.length - 1];
      let entry: Record<string, number | boolean | null> | undefined;
      if (ev?.entry) {
        const sum = entrySummary(ev.entry, ev.specs[1].class === 'comet');
        entry = { v: ev.entry.speedKmS, angle: ev.entry.angleDeg, mt: sum.energyMt, computed: sum.computed, burstKm: sum.airburstKm, ground: sum.reachedGround };
      }
      this.eventNotice = { serial: w.eventSerial, untilMs: ev ? now + 8000 : 0, json: ev ? JSON.stringify({ outcome: ev.outcome, rule: ev.ruleId, a: ev.specs[0], b: ev.specs[1], entry }) : '' };
    }
    return { eventNotice: now < this.eventNotice.untilMs ? this.eventNotice.json : '', eventsCount: w.events.length };
  }

  private rockyState(): Record<string, TelemetryValue> {
    const b = this.closeId !== null && this.closeKind() === 'rocky' ? this.world.body(this.closeId) : undefined;
    if (!b) return { rockyRegime: '' };
    const r = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky!;
    const c = r.climate;
    return { rockyEarth: r.earth, rockyRegime: c.regime, rockyInsolation: c.insolation, rockyTeqK: c.equilibriumK, rockySubstellarK: c.substellarK, rockyEscapeKms: c.escapeKms, rockyLava: c.lava };
  }

  /** 岩石惑星を照らす光（ADR 0027 V4）：恒星ごとの L / d² の和（地球 = 1）と、いちばん強く照らす恒星の有効温度 */
  private planetLight(id: number): PlanetLight {
    const p = this.world.position(id);
    let s = 0;
    let best = { flux: 0, teff: 5772, ang: 0.00465 };
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || b.derived.luminosity === null || b.derived.teffK === null) continue;
      const q = this.world.position(b.spec.id);
      const dAu = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / AU;
      if (!(dAu > 0)) continue;
      const flux = b.derived.luminosity / (dAu * dAu);
      s += flux;
      if (flux > best.flux) best = { flux, teff: b.derived.teffK, ang: Math.asin(Math.min(1, b.derived.radius / (dAu * AU))) };
    }
    return { insolation: s, starTeffK: best.teff, starAngularRadius: best.ang };
  }

  /**
   * 近接描画（ADR 0024）：天体の赤道半径を単位にしたカメラで CompactScene を描く。背景は renderExactSky のキューブマップ。
   * strip を与えると撮影の横帯（その行だけ）。
   */
  private renderClose(
    ctx: EngineContext,
    target: THREE.WebGLRenderTarget,
    w: number,
    h: number,
    jitter: { x: number; y: number } | null,
    strip: { y: number; height: number } | null = null,
  ): void {
    const id = this.closeId!;
    const b = this.world.body(id)!;
    const bp = this.world.position(id);
    const R = b.derived.radius;
    const params = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id));
    const isSun = params.view === 'sun';
    const mode = sunCloseMode(this.standBody()?.id === id, this.starInterior);
    // 光球に立つ地点（ADR 0036 追記）：光球の描画は足元が +y なので、地点の上向きを「自転軸」として回す（光球の模様は一様なので自転の向きは見えない）
    if (isSun && mode === 'photosphere') params.spinAxis = rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg).up;
    const band = this.closeBand();
    const shower = params.view === 'rocky' && this.standBody()?.id === id && params.rocky?.earth ? this.closeMeteors(id) : [];
    const impact = params.view === 'rocky' && this.standBody()?.id === id ? this.closeImpact(id) : null;
    if (this.post && (shower.length > 0 || (impact && impact.flash > 0))) this.post.reactiveAlpha = true;
    // 点にしか見えない惑星・小天体・人工衛星（見かけの等級、ADR 0042 追記）：流星と同じ点の描き方に、流星の残りの枠で
    const points = params.view === 'rocky' && this.standBody()?.id === id && !this.groundExaggerate() ? this.closeSkyPoints(id) : [];
    const meteors = [...shower, ...points].slice(0, METEOR_MAX);
    this.close!.render(ctx.renderer, target, {
      sun: isSun
        ? {
            mode,
            spots: this.spots,
            corona: this.corona,
            probe: this.probeRadius,
            quality: ctx.capture || strip ? SUN_OFFLINE_QUALITY : SUN_QUALITY[ctx.quality],
            rotation: (this.closeClock * SUN_ROTATION_RATE) % (2 * Math.PI),
            walkHead: Math.min(WALK_MAX_STEPS, Math.max(0, (this.closeClock - this.walkStart) * WALK_STEPS_PER_SEC)),
            flare: this.flareRender(id),
          }
        : undefined,
      frame: this.post?.frame ?? 0,
      blocking: ctx.capture !== undefined,
      params,
      camRel: [(this.camPos[0] - bp[0]) / R, (this.camPos[1] - bp[1]) / R, (this.camPos[2] - bp[2]) / R],
      quaternion: this.camera.quaternion,
      fovDeg: this.camera.fov,
      aspect: w / Math.max(h, 1),
      heightPx: h,
      time: params.displayTime ?? this.closeClock,
      band: BAND_INDEX[band],
      bandTheta: BAND_THETA[band],
      sky: this.exact!.skyCubeTexture,
      skyLdr: this.post!.encodeLdr,
      sunDir: this.closeLightDir(id),
      earthCompare: this.earthCompare,
      jitter,
      strip,
      rocky: {
        seed: id,
        atmoSteps: ATMOSPHERE_STEPS[ctx.capture || strip ? 'offline' : ctx.quality],
        eyeHeight: this.standBody()?.id === id && params.view === 'rocky' ? rockyEyeHeight(b.derived, this.eyeAltitudeM()) : null,
        cloudAmount: this.cloudAmount,
        auroraKp: this.effectiveKp(),
        site: standSiteBody(this.site.latDeg, this.site.lonDeg),
        radiusKm: b.derived.radius / KM,
        // 彗星の核・大気のない天体（月など）には風景（海・山並み・町）を置かない（ADR 0037、ADR 0034 追記）
        landscape: params.rocky?.nucleus || params.rocky?.climate.regime === 'airless' ? 0 : landscapeIndex(this.site.landscape),
      },
      occluders: params.view === 'rocky' ? this.closeOccluders(id).occ : [],
      skyBodies: params.view === 'rocky' && this.standBody()?.id === id ? this.closeSkyBodies(id) : [],
      meteors,
      impact,
    });
  }

  /**
   * 地表から見上げる空の近い天体（ADR 0036）：見かけの半径が 1 mrad 以上の惑星・衛星を最大 4 個。日食の遮蔽天体・照らす恒星は除く。
   * 位置・半径は立っている天体の半径の単位（中心から）、自転軸・自転角・見え方
   */
  /**
   * 流星群の源（ADR 0030）：地球型の惑星（isEarthLike）の、照らす恒星に対する位置・速度から、流星群ごとの放射点・速さ・ZHR。
   * 流星群の軌道は太陽系の実際の母天体なので、照らす恒星が太陽に似ている（1 M☉）ときだけ。ほかに散在流星
   */
  private meteorSources(id: number): MeteorSource[] {
    const light = this.closeOccluders(id).light;
    const star = light !== null ? this.world.body(light) : undefined;
    const self = this.world.body(id);
    if (!star || !self || star.spec.class !== 'star' || star.spec.initialMass !== 1) return [];
    const p = this.world.position(id);
    const v = this.world.velocity(id);
    const sp = this.world.position(light!);
    const sv = this.world.velocity(light!);
    const posKm = fromSandbox([(p[0] - sp[0]) / KM, (p[1] - sp[1]) / KM, (p[2] - sp[2]) / KM]);
    const velKms = fromSandbox([(v[0] - sv[0]) * KM_PER_S_PER_UNIT, (v[1] - sv[1]) * KM_PER_S_PER_UNIT, (v[2] - sv[2]) * KM_PER_S_PER_UNIT]);
    const vEsc = Math.sqrt((2 * 6.6743e-20 * self.derived.mass * 1.98892e30) / (self.derived.radius / KM));
    const up = this.standLocal?.up ?? [0, 1, 0];
    const out: MeteorSource[] = [];
    const info: string[] = [];
    METEOR_STREAMS.forEach((s, k) => {
      const enc = streamEncounter(s, GM_SUN_KM3_S2, posKm, velKms);
      if (enc.zhr < 0.5) return;
      // 天頂引力（Schiaparelli）：見かけの放射点を天頂へ寄せる
      let rad = toSandbox(enc.radiant);
      const cz = Math.max(-1, Math.min(1, rad[0] * up[0] + rad[1] * up[1] + rad[2] * up[2]));
      const z = Math.acos(cz);
      const dz = zenithAttraction(z, enc.vg, vEsc);
      if (z > 1e-6 && dz > 0) {
        const t = [up[0] - cz * rad[0], up[1] - cz * rad[1], up[2] - cz * rad[2]];
        const tn = Math.hypot(t[0], t[1], t[2]);
        if (tn > 1e-9) rad = [rad[0] * Math.cos(dz) + (t[0] / tn) * Math.sin(dz), rad[1] * Math.cos(dz) + (t[1] / tn) * Math.sin(dz), rad[2] * Math.cos(dz) + (t[2] / tn) * Math.sin(dz)];
      }
      out.push({ key: s.id, radiant: rad, zhr: enc.zhr, populationIndex: s.populationIndex, entrySpeedKmS: entrySpeed(enc.vg, vEsc), seed: 101 + k });
      info.push(`${s.id}:${enc.zhr.toFixed(0)}`);
    });
    // 散在流星：地球の進む向き（向点）のまわりから、速さ 30 km/s 前後 [APPROXIMATION]
    const vn = Math.hypot(velKms[0], velKms[1], velKms[2]);
    if (vn > 0) {
      const apex = toSandbox([velKms[0] / vn, velKms[1] / vn, velKms[2] / vn]);
      out.push({ key: 'sporadic', radiant: apex, cone: SPORADIC_CONE_RAD, zhr: SPORADIC_ZHR, populationIndex: 3.0, entrySpeedKmS: entrySpeed(30, vEsc), seed: 97 });
      info.push(`sporadic:${SPORADIC_ZHR}`);
    }
    this.meteorInfo = info.join(';');
    return out;
  }

  /**
   * 小惑星の大気突入（ADR 0039）：場面の天体に立っているとき、時刻に合わせた火球の向き・放射照度の比と煙の痕。
   * 痕は突入から TRAIL_LIFE_S 秒残り、幅は広がる。日に照らされた塵は太陽が地平線の上にあるときだけ明るい [ILLUSTRATIVE]
   */
  private closeImpact(id: number): { flashDir: [number, number, number]; flash: number; trail: [number, number, number][]; halfWidth: number; dust: number; glow: number } | null {
    const im = this.impact;
    const b = this.world.body(id);
    const loc = this.standLocal;
    if (!im || im.body !== id || !b || !loc) return null;
    const Rkm = b.derived.radius / KM;
    const key = JSON.stringify(im) + Rkm.toFixed(3);
    if (!this.fireball || this.fireball.key !== key) this.fireball = { key, fb: new Fireball(im, Rkm) };
    const fb = this.fireball.fb;
    const t = this.world.time * T0_SECONDS - im.t0S;
    const TRAIL_LIFE_S = 600;
    if (t < 0 || t > fb.endTime + TRAIL_LIFE_S) return null;
    const { east: e, north: n, up: u } = loc;
    // 観測者の足元（天体の中心から [km]）と、東・北・上 [km] → 天体の中心から、半径の単位
    const world = (p: readonly number[]): [number, number, number] => [
      (u[0] * Rkm + e[0] * p[0] + n[0] * p[1] + u[0] * p[2]) / Rkm,
      (u[1] * Rkm + e[1] * p[0] + n[1] * p[1] + u[1] * p[2]) / Rkm,
      (u[2] * Rkm + e[2] * p[0] + n[2] * p[1] + u[2] * p[2]) / Rkm,
    ];
    let flash = 0;
    let flashDir: [number, number, number] = [0, 0, 1];
    const head = fb.at(Math.min(t, fb.endTime));
    const alive = t <= fb.endTime;
    if (head && alive) {
      const p = head.pos;
      const eye = this.eyeAltitudeM() / 1000;
      const d = Math.hypot(p[0], p[1], p[2] - eye);
      flash = head.powerW / (4 * Math.PI * (d * 1000) ** 2) / SUN_IRRADIANCE_W_M2;
      const dl: [number, number, number] = [p[0] / d, p[1] / d, (p[2] - eye) / d];
      flashDir = [e[0] * dl[0] + n[0] * dl[1] + u[0] * dl[2], e[1] * dl[0] + n[1] * dl[1] + u[1] * dl[2], e[2] * dl[0] + n[2] * dl[1] + u[2] * dl[2]];
    }
    // 痕：高さ 90 km 付近（光り始め）から今の頭（終わった後は最後の点）まで 8 点
    const t0 = fb.trajectory.samples.find((s) => s.altitudeKm < 90)?.t ?? 0;
    const t1 = Math.min(t, fb.endTime);
    const trail: [number, number, number][] = [];
    if (t1 > t0) for (let i = 0; i < 8; i++) trail.push(world(fb.at(t0 + ((t1 - t0) * i) / 7)!.pos));
    const age = Math.max(0, t - fb.endTime);
    const sunUp = this.closeSunElevationUp(id);
    return {
      flashDir,
      flash,
      trail,
      // 半幅 0.3 km から、乱流で 1 秒に約 5 m 広がる [ILLUSTRATIVE]
      halfWidth: (0.3 + 0.005 * Math.max(0, t - t0)) / Rkm,
      dust: 0.25 * 1.8 * sunUp * Math.exp(-age / 400),
      glow: alive ? 2 : 2 * Math.exp(-age / 3),
    };
  }

  /** 立つ地点の太陽の高さによる昼の割合（−6°〜+6° で 0 → 1） */
  private closeSunElevationUp(id: number): number {
    const light = this.closeOccluders(id).light;
    const up = this.standLocal?.up;
    if (light === null || !up) return 0;
    const sp = this.world.position(light);
    const p = this.world.position(id);
    const d = [sp[0] - p[0], sp[1] - p[1], sp[2] - p[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    const s = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / l;
    return Math.min(1, Math.max(0, (s + 0.1) / 0.2));
  }

  /** いま光っている流星（ADR 0030）：天体の中心から、赤道半径の単位 */
  private closeMeteors(id: number): MeteorDraw[] {
    const b = this.world.body(id);
    const up = this.standLocal?.up;
    if (!b || !up) return [];
    const Rkm = b.derived.radius / KM;
    const list = this.meteorField.active(this.meteorSources(id), [up[0], up[1], up[2]], Rkm, this.world.time * T0_SECONDS, this.meteorBoost);
    const s = 1 / Rkm;
    return list.map((m) => ({ ...m, head: [m.head[0] * s, m.head[1] * s, m.head[2] * s], tail: [m.tail[0] * s, m.tail[1] * s, m.tail[2] * s] }));
  }

  /** 見かけの等級の計算の前の値（天体ごとの直径・幾何アルベド・位相の形。配置が変わったら作り直す） */
  private pointLookCache = { version: -1, map: new Map<number, { H: number; law: PhaseLaw; p: number }>() };

  /**
   * 地表から見た、点にしか見えない天体（ADR 0042 追記）：光る天体・彗星（コマを描く）・円盤で描く天体・立っている天体を除き、
   * 照らす恒星の光の反射の見かけの等級（光時間の位置、恒星の光度、立っている天体やほかの惑星の影）が 7.5 等（望遠鏡では限界等級）より明るいものを明るい順に。
   * 頭と尾は同じ点（観測者から視線の先 10⁴ 半径）、速さ −1 で惑星の色にする。
   * 惑星は実際の光の量も渡す（ADR 0051）：望遠鏡で木星の面に並ぶガリレオ衛星の明るさ、木星の影での食、木星の前を通るか後ろに隠れるか、
   * 木星の面に落ちる影。円盤で描いている衛星は影だけを落とす（光の量 0、等級 99）
   */
  private closeSkyPoints(id: number): MeteorDraw[] {
    const self = this.world.body(id);
    if (!self) return [];
    const R = self.derived.radius;
    const o = this.closeOccluders(id);
    if (o.light === null) return [];
    const star = this.world.body(o.light)!;
    const sunPos = this.world.position(o.light);
    const starR = star.derived.radius;
    const lum = star.derived.luminosity ?? 1;
    const skip = new Set<number>([id, o.light]);
    const disks = this.closeSkyBodies(id);
    for (const c of disks) skip.add(c.id);
    if (this.pointLookCache.version !== this.world.version) this.pointLookCache = { version: this.world.version, map: new Map() };
    const cache = this.pointLookCache.map;
    const bp = this.world.position(id);
    const obsRel = [(this.camPos[0] - bp[0]) / R, (this.camPos[1] - bp[1]) / R, (this.camPos[2] - bp[2]) / R];
    // 衛星を食にする惑星（光時間の位置）
    const shadowers = this.world.bodies
      .filter((b) => b.spec.class === 'planet' && b.spec.id !== id && b.spec.id !== o.light)
      .map((b) => ({ id: b.spec.id, pos: this.seenPos(b.spec.id), r: b.derived.radius }));
    const limit = this.scopeOn ? Math.max(7.5, this.scopeView().limitingMag) : 7.5;
    const out: MeteorDraw[] = [];
    const sunRadAt = (p: readonly number[]): number => Math.asin(Math.min(1, starR / Math.max(Math.hypot(sunPos[0] - p[0], sunPos[1] - p[1], sunPos[2] - p[2]), starR)));
    for (const b of this.world.bodies) {
      const bid = b.spec.id;
      if (b.derived.teffK !== null || b.spec.class === 'comet' || b.spec.class === 'black_hole' || !this.world.inRailRange(bid)) continue;
      if (b.spec.class !== 'planet' && b.spec.class !== 'probe') continue;
      const p = this.seenPos(bid);
      const toObs = [this.camPos[0] - p[0], this.camPos[1] - p[1], this.camPos[2] - p[2]];
      const ro = Math.hypot(toObs[0], toObs[1], toObs[2]);
      if (!(ro > 0)) continue;
      const dir = [-toObs[0] / ro, -toObs[1] / ro, -toObs[2] / ro];
      const head: Vec3 = [obsRel[0] + dir[0] * 1e4, obsRel[1] + dir[1] * 1e4, obsRel[2] + dir[2] * 1e4];
      if (skip.has(bid)) {
        // 円盤で描いている天体は影だけ（立っている天体・恒星は除く）
        if (bid !== id && bid !== o.light && b.spec.class === 'planet') {
          out.push({ head, tail: head, mag: 99, speedKmS: -1, point: { flux: 0, front: true, dist: ro / R, radius: b.derived.radius / R, sunRad: sunRadAt(p) } });
        }
        continue;
      }
      const toSun = [sunPos[0] - p[0], sunPos[1] - p[1], sunPos[2] - p[2]];
      const rs = Math.hypot(toSun[0], toSun[1], toSun[2]);
      if (!(rs > 0)) continue;
      const alpha = Math.acos(Math.max(-1, Math.min(1, (toSun[0] * toObs[0] + toSun[1] * toObs[1] + toSun[2] * toObs[2]) / (rs * ro))));
      let mag: number;
      let look: { H: number; law: PhaseLaw; p: number } | undefined;
      if (b.spec.class === 'planet') {
        look = cache.get(bid);
        if (!look) {
          const prm = closeViewParams(b.spec, b.derived, 0, this.planetLight(bid));
          const lk = skyBodyLook(prm.view, prm.rocky?.climate.regime ?? null, prm.rocky?.earth ?? false, prm.rocky?.moon ?? false, prm.map, prm.known);
          look = { H: absoluteMagnitude((2 * b.derived.radius) / KM, lk.geometric), law: lk.mode === 'lambert' || lk.mode === 'earth' ? 'lambert' : 'hg', p: lk.geometric };
          cache.set(bid, look);
        }
        mag = reflectedMagnitude(look.H, rs / AU, ro / AU, alpha, look.law);
      } else {
        mag = satelliteMagnitude(SATELLITE_STD_MAG[b.spec.name] ?? DEFAULT_PROBE_STD_MAG, ro / KM, alpha);
      }
      // 恒星の光度（太陽 = 1）と、立っている天体の影（人工衛星が地球の影に入る）・ほかの惑星の影（木星の影に入る衛星）
      mag -= 2.5 * Math.log10(Math.max(lum, 1e-12));
      let vis = eclipseVisibility(p, sunPos, starR, bp, R);
      for (const s of shadowers) if (s.id !== bid && vis > 1e-4) vis *= eclipseVisibility(p, sunPos, starR, s.pos, s.r);
      if (!(vis > 1e-4)) continue;
      mag -= 2.5 * Math.log10(vis);
      if (!(mag < limit)) continue;
      const d: MeteorDraw = { head, tail: head, mag, speedKmS: -1 };
      if (look) {
        const phase = look.law === 'lambert' ? lambertPhase(alpha) : hgPhase(alpha);
        const flux = skyPointFlux(look.p, Math.min(1, b.derived.radius / ro), phase) * vis;
        const front = pointInFront(dir, ro / R, disks, obsRel);
        d.point = { flux, front, dist: ro / R, radius: b.derived.radius / R, sunRad: sunRadAt(p) };
      }
      out.push(d);
    }
    return out.sort((a, b) => a.mag - b.mag);
  }

  /** 世界にある岩石惑星の気候の区分（シェーダーを先にコンパイルする、ADR 0053） */
  private rockyRegimes(): PlanetRegime[] {
    const out = new Set<PlanetRegime>();
    for (const b of this.world.bodies) {
      if (closeKindOf(b.spec) !== 'rocky' || b.spec.class !== 'planet') continue;
      const r = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky?.climate.regime;
      if (r) out.add(r);
    }
    return [...out];
  }

  /**
   * 地表から見る空で、点にしか見えない惑星・衛星を見やすく（大きな目印で）描くか。望遠鏡をのぞいているときは「見やすく表示」でも実際の点で描く
   * （ADR 0051：目印は全天のキューブマップ（0.18°/画素）に焼くので、高い倍率では薄く広がって木星の衛星が見えなかった）
   */
  private groundExaggerate(): boolean {
    return this.exaggerate && !this.scopeOn;
  }

  /** 実際の地図で描いている惑星（近接描画の天体と、地表から円盤で見える天体） */
  private planetMapsShown(): Set<PlanetMap> {
    const out = new Set<PlanetMap>();
    if (this.closeId === null) return out;
    const b = this.world.body(this.closeId);
    const m = b ? planetMapOf(b.spec, b.derived) : null;
    if (m) out.add(m);
    if (this.standBody()?.id === this.closeId && this.closeKind() === 'rocky') {
      for (const c of this.closeSkyBodies(this.closeId)) if (c.mode === 'mars' || c.mode === 'jupiter' || c.mode === 'saturn') out.add(c.mode);
    }
    return out;
  }

  private closeSkyBodies(id: number): CloseSkyBody[] {
    const self = this.world.body(id);
    if (!self) return [];
    const R = self.derived.radius;
    const o = this.closeOccluders(id);
    const exclude = new Set<number>();
    if (o.light !== null) exclude.add(o.light);
    for (const c of o.occ) if (c.id !== undefined) exclude.add(c.id);
    const p = this.world.position(id);
    // 点の天体と同じ光時間の位置（ADR 0051）：木星と衛星の位置の関係を揃える
    const cands = this.world.bodies
      .filter((b) => b.spec.id !== id && b.spec.class === 'planet')
      .map((b) => {
        const q = this.seenPos(b.spec.id);
        return { id: b.spec.id, pos: [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as [number, number, number], radius: b.derived.radius };
      });
    // 望遠鏡で画素より大きく見える惑星も円盤で描く（ADR 0050）
    // 視野の中の天体を先に（対角の半角）
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const halfAngle = Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * Math.hypot(1, this.camera.aspect));
    const view = { dir: [fwd.x, fwd.y, fwd.z], halfAngle };
    return selectSkyBodies([0, 0, 0], cands, exclude, skyBodyMinRad(this.pixelAngle()), view).map((c) => {
      const b = this.world.body(c.id)!;
      const prm = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(c.id));
      const look = skyBodyLook(prm.view, prm.rocky?.climate.regime ?? null, prm.rocky?.earth ?? false, prm.rocky?.moon ?? false, prm.map, prm.known);
      // その天体から見た恒星の向き（ADR 0051）
      let sunDir: [number, number, number] | undefined;
      if (o.light !== null) {
        const sp = this.world.position(o.light);
        const q = [sp[0] - p[0] - c.pos[0], sp[1] - p[1] - c.pos[1], sp[2] - p[2] - c.pos[2]];
        const n = Math.hypot(q[0], q[1], q[2]);
        if (n > 0) sunDir = [q[0] / n, q[1] / n, q[2] / n];
      }
      // ガス惑星の自転角は近接描画（uTime · uSpinRate）と同じ
      const gasSpin = prm.displayTime !== null ? (prm.displayTime * prm.spinRate) % (2 * Math.PI) : 0;
      return {
        id: c.id,
        pos: [c.pos[0] / R, c.pos[1] / R, c.pos[2] / R],
        radius: c.radius / R,
        spinAxis: prm.spinAxis,
        spin: prm.rocky?.spin ?? gasSpin,
        mode: look.mode,
        albedo: look.albedo,
        oblate: prm.oblate,
        ring: prm.ring,
        sunDir,
      };
    });
  }

  /** 厳密に描く BH・近接描画の天体以外を、カメラの位置からの全天キューブマップへ（◆・格子は描かない） */
  private renderExactSky(renderer: THREE.WebGLRenderer, raster: SandboxScene, size: number): void {
    const skip = this.exactId ?? this.closeId;
    // 岩石惑星の地表に立つときは、照らす恒星と日食の遮蔽天体を地表の空のシェーダーが描くので、キューブマップには描かない（ADR 0029）
    const drawnBySky = new Set<number>();
    if (this.exactId === null && this.closeId !== null && this.standBody()?.id === this.closeId && this.closeKind() === 'rocky') {
      const o = this.closeOccluders(this.closeId);
      if (o.light !== null) drawnBySky.add(o.light);
      for (const c of o.occ) if (c.id !== undefined) drawnBySky.add(c.id);
      // 画素ごとに描く空の近い天体（ADR 0036）
      for (const c of this.closeSkyBodies(this.closeId)) drawnBySky.add(c.id);
      // 見やすくしないときは、光らない惑星・探査機は地表の空のシェーダーが見かけの等級の点で描く（ADR 0042 追記）
      if (!this.groundExaggerate()) {
        for (const b of this.world.bodies) if (b.derived.teffK === null && (b.spec.class === 'planet' || b.spec.class === 'probe')) drawnBySky.add(b.spec.id);
      }
    }
    // 軌道の線は背景のキューブマップに焼かない（地表から見ると角ばった青い線が空に出た。ユーザーの指摘 2026-12-12）
    const bodies = this.renderBodies()
      .filter((b) => b.id !== skip && !drawnBySky.has(b.id))
      .map((b) => (b.orbit || b.highlight ? { ...b, orbit: undefined, highlight: false } : b));
    raster.update({
      bodies,
      camPos: this.camPos,
      scale: this.scale,
      // キューブマップの 1 面は 90°
      pixelAngle: 2 / size,
      exaggerate: this.exaggerate,
      minBodyPx: 1,
      exaggerateStars: false,
      selectedId: null,
      // 近接描画の背景は実際の空なので目印の輪を描かない（太陽のまわりの輪に見えた）。厳密な BH の背景では位置の目印として残す
      markers: this.exactId !== null,
      grid: null,
      comets: this.cometInputs(),
      debris: this.debrisInputs(),
      band: BAND_INDEX[this.band],
      bandTheta: BAND_THETA[this.band],
    });
    // 星表の点の星はキューブマップに焼かない（使う側が画面の解像度で描く）
    skyCatalogUniforms.uStarPoints.value = 0;
    this.exact!.renderSkyCube(renderer, raster.scene, size);
    skyCatalogUniforms.uStarPoints.value = 1;
  }

  /**
   * レイトレーサーの天体・観測者・時刻・品質（ADR 0021 §2.2・§3）。カメラが未計算の場所（カー BH の地平面の内側・
   * 中性子星の内部）にあれば false（描かない）。
   */
  private prepareExact(
    exact: ExactView,
    ctx: EngineContext,
    capture: boolean,
    aspect: number,
    heightPx: number,
    poseOverride: ObserverPose | null = null,
  ): boolean {
    const id = this.exactId!;
    const b = this.world.body(id)!;
    const spec = b.spec;
    const kind = exactKindOf(spec.class, spec.class === 'black_hole' ? spec.spin : 0)!;
    const rs = schwarzschildRadius(b.derived.mass);
    const chi = spec.class === 'black_hole' ? spec.spin : 0;
    // カーは長さ r_g = r_s / 2（M = 1）、他は R_s = 1
    const unit = kind === 'kerr' ? rs / 2 : rs;
    const bodyPos = this.world.position(id);
    const u = toRaytracerUnits({ camPos: this.camPos, bhPos: [...bodyPos] as Float64Vec3, rs: unit, c: C, time: this.world.time });
    const v = this.world.velocity(id);
    const beta: Float64Vec3 = [v[0] / C, v[1] / C, v[2] / C];
    const starRadiusRs = kind === 'neutron_star' ? b.derived.radius / rs : 0;
    let obs: { kind: CameraObserverKind; tetrad: ReturnType<typeof cameraObserver>['tetrad'] | null };
    const pose = poseOverride ?? this.obsPose;
    if (pose && this.observer?.body === id) {
      // シーンの観測者（ADR 0022）：位置とテトラッドは基準の天体の時空で厳密に決めたもの（分割の左はホバリング）
      u.pos = pose.pos;
      const k: CameraObserverKind = poseOverride ? 'hover' : this.observer.mode;
      obs = pose.tetrad ? { kind: k, tetrad: pose.tetrad } : { kind: 'uncomputed', tetrad: null };
    } else if (kind === 'kerr') obs = kerrCameraObserver(u.pos, chi, beta);
    else if (kind === 'neutron_star' && Math.hypot(...u.pos) <= starRadiusRs) obs = { kind: 'uncomputed', tetrad: null };
    else obs = cameraObserver(u.pos, beta);
    this.exactKind = obs.kind;
    if (!obs.tetrad) return false;
    const e = this.camera.matrixWorld.elements;
    const right: Float64Vec3 = [e[0], e[1], e[2]];
    const up: Float64Vec3 = [e[4], e[5], e[6]];
    const fwd: Float64Vec3 = [-e[8], -e[9], -e[10]];
    exact.setBody(this.exactBodyParams(kind, b.spec, b.derived.mass, chi, starRadiusRs, u.time, bodyPos));
    // 惑星の地表に立つ観測者（ADR 0022 §2.4）
    const sp = !poseOverride && kind === 'schwarzschild' && this.obsRt && this.observer?.body === id ? surfacePose(this.obsRt, this.observer) : null;
    exact.setSurface(sp ? { ...sp, disk: b.spec.class === 'black_hole' && b.spec.disk === 1 } : null);
    // 時計のビーコン（ADR 0023）：時計の基準の BH を描くときだけ
    const clocksOn = kind === 'schwarzschild' && this.clockSet !== null && this.clockBody()?.id === id;
    exact.setClocks(clocksOn ? { set: this.clockSet!, version: this.clockVersion, T: this.clockT, tick: this.clockTick } : null);
    exact.setCommon({ quality: ctx.quality, capture, time: u.time, realTime: ctx.elapsedSeconds, band: BAND_INDEX[this.band], bandTheta: BAND_THETA[this.band], grid: this.grid });
    exact.setObserver({ pos: u.pos, tetrad: obs.tetrad, fwd, right, up, fovDeg: this.camera.fov, aspect, heightPx });
    return true;
  }

  /**
   * 円盤・ジェット・パルサーの描画の値（ADR 0021 §5）。どれも世界の座標時から決める（撮影でも決定的）。
   *   カー：傾いた円盤の歳差 Ω_LT(r_p = 4 r_g)（kerr-bh と同じ）、角度 = Ω_LT · t [r_g/c]
   *   中性子星：自転の位相 2π f t（t は秒。表示のための減速はしない。速すぎると時間の速さによっては止まって見える）、
   *            ビームの見かけの強さはカメラの方位・仰角からの灯台モデル（compact-objects と同じ）
   */
  private exactBodyParams(
    kind: ReturnType<typeof exactKindOf>,
    spec: BodySpec,
    massSolar: number,
    chi: number,
    starRadiusRs: number,
    timeUnits: number,
    bodyPos: readonly number[],
  ): ExactBody {
    const base: ExactBody = { kind: kind!, chi, starRadiusRs, massSolar };
    if (spec.class === 'black_hole') {
      const tilt = THREE.MathUtils.degToRad(spec.diskTiltDeg);
      const precRate = kind === 'kerr' && tilt > 0 ? lenseThirringPrecessionRate(PRECESSION_RADIUS, chi) : 0;
      return { ...base, disk: spec.disk === 1, jet: spec.jet === 1, tiltRad: kind === 'kerr' ? tilt : 0, precRate, precAngle: (precRate * timeUnits) % (2 * Math.PI) };
    }
    if (spec.class === 'neutron_star' && spec.spinHz > 0) {
      const tSec = this.world.time * T0_SECONDS;
      const turns = spec.spinHz * tSec;
      const phase = 2 * Math.PI * (turns - Math.floor(turns));
      const rel = [this.camPos[0] - bodyPos[0], this.camPos[1] - bodyPos[1], this.camPos[2] - bodyPos[2]];
      const elevation = Math.asin(Math.max(-1, Math.min(1, rel[1] / Math.max(Math.hypot(rel[0], rel[1], rel[2]), 1e-30))));
      const magTiltRad = THREE.MathUtils.degToRad(spec.magneticTiltDeg);
      return {
        ...base,
        phase,
        magTiltRad,
        beamFlux: pulsarBeamFlux(phase - Math.atan2(rel[0], rel[2]), elevation, magTiltRad, BEAM_HALF_ANGLE),
        betaEq: equatorialSurfaceSpeed(spec.spinHz, spec.radiusKm, compactness(massSolar, spec.radiusKm)),
      };
    }
    return base;
  }

  /** 像の揺れと大きさのゆらぎの過程（ADR 0050）と、前に進めた時刻 [ms] */
  private readonly scopeTilt = seeingJitter(0x5ee1);
  private readonly scopeBoil = seeingJitter(0xb011);
  private scopeJitterMs = 0;
  private scopeJ = { x: 0, y: 0, boil: 0 };

  /** live：画面の描画（像の揺れを実時間で進める）。書き出しは揺れなし */
  private configurePost(post: HdrPostPipeline, live = true): void {
    // 近接描画は compact-objects・sun-showcase の波長ごとの露出（ADR 0024 §2.4・ADR 0025 §2.3）
    const sun = this.closeKind() === 'sun';
    const band = this.closeId !== null ? this.closeBand() : this.band;
    post.exposure = this.closeId === null ? 1 : sun ? SUN_BAND_EXPOSURE[band] : CLOSE_BAND_EXPOSURE[band];
    // 光球に立つ：足元の光球に目が慣れた明るさ（中心は白く飛ぶ手前、地平線は周縁減光で暗く赤い）。灰色の地面は熱く見えなかった（ユーザーの指摘 2026-12-12）
    if (sun && this.standBody()?.id === this.closeId && !this.starInterior) post.exposure *= PHOTOSPHERE_STAND_EXPOSURE;
    post.band = BAND_INDEX[band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = sun ? 0.35 : 0.45;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = sun ? 0.25 : 0.18;
    // 望遠鏡（ADR 0046）：星の像のぼかし・視野の円・倒立像
    if (this.scopeOn) {
      const v = this.scopeView();
      // 像の形（ADR 0050）：回折の芯 + 短時間露光のシーイングのぼかし、像の揺れ、エアリー環、スパイダーの光条
      const arcsecPerPx = ((v.trueFovDeg / SCOPE_CIRCLE) * 3600) / Math.max(this.heightPx, 1);
      if (live) {
        const now = performance.now();
        const dt = this.scopeJitterMs > 0 ? Math.min(0.2, (now - this.scopeJitterMs) / 1000) : 0;
        this.scopeJitterMs = now;
        const t = this.scopeTilt.step(dt, tiltTimeS(this.scopeSetup.apertureMm));
        const b = this.scopeBoil.step(dt, 0.12);
        this.scopeJ = { x: t.x, y: t.y, boil: b.x };
      }
      const j = live ? this.scopeJ : { x: 0, y: 0, boil: 0 };
      const psf = scopePsfPost(this.scopeSetup, this.scopeAtmo(), arcsecPerPx, j);
      post.scope = { ...psf, radius: SCOPE_CIRCLE, flip: !this.scopeErect };
      // 面の明るさ（射出瞳 / 7 mm）² は露出に掛けない：目は暗さに順応する（月は 300 倍でも眩しい）。テレメトリに出すだけ
      post.vignette = 0;
    } else post.scope = null;
  }

  /** 近接描画しているのが地球（isEarthLike）で、オーロラを描くか */
  /** パネルを出すか（地球と恒星がいるか）。天体の数が変わったときだけ調べ直す */
  private swAvailCache: { n: number; v: boolean } | null = null;
  private earthAndSunCached(): boolean {
    const n = this.world.bodies.length;
    if (this.swAvailCache?.n !== n) this.swAvailCache = { n, v: this.earthAndSun() !== null };
    return this.swAvailCache.v;
  }

  /** 地球（isEarthLike）と、それをいちばん強く照らす恒星（宇宙天気の打ち出し元）。太陽からの距離 [km] */
  private earthAndSun(): { earthId: number; sunId: number; dKm: number } | null {
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'planet') continue;
      if (closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky?.earth !== true) continue;
      const p = this.world.position(b.spec.id);
      let best: { L: number; d: number; id: number } | null = null;
      for (const s of this.world.bodies) {
        if (s.spec.class !== 'star' || s.derived.luminosity === null) continue;
        const q = this.world.position(s.spec.id);
        const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        const L = s.derived.luminosity / (d * d);
        if (!best || L > best.L) best = { L, d, id: s.spec.id };
      }
      if (best) return { earthId: b.spec.id, sunId: best.id, dKm: best.d / KM };
    }
    return null;
  }

  /**
   * CME の元のフレア（ADR 0049）：打ち出しの時刻に始まる。場所は恒星から地球への向きを CME の角度だけ回した経度・緯度 15°（慣性系）。
   * 始まって FLARE_SHOW_S を過ぎたら描かない
   */
  private flareNow(): { sunId: number; site: [number, number, number]; axis: [number, number, number]; tS: number; st: FlareState; radiusKm: number } | null {
    if (!this.cme) return null;
    const tS = this.world.time * T0_SECONDS - this.cme.t0S;
    const st = flareState(this.cme.flareFlux, tS);
    if (!st || tS > FLARE_SHOW_S) return null;
    const es = this.earthAndSun();
    if (!es) return null;
    const sb = this.world.body(es.sunId);
    if (!sb || standKindOf(sb.spec) !== 'sun') return null;
    const pe = this.world.position(es.earthId);
    const ps = this.world.position(es.sunId);
    const { site, axis } = flareSiteFrame([pe[0] - ps[0], pe[1] - ps[1], pe[2] - ps[2]], this.cme.offsetDeg);
    return { sunId: es.sunId, site, axis, tS, st, radiusKm: sb.derived.radius / KM };
  }

  /** 光球の描画に渡すフレアの値（長さは恒星の半径の単位） */
  private flareRender(id: number): SunFlareRender | null {
    const fl = this.flareNow();
    if (!fl || fl.sunId !== id || !this.cme) return null;
    const F = this.cme.flareFlux;
    const R = fl.radiusKm;
    const strength = Math.max(0.3, Math.min(1.8, 0.6 + 0.4 * Math.log10(F / 1e-5)));
    return {
      site: fl.site,
      axis: fl.axis,
      halfSep: fl.st.ribbonHalfSepKm / R,
      halfLen: fl.st.ribbonHalfLengthKm / R,
      s0: RIBBON_START_KM / R,
      vt: (ribbonSpeedKmS(F) * RIBBON_TAU_S) / R,
      tauS: RIBBON_TAU_S,
      tS: fl.tS,
      impulsive: fl.st.impulsive,
      ribbonGain: strength * (1.8 * Math.sqrt(fl.st.shape) + 0.5 * Math.min(1, fl.st.shape * 10)),
      whiteLight: fl.st.whiteLight,
      arcadeGain: FLARE_ARCADE_GAIN * strength,
      spotRad: Math.min(0.03, 0.014 * (F / 1e-4) ** 0.2),
    };
  }

  /** フレアのテレメトリ（ADR 0049） */
  private flareValues(): Record<string, TelemetryValue> {
    const fl = this.flareNow();
    if (!fl) return {};
    const out: Record<string, TelemetryValue> = {
      sbFlarePhase: `@sandbox.flare.phase.${fl.st.phase}`,
      sbFlareGoes: flareClass(fl.st.goesFlux),
      sbFlareRibbonKm: 2 * fl.st.ribbonHalfSepKm,
      sbFlareLoopKm: fl.st.hotLoopHeightKm,
      sbFlareWhite: fl.st.whiteLight > 0.01 ? '@sandbox.flare.white.on' : '@sandbox.flare.white.off',
    };
    const stand = this.standBody();
    if (stand?.id === fl.sunId) {
      const up = rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg).up;
      const c = up[0] * fl.site[0] + up[1] * fl.site[1] + up[2] * fl.site[2];
      out.sbFlareDistKm = Math.acos(Math.max(-1, Math.min(1, c))) * fl.radiusKm;
    }
    return out;
  }

  /** 磁気嵐の時系列（CME の設定が変わったときだけ作る。距離は打ち出したときの今の値） */
  private storm(): { tl: StormTimeline; dKm: number } | null {
    if (!this.cme) return null;
    const key = JSON.stringify(this.cme);
    if (this.stormCache?.key !== key) {
      const es = this.earthAndSun();
      if (!es) return null;
      this.stormCache = { key, tl: stormTimeline(this.cme, es.dKm), dKm: es.dKm };
    }
    return this.stormCache;
  }

  /** オーロラに使う Kp：設定の値と、磁気嵐の Kp の大きい方（オーロラを切っていれば null） */
  private effectiveKp(): number | null {
    if (this.auroraKp === null) return null;
    const st = this.storm();
    if (!st || !this.cme) return this.auroraKp;
    const now = stormAt(this.cme, st.tl, this.world.time * T0_SECONDS - this.cme.t0S);
    return Math.max(this.auroraKp, now.kp ?? 0);
  }

  /** 宇宙天気のテレメトリ（ADR 0048） */
  private spaceWeatherValues(): Record<string, TelemetryValue> {
    const st = this.storm();
    if (!this.cme || !st) return {};
    const t = this.world.time * T0_SECONDS - this.cme.t0S;
    const now = stormAt(this.cme, st.tl, t);
    const out: Record<string, TelemetryValue> = {
      sbSwPhase: `@sandbox.spaceWeather.phase.${now.phase}`,
      sbSwFlare: flareClass(this.cme.flareFlux),
    };
    // X 線は光の速さで届き、フレアの間（約 1 時間）だけ昼の側の短波が途絶える
    const tx = t - st.dKm / C_KM_S;
    if (tx >= 0 && tx < 3600) out.sbSwRScale = `R${radioBlackoutScale(this.cme.flareFlux)}`;
    if (now.phase === 'transit' || now.phase === 'miss') {
      out.sbSwCmeAu = now.cmeKm / AU_KM;
      out.sbSwCmeKmS = now.cmeKmS;
    }
    if (now.phase === 'transit') out.sbSwEtaH = (st.tl.arrivalS - t) / 3600;
    if (st.tl.hits) {
      out.sbSwTransitH = st.tl.arrivalS / 3600;
      out.sbSwArrivalKmS = st.tl.arrivalKmS;
      out.sbSwMinDst = st.tl.minDst;
    }
    if (now.dst !== null) out.sbSwDst = now.dst;
    if (now.kp !== null) {
      out.sbSwKp = now.kp;
      out.sbSwGScale = `G${stormScale(now.kp)}`;
    }
    return out;
  }

  private auroraVisibleBody(): boolean {
    if (this.auroraKp === null || this.closeId === null || this.closeKind() !== 'rocky') return false;
    const b = this.world.body(this.closeId);
    return !!b && closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky?.earth === true;
  }

  /** オーロラのテレメトリ（ADR 0047）：地球に立つとき、立つ地点の地磁気緯度・真夜中のオーバルの赤道側の境・見え方の目安 */
  private auroraValues(): Record<string, TelemetryValue> {
    const stand = this.standBody();
    if (this.auroraKp === null || !stand || stand.id !== this.closeId || !this.auroraVisibleBody()) return {};
    const ml = magLatDeg(bodyVector(this.site.latDeg, this.site.lonDeg));
    return {
      sbAuroraKp: this.effectiveKp() ?? this.auroraKp,
      sbAuroraMagLat: ml,
      sbAuroraOvalDeg: ovalBoundsDeg(0, this.effectiveKp() ?? this.auroraKp).eqDeg,
      sbAuroraSight: `@sandbox.aurora.sight.${auroraSightAtMidnight(ml, this.effectiveKp() ?? this.auroraKp)}`,
    };
  }

  /** 望遠鏡の見え方。シーイングは大気のある天体の地表に立つときだけ */
  private scopeView(): TelescopeView {
    return telescopeView(this.scopeSetup, this.scopeAtmo());
  }

  private scopeAtmo(): boolean {
    const stand = this.standBody();
    if (stand?.kind !== 'rocky') return false;
    const b = this.world.body(stand.id);
    return !!b && closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky?.climate.regime !== 'airless';
  }

  /** 望遠鏡のテレメトリ（ADR 0046） */
  private scopeValues(): Record<string, TelemetryValue> {
    if (!this.scopeOn) return {};
    const v = this.scopeView();
    return {
      sbScopeMag: v.magnification,
      sbScopeTfovArcmin: v.trueFovDeg * 60,
      sbScopeExitPupilMm: v.exitPupilMm,
      sbScopeRayleighArcsec: v.rayleighArcsec,
      sbScopePsfArcsec: v.psfFwhmArcsec,
      sbScopeArcsecPerPx: (v.trueFovDeg / SCOPE_CIRCLE) * 3600 / Math.max(this.heightPx, 1),
      sbScopeSurface: v.surfaceBrightness,
      sbScopeLimitMag: v.limitingMag,
      sbScopeUseful: v.magnification > v.maxUsefulMag ? '@sandbox.telescope.overMag' : v.magnification < v.minUsefulMag ? '@sandbox.telescope.underMag' : '@sandbox.telescope.okMag',
      ...this.scopePsfValues(),
    };
  }

  /** 像の形のテレメトリ（ADR 0050） */
  private scopePsfValues(): Record<string, TelemetryValue> {
    const atmo = this.scopeAtmo();
    const t = this.scopeSetup;
    const app = 0.05;
    const p = scopePsfPost(t, atmo, app, { x: 0, y: 0, boil: 0 });
    const sp = spiderSpikes(t.apertureMm, t.obstruction, t.vaneMm, 4);
    return {
      sbScopeTiltArcsec: atmo ? tiltSigmaArcsec(t.apertureMm, t.seeingArcsec) : 0,
      sbScopeShortArcsec: p.sigmaPx * app * FWHM_PER_SIGMA,
      sbScopeCore: airyRings(t.obstruction, 1).core * (1 - sp.fraction),
      sbScopeSpike: sp.fraction,
    };
  }

  /** 描画する天体と道具（撮影では選択の ◆ と格子を描かない、ADR 0018 §2.3） */
  private updateRaster(raster: SandboxScene, capture: boolean): void {
    raster.update({
      bodies: this.renderBodies(capture),
      camPos: this.camPos,
      scale: this.scale,
      pixelAngle: this.pixelAngle(),
      exaggerate: this.exaggerate,
      selectedId: capture ? null : this.selectedId,
      grid: capture || !this.overlayOpts.distanceGrid ? null : { center: this.gridCenter(), normal: this.planeNormal(), step: this.scale * GRID_STEP_FRACTION },
      comets: this.cometInputs(),
      debris: this.debrisInputs(),
      band: BAND_INDEX[this.band],
      bandTheta: BAND_THETA[this.band],
    });
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（ADR 0018）──────────────────────────────────

  beginCapture(): void {
    this.drag = null;
    this.stepRequested = false;
    this.realtimeBackup = {
      world: this.world.snapshot(),
      obs: this.obsRt,
      contact: this.world.contact,
      time: { ...this.time },
      lastAdvance: this.lastAdvance,
      compactness: this.compactness,
      trails: new Map([...this.trails].map(([id, tr]) => [id, [...tr]])),
      trailClock: this.trailClock,
      trailsCurrent: this.trailVersion === this.world.version,
      selectedId: this.selectedId,
      focusId: this.focusId,
      center: [...this.center] as Float64Vec3,
    };
    // 退避した状態から積分器を作り直して始める（積分器の刻み幅の履歴に依らず、何度撮っても同じ映像にする）
    this.world.restore(this.realtimeBackup.world);
    this.world.contact = this.realtimeBackup.contact;
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.world.restore(b.world);
      this.obsRt = b.obs;
      this.world.contact = b.contact;
      this.time = b.time;
      this.lastAdvance = b.lastAdvance;
      this.compactness = b.compactness;
      this.trails.clear();
      for (const [id, tr] of b.trails) this.trails.set(id, tr);
      this.trailClock = b.trailClock;
      this.trailVersion = b.trailsCurrent ? this.world.version : -1;
      this.selectedId = b.selectedId;
      this.focusId = b.focusId;
      this.center = b.center;
    }
    if (this.post) {
      this.post.sceneTarget.scissorTest = false;
      this.post.releaseOffline();
    }
    this.resetMotion();
  }

  captureCameraSnapshot(ctx: EngineContext): CameraKeyframe {
    const rig = ctx.cameraRig;
    return {
      timeSec: 0,
      view: 'sandbox',
      distance: rig.distance,
      yaw: rig.yaw,
      pitch: rig.pitch,
      target: this.target(),
      fovDeg: this.fovDeg,
    };
  }

  /** 向きと距離だけを当てはめる（注視点は追っている天体に合わせ続ける、ADR 0018 §2.4） */
  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    if (f.view !== 'sandbox') return;
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.setLimits(DISTANCE_LIMITS.min, DISTANCE_LIMITS.max);
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く。nbody-lab と同じ） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster } = this;
    if (!post || !raster) throw new Error('sandbox: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.heightPx = H;
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post, false);
    this.updateCamera(W / Math.max(H, 1));
    this.routeExact();
    const target = post.sceneTarget;
    const strips = stripTiles(H, OFFLINE_STRIP_ROWS);
    if (this.exact && this.exactId !== null) {
      // 厳密に描く BH（ADR 0021）：キューブマップは 1 フレームに 1 回、レイトレーサーを横帯ごとに
      const exact = this.exact;
      this.renderExactSky(renderer, raster, skyCubeSize('ultra', true));
      const ok = this.prepareExact(exact, ctx, true, W / Math.max(H, 1), H);
      post.beginOfflineFrame();
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        if (ok) {
          const [jx, jy] = offlineSampleJitter(s);
          const seed = offlineFrameSeed(o.seedOffset, o.frameIndex, o.samplesPerFrame, s);
          exact.setJitter((2 * jx) / W, (2 * jy) / H, seed);
          for (const strip of strips) {
            // 画面の分割（ADR 0022 §2.4）：横帯ごとに左右の半分を描く
            const split = this.splitPose !== null && this.renderSplit(ctx, exact, target, W, H, { x: (2 * jx) / W, y: (2 * jy) / H }, true, seed, strip);
            if (!split) exact.renderStrip(renderer, target, strip.y, strip.height);
            renderer.setRenderTarget(null);
            await o.yieldToBrowser();
            o.throwIfCancelled();
          }
        } else {
          this.clearScene(renderer, target);
        }
        post.accumulateSample(renderer, s);
      }
      post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
      return;
    }
    if (this.close && this.closeId !== null) {
      // 近接描画（ADR 0024）：キューブマップは 1 フレームに 1 回、横帯ごとに
      this.renderExactSky(renderer, raster, skyCubeSize('ultra', true));
      post.beginOfflineFrame();
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
        for (const strip of strips) {
          this.renderClose(ctx, target, W, H, { x: (2 * jx) / W, y: (2 * jy) / H }, strip);
          renderer.setRenderTarget(null);
          await o.yieldToBrowser();
          o.throwIfCancelled();
        }
        post.accumulateSample(renderer, s);
      }
      post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
      return;
    }
    this.updateRaster(raster, true);

    post.beginOfflineFrame();
    try {
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
        this.camera.setViewOffset(W, H, jx, jy, W, H);
        target.scissorTest = false;
        renderer.setRenderTarget(target);
        renderer.clear(true, true, false);
        for (const strip of strips) {
          target.scissor.set(0, strip.y, W, strip.height);
          target.scissorTest = true;
          renderer.setRenderTarget(target);
          renderer.render(raster.scene, this.camera);
          await o.yieldToBrowser();
          o.throwIfCancelled();
        }
        target.scissorTest = false;
        post.accumulateSample(renderer, s);
      }
    } finally {
      target.scissor.set(0, 0, W, H);
      target.scissorTest = false;
      this.camera.clearViewOffset();
    }
    post.finishOfflineFrame(renderer, o.outTarget, o.frameIndex);
  }

  /** 字幕：座標時（日）・天体の数・いちばん強い重力の GM/(rc²)（ADR 0018 §2.5） */
  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const v = frame.values;
    const items: CaptureSubtitleData['items'] = [
      { key: 'sbSimTime', value: v.sbSimTimeDays },
      { key: 'sbBodies', value: v.sbBodies },
    ];
    if (this.compactness > 0) items.push({ key: 'sbCompactness', value: this.compactness });
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  // ── 画面上の点の解釈（ADR 0014 §2.2）─────────────────────────

  /** 画面の点（NDC）の向き（ワールド、単位ベクトル）。カメラは原点に置いて向きだけを持つ */
  private rayDir(ndcX: number, ndcY: number): Vec3 {
    const cam = this.camera;
    cam.updateMatrixWorld(true);
    const d = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(cam).normalize();
    return [d.x, d.y, d.z];
  }

  pick(ndcX: number, ndcY: number): PickInfo | null {
    const dir = this.rayDir(ndcX, ndcY);
    this.lastPickRay = { origin: [...this.camPos] as Float64Vec3, dir: [...dir] as Vec3 };
    const pa = this.pixelAngle();
    // 天体：見えている大きさ（最小 PICK_MIN_PX）の球と光線の交わり。候補が重なるときの順（ユーザーの指摘 2026-12-12：
    // 地球をダブルクリックしたのに月・人工衛星が選ばれた）：① 実際の円盤の中（いちばん手前）② 見やすく広げた円盤の中（重い方）
    // ③ 円盤の外の拾う幅の中（円盤の縁に近い方、3 画素以内なら重い方）
    let best: { id: number; t: number; rank: number; outPx: number; mass: number } | null = null;
    const better = (c: NonNullable<typeof best>, o: typeof best) => {
      if (!o) return true;
      if (c.rank !== o.rank) return c.rank < o.rank;
      if (c.rank === 0) return c.t < o.t;
      if (c.rank === 1) return c.mass > o.mass || (c.mass === o.mass && c.t < o.t);
      if (Math.abs(c.outPx - o.outPx) > 3) return c.outPx < o.outPx;
      return c.mass > o.mass;
    };
    for (const b of this.world.bodies) {
      if (this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
      const p = this.world.position(b.spec.id);
      const rel: Vec3 = [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
      const dist = len(rel);
      const along = rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2];
      if (!(along > 0)) continue;
      const shown = this.exaggerate && b.spec.class !== 'probe' ? Math.max(b.derived.radius, 4 * pa * dist) : b.derived.radius;
      const rPick = Math.max(shown, PICK_MIN_PX * pa * dist);
      const miss2 = Math.max(0, dist * dist - along * along);
      if (miss2 > rPick * rPick) continue;
      const miss = Math.sqrt(miss2);
      const px = Math.max(pa * dist, 1e-300);
      const c = {
        id: b.spec.id,
        t: along,
        rank: miss <= b.derived.radius ? 0 : miss <= shown ? 1 : 2,
        outPx: (miss - shown) / px,
        mass: b.derived.mass,
      };
      if (better(c, best)) best = c;
    }
    const normal = this.planeNormal();
    const hit = best ? { kind: 'body', index: best.id } : null;
    // 置く面（注視点を通る）との交わり
    const c = this.gridCenter();
    const denom = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2];
    if (Math.abs(denom) < 1e-6) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.edgeOn' };
    const t = ((c[0] - this.camPos[0]) * normal[0] + (c[1] - this.camPos[1]) * normal[1] + (c[2] - this.camPos[2]) * normal[2]) / denom;
    if (!(t > 0)) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.behind' };
    if (t > 200 * this.scale) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.tooFar' };
    const point: [number, number, number] = [this.camPos[0] + t * dir[0], this.camPos[1] + t * dir[1], this.camPos[2] + t * dir[2]];
    return { target: hit, point, normal: [...normal] };
  }

  // ── ドラッグ（ADR 0017 §2.2）────────────────────────────────

  dragStart(ndcX: number, ndcY: number): boolean {
    const id = this.selectedId;
    if (id === null || this.world.indexOf(id) < 0) return false;
    const info = this.pick(ndcX, ndcY);
    if (info?.target?.kind !== 'body' || info.target.index !== id) return false;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const session = DragSession.begin({
      body: [...this.world.position(id)] as Vec3,
      origin: this.camPos,
      dir: this.rayDir(ndcX, ndcY),
      normal: this.planeNormal(),
      viewDir: this.viewDir(),
      viewUp: [up.x, up.y, up.z],
      gridCenter: this.gridCenter(),
    });
    if (!session) return false;
    this.drag = { session, id, key: `drag:${++this.dragSerial}`, timeMs: performance.now(), target: this.target() };
    return true;
  }

  dragMove(ndcX: number, ndcY: number, mods: DragModifiers): void {
    const d = this.drag;
    if (!d || this.world.indexOf(d.id) < 0) return;
    const snap = mods.ctrl ? this.scale * GRID_STEP_FRACTION * SNAP_FRACTION : 0;
    const p = d.session.move(this.camPos, this.rayDir(ndcX, ndcY), { shift: mods.shift, snap });
    if (!p) return;
    const issue = this.world.move(d.id, p, d.key, d.timeMs);
    this.lastIssue = issue;
    if (!issue) this.afterEdit();
  }

  dragEnd(): void {
    if (!this.drag) return;
    this.drag = null;
    this.lastIssue = null;
    this.trails.clear();
  }

  /** 今の状態を時刻 0 のシーンにしたもの（共有・書き出し、ADR 0017 §2.5） */
  private currentScene(): SceneDoc {
    const doc = this.world.toScene();
    doc.view = {
      focus: this.focusId,
      distance: this.scale,
      yawDeg: THREE.MathUtils.radToDeg(this.camYaw),
      elevationDeg: THREE.MathUtils.radToDeg(this.camPitch),
    };
    if (this.fovDeg !== FOV_DEG) doc.view.fovDeg = this.fovDeg;
    if (this.time.mode === 'manual') doc.time = { log10Rate: this.time.log10Rate };
    if (this.observer) doc.observer = { ...this.observer };
    if (this.clocks) doc.clocks = this.clocks.map((c) => ({ ...c }));
    const sunDisplay = !this.spots || !this.corona || this.starInterior || this.probeRadius !== 0.5;
    if (this.band !== 'visible' || this.toneMapping !== 'cinematic' || this.grid || this.earthCompare || sunDisplay) {
      doc.display = { band: this.band, toneMapping: this.toneMapping, grid: this.grid };
      if (this.earthCompare) doc.display.earthCompare = true;
      if (sunDisplay) Object.assign(doc.display, { spots: this.spots, corona: this.corona, starInterior: this.starInterior, probeRadius: this.probeRadius });
    }
    // 雲の量・空の重ね書きは、ほかの表示が既定のままでも保存する（以前は雲の量だけ変えたシーンで消えていた）
    if (this.cloudAmount !== CLOUD_AMOUNT_DEFAULT) (doc.display ??= {}).cloudAmount = this.cloudAmount;
    if (this.auroraKp !== KP_RANGE.default) (doc.display ??= {}).auroraKp = this.auroraKp ?? -1;
    if (this.scopeOn) (doc.display ??= {}).telescope = { ...this.scopeSetup, erect: this.scopeErect };
    if (this.meteorBoost !== 1) (doc.display ??= {}).meteorBoost = this.meteorBoost;
    const ov: NonNullable<SceneDisplay['overlay']> = {};
    for (const k of Object.keys(DEFAULT_OVERLAY) as (keyof OverlayOptions)[]) if (this.overlayOpts[k] !== DEFAULT_OVERLAY[k]) ov[k] = this.overlayOpts[k];
    if (Object.keys(ov).length > 0) (doc.display ??= {}).overlay = ov;
    const stand = this.standBody();
    if (stand) doc.standOn = stand.id;
    if (this.impact) doc.impact = { ...this.impact };
    if (this.cme) doc.cme = { ...this.cme };
    const dateMs = this.currentDateMs();
    if (dateMs !== null) {
      const iso = parseEpoch(new Date(dateMs).toISOString());
      if (iso) doc.epoch = iso;
    }
    if (this.site.latDeg !== DEFAULT_STAND_SITE.latDeg || this.site.lonDeg !== DEFAULT_STAND_SITE.lonDeg || this.site.altitudeM !== DEFAULT_STAND_SITE.altitudeM || this.site.landscape) doc.site = { ...this.site };
    return doc;
  }

  /** 今の日時 [ms、UTC]：シーンの日時 + 世界の時刻（日時のないシーンは null） */
  private currentDateMs(): number | null {
    return this.epochMs === null ? null : this.epochMs + this.world.time * T0_SECONDS * 1000;
  }

  // ── テレメトリ ────────────────────────────────────────────

  telemetry(): TelemetryFrame {
    const w = this.world;
    const bodies = w.bodies;
    const has = (c: BodyClass) => bodies.some((b) => b.spec.class === c);
    const strong = this.compactness > STRONG_FIELD_COMPACTNESS;
    const badges: BadgeEntry[] = [{ elementKey: 'badges.sbGravity', badge: 'ESTABLISHED' }];
    if (has('probe') || bodies.length > 0) badges.push({ elementKey: 'badges.sbClockRate', badge: 'ESTABLISHED' });
    if (has('star')) badges.push({ elementKey: 'badges.sbStarModel', badge: 'ESTABLISHED' });
    if (bodies.some((b) => b.spec.class === 'white_dwarf' && b.spec.radiusKm === 0)) badges.push({ elementKey: 'badges.sbWdRadius', badge: 'APPROXIMATION' });
    if (has('black_hole')) badges.push({ elementKey: 'badges.sbLensing', badge: 'APPROXIMATION' });
    const exactBody = this.exactId !== null ? this.world.body(this.exactId) : undefined;
    if (exactBody) {
      const k = exactKindOf(exactBody.spec.class, exactBody.spec.class === 'black_hole' ? exactBody.spec.spin : 0);
      if (k === 'kerr') badges.push({ elementKey: 'badges.sbExactKerr', badge: 'ESTABLISHED' });
      else if (k === 'neutron_star') {
        badges.push({ elementKey: 'badges.sbExactNs', badge: 'ESTABLISHED' });
        badges.push({ elementKey: 'badges.sbExactNsSpin', badge: 'APPROXIMATION' });
      } else badges.push({ elementKey: 'badges.sbExactBh', badge: 'ESTABLISHED' });
      badges.push({ elementKey: 'badges.sbExactSky', badge: 'APPROXIMATION' });
      if (this.observer) badges.push({ elementKey: 'badges.sbObserverOneBody', badge: 'APPROXIMATION' });
      // 惑星の地表に立つ観測者の空（bh-showcase と同じ式、ADR 0027 §8）
      if (this.observer?.surface) badges.push({ elementKey: 'badges.surfaceSky', badge: 'APPROXIMATION' });
      if (this.clockSet) badges.push({ elementKey: 'badges.sbClocksOneBody', badge: 'APPROXIMATION' });
    }
    if (this.closeId !== null && this.closeKind() === 'sun') {
      // 太陽の近接描画（ADR 0025）：sun-showcase と同じ模型
      badges.push({ elementKey: 'badges.sbSunModel', badge: 'ESTABLISHED' });
      badges.push({ elementKey: 'badges.sbSunAnyAge', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.solarGranulation', badge: 'ILLUSTRATIVE' });
    } else if (this.closeId !== null && this.closeKind() === 'rocky') {
      // 岩石惑星の近接描画（ADR 0027 V4）
      badges.push({ elementKey: 'badges.sbRockyClimate', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbRockyAtmosphere', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbRockySurface', badge: 'ILLUSTRATIVE' });
      if (this.standBody()?.id === this.closeId) {
        badges.push({ elementKey: 'badges.sbRockyStandSky', badge: 'APPROXIMATION' });
        badges.push({ elementKey: 'badges.sbRockyStandGround', badge: 'ILLUSTRATIVE' });
      }
      // 日食（ADR 0029）：遮蔽天体があるとき
      if (this.closeOccluders(this.closeId).occ.length > 0) {
        badges.push({ elementKey: 'badges.sbEclipseGeometry', badge: 'ESTABLISHED' });
        badges.push({ elementKey: 'badges.sbEclipseSky', badge: 'APPROXIMATION' });
        badges.push({ elementKey: 'badges.sbEclipseCorona', badge: 'ILLUSTRATIVE' });
      }
    } else if (this.closeId !== null) {
      badges.push({ elementKey: 'badges.sbCloseView', badge: 'ESTABLISHED' });
      if (this.closeKind() === 'gas_giant') badges.push({ elementKey: 'badges.ggRingTransfer', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbCloseSurface', badge: 'ILLUSTRATIVE' });
    }
    badges.push({ elementKey: 'badges.sbContact', badge: 'APPROXIMATION' });
    if (w.streams.length > 0) badges.push({ elementKey: 'badges.sbTde', badge: 'APPROXIMATION' });
    if (w.events.some((e) => e.outcome === 'atmospheric_entry')) badges.push({ elementKey: 'badges.sbEntry', badge: 'APPROXIMATION' });
    if (w.events.some((e) => e.outcome === 'breakup')) badges.push({ elementKey: 'badges.sbBreakup', badge: 'APPROXIMATION' });
    if (this.cme) {
      badges.push({ elementKey: 'badges.sbCme', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbStorm', badge: 'APPROXIMATION' });
      if (this.closeKind() === 'sun' && this.flareNow()) {
        badges.push({ elementKey: 'badges.sbFlare', badge: 'APPROXIMATION' });
        badges.push({ elementKey: 'badges.sbFlareShape', badge: 'ILLUSTRATIVE' });
      }
    }
    if (this.auroraVisibleBody()) {
      badges.push({ elementKey: 'badges.sbAurora', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbAuroraShape', badge: 'ILLUSTRATIVE' });
    }
    if (this.scopeOn) {
      badges.push({ elementKey: 'badges.sbTelescopeOptics', badge: 'ESTABLISHED' });
      badges.push({ elementKey: 'badges.sbTelescopePsf', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbTelescopeBoil', badge: 'ILLUSTRATIVE' });
      badges.push({ elementKey: 'badges.sbPointBodies', badge: 'APPROXIMATION' });
    }
    // 惑星の地図（ADR 0050）：近接描画か、地表から円盤で見えているとき
    const maps = this.planetMapsShown();
    if (maps.has('mars') || maps.has('jupiter')) badges.push({ elementKey: 'badges.sbPlanetMaps', badge: 'APPROXIMATION' });
    if (maps.has('saturn')) badges.push({ elementKey: 'badges.sbSaturnBands', badge: 'ILLUSTRATIVE' });
    if (w.gravityRadiationReaction) badges.push({ elementKey: 'badges.sbRadiationReaction', badge: 'APPROXIMATION' });
    if (this.gwAudio.enabled) badges.push({ elementKey: 'badges.nbChirpSound', badge: 'ILLUSTRATIVE' });
    if (strong) badges.push({ elementKey: 'badges.sbStrongField', badge: 'APPROXIMATION' });
    if (has('white_dwarf') || has('neutron_star')) badges.push({ elementKey: 'badges.sbDisplayTemp', badge: 'ILLUSTRATIVE' });
    if (has('planet')) badges.push({ elementKey: 'badges.sbPlanetShading', badge: 'ILLUSTRATIVE' });
    if (this.circularApprox) badges.push({ elementKey: 'badges.sbCircularOrbits', badge: 'APPROXIMATION' });
    if (this.exaggerate) badges.push({ elementKey: 'badges.sbMinSize', badge: 'ILLUSTRATIVE' });
    badges.push({ elementKey: 'badges.sbMarkers', badge: 'ILLUSTRATIVE' });
    this.badges = badges;

    const state: Record<string, TelemetryValue> = {
      preset: this.preset ?? '',
      plane: this.plane,
      exaggerate: this.exaggerate,
      onePN: w.gravityOnePN,
      radiationReaction: w.gravityRadiationReaction,
      gwAudio: this.gwAudio.enabled,
      scopeOn: this.scopeOn,
      scopeErect: this.scopeErect,
      scopeAperture: this.scopeSetup.apertureMm,
      scopeFocal: this.scopeSetup.focalMm,
      scopeEyepiece: this.scopeSetup.eyepieceMm,
      scopeAfov: this.scopeSetup.afovDeg,
      scopeSeeing: this.scopeSetup.seeingArcsec,
      scopeObstruction: this.scopeSetup.obstruction,
      scopeVane: this.scopeSetup.vaneMm,
      gwPair: this.gwPair() !== null,
      selectedId: this.selectedId ?? -1,
      focusId: this.focusId ?? -1,
      bodiesCount: bodies.length,
      canPaste: this.clipboard !== null,
      contact: w.contact !== null,
      contactA: w.contact?.a ?? -1,
      contactB: w.contact?.b ?? -1,
      ...this.eventState(),
      strongField: strong,
      compactness: this.compactness,
      simTimeS: w.time * T0_SECONDS,
      lastIssue: this.lastIssue ?? '',
      dragging: this.drag !== null,
      sceneError: this.sceneError,
      // シェーダーを裏でコンパイル中（ADR 0053）。HUD が画面の中央に知らせる
      shaderPending: this.closeId !== null && this.close?.shaderPending === true,
      sceneCode: encodeSceneCode(this.currentScene()),
      observerMode: this.observer?.mode ?? 'free',
      observerBody: this.observer?.body ?? -1,
      observerRadiusRs: this.observer?.radiusRs ?? 0,
      observerSplit: this.observer?.split === true,
      observerSurface: this.observer?.surface === true,
      band: this.band,
      toneMapping: this.toneMapping,
      grid: this.grid,
      earthCompare: this.earthCompare,
      spots: this.spots,
      corona: this.corona,
      starInterior: this.starInterior,
      probeRadius: this.probeRadius,
      cloudAmount: this.cloudAmount,
      auroraKp: this.auroraKp ?? -1,
      auroraKpEff: this.effectiveKp() ?? -1,
      swAvailable: this.earthAndSunCached(),
      cmeOn: this.cme !== null,
      flareOn: this.flareNow() !== null,
      cmeFlareFlux: this.cmeDraft.flareFlux,
      cmeV0: this.cmeDraft.v0KmS,
      cmeBs: this.cmeDraft.bsNt,
      cmeHalfWidth: this.cmeDraft.halfWidthDeg,
      cmeOffset: this.cmeDraft.offsetDeg,
      standOn: this.standBody()?.id ?? -1,
      ...this.axisTelemetry(),
      siteLat: this.site.latDeg,
      meteorInfo: this.standBody() ? this.meteorInfo : '',
      meteorBoost: this.meteorBoost,
      dateMs: this.currentDateMs() ?? Number.NaN,
      solarGroups: SOLAR_GROUP_KEYS.filter((k) => this.solarGroups[k] !== false).join(','),
      ovCompass: this.overlayOpts.compass,
      ovGridAltAz: this.overlayOpts.gridAltAz,
      ovGridEq: this.overlayOpts.gridEq,
      ovBodyNames: this.overlayOpts.bodyNames,
      ovConstellationNames: this.overlayOpts.constellationNames,
      ovDsoNames: this.overlayOpts.dsoNames,
      ovOrbits: this.overlayOpts.orbits,
      ovDistanceGrid: this.overlayOpts.distanceGrid,
      ...this.pointingState(),
      siteLon: this.site.lonDeg,
      siteAlt: this.site.altitudeM,
      siteLandscape: this.site.landscape ?? 'plain',
      landing: this.landing ? this.landing.id : -1,
      closeId: this.closeId ?? -1,
      closeKind: this.closeKind() ?? '',
      ...this.rockyState(),
      ...this.clocksState(),
    };
    const focus = this.focusId;
    // 一覧の木の親（影響圏の入れ子、orbitPath.ts）
    const parents = choosePrimaries(bodies.map((b) => ({ mass: b.derived.mass, pos: w.position(b.spec.id) as [number, number, number] })));
    bodies.forEach((b, i) => {
      state[`b${i}Hidden`] = this.hidden.has(b.spec.id);
      state[`b${i}ParentId`] = (parents[i] ?? -1) >= 0 ? bodies[parents[i]!]!.spec.id : -1;
      const id = b.spec.id;
      const v = w.velocity(id);
      const ref = focus !== null && focus !== id ? focus : w.dominantBody(w.position(id), id);
      const rel = ref !== null ? w.relative(id, ref) : null;
      state[`b${i}Id`] = id;
      state[`b${i}Spec`] = JSON.stringify(b.spec);
      const p = w.position(id);
      state[`b${i}X`] = p[0];
      state[`b${i}Y`] = p[1];
      state[`b${i}Z`] = p[2];
      state[`b${i}Mass`] = b.derived.mass;
      state[`b${i}Radius`] = b.derived.radius;
      state[`b${i}Teff`] = b.derived.teffK ?? -1;
      state[`b${i}Lum`] = b.derived.luminosity ?? -1;
      state[`b${i}Phase`] = b.derived.phase ?? '';
      state[`b${i}SpeedKmS`] = len(v) * KM_PER_S_PER_UNIT;
      state[`b${i}RefId`] = ref ?? -1;
      state[`b${i}RefDist`] = rel ? len(rel) : -1;
      state[`b${i}TauS`] = w.properTime(id) * T0_SECONDS;
      state[`b${i}RateMinus1`] = w.clockRate(id) - 1;
    });

    return {
      values: {
        sbBodies: bodies.length,
        sbSimTimeDays: (w.time * T0_SECONDS) / 86400,
        sbCompactness: this.compactness,
        sbCOverV: Number.isFinite(this.compactness) && this.compactness > 0 ? 1 / Math.sqrt(this.compactness) : 0,
        sbCameraObserver: `@sandbox.cameraObservers.${this.exactKind ?? (this.closeId !== null ? 'close' : 'distant')}`,
        ...this.exactValues(),
        ...this.observerValues(),
        ...this.gwValues(),
        ...this.tdeValues(),
        ...this.cometValues(),
        ...this.scopeValues(),
        ...this.auroraValues(),
        ...this.spaceWeatherValues(),
        ...this.flareValues(),
      },
      badges,
      state,
      time: this.timeTelemetry(),
      edit: { canUndo: w.canUndo, canRedo: w.canRedo, canPaste: this.clipboard !== null },
    };
  }

  /** 時計表・時空図（bh-showcase と同じ部品・同じキー、ADR 0023 §2.2）。時計に乗るカメラはない（cameraOn = −1） */
  private clocksState(): Record<string, TelemetryValue> {
    const cb = this.clockBody();
    const set = this.clockSet;
    if (!cb || !set) return { clocksCount: 0 };
    const tUnit = (cb.rs / C) * T0_SECONDS;
    return {
      clocksCount: set.clocks.length,
      cameraOn: -1,
      selectedClock: 0,
      distantRadius: this.clockRd,
      clocksT: this.clockT,
      tUnitS: tUnit,
      clockTickS: this.clockTick * tUnit,
      ...clockRowsState(set.clocks, this.clockNow, 0, tUnit),
    };
  }

  /** 観測者の半径・固有時間・時計の進み（ADR 0022 §2.3） */
  private observerValues(): Record<string, TelemetryValue> {
    const ob = this.observerBody();
    const pose = this.obsPose;
    if (!ob || !pose || !this.obsRt) return {};
    const unitS = (ob.rs / C) * T0_SECONDS;
    const out: Record<string, TelemetryValue> = {
      sbObserverRadiusRs: pose.radiusRs,
      sbObserverProperTimeS: this.obsRt.properTime * unitS,
    };
    if (Number.isFinite(pose.clockRate)) out.sbObserverClockRate = pose.clockRate;
    if (this.splitPose) out.sbObserverHoverProperTimeS = this.splitPose.properTime * unitS;
    if (this.observer!.mode === 'fall') {
      out.sbObserverHorizon = pose.insideHorizon ? '@sandbox.observer.inside' : pose.stopped ? '@sandbox.observer.stopped' : '@sandbox.observer.outside';
    }
    return out;
  }

  /** 厳密に描いている BH からのカメラの距離 [r_s] と、カメラの時計の進み dτ/dt（ADR 0021） */
  /** 潮汐破壊（最新の流れ）：t_fb [日]、近点通過からの時間 [日]、降着率 [M☉/年]（tde.ts と同じ式） */
  private tdeValues(): Record<string, TelemetryValue> {
    const st = this.world.streams[this.world.streams.length - 1];
    if (!st) return {};
    const day = 86400 / T0_SECONDS;
    return {
      sbTdeFallbackDays: st.tfb / day,
      sbTdeSincePeriDays: (this.world.time - st.t0 - st.tPeri) / day,
      sbTdeRateMsunYr: streamFallbackRate(st, this.world.time) * YEAR,
    };
  }

  /**
   * いちばん近い（照らされた）彗星の尾の見かけ（ADR 0044 §6、physics/tailPerspective.ts）：カメラから見た尾の長さ・尾の先と反太陽点の角・離角・距離。
   * 尾の長さはイオン尾の明るさが e⁻³ になる所 3 × ION_SCALE_KM [APPROXIMATION]
   */
  private cometValues(): Record<string, TelemetryValue> {
    let best: { id: number; d: number; model: CometModel; starId: number } | null = null;
    for (const b of this.world.bodies) {
      const c = this.cometCache.get(b.spec.id);
      if (b.spec.class !== 'comet' || !c || this.world.indexOf(c.starId) < 0) continue;
      const p = this.world.position(b.spec.id);
      const d = Math.hypot(p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]);
      if (!best || d < best.d) best = { id: b.spec.id, d, model: c.model, starId: c.starId };
    }
    if (!best) return {};
    const v = tailView(this.camPos, this.world.position(best.id), best.model.ion.dir, (3 * ION_SCALE_KM) / (R_SUN_M / 1000), this.world.position(best.starId));
    return {
      sbCometDistanceAu: best.d / AU,
      sbCometElongationDeg: v.elongationDeg,
      sbCometTailDeg: v.lengthDeg,
      sbCometTipAntisolarDeg: v.tipToAntisolarDeg,
    };
  }

  private debrisBufs = new Map<number, Float64Array>();

  /** 潮汐破壊の破片の位置（ワールド座標、ADR 0044 §4）。時刻が壊れる前・BH がないときは描かない */
  private debrisInputs(): { pos: Float64Array; n: number; host: Float64Vec3; rp: number }[] {
    const w = this.world;
    const out: { pos: Float64Array; n: number; host: Float64Vec3; rp: number }[] = [];
    for (const st of w.streams) {
      if (w.indexOf(st.hostId) < 0) continue;
      let buf = this.debrisBufs.get(st.id);
      if (!buf) {
        buf = new Float64Array(3 * st.debris.energy.length);
        this.debrisBufs.set(st.id, buf);
      }
      const n = streamPositions(st, w.time, buf);
      const h = w.position(st.hostId);
      for (let i = 0; i < 3 * n; i += 3) {
        buf[i] += h[0];
        buf[i + 1] += h[1];
        buf[i + 2] += h[2];
      }
      out.push({ pos: buf, n, host: [h[0], h[1], h[2]], rp: st.rp });
    }
    return out;
  }

  /** 重力波のチャープ音（nbody-lab の GwChirpAudio）[ILLUSTRATIVE] */
  private readonly gwAudio = new GwChirpAudio();
  private gwMergeWallMs = -Infinity;
  private gwMergeSerial = -1;

  /**
   * 音の高さは f_GW / f_ref（f_ref は間隔 5 GM/c² の円軌道のニュートンの周波数、nbody-lab の gwFrequencyNorm と同じ）、
   * 大きさは 4η·5GM/c² / r（nbody-lab の strainNorm と同じ）。合体の後はリングダウン（実時間で減衰）
   */
  private updateGwAudio(): void {
    const w = this.world;
    const last = w.events[w.events.length - 1];
    if (last && last.outcome === 'merge' && w.eventSerial !== this.gwMergeSerial) {
      this.gwMergeSerial = w.eventSerial;
      this.gwMergeWallMs = performance.now();
    }
    const pair = this.gwPair();
    if (!pair || (last?.outcome === 'merge' && performance.now() - this.gwMergeWallMs < 3000)) {
      this.gwAudio.update(1, 1, true, (performance.now() - this.gwMergeWallMs) / 1000, 0.7);
      return;
    }
    const M = pair.ma + pair.mb;
    const rm = (BH_MERGE_SEPARATION_GM * M) / (C * C);
    const fRef = Math.sqrt(M / rm ** 3) / Math.PI;
    const eta = (pair.ma * pair.mb) / (M * M);
    this.gwAudio.update(pair.fGw / fRef, Math.min(1, (4 * eta * rm) / pair.r), false, 0, 0.7);
  }

  /** 重力波が最も強く変わる組（Peters の合体時間が最も短い BH・中性子星・白色矮星の組）。f_GW は世界の時間の単位 */
  private gwPair(): { a: number; b: number; ma: number; mb: number; r: number; fGw: number; T: number } | null {
    const w = this.world;
    const compact = w.bodies.filter((b) => b.spec.class === 'black_hole' || b.spec.class === 'neutron_star' || b.spec.class === 'white_dwarf');
    let best: { a: number; b: number; T: number } | null = null;
    for (let i = 0; i < compact.length; i++) {
      for (let j = i + 1; j < compact.length; j++) {
        const a = compact[i].spec.id;
        const b = compact[j].spec.id;
        const T = petersMergeTime(1, C, compact[i].derived.mass, compact[j].derived.mass, len(w.relative(a, b)));
        if (Number.isFinite(T) && (!best || T < best.T)) best = { a, b, T };
      }
    }
    if (!best || best.T > 1e10 * YEAR) return null;
    const ma = w.body(best.a)!.derived.mass;
    const mb = w.body(best.b)!.derived.mass;
    const rel = w.relative(best.b, best.a);
    const va = w.velocity(best.a);
    const vb = w.velocity(best.b);
    const u: Vec3 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const r = len(rel);
    const hAng = len([rel[1] * u[2] - rel[2] * u[1], rel[2] * u[0] - rel[0] * u[2], rel[0] * u[1] - rel[1] * u[0]]);
    return { ...best, ma, mb, r, fGw: hAng / (r * r) / Math.PI };
  }

  /**
   * 重力波（ADR 0044 §3）：BH・中性子星・白色矮星の組のうち Peters の合体時間が最も短い組の、f_GW = 2 f_orb [Hz]、
   * カメラの位置での振幅 h = 4 G² m₁ m₂ /(c⁴ r D)（円軌道の四重極）、合体までの Peters の見積もり [時間]
   */
  private gwValues(): Record<string, TelemetryValue> {
    const p = this.gwPair();
    if (!p) return {};
    const w = this.world;
    const pa = w.position(p.a);
    const pb = w.position(p.b);
    const com = [0, 1, 2].map((k) => (p.ma * pa[k] + p.mb * pb[k]) / (p.ma + p.mb));
    const D = Math.hypot(this.camPos[0] - com[0], this.camPos[1] - com[1], this.camPos[2] - com[2]);
    return {
      sbGwFreqHz: p.fGw / T0_SECONDS,
      sbGwStrain: D > 0 ? circularStrain(1, C, p.ma, p.mb, p.r, D) : 0,
      sbGwMergeH: (p.T * T0_SECONDS) / 3600,
    };
  }

  private exactValues(): Record<string, TelemetryValue> {
    if (this.exactId === null || this.world.indexOf(this.exactId) < 0) return {};
    const b = this.world.body(this.exactId)!;
    const p = this.world.position(this.exactId);
    const r = Math.hypot(this.camPos[0] - p[0], this.camPos[1] - p[1], this.camPos[2] - p[2]) / schwarzschildRadius(b.derived.mass);
    return { sbExactDistanceRs: r };
  }

  /** 軸のガイド：ワールドの X・Y・Z の画面での向き（右・上）と手前向きの成分（ax0..ax8 = X の右・上・手前、Y…、Z…） */
  private axisTelemetry(): Record<string, TelemetryValue> {
    const q = this.camera.quaternion;
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const b = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const out: Record<string, TelemetryValue> = { axisGuide: !this.standBody() && !this.observer };
    const comp = (v: THREE.Vector3, i: number) => (i === 0 ? v.x : i === 1 ? v.y : v.z);
    for (let i = 0; i < 3; i++) {
      out[`ax${3 * i}`] = comp(r, i);
      out[`ax${3 * i + 1}`] = comp(u, i);
      out[`ax${3 * i + 2}`] = comp(b, i);
    }
    return out;
  }

  private timeTelemetry(): TimeTelemetry {
    return {
      paused: this.time.paused,
      mode: this.time.mode,
      log10Rate: this.time.log10Rate,
      reference: 'distant',
      references: ['distant'],
      referenceSecondsPerRealSecond: this.lastAdvance.referenceSecondsPerRealSecond,
      limited: this.lastAdvance.limited,
      referenceClockRate: 1,
      cameraClockKey: 'sandbox.cameraClock',
      rewind: true,
      reverse: this.reverse,
      snapshots: this.snapshots.list().map((e) => ({ id: e.id, labelKey: e.labelKey, simTimeS: e.simTime * T0_SECONDS })),
      rewound: this.elapsed < this.rewoundUntil,
    };
  }

  dispose(): void {
    this.gwAudio.dispose();
    this.overlay?.dispose();
    this.overlay = null;
    this.raster?.dispose();
    this.exact?.dispose();
    this.close?.dispose();
    this.exact = null;
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raster = null;
    this.post = null;
    this.skyCube = null;
  }
}

/** 可視光の帯域の代表の光子の温度（背景の星の色。nbody-lab と同じ） */
const VISIBLE_BAND_THETA = photonTemperatureK(550e-9);
/** 観測波長の代表の光子温度（compact-objects と同じ） */
const BAND_THETA: Record<ObservationBand, number> = {
  visible: VISIBLE_BAND_THETA,
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};

export default function createSandbox(): ExperimentModule {
  return new SandboxExperiment();
}
