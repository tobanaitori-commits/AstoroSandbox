import type { PlanetRegime } from '../../physics/planetClimate';
import { streamFallbackRate, streamPositions } from '../../world/tdeStream';
import { DISK_T_OUT, HOTSPOT_T, cachedStream, findTransfers, makeTransferOut, transferParticles, type TransferBody, type TransferOut, type TransferPair } from '../../world/massTransfer';
import { criticalMassRatio, donorKind, giantCoreMass, l1Point } from '../../physics/rocheLobe';
import { periodDays } from '../../physics/binaryEvolution';
import { fastForwardTransfer, transferForecast, type TransferPlan } from '../../world/transferEvolution';
import { GwChirpAudio } from '../../audio/gwChirpAudio';
import { BH_MERGE_SEPARATION_GM, circularStrain, petersMergeTime } from '../../physics/bhMerger';
import { choosePrimaries, orbitPolyline, trailAnchors, trailKeepFrom } from '../../physics/orbitPath';
import { ORBIT_MAX_E, orbitalElementsToState, stateToOrbitalElements, wrapDeg360 } from '../../physics/keplerOrbit';
import { CLOUD_AMOUNT_DEFAULT, standSiteBody } from '../../render/rocky/cloudAmount';
import { WEATHER_DEFAULT, isWeatherKind, weatherParams, type WeatherKind } from '../../render/rocky/weather';
import { DEFAULT_STAND_SITE, clampStandSite, type StandSite, LANDSCAPES, landscapeEyeAltitudeM, landscapeIndex, withLandscape, type Landscape } from '../../world/standSite';
import { DEFAULT_OVERLAY, SkyOverlay, type OverlayFrame, type OverlayOptions, type RulerFrame } from '../../render/sandbox/skyOverlay';
import { NeutrinoView, gwColor, type NeutrinoFrame, type NeutrinoSource } from '../../render/sandbox/neutrinoView';
import { ALL_SKY_NAMES, loadAllSky, sampleAllSky, type AllSkyMap, type AllSkyName } from '../../render/sandbox/allSkyMaps';
import { gwDetectorBand, gwDisplayLevel, gwFrequencyHz, gwPairs, gwStrainAmplitude, gwWavelength } from '../../physics/gravitationalWaveSky';
import { formatRadialVelocity, radialVelocityColor, radialVelocityKmS } from '../../physics/radialVelocity';
import { dipoleFieldLines, magneticAxis, occludedBySphere, parkerSpiralLines, splitVisible } from '../../physics/magneticFieldLines';
import { AURORA_MODE_CODE } from '../../physics/aurora';
import { geoNeutrinoRate, neutrinoFluxAt, stellarNeutrinoRate, supernovaNeutrinoRate, SOLAR_NU_FLUX_1AU } from '../../physics/neutrinoSky';
import { translate, type Language } from '../../i18n';
import { displayBodyName } from '../../i18n/bodyNames';
import { defaultHiddenIds } from '../../ui/bodyTree';
import { orbitUp, type OrbitCameraRig } from '../../core/cameraRig';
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
  DragModifiers,
  EngineCommand,
  EngineContext,
  ExperimentModule,
  ModuleLoadProgressCallback,
  OfflineRenderOptions,
  PickInfo,
  PresetConfig,
  TelemetryFrame,
  TelemetryValue,
  TimeTelemetry,
} from '../../core/types';
import { yieldToPaint } from '../../core/loadProgress';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { offlineFrameSeed, offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTextureAsync } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { skyCatalogUniforms, loadDeepStars } from '../../render/raytracer/skyCatalogGpu';
import { skyTuneVector } from '../../render/raytracer/skyTune';
import { SKY_LOOK_DEFAULT, SKY_LOOK_MODES, SKY_LOOK_PRESETS, clampSkyLook, defaultLightPollution, nightGroundVector, nightMwVector, nightSky2Vector, nightSkyVector, skyTuneOf, type SkyLook, type SkyLookMode } from '../../render/raytracer/nightLook';
import {
  ASCENT_SECONDS,
  DESCENT_HANDOFF_M,
  DESCENT_NADIR_PITCH,
  DESCENT_SECONDS,
  ascentPose,
  descentPose,
  flightDuration,
  flightPose,
  handoffAltitudeM,
  orbitAnglesOf,
  raySphereHit,
  standLookBasis,
  yawFromScreenUp,
} from '../../world/landing';
import { pointInFront, selectSkyBodies, skyBodyLook, skyBodyMinRad, skyPointFlux } from '../../render/sandbox/skyBodies';
import { bodyLookOf, probeShapeOf, type BodyLook } from '../../render/sandbox/bodyLooks';
import type { CloseSkyBody } from '../../render/sandbox/closeView';
import { galacticFromSandbox } from '../../physics/starCatalog';
import {
  KERR_UNCOMPUTED_BELOW,
  RAINDROP_BELOW_RS,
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
import { horizonRadius, kerrSchildRadius, kerrZamoTetrad, lenseThirringPrecessionRate } from '../../physics/kerr';
import { seenDistantFromInfinity } from '../../physics/schwarzschildClocks';
import {
  compactness,
  equatorialSurfaceSpeed,
  pulsarBeamFlux,
  surfaceApparentHorizonElevationRad,
  surfaceProperGravityG,
  surfaceSkyFraction,
} from '../../physics/neutronStar';
import { formatGridValue, gridRings } from '../../render/sandbox/distanceGrid';
import { altAzOf, formatDec, formatRa, normalizeOrbitAngles, raDecOf, sandboxDirFromRaDec, slewStep, spaceAimPose, stepRaDecDeg, SLEW_RATE, targetKeepingCamera } from '../../world/pointing';
import { GOTO_DSOS, GOTO_STARS, gotoFixedName, gotoFixedTarget, gotoTargetKey, parseGotoTarget, type GotoTarget } from '../../world/gotoTargets';
import { COMET_PATCH_LAYER, ORBIT_CAPACITY, SandboxScene, exaggeratedRadiusPx, type SandboxFrame, type SandboxRenderBody, type StellarActivityVisual } from '../../render/sandbox/sandboxScene';
import { peakLuminositySolar, stellarStateAt, trackForMass } from '../../physics/stellarEvolution';
import { advanceStellarAge, collapseBurstVisual, collapseRemnantSpec, evolutionTimeScaleYrPerSec, stellarTransitionActivity, type StellarTransitionActivity } from '../../physics/stellarTransition';
import { chooseCurvatureMode, type MultiWellBody, type SpacetimeSheetMode } from '../../physics/spacetimeSheet';
import { SpacetimeOverlay } from '../../render/sandbox/spacetimeOverlay';
import { MAX_COMETS, type CometRenderInput } from '../../render/sandbox/cometLayer';
import { Fireball, SUN_IRRADIANCE_W_M2 } from '../../physics/fireball';
import { METEOR_MAX, MeteorField, SPORADIC_CONE_RAD, SPORADIC_ZHR, type MeteorDraw, type MeteorSource } from '../../render/sandbox/meteorView';
import { GM_SUN_KM3_S2, METEOR_STREAMS, entrySpeed, fromSandbox, streamEncounter, toSandbox, zenithAttraction } from '../../physics/meteorShower';
import { GAUSS_K, ION_SCALE_KM, cometModel, type CometModel } from '../../physics/cometTail';
import { burstMagOffset } from '../../physics/cometSplitting';
import { tailView } from '../../physics/tailPerspective';
import { RIBBON_START_KM, RIBBON_TAU_S, flareFade, flareObserverDir, flareShowEndS, flareSiteFrame, flareState, flareTimescales, ribbonHalfLengthKm, ribbonSpeedKmS, type FlareState } from '../../physics/solarFlare';
import type { SunFlareRender } from '../../render/sun/sunScene';
import { CME_RANGES, C_KM_S, flareClass, radioBlackoutScale, stormAt, stormScale, stormTimeline, type CmeSpec, type StormTimeline } from '../../physics/spaceWeather';
import { KP_RANGE, auroraPoleFromTiltDeg, auroraSightAtMidnight, auroraTargetSite, bodyVector, daylightTargetSite, magLatDeg, ovalBoundsDeg, substormState } from '../../physics/aurora';
import { FWHM_PER_SIGMA, clampScopeExposureEv, clampTelescope, defaultTelescope, telescopeStarBoost, telescopeView, type TelescopeSetup, type TelescopeView } from '../../physics/telescope';
import { airyRings, scopePsfPost, seeingJitter, spiderSpikes, tiltSigmaArcsec, tiltTimeS } from '../../physics/telescopePsf';
import { AU_KM } from '../../physics/cometImpact';
import { entrySummary } from '../../physics/atmosphericEntry';
import { withRingAid } from '../../physics/ringSystems';
import { BODY_CLASSES, PLANET_ATMO_KEYS, PLANET_MAG_KEYS, PLANET_RING_KEYS, clampSpec, defaultSpec, replacementSpec, starAgeRange, type BodyClass, type BodySpec, type NewBodySpec } from '../../world/bodies';
import { DEFAULT_BH_WATCH_RADIUS_RS, bodySurfaceClockRate, type BodyClockResult } from '../../world/bodyClock';
import { G0, JULIAN_YEAR_S, LIGHT_YEAR_M, apparentDirection, observerBoost, type ObserverBoost } from '../../physics/relativisticTrip';
import { METEOR_BOOST_MAX, VIEW_FOV_RANGE, parseEpoch, parseScene, serializeScene, type SceneDisplay, type SceneImpact, type SceneDoc, type Vec3 } from '../../world/scene';
import { SOLAR_GROUP_KEYS, solarSystemScene, type SolarGroups } from '../../world/solarSystem';
import { mergeCustomEditsIntoSolarDoc, type CustomBodySnapshot, type SolarCustomEdits } from '../../world/solarPreserve';
import { decodeSceneCode, encodeSceneCode, parseSceneText } from '../../world/sceneCode';
import {
  advanceObserver,
  nsSurfaceLookBasis,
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
import { GAS_FLOAT_M, chooseCloseBody, closeKindOf, closeOverlayWanted, inViewCone, scopeCloseZoom, defaultPlanetAurora, isGasGiant, isSunLike, closeViewParams, knownMoonOf, prewarmPlan, type PrewarmItem, rockyEyeHeight, rockyStandPose, siteFromDirection, spinAxisOf, planetMapOf, standKindOf, sunCloseBand, sunCloseMode, type PlanetLight, type PlanetMap } from '../../render/sandbox/closeRouting';
import { encodeCompileWhat, type CompileWhat, type DrawableStatus } from '../../render/progressiveLayers';
import { aberrationCameraForward, lightTimePosition } from '../../core/retardedTime';
import { ATMOSPHERE_STEPS } from '../../render/atmosphere/atmosphereGlsl';
import { eclipseOccluders, eclipseVisibility } from '../../physics/eclipse';
import { DEFAULT_PROBE_STD_MAG, SATELLITE_STD_MAG, absoluteMagnitude, hgPhase, lambertPhase, reflectedMagnitude, satelliteMagnitude, type PhaseLaw } from '../../physics/apparentMagnitude';
import { EYE_HEIGHT, GLOBAL_SPOTS, SURFACE_CATALOG } from '../../render/sun/sunLayout';
import { GRS_WIDTH_KM, RULER_REF_IDS, chooseRulerRef, formatRulerKm, formatRulerRatio, offsetFromPosition, grsBodyDir, refById, rulerRatio, spotBodyDir, type RulerRefId } from '../../render/sandbox/sizeRuler';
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
  NU_GAIN_MAX,
  PLACE_PLANES,
  PLANE_NORMAL,
  isSandboxPresetId,
  sandboxPresetScene,
  type PlacePlane,
  type SandboxPresetId,
  DEFAULT_SCENE_CAMERA,
  sceneCamera,
} from './params';
import { DragSession } from './drag';

/** 風景（海・山並み・町・天文台）を置かない区分：ガス惑星・氷惑星の雲頂だけ（大気なし・岩石天体でも風景を選べる） */
function noLandscape(regime: PlanetRegime | undefined): boolean {
  return regime === 'gas' || regime === 'ice';
}

/**
 * 地表に立つときの風景のシェーダーの番号（ADR 0054 追記 2：風景ごとに別のプログラム）。
 * 彗星の核・ガス惑星と氷惑星の雲頂には風景を置かないので 0（地平線）
 */
function standLandIndex(regime: PlanetRegime | undefined, nucleus: boolean, landscape: Landscape | undefined): number {
  return nucleus || noLandscape(regime) ? 0 : landscapeIndex(landscape);
}

const PROBE_LOCAL = {
  east: [1, 0, 0] as readonly number[],
  north: [0, 0, -1] as readonly number[],
  up: [0, 1, 0] as readonly number[],
};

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
/** 最初の読み込みのあと、裏の先回りコンパイルを始めるまでに描くフレーム数（約 0.5〜1 秒。最初の画面を先に出す、ADR 0053 追記 2） */
/** 望遠鏡をのぞいているとき、宇宙で描く天体の最小の半径 [px]（回折の像くらい、ADR 0091 追記）[ILLUSTRATIVE] */
const SCOPE_MIN_BODY_PX = 1.5;
const PREWARM_AFTER_FRAMES = 30;
const NEAR = 1e-3;
/** ニュートリノの検出器のぼけ σ（Super-K の 10 MeV の電子の角度分解能 約 25°（68%）→ σ ≈ 17°、ADR 0089） */
const NU_DETECTOR_SIGMA = (17 * Math.PI) / 180;
/** 重力波の検出器網（LIGO・Virgo・KAGRA）の方向決定のぼけ σ：よい事象で数十平方度 → 約 8°（ADR 0090）[APPROXIMATION] */
const GW_DETECTOR_SIGMA = (8 * Math.PI) / 180;
/** 全天図の疑似カラー（ADR 0090）：電波は黒 → 赤 → 黄 → 白、X 線は黒 → 紫 → 青 → 白、ガンマ線は黒 → 紺 → 桃 → 白 */
const ALL_SKY_COLOR: Record<AllSkyName, (v: number) => [number, number, number]> = {
  radio: (v) => rampRgb(v, [[0, 0, 0, 0], [0.4, 110, 20, 10], [0.75, 240, 170, 40], [1, 255, 250, 225]]),
  xray: (v) => rampRgb(v, [[0, 0, 0, 0], [0.35, 60, 20, 110], [0.7, 80, 150, 255], [1, 235, 245, 255]]),
  gamma: (v) => rampRgb(v, [[0, 0, 0, 0], [0.35, 20, 30, 110], [0.7, 230, 80, 170], [1, 255, 235, 250]]),
};
function rampRgb(v: number, stops: readonly (readonly [number, number, number, number])[]): [number, number, number] {
  const x = Math.max(0, Math.min(1, v));
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
  }
  const l = stops[stops.length - 1];
  return [l[1], l[2], l[3]];
}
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
interface WatchSlotsSnapshot {
  leftCoordS: number;
  leftLagS: number;
  rightCoordS: number;
  rightLagS: number;
}

interface SandboxSnapshot {
  world: WorldSnapshot;
  obs: ObserverRuntime | null;
  camCoordS: number;
  camLagS: number;
  watchSlots: WatchSlotsSnapshot;
}

interface RealtimeBackup {
  world: WorldSnapshot;
  obs: ObserverRuntime | null;
  camCoordS: number;
  camLagS: number;
  watchSlots: WatchSlotsSnapshot;
  contact: World['contact'];
  time: TimeControlState;
  lastAdvance: FrameAdvance;
  compactness: number;
  trails: Map<number, number[]>;
  trailAnchor: Map<number, number>;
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
  /**
   * 左のメニューの「このシーン」の説明に使う、最後に開いたプリセット（ADR 0088）。天体を動かすと preset は消えるが、
   * 説明と見どころはその後も出しておく。ファイルから読んだシーン・空っぽから作ったシーンでは null
   */
  private guidePreset: SandboxPresetId | null = DEFAULT_SANDBOX_PRESET_ID;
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
  /** 軌跡の基準の天体（ADR 0100）：衛星は親に対する位置で記録する（−1 または無しは慣性系） */
  private readonly trailAnchor = new Map<number, number>();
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
  /** 裏の先回りコンパイルを始めるまでに描いたフレーム数（ADR 0053 追記 2） */
  private prewarmFrames = 0;
  /** 先回りでコンパイルした地表の空の風景 */
  private prewarmLand: Landscape | null = null;
  private closeId: number | null = null;
  /**
   * 大きさの物差し（ADR 0108、display.sizeRuler）：null は切。ref は物差し（auto は天体・模様の大きさから選ぶ）、
   * at は天体全体（body）か模様（feature：黒点・大赤斑・プロミネンス）か
   */
  private sizeRuler: { ref: 'auto' | RulerRefId; at: 'body' | 'feature' } | null = null;
  /**
   * ドラッグで動かした物差しの位置（ADR 0108 追記）：比べる相手（key = 天体の id と、天体全体か模様の種類）ごと。
   * u, v は天体・模様の画面の半径を単位にした中心からのずれ。比べる相手が替われば自動の置き方に戻る
   */
  private rulerOffset: { key: string; u: number; v: number } | null = null;
  /** 今のフレームの物差しの比べる相手（rulerFrame が書く） */
  private rulerKey: string | null = null;
  /** 物差しをつかんでいるとき：つかんだ点から物差しの中心へのずれ [device px] */
  private rulerDrag: { dx: number; dy: number; key: string } | null = null;
  /** 近接描画の模様の位置を物差しで拾うための、最後に描いた近接描画の値（renderClose が書く） */
  private closeLook: { id: number; view: string; map: string | null; spinAxis: readonly number[]; gasAngle: number; oblate: number; sunRotation: number; spots: boolean } | null = null;
  /** 近接描画の表面の演出の時計 [s]（compact-objects と同じく step の dt を足す。撮影でも決定的） */
  private closeClock = 0;
  /** 太陽の近接描画（ADR 0025）：黒点・コロナ・断面・探針の半径 r/R・光子の酔歩を始めた時計・光球に立つ恒星 */
  private spots = true;
  private corona = true;
  private starInterior = false;
  private probeRadius = 0.5;
  /** 岩石惑星の雲の量（0〜1、既定 0.5 = 気候のまま） */
  private cloudAmount = CLOUD_AMOUNT_DEFAULT;
  /** 天気の選択（ADR 0094） */
  private weather: WeatherKind = WEATHER_DEFAULT;
  /**
   * 太陽のフィルター：日食グラス（ADR 0060、白色光を 10⁻⁵ に）と Hα（ADR 0089、線の中心だけ）。地表に立つときだけ効く
   * （宇宙で Hα を選ぶと、近くで描く太陽を Hα の帯域で描く）。保存しない（目を守る道具なので、開くたびに外した状態から）
   */
  private sunFilter: 'none' | 'glasses' | 'ha' = 'none';
  /** 観測方法（ADR 0089）：光か、ニュートリノか */
  private observeMode: 'light' | 'neutrino' | 'gw' | AllSkyName = 'light';
  /** 全天図（ADR 0090）：読み込んだ図と、明るさ（桁） */
  private allSky = new Map<AllSkyName, AllSkyMap | null>();
  private mapGain = 0;
  /** 重力波の絵のゲイン（桁）と、検出器網の方向決定のぼけの有無（ADR 0090） */
  private gwGain = 0;
  private gwDetector = false;
  private gwStats: { top: string; h: number; f: number; near: boolean } = { top: '', h: 0, f: 0, near: false };
  /** ニュートリノの絵のゲイン（桁）と、検出器のぼけの有無 */
  private nuGain = 0;
  private nuDetector = false;
  private nuView: NeutrinoView | null = null;
  private nuStats: { flux: number; top: string; topShare: number } = { flux: 0, top: '', topShare: 0 };
  /** 空と地上の見え方（nightLook.ts、ADR 0062・0066・0067）。既定は星景写真 */
  private skyLook: SkyLook = { ...SKY_LOOK_DEFAULT };
  /** 光害（0〜1、ADR 0067）。風景を選ぶと初期値（町は強め）に、あとはスライダーで */
  private lightPollution = 0;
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
  /** 3D 時空の歪みシートと 3D 光線軌跡（ADR 0080） */
  private spacetimeOverlay: SpacetimeOverlay | null = null;
  private spacetimeSheet = false;
  private spacetimeRays = true;
  private spacetimeVisualTime = 0;
  /** 自動導入（ADR 0056）：目標・状態・最後に自分で合わせた視線（手で動かしたら止める） */
  private gotoTarget: GotoTarget | null = null;
  /** 一覧で隠した天体（描かない・名前を出さない・選べない。重力の計算は続ける。シーンには残さない） */
  private hidden = new Set<number>();
  /** ユーザーが太陽系等で位置・軌道・追加・置換・削除した天体（日時ジャンプ・表示組の切り替えでも引き継ぐ） */
  private movedBodyIds = new Set<number>();
  private addedBodyIds = new Set<number>();
  private replacedBodyOrigins = new Map<number, string>();
  private removedBodyNames = new Set<string>();
  /** 恒星進化の連続再生（段階ごとの自動時間スケール、通常の N 体時計とは別） */
  private evoBodyId: number | null = null;
  private evoPlaying = false;
  private evoSpeed = 1;
  private evoAdiabatic = true;
  private evoRateYrPerSec = 0;
  private evoVisualClock = 0;
  private evoStartAgeYr: number | null = null;
  private evoProgenitor: { id: number; spec: Extract<BodySpec, { class: 'star' }>; ageYr: number } | null = null;
  private evoCollapsed: { id: number; remnant: 'neutron_star' | 'black_hole'; startClock: number; startRadius: number; finalAgeYr: number } | null = null;
  /** 天体ごとの軌道エディタ用・軌道線用の参照中心天体 ID の上書き */
  private orbitParentOverride = new Map<number, number>();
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
  /** 天体への接近・着陸・離脱のシームレス飛行（現在位置・姿勢から目標へ補間） */
  private camFly: {
    targetId: number;
    t: number;
    durationS: number;
    fromAnchorId: number | null;
    fromRel: Float64Vec3;
    fromFwd: Float64Vec3;
    fromUp: Float64Vec3;
    startLocalScale: number;
    toDistance: number;
    toDirMode: 'approach' | 'site' | 'fixed';
    fixedDir?: Float64Vec3;
    turnFraction: number;
    onArrive: 'orbit' | 'land';
  } | null = null;
  /** 高度上限を超えたとき、次の step で宇宙へシームレスに離脱するための予約 */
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
  /** 自由なカメラの懐中時計（座標時 [s] と桁落ちしない遅れ Δτ [s]） */
  private camCoordS = 0;
  private camLagS = 0;
  private camRate = 1;
  private camRateMinus1 = 0;
  private camSeenDistantRate = Number.NaN;
  private camWatchMode = 'weak';
  private camWatchRadiusRs = Number.NaN;
  private camInsideHorizon = false;
  /** 懐中時計の測定対象（左右それぞれ独立に設定可能：左の既定はカメラ、右の既定は無限遠の座標時） */
  private watchLeft: {
    target: { kind: 'infinity' } | { kind: 'camera' } | { kind: 'body'; id: number; bhRadiusRs: number } | { kind: 'clock'; index: number };
    bodyCoordS: number;
    bodyLagS: number;
    bodySample: BodyClockResult | null;
  } = { target: { kind: 'camera' }, bodyCoordS: 0, bodyLagS: 0, bodySample: null };
  private watchRight: {
    target: { kind: 'infinity' } | { kind: 'camera' } | { kind: 'body'; id: number; bhRadiusRs: number } | { kind: 'clock'; index: number };
    bodyCoordS: number;
    bodyLagS: number;
    bodySample: BodyClockResult | null;
  } = { target: { kind: 'infinity' }, bodyCoordS: 0, bodyLagS: 0, bodySample: null };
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
  private scopeExposureEv = 0;
  /** ホイール・平行移動（ADR 0031）で触るカメラのリグ（step で受け取る） */
  private rigRef: EngineContext['cameraRig'] | null = null;
  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private hasPrev = false;
  private prevScale = 1;
  private realtimeBackup: RealtimeBackup | null = null;

