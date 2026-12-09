import * as THREE from 'three';
import type { CameraKeyframe } from '../../core/cameraPath';
import { vec3 } from '../../core/floatingOrigin';
import {
  CONFIDENCE_BADGES,
  type BadgeEntry,
  type CaptureSubtitleData,
  type EngineCommand,
  type EngineContext,
  type ExperimentModule,
  type OfflineRenderOptions,
  type PresetConfig,
  type TelemetryFrame,
  type TelemetryValue,
} from '../../core/types';
import { playbackDt, playbackIntent, playbackTimeTelemetry } from '../../core/timeControl';
import { remnantMassSolar, stellarFate } from '../../physics/phaseTransitions';
import { photonTemperatureFromKeV, photonTemperatureK } from '../../physics/schwarzschild';
import {
  BLACK_HOLE_DISPLAY_MASS_SOLAR,
  NEUTRON_STAR_RADIUS_KM,
  R_SUN_PER_AU,
  SOLAR_SYSTEM_PLANETS,
  TRACK_MARKERS,
  TRACK_MASSES,
  adiabaticOrbitAU,
  boundAfterSuddenMassLoss,
  equilibriumTemperatureK,
  limbDeflectionRad,
  planetEngulfmentAge,
  schwarzschildRadiusAU,
  stellarStateAt,
  trackByMass,
  trackEndAge,
  type StellarTrack,
} from '../../physics/stellarEvolution';
import { BAND_INDEX, HdrPostPipeline, OBSERVATION_BANDS, type ObservationBand } from '../../render/post/hdrPostPipeline';
import { offlineSampleJitter, stripTiles } from '../../render/post/offlineAccumulation';
import { TONE_MAPPING_MODES, type ToneMappingMode } from '../../render/post/postMath';
import { createBlackbodyLutTexture } from '../../render/raytracer/blackbodyLut';
import { createNoiseVolumeTexture } from '../../render/raytracer/noiseVolume';
import { SkyCubemap } from '../../render/raytracer/skyCubemap';
import { galacticRotationRowMajor } from '../../render/raytracer/skyfield';
import { StellarScene, starDisplayRadiusAU, type StellarPlanetView, type StellarSceneState } from '../../render/stellar/stellarScene';
import {
  DISTANCE_RANGE,
  MANUAL_SCALES,
  SCALE_MODES,
  STELLAR_PRESET_IDS,
  TEST_PLANET_RANGE,
  clampTo,
  defaultCameraForMass,
  stellarPresetById,
  stellarPresetToConfig,
  type ScaleMode,
  type StellarPresetId,
} from './params';
import { StellarSim } from './scenario';

/**
 * Phase 4 / Milestone 4B：恒星進化トラック・HR 図・惑星の飲み込み（SPEC §11, §8.3）。
 *
 * 単位系・座標系：星が原点、公転面は xz 面、長さは AU（src/render/stellar/stellarShaders.ts）。年齢は年。
 * 物理は src/physics/stellarEvolution.ts（トラック・半径・軌道の広がり・平衡温度・飲み込み）と
 * src/physics/phaseTransitions.ts（相転移の規則表）。
 * 時間：step の dt（画面の秒）だけで進む。撮影中は dt = 1/fps なので再現できる。
 *
 * UI コマンド（type 'experiment'）：preset, mass, play, replay, autoTimeScale, manualScale, stage, seekAge,
 *   scale, testPlanetAU, band, toneMapping, approachStar
 *
 * 重力レンズ：星（崩壊後は残骸）の質量で天球を曲げる。誇張表示では大きさの倍率を R_s にも掛け、R_s/R を保つ。
 * カメラの最短距離は天体の表示半径（BH は影の半径）の 1.3 倍。星がふくらむとカメラは押し出される。
 */

const ORBIT_FOV_DEG = 40;
/** 撮影時の横帯の行数（TDR 対策） */
const OFFLINE_STRIP_ROWS = 180;
/** 表示上の公転の角速度の係数 [rad/s]（ω = k / a^1.5）[ILLUSTRATIVE] */
const ORBIT_DISPLAY_OMEGA = 0.35;
/** 束縛を失った惑星が離れていく表示上の速さ [AU/画面秒] */
const ESCAPE_DISPLAY_SPEED = 0.6;
/** 試しの惑星のボンドアルベド */
const TEST_PLANET_ALBEDO = 0.3;
/** 若い中性子星の表面温度 [K]（表示用の代表値） */
const NEUTRON_STAR_TEMP_K = 6e5;
const R_SUN_KM = 695700;
/** BH の影の臨界衝突パラメータ b_c / R_s */
const SHADOW_OVER_RS = 1.5 * Math.sqrt(3);
/** 「星に近づく」の距離（表示半径の倍数）。BH は影の半径の倍数 */
const APPROACH_FACTOR = 8;
const ARCSEC = Math.PI / 180 / 3600;

/** 惑星の表示上の公転の初期位相 [rad] */
const PLANET_PHASE: Record<string, number> = { mercury: 0.4, venus: 2.1, earth: 3.6, mars: 5.0, jupiter: 1.2, test: 4.3 };

const BAND_THETA: Record<ObservationBand, number> = {
  visible: photonTemperatureK(550e-9),
  'h-alpha': photonTemperatureK(656.28e-9),
  uv: photonTemperatureK(200e-9),
  xray: photonTemperatureFromKeV(1),
  ir: photonTemperatureK(1.6e-6),
};
const BAND_EXPOSURE: Record<ObservationBand, number> = { visible: 1.0, 'h-alpha': 1.0, uv: 1.0, xray: 1.2, ir: 1.0 };

interface CameraDefaults {
  distance: number;
  elevationDeg: number;
  yawDeg: number;
}

/** 年・時間の長さを読みやすい単位で（HUD で翻訳するキー） */
function formatYears(years: number, prefix: 'age' | 'rate'): string {
  const a = Math.abs(years);
  if (a < 1e6) return `@stellarEvolution.${prefix}.yr|value=${years.toFixed(a < 100 ? 1 : 0)}`;
  if (a < 1e9) return `@stellarEvolution.${prefix}.myr|value=${(years / 1e6).toFixed(3)}`;
  return `@stellarEvolution.${prefix}.gyr|value=${(years / 1e9).toFixed(4)}`;
}

/** 角度を読みやすい単位で（1° 未満は秒角） */
function formatAngle(rad: number): string {
  const arcsec = rad / ARCSEC;
  if (arcsec < 3600) return `@stellarEvolution.angle.arcsec|value=${arcsec < 10 ? arcsec.toFixed(2) : arcsec.toFixed(0)}`;
  return `@stellarEvolution.angle.deg|value=${((rad * 180) / Math.PI).toFixed(1)}`;
}

interface PlanetDef {
  id: string;
  a0AU: number;
  albedo: number;
  engulfAgeYr: number | null;
}

class StellarEvolutionExperiment implements ExperimentModule {
  readonly id = 'stellar-evolution';
  readonly titleKey = 'experiments.stellarEvolution.title';
  readonly badges: BadgeEntry[] = [
    { elementKey: 'badges.stTracks', badge: 'APPROXIMATION' },
    { elementKey: 'badges.stStefanBoltzmann', badge: 'ESTABLISHED' },
    { elementKey: 'badges.stTransitions', badge: 'APPROXIMATION' },
    { elementKey: 'badges.stAppearance', badge: 'ILLUSTRATIVE' },
  ];
  readonly unitSystem = {
    lengthUnit: 'AU' as const,
    timeUnit: 's' as const,
    kmPerLengthUnit: 1.495978707e8,
    descriptionKey: 'experiments.stellarEvolution.units',
  };

  private track: StellarTrack = trackByMass(1)!;
  private scale: ScaleMode = 'exaggerated';
  private testPlanetAU = TEST_PLANET_RANGE.default;
  private band: ObservationBand = 'visible';
  private toneMapping: ToneMappingMode = 'cinematic';
  private autoTimeScale = true;
  private manualScale = MANUAL_SCALES[2].scale;
  private startMarker = 'present';
  private playing = true;
  /** 一時停止中のコマ送りの要求（ADR 0019） */
  private stepRequested = false;
  private preset: StellarPresetId | null = null;
  private cameraDefaults: CameraDefaults = defaultCameraForMass(1);

  private sim = new StellarSim(this.track);
  private visualTime = 0;
  private flashGain = 1;
  private planetDefs: PlanetDef[] = [];