  async load(ctx: EngineContext, onProgress?: ModuleLoadProgressCallback): Promise<void> {
    onProgress?.(0.0, 'app.loadingStages.noise');
    // G・B に雲の縁を削る Worley ノイズ（ADR 0065）
    this.noise = await createNoiseVolumeTextureAsync(true, (p) => onProgress?.(p * 0.45, 'app.loadingStages.noise'));
    this.bbLut = createBlackbodyLutTexture();
    onProgress?.(0.5, 'app.loadingStages.sky');
    await yieldToPaint();
    const g = new THREE.Matrix3();
    // sandbox の座標系は黄道 J2000（x → 春分点、y → 黄道の北極、ADR 0028）。天の川・星・深宇宙天体を実際の向きに
    g.set(...(galacticFromSandbox() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    const prevTarget = ctx.renderer.getRenderTarget();
    this.skyCube.ensureBaked(ctx.renderer, BAND_INDEX.visible, BAND_THETA.visible);
    ctx.renderer.setRenderTarget(prevTarget);
    onProgress?.(0.68, 'app.loadingStages.scene');
    await yieldToPaint();
    this.raster = new SandboxScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    onProgress?.(0.84, 'app.loadingStages.scene');
    await yieldToPaint();
    this.exact = new ExactView(this.noise, this.bbLut, this.post.encodeLdr, NEAR, FAR);
    this.close = new CloseView(this.noise, this.bbLut, this.post.encodeLdr);
    this.spacetimeOverlay = new SpacetimeOverlay(this.post.encodeLdr);
    this.overlay = new SkyOverlay(ctx.renderer.domElement.parentElement, ctx.renderer.domElement);
    // 重ね描きより下（WebGL のすぐ後ろ）に入れる
    this.nuView = new NeutrinoView(ctx.renderer.domElement.parentElement, ctx.renderer.domElement);
    onProgress?.(1.0, 'app.loadingStages.scene');
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    this.applySkyLook();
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
    this.camFly = null;
    this.descent = null;
    this.ascent = null;
    this.sceneError = false;
    this.circularApprox = id === 'inner-solar-system';
    this.preset = id;
    this.guidePreset = id;
    this.world.load(doc);
    this.movedBodyIds.clear();
    this.addedBodyIds.clear();
    this.replacedBodyOrigins.clear();
    this.removedBodyNames.clear();
    this.orbitParentOverride.clear();
    this.evoBodyId = null;
    this.evoPlaying = false;
    this.evoRateYrPerSec = 0;
    this.evoVisualClock = 0;
    this.evoStartAgeYr = null;
    this.evoProgenitor = null;
    this.evoCollapsed = null;
    this.selectedId = null;
    this.hoverId = null;
    // 一覧のチェックはシーンごと。日時のある太陽系では小惑星・彗星・探査機・人工衛星を既定で隠す（ADR 0055 追記 6）
    this.hidden = doc.epoch ? this.defaultHidden() : new Set();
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
    this.spacetimeSheet = doc.display?.spacetimeSheet ?? false;
    this.spacetimeRays = doc.display?.spacetimeRays ?? true;
    this.spacetimeVisualTime = 0;
    this.sizeRuler = doc.display?.sizeRuler ? { ...doc.display.sizeRuler } : doc.display?.earthCompare ? { ref: 'earth', at: 'body' } : null;
    this.spots = doc.display?.spots ?? true;
    this.corona = doc.display?.corona ?? true;
    this.starInterior = doc.display?.starInterior ?? false;
    this.probeRadius = doc.display?.probeRadius ?? 0.5;
    this.cloudAmount = doc.display?.cloudAmount ?? CLOUD_AMOUNT_DEFAULT;
    this.weather = doc.display?.weather ?? WEATHER_DEFAULT;
    this.cme = doc.cme ? { ...doc.cme } : null;
    this.stormCache = null;
    const ak = doc.display?.auroraKp;
    this.auroraKp = ak === undefined ? KP_RANGE.default : ak < 0 ? null : ak;
    const tel = doc.display?.telescope;
    this.scopeOn = tel !== undefined;
    this.scopeSetup = tel ? clampTelescope(tel) : defaultTelescope();
    this.scopeErect = tel?.erect === true;
    this.scopeExposureEv = 0;
    this.meteorBoost = doc.display?.meteorBoost ?? 1;
    this.impact = doc.impact ? { ...doc.impact } : null;
    this.epochMs = doc.epoch ? Date.parse(doc.epoch) : null;
    // 重ね書きはシーンが書いていれば従い、なければ今の設定のまま（プリセットを切り替えても星座の名前などが消えない）
    if (doc.display?.overlay) this.overlayOpts = { ...DEFAULT_OVERLAY, ...doc.display.overlay };
    this.walkStart = this.closeClock;
    this.standOn = doc.standOn ?? null;
    this.site = doc.site ? { ...doc.site } : { ...DEFAULT_STAND_SITE };
    this.lightPollution = defaultLightPollution(this.site.landscape);
    this.applySkyLook();
    // シーンが速さを決めていれば手動。日時のあるシーン（今の日時の太陽系など）は実時間（1 秒で 1 秒、ユーザーの要望 2026-12-12）。
    // ほかは自動（ADR 0021 §6：連星などは実時間では動いて見えない）
    this.time = doc.time
      ? applyTimeAction({ ...this.time, paused: false }, { kind: 'rate', log10Rate: doc.time.log10Rate })
      : this.epochMs !== null
        ? { ...this.time, paused: false, mode: 'manual', log10Rate: 0 }
        : { ...this.time, paused: false, mode: 'auto' };
    this.trails.clear();
    this.setObserver(doc.observer ?? null);
    this.setClocks(doc.clocks ?? null);
    this.camCoordS = 0;
    this.camLagS = 0;
    this.camRate = 1;
    this.camRateMinus1 = 0;
    this.camSeenDistantRate = Number.NaN;
    this.camWatchMode = 'weak';
    this.camWatchRadiusRs = Number.NaN;
    this.camInsideHorizon = false;
    this.watchLeft = { target: { kind: 'camera' }, bodyCoordS: 0, bodyLagS: 0, bodySample: null };
    this.watchRight = { target: { kind: 'infinity' }, bodyCoordS: 0, bodyLagS: 0, bodySample: null };
    this.preNsSurfaceGrid = null;
    this.snapshots.clear();
    this.startSnapshotId = this.snapshots.push('time.snapshot.start', this.world.time, this.snap());
    this.activateCamera(ctx);
  }

  private snap(): SandboxSnapshot {
    return {
      world: this.world.snapshot(),
      obs: this.obsRt,
      camCoordS: this.camCoordS,
      camLagS: this.camLagS,
      watchSlots: {
        leftCoordS: this.watchLeft.bodyCoordS,
        leftLagS: this.watchLeft.bodyLagS,
        rightCoordS: this.watchRight.bodyCoordS,
        rightLagS: this.watchRight.bodyLagS,
      },
    };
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
  /** 中性子星の表面に立つ前の視野角（宇宙へ戻るときに広角 90° を戻す） */
  private preNsSurfaceFovDeg: number | null = null;
  private preNsSurfaceGrid: boolean | null = null;

  /** 中性子星の表面（一人称・hover+surface）へ直接入る */
  private enterNsSurface(ctx: EngineContext, id: number): void {
    const b = this.world.body(id);
    if (!b || b.spec.class !== 'neutron_star') return;
    const rs = schwarzschildRadius(b.derived.mass);
    if (!(rs > 0)) return;
    const starRadiusRs = b.derived.radius / rs;
    const alreadyOnBody = this.observer?.body === id;
    const wasNsSurface = !!(this.observer?.mode === 'hover' && this.observer.surface && alreadyOnBody);
    const rig = ctx.cameraRig;
    if (!this.observer && !this.standBody()) {
      this.preNsSurfaceFovDeg = this.fovDeg;
    }
    this.standOn = null;
    this.camFly = null;
    this.descent = null;
    this.ascent = null;
    const yawDeg = alreadyOnBody ? this.observer!.yawDeg : THREE.MathUtils.radToDeg(rig.yaw);
    const elevationDeg = alreadyOnBody ? this.observer!.elevationDeg : THREE.MathUtils.radToDeg(rig.pitch);
    this.setObserver({
      mode: 'hover',
      body: id,
      radiusRs: starRadiusRs * 1.001,
      yawDeg,
      elevationDeg: Math.max(-85, Math.min(85, elevationDeg)),
      split: false,
      surface: true,
    });
    if (!this.observer) return;
    this.focusId = id;
    this.selectedId = id;
    this.syncObserverCamera(ctx);
    if (!wasNsSurface) {
      if (this.preNsSurfaceGrid === null) this.preNsSurfaceGrid = this.grid;
      this.grid = true;
      rig.yaw = 0;
      rig.pitch = THREE.MathUtils.degToRad(8);
      rig.distance = Math.max(80, Math.min(VIEW_FOV_RANGE.max, 90));
      this.fovDeg = rig.distance;
    }
    this.time = { ...this.time, paused: false };
    this.pushStartSnapshot();
    this.preset = null;
    this.resetMotion();
  }

  /** 中性子星の表面から離脱し、全体が見える宇宙空間の視点へ戻る */
  private exitNsSurfaceToSpace(ctx: EngineContext): void {
    const o = this.observer;
    if (!o) return;
    const b = this.world.body(o.body);
    const rig = ctx.cameraRig;
    const restoreFov = this.preNsSurfaceFovDeg ?? (this.fovDeg > 70 ? FOV_DEG : this.fovDeg);
    this.preNsSurfaceFovDeg = null;
    if (this.preNsSurfaceGrid !== null) {
      this.grid = this.preNsSurfaceGrid;
      this.preNsSurfaceGrid = null;
    }
    this.fovDeg = restoreFov;
    this.orbitAngles = null;
    this.setObserver(null);
    this.syncObserverCamera(ctx);
    this.focusId = o.body;
    this.selectedId = o.body;
    const spaceDist = b
      ? Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, 6 * b.derived.radius))
      : Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, this.scale));
    rig.yaw = THREE.MathUtils.degToRad(o.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(Math.max(8, Math.min(45, Math.abs(o.elevationDeg) > 1 ? o.elevationDeg : 18)));
    rig.distance = spaceDist;
    this.scale = spaceDist;
    this.preset = null;
    this.resetMotion();
  }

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
    this.camFly = null;
    this.descent = null;
    this.ascent = null;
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
    // 往復の宇宙船を追っているときは、光行差を画素ごとの厳密な式で全天の背景に入れる（relativisticBoost）。1 次のカメラの傾きは使わない
    if (this.focusId !== null && this.world.indexOf(this.focusId) >= 0) {
      if (this.relativisticBoost()) return [0, 0, 0];
      return [...this.world.velocity(this.focusId)] as Vec3;
    }
    return [0, 0, 0];
  }

  /**
   * 動く観測者の全天の背景（ADR 0102 追記）：往復の宇宙船を追っているとき、親（地球）に対する速さの光行差とドップラー効果。
   * 星は太陽の静止系で止まっているとみなし、地球の公転（10⁻⁴ c）は省く [APPROXIMATION]。動いていなければ null
   */
  private relativisticBoost(): ObserverBoost | null {
    if (this.focusId === null || this.standBody() || this.observer) return null;
    const info = this.world.tripInfo(this.focusId);
    if (!info || info.state.beta === 0) return null;
    return observerBoost(info.dir, info.state.beta, info.state.gamma);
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
        this.camCoordS = e.data.camCoordS;
        this.camLagS = e.data.camLagS;
        this.watchLeft.bodyCoordS = e.data.watchSlots.leftCoordS;
        this.watchLeft.bodyLagS = e.data.watchSlots.leftLagS;
        this.watchLeft.bodySample = null;
        this.watchRight.bodyCoordS = e.data.watchSlots.rightCoordS;
        this.watchRight.bodyLagS = e.data.watchSlots.rightLagS;
        this.watchRight.bodySample = null;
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
      case 'replace': {
        // { id, class, keepMass: 1 | 0 }：置いてある天体を別の種類の天体に（位置・速度はそのまま、ADR 0064）
        if (!rec) return;
        const id = idOf(rec.id);
        const cls = rec.class;
        if (id === null || typeof cls !== 'string' || !(BODY_CLASSES as readonly string[]).includes(cls)) return;
        const cur = this.world.body(id);
        if (!cur) return;
        const origName = this.replacedBodyOrigins.get(id) ?? cur.spec.name;
        const r = this.world.replace(id, replacementSpec(cls as BodyClass, cur.derived.mass, rec.keepMass === 1));
        this.lastIssue = r.ok ? null : r.issue;
        if (r.ok) {
          this.replacedBodyOrigins.set(id, origName);
          this.selectedId = id;
          this.afterEdit();
        }
        return;
      }
      case 'addAuto':
        if (typeof v === 'string' && (BODY_CLASSES as readonly string[]).includes(v)) this.placeAuto(defaultSpec(v as BodyClass));
        return;
      case 'select':
        this.selectedId = idOf(v);
        return;
      case 'focus': {
        this.camFly = null;
        this.descent = null;
        this.ascent = null;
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
      case 'watchTarget': {
        const slot = rec?.slot === 'right' ? this.watchRight : this.watchLeft;
        const defaultKind = rec?.slot === 'right' ? 'infinity' : 'camera';
        if (rec?.kind === 'infinity') {
          slot.target = { kind: 'infinity' };
          return;
        }
        if (rec?.kind === 'body' && typeof rec.id === 'number') {
          const b = this.world.body(rec.id);
          if (!b) return;
          const bhRadiusRs = typeof rec.radiusRs === 'number' && Number.isFinite(rec.radiusRs) ? rec.radiusRs : DEFAULT_BH_WATCH_RADIUS_RS;
          slot.target = { kind: 'body', id: rec.id, bhRadiusRs };
          slot.bodyCoordS = 0;
          slot.bodyLagS = 0;
          this.refreshBodyWatch(0);
          return;
        }
        if (rec?.kind === 'clock' && typeof rec.index === 'number') {
          const index = Math.floor(rec.index);
          if (this.clockSet && index >= 0 && index < this.clockSet.clocks.length) {
            slot.target = { kind: 'clock', index };
          }
          return;
        }
        if (rec?.kind === 'camera') {
          slot.target = { kind: 'camera' };
          return;
        }
        slot.target = { kind: defaultKind };
        return;
      }
      case 'observer': {
        // 観測者を置く／外す（ADR 0022）。value：{ mode, body, radiusRs, yawDeg?, elevationDeg?, split? } か 'free'
        const rig = ctx.cameraRig;
        if (!rec) {
          const o = this.observer;
          if (!o) return;
          if (o.mode === 'hover' && o.surface && this.world.body(o.body)?.spec.class === 'neutron_star') {
            this.exitNsSurfaceToSpace(ctx);
            return;
          }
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
        const wasNsSurface = !!(this.observer?.mode === 'hover' && this.observer.surface && this.observer.body === o.body);
        this.setObserver(o);
        if (this.observer) this.standOn = null;
        if (!this.observer) return;
        this.focusId = o.body;
        this.selectedId = o.body;
        if (o.mode === 'hover' && o.surface && this.observerBody()?.kind === 'neutron_star') {
          if (!wasNsSurface) {
            if (this.preNsSurfaceGrid === null) this.preNsSurfaceGrid = this.grid;
            this.grid = true;
            rig.yaw = 0;
            rig.pitch = THREE.MathUtils.degToRad(8);
            rig.distance = 90;
          }
        } else if (wasFree) {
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
        if (id !== null) {
          const name = this.world.body(id)?.spec.name ?? '';
          if (this.world.remove(id)) {
            if (!this.addedBodyIds.has(id) && name) this.removedBodyNames.add(name);
            this.movedBodyIds.delete(id);
            this.addedBodyIds.delete(id);
            this.replacedBodyOrigins.delete(id);
            this.orbitParentOverride.delete(id);
            for (const [cid, pid] of [...this.orbitParentOverride]) {
              if (pid === id) this.orbitParentOverride.delete(cid);
            }
            this.afterEdit();
          }
        }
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
      case 'rlofForward': {
        // 質量移動の早送り（ADR 0076 追記 4）：v は年数（0 以下なら外層がなくなるまで）
        const p = this.transferPairFor(this.selectedId);
        if (!p || typeof v !== 'number') return;
        const r = fastForwardTransfer(this.world, p, v > 0 ? v : Infinity);
        this.rlofResult = r.ok ? (r.collapsed ? 'collapsed' : r.chandrasekhar ? 'chandrasekhar' : r.exhausted ? 'exhausted' : 'done') : r.reason;
        if (r.ok) {
          this.rlofYears = r.years;
          this.preset = null;
          this.afterEdit();
        }
        return;
      }
      case 'circular': {
        const id = idOf(v);
        if (id !== null && this.world.setMotion(id, null, 'circular', undefined, undefined, this.planeNormal())) {
          this.movedBodyIds.add(id);
          this.afterEdit();
        }
        return;
      }
      case 'orbitParent': {
        if (!rec) return;
        const id = idOf(rec.id);
        if (id === null || this.world.indexOf(id) < 0) return;
        const pid = idOf(rec.parentId);
        if (pid !== null && pid !== id && this.world.indexOf(pid) >= 0) this.orbitParentOverride.set(id, pid);
        else this.orbitParentOverride.delete(id);
        return;
      }
      case 'setOrbit': {
        if (!rec) return;
        const id = idOf(rec.id);
        const parentId = idOf(rec.parentId);
        if (id === null || parentId === null || id === parentId) return;
        const body = this.world.body(id);
        const parent = this.world.body(parentId);
        if (!body || !parent) return;
        const rawA = Number(rec.a);
        const rawE = Number(rec.e);
        const rawInc = Number(rec.incDeg);
        const rawOmega = Number(rec.omegaDeg);
        const rawArgp = Number(rec.argpDeg);
        const rawNu = Number(rec.nuDeg);
        if (
          !Number.isFinite(rawA) ||
          !Number.isFinite(rawE) ||
          !Number.isFinite(rawInc) ||
          !Number.isFinite(rawOmega) ||
          !Number.isFinite(rawArgp) ||
          !Number.isFinite(rawNu)
        ) {
          return;
        }
        const e = Math.max(0, Math.min(ORBIT_MAX_E, rawE));
        const incDeg = Math.max(0, Math.min(180, rawInc));
        const omegaDeg = wrapDeg360(rawOmega);
        const argpDeg = wrapDeg360(rawArgp);
        const nuDeg = wrapDeg360(rawNu);
        const minSafeR = Math.max(1.25 * (parent.derived.radius + body.derived.radius), 1e-6);
        const a = Math.max(rawA, minSafeR / Math.max(1 - e, 0.05));
        const mu = parent.derived.mass + body.derived.mass;
        if (!(mu > 0)) return;
        const st = orbitalElementsToState({ a, e, incDeg, omegaDeg, argpDeg, nuDeg }, mu);
        if (!st) return;
        const pPos = this.world.position(parentId);
        const pVel = this.world.velocity(parentId);
        const pos: Vec3 = [pPos[0] + st.r[0], pPos[1] + st.r[1], pPos[2] + st.r[2]];
        const vel: Vec3 = [pVel[0] + st.v[0], pVel[1] + st.v[1], pVel[2] + st.v[2]];
        const issue = this.world.placementIssue(pos, body.derived.radius, id);
        if (issue) {
          this.lastIssue = issue;
          return;
        }
        this.lastIssue = null;
        this.orbitParentOverride.set(id, parentId);
        if (this.world.setMotion(id, pos, vel, `orbit:${id}`, performance.now())) {
          this.trails.delete(id);
          this.movedBodyIds.add(id);
          this.afterEdit();
        }
        return;
      }
      case 'onePN':
        if (typeof v === 'boolean') {
          this.world.setOnePN(v);
          this.preset = null;
        }
        return;
      case 'evoPlay': {
        const want = rec ? rec.play === true || rec.play === 1 : v === true;
        const reqId = rec ? idOf(rec.id) : null;
        const fallbackStar = this.world.bodies.find((b) => b.spec.class === 'star')?.spec.id ?? null;
        const targetId = reqId ?? this.evoBodyId ?? fallbackStar;
        if (!want || targetId === null) {
          this.evoPlaying = false;
          return;
        }
        const b = this.world.body(targetId);
        if (!b || b.spec.class !== 'star') return;
        const ageRange = starAgeRange(b.spec.initialMass);
        if (this.evoBodyId !== targetId) {
          this.world.pushUndoSnapshot();
          this.evoStartAgeYr = b.spec.ageYr;
          this.evoBodyId = targetId;
          this.evoCollapsed = null;
          this.evoProgenitor = null;
        } else if (this.evoStartAgeYr === null) {
          this.evoStartAgeYr = b.spec.ageYr;
        }
        if (b.spec.ageYr >= ageRange.max - 1e3) {
          if (collapseRemnantSpec(b.spec.initialMass, b.spec.name) !== null) {
            this.triggerStarCollapse(ctx, targetId);
            return;
          }
          this.world.setStarAge(targetId, this.evoStartAgeYr, false);
        }
        this.evoPlaying = true;
        this.preset = null;
        return;
      }
      case 'evoCollapse': {
        this.evoPlaying = false;
        const reqId = rec ? idOf(rec.id) : idOf(v);
        const targetId = reqId ?? this.evoBodyId ?? this.selectedId;
        if (targetId === null) return;
        const b = this.world.body(targetId);
        if (!b || b.spec.class !== 'star') return;
        if (this.evoBodyId !== targetId) {
          this.world.pushUndoSnapshot();
          this.evoStartAgeYr = b.spec.ageYr;
        } else if (this.evoStartAgeYr === null) {
          this.evoStartAgeYr = b.spec.ageYr;
        }
        const maxAge = starAgeRange(b.spec.initialMass).max;
        if (b.spec.ageYr < maxAge) this.world.setStarAge(targetId, maxAge, false);
        this.triggerStarCollapse(ctx, targetId);
        this.preset = null;
        return;
      }
      case 'evoSpeed':
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) this.evoSpeed = Math.min(8, Math.max(0.1, v));
        return;
      case 'evoAdiabatic':
        if (typeof v === 'boolean') this.evoAdiabatic = v;
        return;
      case 'evoReset': {
        this.evoPlaying = false;
        const targetId = (rec ? idOf(rec.id) : null) ?? this.evoBodyId;
        if (targetId === null) return;
        if (this.evoCollapsed && this.evoProgenitor && this.evoProgenitor.id === targetId) {
          const p = this.evoProgenitor;
          this.world.collapseStar(p.id, { ...p.spec, ageYr: p.ageYr }, true);
          this.evoCollapsed = null;
          this.selectedId = p.id;
          this.focusId = p.id;
          this.afterEdit();
          this.post?.resetHistory();
          return;
        }
        const b = this.world.body(targetId);
        if (!b || b.spec.class !== 'star') return;
        const fallback = starAgeRange(b.spec.initialMass).default;
        this.world.setStarAge(targetId, this.evoStartAgeYr ?? fallback, false);
        this.afterEdit();
        return;
      }
      case 'evoStop':
        this.evoPlaying = false;
        this.evoBodyId = null;
        this.evoRateYrPerSec = 0;
        this.evoCollapsed = null;
        this.evoProgenitor = null;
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
      case 'spacetimeSheet':
        if (typeof v === 'boolean') this.spacetimeSheet = v;
        this.resetMotion();
        return;
      case 'spacetimeRays':
        if (typeof v === 'boolean') this.spacetimeRays = v;
        this.resetMotion();
        return;
      case 'sizeRuler':
        if (typeof v === 'boolean') this.sizeRuler = v ? (this.sizeRuler ?? { ref: 'auto', at: 'body' }) : null;
        return;
      case 'sizeRulerRef':
        if (this.sizeRuler && (v === 'auto' || (typeof v === 'string' && (RULER_REF_IDS as readonly string[]).includes(v)))) this.sizeRuler = { ...this.sizeRuler, ref: v as 'auto' | RulerRefId };
        return;
      case 'sizeRulerAt':
        if (this.sizeRuler && (v === 'body' || v === 'feature')) this.sizeRuler = { ...this.sizeRuler, at: v };
        return;
      case 'sizeRulerReset':
        this.rulerOffset = null;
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
        this.enterStandImmediate(ctx, fl.sunId);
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
      case 'observeMode':
        if (v === 'light' || v === 'neutrino' || v === 'gw') this.observeMode = v;
        else if (typeof v === 'string' && (ALL_SKY_NAMES as readonly string[]).includes(v)) {
          const name = v as AllSkyName;
          this.observeMode = name;
          if (!this.allSky.has(name)) {
            this.allSky.set(name, null);
            void loadAllSky(name).then((m) => this.allSky.set(name, m));
          }
        }
        this.post?.resetHistory();
        return;
      case 'nuGain':
        if (typeof v === 'number' && Number.isFinite(v)) this.nuGain = Math.max(0, Math.min(NU_GAIN_MAX, v));
        return;
      case 'mapGain':
        if (typeof v === 'number' && Number.isFinite(v)) this.mapGain = Math.max(-1, Math.min(3, v));
        return;
      case 'gwGain':
        if (typeof v === 'number' && Number.isFinite(v)) this.gwGain = Math.max(0, Math.min(NU_GAIN_MAX, v));
        return;
      case 'gwDetector':
        if (typeof v === 'boolean') this.gwDetector = v;
        return;
      case 'nuDetector':
        if (typeof v === 'boolean') this.nuDetector = v;
        return;
      case 'sunFilter':
        // true／false（日食グラスの入り切り）か 'none'・'glasses'・'ha'
        this.sunFilter = v === true ? 'glasses' : v === 'glasses' || v === 'ha' ? v : 'none';
        this.post?.resetHistory();
        return;
      case 'skyLook': {
        // 'naked' | 'photo' | 'guide'（表示モード）| Partial<SkyLook>（スライダー）
        if (typeof v === 'string' && (SKY_LOOK_MODES as readonly string[]).includes(v)) this.skyLook = { ...SKY_LOOK_PRESETS[v as SkyLookMode] };
        else if (rec) this.skyLook = clampSkyLook(rec as Partial<SkyLook>, this.skyLook);
        else return;
        this.applySkyLook();
        this.post?.resetHistory();
        return;
      }
      case 'lightPollution':
        if (typeof v !== 'number' || !Number.isFinite(v)) return;
        this.lightPollution = Math.max(0, Math.min(1, v));
        this.applySkyLook();
        this.post?.resetHistory();
        return;
      case 'cloudAmount':
        if (typeof v === 'number' && Number.isFinite(v)) this.cloudAmount = Math.max(0, Math.min(1, v));
        this.post?.resetHistory();
        return;
      case 'weather':
        // 天気を選ぶと雲の量のスライダーもその天気の値に（あとからスライダーで調整できる）
        if (isWeatherKind(v)) {
          this.weather = v;
          this.cloudAmount = weatherParams(v).cloudAmount;
        }
        this.post?.resetHistory();
        return;
      case 'probeRadius':
        if (typeof v === 'number' && Number.isFinite(v)) this.probeRadius = Math.max(0, Math.min(1, v));
        this.post?.resetHistory();
        return;
      case 'overlay': {
        // 重ね描きの切り替え：{ compass|gridAltAz|gridEq|bodyNames|constellationNames|constellationLines|dsoNames|starNames: 1 | 0 }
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
        // 自動導入（ADR 0056）。value：'body:3'・'star:Sirius'・'dso:M42'、止めるのは 'off'、または { target, instant?, scope? }
        const targetKey = typeof v === 'string' ? v : rec && typeof rec.target === 'string' ? rec.target : null;
        this.gotoTarget = targetKey ? parseGotoTarget(targetKey) : null;
        this.gotoState = null;
        this.gotoLastSet = null;
        if (this.gotoTarget) this.prepareSpaceGoto(ctx);
        if (rec && (typeof rec.scope === 'number' || typeof rec.scope === 'boolean') && Number(rec.scope) !== 0) {
          this.scopeOn = true;
          this.applySkyLook();
        }
        if (rec && (typeof rec.instant === 'number' || typeof rec.instant === 'boolean') && Number(rec.instant) !== 0 && this.gotoTarget) {
          this.aimGotoInstant(ctx, this.gotoTarget);
        }
        return;
      }
      case 'pointRaDec': {
        // 赤経・赤緯（J2000 [deg]）へ視線・望遠鏡を向ける。value：{ raDeg, decDeg, instant?, scope? }
        if (!rec) return;
        const ra = typeof rec.raDeg === 'number' ? rec.raDeg : Number.NaN;
        const dec = typeof rec.decDeg === 'number' ? rec.decDeg : Number.NaN;
        if (!Number.isFinite(ra) || !Number.isFinite(dec)) return;
        const norm = stepRaDecDeg(ra, dec, 0, 0);
        this.gotoTarget = { kind: 'radec', raDeg: norm.raDeg, decDeg: norm.decDeg };
        this.gotoState = null;
        this.gotoLastSet = null;
        this.prepareSpaceGoto(ctx);
        if ((typeof rec.scope === 'number' || typeof rec.scope === 'boolean') && Number(rec.scope) !== 0) {
          this.scopeOn = true;
          this.applySkyLook();
        }
        if ((typeof rec.instant === 'number' || typeof rec.instant === 'boolean') && Number(rec.instant) !== 0) {
          this.aimGotoInstant(ctx, this.gotoTarget);
        } else {
          this.post?.resetHistory();
        }
        return;
      }
      case 'telescope': {
        // 望遠鏡（ADR 0046・0050）。value：{ on?（1／0）, erect?（1／0）, exposureEv?, apertureMm?, focalMm?, eyepieceMm?, afovDeg?, seeingArcsec?, obstruction?, vaneMm? }
        if (!rec) return;
        if (typeof rec.on === 'number' || typeof rec.on === 'boolean') this.scopeOn = Number(rec.on) !== 0;
        if (typeof rec.erect === 'number' || typeof rec.erect === 'boolean') this.scopeErect = Number(rec.erect) !== 0;
        if (typeof rec.exposureEv === 'number' && Number.isFinite(rec.exposureEv)) this.scopeExposureEv = clampScopeExposureEv(rec.exposureEv);
        this.scopeSetup = clampTelescope(rec as Partial<TelescopeSetup>, this.scopeSetup);
        this.applySkyLook();
        this.post?.resetHistory();
        return;
      }
      case 'siteLat':
      case 'siteLon':
      case 'siteAlt': {
        // 立つ地点（ADR 0033）。高度は上限（300 km）で止まる。宇宙へは自動で出ない（ADR 0091）
        if (typeof v !== 'number' || !Number.isFinite(v)) return;
        if (command.name === 'siteAlt') {
          this.descent = null;
          this.ascent = null;
        }
        const key = command.name === 'siteLat' ? 'latDeg' : command.name === 'siteLon' ? 'lonDeg' : 'altitudeM';
        this.site = clampStandSite({ ...this.site, [key]: v });
        this.post?.resetHistory();
        return;
      }
      case 'siteAltStep': {
        // PageUp / PageDown による連続的な高度変更：上限（300 km）で止まる（ADR 0091）
        if (typeof v !== 'number' || !Number.isFinite(v) || this.standBody()?.kind !== 'rocky') return;
        this.descent = null;
        this.ascent = null;
        const factor = v > 0 ? 1.25 : 1 / 1.25;
        const nextAlt = this.site.altitudeM * factor;
        this.site = clampStandSite({ ...this.site, altitudeM: nextAlt });
        this.post?.resetHistory();
        return;
      }
      case 'landscape': {
        // 地上の風景（ADR 0034・0068）。高度は変えない
        if (typeof v !== 'string' || !(LANDSCAPES as readonly string[]).includes(v)) return;
        this.site = withLandscape(this.site, v as Landscape);
        // 光害は風景の初期値に（都市 0.8、ADR 0068）。あとはスライダーで自由に
        this.lightPollution = defaultLightPollution(v);
        this.applySkyLook();
        this.post?.resetHistory();
        return;
      }
      case 'jumpSite': {
        const stand = this.standBody();
        if (!stand || stand.kind !== 'rocky') return;
        const b = this.world.body(stand.id);
        if (!b || (v !== 'day' && v !== 'aurora')) return;
        this.descent = null;
        this.ascent = null;
        const params = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(stand.id), true);
        const spin = params.rocky?.spin ?? 0;
        const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
        const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
        const subsolar = siteFromDirection(obl, spin, this.closeLightDir(stand.id), pl);
        const sunBody = bodyVector(subsolar.latDeg, subsolar.lonDeg);
        if (v === 'day') {
          const target = daylightTargetSite(sunBody, this.site.latDeg);
          this.site = clampStandSite({ ...this.site, latDeg: target.latDeg, lonDeg: target.lonDeg });
          ctx.cameraRig.pitch = 0.08;
        } else {
          const poleVec = auroraPoleFromTiltDeg(params.aurora.tiltDeg);
          const kp =
            params.rocky?.earth && !params.aurora.customField
              ? (this.effectiveKp() ?? this.auroraKp ?? 2)
              : Math.max(2, Math.min(9, params.aurora.strength));
          const target = auroraTargetSite(poleVec, sunBody, kp);
          this.site = clampStandSite({ ...this.site, latDeg: target.latDeg, lonDeg: target.lonDeg });
          const targetVec = bodyVector(target.latDeg, target.lonDeg);
          const northHem = targetVec[0] * poleVec[0] + targetVec[1] * poleVec[1] + targetVec[2] * poleVec[2] >= 0;
          const pLat = northHem ? 90 - params.aurora.tiltDeg : -(90 - params.aurora.tiltDeg);
          const pLon = northHem ? -72.8 : 107.2;
          const sitePose = rockyStandPose(obl, spin, target.latDeg, 1, 0, target.lonDeg, pl);
          const poleWorld = rockyStandPose(obl, spin, pLat, 1, 0, pLon, pl).up;
          const aa = altAzOf(poleWorld, sitePose);
          ctx.cameraRig.yaw = aa.az;
          ctx.cameraRig.pitch = 0.35;
        }
        this.gotoTarget = null;
        this.gotoState = null;
        this.gotoLastSet = null;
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
        // 天体の一覧のダブルクリック（シームレス飛行）：現在の視点・姿勢からその天体の半径 3 倍の位置へ移動（降りない）
        const id = idOf(v);
        const b = id !== null ? this.world.body(id) : undefined;
        if (id === null || !b) return;
        if (this.standOn !== null) {
          this.startLiftoff(ctx, id === this.standOn ? { kind: 'space' } : { kind: 'zoomTo', id });
          return;
        }
        let poseOverride: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } | undefined;
        if (this.observer) {
          poseOverride = this.captureCameraPose();
          this.setObserver(null);
          this.syncObserverCamera(ctx);
        }
        this.startCamFly(ctx, {
          targetId: id,
          toDistance: Math.max(DISTANCE_LIMITS.min, LANDING_ZOOM_RADII * b.derived.radius),
          toDirMode: 'approach',
          onArrive: 'orbit',
          poseOverride,
        });
        this.resetMotion();
        return;
      }
      case 'land': {
        // ダブルクリックで天体に降りる（ADR 0035）。立てない天体は追うだけのシームレス飛行。すでに立っていれば上昇して移る
        const id = idOf(v);
        const b = id !== null ? this.world.body(id) : undefined;
        if (id === null || !b) return;
        this.selectedId = id;
        if (b.spec.class === 'neutron_star') {
          if (this.observer?.mode === 'hover' && this.observer.surface && this.observer.body === id) return;
          const bp = this.world.position(id);
          const dist = Math.hypot(this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]);
          if (this.focusId === id && dist <= 8 * b.derived.radius) {
            this.enterNsSurface(ctx, id);
            return;
          }
          this.handleCommand(ctx, { type: 'experiment', name: 'zoomTo', value: id });
          return;
        }
        if (standKindOf(b.spec) === null) {
          this.handleCommand(ctx, { type: 'experiment', name: 'zoomTo', value: id });
          return;
        }
        if (this.standOn === id) {
          // 離脱中の上昇中に同じ天体を再度選べば、今の高度から降下へ折り返す
          if (this.ascent) {
            const curAlt = this.eyeAltitudeM();
            this.ascent = null;
            if (this.standBody()?.kind === 'rocky') {
              this.descent = { t: 0, from: Math.max(this.standAltitudeM(), curAlt), durationS: DESCENT_SECONDS * 0.6 };
            }
          }
          return;
        }
        if (this.standOn !== null) {
          this.startLiftoff(ctx, { kind: 'land', id });
          return;
        }
        let poseOverride: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } | undefined;
        let obsScale: number | undefined;
        if (this.observer) {
          poseOverride = this.captureCameraPose();
          obsScale = Math.max(this.scale, b.derived.radius);
          this.setObserver(null);
          this.syncObserverCamera(ctx);
        }
        // 1 回目：天体を拡大（半径の 3 倍まで寄る）。拡大しているとき：ダブルクリックした地表の点に降りる
        const bp = this.world.position(id);
        const pos = poseOverride ? poseOverride.pos : this.camPos;
        const dist = Math.hypot(pos[0] - bp[0], pos[1] - bp[1], pos[2] - bp[2]);
        const R = b.derived.radius;
        const close = this.focusId === id && dist <= LANDING_ZOOM_RADII * 2 * R;
        if (!close && !poseOverride) {
          this.startCamFly(ctx, {
            targetId: id,
            toDistance: Math.max(DISTANCE_LIMITS.min, LANDING_ZOOM_RADII * R),
            toDirMode: 'approach',
            onArrive: 'orbit',
          });
        } else {
          const ray = this.lastPickRay;
          const hit = ray ? raySphereHit(ray.origin, ray.dir, bp, R) : null;
          if (hit) {
            const rocky = standKindOf(b.spec) === 'rocky';
            const spin = rocky ? (closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id), true).rocky?.spin ?? 0) : 0;
            const obl = rocky && b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
            const pl = rocky && b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
            const st = siteFromDirection(obl, spin, [hit[0] - bp[0], hit[1] - bp[1], hit[2] - bp[2]], pl);
            this.site = clampStandSite({ ...this.site, latDeg: st.latDeg, lonDeg: st.lonDeg });
          }
          this.startCamFly(ctx, {
            targetId: id,
            toDistance: this.landingDistanceFor(id),
            toDirMode: 'site',
            onArrive: 'land',
            poseOverride,
            startLocalScaleOverride: obsScale,
          });
        }
        this.resetMotion();
        return;
      }
      case 'standOn': {
        // 光球・地表に立つ／離れる：リアルタイムでは境界高度まで上昇・飛行してシームレスに切り替える
        const id = idOf(v);
        const b = id !== null ? this.world.body(id) : undefined;
        if (b?.spec.class === 'neutron_star' && id !== null) {
          this.enterNsSurface(ctx, id);
          return;
        }
        const targetId = b && standKindOf(b.spec) !== null ? id : null;
        if (ctx.capture) {
          this.enterStandImmediate(ctx, targetId);
          return;
        }
        if (targetId === null) {
          if (this.observer?.mode === 'hover' && this.observer.surface && this.observerBody()?.kind === 'neutron_star') {
            this.exitNsSurfaceToSpace(ctx);
            return;
          }
          if (this.standOn !== null) {
            this.startLiftoff(ctx, { kind: 'space' });
            return;
          }
          if (this.camFly && this.camFly.onArrive === 'land') {
            const tid = this.camFly.targetId;
            const tb = this.world.body(tid);
            if (tb) {
              this.startCamFly(ctx, {
                targetId: tid,
                toDistance: Math.max(DISTANCE_LIMITS.min, LANDING_ZOOM_RADII * tb.derived.radius),
                toDirMode: 'approach',
                onArrive: 'orbit',
              });
            }
          }
          return;
        }
        if (this.standOn === targetId) {
          if (this.ascent) {
            const curAlt = this.eyeAltitudeM();
            this.ascent = null;
            if (this.standBody()?.kind === 'rocky') {
              this.descent = { t: 0, from: Math.max(this.standAltitudeM(), curAlt), durationS: DESCENT_SECONDS * 0.6 };
            }
          }
          return;
        }
        if (this.standOn !== null) {
          this.startLiftoff(ctx, { kind: 'land', id: targetId });
          return;
        }
        let poseOverride: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } | undefined;
        let obsScale: number | undefined;
        if (this.observer) {
          poseOverride = this.captureCameraPose();
          obsScale = Math.max(this.scale, b!.derived.radius);
          this.setObserver(null);
          this.syncObserverCamera(ctx);
        }
        const nextKind = standKindOf(b!.spec);
        this.startCamFly(ctx, {
          targetId,
          toDistance: this.landingDistanceFor(targetId),
          toDirMode: nextKind === 'probe' ? 'approach' : 'site',
          onArrive: 'land',
          poseOverride,
          startLocalScaleOverride: obsScale,
        });
        this.resetMotion();
        return;
      }
      case 'plane':
        if (typeof v === 'string' && (PLACE_PLANES as readonly string[]).includes(v)) this.plane = v as PlacePlane;
        return;
      case 'solarDate': {
        const iso = parseEpoch(v);
        if (iso) this.applySolarDate(ctx, iso, false);
        return;
      }
      case 'solarGroup': {
        // 天体の組の入り切り（"comets:0" の形）。日時のあるシーンなら今の日時で作り直す（視点・立つ地点・表示は引き継ぐ）
        const m = typeof v === 'string' ? /^([a-z]+):([01])$/.exec(v) : null;
        if (!m || !(SOLAR_GROUP_KEYS as readonly string[]).includes(m[1])) return;
        this.solarGroups = { ...this.solarGroups, [m[1]]: m[2] === '1' };
        const ms = this.currentDateMs();
        if (ms !== null) this.applySolarDate(ctx, new Date(ms).toISOString(), true);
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

  /** 既定で隠す天体（一覧の木の組と同じ分け方：影響圏の入れ子の親と質量、src/ui/bodyTree.ts） */
  private defaultHidden(): Set<number> {
    const bodies = this.world.bodies;
    const parents = choosePrimaries(bodies.map((b) => ({ mass: b.derived.mass, pos: this.world.position(b.spec.id) as [number, number, number] })));
    return defaultHiddenIds(
      bodies.map((b, i) => ({ id: b.spec.id, cls: b.spec.class, mass: b.derived.mass, parentId: (parents[i] ?? -1) >= 0 ? bodies[parents[i]!]!.spec.id : null })),
    );
  }

  private handoffAltMFor(id: number): number {
    const b = this.world.body(id);
    if (!b) return DESCENT_HANDOFF_M;
    return handoffAltitudeM((b.derived.radius / KM) * 1000, isGasGiant(b.spec));
  }

  private standUpFor(id: number): Float64Vec3 {
    const b = this.world.body(id);
    if (!b) return [0, 1, 0];
    const kind = standKindOf(b.spec);
    if (kind === 'rocky') {
      const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id), true).rocky?.spin ?? 0;
      const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
      const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
      return rockyStandPose(obl, spin, this.site.latDeg, 1, 0, this.site.lonDeg, pl).up;
    }
    if (kind === 'sun') return rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg).up;
    return [0, 1, 0];
  }

  private landingDistanceFor(id: number): number {
    const b = this.world.body(id);
    if (!b) return DISTANCE_LIMITS.min;
    const kind = standKindOf(b.spec);
    if (kind === 'probe') return Math.max(DISTANCE_LIMITS.min, 2e-4);
    return kind === 'rocky' ? b.derived.radius + (this.handoffAltMFor(id) / 1000) * KM : b.derived.radius * 1.05;
  }

  private aimProbeInitial(ctx: EngineContext, probeId: number): void {
    const pp = this.world.position(probeId);
    const others = this.world.bodies.filter((x) => x.spec.id !== probeId);
    if (others.length === 0) return;
    let target = others.find((x) => x.spec.class === 'planet' && /earth|地球/i.test(x.spec.name ?? ''));
    if (!target) {
      let bestDist = Infinity;
      for (const x of others) {
        const xp = this.world.position(x.spec.id);
        const d = Math.hypot(xp[0] - pp[0], xp[1] - pp[1], xp[2] - pp[2]);
        if (d < bestDist) {
          bestDist = d;
          target = x;
        }
      }
    }
    if (!target) return;
    const tp = this.world.position(target.spec.id);
    const aa = altAzOf([tp[0] - pp[0], tp[1] - pp[1], tp[2] - pp[2]], PROBE_LOCAL);
    ctx.cameraRig.yaw = aa.az;
    ctx.cameraRig.pitch = aa.alt;
  }

  private captureCameraPose(): { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
    return {
      pos: [...this.camPos] as Float64Vec3,
      fwd: [f.x, f.y, f.z],
      up: [u.x, u.y, u.z],
    };
  }

  private enterStandImmediate(ctx: EngineContext, id: number | null, preserveOrbit = true): void {
    this.camFly = null;
    this.descent = null;
    this.ascent = null;
    const b = id !== null ? this.world.body(id) : undefined;
    const wasStanding = this.standBody() !== null;
    const nextStand = b && standKindOf(b.spec) !== null ? id : null;
    this.standOn = nextStand;
    if (!preserveOrbit && this.standOn === null) this.orbitAngles = null;
    if (!wasStanding && this.standOn !== null && !this.obsCamActive) {
      this.orbitAngles = { yaw: ctx.cameraRig.yaw, pitch: ctx.cameraRig.pitch };
      if (b && standKindOf(b.spec) === 'probe') this.aimProbeInitial(ctx, b.spec.id);
      else ctx.cameraRig.pitch = SandboxExperiment.DESCENT_END_PITCH;
    }
    if (this.standOn !== null && this.observer) this.setObserver(null);
    this.syncObserverCamera(ctx);
    this.post?.resetHistory();
  }

  private startCamFly(
    ctx: EngineContext,
    opts: {
      targetId: number;
      toDistance: number;
      toDirMode: 'approach' | 'site' | 'fixed';
      fixedDir?: Float64Vec3;
      onArrive: 'orbit' | 'land';
      turnFraction?: number;
      poseOverride?: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 };
      startLocalScaleOverride?: number;
    },
  ): void {
    const tb = this.world.body(opts.targetId);
    if (!tb) return;
    const pose = opts.poseOverride ?? this.captureCameraPose();
    const anchorId = !opts.poseOverride && this.focusId !== null && this.world.indexOf(this.focusId) >= 0 ? this.focusId : null;
    let fromRel: Float64Vec3;
    if (anchorId !== null) {
      const ap = this.world.position(anchorId);
      fromRel = [pose.pos[0] - ap[0], pose.pos[1] - ap[1], pose.pos[2] - ap[2]];
    } else {
      fromRel = [...pose.pos] as Float64Vec3;
    }
    const bp = this.world.position(opts.targetId);
    const dTravel = Math.hypot(pose.pos[0] - bp[0], pose.pos[1] - bp[1], pose.pos[2] - bp[2]);
    const startLocalScale =
      opts.startLocalScaleOverride ??
      (anchorId !== null
        ? Math.max(Math.hypot(fromRel[0], fromRel[1], fromRel[2]), this.world.body(anchorId)!.derived.radius)
        : Math.max(ctx.cameraRig.distance, tb.derived.radius));
    const span = Math.max(dTravel, Math.abs(dTravel - opts.toDistance));
    const durationS = flightDuration(span, Math.min(startLocalScale, opts.toDistance));
    this.selectedId = opts.targetId;
    this.descent = null;
    this.ascent = null;
    this.camFly = {
      targetId: opts.targetId,
      t: 0,
      durationS,
      fromAnchorId: anchorId,
      fromRel,
      fromFwd: pose.fwd,
      fromUp: pose.up,
      startLocalScale,
      toDistance: opts.toDistance,
      toDirMode: opts.toDirMode,
      fixedDir: opts.fixedDir,
      turnFraction: opts.turnFraction ?? 0.55,
      onArrive: opts.onArrive,
    };
  }

  private startLiftoff(
    ctx: EngineContext,
    next: { kind: 'space' } | { kind: 'zoomTo'; id: number } | { kind: 'land'; id: number },
    opts?: { immediateFromCurrentLook?: boolean; resetAltOnExit?: boolean },
  ): void {
    const stand = this.standBody();
    if (!stand) {
      if (next.kind === 'zoomTo') this.handleCommand(ctx, { type: 'experiment', name: 'zoomTo', value: next.id });
      else if (next.kind === 'land') this.handleCommand(ctx, { type: 'experiment', name: 'land', value: next.id });
      return;
    }
    const b = this.world.body(stand.id)!;
    if (stand.kind === 'sun' || stand.kind === 'probe') {
      const pose = this.captureCameraPose();
      if (stand.kind === 'probe') {
        const outDir: Float64Vec3 = [-pose.fwd[0], -pose.fwd[1], -pose.fwd[2]];
        this.enterStandImmediate(ctx, null, false);
        this.finishLiftoffToSpace(ctx, stand.id, pose, outDir, next, Math.max(this.scale * 0.25, 2e-4));
        return;
      }
      const siteUp = this.standUpFor(stand.id);
      const sp = this.world.position(stand.id);
      const posOut: Float64Vec3 = [sp[0] + siteUp[0] * b.derived.radius * 1.05, sp[1] + siteUp[1] * b.derived.radius * 1.05, sp[2] + siteUp[2] * b.derived.radius * 1.05];
      this.enterStandImmediate(ctx, null, false);
      this.finishLiftoffToSpace(ctx, stand.id, { pos: posOut, fwd: pose.fwd, up: pose.up }, siteUp, next, b.derived.radius * 0.05);
      return;
    }
    const curAlt = this.eyeAltitudeM();
    const toAltM = this.handoffAltMFor(stand.id);
    if (opts?.immediateFromCurrentLook || curAlt >= toAltM * 0.92) {
      const pose = this.captureCameraPose();
      const siteUp = this.standLocal?.up ? ([...this.standLocal.up] as Float64Vec3) : this.standUpFor(stand.id);
      const curAltR = (curAlt / 1000) * KM;
      this.enterStandImmediate(ctx, null, false);
      // 引き継ぎの高度（30 km）より高く立っていたら戻す：次に降りるときに引き継ぎから上へ昇ってしまわないように（ADR 0091）
      if (opts?.resetAltOnExit || this.site.altitudeM > toAltM) this.site = clampStandSite({ ...this.site, altitudeM: DEFAULT_STAND_SITE.altitudeM });
      this.finishLiftoffToSpace(ctx, stand.id, pose, siteUp, next, Math.max(curAltR, stand.radius * 0.005));
      return;
    }
    const dur = Math.max(0.45, Math.min(ASCENT_SECONDS, ASCENT_SECONDS * (Math.log(toAltM / Math.max(curAlt, 10)) / Math.log(toAltM / 50))));
    this.camFly = null;
    this.descent = null;
    this.ascent = { t: 0, fromAltM: curAlt, toAltM, fromPitch: ctx.cameraRig.pitch, durationS: dur, next };
  }

  private finishLiftoffToSpace(
    ctx: EngineContext,
    exitedId: number,
    pose: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 },
    siteUp: Float64Vec3,
    next: { kind: 'space' } | { kind: 'zoomTo'; id: number } | { kind: 'land'; id: number },
    startLocalScale?: number,
  ): void {
    if (next.kind === 'space') {
      const b = this.world.body(exitedId);
      if (!b) return;
      this.startCamFly(ctx, {
        targetId: exitedId,
        toDistance: Math.max(DISTANCE_LIMITS.min, b.spec.class === 'probe' ? 2e-3 : LANDING_ZOOM_RADII * b.derived.radius),
        toDirMode: 'fixed',
        fixedDir: siteUp,
        onArrive: 'orbit',
        turnFraction: 0.85,
        poseOverride: pose,
        startLocalScaleOverride: startLocalScale,
      });
      return;
    }
    const tb = this.world.body(next.id);
    if (!tb) return;
    if (next.kind === 'zoomTo') {
      this.startCamFly(ctx, {
        targetId: next.id,
        toDistance: Math.max(DISTANCE_LIMITS.min, LANDING_ZOOM_RADII * tb.derived.radius),
        toDirMode: 'approach',
        onArrive: 'orbit',
        poseOverride: pose,
        startLocalScaleOverride: startLocalScale,
      });
      return;
    }
    this.startCamFly(ctx, {
      targetId: next.id,
      toDistance: this.landingDistanceFor(next.id),
      toDirMode: 'site',
      onArrive: 'land',
      poseOverride: pose,
      startLocalScaleOverride: startLocalScale,
    });
  }

  private cancelFlyToCurrentPose(rig: OrbitCameraRig): void {
    if (!this.camFly) return;
    const { pos, fwd } = this.captureCameraPose();
    const t = this.target();
    if (this.focusId === null) {
      const d = Math.max(DISTANCE_LIMITS.min, this.scale);
      const tgt: Float64Vec3 = [pos[0] + fwd[0] * d, pos[1] + fwd[1] * d, pos[2] + fwd[2] * d];
      this.center = tgt;
      rig.set(tgt, pos);
    } else {
      rig.set(t, pos);
    }
    this.camFly = null;
  }

  private stepCamFly(ctx: EngineContext, dt: number): { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } | null {
    const L = this.camFly!;
    const tb = this.world.body(L.targetId);
    if (!tb || ctx.capture) {
      this.camFly = null;
      return null;
    }
    L.t += Math.min(dt, 0.1);
    const bp = this.world.position(L.targetId);
    let fromPos: Float64Vec3;
    if (L.fromAnchorId !== null && this.world.indexOf(L.fromAnchorId) >= 0) {
      const ap = this.world.position(L.fromAnchorId);
      fromPos = [ap[0] + L.fromRel[0], ap[1] + L.fromRel[1], ap[2] + L.fromRel[2]];
    } else {
      fromPos = L.fromRel;
    }
    let toDir: Float64Vec3;
    if (L.toDirMode === 'site') toDir = this.standUpFor(L.targetId);
    else if (L.toDirMode === 'fixed' && L.fixedDir) toDir = L.fixedDir;
    else {
      const dx = fromPos[0] - bp[0];
      const dy = fromPos[1] - bp[1];
      const dz = fromPos[2] - bp[2];
      const lenD = Math.hypot(dx, dy, dz);
      toDir = lenD > 1e-12 ? [dx / lenD, dy / lenD, dz / lenD] : [0, 0, 1];
    }
    const p = flightPose(L.t, L.durationS, {
      fromPos,
      fromFwd: L.fromFwd,
      fromUp: L.fromUp,
      targetCenter: bp,
      toDir,
      toDistance: L.toDistance,
      startLocalScale: L.startLocalScale,
      bodyRadius: tb.derived.radius,
      turnFraction: L.turnFraction,
    });
    if (!p.done) return { pos: p.pos, fwd: p.fwd, up: p.up };

    this.camFly = null;
    const rig = ctx.cameraRig;
    const rel: Float64Vec3 = [p.pos[0] - bp[0], p.pos[1] - bp[1], p.pos[2] - bp[2]];
    const a = orbitAnglesOf(rel);
    const lim = Math.PI / 2 - 1e-3;
    this.focusId = L.targetId;
    rig.target = [...bp] as Float64Vec3;
    rig.distance = Math.max(DISTANCE_LIMITS.min, Math.min(DISTANCE_LIMITS.max, Math.hypot(rel[0], rel[1], rel[2])));
    rig.yaw = a.yaw;
    rig.pitch = Math.max(-lim, Math.min(lim, a.pitch));

    if (L.onArrive === 'land') {
      this.enterStandImmediate(ctx, L.targetId);
      const st = this.standBody();
      if (st && st.kind === 'rocky') {
        const b = this.world.body(st.id)!;
        const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(st.id), true).rocky?.spin ?? 0;
        const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
        const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
        const pose = rockyStandPose(obl, spin, this.site.latDeg, 1, 0, this.site.lonDeg, pl);
        rig.yaw = yawFromScreenUp(p.up, pose.east, pose.north, pose.up);
        rig.pitch = -DESCENT_NADIR_PITCH;
        this.descent = { t: 0, from: Math.max(this.handoffAltMFor(st.id), this.site.altitudeM), durationS: DESCENT_SECONDS };
      } else if (st && st.kind === 'probe') {
        this.aimProbeInitial(ctx, st.id);
      } else {
        rig.yaw = 0;
        rig.pitch = SandboxExperiment.DESCENT_END_PITCH;
      }
    }
    return null;
  }

  /** 地表への降下の途中（ADR 0052）：経過時間・始めの高度 [m]・所要時間 [s]。高度は eyeAltitudeM、視線のピッチは cameraRig */
  private descent: { t: number; from: number; durationS: number } | null = null;
  /** 宇宙へ離脱する上昇の途中：経過時間・始めと境界の高度 [m]・始めの仰角 [rad]・離脱後の行き先 */
  private ascent: {
    t: number;
    fromAltM: number;
    toAltM: number;
    fromPitch: number;
    durationS: number;
    next: { kind: 'space' } | { kind: 'zoomTo'; id: number } | { kind: 'land'; id: number };
  } | null = null;
  /** 着いたときに地平線を見上げる仰角 [rad] */
  private static readonly DESCENT_END_PITCH = 0.15;

  /** 立つ目の高さ [m]：上昇・降下の途中はその高度、ふだんは視点パネルの高度 */
  private eyeAltitudeM(): number {
    if (this.ascent) {
      return ascentPose(this.ascent.t, this.ascent.fromAltM, this.ascent.toAltM, this.ascent.fromPitch, this.ascent.durationS).altitudeM;
    }
    if (this.descent) {
      return descentPose(this.descent.t, this.descent.from, this.standAltitudeM(), SandboxExperiment.DESCENT_END_PITCH, this.descent.durationS).altitudeM;
    }
    return this.standAltitudeM();
  }

  /** 立つ高度 [m]：ガス惑星・氷惑星では雲頂の上に GAS_FLOAT_M 浮かぶ（ADR 0058、雲の海を見渡す高さ） */
  private standAltitudeM(): number {
    const b = this.standOn !== null ? this.world.body(this.standOn) : undefined;
    if (b && isGasGiant(b.spec)) return this.site.altitudeM + GAS_FLOAT_M;
    // 都市はビルの屋上に立つ（ADR 0099）
    return landscapeEyeAltitudeM(this.site.altitudeM, this.site.landscape);
  }

  private stepDescent(ctx: EngineContext, dt: number): void {
    const D = this.descent!;
    if (ctx.capture || !this.standBody()) {
      this.descent = null;
      return;
    }
    D.t += Math.min(dt, 0.1);
    const p = descentPose(D.t, D.from, this.standAltitudeM(), SandboxExperiment.DESCENT_END_PITCH, D.durationS);
    ctx.cameraRig.pitch = p.pitch;
    if (p.done) this.descent = null;
  }

  private stepAscent(ctx: EngineContext, dt: number): void {
    const A = this.ascent!;
    const stand = this.standBody();
    if (ctx.capture || !stand) {
      this.ascent = null;
      return;
    }
    A.t += Math.min(dt, 0.1);
    const p = ascentPose(A.t, A.fromAltM, A.toAltM, A.fromPitch, A.durationS);
    ctx.cameraRig.pitch = p.pitch;
    if (!p.done) return;

    const b = this.world.body(stand.id)!;
    const bp = this.world.position(stand.id);
    const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(stand.id), true).rocky?.spin ?? 0;
    const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
    const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
    const sp = rockyStandPose(obl, spin, this.site.latDeg, stand.radius, rockyEyeHeight(b.derived, A.toAltM), this.site.lonDeg, pl);
    const lb = standLookBasis(ctx.cameraRig.yaw, p.pitch, sp.east, sp.north, sp.up);
    const pose: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } = {
      pos: [bp[0] + sp.pos[0], bp[1] + sp.pos[1], bp[2] + sp.pos[2]],
      fwd: lb.fwd,
      up: lb.up,
    };
    const siteUp: Float64Vec3 = [sp.up[0], sp.up[1], sp.up[2]];
    const startScale = Math.max((A.toAltM / 1000) * KM, stand.radius * 0.005);
    const next = A.next;
    this.ascent = null;
    this.enterStandImmediate(ctx, null, false);
    this.finishLiftoffToSpace(ctx, stand.id, pose, siteUp, next, startScale);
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
    this.addedBodyIds.add(r.id);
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

  /** ユーザーによる配置編集（移動・追加・置換・削除）があるか */
  private hasCustomBodyEdits(): boolean {
    return (
      this.movedBodyIds.size > 0 ||
      this.addedBodyIds.size > 0 ||
      this.replacedBodyOrigins.size > 0 ||
      this.removedBodyNames.size > 0
    );
  }

  /** 編集履歴（元に戻す等）と一致するよう、存在しない ID を整理する */
  private pruneCustomEditIds(): void {
    if (!this.world.canUndo) {
      this.movedBodyIds.clear();
      this.addedBodyIds.clear();
      this.replacedBodyOrigins.clear();
      this.removedBodyNames.clear();
      return;
    }
    const has = (id: number) => this.world.indexOf(id) >= 0;
    for (const id of [...this.movedBodyIds]) if (!has(id)) this.movedBodyIds.delete(id);
    for (const id of [...this.addedBodyIds]) if (!has(id)) this.addedBodyIds.delete(id);
    for (const id of [...this.replacedBodyOrigins.keys()]) if (!has(id)) this.replacedBodyOrigins.delete(id);
    for (const [cid, pid] of [...this.orbitParentOverride]) {
      if (!has(cid) || !has(pid) || cid === pid) this.orbitParentOverride.delete(cid);
    }
  }

  /** 日時を指定した太陽系（ADR 0040）を適用する。配置編集がある場合は時刻ジャンプや日時再構築でも天体の変更を保つ */
  private applySolarDate(ctx: EngineContext, iso: string, forceRebuild: boolean): void {
    const curMs = this.currentDateMs();
    const targetMs = Date.parse(iso);
    const hasEdits = this.hasCustomBodyEdits();

    // 地上視点からの時刻ジャンプ（朝・昼・夜・±1h 等、±48 時間以内）で配置編集があるときは、位置・速度を変えず自転角だけ進める
    if (!forceRebuild && hasEdits && curMs !== null && Number.isFinite(targetMs) && Math.abs(targetMs - curMs) <= 48 * 3_600_000) {
      const deltaMs = targetMs - curMs;
      this.epochMs = (this.epochMs ?? curMs) + deltaMs;
      this.world.shiftPlanetSpins(deltaMs / 1000);
      this.resetMotion();
      return;
    }

    const wasPaused = this.time.paused;
    const prevLP = this.lightPollution;
    const prevSkyLook = { ...this.skyLook };
    const prevStandId = this.standOn;
    const prevFocusId = this.focusId;
    const prevSelectedId = this.selectedId;
    const prevStandName = prevStandId !== null ? (this.world.body(prevStandId)?.spec.name ?? null) : null;
    const prevFocusName = prevFocusId !== null ? (this.world.body(prevFocusId)?.spec.name ?? null) : null;
    const prevSelectedName = prevSelectedId !== null ? (this.world.body(prevSelectedId)?.spec.name ?? null) : null;

    let customEdits: SolarCustomEdits | null = null;
    const prevMovedIds = new Set(this.movedBodyIds);
    const prevAddedIds = new Set(this.addedBodyIds);
    const prevReplacedOrigins = new Map(this.replacedBodyOrigins);
    const prevRemovedNames = new Set(this.removedBodyNames);
    const prevOrbitParents = new Map(this.orbitParentOverride);

    if (hasEdits) {
      const customBodies: CustomBodySnapshot[] = [];
      for (const b of this.world.bodies) {
        const bid = b.spec.id;
        const pos = [...this.world.position(bid)] as Vec3;
        const vel = [...this.world.velocity(bid)] as Vec3;
        if (prevAddedIds.has(bid)) {
          customBodies.push({ id: bid, spec: { ...b.spec }, position: pos, velocity: vel, kind: 'added' });
        } else if (prevReplacedOrigins.has(bid)) {
          customBodies.push({
            id: bid,
            spec: { ...b.spec },
            position: pos,
            velocity: vel,
            kind: 'replaced',
            originalName: prevReplacedOrigins.get(bid),
          });
        } else if (prevMovedIds.has(bid)) {
          customBodies.push({ id: bid, spec: { ...b.spec }, position: pos, velocity: vel, kind: 'moved' });
        }
      }
      const sunBody = this.world.bodies.find((b) => b.spec.name === 'Sun');
      const anchorId = prevStandId ?? prevFocusId;
      const anchorBody = anchorId !== null ? this.world.body(anchorId) : undefined;
      customEdits = {
        bodies: customBodies,
        removedNames: prevRemovedNames,
        ...(anchorBody
          ? {
              anchor: {
                name: anchorBody.spec.name,
                position: [...this.world.position(anchorBody.spec.id)] as Vec3,
                velocity: [...this.world.velocity(anchorBody.spec.id)] as Vec3,
                wasMoved: prevMovedIds.has(anchorBody.spec.id) || prevAddedIds.has(anchorBody.spec.id) || prevReplacedOrigins.has(anchorBody.spec.id),
              },
            }
          : {}),
        ...(sunBody
          ? {
              sun: {
                position: [...this.world.position(sunBody.spec.id)] as Vec3,
                velocity: [...this.world.velocity(sunBody.spec.id)] as Vec3,
              },
            }
          : {}),
      };
    }

    const overrides = new Map<string, Partial<Record<string, number>>>();
    if (this.epochMs !== null) {
      const copyKeys = ['ring', ...PLANET_RING_KEYS, ...PLANET_ATMO_KEYS, ...PLANET_MAG_KEYS];
      for (const b of this.world.bodies) {
        if (b.spec.class !== 'planet' || !b.spec.name) continue;
        const rec = b.spec as unknown as Record<string, number | undefined>;
        const patch: Partial<Record<string, number>> = {};
        let any = false;
        for (const k of copyKeys) {
          if (rec[k] !== undefined) {
            patch[k] = rec[k];
            any = true;
          }
        }
        if (any) overrides.set(b.spec.name, patch);
      }
    }
    const keep = serializeScene(this.currentScene());
    const extra = {
      view: keep.view,
      standOn: keep.standOn,
      site: keep.site,
      display: keep.display,
      time: keep.time,
    } as Parameters<typeof solarSystemScene>[1];
    const id = this.preset === 'solar-system' || this.epochMs !== null ? (this.preset === 'solar-system' ? 'solar-system' : null) : 'solar-system';
    const hidden = this.epochMs !== null ? this.hidden : null;
    let doc = parseScene(solarSystemScene(new Date(iso), { ...extra, groups: this.solarGroups }));
    if (overrides.size > 0) {
      for (const entry of doc.bodies) {
        if (entry.spec.class !== 'planet') continue;
        const patch = overrides.get(entry.spec.name);
        if (patch) entry.spec = clampSpec({ ...entry.spec, ...patch } as BodySpec);
      }
    }
    let idMap = new Map<number, number>();
    if (customEdits) {
      const res = mergeCustomEditsIntoSolarDoc(doc, customEdits);
      doc = res.doc;
      idMap = res.idMap;
    }
    const findBodyId = (oldId: number | null, name: string | null): number | undefined => {
      if (oldId !== null && idMap.has(oldId)) return idMap.get(oldId);
      return name ? doc.bodies.find((b) => b.spec.name === name)?.spec.id : undefined;
    };
    if (prevStandName || (prevStandId !== null && idMap.has(prevStandId))) {
      const sid = findBodyId(prevStandId, prevStandName);
      if (sid !== undefined) doc.standOn = sid;
      else delete doc.standOn;
    }
    if (doc.view && (prevFocusName || (prevFocusId !== null && idMap.has(prevFocusId)))) {
      const fid = findBodyId(prevFocusId, prevFocusName);
      if (fid !== undefined) doc.view.focus = fid;
      else doc.view.focus = doc.standOn ?? null;
    } else if (doc.standOn !== undefined && doc.view) {
      doc.view.focus = doc.standOn;
    }
    this.loadDoc(ctx, doc, id);
    if (customEdits) {
      for (const oid of prevMovedIds) this.movedBodyIds.add(idMap.get(oid) ?? oid);
      for (const oid of prevAddedIds) {
        const nid = idMap.get(oid);
        if (nid !== undefined) this.addedBodyIds.add(nid);
      }
      for (const [oid, orig] of prevReplacedOrigins) {
        const nid = idMap.get(oid);
        if (nid !== undefined) this.replacedBodyOrigins.set(nid, orig);
      }
      for (const rn of prevRemovedNames) this.removedBodyNames.add(rn);
      for (const [oid, opid] of prevOrbitParents) {
        const nid = idMap.get(oid) ?? (this.world.indexOf(oid) >= 0 ? oid : undefined);
        const npid = idMap.get(opid) ?? (this.world.indexOf(opid) >= 0 ? opid : undefined);
        if (nid !== undefined && npid !== undefined && nid !== npid) this.orbitParentOverride.set(nid, npid);
      }
      this.pruneCustomEditIds();
      this.preset = null;
    }
    if (hidden) this.hidden = new Set([...hidden].filter((x) => this.world.indexOf(x) >= 0));
    this.time = { ...this.time, paused: wasPaused };
    this.lightPollution = prevLP;
    this.skyLook = prevSkyLook;
    this.applySkyLook();
    if (prevSelectedName || (prevSelectedId !== null && idMap.has(prevSelectedId))) {
      this.selectedId = findBodyId(prevSelectedId, prevSelectedName) ?? null;
    }
  }

  /** 配置・パラメータの変更のあと：消えた天体の選択・追跡・軌跡を外す */
  private afterEdit(): void {
    const has = (id: number | null) => id !== null && this.world.indexOf(id) >= 0;
    this.pruneCustomEditIds();
    if (!has(this.selectedId)) this.selectedId = null;
    if (!has(this.focusId)) {
      if (this.focusId !== null) this.center = this.massCenter();
      this.focusId = null;
    }
    for (const id of [...this.trails.keys()]) if (!has(id)) this.trails.delete(id);
    if (this.evoBodyId !== null && !has(this.evoBodyId)) {
      this.evoPlaying = false;
      this.evoBodyId = null;
      this.evoRateYrPerSec = 0;
    }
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
    if (!this.time.paused) this.spacetimeVisualTime += dt;
    if (this.evoPlaying || this.stellarActivityInputs().length > 0) this.evoVisualClock += dt;
    if (this.evoPlaying && this.evoBodyId !== null && !ctx.capture) {
      const b = this.world.body(this.evoBodyId);
      if (!b || b.spec.class !== 'star') {
        this.evoPlaying = false;
        this.evoBodyId = null;
        this.evoRateYrPerSec = 0;
      } else {
        const track = trackForMass(b.spec.initialMass);
        const maxAge = starAgeRange(b.spec.initialMass).max;
        const res = advanceStellarAge(track, b.spec.ageYr, dt, this.evoSpeed, maxAge);
        this.world.setStarAge(this.evoBodyId, res.ageYr, this.evoAdiabatic);
        this.evoRateYrPerSec = res.rateYrPerSec;
        if (this.closeId === null && this.exactId === null && this.standOn === null && this.focusId === this.evoBodyId) {
          const updated = this.world.body(this.evoBodyId);
          if (updated) {
            const act = stellarTransitionActivity(track, res.ageYr, this.evoVisualClock);
            const starR = updated.derived.radius * act.pulseRadiusFactor;
            const minDist = starR * 2.8;
            if (ctx.cameraRig.distance < minDist) {
              ctx.cameraRig.distance = Math.min(
                DISTANCE_LIMITS.max,
                ctx.cameraRig.distance + (minDist - ctx.cameraRig.distance) * Math.min(1, dt * 4),
              );
            }
          }
        }
        if (res.finished) {
          if (!this.triggerStarCollapse(ctx, this.evoBodyId)) this.evoPlaying = false;
        }
      }
    }
    const T = this.dynamicalTime();
    // 観測者がいれば、その運動に合わせた自動の速さ（落下：0.55 r^{3/2} r_s/c 毎秒、周回：1 周 20 秒、ADR 0022 §2.3）
    let ob = this.observerBody();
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
      const verBefore = this.world.version;
      const r = this.world.advance(this.reverse ? -adv.dT : adv.dT);
      if (this.world.version !== verBefore) {
        if (this.observer?.surface && ob?.kind === 'neutron_star' && this.observerBody()?.kind !== 'neutron_star') {
          this.setObserver(null);
        }
        this.syncObserver();
        this.syncClocks();
        ob = this.observerBody();
      }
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

    // 高度を上げきって離脱が予約されていれば、今フレームでシームレスに宇宙へ切り替える
    // シームレス飛行・離脱・着陸降下（ADR 0035・0052）
    let flyLook: { pos: Float64Vec3; fwd: Float64Vec3; up: Float64Vec3 } | null = null;
    if (this.ascent) this.stepAscent(ctx, dt);
    if (this.camFly) flyLook = this.stepCamFly(ctx, dt);
    else if (this.descent) this.stepDescent(ctx, dt);
    // 追う天体に注視点を合わせる
    ctx.cameraRig.target = this.target();
    // 宇宙での導入（ADR 0089）：カメラの位置を保ったまま向きを目標へ回し、追い続ける
    if (!flyLook && !this.observer && this.standBody() === null) this.applySpaceGoto(ctx, dt);
    let flyLookValid = false;
    if (flyLook) {
      const L = this.camFly;
      const bp = L ? this.world.position(L.targetId) : ctx.cameraRig.target;
      this.camPos = flyLook.pos;
      this.scale = Math.max(DISTANCE_LIMITS.min, Math.hypot(flyLook.pos[0] - bp[0], flyLook.pos[1] - bp[1], flyLook.pos[2] - bp[2]));
      const ang = orbitAnglesOf([flyLook.pos[0] - bp[0], flyLook.pos[1] - bp[1], flyLook.pos[2] - bp[2]]);
      this.camYaw = ang.yaw;
      this.camPitch = ang.pitch;
      flyLookValid = true;
    } else {
      this.scale = ctx.cameraRig.distance;
      this.camYaw = ctx.cameraRig.yaw;
      this.camPitch = ctx.cameraRig.pitch;
      this.camPos = ctx.cameraRig.position();
    }
    this.obsPose = ob && this.obsRt ? observerPose(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs) : null;
    this.splitPose = ob && this.obsRt ? splitHoverPose(this.obsRt, this.observer!, ob.kind, ob.chi, ob.starRadiusRs) : null;
    this.syncObserverCamera(ctx);
    let look: { fwd: Float64Vec3; up: Float64Vec3 } | null = flyLookValid ? { fwd: flyLook!.fwd, up: flyLook!.up } : null;
    if (this.obsPose && ob) {
      // 観測者に乗ったカメラ：位置は観測者、ドラッグ（rig の yaw・pitch）は視線の向き（ADR 0022 §2.2）
      const unit = ob.kind === 'kerr' ? ob.rs / 2 : ob.rs;
      const bp = this.world.position(this.observer!.body);
      const q = this.obsPose.pos;
      this.camPos = [bp[0] + q[0] * unit, bp[1] + q[1] * unit, bp[2] + q[2] * unit];
      this.scale = Math.hypot(q[0], q[1], q[2]) * unit;
      const sp = ob.kind === 'schwarzschild' ? surfacePose(this.obsRt!, this.observer!) : null;
      const nsSurf = ob.kind === 'neutron_star' && this.observer?.mode === 'hover' && this.observer.surface;
      look = sp
        ? surfaceLookBasis(sp, ctx.cameraRig.yaw, ctx.cameraRig.pitch)
        : nsSurf
          ? nsSurfaceLookBasis(this.obsPose.dir, ctx.cameraRig.yaw, ctx.cameraRig.pitch)
          : observerLookBasis(this.obsPose.dir, ctx.cameraRig.yaw, ctx.cameraRig.pitch);
    } else {
      const stand = this.standBody();
      if (stand && stand.kind === 'rocky') {
        // 岩石惑星の地表に立つ（ADR 0027 V4）：緯度 35°・経度 0 の地点が実際の自転で回る。目の高さ 50 m。
        // 視線はその地点の東・北・上で、ヨー 0 が北、ピッチが仰角
        const b = this.world.body(stand.id)!;
        const bp = this.world.position(stand.id);
        const spin = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(stand.id), true).rocky?.spin ?? 0;
        const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
        const pl = b.spec.class === 'planet' ? b.spec.poleLonDeg : 90;
        const pose = rockyStandPose(obl, spin, this.site.latDeg, stand.radius, rockyEyeHeight(b.derived, this.eyeAltitudeM()), this.site.lonDeg, pl);
        this.camPos = [bp[0] + pose.pos[0], bp[1] + pose.pos[1], bp[2] + pose.pos[2]];
        this.standLocal = { east: pose.east, north: pose.north, up: pose.up };
        this.scale = stand.radius;
        this.applyGoto(ctx, dt);
        // 真下を見下ろしても画面の上向きが決まる（降下の引き継ぎ、ADR 0052）
        look = standLookBasis(ctx.cameraRig.yaw, ctx.cameraRig.pitch, pose.east, pose.north, pose.up);
      } else if (stand && stand.kind === 'probe') {
        const pp = this.world.position(stand.id);
        this.camPos = [pp[0], pp[1], pp[2]];
        let nearestDist = Infinity;
        for (const x of this.world.bodies) {
          if (x.spec.id === stand.id || this.hidden.has(x.spec.id)) continue;
          const xp = this.world.position(x.spec.id);
          const d = Math.hypot(xp[0] - pp[0], xp[1] - pp[1], xp[2] - pp[2]) - x.derived.radius;
          if (d > 0 && d < nearestDist) nearestDist = d;
        }
        this.scale = Number.isFinite(nearestDist) ? Math.max(1e-7, Math.min(nearestDist * 0.12, 1)) : 1e-4;
        this.standLocal = PROBE_LOCAL;
        this.applyGoto(ctx, dt);
        look = standLookBasis(ctx.cameraRig.yaw, ctx.cameraRig.pitch, PROBE_LOCAL.east, PROBE_LOCAL.north, PROBE_LOCAL.up);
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
    const watchDT = adv.dT > 0 && !blocked ? (this.reverse ? -adv.dT : adv.dT) * T0_SECONDS : 0;
    this.updateFreeCamWatch(watchDT);
    this.refreshBodyWatch(watchDT);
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

  /** 軌跡を付ける位置（ADR 0100）：衛星は親の見える位置、ほかは原点（null） */
  private trailOriginOf(id: number): [number, number, number] | null {
    const a = this.trailAnchor.get(id) ?? -1;
    if (a < 0 || !this.world.body(a)) return null;
    const c = this.seenPos(a);
    return [c[0], c[1], c[2]];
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
    // 衛星は親に対する位置で（ADR 0100）：太陽の基準では親の公転で引き伸ばされたらせんになり、衛星のそばで乱れた線に見えた
    const bodies = this.world.bodies;
    const anchors = trailAnchors(choosePrimaries(bodies.map((b) => ({ mass: b.derived.mass, pos: this.world.position(b.spec.id) as [number, number, number] }))));
    bodies.forEach((b, i) => {
      const id = b.spec.id;
      const p = this.world.position(id);
      const anchor = anchors[i] >= 0 ? bodies[anchors[i]].spec.id : -1;
      let tr = this.trails.get(id);
      // 基準が変わったら（影響圏を出入りした）描き直す
      if (tr && (this.trailAnchor.get(id) ?? -1) !== anchor) tr = undefined;
      if (!tr) this.trails.set(id, (tr = []));
      this.trailAnchor.set(id, anchor);
      const o = anchor >= 0 ? this.world.position(anchor) : null;
      tr.push(p[0] - (o ? o[0] : 0), p[1] - (o ? o[1] : 0), p[2] - (o ? o[2] : 0));
      if (tr.length > 3 * TRAIL_POINTS) tr.splice(0, tr.length - 3 * TRAIL_POINTS);
      // 衛星は親のまわり 1 周まで（ADR 0100 追記）：何十周もの輪が重なると足し合わせで白く飽和し、太い帯に見えた
      if (o) {
        const k = trailKeepFrom(tr, 2 * Math.PI);
        if (k > 0) tr.splice(0, 3 * k);
      }
    });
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
    // 望遠鏡をのぞいているときは、ホイール（Ctrl の有無によらず）で接眼レンズの焦点距離を変える（倍率が変わる）。
    // 宇宙でカメラが天体に近づくと、倍率でなく距離が変わって紛らわしかった（ユーザーの要望 2026-12-18）。
    // 地表の Shift＋ホイール（高度）はそのまま
    if (this.scopeOn && !mods.shift) {
      this.scopeSetup = clampTelescope({ eyepieceMm: this.scopeSetup.eyepieceMm * f }, this.scopeSetup);
      this.post?.resetHistory();
      return true;
    }
    if (mods.ctrl) {
      if (this.obsCamActive) return false;
      this.fovDeg = Math.max(VIEW_FOV_RANGE.min, Math.min(VIEW_FOV_RANGE.max, this.fovDeg * f));
      this.post?.resetHistory();
      return true;
    }
    if (this.obsCamActive && !mods.ctrl) {
      // 地表に立つとき Shift + ホイールで高度を変える。上限（300 km）で止まる（ADR 0091）
      if (this.standBody()?.kind === 'rocky' && mods.shift) {
        this.descent = null;
        this.ascent = null;
        const nextAlt = this.site.altitudeM * Math.exp(-deltaY * 0.0025);
        this.site = clampStandSite({ ...this.site, altitudeM: nextAlt });
        this.post?.resetHistory();
        return true;
      }
      return false;
    }
    if (this.camFly && !mods.ctrl) this.cancelFlyToCurrentPose(rig);
    if (this.focusId !== null || this.drag) return false;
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
    if (this.camFly) this.cancelFlyToCurrentPose(rig);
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
      // 分裂の直後の増光（ADR 0075）：はがれた面から新しい氷が出て数日だけ明るい
      const H = spec.absMag + burstMagOffset(spec.burstMag ?? 0, (spec.burstTime ?? 0) * T0_SECONDS, spec.burstDecayDays ?? 0, this.world.time * T0_SECONDS);
      const key = `${this.world.time}|${best.id}|${H}|${spec.activityN}|${spec.dust}|${state.position.join(',')}`;
      let cached = this.cometCache.get(id);
      if (!cached || cached.key !== key) {
        const rAu = Math.hypot(...state.position);
        const model = cometModel({ H, n: spec.activityN, dust: spec.dust, rAu, state, mu: GAUSS_K * GAUSS_K * best.mass, luminosity: best.L, timeDays: (this.world.time * T0_SECONDS) / 86400 });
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
    const roche = this.rocheShapes();
    // 隠した天体（一覧のチェック）と、いま乗っている探査機自身は描かない。軌道の親は隠した天体も含めて決める
    const selfProbeId = this.standBody()?.kind === 'probe' ? this.standOn : null;
    return shown.flatMap((b, i) => {
      if (this.hidden.has(b.spec.id) || b.spec.id === selfProbeId) return [];
      const act = this.starActivity(b);
      return [{
        id: b.spec.id,
        cls: b.spec.class,
        pos: this.seenPos(b.spec.id),
        radius: b.derived.radius * (act ? act.pulseRadiusFactor : 1),
        teffK: b.derived.teffK,
        trail: this.trails.get(b.spec.id) ?? [],
        trailOrigin: this.trailOriginOf(b.spec.id),
        orbit: orbits?.[i] ?? [],
        highlight: !capture && b.spec.id === this.hoverId,
        look: b.spec.class === 'planet' && b.derived.teffK === null ? this.spaceLook(b.spec.id) : undefined,
        probeShape: b.spec.class === 'probe' ? probeShapeOf(b.spec.name ?? '') : undefined,
        roche: roche.get(b.spec.id),
      }];
    });
  }

  private starActivity(b: { spec: BodySpec }): StellarTransitionActivity | null {
    if (b.spec.class !== 'star') return null;
    const track = trackForMass(b.spec.initialMass);
    return stellarTransitionActivity(track, b.spec.ageYr, this.evoVisualClock);
  }

  private triggerStarCollapse(ctx: EngineContext, id: number): boolean {
    const b = this.world.body(id);
    if (!b || b.spec.class !== 'star') return false;
    const remSpec = collapseRemnantSpec(b.spec.initialMass, b.spec.name);
    if (!remSpec) return false;
    const prevRadius = b.derived.radius;
    const finalAgeYr = b.spec.ageYr;
    this.evoProgenitor = { id, spec: { ...b.spec }, ageYr: this.evoStartAgeYr ?? starAgeRange(b.spec.initialMass).default };
    if (this.standOn === id) {
      this.standOn = null;
      this.closeId = null;
      this.scale = Math.max(this.scale, prevRadius * 3);
      ctx.cameraRig.distance = this.scale;
      this.syncObserverCamera(ctx);
    }
    const r = this.world.collapseStar(id, remSpec);
    if (!r.ok) return false;
    this.evoPlaying = false;
    this.evoBodyId = id;
    this.evoRateYrPerSec = 0;
    this.evoCollapsed = {
      id,
      remnant: remSpec.class === 'black_hole' ? 'black_hole' : 'neutron_star',
      startClock: this.evoVisualClock,
      startRadius: prevRadius,
      finalAgeYr,
    };
    this.selectedId = id;
    this.focusId = id;
    this.afterEdit();
    this.post?.resetHistory();
    return true;
  }

  private stellarActivityInputs(): StellarActivityVisual[] {
    const out: StellarActivityVisual[] = [];
    if (this.evoCollapsed) {
      const cb = this.world.body(this.evoCollapsed.id);
      if (cb && (cb.spec.class === 'black_hole' || cb.spec.class === 'neutron_star')) {
        if (!this.hidden.has(cb.spec.id)) {
          const burst = collapseBurstVisual(this.evoVisualClock - this.evoCollapsed.startClock, this.evoCollapsed.startRadius);
          if (burst.active) {
            out.push({
              pos: this.seenPos(cb.spec.id),
              starRadius: Math.max(cb.derived.radius, 0.05),
              flashStrength: burst.flashStrength,
              windStrength: 0,
              nebulaIonization: burst.nebulaIonization,
              nebulaRadius: burst.nebulaRadiusSolar,
              phaseTime: this.evoVisualClock,
            });
          }
        }
      } else {
        this.evoCollapsed = null;
      }
    }
    const stars = this.world.bodies.filter((b) => b.spec.class === 'star');
    stars.sort((a, b) => Number(b.spec.id === this.evoBodyId) - Number(a.spec.id === this.evoBodyId));
    for (const b of stars) {
      if (this.hidden.has(b.spec.id)) continue;
      const act = this.starActivity(b);
      if (!act) continue;
      if (act.flashStrength <= 0.01 && act.windStrength <= 0.01 && act.nebulaIonization <= 0.01) continue;
      out.push({
        pos: this.seenPos(b.spec.id),
        starRadius: b.derived.radius * act.pulseRadiusFactor,
        flashStrength: act.flashStrength,
        windStrength: act.windStrength,
        nebulaIonization: act.nebulaIonization,
        nebulaRadius: act.nebulaRadiusSolar,
        phaseTime: this.evoVisualClock,
      });
    }
    return out;
  }

  /** 宇宙から見る天体の見た目の変わらない部分（世界の版ごと）：模様・形・環・自転軸・自転の周期と初めの位相 */
  private spaceLookCache = { version: -1, map: new Map<number, { look: BodyLook; axis: [number, number, number]; ring: boolean; ringParams: [number, number, number, number]; periodS: number; phase0: number }>() };

  /**
   * 宇宙から見る天体の見た目（ADR 0063）：地上の空と同じ判定（closeViewParams・skyBodyLook）。
   * 自転角は世界の時刻の実際の自転（岩石は近接描画と同じ位相、ガス惑星は位相 0）
   */
  private spaceLook(id: number): SandboxRenderBody['look'] {
    if (this.spaceLookCache.version !== this.world.version) this.spaceLookCache = { version: this.world.version, map: new Map() };
    let c = this.spaceLookCache.map.get(id);
    const b = this.world.body(id);
    if (!b) return undefined;
    if (!c) {
      const prm = closeViewParams(b.spec, b.derived, 0, this.planetLight(id));
      const regime = prm.rocky?.climate.regime ?? null;
      const sky = skyBodyLook(prm.view, regime, prm.rocky?.earth ?? false, prm.rocky?.moon ?? false, prm.map, prm.known);
      const look = bodyLookOf(b.spec.name ?? '', sky, { map: prm.map, moonLook: prm.look, oblate: prm.oblate, regime, gas: isGasGiant(b.spec) });
      c = {
        look,
        axis: prm.spinAxis,
        ring: prm.ring,
        ringParams: prm.ringParams,
        periodS: Math.max(b.spec.class === 'planet' ? b.spec.rotationHours : 0, 1e-6) * 3600,
        phase0: prm.rocky ? (b.spec.class === 'planet' ? (b.spec.spinPhaseDeg * Math.PI) / 180 : 0) : 0,
      };
      this.spaceLookCache.map.set(id, c);
    }
    const t = this.world.time * T0_SECONDS;
    return { look: c.look, axis: c.axis, ring: c.ring, ringParams: withRingAid(c.ringParams, this.spaceExaggerate()), spin: ((2 * Math.PI * t) / c.periodS + c.phase0) % (2 * Math.PI), seed: id };
  }

  /**
   * 軌道の線（ユーザーの要望 2026-12-12、physics/orbitPath）：影響圏の入れ子で決めた親の天体のまわりの接触軌道。
   * 単位は G = 1（R☉・M☉・t₀）なので μ = m + M。線は親の見える位置に付ける。親のない天体（いちばん重い恒星）は線なし
   */
  private orbitLines(ids: readonly number[], only?: ReadonlySet<number>): number[][] {
    const bs = ids.map((id) => ({ id, mass: this.world.body(id)!.derived.mass, pos: this.world.position(id) }));
    const idToIdx = new Map(bs.map((b, i) => [b.id, i]));
    // 親はすべての天体から決め、線は only の天体だけ（なければすべて）。ユーザー指定の中心天体があればそちらを優先
    const par = choosePrimaries(bs);
    return bs.map((b, i) => {
      const ov = this.orbitParentOverride.get(b.id);
      const ovIdx = ov !== undefined ? idToIdx.get(ov) : undefined;
      const j = ovIdx !== undefined && ovIdx !== i ? ovIdx : par[i];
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
    // 最初の読み込みのあと、岩石惑星の地表のシェーダーを地球の区分から順に裏でコンパイルする（ADR 0053 追記 2）。
    // 読み込みの完了は最初の描画のあとに出るので、数フレーム描いて画面が出てから始める
    // 風景ごとに別のプログラムなので（ADR 0054 追記 2）、風景を替えたらその風景の分を先回りし直す
    const prewarmLand = this.site.landscape ?? 'horizon';
    if (this.close && !ctx.capture && (this.close.prewarmDone ? this.prewarmLand !== prewarmLand : ++this.prewarmFrames >= PREWARM_AFTER_FRAMES)) {
      // 最初は世界の全部の天体（岩石惑星 → ガス惑星 → 矮星・太陽、ADR 0054 追記 3）、
      // 風景を替えたときは立っている天体（なければ計画の先頭の地表）の地表の空だけ（ほかの区分は近づいたときに）
      const first = !this.close.prewarmDone;
      this.prewarmLand = prewarmLand;
      const plan = this.prewarmPlan();
      let items: PrewarmItem[] = plan;
      if (!first) {
        const standId = this.standBody()?.id;
        const stand = standId !== undefined ? this.closeViewOf(standId).stand : null;
        const own = stand?.view === 'rocky' && stand.regime ? ({ kind: 'rockyStand', regime: stand.regime, land: stand.land } as const) : null;
        const firstStand = plan.find((p) => p.kind === 'rockyStand');
        items = own ? [own] : firstStand ? [firstStand] : [];
      }
      // ほかの風景も、今の風景の分の後ろに順に積む（ユーザーの要望 2026-12-19「アイコンは緑なのに風景は選ばれるまで行わないのは無駄」、ADR 0054 追記 3）。
      // 区分の順（地球が先）に、その区分のほかの風景を LANDSCAPES の順で。既に積んだ・済んだ材質は closeView が除く
      const seen = new Set(items.map((it) => JSON.stringify(it)));
      for (const p of plan) {
        if (p.kind !== 'rockyStand') continue;
        for (const l of LANDSCAPES) {
          const it: PrewarmItem = { kind: 'rockyStand', regime: p.regime, land: standLandIndex(p.regime, false, l) };
          const key = JSON.stringify(it);
          if (seen.has(key)) continue;
          seen.add(key);
          items = [...items, it];
        }
      }
      this.close.prewarm(ctx.renderer, post.sceneTarget, items);
    }
    // 望遠鏡で見る暗い星の星表（Tycho-2、約 12 MB、ADR 0091）は初めてのぞいたときに読む（2 回目からは読み済みの約束を返すだけ）
    if (this.scopeOn) void loadDeepStars();
    this.updateCamera(w / h);
    if (this.observeMode !== 'light' && this.nuView) {
      // ニュートリノ・重力波で見る（ADR 0089・0090）：光の絵は描かない（不透明な 2D の絵で覆う）
      this.clearScene(ctx.renderer, post.sceneTarget);
      post.render(ctx.renderer, this.motion);
      this.nuView.draw(this.observeMode === 'gw' ? this.gwFrame() : this.observeMode === 'neutrino' ? this.neutrinoFrame() : this.allSkyFrame(this.observeMode));
      this.drawOverlay();
      return;
    }
    this.nuView?.hide();
    // 反応マスク（流星、ADR 0030）は renderClose が流星を描くときだけ入れる
    post.reactiveAlpha = false;
    if (this.exact && this.exactId !== null) {
      this.renderExactSky(ctx.renderer, raster, skyCubeSize(ctx.quality, false));
      const drawSpacetime = this.shouldDrawSpacetime();
      if (this.splitPose && this.renderSplit(ctx, this.exact, post.sceneTarget, w, h, j)) {
        // 画面の分割（左：ホバリング、右：落下、ADR 0022 §2.4）
      } else if (this.prepareExact(this.exact, ctx, false, w / h, h)) {
        this.exact.setJitter(j.x, j.y, post.frame);
        this.exact.render(ctx.renderer, post.sceneTarget);
        if (drawSpacetime && this.spacetimeOverlay) {
          this.updateSpacetimeOverlay();
          this.spacetimeOverlay.renderOverlay(ctx.renderer, this.camera, post.sceneTarget, {
            clearDepth: true,
            w,
            h,
            jitterX: j.x,
            jitterY: j.y,
          });
        }
      } else {
        this.clearScene(ctx.renderer, post.sceneTarget);
      }
      post.render(ctx.renderer, this.motion);
      this.drawOverlay();
      return;
    }
    if (this.close && this.closeId !== null && this.closeOverlay(!!ctx.capture)) {
      this.renderScopeClose(ctx, raster, w, h, j);
      post.render(ctx.renderer, this.motion);
      this.drawOverlay();
      return;
    }
    if (this.close && this.closeId !== null) {
      // 地上から見上げる彗星はキューブマップに焼かず、画面の解像度で描く（ADR 0059）
      const comets = this.cometPatchWanted(ctx) ? this.cometInputs() : [];
      raster.setCometsVisible(comets.length === 0);
      this.renderExactSky(ctx.renderer, raster, skyCubeSize(ctx.quality, false));
      raster.setCometsVisible(true);
      this.skyPatchFrame = comets.length > 0 ? this.renderCometPatch(ctx.renderer, raster, comets, w, h) : null;
      this.renderClose(ctx, post.sceneTarget, w, h, j);
      if (this.shouldDrawSpacetime() && this.spacetimeOverlay) {
        this.updateSpacetimeOverlay();
        this.spacetimeOverlay.renderOverlay(ctx.renderer, this.camera, post.sceneTarget, {
          clearDepth: true,
          w,
          h,
          jitterX: j.x,
          jitterY: j.y,
        });
      }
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
    if (this.shouldDrawSpacetime() && this.spacetimeOverlay) {
      this.updateSpacetimeOverlay();
      this.spacetimeOverlay.renderOverlay(ctx.renderer, this.camera, target, {
        clearDepth: false,
        w,
        h,
        jitterX: j.x,
        jitterY: j.y,
      });
    }
    post.render(ctx.renderer, this.motion);
    this.drawOverlay();
  }

  /**
   * ニュートリノの源（ADR 0089）：恒星（中心核 0.15 R★ から、光度に比例）・惑星（地球ニュートリノ、全体から）・崩壊直後の超新星。
   * 立っている岩石惑星は地平線の下の一様な光にする。流束の合計といちばん強い源も数える
   */
  private neutrinoFrame(): NeutrinoFrame {
    const stand = this.standBody();
    const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
    const sources: NeutrinoSource[] = [];
    let ground: NeutrinoFrame['ground'] = null;
    let total = 0;
    let top = { name: '', flux: 0 };
    for (const b of this.world.bodies) {
      if (this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
      let rate = 0;
      let radius = 0;
      if (b.spec.class === 'star') {
        rate = stellarNeutrinoRate(b.derived.luminosity ?? 0);
        radius = 0.15 * b.derived.radius;
      } else if (b.spec.class === 'planet') {
        rate = geoNeutrinoRate(b.derived.mass);
        radius = b.derived.radius;
      }
      if (this.evoCollapsed && this.evoCollapsed.id === b.spec.id) rate += supernovaNeutrinoRate(this.evoVisualClock - this.evoCollapsed.startClock);
      if (!(rate > 0)) continue;
      const name = b.spec.name ? displayBodyName(b.spec.name, lang) : `${translate(lang, `sandbox.classes.${b.spec.class}`)} ${b.spec.id}`;
      let flux: number;
      if (stand && stand.kind === 'rocky' && stand.id === b.spec.id && this.standLocal) {
        flux = neutrinoFluxAt(rate, b.derived.radius);
        ground = { up: this.standLocal.up, flux };
      } else {
        const p = this.seenPos(b.spec.id);
        const dir = [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
        const dist = Math.max(Math.hypot(dir[0], dir[1], dir[2]), radius * 1.0001, 1e-12);
        flux = neutrinoFluxAt(rate, dist);
        sources.push({ dir, flux, angRadius: Math.asin(Math.min(1, radius / dist)) });
      }
      total += flux;
      if (flux > top.flux) top = { name, flux };
    }
    this.nuStats = { flux: total, top: top.name, topShare: total > 0 ? top.flux / total : 0 };
    return { camera: this.camera, sources, ground, blurSigma: this.nuDetector ? NU_DETECTOR_SIGMA : 0, gain: this.nuGain };
  }

  /**
   * 重力波の源（ADR 0090）：互いに回る組（gwPairs）ごとに、重心に振幅 h₀ の点の源。
   * いちばん強い組の振幅・周波数・近接場（波長より近い）を数える
   */
  private gwFrame(): NeutrinoFrame {
    const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
    const list = this.world.bodies
      .filter((b) => !this.hidden.has(b.spec.id) && this.world.inRailRange(b.spec.id) && b.derived.mass > 0)
      .map((b) => ({ id: b.spec.id, mass: b.derived.mass, pos: this.seenPos(b.spec.id) as readonly number[] }));
    const byId = new Map(list.map((x) => [x.id, x]));
    const name = (id: number) => {
      const b = this.world.body(id);
      return b ? (b.spec.name ? displayBodyName(b.spec.name, lang) : `${translate(lang, `sandbox.classes.${b.spec.class}`)} ${id}`) : '';
    };
    const sources: NeutrinoSource[] = [];
    let best = { top: '', h: 0, f: 0, near: false };
    for (const pr of gwPairs(list)) {
      const x = byId.get(pr.a)!;
      const y = byId.get(pr.b)!;
      const M = x.mass + y.mass;
      const com = [0, 1, 2].map((k) => (x.pos[k] * x.mass + y.pos[k] * y.mass) / M);
      const sep = Math.hypot(x.pos[0] - y.pos[0], x.pos[1] - y.pos[1], x.pos[2] - y.pos[2]);
      const dir = [com[0] - this.camPos[0], com[1] - this.camPos[1], com[2] - this.camPos[2]];
      const D = Math.max(Math.hypot(dir[0], dir[1], dir[2]), sep * 0.5, 1e-12);
      const h = gwStrainAmplitude(x.mass, y.mass, sep, D);
      if (!(h > 0)) continue;
      // 源は重心の点（2 天体の離れを大きさにすると、系の中にいるとき空いっぱいに広がった）
      sources.push({ dir, flux: h, angRadius: 0 });
      if (h > best.h) {
        const f = gwFrequencyHz(M, sep);
        best = { top: `${name(y.id)} – ${name(x.id)}`, h, f, near: D < gwWavelength(f) };
      }
    }
    this.gwStats = best;
    const gain = this.gwGain;
    return { camera: this.camera, sources, ground: null, blurSigma: this.gwDetector ? GW_DETECTOR_SIGMA : 0, gain, peak: true, level: (p) => gwDisplayLevel(p, gain), color: gwColor };
  }

  /**
   * 全天図で見る（ADR 0090）：背景は観測の全天図（銀河座標）、恒星は面の明るさの円板（図示）：
   * 電波は静かな太陽のコロナの輝度温度 10⁶ K（408 MHz、半径 1.5 R★。Kundu 1965『Solar Radio Astronomy』）、
   * X 線は全天図の最も明るい所の 1000 倍（太陽は X 線で空いちばん明るい）、ガンマ線は全天図の明るい点源くらい（宇宙線が当たって光る、Abdo et al. 2011）。
   * 遠い星は画素の立体角で薄まる（surface）
   */
  private allSkyFrame(name: AllSkyName): NeutrinoFrame {
    const map = this.allSky.get(name) ?? null;
    const lo = map?.lo ?? 0;
    const hi = map?.hi ?? 1;
    const starSb = name === 'radio' ? 1e6 : name === 'xray' ? 10 ** (hi + 3) : 10 ** hi;
    const starR = name === 'radio' ? 1.5 : 1;
    const sources: NeutrinoSource[] = [];
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
      const p = this.seenPos(b.spec.id);
      const dir = [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
      const dist = Math.max(Math.hypot(dir[0], dir[1], dir[2]), 1e-12);
      const a = Math.asin(Math.min(1, (starR * b.derived.radius) / dist));
      sources.push({ dir, flux: starSb * Math.PI * a * a, angRadius: a });
    }
    const gain = this.mapGain;
    const span = hi - lo;
    return {
      camera: this.camera,
      sources,
      ground: null,
      blurSigma: 0,
      gain,
      surface: true,
      background: map ? (d) => sampleAllSky(map, d) : undefined,
      opaqueGroundUp: this.standBody()?.kind === 'rocky' && this.standLocal ? this.standLocal.up : undefined,
      level: (v) => (v > 0 ? Math.max(0, Math.min(1, (Math.log10(v) - lo + gain) / span)) : 0),
      color: ALL_SKY_COLOR[name],
    };
  }

  /** 空の重ね描き（ADR 0033）：天体の名前は立っている天体を除き、カメラからの向きで */
  private drawOverlay(): void {
    if (!this.overlay) return;
    const standId = this.standBody()?.id ?? null;
    const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
    const color: Partial<Record<string, string>> = { star: '#fde68a', planet: '#93c5fd', comet: '#a7f3d0', black_hole: '#e9d5ff', neutron_star: '#bae6fd', white_dwarf: '#e0f2fe' };
    const rvOn = this.overlayOpts.radialVelocity;
    const obsVel = this.observerVelocity();
    const bodies = this.overlayOpts.bodyNames || rvOn
      ? this.world.bodies
          .filter((b) => b.spec.id !== standId && this.world.inRailRange(b.spec.id) && !this.hidden.has(b.spec.id))
          // 重い天体から（名前が重なれば重い方を出す）。カーソルの下の天体はいちばん先（近くの重い天体に隠されないように）
          .slice()
          .sort((a, b) => Number(b.spec.id === this.hoverId) - Number(a.spec.id === this.hoverId) || b.derived.mass - a.derived.mass)
          .map((b) => {
            const p = this.seenPos(b.spec.id);
            const dir = [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
            // 宇宙から見るとき：画面に描いた半径 [px]（実際の大きさと、見やすくの最小の大きさの大きい方）
            const dist = Math.hypot(dir[0], dir[1], dir[2]);
            const realPx = dist > 0 ? Math.asin(Math.min(1, b.derived.radius / dist)) / this.pixelAngle() : 0;
            const radiusPx = standId === null ? Math.max(b.spec.class === 'probe' ? 0 : realPx, this.spaceExaggerate() ? exaggeratedRadiusPx(b.spec.class, b.derived.radius, b.derived.teffK) : 0) : undefined;
            const bv = this.world.velocity(b.spec.id);
            const vr = rvOn ? radialVelocityKmS(dir, [bv[0] - obsVel[0], bv[1] - obsVel[1], bv[2] - obsVel[2]]) : 0;
            return {
              dir,
              radiusPx,
              // 追っている天体は基準そのもの（いつも 0）なので出さない
              rv: rvOn && b.spec.id !== this.focusId ? { color: radialVelocityColor(vr), text: formatRadialVelocity(vr) } : undefined,
              name: b.spec.name ? displayBodyName(b.spec.name, lang) : `${translate(lang, `sandbox.classes.${b.spec.class}`)} ${b.spec.id}`,
              color: color[b.spec.class] ?? '#cbd5e1',
              highlight: b.spec.id === this.hoverId,
            };
          })
      : [];
    const boost = this.relativisticBoost();
    this.overlay.draw({
      camera: this.camera,
      local: this.standBody()?.kind === 'probe' ? null : this.standLocal,
      bodies,
      marks: this.gridMarks(lang),
      options: this.overlayOpts,
      pointing: this.pointingReadout(lang),
      fieldLines: this.overlayOpts.magneticField ? this.fieldLineFrame() : undefined,
      // 望遠鏡の倒立像（後処理で 180° 回す）に名前の位置を合わせる（ユーザーの指摘 2026-12-19：ガリレオ衛星の名前がずれた）
      flip: this.scopeOn && !this.scopeErect,
      skyDir: boost ? (d) => apparentDirection(d, boost) : undefined,
      ruler: this.rulerFrame(lang),
    });
  }

  /**
   * 大きさの物差し（ADR 0108）：近接描画の天体（なければ追っている天体）の横に、同じ距離に置いた物差しを描く。
   * 模様と比べるとき（光球に立つときはいつも）は、見えている黒点・大赤斑・プロミネンスのうち大きく正面に近いものの横に置く。
   * 宇宙から見るとき（と光球に立つとき）だけ。地表に立つときは出さない
   */
  private rulerFrame(lang: Language): RulerFrame | undefined {
    this.rulerKey = null;
    const sr = this.sizeRuler;
    if (!sr) return undefined;
    const id = this.closeId ?? this.focusId;
    if (id === null || this.hidden.has(id)) return undefined;
    const b = this.world.body(id);
    if (!b) return undefined;
    const stand = this.standBody();
    const onSun = stand?.id === id && stand.kind === 'sun';
    if (stand && !onSun) return undefined;
    const t = (key: string, vars?: Record<string, string | number>) => translate(lang, `sandbox.ruler.${key}`, vars);
    const cam = this.camPos;
    const pa = this.pixelAngle();
    const R = b.derived.radius;
    const name = b.spec.name ? displayBodyName(b.spec.name, lang) : translate(lang, `sandbox.classes.${b.spec.class}`);
    const lines: string[] = [];
    let target: { pos: readonly number[]; circleKm: number; lengthKm: number; what: string; label?: string; key?: string } | null = null;
    if (sr.at === 'feature' || onSun) {
      const f = this.rulerFeature(id, onSun);
      if (f && 'pos' in f) target = { pos: f.pos, circleKm: f.circleKm, lengthKm: f.lengthKm, what: t(`feature.${f.key}.what`), label: t(`feature.${f.key}.label`), key: f.key };
      else if (onSun) return undefined;
      else lines.push(f ? t('featureHidden', { feature: t(`feature.${f.hidden}.name`) }) : t('noFeature'));
    }
    target ??= { pos: this.seenPos(id), circleKm: R / KM, lengthKm: (2 * R) / KM, what: t('bodyDiameter', { name }) };
    const v = [target.pos[0] - cam[0], target.pos[1] - cam[1], target.pos[2] - cam[2]];
    const d = Math.hypot(v[0], v[1], v[2]);
    if (!(d > 0)) return undefined;
    const ref = sr.ref === 'auto' ? chooseRulerRef(target.lengthKm / 2) : refById(sr.ref);
    const x = rulerRatio(target.lengthKm, ref);
    const key = `${id}:${target.key ?? 'body'}`;
    this.rulerKey = key;
    const off = this.rulerOffset && this.rulerOffset.key === key ? { u: this.rulerOffset.u, v: this.rulerOffset.v } : null;
    lines.unshift(t(`ref.${ref.id}`), t('compare', { what: target.what, len: formatRulerKm(target.lengthKm, lang), ref: t(`short.${ref.id}`), x: formatRulerRatio(x, lang) }));
    return {
      target: { dir: v, radiusPx: Math.asin(Math.min(1, (target.circleKm * KM) / d)) / pa },
      feature: target.label ? { label: target.label } : undefined,
      ref,
      pxPerKm: KM / (d * pa),
      lines,
      tooBig: t('tooBig', { ref: t(`short.${ref.id}`) }),
      offset: off,
    };
  }

  /**
   * 物差しで比べる模様（ADR 0108）：太陽に似た恒星の黒点（俯瞰、sunLayout の GLOBAL_SPOTS を模様の自転で回した位置）、
   * 木星の大赤斑（地図の位置を自転で回した位置）、光球に立つときのプロミネンス（太陽の表面の目録）。
   * 見えている（カメラの側を向き、画面の中にある）もののうち、大きさ × 正面への近さが最大のもの。位置はワールド座標。
   * 模様はあるがどれも見えていなければ { hidden: 模様の種類 }、この天体に比べる模様がなければ null
   */
  private rulerFeature(id: number, onSun: boolean): { pos: number[]; circleKm: number; lengthKm: number; key: string } | { hidden: string } | null {
    const b = this.world.body(id);
    const look = this.closeLook;
    if (!b || this.closeId !== id || !look || look.id !== id) return null;
    const C = this.seenPos(id);
    const R = b.derived.radius;
    const cam = this.camPos;
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(look.spinAxis[0], look.spinAxis[1], look.spinAxis[2]).normalize());
    const toWorld = (q: readonly number[]) => {
      const w = new THREE.Vector3(q[0], q[1], q[2]).applyQuaternion(tilt);
      return [w.x, w.y, w.z];
    };
    const cands: { pos: number[]; normal: number[]; circleKm: number; lengthKm: number; key: string }[] = [];
    const add = (normal: number[], lift: number, circleKm: number, lengthKm: number, key: string) => {
      const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
      const n = [normal[0] / l, normal[1] / l, normal[2] / l];
      cands.push({ pos: [C[0] + R * lift * normal[0], C[1] + R * lift * normal[1], C[2] + R * lift * normal[2]], normal: n, circleKm, lengthKm, key });
    };
    const rKm = R / KM;
    if (onSun) {
      // 光球に立つ：目録のプロミネンスは日面の向きのまま（closeView の setSite：足元の系への回転が toBody なので、ワールドの向きと同じ）
      for (const a of SURFACE_CATALOG.arches) {
        if (a.kind === 'crown') continue;
        add([...a.dir], 1 + a.height / 2, Math.max(a.halfSpan, a.height / 2) * rKm, a.height * rKm, 'prominence');
      }
    } else if (look.view === 'sun' && look.spots) {
      for (const sp of GLOBAL_SPOTS) add(toWorld(spotBodyDir(sp, look.sunRotation)), 1, sp[3] * rKm, 2 * sp[3] * rKm, 'sunspot');
    } else if (look.view === 'gas_giant' && look.map === 'jupiter') {
      add(toWorld(grsBodyDir(look.gasAngle, look.oblate)), 1, GRS_WIDTH_KM / 2, GRS_WIDTH_KM, 'grs');
    }
    const inv = this.camera.quaternion.clone().invert();
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const tanH = tanV * this.camera.aspect;
    let best: (typeof cands)[number] | null = null;
    let bestScore = 0;
    for (const c of cands) {
      const v = [c.pos[0] - cam[0], c.pos[1] - cam[1], c.pos[2] - cam[2]];
      const d = Math.hypot(v[0], v[1], v[2]);
      if (!(d > 0)) continue;
      // カメラの側を向く（光球に立つときのプロミネンスは表面より上なので、向きの代わりに地平線の上か）
      const mu = -(c.normal[0] * v[0] + c.normal[1] * v[1] + c.normal[2] * v[2]) / d;
      if (!onSun && mu < 0.15) continue;
      const s = new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(inv);
      if (s.z >= 0 || Math.abs(s.x / -s.z) > tanH * 0.9 || Math.abs(s.y / -s.z) > tanV * 0.9) continue;
      // 光球に立つとき：近い（画面で大きい）ものほど。宇宙から：大きく正面に近いもの
      const score = onSun ? c.lengthKm / d : c.lengthKm * mu;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best) return { pos: best.pos, circleKm: best.circleKm, lengthKm: best.lengthKm, key: best.key };
    // 模様はあるが、どれも裏側か画面の外
    return cands.length > 0 ? { hidden: cands[0].key } : null;
  }

  /**
   * 磁力線（ADR 0090）：惑星（双極子・オフセットの磁場を持つもの。軸は自転軸から磁軸の傾きだけ傾け、自転で回す）、
   * 恒星（閉じた双極子のループと、太陽風のパーカー螺旋。自転 25.4 日・風 400 km/s とおく、図示）、中性子星（磁軸の傾き・自転）。
   * 天体自身と、立っている天体に隠れる部分は切る。返すのはカメラからの向き
   */
  private fieldLineFrame(): { pts: number[][]; color: string }[] {
    const cam = this.camPos;
    const tSec = this.world.time * T0_SECONDS;
    const out: { pts: number[][]; color: string }[] = [];
    const stand = this.standBody();
    const standPos = stand ? this.world.position(stand.id) : null;
    const push = (lines: [number, number, number][][], c: readonly number[], r: number, color: string) => {
      for (const l of lines) {
        const vis = (p: [number, number, number]) => !occludedBySphere(cam, p, c, r) && !(standPos && stand && stand.id !== undefined && occludedBySphere(cam, p, standPos, stand.radius));
        for (const seg of splitVisible(l, vis)) out.push({ pts: seg.map((p) => [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]]), color });
      }
    };
    for (const b of this.world.bodies) {
      if (this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
      const c = this.seenPos(b.spec.id);
      const R = b.derived.radius;
      const spec = b.spec;
      if (spec.class === 'planet') {
        const au = defaultPlanetAurora(spec, b.derived);
        if (!(au.strength > 0) || (au.mode !== AURORA_MODE_CODE.dipole && au.mode !== AURORA_MODE_CODE.offset)) continue;
        const spin = spinAxisOf(spec.obliquityDeg, spec.poleLonDeg);
        const phase = spec.rotationHours !== 0 ? (2 * Math.PI * tSec) / (spec.rotationHours * 3600) : 0;
        push(dipoleFieldLines(c, R, magneticAxis(spin, au.tiltDeg, phase), [1.6, 2.5, 4, 7], 8), c, R, 'rgba(103,232,249,0.55)');
      } else if (spec.class === 'star') {
        const spin = [0, 1, 0];
        const omega = (2 * Math.PI) / (25.4 * 86400);
        push(dipoleFieldLines(c, R, spin, [1.3, 1.8, 2.4], 8), c, R, 'rgba(253,186,116,0.6)');
        push(parkerSpiralLines(c, R, spin, omega, 400, 40 * AU, 8, [0], 120), c, R, 'rgba(253,186,116,0.4)');
      } else if (spec.class === 'neutron_star') {
        const phase = 2 * Math.PI * spec.spinHz * tSec;
        push(dipoleFieldLines(c, R, magneticAxis([0, 1, 0], spec.magneticTiltDeg, phase), [2, 4, 8, 16], 6), c, R, 'rgba(196,181,253,0.6)');
      }
    }
    return out;
  }

  // ── 自動導入と向きの読み（ADR 0056）────────────────────────

  /** 目標の向き（カメラから、ワールド）。見つからなければ null */
  private gotoDir(t: GotoTarget, from: readonly number[] = this.camPos): number[] | null {
    if (t.kind === 'body') {
      if (!this.world.body(t.id) || t.id === this.standOn) return null;
      const p = this.seenPos(t.id);
      return [p[0] - from[0], p[1] - from[1], p[2] - from[2]];
    }
    const fixed = gotoFixedTarget(t);
    return fixed ? sandboxDirFromRaDec(fixed.raDeg, fixed.decDeg) : null;
  }

  /** 宇宙にいるか（立つ・観測者に乗る・飛行中でない）。導入は宇宙ではオービットカメラの向きで行う（ADR 0089） */
  private inSpaceView(): boolean {
    return this.standBody() === null && !this.observer;
  }

  /** 宇宙で導入を始める：天体を追うのと飛行をやめる（カメラの位置を動かさないため） */
  private prepareSpaceGoto(ctx: EngineContext): void {
    if (!this.inSpaceView()) return;
    const rig = ctx.cameraRig;
    if (this.camFly) this.cancelFlyToCurrentPose(rig);
    if (this.focusId !== null) {
      const t = this.target();
      this.center = t;
      rig.target = t;
      this.focusId = null;
    }
    const n = normalizeOrbitAngles(rig.yaw, rig.pitch);
    rig.yaw = n.yaw;
    rig.pitch = n.pitch;
  }

  /**
   * 宇宙での導入（ADR 0089）：視線を目標へ 6°/s で回し、着いたら追い続ける。カメラの位置は動かさず、注視点を視線の上に置き直す。
   * 手で回す・天体を追う・ドラッグで動かしたら止める
   */
  private applySpaceGoto(ctx: EngineContext, dtReal: number, instant = false): void {
    const t = this.gotoTarget;
    if (!t) return;
    const rig = ctx.cameraRig;
    const last = this.gotoLastSet;
    const stop = () => {
      this.gotoTarget = null;
      this.gotoState = null;
      this.gotoLastSet = null;
    };
    if ((last && (Math.abs(rig.yaw - last.yaw) > 1e-9 || Math.abs(rig.pitch - last.pitch) > 1e-9)) || this.focusId !== null || this.drag) {
      stop();
      return;
    }
    const cam = rig.position();
    const dir = this.gotoDir(t, cam);
    if (!dir || Math.hypot(dir[0], dir[1], dir[2]) === 0) {
      stop();
      return;
    }
    const goal = spaceAimPose(cam, rig.distance, dir);
    const tracking = instant || this.gotoState === 'tracking';
    const step = slewStep({ yaw: rig.yaw, pitch: rig.pitch }, { yaw: goal.yaw, pitch: goal.pitch }, tracking ? Math.PI : SLEW_RATE * Math.max(dtReal, 1e-3));
    rig.yaw = step.yaw;
    rig.pitch = step.pitch;
    const tgt = step.arrived ? goal.target : targetKeepingCamera(cam, rig.distance, step.yaw, step.pitch);
    this.center = tgt;
    rig.target = [...tgt] as Float64Vec3;
    this.gotoState = tracking || step.arrived ? 'tracking' : 'slewing';
    if (step.arrived && !tracking) this.post?.resetHistory();
    this.gotoLastSet = { yaw: rig.yaw, pitch: rig.pitch };
  }

  /** 指定目標へ即座に視線を向け、追尾状態に入る */
  private aimGotoInstant(ctx: EngineContext, t: GotoTarget): void {
    if (this.inSpaceView()) {
      this.applySpaceGoto(ctx, 0, true);
      this.post?.resetHistory();
      return;
    }
    const L = this.standLocal;
    if (!L) return;
    const dir = this.gotoDir(t);
    if (!dir) return;
    const aa = altAzOf(dir, L);
    if (this.standBody()?.kind !== 'probe' && this.observeMode === 'light' && aa.alt < -0.5 * (Math.PI / 180)) {
      this.gotoState = 'below';
      this.gotoLastSet = { yaw: ctx.cameraRig.yaw, pitch: ctx.cameraRig.pitch };
      return;
    }
    ctx.cameraRig.yaw = aa.az;
    ctx.cameraRig.pitch = aa.alt;
    this.gotoState = 'tracking';
    this.gotoLastSet = { yaw: aa.az, pitch: aa.alt };
    this.post?.resetHistory();
  }

  /**
   * 地表・光球に立っているとき、視線（rig の yaw = 方位・pitch = 高度）を目標へ 6°/s で回し、着いたら追い続ける（日周運動・天体の動き）。
   * 手で動かしたら止める。地平線の下なら待つ（ニュートリノで見るときは地面を素通りするので、下でも向ける、ADR 0089）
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
    if (this.standBody()?.kind !== 'probe' && this.observeMode === 'light' && aa.alt < -0.5 * (Math.PI / 180)) {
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
    const DEG0 = 180 / Math.PI;
    if (this.inSpaceView() && this.rigRef) {
      // 宇宙：視線の赤経・赤緯だけ（方位・高度はない）。地平線がないので目標は全部出す（ADR 0089）
      const rig = this.rigRef;
      const cam = rig.position();
      const tg = rig.target;
      const rd = raDecOf([tg[0] - cam[0], tg[1] - cam[1], tg[2] - cam[2]]);
      return { ...out, pointRa: rd.ra * DEG0, pointDec: rd.dec * DEG0 };
    }
    const L = this.standLocal;
    const f = this.look?.fwd;
    if (!L || !f) return out;
    const aa = altAzOf(f, L);
    const rd = raDecOf(f);
    const DEG = 180 / Math.PI;
    return { ...out, pointAz: aa.az * DEG, pointAlt: aa.alt * DEG, pointRa: rd.ra * DEG, pointDec: rd.dec * DEG, gotoUp: this.gotoUpKeys(L) };
  }

  /** 地平線の上にある導入の目標の鍵（カンマ区切り、ADR 0061）。導入で待つ境（高度 −0.5°）と同じ（探査機視点では全天） */
  private gotoUpKeys(L: NonNullable<typeof this.standLocal>): string {
    const allSky = this.standBody()?.kind === 'probe';
    const lim = allSky ? -2 : -0.5 * (Math.PI / 180);
    const keys: string[] = [];
    for (const b of this.world.bodies) {
      const t: GotoTarget = { kind: 'body', id: b.spec.id };
      const d = this.gotoDir(t);
      if (d && (allSky || altAzOf(d, L).alt > lim)) keys.push(gotoTargetKey(t));
    }
    for (const x of GOTO_STARS) if (allSky || altAzOf(sandboxDirFromRaDec(x.raDeg, x.decDeg), L).alt > lim) keys.push(`star:${x.name}`);
    for (const x of GOTO_DSOS) if (allSky || altAzOf(sandboxDirFromRaDec(x.raDeg, x.decDeg), L).alt > lim) keys.push(`dso:${x.id}`);
    return keys.join(',');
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
      // 指定座標（微動・座標の入力）を追っている間は、視野の真ん中に座標を書いた印を出さない（向きはパネルと左上の読みにある。2026-12-19）
      const d = t.kind === 'radec' && this.gotoState === 'tracking' ? null : this.gotoDir(t);
      if (d) target = { dir: d, label: name };
    }
    return { lines, place: this.placeReadout(lang), target };
  }

  /** 立っている天体と緯度・経度（地上の向きの読みの 1 行目）。岩石の天体だけ緯度・経度を出す */
  private placeReadout(lang: Language): string | undefined {
    if (this.standOn === null || this.standOn < 0) return undefined;
    const body = this.gotoName({ kind: 'body', id: this.standOn }, lang);
    if (!body) return undefined;
    const b = this.standBody();
    if (!b) return undefined;
    if (b.kind === 'probe') return translate(lang, 'sandbox.goto.readPlaceProbe', { body });
    if (b.kind !== 'rocky') return translate(lang, 'sandbox.goto.readPlaceNoSite', { body });
    const { latDeg, lonDeg } = this.site;
    const lat = translate(lang, latDeg >= 0 ? 'sandbox.goto.latN' : 'sandbox.goto.latS', { v: Math.abs(latDeg).toFixed(1) });
    const lon = translate(lang, lonDeg >= 0 ? 'sandbox.goto.lonE' : 'sandbox.goto.lonW', { v: Math.abs(lonDeg).toFixed(1) });
    return translate(lang, 'sandbox.goto.readPlace', { body, lat, lon });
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
    if (stand && stand.kind !== 'probe' && this.close && !(this.obsPose && this.observer)) {
      // 光球・地表に立つ天体は距離に関係なく近接描画（厳密な描画より優先）
      this.exactId = null;
      this.exactKind = null;
      this.closeId = stand.id;
    } else if (this.close && this.exactId === null) {
      // 望遠鏡（ユーザーの要望 2026-12-19「望遠鏡で覗く時は近距離と同じ見え方に」）：画面でふだんの 30 倍の距離と同じ大きさに見えたら、
      // 視野に入っている惑星を近接描画で重ねる（renderScopeClose）。恒星は太陽のフィルターの扱いが別なので、今までどおり距離だけで決める
      const zoom = this.scopeOn ? scopeCloseZoom(this.scopeView().trueFovDeg / SCOPE_CIRCLE, this.fovDeg) : 1;
      let cands = this.closeCandidates();
      if (zoom < 1) {
        const fwd = this.camera.getWorldDirection(new THREE.Vector3());
        const half = (this.scopeView().trueFovDeg * Math.PI) / 360;
        cands = cands.filter((c) => {
          const b = this.world.body(c.id);
          return !!b && b.spec.class !== 'star' && inViewCone(this.camPos, [fwd.x, fwd.y, fwd.z], c.pos, c.radius, half);
        });
      }
      this.closeId = chooseCloseBody(cands, this.camPos, prevClose, this.camFly?.targetId ?? this.focusId, zoom);
    } else this.closeId = null;
    if (prev !== this.exactId || prevClose !== this.closeId) this.post?.resetHistory();
  }

  /** 立っている天体：光球（太陽に似た恒星）・岩石惑星の地表・探査機視点。立てなくなったら null */
  private standBody(): { id: number; radius: number; kind: 'sun' | 'rocky' | 'probe' } | null {
    const b = this.standOn !== null ? this.world.body(this.standOn) : undefined;
    const kind = b ? standKindOf(b.spec) : null;
    return b && kind ? { id: b.spec.id, radius: b.derived.radius, kind } : null;
  }

  /** 近接描画できる天体（位置・赤道半径 R☉） */
  private closeCandidates(): { id: number; pos: Float64Vec3; radius: number }[] {
    return this.world.bodies
      .filter((b) => closeKindOf(b.spec, this.standOn === b.spec.id) !== null)
      .map((b) => ({ id: b.spec.id, pos: [...this.world.position(b.spec.id)] as Float64Vec3, radius: b.derived.radius }));
  }

  private closeKind(): string | null {
    const b = this.closeId !== null ? this.world.body(this.closeId) : undefined;
    // ガス惑星は雲の上に浮かぶときだけ岩石の描画（ADR 0058）
    return b ? closeKindOf(b.spec, this.standOn === b.spec.id) : null;
  }

  /** 太陽の断面はモデル図なので常に可視光の配色（sun-showcase と同じ、ADR 0025 §2.2） */
  private closeBand(): ObservationBand {
    if (this.closeKind() !== 'sun') return this.band;
    // 宇宙で Hα フィルターを選んだら、近くで描く太陽は Hα の帯域で（ADR 0089）
    if (this.sunFilter === 'ha' && this.inSpaceView()) return sunCloseBand(sunCloseMode(false, false), 'h-alpha');
    const cb = this.closeId !== null ? this.world.body(this.closeId) : undefined;
    const interior = this.starInterior && !!cb && isSunLike(cb.spec);
    return sunCloseBand(sunCloseMode(this.standBody()?.id === this.closeId, interior), this.band);
  }

  /**
   * 照らす恒星までの距離（惑星の半径の単位、光時間の位置）。日食の視差（ADR 0029 追記 2026-12-16）：地表の観測者から見た太陽の向きは
   * 中心から見た向きと最大 8.8″ 違い、残った三日月の幅（数″）より大きい。シェーダーが点ごとに太陽の向きを直すのに使う。恒星がなければ 0（無限遠）
   */
  private closeLightDistR(id: number): number {
    const p = this.world.position(id);
    const self = this.world.body(id);
    let best: { L: number; d: number } | null = null;
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || b.derived.teffK === null) continue;
      const L = b.derived.radius ** 2 * b.derived.teffK ** 4;
      const q = this.apparentFrom(b.spec.id, p);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (d > 0 && (!best || L > best.L)) best = { L, d };
    }
    return best && self && self.derived.radius > 0 ? best.d / self.derived.radius : 0;
  }

  /** 近接描画のガス惑星を照らす向き：いちばん明るい恒星（R² T⁴ が最大）、なければ compact-objects の固定の向き [ILLUSTRATIVE] */
  private closeLightDir(id: number): [number, number, number] {
    const p = this.world.position(id);
    let best: { L: number; d: [number, number, number] } | null = null;
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || b.derived.teffK === null) continue;
      const L = b.derived.radius ** 2 * b.derived.teffK ** 4;
      // 光時間の位置（惑星の中心から見える位置、ADR 0042・0029 追記）：日食の遮蔽天体と同じ時刻の像にそろえる
      const q = this.apparentFrom(b.spec.id, p);
      const d: [number, number, number] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      if (Math.hypot(...d) > 0 && (!best || L > best.L)) best = { L, d };
    }
    if (!best) return [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z];
    const n = Math.hypot(...best.d);
    return [best.d[0] / n, best.d[1] / n, best.d[2] / n];
  }

  /**
   * 点 from から見える天体の位置（光時間 x − v τ、ADR 0042）。日食の幾何（ADR 0029 追記 2026-12-16）：重心系では月は光が届く 1.3 秒に
   * 約 39 km（約 21″）動き、太陽の光行差（20.5″、太陽にも月にも同じだけ掛かる）と合わせると、見かけの太陽と月の関係は
   * 幾何学的な位置から約 20″（皆既の時刻で約 40 秒）ずれる。光行差はカメラの傾きで全体に掛かるので、ここでは光時間だけ
   */
  private apparentFrom(id: number, from: readonly number[]): Float64Vec3 {
    return lightTimePosition(this.world.position(id), this.world.velocity(id), from, C);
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
        if (!star || L > star.L) star = { L, pos: this.apparentFrom(b.spec.id, p), radius: b.derived.radius, id: b.spec.id };
      } else if (b.spec.class !== 'black_hole' && b.derived.radius > 0) {
        others.push({ pos: this.apparentFrom(b.spec.id, p), radius: b.derived.radius, id: b.spec.id });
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
      this.eventNotice = { serial: w.eventSerial, untilMs: ev ? now + 8000 : 0, json: ev ? JSON.stringify({ outcome: ev.outcome, rule: ev.ruleId, a: ev.specs[0], b: ev.specs[1], entry, nsMerger: ev.nsMerger }) : '' };
    }
    return { eventNotice: now < this.eventNotice.untilMs ? this.eventNotice.json : '', eventsCount: w.events.length };
  }

  private rockyState(): Record<string, TelemetryValue> {
    const b = this.closeId !== null && this.closeKind() === 'rocky' ? this.world.body(this.closeId) : undefined;
    if (!b) return { rockyRegime: '' };
    const r = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), this.standOn === b.spec.id).rocky!;
    const c = r.climate;
    return { rockyEarth: r.earth, rockyRegime: c.regime, rockyInsolation: c.insolation, rockyTeqK: c.equilibriumK, rockySubstellarK: c.substellarK, rockyEscapeKms: c.escapeKms, rockyLava: c.lava };
  }

  /** 世界にある天体の近接描画のシェーダーを、裏で先回りしてコンパイルする計画（地球が先、ADR 0053 追記 2・ADR 0054 追記 3） */
  private prewarmPlan(): PrewarmItem[] {
    const bodies = this.world.bodies.map((b) => {
      const c = this.closeViewOf(b.spec.id);
      const earth = c.space?.view === 'rocky' && closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id)).rocky?.earth === true;
      return { cls: b.spec.class, earth, space: c.space, stand: c.stand };
    });
    return prewarmPlan(bodies);
  }

  /** 岩石惑星を照らす光（ADR 0027 V4）：恒星ごとの L / d² の和（地球 = 1）と、いちばん強く照らす恒星の有効温度 */
  private planetLight(id: number): PlanetLight {
    const p = this.world.position(id);
    let s = 0;
    // それまでに受けたいちばん強い光（ADR 0085）：恒星ごとに進化の線の最大の光度を、今の距離で [APPROXIMATION：距離の変化は無視]
    let sPeak = 0;
    let best = { flux: 0, teff: 5772, ang: 0.00465 };
    for (const b of this.world.bodies) {
      if (b.spec.class !== 'star' || b.derived.luminosity === null || b.derived.teffK === null) continue;
      const q = this.world.position(b.spec.id);
      const dAu = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / AU;
      if (!(dAu > 0)) continue;
      const act = this.starActivity(b);
      const lum = b.derived.luminosity * (act ? act.pulseLumFactor : 1);
      const rad = b.derived.radius * (act ? act.pulseRadiusFactor : 1);
      const flux = lum / (dAu * dAu);
      s += flux;
      sPeak += Math.max(lum, peakLuminositySolar(trackForMass(b.spec.initialMass), b.spec.ageYr)) / (dAu * dAu);
      if (flux > best.flux) best = { flux, teff: b.derived.teffK, ang: Math.asin(Math.min(1, rad / (dAu * AU))) };
    }
    return { insolation: s, peakInsolation: sPeak, starTeffK: best.teff, starAngularRadius: best.ang };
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
    overlay = false,
  ): void {
    const id = this.closeId!;
    const b = this.world.body(id)!;
    const bp = this.world.position(id);
    const R = b.derived.radius;
    const params = closeViewParams(b.spec, b.derived, this.world.time * T0_SECONDS, this.planetLight(id), this.standOn === id);
    const isSun = params.view === 'sun';
    const sunLike = isSunLike(b.spec);
    const interior = this.starInterior && sunLike;
    const mode = sunCloseMode(this.standBody()?.id === id, interior);
    const teffK = b.derived.teffK ?? 5772;
    const rSolar = Math.max(b.derived.radius, 0.01);
    const granScale = sunLike ? 1 : Math.min(1.6, Math.max(0.16, 1 / Math.max(1, Math.sqrt(rSolar) * 0.45)));
    const contrast = sunLike ? 1 : teffK < 4600 ? 1.55 : teffK > 9000 ? 0.35 : 1.0;
    const act = b.spec.class === 'star' ? this.starActivity(b) : null;
    const skyGainOverride =
      mode === 'photosphere' && act && (act.nebulaIonization > 0.05 || act.windStrength > 0.15)
        ? Math.min(0.85, 0.3 * act.windStrength + 0.85 * act.nebulaIonization)
        : undefined;
    const sunQBase = ctx.capture || strip ? SUN_OFFLINE_QUALITY : SUN_QUALITY[ctx.quality];
    const sunQuality = teffK > 8500 ? { ...sunQBase, spicules: 0 } : sunQBase;
    // 光球に立つ地点（ADR 0036 追記）：光球の描画は足元が +y なので、地点の上向きを「自転軸」として回す（模様の自転は見せない）
    // 立つ緯度で黒点・プロミネンス・コロナホールの現れ方を変える（ADR 0083）。帯の緯度は太陽のものなので太陽に似た恒星だけ
    const sitePose = isSun && mode === 'photosphere' ? rockyStandPose(0, 0, this.site.latDeg, 1, 0, this.site.lonDeg) : null;
    if (sitePose) params.spinAxis = sitePose.up;
    this.closeLook = {
      id,
      view: params.view,
      map: params.map ?? null,
      spinAxis: [...params.spinAxis],
      gasAngle: params.spinRate * (params.displayTime ?? this.closeClock),
      oblate: params.oblate,
      sunRotation: (this.closeClock * SUN_ROTATION_RATE) % (2 * Math.PI),
      spots: this.spots && teffK <= 7500,
    };
    const band = this.closeBand();
    const shower = params.view === 'rocky' && this.standBody()?.id === id && params.rocky?.earth ? this.closeMeteors(id) : [];
    const impact = params.view === 'rocky' && this.standBody()?.id === id ? this.closeImpact(id) : null;
    if (this.post && (shower.length > 0 || (impact && impact.flash > 0))) this.post.reactiveAlpha = true;
    // 点にしか見えない惑星・小天体・人工衛星（見かけの等級、ADR 0042 追記）：流星と同じ点の描き方に、流星の残りの枠で
    // 点の惑星・衛星は「見やすく」でも画面の解像度の点で描き、大きく明るくする（キューブマップの目印は暗く、拡大すると四角くにじんだ。
    // ユーザーの指摘 2026-12-12）
    const points = params.view === 'rocky' && this.standBody()?.id === id ? this.closeSkyPoints(id) : [];
    const meteors = [...shower, ...points].slice(0, METEOR_MAX);
    const auKp =
      params.aurora.customField || !params.rocky?.earth
        ? (params.aurora.strength > 0 ? Math.min(9, params.aurora.strength) : -1)
        : this.effectiveKp();
    this.close!.render(ctx.renderer, target, {
      sun: isSun
        ? {
            mode,
            spots: this.spots && teffK <= 7500,
            corona: this.corona && (sunLike || teffK <= 9000),
            probe: this.probeRadius,
            quality: sunQuality,
            rotation: (this.closeClock * SUN_ROTATION_RATE) % (2 * Math.PI),
            walkHead: Math.min(WALK_MAX_STEPS, Math.max(0, (this.closeClock - this.walkStart) * WALK_STEPS_PER_SEC)),
            flare: sunLike ? this.flareRender(id) : null,
            teffK,
            granScale,
            contrast,
            skyGainOverride,
            site: sitePose && sunLike ? { latDeg: this.site.latDeg } : null,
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
      skyPatch: ctx.capture || strip ? null : this.skyPatchFrame,
      sunDir: this.closeLightDir(id),
      sunDistR: this.closeLightDistR(id),
      auroraSpot: params.map === 'jupiter' ? this.jupiterIoSpot(id) : null,
      jitter,
      strip,
      // 見やすく：淡い環・細い環も見えるように（望遠鏡では実際の見え方、ADR 0095）
      ringAid: this.groundExaggerate(),
      rocky: {
        seed: id,
        atmoSteps: ATMOSPHERE_STEPS[ctx.capture || strip ? 'offline' : ctx.quality],
        eyeHeight: this.standBody()?.id === id && params.view === 'rocky' ? rockyEyeHeight(b.derived, this.eyeAltitudeM()) : null,
        cloudAmount: this.cloudAmount,
        weather: this.weather,
        rainClock: this.closeClock,
        sunFilter: this.standBody()?.id === id ? (this.sunFilter === 'ha' ? 2 : this.sunFilter === 'glasses' ? 1 : 0) : 0,
        pointBoost: this.groundExaggerate(),
        auroraKp: auKp,
        site: standSiteBody(this.site.latDeg, this.site.lonDeg),
        radiusKm: b.derived.radius / KM,
        // 彗星の核・大気のない天体（月など）には風景（海・山並み・町）を置かない（ADR 0037、ADR 0034 追記）
        // ガス惑星・氷惑星の雲頂（ADR 0058）も風景なし（丘はシェーダーが消す）
        landscape: standLandIndex(params.rocky?.climate.regime, params.rocky?.nucleus === true, this.site.landscape),
      },
      occluders: params.view === 'rocky' ? this.closeOccluders(id).occ : [],
      skyBodies: params.view === 'rocky' && this.standBody()?.id === id ? this.closeSkyBodies(id) : [],
      meteors,
      impact,
      overlay,
    });
  }

  private jupiterIoSpot(jupiterId: number): [number, number, number, number] | null {
    const jp = this.world.position(jupiterId);
    for (const m of this.world.bodies) {
      if (m.spec.id === jupiterId || m.spec.class !== 'planet') continue;
      if (knownMoonOf(m.spec, m.derived) !== 'io') continue;
      const mp = this.world.position(m.spec.id);
      const dx = mp[0] - jp[0];
      const dy = mp[1] - jp[1];
      const dz = mp[2] - jp[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > 0) return [dx / d, dy / d, dz / d, 1];
    }
    return null;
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

  /** 彗星の画面の解像度のテクスチャ（ADR 0059）：直近のフレームのもの。撮影では使わない */
  private skyPatchFrame: { texture: THREE.Texture; viewProj: THREE.Matrix4 } | null = null;
  private skyPatchTarget: THREE.WebGLRenderTarget | null = null;
  private readonly skyPatchCam = new THREE.PerspectiveCamera();
  private readonly skyPatchVP = new THREE.Matrix4();

  /** 地表に立って空を見上げていて、彗星があり、浮動小数点の描画先が使えるとき */
  private cometPatchWanted(ctx: EngineContext): boolean {
    if (ctx.capture || this.post?.encodeLdr) return false;
    const st = this.standBody();
    return st !== null && st.kind === 'rocky' && st.id === this.closeId && this.world.bodies.some((b) => b.spec.class === 'comet');
  }

  /**
   * 彗星だけを sandbox のカメラの向き（観測者が原点）で描く（ADR 0059）。望遠鏡では画面と同じ解像度、ふだんは半分（尾はなめらかで、
   * コマの中心も半分の解像度で十分に小さい）。視野は 3 % 広げて TAA のずらしの端を覆う
   */
  private renderCometPatch(renderer: THREE.WebGLRenderer, raster: SandboxScene, comets: CometRenderInput[], w: number, h: number) {
    const k = this.scopeOn ? 1 : 0.5;
    const pw = Math.max(1, Math.round(w * k));
    const ph = Math.max(1, Math.round(h * k));
    if (!this.skyPatchTarget) {
      this.skyPatchTarget = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    } else if (this.skyPatchTarget.width !== pw || this.skyPatchTarget.height !== ph) this.skyPatchTarget.setSize(pw, ph);
    const cam = this.skyPatchCam;
    const fov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * 1.03);
    cam.fov = THREE.MathUtils.radToDeg(fov);
    cam.aspect = w / Math.max(h, 1);
    cam.near = 1e-3;
    cam.far = 10;
    cam.position.set(0, 0, 0);
    cam.quaternion.copy(this.camera.quaternion);
    cam.layers.set(COMET_PATCH_LAYER);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    raster.renderCometPatch(renderer, this.skyPatchTarget, cam, comets, this.camPos, (2 * Math.tan(fov / 2)) / ph);
    this.skyPatchVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    return { texture: this.skyPatchTarget.texture, viewProj: this.skyPatchVP };
  }

  /**
   * 地表から見る空で、点にしか見えない惑星・衛星を見やすく（大きな目印で）描くか。望遠鏡をのぞいているときは「見やすく表示」でも実際の点で描く
   * （ADR 0051：目印は全天のキューブマップ（0.18°/画素）に焼くので、高い倍率では薄く広がって木星の衛星が見えなかった）
   */
  private groundExaggerate(): boolean {
    return this.exaggerate && !this.scopeOn;
  }

  /**
   * 宇宙から見るときに天体を「見やすく」（最小の大きさで）描くか。望遠鏡をのぞいているときは実際の大きさで描く
   * （ユーザーの指摘 2026-12-19：木星の衛星が見やすくの大きさのまま拡大された。地表の groundExaggerate と同じ扱い）
   */
  private spaceExaggerate(): boolean {
    // 望遠鏡のときの最小の大きさは raster.update で SCOPE_MIN_BODY_PX にする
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
        ringParams: prm.ringParams,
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
      // 光らない惑星・探査機は地表の空のシェーダーが見かけの等級の点で描く（ADR 0042 追記）。「見やすく」は点を大きく明るく
      for (const b of this.world.bodies) if (b.derived.teffK === null && (b.spec.class === 'planet' || b.spec.class === 'probe')) drawnBySky.add(b.spec.id);
    }
    // 軌道の線は背景のキューブマップに焼かない（地表から見ると角ばった青い線が空に出た。ユーザーの指摘 2026-12-12）
    const bodies = this.renderBodies()
      .filter((b) => b.id !== skip && !drawnBySky.has(b.id))
      .map((b) => (b.orbit || b.highlight ? { ...b, orbit: undefined, highlight: false } : b));
    let nearestDist = Infinity;
    for (const b of bodies) {
      const d = Math.hypot(b.pos[0] - this.camPos[0], b.pos[1] - this.camPos[1], b.pos[2] - this.camPos[2]);
      if (d > 0 && d < nearestDist) nearestDist = d;
    }
    // キューブカメラの NEAR=1e-3 で近い衛星・惑星が切り欠けないよう、最も近い天体が距離 4 以上になる尺度を使う
    const cubeScale = nearestDist < Infinity ? Math.min(this.scale, Math.max(nearestDist * 0.25, 1e-12)) : this.scale;
    raster.update({
      bodies,
      camPos: this.camPos,
      scale: cubeScale,
      // キューブマップの 1 面は 90°
      pixelAngle: 2 / size,
      exaggerate: this.exaggerate,
      minBodyPx: 1,
      exaggerateStars: false,
      cubePass: true,
      selectedId: null,
      // 近接描画の背景は実際の空なので目印の輪を描かない（太陽のまわりの輪に見えた）。厳密な BH の背景では位置の目印として残す
      markers: this.exactId !== null,
      grid: null,
      comets: this.cometInputs(),
      debris: this.debrisInputs(),
      gas: this.transferInputs(),
      stellarActivity: this.stellarActivityInputs(),
      visualTime: this.closeClock,
      transferDisks: this.transferDiskList,
      band: BAND_INDEX[this.band],
      bandTheta: BAND_THETA[this.band],
    });
    // 星表の点の星はキューブマップに焼かない（使う側が画面の解像度で描く）
    // 見え方の調整も焼かない（キューブマップを引く側で掛けるので、焼くと二重に掛かる）
    skyCatalogUniforms.uStarPoints.value = 0;
    skyCatalogUniforms.uSkyTune.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightSky.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightGround.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightSky2.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uMwGrade.value.set(0, 0, 0, 0);
    // 望遠鏡の集光・限界等級も焼かない。焼いたあとに戻す：戻していなかったので、地表から望遠鏡をのぞいても集光と限界等級が
    // 効かず（このあと描く地表の空では 0）、星が少なかった（ユーザーの指摘 2026-12-19、ADR 0091）
    const scopeStar = skyCatalogUniforms.uScopeStar.value.clone();
    skyCatalogUniforms.uScopeStar.value.set(0, 0, 0, 0);
    // 読み込みの間の隠し（uSkyHold）も焼かない：焼いたキューブマップは焼き直すまで残るので
    const hold = skyCatalogUniforms.uSkyHold.value;
    skyCatalogUniforms.uSkyHold.value = 0;
    this.exact!.renderSkyCube(renderer, raster.scene, size);
    skyCatalogUniforms.uSkyHold.value = hold;
    skyCatalogUniforms.uStarPoints.value = 1;
    skyCatalogUniforms.uScopeStar.value.copy(scopeStar);
    this.applySkyLook();
  }

  /** 空と地上の見え方・光害を共有の uniform へ（ADR 0066・0067） */
  private applySkyLook(): void {
    skyCatalogUniforms.uSkyTune.value.fromArray(skyTuneVector(skyTuneOf(this.skyLook)));
    skyCatalogUniforms.uNightSky.value.fromArray(nightSkyVector(this.skyLook));
    skyCatalogUniforms.uNightGround.value.fromArray(nightGroundVector(this.skyLook));
    skyCatalogUniforms.uNightSky2.value.fromArray(nightSky2Vector(this.skyLook, this.lightPollution));
    if (this.scopeOn) skyCatalogUniforms.uNightSky2.value.y = 0;
    skyCatalogUniforms.uMwGrade.value.fromArray(nightMwVector(this.skyLook));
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
    const closeBody = this.closeId !== null ? this.world.body(this.closeId) : undefined;
    const sunInteriorActive = this.starInterior && !!closeBody && isSunLike(closeBody.spec);
    if (sun && this.standBody()?.id === this.closeId && !sunInteriorActive) post.exposure *= PHOTOSPHERE_STAND_EXPOSURE;
    if (
      this.exactId !== null &&
      this.observer?.mode === 'hover' &&
      this.observer.surface &&
      this.obsPose &&
      Number.isFinite(this.obsPose.clockRate) &&
      this.obsPose.clockRate < 0.7 &&
      this.world.body(this.exactId)?.spec.class === 'neutron_star'
    ) {
      post.exposure *= Math.min(1, Math.max(0.28, 1.35 * Math.sqrt(this.obsPose.clockRate)));
    }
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
      post.exposureEv = this.scopeExposureEv;
      skyCatalogUniforms.uScopeStar.value.set(...telescopeStarBoost(this.scopeSetup.apertureMm, v.limitingMag, psf.sigmaPx));
      skyCatalogUniforms.uNightSky2.value.y = 0;
      // 面の明るさ（射出瞳 / 7 mm）² は露出に掛けない：目は暗さに順応する（月は 300 倍でも眩しい）。テレメトリに出すだけ
      post.vignette = 0;
    } else {
      post.scope = null;
      post.exposureEv = 0;
      skyCatalogUniforms.uScopeStar.value.set(0, 0, 0, 0);
      skyCatalogUniforms.uNightSky2.value.y = nightSky2Vector(this.skyLook, this.lightPollution)[1];
    }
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
   * 始まって flareShowEndS を過ぎたら描かない（その前から flareFade でなめらかに薄める）
   */
  private flareNow(): { sunId: number; site: [number, number, number]; axis: [number, number, number]; tS: number; st: FlareState; radiusKm: number } | null {
    if (!this.cme) return null;
    const tS = this.world.time * T0_SECONDS - this.cme.t0S;
    const st = flareState(this.cme.flareFlux, tS);
    if (!st || tS > flareShowEndS(this.cme.flareFlux)) return null;
    const es = this.earthAndSun();
    if (!es) return null;
    const sb = this.world.body(es.sunId);
    if (!sb || !isSunLike(sb.spec)) return null;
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
    // 終わりへなめらかに薄める（ユーザーの指摘 2026-12-12「ピタッと消える」）
    const fade = flareFade(F, fl.tS);
    const ts = flareTimescales(F);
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
      ribbonGain: fade * strength * (1.8 * Math.sqrt(fl.st.shape) + 0.5 * Math.min(1, fl.st.shape * 10)),
      whiteLight: fl.st.whiteLight,
      arcadeGain: fade * FLARE_ARCADE_GAIN * strength,
      formPeakS: 2 * ts.riseS,
      formDecayS: ts.decayS,
      spotRad: Math.min(0.03, 0.014 * (F / 1e-4) ** 0.2),
    };
  }

  /** フレアのテレメトリ（ADR 0049） */
  /**
   * 宇宙船の往復（ウラシマ効果、ADR 0102）：最初の往復の宇宙船の地球と船の時計（出発からの経過 [s]）・速さ・地球からの距離・予定。
   * 地球の時計は World の固有時間（公転と重力の遅れ込み）の出発からの差、船の時計はそれから特殊相対論の遅れを引いたもの
   */
  private tripValues(): Record<string, TelemetryValue> {
    const w = this.world;
    for (const b of w.bodies) {
      const info = w.tripInfo(b.spec.id);
      if (!info) continue;
      const st = info.state;
      // 地球の固有時間はシーンの時刻 0（出発）に 0 から数える
      const earthS = w.properTime(info.parent) * T0_SECONDS;
      const p = info.plan.profile;
      return {
        sbTripId: b.spec.id,
        sbTripPhase: st.phase === 'before' || st.phase === 'home' ? st.phase : `${st.leg}-${st.phase}`,
        sbTripEarthS: earthS,
        sbTripShipS: earthS - st.lag,
        sbTripLagS: st.lag,
        sbTripBeta: Math.abs(st.beta),
        sbTripGamma: st.gamma,
        // 前方・後方のドップラー因子 D = γ(1 ± β)（星空の色温度・周波数の倍率、ADR 0102 追記）
        sbTripDFront: st.gamma * (1 + Math.abs(st.beta)),
        sbTripDBack: 1 / (st.gamma * (1 + Math.abs(st.beta))),
        sbTripDistLy: st.x / LIGHT_YEAR_M,
        sbTripTargetLy: p.distanceM / LIGHT_YEAR_M,
        sbTripAccelG: p.accel / G0,
        sbTripBetaMax: p.betaMax,
        sbTripPlanEarthYr: info.plan.totalT / JULIAN_YEAR_S,
        sbTripPlanShipYr: info.plan.totalTau / JULIAN_YEAR_S,
      };
    }
    return {};
  }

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
    if (this.closeId === null) return false;
    const b = this.world.body(this.closeId);
    if (!b) return false;
    const params = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), this.standOn === b.spec.id);
    if (params.rocky?.earth && !params.aurora.customField) return this.auroraKp !== null;
    return params.aurora.strength > 0;
  }

  /** オーロラのテレメトリ（ADR 0047）：立つ地点の地磁気緯度・真夜中のオーバルの赤道側の境・見え方の目安 */
  private auroraValues(): Record<string, TelemetryValue> {
    const stand = this.standBody();
    if (!stand || stand.id !== this.closeId || !this.auroraVisibleBody()) return {};
    const b = this.world.body(stand.id)!;
    const params = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), true);
    const kp =
      params.rocky?.earth && !params.aurora.customField
        ? (this.effectiveKp() ?? this.auroraKp)
        : Math.min(9, params.aurora.strength);
    if (kp === null || kp < 0) return {};
    const poleVec = auroraPoleFromTiltDeg(params.aurora.tiltDeg);
    const ml = magLatDeg(bodyVector(this.site.latDeg, this.site.lonDeg), poleVec);
    const regime = params.rocky?.climate.regime;
    const hScale = regime === 'gas' || regime === 'ice' ? 4 : regime === 'airless' ? 2.5 : regime === 'thin' ? 1.3 : 1;
    return {
      sbAuroraKp: kp,
      sbAuroraMagLat: ml,
      sbAuroraOvalDeg: ovalBoundsDeg(0, kp).eqDeg,
      sbAuroraSight: `@sandbox.aurora.sight.${auroraSightAtMidnight(ml, kp, b.derived.radius / KM, hScale)}`,
      // サブストームの相（ADR 0077）：描画と同じ時計
      sbAuroraSubstorm: `@sandbox.aurora.substorm.${substormState(this.closeClock, kp).phase}`,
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
    return !!b && closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), true).rocky?.climate.regime !== 'airless';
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
  /**
   * 望遠鏡で宇宙から惑星をのぞく（ユーザーの要望 2026-12-19）：背景はふだんの描画（星・天の川・ほかの天体を画面の解像度で）、
   * その上に近接描画の惑星（雲・大気・オーロラ）を重ねる。キューブマップの背景（0.18〜0.35°/画素）は望遠鏡の倍率では粗い。
   * 近接描画のシェーダーがまだなら、遠くの描き方の惑星をそのまま描く（黒く抜けない）
   */
  /**
   * 近接描画をふだんの描画の上に重ねるか（ADR 0092、追記 2）：宇宙から見るときはいつも（前は望遠鏡のときだけ）。
   * キューブマップの背景に焼いたほかの天体が四角く引き伸ばされた（ユーザーの指摘 2026-12-19）
   */
  private closeOverlay(capture = false): boolean {
    return this.closeId !== null && closeOverlayWanted({ standing: this.standBody() !== null, kind: this.closeKind(), capture });
  }

  private renderScopeClose(ctx: EngineContext, raster: SandboxScene, w: number, h: number, j: { x: number; y: number }): void {
    const target = this.post!.sceneTarget;
    // 必須の層（地面）が済めば近接描画が描く（大気の縁・雲は済んだものから、ADR 0093）
    const st = this.closeShaderStatus(this.closeId!, false);
    const ready = st === 'ready' || st === 'partial';
    this.updateRaster(raster, false, ready ? this.closeId : null);
    target.scissorTest = false;
    this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
    ctx.renderer.setRenderTarget(target);
    ctx.renderer.clear(true, true, false);
    ctx.renderer.render(raster.scene, this.camera);
    this.camera.clearViewOffset();
    this.renderClose(ctx, target, w, h, j, null, true);
    if (this.shouldDrawSpacetime() && this.spacetimeOverlay) {
      this.updateSpacetimeOverlay();
      this.spacetimeOverlay.renderOverlay(ctx.renderer, this.camera, target, { clearDepth: true, w, h, jitterX: j.x, jitterY: j.y });
    }
  }

  /** 天体ごとの近接描画の見え方（世界の版ごと）：view と気候の区分。宇宙から（space）と地表・雲の上に立つとき（stand） */
  private closeViewCache = { version: -1, land: '' as string, map: new Map<number, { space: { view: string; regime: PlanetRegime | null; land: number } | null; stand: { view: string; regime: PlanetRegime | null; land: number } | null }>() };

  private closeViewOf(id: number): { space: { view: string; regime: PlanetRegime | null; land: number } | null; stand: { view: string; regime: PlanetRegime | null; land: number } | null } {
    // 風景を替えると地表の空のプログラムが替わる（ADR 0054 追記 2）
    const land = this.site.landscape ?? 'horizon';
    if (this.closeViewCache.version !== this.world.version || this.closeViewCache.land !== land) this.closeViewCache = { version: this.world.version, land, map: new Map() };
    let c = this.closeViewCache.map.get(id);
    if (!c) {
      const b = this.world.body(id);
      const pick = (standing: boolean) => {
        if (!b || closeKindOf(b.spec, standing) === null) return null;
        const prm = closeViewParams(b.spec, b.derived, 0, this.planetLight(id), standing);
        const regime = prm.rocky?.climate.regime ?? null;
        return { view: prm.view, regime, land: standing ? standLandIndex(regime ?? undefined, prm.rocky?.nucleus === true, this.site.landscape) : 0 };
      };
      c = { space: pick(false), stand: b && standKindOf(b.spec) === 'rocky' ? pick(true) : null };
      this.closeViewCache.map.set(id, c);
    }
    return c;
  }

  /**
   * 天体の近接描画のシェーダーの準備（ユーザーの要望 2026-12-19「コンパイルが未完了の天体と完了している天体の見分け」）。
   * 近接描画のない天体は ''
   */
  private closeShaderStatus(id: number, stand: boolean): DrawableStatus | '' {
    const v = stand ? this.closeViewOf(id).stand : this.closeViewOf(id).space;
    if (!v || !this.close) return '';
    return this.close.shaderStatus(v.view, v.regime, stand, v.land);
  }

  /** 層ごとの準備（"layer=status,…"、ADR 0093）。1 層だけの描き方・近接描画のない天体は '' */
  private closeLayerStatus(id: number, stand: boolean): string {
    const v = stand ? this.closeViewOf(id).stand : this.closeViewOf(id).space;
    if (!v || !this.close) return '';
    const layers = this.close.layerStatus(v.view, v.regime, stand, v.land);
    return layers.length > 1 ? layers.map((l) => `${l.layer}=${l.status}`).join(',') : '';
  }

  /**
   * 進捗バーの「どの天体の何をコンパイルしているか」（ユーザーの要望 2026-12-19、ADR 0093）。
   * 岩石惑星の材質は気候の区分ごとに共有なので、その区分で描く天体を並べる（近い天体・選んだ天体を先頭に）
   */
  private compileWhat(): string {
    if (!this.close) return '';
    const tags = this.close.compilingNow();
    if (tags.length === 0) return '';
    const ids = this.world.bodies.map((b) => b.spec.id);
    const first = [this.closeId, this.focusId, this.selectedId].filter((x): x is number => x !== null && x !== undefined);
    ids.sort((a, b) => (first.includes(b) ? 1 : 0) - (first.includes(a) ? 1 : 0));
    const list: CompileWhat[] = tags.map((t) => {
      const surface = t.surface === true;
      const users = ids.filter((id) => {
        const v = surface ? this.closeViewOf(id).stand : this.closeViewOf(id).space;
        if (!v) return false;
        return t.scene === 'rocky' ? v.view === 'rocky' && v.regime === t.regime && (!surface || v.land === (t.land ?? 0)) : v.view === t.scene;
      });
      return { ids: users.slice(0, 3), scene: t.scene, surface, layer: t.layer };
    });
    return encodeCompileWhat(list);
  }

  private updateRaster(raster: SandboxScene, capture: boolean, skipId: number | null = null): void {
    raster.update({
      bodies: skipId === null ? this.renderBodies(capture) : this.renderBodies(capture).filter((b) => b.id !== skipId),
      camPos: this.camPos,
      scale: this.scale,
      pixelAngle: this.pixelAngle(),
      // 望遠鏡をのぞいているときは見やすくの大きさにせず、画素より小さい天体だけを半径 SCOPE_MIN_BODY_PX（回折の像くらい）で描く。
      // 実際の大きさのままだと 1 画素より小さい木星・衛星は描かれず、目印の輪だけになった
      exaggerate: this.spaceExaggerate() || this.scopeOn,
      ...(this.scopeOn ? { minBodyPx: SCOPE_MIN_BODY_PX } : {}),
      selectedId: capture ? null : this.selectedId,
      grid: capture || !this.overlayOpts.distanceGrid ? null : { center: this.gridCenter(), normal: this.planeNormal(), step: this.scale * GRID_STEP_FRACTION },
      comets: this.cometInputs(),
      debris: this.debrisInputs(),
      gas: this.transferInputs(),
      stellarActivity: this.stellarActivityInputs(),
      visualTime: this.closeClock,
      transferDisks: this.transferDiskList,
      band: BAND_INDEX[this.band],
      bandTheta: BAND_THETA[this.band],
      observerBoost: this.relativisticBoost(),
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
      camCoordS: this.camCoordS,
      camLagS: this.camLagS,
      watchSlots: {
        leftCoordS: this.watchLeft.bodyCoordS,
        leftLagS: this.watchLeft.bodyLagS,
        rightCoordS: this.watchRight.bodyCoordS,
        rightLagS: this.watchRight.bodyLagS,
      },
      contact: this.world.contact,
      time: { ...this.time },
      lastAdvance: this.lastAdvance,
      compactness: this.compactness,
      trails: new Map([...this.trails].map(([id, tr]) => [id, [...tr]])),
      trailAnchor: new Map(this.trailAnchor),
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
      this.camCoordS = b.camCoordS;
      this.camLagS = b.camLagS;
      this.watchLeft.bodyCoordS = b.watchSlots.leftCoordS;
      this.watchLeft.bodyLagS = b.watchSlots.leftLagS;
      this.watchLeft.bodySample = null;
      this.watchRight.bodyCoordS = b.watchSlots.rightCoordS;
      this.watchRight.bodyLagS = b.watchSlots.rightLagS;
      this.watchRight.bodySample = null;
      this.world.contact = b.contact;
      this.time = b.time;
      this.lastAdvance = b.lastAdvance;
      this.compactness = b.compactness;
      this.trails.clear();
      for (const [id, tr] of b.trails) this.trails.set(id, tr);
      this.trailAnchor.clear();
      for (const [id, a] of b.trailAnchor) this.trailAnchor.set(id, a);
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
      const drawSpacetime = this.shouldDrawSpacetime() && this.splitPose === null;
      if (drawSpacetime) this.updateSpacetimeOverlay();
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
            if (!split) {
              exact.renderStrip(renderer, target, strip.y, strip.height);
              if (drawSpacetime && this.spacetimeOverlay) {
                this.spacetimeOverlay.renderOverlay(renderer, this.camera, target, {
                  clearDepth: true,
                  w: W,
                  h: H,
                  jitterX: (2 * jx) / W,
                  jitterY: (2 * jy) / H,
                  scissor: strip,
                });
              }
            }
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
      const drawSpacetime = this.shouldDrawSpacetime();
      if (drawSpacetime) this.updateSpacetimeOverlay();
      post.beginOfflineFrame();
      for (let s = 0; s < o.samplesPerFrame; s++) {
        o.throwIfCancelled();
        const [jx, jy] = offlineSampleJitter(s);
        for (const strip of strips) {
          this.renderClose(ctx, target, W, H, { x: (2 * jx) / W, y: (2 * jy) / H }, strip);
          if (drawSpacetime && this.spacetimeOverlay) {
            this.spacetimeOverlay.renderOverlay(renderer, this.camera, target, {
              clearDepth: true,
              w: W,
              h: H,
              jitterX: (2 * jx) / W,
              jitterY: (2 * jy) / H,
              scissor: strip,
            });
          }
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
    const drawSpacetimeRaster = this.shouldDrawSpacetime();
    if (drawSpacetimeRaster) this.updateSpacetimeOverlay();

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
          if (drawSpacetimeRaster && this.spacetimeOverlay) {
            this.spacetimeOverlay.renderOverlay(renderer, this.camera, target, {
              clearDepth: false,
              w: W,
              h: H,
              jitterX: (2 * jx) / W,
              jitterY: (2 * jy) / H,
              scissor: strip,
            });
          }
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
    const rx = this.scopeOn && !this.scopeErect ? -ndcX : ndcX;
    const ry = this.scopeOn && !this.scopeErect ? -ndcY : ndcY;
    const dir = this.rayDir(rx, ry);
    this.lastPickRay = { origin: [...this.camPos] as Float64Vec3, dir: [...dir] as Vec3 };
    const pa = this.pixelAngle();
    let sky: PickInfo['sky'];
    if (this.standOn !== null && this.standLocal !== null) {
      const rd = raDecOf(dir);
      const aa = altAzOf(dir, this.standLocal);
      const DEG = 180 / Math.PI;
      sky = { raDeg: rd.ra * DEG, decDeg: rd.dec * DEG, azDeg: aa.az * DEG, altDeg: aa.alt * DEG };
    }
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
      if (b.spec.id === this.standOn || this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
      const p = this.world.position(b.spec.id);
      const rel: Vec3 = [p[0] - this.camPos[0], p[1] - this.camPos[1], p[2] - this.camPos[2]];
      const dist = len(rel);
      const along = rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2];
      if (!(along > 0)) continue;
      const shown =
        this.spaceExaggerate() && b.spec.class !== 'probe'
          ? Math.max(b.derived.radius, exaggeratedRadiusPx(b.spec.class, b.derived.radius, b.derived.teffK) * pa * dist)
          : b.derived.radius;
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
    if (Math.abs(denom) < 1e-6) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.edgeOn', ...(sky ? { sky } : {}) };
    const t = ((c[0] - this.camPos[0]) * normal[0] + (c[1] - this.camPos[1]) * normal[1] + (c[2] - this.camPos[2]) * normal[2]) / denom;
    if (!(t > 0)) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.behind', ...(sky ? { sky } : {}) };
    if (t > 200 * this.scale) return { target: hit, point: null, normal: null, reasonKey: 'sandbox.pick.tooFar', ...(sky ? { sky } : {}) };
    const point: [number, number, number] = [this.camPos[0] + t * dir[0], this.camPos[1] + t * dir[1], this.camPos[2] + t * dir[2]];
    return { target: hit, point, normal: [...normal], ...(sky ? { sky } : {}) };
  }

  // ── ドラッグ（ADR 0017 §2.2）────────────────────────────────

  dragStart(ndcX: number, ndcY: number): boolean {
    // 大きさの物差しをつかむ（ADR 0108 追記）：天体より先に。動かした位置は比べる相手ごとに覚える
    const rh = this.overlay?.rulerAt(ndcX, ndcY);
    if (rh && this.rulerKey) {
      this.rulerDrag = { dx: rh.hit.cx - rh.px, dy: rh.hit.cy - rh.py, key: this.rulerKey };
      return true;
    }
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
    if (this.rulerDrag) {
      const h = this.overlay?.lastRuler();
      if (!h || !this.overlay || this.rulerKey !== this.rulerDrag.key) return;
      const [px, py] = this.overlay.ndcToPx(ndcX, ndcY);
      this.rulerOffset = { key: this.rulerDrag.key, ...offsetFromPosition({ x: h.tx, y: h.ty, r: h.tr }, px + this.rulerDrag.dx, py + this.rulerDrag.dy) };
      return;
    }
    const d = this.drag;
    if (!d || this.world.indexOf(d.id) < 0) return;
    const snap = mods.ctrl ? this.scale * GRID_STEP_FRACTION * SNAP_FRACTION : 0;
    const p = d.session.move(this.camPos, this.rayDir(ndcX, ndcY), { shift: mods.shift, snap });
    if (!p) return;
    const issue = this.world.move(d.id, p, d.key, d.timeMs);
    this.lastIssue = issue;
    if (!issue) {
      this.movedBodyIds.add(d.id);
      this.afterEdit();
    }
  }

  dragEnd(): void {
    this.rulerDrag = null;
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
    if (this.band !== 'visible' || this.toneMapping !== 'cinematic' || this.grid || this.sizeRuler || sunDisplay) {
      doc.display = { band: this.band, toneMapping: this.toneMapping, grid: this.grid };
      if (this.sizeRuler) doc.display.sizeRuler = { ...this.sizeRuler };
      if (sunDisplay) Object.assign(doc.display, { spots: this.spots, corona: this.corona, starInterior: this.starInterior, probeRadius: this.probeRadius });
    }
    // 雲の量・空の重ね書きは、ほかの表示が既定のままでも保存する（以前は雲の量だけ変えたシーンで消えていた）
    if (this.cloudAmount !== CLOUD_AMOUNT_DEFAULT) (doc.display ??= {}).cloudAmount = this.cloudAmount;
    if (this.weather !== WEATHER_DEFAULT) (doc.display ??= {}).weather = this.weather;
    if (this.spacetimeSheet) (doc.display ??= {}).spacetimeSheet = true;
    if (!this.spacetimeRays) (doc.display ??= {}).spacetimeRays = false;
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

  /** 選択中（または立っている）天体の接触軌道要素（軌道エディタ用） */
  private selectedOrbitState(parents: readonly number[]): Record<string, TelemetryValue> {
    const w = this.world;
    const bodies = w.bodies;
    const targetId = this.selectedId ?? this.standBody()?.id ?? this.observer?.body ?? null;
    if (targetId === null || w.indexOf(targetId) < 0) {
      return { selOrbitBodyId: -1, selOrbitParentId: -1, selOrbitValid: false, selOrbitBound: false };
    }
    const idx = bodies.findIndex((b) => b.spec.id === targetId);
    const ov = this.orbitParentOverride.get(targetId);
    const parentId =
      ov !== undefined && ov !== targetId && w.indexOf(ov) >= 0
        ? ov
        : idx >= 0 && (parents[idx] ?? -1) >= 0
          ? bodies[parents[idx]!]!.spec.id
          : -1;
    if (parentId < 0) {
      return { selOrbitBodyId: targetId, selOrbitParentId: -1, selOrbitValid: false, selOrbitBound: false };
    }
    const bPos = w.position(targetId);
    const pPos = w.position(parentId);
    const bVel = w.velocity(targetId);
    const pVel = w.velocity(parentId);
    const rRel: Vec3 = [bPos[0] - pPos[0], bPos[1] - pPos[1], bPos[2] - pPos[2]];
    const vRel: Vec3 = [bVel[0] - pVel[0], bVel[1] - pVel[1], bVel[2] - pVel[2]];
    const dist = Math.hypot(rRel[0], rRel[1], rRel[2]);
    const body = w.body(targetId);
    const parent = w.body(parentId);
    const mu = (parent?.derived.mass ?? 0) + (body?.derived.mass ?? 0);
    const orb = stateToOrbitalElements(rRel, vRel, mu);
    return {
      selOrbitBodyId: targetId,
      selOrbitParentId: parentId,
      selOrbitValid: orb !== null,
      selOrbitBound: orb?.bound === true,
      selOrbitDist: dist,
      selOrbitA: orb ? orb.a : Number.NaN,
      selOrbitE: orb ? orb.e : Number.NaN,
      selOrbitIncDeg: orb ? orb.incDeg : Number.NaN,
      selOrbitOmegaDeg: orb ? orb.omegaDeg : Number.NaN,
      selOrbitArgpDeg: orb ? orb.argpDeg : Number.NaN,
      selOrbitNuDeg: orb ? orb.nuDeg : Number.NaN,
      selOrbitPeriapsis: orb ? orb.periapsis : Number.NaN,
      selOrbitApoapsis: orb?.apoapsis ?? Number.NaN,
      selOrbitPeriodS: orb?.periodS ?? Number.NaN,
    };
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
      if (this.observer?.surface && exactBody.spec.class === 'black_hole') badges.push({ elementKey: 'badges.surfaceSky', badge: 'APPROXIMATION' });
      if (this.clockSet) badges.push({ elementKey: 'badges.sbClocksOneBody', badge: 'APPROXIMATION' });
    }
    if (bodies.some((b) => b.spec.class === 'neutron_star' && (b.derived.radius < 1.5 * schwarzschildRadius(b.derived.mass) || b.spec.radiusKm < 10))) {
      badges.push({ elementKey: 'badges.nsUltraCompact', badge: 'THEORETICAL' });
    }
    // 大きさの物差し（ADR 0108）：物差しの大きさは実寸、並べ方は図示
    if (this.sizeRuler) badges.push({ elementKey: 'badges.sizeRuler', badge: 'ILLUSTRATIVE' });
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
    if (this.transfers().pairs.length > 0) {
      badges.push({ elementKey: 'badges.sbRlof', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbRlofLook', badge: 'ILLUSTRATIVE' });
      badges.push({ elementKey: 'badges.sbRlofEvolution', badge: 'APPROXIMATION' });
    }
    if (w.events.some((e) => e.outcome === 'atmospheric_entry')) badges.push({ elementKey: 'badges.sbEntry', badge: 'APPROXIMATION' });
    if (w.events.some((e) => e.outcome === 'split')) badges.push({ elementKey: 'badges.sbSplit', badge: 'ILLUSTRATIVE' });
    if (w.events.some((e) => e.outcome === 'breakup')) badges.push({ elementKey: 'badges.sbBreakup', badge: 'APPROXIMATION' });
    if (w.events.some((e) => e.ruleId === 'ns_ns_merge')) badges.push({ elementKey: 'badges.sbNsMerger', badge: 'APPROXIMATION' });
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
    if (this.spaceExaggerate()) badges.push({ elementKey: 'badges.sbMinSize', badge: 'ILLUSTRATIVE' });
    if (this.shouldDrawSpacetime()) {
      if (this.currentSpacetimeMode() === 'exact_flamm') badges.push({ elementKey: 'badges.spacetimeFlamm', badge: 'ESTABLISHED' });
      else badges.push({ elementKey: 'badges.spacetimeApprox', badge: 'APPROXIMATION' });
    }
    badges.push({ elementKey: 'badges.sbMarkers', badge: 'ILLUSTRATIVE' });
    if (this.sunFilter === 'ha' && this.standBody() !== null) badges.push({ elementKey: 'badges.sbHalpha', badge: 'ILLUSTRATIVE' });
    if ((ALL_SKY_NAMES as readonly string[]).includes(this.observeMode)) {
      badges.push({ elementKey: 'badges.sbAllSkyMap', badge: 'OBSERVED' });
      badges.push({ elementKey: 'badges.sbAllSkyStar', badge: 'ILLUSTRATIVE' });
    }
    if (this.observeMode === 'gw') {
      badges.push({ elementKey: 'badges.sbGwStrain', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbGwImage', badge: 'ILLUSTRATIVE' });
    }
    if (this.observeMode === 'neutrino') {
      badges.push({ elementKey: 'badges.sbNeutrinoFlux', badge: 'APPROXIMATION' });
      badges.push({ elementKey: 'badges.sbNeutrinoImage', badge: 'ILLUSTRATIVE' });
    }
    this.badges = badges;

    const sp = this.close?.shaderCompileProgress;
    const state: Record<string, TelemetryValue> = {
      preset: this.preset ?? '',
      guidePreset: this.guidePreset ?? '',
      plane: this.plane,
      exaggerate: this.exaggerate,
      spacetimeSheet: this.spacetimeSheet,
      spacetimeRays: this.spacetimeRays,
      spacetimeMode: this.currentSpacetimeMode(),
      onePN: w.gravityOnePN,
      radiationReaction: w.gravityRadiationReaction,
      gwAudio: this.gwAudio.enabled,
      scopeOn: this.scopeOn,
      scopeErect: this.scopeErect,
      scopeExposureEv: this.scopeExposureEv,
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
      ...this.transferState(),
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
      // シェーダーを裏でコンパイル中（ADR 0053）。HUD が画面の中央や右下に知らせる
      // 望遠鏡で重ねる惑星は、準備の間は遠くの描き方で描くので画面は黒くならない
      shaderPending: this.closeId !== null && this.close?.shaderPending === true && this.observeMode === 'light' && !this.closeOverlay(),
      // ニュートリノで見るあいだは光の絵を描かない（コンパイルも進まない）ので、待ちの表示は出さない（ADR 0089）
      shaderCompileActive: sp?.active === true && this.observeMode === 'light',
      shaderCompileDone: sp?.done ?? 0,
      shaderCompileTotal: sp?.total ?? 0,
      shaderCompileWhat: sp?.active ? this.compileWhat() : '',
      sceneCode: encodeSceneCode(this.currentScene()),
      observerMode: this.observer?.mode ?? 'free',
      observerBody: this.observer?.body ?? -1,
      observerRadiusRs: this.observer?.radiusRs ?? 0,
      observerSplit: this.observer?.split === true,
      observerSurface: this.observer?.surface === true,
      band: this.band,
      toneMapping: this.toneMapping,
      grid: this.grid,
      sizeRuler: this.sizeRuler !== null,
      sizeRulerRef: this.sizeRuler?.ref ?? 'auto',
      sizeRulerAt: this.sizeRuler?.at ?? 'body',
      sizeRulerMoved: this.rulerOffset !== null && this.rulerOffset.key === this.rulerKey,
      spots: this.spots,
      corona: this.corona,
      starInterior: this.starInterior,
      probeRadius: this.probeRadius,
      cloudAmount: this.cloudAmount,
      weather: this.weather,
      sunFilter: this.sunFilter === 'glasses',
      sunFilterKind: this.sunFilter,
      observeMode: this.observeMode,
      gwGain: this.gwGain,
      mapGain: this.mapGain,
      mapReady: this.observeMode !== 'light' && this.observeMode !== 'neutrino' && this.observeMode !== 'gw' ? (this.allSky.get(this.observeMode) ?? null) !== null : false,
      gwDetector: this.gwDetector,
      gwTop: this.gwStats.top,
      gwH: this.gwStats.h,
      gwF: this.gwStats.f,
      gwBand: gwDetectorBand(this.gwStats.f),
      gwNear: this.gwStats.near,
      nuGain: this.nuGain,
      nuDetector: this.nuDetector,
      nuFlux: this.nuStats.flux,
      nuFluxRel: this.nuStats.flux / SOLAR_NU_FLUX_1AU,
      nuTop: this.nuStats.top,
      nuTopShare: this.nuStats.topShare,
      lookStarMag: this.skyLook.starMag,
      lookStarGlow: this.skyLook.starGlow,
      lookSpikes: this.skyLook.spikes,
      lookMwStrength: this.skyLook.mwStrength,
      lookMwLift: this.skyLook.mwLift,
      lookMwSaturation: this.skyLook.mwSaturation,
      lookMwWarmth: this.skyLook.mwWarmth,
      lookNebulaGlow: this.skyLook.nebulaGlow,
      lookSkyBlue: this.skyLook.skyBlue,
      lookMountains: this.skyLook.mountains,
      lookGroundLight: this.skyLook.groundLight,
      lookWater: this.skyLook.water,
      lookFog: this.skyLook.fog,
      lightPollution: this.lightPollution,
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
      standKind: this.standBody()?.kind ?? '',
      auroraAvailable: (() => {
        const st = this.standBody();
        if (!st || st.kind !== 'rocky') return false;
        const b = this.world.body(st.id);
        if (!b) return false;
        const prm = closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), true);
        return prm.rocky?.climate.regime !== 'airless' || prm.aurora.strength > 0;
      })(),
      standMagField: (() => {
        const st = this.standBody();
        if (!st || st.kind !== 'rocky') return 0;
        const b = this.world.body(st.id);
        if (!b) return 0;
        return closeViewParams(b.spec, b.derived, 0, this.planetLight(b.spec.id), true).aurora.strength;
      })(),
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
      ovConstellationLines: this.overlayOpts.constellationLines,
      ovDsoNames: this.overlayOpts.dsoNames,
      ovStarNames: this.overlayOpts.starNames,
      ovOrbits: this.overlayOpts.orbits,
      ovDistanceGrid: this.overlayOpts.distanceGrid,
      ovRadialVelocity: this.overlayOpts.radialVelocity,
      ovMagneticField: this.overlayOpts.magneticField,
      ...this.pointingState(),
      siteLon: this.site.lonDeg,
      siteAlt: this.site.altitudeM,
      siteLandscape: this.site.landscape ?? 'horizon',
      landing: this.camFly ? this.camFly.targetId : this.ascent ? (this.standOn ?? -1) : -1,
      closeId: this.closeId ?? -1,
      closeKind: this.closeKind() ?? '',
      ...this.rockyState(),
      ...this.clocksState(),
      ...this.watchState(),
      ...this.evoState(),
    };
    const focus = this.focusId;
    // 一覧の木の親（影響圏の入れ子、orbitPath.ts）
    const parents = choosePrimaries(bodies.map((b) => ({ mass: b.derived.mass, pos: w.position(b.spec.id) as [number, number, number] })));
    Object.assign(state, this.selectedOrbitState(parents));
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
      state[`b${i}RateMinus1`] = w.clockRateMinus1(id);
      state[`b${i}Shader`] = this.closeShaderStatus(id, false);
      state[`b${i}ShaderStand`] = this.closeShaderStatus(id, true);
      state[`b${i}ShaderLayers`] = this.closeLayerStatus(id, false);
      state[`b${i}ShaderStandLayers`] = this.closeLayerStatus(id, true);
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
        ...this.transferValues(),
        ...this.cometValues(),
        ...this.scopeValues(),
        ...this.auroraValues(),
        ...this.spaceWeatherValues(),
        ...this.flareValues(),
        ...this.tripValues(),
      },
      badges,
      state,
      time: this.timeTelemetry(),
      edit: { canUndo: w.canUndo, canRedo: w.canRedo, canPaste: this.clipboard !== null },
    };
  }

  /** 自由なカメラでの時計の進み（厳密天体の近くでは一般相対論、遠くや惑星上ではニュートン重力ポテンシャル）と蓄積 */
  private updateFreeCamWatch(dCoordS: number): void {
    if (this.observer) return;
    if (this.exactId !== null && this.world.indexOf(this.exactId) >= 0) {
      const b = this.world.body(this.exactId)!;
      const bp = this.world.position(this.exactId);
      const rs = schwarzschildRadius(b.derived.mass);
      const chi = b.spec.class === 'black_hole' ? b.spec.spin : 0;
      const kind = exactKindOf(b.spec.class, chi);
      const dist = Math.hypot(this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]);
      const rRs = rs > 0 ? dist / rs : Infinity;
      if (kind === 'kerr') {
        const rg = rs / 2;
        const posRg: Float64Vec3 = rg > 0 ? [(this.camPos[0] - bp[0]) / rg, (this.camPos[1] - bp[1]) / rg, (this.camPos[2] - bp[2]) / rg] : [1e6, 0, 0];
        const rKerr = kerrSchildRadius(posRg, chi);
        if (rKerr > KERR_UNCOMPUTED_BELOW * horizonRadius(chi)) {
          const rate = 1 / kerrZamoTetrad(posRg, chi).u[0];
          this.camRate = rate;
          this.camRateMinus1 = rate - 1;
          this.camWatchMode = 'zamo';
          this.camInsideHorizon = false;
        } else {
          this.camRate = Number.NaN;
          this.camRateMinus1 = Number.NaN;
          this.camWatchMode = 'uncomputed';
          this.camInsideHorizon = true;
        }
        this.camWatchRadiusRs = rKerr / 2;
        this.camSeenDistantRate = Number.NaN;
      } else if (kind === 'neutron_star' && rRs <= (rs > 0 ? b.derived.radius / rs : 0)) {
        this.camRate = Number.NaN;
        this.camRateMinus1 = Number.NaN;
        this.camWatchMode = 'uncomputed';
        this.camWatchRadiusRs = rRs;
        this.camInsideHorizon = false;
        this.camSeenDistantRate = Number.NaN;
      } else if (kind === 'schwarzschild' && rRs < RAINDROP_BELOW_RS) {
        this.camRate = 1;
        this.camRateMinus1 = 0;
        this.camWatchMode = 'raindrop';
        this.camWatchRadiusRs = rRs;
        this.camInsideHorizon = rRs < 1;
        this.camSeenDistantRate = 1 / (1 + Math.sqrt(1 / Math.max(rRs, 1e-6)));
      } else {
        const rate = rRs > 1 ? Math.sqrt(1 - 1 / rRs) : Number.NaN;
        this.camRate = rate;
        this.camRateMinus1 = Number.isFinite(rate) ? -1 / (rRs * (1 + rate)) : Number.NaN;
        this.camWatchMode = 'static';
        this.camWatchRadiusRs = rRs;
        this.camInsideHorizon = false;
        this.camSeenDistantRate = Number.isFinite(rate) && rate > 0 ? 1 / rate : Number.NaN;
      }
    } else {
      let phiOverC2 = 0;
      for (const b of this.world.bodies) {
        if (this.hidden.has(b.spec.id) || !this.world.inRailRange(b.spec.id)) continue;
        const bp = this.world.position(b.spec.id);
        const dist = Math.hypot(this.camPos[0] - bp[0], this.camPos[1] - bp[1], this.camPos[2] - bp[2]);
        const rEff = Math.max(dist, Math.max(b.derived.radius, 1e-9));
        phiOverC2 += b.derived.mass / (rEff * C * C);
      }
      this.camRateMinus1 = -Math.min(0.99, phiOverC2);
      this.camRate = 1 + this.camRateMinus1;
      this.camWatchMode = this.standBody() ? 'stand' : 'weak';
      this.camWatchRadiusRs = Number.NaN;
      this.camInsideHorizon = false;
      this.camSeenDistantRate = Number.NaN;
    }
    if (dCoordS !== 0) {
      this.camCoordS += dCoordS;
      if (Number.isFinite(this.camRateMinus1)) this.camLagS += dCoordS * this.camRateMinus1;
    }
  }

  /** 天体を対象にした懐中時計の進み更新と積算 */
  private refreshBodyWatch(dCoordS: number): void {
    for (const slot of [this.watchLeft, this.watchRight]) {
      if (slot.target.kind !== 'body') continue;
      const b = this.world.body(slot.target.id);
      if (!b) {
        slot.target = { kind: slot === this.watchLeft ? 'camera' : 'infinity' };
        slot.bodySample = null;
        continue;
      }
      const ext = this.world.clockRateMinus1(b.spec.id);
      const bc = bodySurfaceClockRate(b.spec, b.derived.mass, b.derived.radius, Number.isFinite(ext) ? ext : 0, slot.target.bhRadiusRs);
      slot.bodySample = bc;
      if (dCoordS !== 0 && Number.isFinite(bc.rateMinus1)) {
        slot.bodyCoordS += dCoordS;
        slot.bodyLagS += dCoordS * bc.rateMinus1;
      }
    }
  }

  private sampleWatchSlot(
    slot: SandboxExperiment['watchLeft'],
    fallbackKind: 'camera' | 'infinity',
    refCoordS?: number,
  ): {
    coordS: number;
    tauS: number;
    lagS: number;
    rate: number;
    rateMinus1: number;
    seenDistantS: number;
    seenDistantRate: number;
    mode: string;
    insideHorizon: boolean;
    radiusRs: number;
    strong: boolean;
    scaleS: number;
    targetKind: 'infinity' | 'camera' | 'body' | 'clock';
    targetId: number;
    targetRadiusRs: number;
    targetIsBh: boolean;
    targetMinRs: number;
  } {
    if (slot.target.kind === 'infinity') {
      const c = refCoordS ?? this.camCoordS;
      return {
        coordS: c,
        tauS: c,
        lagS: 0,
        rate: 1,
        rateMinus1: 0,
        seenDistantS: Number.NaN,
        seenDistantRate: Number.NaN,
        mode: 'infinity',
        insideHorizon: false,
        radiusRs: Number.NaN,
        strong: false,
        scaleS: Math.abs(c),
        targetKind: 'infinity',
        targetId: -1,
        targetRadiusRs: 0,
        targetIsBh: false,
        targetMinRs: 1.01,
      };
    }
    if (slot.target.kind === 'body') {
      if (!slot.bodySample) this.refreshBodyWatch(0);
      if (slot.target.kind === 'body') {
        const b = this.world.body(slot.target.id);
        const bc = slot.bodySample;
        if (b && bc) {
          return {
            coordS: slot.bodyCoordS,
            tauS: slot.bodyCoordS + slot.bodyLagS,
            lagS: slot.bodyLagS,
            rate: bc.rate,
            rateMinus1: bc.rateMinus1,
            seenDistantS: Number.isFinite(bc.seenDistantRate) ? slot.bodyCoordS : Number.NaN,
            seenDistantRate: bc.seenDistantRate,
            mode: bc.mode,
            insideHorizon: false,
            radiusRs: bc.radiusRs,
            strong: b.spec.class === 'black_hole' || b.spec.class === 'neutron_star' || b.spec.class === 'white_dwarf' || Math.abs(bc.rateMinus1) > 1e-6,
            scaleS: Math.abs(slot.bodyCoordS),
            targetKind: 'body',
            targetId: b.spec.id,
            targetRadiusRs: Number.isFinite(bc.radiusRs) ? bc.radiusRs : slot.target.bhRadiusRs,
            targetIsBh: b.spec.class === 'black_hole',
            targetMinRs: bc.minRadiusRs,
          };
        }
      }
      slot.target = { kind: fallbackKind };
    }
    if (slot.target.kind === 'clock') {
      const cb = this.clockBody();
      const set = this.clockSet;
      const idx = slot.target.index;
      const now = this.clockNow[idx];
      const spec = set?.clocks[idx];
      const wl = set?.lines[idx];
      if (cb && set && now && spec && wl) {
        const unitS = (cb.rs / C) * T0_SECONDS;
        const localT = Math.min(this.clockT - spec.epoch, wl.endT);
        const coordS = localT * unitS;
        const localTauS = now.event.tau * unitS;
        const rate = 1 / now.event.uT;
        const uR = now.event.ended ? 0 : now.event.uR;
        const inf = seenDistantFromInfinity(localT, now.event.r, spec.radius, now.event.uT, uR);
        return {
          coordS,
          tauS: localTauS,
          lagS: localTauS - coordS,
          rate,
          rateMinus1: rate - 1,
          seenDistantS: inf.elapsedDistant * unitS,
          seenDistantRate: now.event.ended ? Number.NaN : inf.freqRatio,
          mode: spec.kind,
          insideHorizon: now.event.r <= 1,
          radiusRs: now.event.r,
          strong: true,
          scaleS: Math.abs(this.clockT * unitS),
          targetKind: 'clock',
          targetId: idx,
          targetRadiusRs: spec.radius,
          targetIsBh: false,
          targetMinRs: 1.01,
        };
      }
      slot.target = { kind: fallbackKind };
    }
    const ob = this.observerBody();
    const pose = this.obsPose;
    if (this.observer && ob && pose && this.obsRt) {
      const unitS = (ob.rs / C) * T0_SECONDS;
      const coordS = this.obsRt.T * unitS;
      const localTauS = this.obsRt.properTime * unitS;
      const rate = pose.tetrad ? 1 / pose.tetrad.u[0] : Number.NaN;
      const rateMinus1 = Number.isFinite(rate) ? rate - 1 : Number.NaN;
      let seenDistantS = Number.NaN;
      let seenDistantRate = Number.NaN;
      if (ob.kind !== 'kerr' && pose.tetrad) {
        if (this.observer.mode === 'fall' && this.obsRt.fall) {
          const f = this.obsRt.fall;
          const uR = pose.stopped ? 0 : -Math.sqrt(Math.max(0, 1 / f.r - 1 / f.r0));
          const inf = seenDistantFromInfinity(f.T, f.r, f.r0, pose.tetrad.u[0], uR);
          seenDistantS = inf.elapsedDistant * unitS;
          seenDistantRate = pose.stopped ? Number.NaN : inf.freqRatio;
        } else {
          seenDistantS = coordS;
          seenDistantRate = pose.tetrad.u[0];
        }
      }
      return {
        coordS,
        tauS: localTauS,
        lagS: localTauS - coordS,
        rate,
        rateMinus1,
        seenDistantS,
        seenDistantRate,
        mode: this.observer.surface ? 'surface' : this.observer.mode,
        insideHorizon: pose.insideHorizon,
        radiusRs: pose.radiusRs,
        strong: true,
        scaleS: Math.abs(coordS),
        targetKind: 'camera',
        targetId: -1,
        targetRadiusRs: 0,
        targetIsBh: false,
        targetMinRs: 1.01,
      };
    }
    return {
      coordS: this.camCoordS,
      tauS: this.camCoordS + this.camLagS,
      lagS: this.camLagS,
      rate: this.camRate,
      rateMinus1: this.camRateMinus1,
      seenDistantS: Number.NaN,
      seenDistantRate: this.camSeenDistantRate,
      mode: this.camWatchMode,
      insideHorizon: this.camInsideHorizon,
      radiusRs: this.camWatchRadiusRs,
      strong: this.exactId !== null || Math.abs(this.camRateMinus1) > 1e-6,
      scaleS: Math.abs(this.camCoordS),
      targetKind: 'camera',
      targetId: -1,
      targetRadiusRs: 0,
      targetIsBh: false,
      targetMinRs: 1.01,
    };
  }

  /** デュアル懐中時計 HUD 用の統一テレメトリ */
  private watchState(): Record<string, TelemetryValue> {
    const L = this.sampleWatchSlot(this.watchLeft, 'camera');
    const R = this.sampleWatchSlot(this.watchRight, 'infinity', L.coordS);
    return {
      watchCoordS: L.coordS,
      watchLocalTauS: L.tauS,
      watchLagS: L.lagS,
      watchRate: L.rate,
      watchRateMinus1: L.rateMinus1,
      watchSeenDistantS: L.seenDistantS,
      watchSeenDistantRate: L.seenDistantRate,
      watchMode: L.mode,
      watchInsideHorizon: L.insideHorizon,
      watchRadiusRs: L.radiusRs,
      watchStrong: L.strong || R.strong,
      watchScaleS: Math.max(L.scaleS, R.scaleS),
      watchTargetKind: L.targetKind,
      watchTargetId: L.targetId,
      watchTargetRadiusRs: L.targetRadiusRs,
      watchTargetIsBh: L.targetIsBh,
      watchTargetMinRs: L.targetMinRs,
      watchRTauS: R.tauS,
      watchRLagS: R.lagS,
      watchRRate: R.rate,
      watchRRateMinus1: R.rateMinus1,
      watchRMode: R.mode,
      watchRInsideHorizon: R.insideHorizon,
      watchRRadiusRs: R.radiusRs,
      watchRTargetKind: R.targetKind,
      watchRTargetId: R.targetId,
      watchRTargetRadiusRs: R.targetRadiusRs,
      watchRTargetIsBh: R.targetIsBh,
      watchRTargetMinRs: R.targetMinRs,
    };
  }

  /** 恒星進化再生と遷移イベントのテレメトリ */
  private evoState(): Record<string, TelemetryValue> {
    const id = this.evoBodyId;
    const b = id !== null ? this.world.body(id) : undefined;
    if (this.evoCollapsed && b && b.spec.id === this.evoCollapsed.id && (b.spec.class === 'black_hole' || b.spec.class === 'neutron_star')) {
      return {
        evoBodyId: b.spec.id,
        evoPlaying: false,
        evoSpeed: this.evoSpeed,
        evoAdiabatic: this.evoAdiabatic,
        evoRateYrPerSec: 0,
        evoEvent: this.evoCollapsed.remnant === 'black_hole' ? 'core_collapse_bh' : 'supernova_ns',
        evoPhase: this.evoCollapsed.remnant,
        evoAgeYr: this.evoCollapsed.finalAgeYr,
        evoCollapsedRemnant: this.evoCollapsed.remnant,
      };
    }
    if (!b || b.spec.class !== 'star') {
      return {
        evoBodyId: -1,
        evoPlaying: false,
        evoSpeed: this.evoSpeed,
        evoAdiabatic: this.evoAdiabatic,
        evoRateYrPerSec: 0,
        evoEvent: 'steady_ms',
        evoPhase: '',
        evoAgeYr: 0,
      };
    }
    const track = trackForMass(b.spec.initialMass);
    const maxAge = starAgeRange(b.spec.initialMass).max;
    const st = stellarStateAt(track, b.spec.ageYr);
    const act = stellarTransitionActivity(track, b.spec.ageYr, this.evoVisualClock);
    const rate =
      this.evoPlaying && this.evoRateYrPerSec > 0
        ? this.evoRateYrPerSec
        : evolutionTimeScaleYrPerSec(track, b.spec.ageYr, this.evoSpeed, maxAge);
    return {
      evoBodyId: b.spec.id,
      evoPlaying: this.evoPlaying,
      evoSpeed: this.evoSpeed,
      evoAdiabatic: this.evoAdiabatic,
      evoRateYrPerSec: rate,
      evoEvent: act.event,
      evoPhase: st.phase,
      evoAgeYr: b.spec.ageYr,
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
    if (ob.kind === 'neutron_star' && this.observer?.mode === 'hover' && this.observer.surface) {
      const b = this.world.body(this.observer.body);
      if (b && b.spec.class === 'neutron_star') {
        out.sbNsRadiusRs = ob.starRadiusRs;
        out.sbNsHorizonElevDeg = THREE.MathUtils.radToDeg(surfaceApparentHorizonElevationRad(ob.starRadiusRs, pose.radiusRs));
        out.sbNsSkyPercent = 100 * surfaceSkyFraction(ob.starRadiusRs, pose.radiusRs);
        out.sbNsSurfaceG = surfaceProperGravityG(b.derived.mass, b.spec.radiusKm);
      }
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

  /** 連星の質量移動（ADR 0076）：あふれている組（同じ時刻・同じ配置のうちは使い回す） */
  private transferCache: { time: number; ref: object | undefined; bodies: TransferBody[]; pairs: TransferPair[] } | null = null;
  /** 組（あふれる側:受け取る側）ごとの、流れが出始めた世界の時刻 */
  private transferOnset = new Map<string, number>();
  private transferVersion = -1;

  private transfers(): { bodies: TransferBody[]; pairs: TransferPair[] } {
    const w = this.world;
    const list = w.bodies;
    // 配置を変えると導出量のオブジェクトが作り直される（World.rebuild）ので、それと時刻で同じ状態かを見る
    const ref = list[0]?.derived;
    const c = this.transferCache;
    if (c && c.time === w.time && c.ref === ref) return c;
    const bodies: TransferBody[] = list.map((b) => ({
      id: b.spec.id,
      cls: b.spec.class,
      mass: b.derived.mass,
      radius: b.derived.radius,
      pos: w.position(b.spec.id),
      vel: w.velocity(b.spec.id),
    }));
    // 描くのは満ちている度合いの大きい 2 組まで
    const pairs = findTransfers(bodies).slice(0, 2);
    // 場面を開き直す・配置を変えると始め直す
    if (w.version !== this.transferVersion) {
      this.transferVersion = w.version;
      this.transferOnset.clear();
    }
    // 始まりの時刻：初めてあふれたのを見た時刻。それより前へ時間を戻したら、そこから始め直す。あふれなくなった組は忘れる
    const keep = new Map<string, number>();
    for (const p of pairs) {
      const key = `${p.donorId}:${p.accretorId}`;
      const on = this.transferOnset.get(key);
      keep.set(key, on === undefined || w.time < on ? w.time : on);
    }
    this.transferOnset = keep;
    const next = { time: w.time, ref, bodies, pairs };
    this.transferCache = next;
    return next;
  }

  /** 質量移動（最も満ちている組）：あふれる側の半径 / ロッシュ・ローブ、質量比 q、円盤か直接か、流れが最も近づく距離 [R☉] */
  private transferValues(): Record<string, TelemetryValue> {
    const p = this.transfers().pairs[0];
    if (!p) return {};
    const s = cachedStream(p.q, p.accretorR);
    // 安定か（Hurley et al. 2002 の限界の質量比）。巨星の芯は光度から
    const d = this.world.body(p.donorId);
    const dm = d?.derived.mass ?? 0;
    const kind = donorKind(d?.spec.class ?? 'star', d?.derived.phase ?? null, dm);
    const qCrit = criticalMassRatio(kind, kind === 'giant' ? giantCoreMass(d?.derived.luminosity ?? 1, dm) / dm : 0);
    return {
      sbRlofFill: p.fill,
      sbRlofQ: p.q,
      sbRlofQCrit: qCrit,
      sbRlofStability: p.q > qCrit ? '@sandbox.rlof.unstable' : '@sandbox.rlof.stable',
      sbRlofMode: s.disk ? '@sandbox.rlof.disk' : '@sandbox.rlof.direct',
      sbRlofMinRsun: s.rMin * p.separation,
    };
  }

  private transferOuts: TransferOut[] = [];
  /** 早送りの結果（UI の短い知らせ）と進めた年数 */
  private rlofResult = '';
  private rlofYears = 0;
  private rlofForecastCache: { key: string; plan: TransferPlan } | null = null;

  /** 選んだ天体が入っている組（なければ最も満ちている組） */
  private transferPairFor(id: number | null): TransferPair | undefined {
    const { pairs } = this.transfers();
    return pairs.find((p) => p.donorId === id || p.accretorId === id) ?? pairs[0];
  }

  /** 質量移動の見通し（UI の状態、配置を変えたときだけ計算し直す） */
  private transferState(): Record<string, number | string | boolean> {
    const p = this.transferPairFor(this.selectedId);
    if (!p) return { rlofDonor: -1, rlofAccretor: -1, rlofResult: this.rlofResult };
    const key = `${this.world.version}:${p.donorId}:${p.accretorId}`;
    if (this.rlofForecastCache?.key !== key) this.rlofForecastCache = { key, plan: transferForecast(this.world, p) };
    const plan = this.rlofForecastCache.plan;
    const M = (this.world.body(p.donorId)?.derived.mass ?? 0) + (this.world.body(p.accretorId)?.derived.mass ?? 0);
    const base = {
      rlofDonor: p.donorId,
      rlofAccretor: p.accretorId,
      rlofStatus: plan.ok ? 'ok' : plan.reason,
      rlofPeriodDays: periodDays(p.separation, M),
      rlofResult: this.rlofResult,
      rlofYears: this.rlofYears,
    };
    if (!plan.ok) return base;
    const f = plan.forecast;
    return {
      ...base,
      rlofMdot: f.mdotNow,
      rlofYearsToEnd: Number.isFinite(f.yearsToEnd) ? f.yearsToEnd : -1,
      rlofFinalDonor: f.finalDonorMass,
      rlofFinalAccretor: f.finalAccretorMass,
      rlofFinalPeriodDays: f.finalPeriodDays,
    };
  }
  /** 今の描画の降着円盤（transferInputs が書く） */
  private transferDiskList: NonNullable<SandboxFrame['transferDisks']>[number][] = [];

  /** 質量移動のガス（流れと円盤）。色は温度、大きさはワールドの長さ [ILLUSTRATIVE] */
  private transferInputs(): { pos: Float64Array; temp: Float32Array; size: Float32Array; weight: Float32Array; n: number }[] {
    const { bodies, pairs } = this.transfers();
    this.transferDiskList = [];
    return pairs.map((p, i) => {
      const d = bodies.find((b) => b.id === p.donorId)!;
      const a = bodies.find((b) => b.id === p.accretorId)!;
      const out = (this.transferOuts[i] ??= makeTransferOut());
      const tOn = this.transferOnset.get(`${p.donorId}:${p.accretorId}`) ?? this.world.time;
      const teff = this.world.body(p.donorId)?.derived.teffK ?? 4000;
      const f = transferParticles(p, d, a, this.world.time, tOn, teff, out);
      if (f.disk) this.transferDiskList.push({ center: [f.host[0], f.host[1], f.host[2]], ...f.disk, tOut: DISK_T_OUT, hotT: HOTSPOT_T });
      return { pos: out.pos, temp: out.temp, size: out.size, weight: out.weight, n: f.n };
    });
  }

  /** あふれた恒星のロッシュ・ローブの形（描画の天体に付ける） */
  private rocheShapes(): Map<number, NonNullable<SandboxRenderBody['roche']>> {
    const { bodies, pairs } = this.transfers();
    const out = new Map<number, NonNullable<SandboxRenderBody['roche']>>();
    for (const p of pairs) {
      const d = bodies.find((b) => b.id === p.donorId)!;
      const a = bodies.find((b) => b.id === p.accretorId)!;
      const r = p.separation;
      const ex: Float64Vec3 = [(d.pos[0] - a.pos[0]) / r, (d.pos[1] - a.pos[1]) / r, (d.pos[2] - a.pos[2]) / r];
      const v = [d.vel[0] - a.vel[0], d.vel[1] - a.vel[1], d.vel[2] - a.vel[2]];
      const z = [ex[1] * v[2] - ex[2] * v[1], ex[2] * v[0] - ex[0] * v[2], ex[0] * v[1] - ex[1] * v[0]];
      const zl = Math.hypot(z[0], z[1], z[2]) || 1;
      const mu = p.q / (1 + p.q);
      const xL1 = l1Point(p.q);
      out.set(p.donorId, { mu, xL1, dL1: 1 - mu - xL1, a: r, ex, ez: [z[0] / zl, z[1] / zl, z[2] / zl] });
    }
    return out;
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

  /** 時空の歪みシートを描ける状態か（地表視点・分割視点では出さない） */
  private shouldDrawSpacetime(): boolean {
    if (!this.spacetimeSheet || this.world.bodies.length === 0) return false;
    if (this.standOn !== null) return false;
    if (this.observer?.mode === 'hover' && this.observer.surface) return false;
    if (this.splitPose !== null) return false;
    return true;
  }

  /** 今のシーンに応じた時空の歪みシートのモード */
  private currentSpacetimeMode(): SpacetimeSheetMode {
    const visible = this.world.bodies
      .filter((b) => !this.hidden.has(b.spec.id) && this.world.inRailRange(b.spec.id))
      .map((b) => ({ id: b.spec.id, cls: b.spec.class }));
    return chooseCurvatureMode(visible, this.exactId);
  }

  /** 時空の歪みシートへ今の天体配置・カメラを送り込む */
  private updateSpacetimeOverlay(): void {
    if (!this.spacetimeOverlay) return;
    const bodies = this.world.bodies.filter((b) => !this.hidden.has(b.spec.id) && this.world.inRailRange(b.spec.id));
    const mode = chooseCurvatureMode(
      bodies.map((b) => ({ id: b.spec.id, cls: b.spec.class })),
      this.exactId,
    );
    const compactBodies = bodies.filter((b) => b.spec.class === 'black_hole' || b.spec.class === 'neutron_star');
    const primaryCompact =
      (this.exactId !== null ? bodies.find((b) => b.spec.id === this.exactId) : undefined) ??
      (compactBodies.length === 1 ? compactBodies[0] : undefined);

    let exactBody: { pos: Float64Vec3; rs: number; starRadiusRs: number; rMaxRs: number } | null = null;
    if (primaryCompact) {
      const p = this.world.position(primaryCompact.spec.id);
      const rs = schwarzschildRadius(primaryCompact.derived.mass);
      if (rs > 0) {
        const starRadiusRs = primaryCompact.spec.class === 'neutron_star' ? primaryCompact.derived.radius / rs : 0;
        const distRs = Math.hypot(this.camPos[0] - p[0], this.camPos[1] - p[1], this.camPos[2] - p[2]) / rs;
        const rMaxRs = Math.max(Math.min(Math.max(distRs * 1.4, 16), 120), starRadiusRs * 4);
        exactBody = { pos: [...p] as Float64Vec3, rs, starRadiusRs, rMaxRs };
      }
    }

    let occlude: { pos: Float64Vec3; radius: number } | null = null;
    if (this.exactId !== null) {
      const eb = this.world.body(this.exactId);
      if (eb) {
        const p = this.world.position(this.exactId);
        const rs = schwarzschildRadius(eb.derived.mass);
        occlude = { pos: [...p] as Float64Vec3, radius: eb.spec.class === 'black_hole' ? rs : eb.derived.radius };
      }
    } else if (this.closeId !== null) {
      const cb = this.world.body(this.closeId);
      if (cb) {
        const p = this.world.position(this.closeId);
        occlude = { pos: [...p] as Float64Vec3, radius: cb.derived.radius };
      }
    }

    const wellBodies: MultiWellBody[] = bodies.map((b) => {
      const p = this.world.position(b.spec.id);
      return {
        x: p[0],
        y: p[1],
        z: p[2],
        rs: schwarzschildRadius(b.derived.mass),
        radius: b.derived.radius,
      };
    });

    this.spacetimeOverlay.update({
      mode,
      camPos: this.camPos,
      scale: this.scale,
      band: BAND_INDEX[this.band],
      visualTime: this.spacetimeVisualTime,
      center: this.gridCenter(),
      occlude,
      exactBody,
      wellBodies,
      wellRadius: Math.max(this.scale * 1.65, 1e-8),
      showRays: this.spacetimeRays && exactBody !== null,
    });
  }

  dispose(): void {
    // 共有の uniform なので、ほかの実験へ移るときは既定に戻す
    skyCatalogUniforms.uSkyTune.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightSky.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightGround.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uNightSky2.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uMwGrade.value.set(0, 0, 0, 0);
    skyCatalogUniforms.uScopeStar.value.set(0, 0, 0, 0);
    this.gwAudio.dispose();
    this.skyPatchTarget?.dispose();
    this.overlay?.dispose();
    this.overlay = null;
    this.nuView?.dispose();
    this.nuView = null;
    this.spacetimeOverlay?.dispose();
    this.spacetimeOverlay = null;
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