  private noise: THREE.Data3DTexture | null = null;
  private bbLut: THREE.DataTexture | null = null;
  private skyCube: SkyCubemap | null = null;
  private post: HdrPostPipeline | null = null;
  private raster: StellarScene | null = null;
  private readonly camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, 1, 1e-4, 5000);

  private motion = 0;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;
  private realtimeBackup: {
    sim: StellarSim;
    visualTime: number;
    playing: boolean;
  } | null = null;

  async load(ctx: EngineContext): Promise<void> {
    this.noise = createNoiseVolumeTexture();
    this.bbLut = createBlackbodyLutTexture();
    const g = new THREE.Matrix3();
    g.set(...(galacticRotationRowMajor() as [number, number, number, number, number, number, number, number, number]));
    this.skyCube = new SkyCubemap(ctx.renderer, this.noise, this.bbLut, g);
    this.post = new HdrPostPipeline(ctx.renderer);
    this.raster = new StellarScene(this.noise, this.bbLut, this.skyCube.texture, this.skyCube.encodeLdr, this.post.encodeLdr);
    // 閃光への配慮（SPEC §2, WCAG 2.3.1）
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.flashGain = reduced ? 0.3 : 1;
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    if (preset) this.applyConfig(preset);
    // プリセットなしで開いたときも惑星の一覧を作る（以前は空のまま telemetry が落ちた）
    if (this.planetDefs.length === 0) this.rebuildPlanets();
    this.replay();
    this.activateCamera(ctx);
  }

  /** PresetConfig（JSON プリセット・URL・コンテキスト復帰の state）を検証して反映 */
  private applyConfig(c: PresetConfig): void {
    const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
    if (typeof c.initialMassSolar === 'number' && TRACK_MASSES.includes(c.initialMassSolar)) this.track = trackByMass(c.initialMassSolar)!;
    if (oneOf(SCALE_MODES, c.scale)) this.scale = c.scale;
    if (typeof c.testPlanetAU === 'number') this.testPlanetAU = clampTo(TEST_PLANET_RANGE, c.testPlanetAU);
    if (oneOf(OBSERVATION_BANDS, c.band)) this.band = c.band;
    if (oneOf(TONE_MAPPING_MODES, c.toneMapping)) this.toneMapping = c.toneMapping;
    if (typeof c.autoTimeScale === 'boolean') this.autoTimeScale = c.autoTimeScale;
    this.startMarker = oneOf(TRACK_MARKERS, c.startMarker) && this.track.points.some((p) => p.marker === c.startMarker) ? c.startMarker : 'zams';
    this.preset = oneOf(STELLAR_PRESET_IDS, c.preset) && stellarPresetById(c.preset)?.params.initialMassSolar === this.track.initialMassSolar ? c.preset : null;
    const d = defaultCameraForMass(this.track.initialMassSolar);
    const pick = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    this.cameraDefaults = {
      distance: pick(c.cameraDistance, d.distance),
      elevationDeg: pick(c.elevationDeg, d.elevationDeg),
      yawDeg: pick(c.yawDeg, d.yawDeg),
    };
    this.rebuildPlanets();
  }

  /** 惑星の一覧と、飲み込まれる年齢（トラックか試しの惑星の軌道が変わったときだけ計算する） */
  private rebuildPlanets(): void {
    const defs: PlanetDef[] = SOLAR_SYSTEM_PLANETS.map((p) => ({ id: p.id, a0AU: p.aAU, albedo: p.bondAlbedo, engulfAgeYr: null }));
    defs.push({ id: 'test', a0AU: this.testPlanetAU, albedo: TEST_PLANET_ALBEDO, engulfAgeYr: null });
    for (const d of defs) d.engulfAgeYr = planetEngulfmentAge(this.track, d.a0AU);
    this.planetDefs = defs;
  }

  private replay(): void {
    this.sim = new StellarSim(this.track);
    this.sim.autoTimeScale = this.autoTimeScale;
    this.sim.manualScale = this.manualScale;
    this.sim.jump(this.startMarker);
    this.visualTime = 0;
    this.playing = true;
    this.post?.resetHistory();
  }

  private activateCamera(ctx: EngineContext): void {
    const rig = ctx.cameraRig;
    const d = this.cameraDefaults;
    rig.target = vec3(0, 0, 0);
    rig.setLimits(DISTANCE_RANGE.min, DISTANCE_RANGE.max);
    rig.distance = clampTo(DISTANCE_RANGE, d.distance);
    this.updateCameraLimits(ctx);
    rig.yaw = THREE.MathUtils.degToRad(d.yawDeg);
    rig.pitch = THREE.MathUtils.degToRad(d.elevationDeg);
    this.resetMotion();
  }

  private resetMotion(): void {
    this.hasPrev = false;
    this.motion = 0;
    this.post?.resetHistory();
  }

  /** 終わりまで進んだか（ADR 0019：このときの再生は最初から） */
  private playbackFinished(): boolean {
    return this.sim.finished;
  }

  /** 下の帯で止まって見えるか */
  private playbackPaused(): boolean {
    return !this.playing || this.playbackFinished();
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activateCamera(ctx);
      return;
    }
    if (command.type === 'time') {
      // 下の帯（共通の時間制御）の操作を、この実験の再生の操作へ読み替える（ADR 0019）
      const intent = playbackIntent(command.action, this.playbackPaused(), this.playbackFinished());
      if (intent === 'step') this.stepRequested = true;
      else if (intent === 'replay') this.handleCommand(ctx, { type: 'experiment', name: 'replay' });
      else if (intent) this.handleCommand(ctx, { type: 'experiment', name: 'play', value: intent === 'play' });
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'preset': {
        const p = typeof v === 'string' ? stellarPresetById(v) : undefined;
        if (!p) return;
        this.applyConfig(stellarPresetToConfig(p));
        this.replay();
        this.activateCamera(ctx);
        return;
      }
      case 'mass': {
        if (typeof v !== 'number' || !TRACK_MASSES.includes(v) || v === this.track.initialMassSolar) return;
        this.track = trackByMass(v)!;
        this.startMarker = 'zams';
        this.preset = null;
        this.cameraDefaults = defaultCameraForMass(v);
        this.rebuildPlanets();
        this.replay();
        this.activateCamera(ctx);
        return;
      }
      case 'play':
        if (typeof v === 'boolean') this.playing = v;
        return;
      case 'replay':
        this.replay();
        return;
      case 'autoTimeScale':
        if (typeof v !== 'boolean') return;
        this.autoTimeScale = v;
        this.sim.autoTimeScale = v;
        return;
      case 'manualScale':
        if (!MANUAL_SCALES.some((m) => m.scale === v)) return;
        this.manualScale = v as number;
        this.autoTimeScale = false;
        this.sim.manualScale = this.manualScale;
        this.sim.autoTimeScale = false;
        return;
      case 'stage':
        if (typeof v === 'string' && this.sim.jump(v)) this.post?.resetHistory();
        return;
      case 'seekAge':
        if (typeof v === 'number' && Number.isFinite(v)) {
          this.sim.seek(v);
          this.post?.resetHistory();
        }
        return;
      case 'scale':
        if (typeof v === 'string' && (SCALE_MODES as readonly string[]).includes(v)) {
          this.scale = v as ScaleMode;
          this.updateCameraLimits(ctx);
        }
        break;
      case 'approachStar': {
        this.updateCameraLimits(ctx);
        ctx.cameraRig.distance = Math.max(ctx.cameraRig.minDistance, APPROACH_FACTOR * this.lensBody().outerAU);
        this.resetMotion();
        return;
      }
      case 'testPlanetAU':
        if (typeof v === 'number') {
          this.testPlanetAU = clampTo(TEST_PLANET_RANGE, v);
          this.rebuildPlanets();
        }
        break;
      case 'band':
        if (typeof v === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(v)) this.band = v as ObservationBand;
        break;
      case 'toneMapping':
        if (typeof v === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(v)) this.toneMapping = v as ToneMappingMode;
        break;
      default:
        return;
    }
    this.post?.resetHistory();
  }

  step(ctx: EngineContext, dt: number): void {
    // 一時停止中のコマ送りは 1/30 s ぶん進める（ADR 0019）。撮影中は決定的時刻のまま
    const pdt = playbackDt(this.playing, this.stepRequested && !ctx.capture, dt);
    this.stepRequested = false;
    if (pdt > 0) {
      this.visualTime += pdt;
      this.sim.advance(pdt);
    }
    this.updateCameraLimits(ctx);
    this.updateCamera(ctx, ctx.drawingBufferWidth / Math.max(ctx.drawingBufferHeight, 1));
    const pixelAngle = this.pixelAngle(ctx.drawingBufferHeight);
    if (this.hasPrev) {
      const angle = this.prevQuat.angleTo(this.camera.quaternion);
      const moved = this.prevPos.distanceTo(this.camera.position) / Math.max(this.camera.position.length(), 1e-3);
      // 星の大きさや惑星の位置が変わり続けるので、再生中は履歴を弱める
      this.motion = Math.min(1, Math.max(this.playing ? 0.35 : 0, ((angle + moved) / pixelAngle - 0.25) / 3));
    }
    this.prevQuat.copy(this.camera.quaternion);
    this.prevPos.copy(this.camera.position);
    this.hasPrev = true;
  }

  private pixelAngle(heightPx: number): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(heightPx, 1);
  }

  private updateCamera(ctx: EngineContext, aspect: number): void {
    const cam = this.camera;
    const half = Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV_DEG) / 2);
    cam.aspect = aspect;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, aspect)));
    cam.up.set(0, 1, 0);
    cam.position.set(...ctx.cameraRig.position());
    // BH・中性子星へ寄ると距離は 10⁻⁶ AU 以下になるので、近クリップ面も距離に合わせる（対数深度バッファ）
    cam.near = THREE.MathUtils.clamp(ctx.cameraRig.distance * 1e-3, 1e-12, 1e-4);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  // ── 状態の計算 ─────────────────────────────────────────────

  private collapseInfo(): { collapsed: boolean; remnant: ReturnType<typeof stellarFate>['remnant']; planetsBound: boolean | null } {
    const fate = stellarFate(this.track.initialMassSolar);
    const collapsed = this.sim.collapseAgeS >= 0;
    if (fate.remnant === 'white_dwarf') return { collapsed: false, remnant: fate.remnant, planetsBound: true };
    const remnantMass = remnantMassSolar(this.track.initialMassSolar).valueSolar;
    const before = this.track.points[this.track.points.length - 1].massSolar;
    // BH の質量は不確かなので、束縛が残るかも決めない（null）
    return { collapsed, remnant: fate.remnant, planetsBound: remnantMass === null ? null : boundAfterSuddenMassLoss(before, remnantMass) };
  }

  private planetViews(): StellarPlanetView[] {
    const star = stellarStateAt(this.track, this.sim.ageYr);
    const age = this.sim.ageYr;
    const { collapsed, planetsBound } = this.collapseInfo();
    const scale = this.sim.timeScale;
    return this.planetDefs.map((d) => {
      const aAU = adiabaticOrbitAU(d.a0AU, this.track.initialMassSolar, star.massSolar);
      const engulfed = d.engulfAgeYr !== null && age >= d.engulfAgeYr;
      const flashS = engulfed ? (age - d.engulfAgeYr!) / Math.max(scale, 1e-12) : -1;
      const omega = ORBIT_DISPLAY_OMEGA / Math.pow(Math.max(aAU, 0.05), 1.5);
      const escaping = collapsed && planetsBound === false;
      const phaseTime = escaping ? this.visualTime - this.sim.collapseAgeS : this.visualTime;
      return {
        id: d.id,
        aAU,
        phase: PLANET_PHASE[d.id] + omega * phaseTime,
        engulfed,
        engulfFlashS: flashS >= 0 && flashS < 4 ? flashS : -1,
        teqK: equilibriumTemperatureK(star.teffK, star.radiusSolar, aAU, d.albedo),
        escapeAU: escaping ? ESCAPE_DISPLAY_SPEED * this.sim.collapseAgeS * Math.sqrt(1 / Math.max(aAU, 0.1)) : 0,
      };
    });
  }

  private nebulaState(logTeff: number): { ageYr: number; ionization: number } {
    const tip = this.track.points.find((p) => p.marker === 'agbTip');
    if (!tip || this.sim.ageYr < tip.ageYr) return { ageYr: -1, ionization: 0 };
    return { ageYr: this.sim.ageYr - tip.ageYr, ionization: THREE.MathUtils.smoothstep(logTeff, 4.4, 4.7) };
  }

  /**
   * いまレンズになっている天体：質量 [M☉]、実際の半径 [R☉]（BH は R_s）、表示半径 [AU]（BH は影の半径）、
   * 表示上の R_s [AU]、残骸の表面（中性子星）。誇張表示では R_s に大きさと同じ倍率を掛ける（R_s/R を保つ）。
   */
  private lensBody(): {
    kind: 'star' | 'neutron_star' | 'black_hole';
    massSolar: number;
    radiusSolar: number;
    outerAU: number;
    lens: StellarSceneState['lens'];
    remnantBody: StellarSceneState['remnantBody'];
  } {
    const { collapsed, remnant } = this.collapseInfo();
    const scaleOf = (radiusSolar: number) => starDisplayRadiusAU(radiusSolar, this.scale) / (radiusSolar / R_SUN_PER_AU);
    if (collapsed && remnant === 'black_hole') {
      const rsSolar = schwarzschildRadiusAU(BLACK_HOLE_DISPLAY_MASS_SOLAR) * R_SUN_PER_AU;
      const rs = starDisplayRadiusAU(rsSolar, this.scale);
      return {
        kind: 'black_hole',
        massSolar: BLACK_HOLE_DISPLAY_MASS_SOLAR,
        radiusSolar: rsSolar,
        outerAU: SHADOW_OVER_RS * rs,
        lens: { rsAU: rs, shadowAU: SHADOW_OVER_RS * rs },
        remnantBody: null,
      };
    }
    if (collapsed && remnant === 'neutron_star') {
      const massSolar = remnantMassSolar(this.track.initialMassSolar).valueSolar ?? 1.4;
      const radiusSolar = NEUTRON_STAR_RADIUS_KM / R_SUN_KM;
      const k = scaleOf(radiusSolar);
      const radiusAU = (radiusSolar / R_SUN_PER_AU) * k;
      return {
        kind: 'neutron_star',
        massSolar,
        radiusSolar,
        outerAU: radiusAU,
        lens: { rsAU: schwarzschildRadiusAU(massSolar) * k, shadowAU: 0 },
        remnantBody: { radiusAU, tempK: NEUTRON_STAR_TEMP_K },
      };
    }
    const st = stellarStateAt(this.track, this.sim.ageYr);
    const k = scaleOf(st.radiusSolar);
    return {
      kind: 'star',
      massSolar: st.massSolar,
      radiusSolar: st.radiusSolar,
      outerAU: starDisplayRadiusAU(st.radiusSolar, this.scale),
      lens: { rsAU: schwarzschildRadiusAU(st.massSolar) * k, shadowAU: 0 },
      remnantBody: null,
    };
  }

  /** カメラが天体の中に入らないように最短距離を更新する（星がふくらむと押し出される） */
  private updateCameraLimits(ctx: EngineContext): void {
    const min = Math.max(1.3 * this.lensBody().outerAU, 1e-12);
    const rig = ctx.cameraRig;
    if (rig.minDistance !== min || rig.maxDistance !== DISTANCE_RANGE.max) rig.setLimits(min, Math.max(DISTANCE_RANGE.max, 2 * min));
  }

  private configurePost(post: HdrPostPipeline): void {
    post.exposure = BAND_EXPOSURE[this.band];
    post.band = BAND_INDEX[this.band];
    post.toneMapping = this.toneMapping;
    post.bloomStrength = 0.45;
    post.bloomThreshold = 1.0;
    post.bloomKnee = 0.6;
    post.vignette = 0.22;
  }

  private applySceneState(scene: StellarScene, heightPx: number): void {
    scene.shared.uBand.value = BAND_INDEX[this.band];
    scene.bandTheta.value = BAND_THETA[this.band];
    scene.pixelAngle.value = this.pixelAngle(heightPx);
    const star = stellarStateAt(this.track, this.sim.ageYr);
    const nebula = this.nebulaState(star.logTeff);
    const { remnant } = this.collapseInfo();
    const body = this.lensBody();
    scene.update({
      lens: body.lens,
      remnantBody: body.remnantBody,
      star,
      scale: this.scale,
      planets: this.planetViews(),
      visualTime: this.visualTime,
      nebulaAgeYr: nebula.ageYr,
      nebulaIonization: nebula.ionization,
      collapseAgeS: this.sim.collapseAgeS,
      remnant,
      flashGain: this.flashGain,
    });
  }

  private bakeSky(renderer: THREE.WebGLRenderer): void {
    this.skyCube?.ensureBaked(renderer, BAND_INDEX[this.band], BAND_THETA[this.band]);
  }

  render(ctx: EngineContext): void {
    const { post, raster } = this;
    if (!post || !raster) return;
    const w = Math.max(1, ctx.drawingBufferWidth);
    const h = Math.max(1, ctx.drawingBufferHeight);
    this.bakeSky(ctx.renderer);
    post.setQuality(ctx.quality);
    post.setSize(w, h);
    const j = post.beginFrame();
    this.configurePost(post);
    this.updateCamera(ctx, w / h);
    this.applySceneState(raster, h);
    const target = post.sceneTarget;
    target.scissorTest = false;
    // TAA のサブピクセルジッタを投影行列に入れる（NDC → ピクセル）
    this.camera.setViewOffset(w, h, (j.x * w) / 2, (j.y * h) / 2, w, h);
    ctx.renderer.setRenderTarget(target);
    ctx.renderer.clear(true, true, false);
    ctx.renderer.render(raster.scene, this.camera);
    this.camera.clearViewOffset();
    post.render(ctx.renderer, this.motion);
  }

  onResize(): void {
    this.post?.resetHistory();
  }

  // ── 撮影モード（Milestone 1C）──────────────────────────────────

  beginCapture(): void {
    this.realtimeBackup = { sim: this.sim, visualTime: this.visualTime, playing: this.playing };
    // 開始マーカーから撮る
    this.replay();
    this.resetMotion();
  }

  endCapture(): void {
    const b = this.realtimeBackup;
    this.realtimeBackup = null;
    if (b) {
      this.sim = b.sim;
      this.visualTime = b.visualTime;
      this.playing = b.playing;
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
      view: 'stellar_system',
      distance: rig.distance,
      yaw: rig.yaw,
      pitch: rig.pitch,
      target: [0, 0, 0],
      fovDeg: ORBIT_FOV_DEG,
    };
  }

  applyCameraKeyframe(ctx: EngineContext, f: CameraKeyframe): void {
    // 他の実験の視点で記録したキーフレームは無視する
    if (f.view !== 'stellar_system') return;
    const rig = ctx.cameraRig;
    rig.yaw = f.yaw;
    const lim = Math.PI / 2 - 1e-3;
    rig.pitch = Math.max(-lim, Math.min(lim, f.pitch));
    rig.distance = Math.max(rig.minDistance, Math.min(rig.maxDistance, f.distance));
  }

  /** 決定的マルチサンプル HDR 蓄積（Halton(2,3) を投影行列に入れ、横帯ごとに scissor で描く） */
  async renderOfflineFrame(ctx: EngineContext, o: OfflineRenderOptions): Promise<void> {
    const { post, raster } = this;
    if (!post || !raster) throw new Error('stellar-evolution: not ready for offline rendering');
    const renderer = ctx.renderer;
    const { width: W, height: H } = o;
    this.bakeSky(renderer);
    post.setQuality('ultra');
    post.setSize(W, H);
    this.configurePost(post);
    this.updateCamera(ctx, W / Math.max(H, 1));
    this.applySceneState(raster, H);
    const target = post.sceneTarget;
    const strips = stripTiles(H, OFFLINE_STRIP_ROWS);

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

  subtitleOverlayData(): CaptureSubtitleData {
    const frame = this.telemetry();
    const v = frame.values;
    const items: CaptureSubtitleData['items'] = [];
    const add = (key: string, value: TelemetryValue | undefined) => {
      if (value !== undefined) items.push({ key, value });
    };
    add('stAge', v.stAge);
    add('stMass', v.stMassInitial);
    add('stLuminosity', v.stLuminositySolar);
    add('stRadius', v.stRadiusSolar);
    add('stTeff', v.stTeffK);
    const present = new Set(frame.badges.map((b) => b.badge));
    return { items, badges: CONFIDENCE_BADGES.filter((b) => present.has(b)) };
  }

  // ── テレメトリ ─────────────────────────────────────────────

  private values(): Record<string, TelemetryValue> {
    const star = stellarStateAt(this.track, this.sim.ageYr);
    const fate = stellarFate(this.track.initialMassSolar);
    const remnant = remnantMassSolar(this.track.initialMassSolar);
    const { collapsed, planetsBound } = this.collapseInfo();
    const planets = this.planetViews();
    const earth = planets.find((p) => p.id === 'earth')!;
    const test = planets.find((p) => p.id === 'test')!;
    const status = (p: StellarPlanetView) =>
      `@stellarEvolution.planetStatus.${p.engulfed ? 'engulfed' : collapsed && planetsBound === false ? 'unbound' : collapsed && planetsBound === null ? 'uncertain' : 'orbiting'}`;
    const common: Record<string, TelemetryValue> = {
      stMassInitial: this.track.initialMassSolar,
      stAge: formatYears(this.sim.ageYr, 'age'),
      stPhase: collapsed ? `@stellarEvolution.fateStages.${fate.remnant}` : `@stellarEvolution.phases.${star.phase}`,
      stTimeScale: collapsed ? '—' : formatYears(this.sim.timeScale, 'rate'),
    };
    const starValues: Record<string, TelemetryValue> = collapsed
      ? {}
      : {
          stLuminositySolar: star.luminositySolar,
          stTeffK: star.teffK,
          stRadiusSolar: star.radiusSolar,
          stRadiusAU: star.radiusSolar / R_SUN_PER_AU,
          stMassSolar: star.massSolar,
        };
    return {
      ...common,
      ...starValues,
      stFate: `@stellarEvolution.fates.${fate.ruleId}`,
      stFateCertainty: `@stellarEvolution.certainty.${fate.uncertain ? 'uncertain' : 'typical'}`,
      stRemnantMass: remnant.valueSolar ?? '@stellarEvolution.unknownMass',
      stEarthOrbitAU: earth.aAU,
      stEarthTeqK: earth.engulfed || collapsed ? '—' : earth.teqK,
      stEarthStatus: status(earth),
      stTestOrbitAU: test.aAU,
      stTestStatus: status(test),
      stEngulfedCount: `${planets.filter((p) => p.engulfed).length} / ${planets.length}`,
      ...this.lensValues(),
    };
  }

  /** 重力レンズの値：R_s、R_s/R、表面すれすれの曲がり角（弱場）、BH の質量の仮定 */
  private lensValues(): Record<string, TelemetryValue> {
    const b = this.lensBody();
    const rsKm = schwarzschildRadiusAU(b.massSolar) * 1.495978707e8;
    if (b.kind === 'black_hole') {
      return {
        stLensBody: '@stellarEvolution.fateStages.black_hole',
        stRsKm: rsKm,
        stShadowKm: SHADOW_OVER_RS * rsKm,
        stBhMass: `@stellarEvolution.bhMassAssumed|value=${BLACK_HOLE_DISPLAY_MASS_SOLAR}`,
      };
    }
    return {
      stLensBody: b.kind === 'neutron_star' ? '@stellarEvolution.fateStages.neutron_star' : `@stellarEvolution.phases.${stellarStateAt(this.track, this.sim.ageYr).phase}`,
      stRsKm: rsKm,
      stCompactness: rsKm / (b.radiusSolar * R_SUN_KM),
      stLimbDeflection: formatAngle(limbDeflectionRad(b.massSolar, b.radiusSolar)),
    };
  }

  telemetry(): TelemetryFrame {
    const star = stellarStateAt(this.track, this.sim.ageYr);
    const planets = this.planetViews();
    const { collapsed } = this.collapseInfo();
    const state: Record<string, TelemetryValue> = {
      initialMassSolar: this.track.initialMassSolar,
      scale: this.scale,
      testPlanetAU: this.testPlanetAU,
      autoTimeScale: this.autoTimeScale,
      manualScale: this.manualScale,
      playing: this.playing && !this.sim.finished,
      band: this.band,
      toneMapping: this.toneMapping,
      preset: this.preset ?? '',
      floatTargets: this.post?.supportsFloat ?? true,
      ageYr: this.sim.ageYr,
      endAgeYr: trackEndAge(this.track),
      logL: star.logL,
      logTeff: star.logTeff,
      collapsed,
      lensKind: this.lensBody().kind,
    };
    for (const p of planets) state[`planet_${p.id}`] = p.engulfed ? 'engulfed' : 'orbiting';
    return {
      values: { observerKind: '@stellarEvolution.observer', ...this.values() },
      badges: this.currentBadges(),
      time: playbackTimeTelemetry(this.playbackPaused()),
      state,
    };
  }

  private currentBadges(): BadgeEntry[] {
    const list: BadgeEntry[] = [];
    const add = (badge: BadgeEntry['badge'], ...keys: string[]) => {
      for (const k of keys) list.push({ elementKey: `badges.${k}`, badge });
    };
    const { collapsed, remnant } = this.collapseInfo();
    add('OBSERVED', 'stPlanetOrbits');
    if (this.track.initialMassSolar === 1) add('OBSERVED', 'stPresentSun');
    add('ESTABLISHED', 'stStefanBoltzmann', 'stAdiabaticOrbit', 'stEquilibriumTemp');
    if (remnant !== 'white_dwarf') add('ESTABLISHED', 'stSuddenMassLoss');
    add('APPROXIMATION', 'stTracks', 'stTransitions', 'stEngulfment', 'stLensing');
    const lensKind = this.lensBody().kind;
    if (lensKind === 'black_hole') {
      add('ESTABLISHED', 'stBhShadow');
      add('APPROXIMATION', 'stBhMassAssumed');
    }
    if (lensKind === 'neutron_star') add('APPROXIMATION', 'stNsRadius');
    if (remnant === 'white_dwarf') add('APPROXIMATION', 'stIfmr');
    add('ILLUSTRATIVE', 'stAppearance', 'stPlanetSizes', 'stTimeCompression');
    if (this.nebulaState(stellarStateAt(this.track, this.sim.ageYr).logTeff).ageYr >= 0) add('ILLUSTRATIVE', 'stNebula');
    if (collapsed) add('ILLUSTRATIVE', 'stSupernovaAppearance');
    if (this.scale === 'exaggerated') add('ILLUSTRATIVE', 'stExaggeratedScale', 'stLensExaggerated');
    if (this.band !== 'visible') add('ILLUSTRATIVE', 'falseColor');
    if (this.toneMapping === 'scientific') add('APPROXIMATION', 'toneMapScientific');
    else add('ILLUSTRATIVE', 'toneMapCinematic');
    add('ILLUSTRATIVE', 'milkyWay', 'proceduralStars');
    return list;
  }

  dispose(): void {
    this.raster?.dispose();
    this.post?.dispose();
    this.skyCube?.dispose();
    this.noise?.dispose();
    this.bbLut?.dispose();
    this.raster = null;
    this.post = null;
    this.skyCube = null;
    this.noise = null;
    this.bbLut = null;
  }
}

export default function createStellarEvolution(): ExperimentModule {
  return new StellarEvolutionExperiment();
}
