/**
 * シーン JSON（ADR 0016 §2.5）。単位系は太陽単位（units.ts）：位置 R☉、速度 R☉/t₀、質量 M☉。
 * 読み込み（parseScene）は形式を確かめ、範囲外の値は収め、知らない種類・壊れた要素は捨てる。
 */
import { CME_RANGES, type CmeSpec } from '../physics/spaceWeather';
import { clampTelescope, type TelescopeSetup } from '../physics/telescope';
import { RATE_LOG10_RANGE } from '../core/timeControl';
import { OBSERVATION_BANDS, TONE_MAPPING_MODES, type ObservationBand, type ToneMappingMode } from '../render/post/postMath';
import { BODY_CLASSES, COMET_SPLIT_KEYS, PLANET_ATMO_KEYS, PLANET_MAG_KEYS, PLANET_RING_KEYS, clampSpec, type BodyClass, type BodySpec } from './bodies';
import { parseObserver, type SceneObserver } from './observer';
import { parseClocks, type SceneClock } from './sceneClocks';
import { RAIL_KEY_RE } from './rails';
import { parseStandSite, type StandSite } from './standSite';
import { isWeatherKind, type WeatherKind } from '../render/rocky/weather';
import { RULER_REF_IDS, type RulerRefId } from '../render/sandbox/sizeRuler';

export type Vec3 = [number, number, number];

export interface SceneBody {
  spec: BodySpec;
  position: Vec3;
  velocity: Vec3;
}

/** 軌道のデータで動く天体（ADR 0042）：id の天体は積分せず、親 parent に対して key のデータの位置・速度にいる */
export interface SceneRail {
  id: number;
  key: string;
  parent: number;
}

export interface SceneDoc {
  format: 'astrosandbox-scene';
  version: 1;
  bodies: SceneBody[];
  /** radiationReaction：2.5PN の放射反作用（重力波でエネルギーを失う、ADR 0044 §3）。書いていなければ切 */
  gravity: { onePN: boolean; radiationReaction?: boolean };
  /** 開いたときのカメラ（任意） */
  view?: SceneView;
  /** 開いたときの時間の速さ（任意。書けば手動：1 実秒あたり基準の時計が 10^log10Rate 秒、ADR 0021 §6） */
  time?: { log10Rate: number };
  /** 観測者（任意。書かなければ自由なカメラ、ADR 0022） */
  observer?: SceneObserver;
  /** 表示（任意。書かなければ可視光・映画的・格子なし、ADR 0021 §7） */
  display?: SceneDisplay;
  /** BH のまわりの時計（任意。最大 4 個、1 つのシュワルツシルトの BH のまわり、ADR 0023） */
  clocks?: SceneClock[];
  /** 光球に立つ恒星の ID（任意。太陽に似た恒星だけ、ADR 0025 §2.2） */
  standOn?: number;
  /** 地表に立つ地点（任意。書かなければ北緯 35°・経度 0・高さ 50 m、ADR 0033） */
  site?: StandSite;
  /** 小惑星の大気突入の場面（任意、ADR 0039）：立つ天体の観測者から見る火球 */
  impact?: SceneImpact;
  /** 宇宙天気（ADR 0048）：打ち出した CME（フレアの流束・速さ・南向きの磁場・半角幅・向きのずれ） */
  cme?: CmeSpec;
  /** 時刻 0 の日時（任意、UTC の ISO 8601。日時を指定した太陽系、ADR 0040）。表示の日時 = epoch + 世界の時刻 */
  epoch?: string;
  /** 軌道のデータで動く天体（任意、ADR 0042） */
  rails?: SceneRail[];
}

/**
 * シーンの日時として受け付ける範囲（天文学の年の数え方、0 年 = 紀元前 1 年）。ユーザーの要望（2026-12-11「過去〜未来数千年」）で
 * 1000〜3000 年から広げた。Astronomy Engine の惑星の位置（VSOP87 の短縮版）はこの範囲で値が出るが、遠いほど精度は落ちる。
 * ΔT（地球の自転の遅れ、Espenak & Meeus の式）は紀元前 3000 年で約 21 時間あり、その不確かさは数時間：
 * 地表から見る空の向き（自転の位相）はその分ずれる [APPROXIMATION]
 */
export const EPOCH_YEAR_RANGE = { min: -3000, max: 6000 } as const;

/** 日時の文字列 → 正規化した ISO 8601（範囲外・壊れた値は null） */
export function parseEpoch(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const y = d.getUTCFullYear();
  if (y < EPOCH_YEAR_RANGE.min || y > EPOCH_YEAR_RANGE.max) return null;
  return d.toISOString();
}

/** ADR 0039：physics/fireball.ts の ImpactScenario と同じ項目（scene は物理に依存しないので形だけ写す） */
export interface SceneImpact {
  body: number;
  t0S: number;
  azimuthDeg: number;
  distanceKm: number;
  headingDeg: number;
  diameterM: number;
  speedKmS: number;
  entryAngleDeg: number;
  densityKgM3: number;
  strengthPa: number;
}
/** 範囲：直径 1 m〜1 km、速さ 11〜72 km/s、突入角 5〜90°、距離 0〜500 km */
export const IMPACT_RANGES = {
  diameterM: [1, 1000],
  speedKmS: [11, 72],
  entryAngleDeg: [5, 90],
  distanceKm: [0, 500],
  densityKgM3: [500, 8000],
  strengthPa: [1e4, 1e8],
} as const;
const IMPACT_KEYS = ['body', 't0S', 'azimuthDeg', 'distanceKm', 'headingDeg', 'diameterM', 'speedKmS', 'entryAngleDeg', 'densityKgM3', 'strengthPa'] as const;

function parseCme(raw: unknown): CmeSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const keys = ['t0S', 'flareFlux', 'v0KmS', 'bsNt', 'halfWidthDeg', 'offsetDeg'] as const;
  for (const k of keys) if (!finite(raw[k])) return undefined;
  const r = raw as Record<(typeof keys)[number], number>;
  const c = (v: number, g: { min: number; max: number }) => Math.max(g.min, Math.min(g.max, v));
  return {
    t0S: r.t0S,
    flareFlux: c(r.flareFlux, CME_RANGES.flareFlux),
    v0KmS: c(r.v0KmS, CME_RANGES.v0KmS),
    bsNt: c(r.bsNt, CME_RANGES.bsNt),
    halfWidthDeg: c(r.halfWidthDeg, CME_RANGES.halfWidthDeg),
    offsetDeg: c(r.offsetDeg, CME_RANGES.offsetDeg),
  };
}

function parseImpact(raw: unknown, seen: Set<number>): SceneImpact | undefined {
  if (!isRecord(raw)) return undefined;
  for (const k of IMPACT_KEYS) if (!finite(raw[k])) return undefined;
  const r = raw as Record<(typeof IMPACT_KEYS)[number], number>;
  if (!seen.has(r.body)) return undefined;
  const c = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));
  return {
    body: r.body,
    t0S: r.t0S,
    azimuthDeg: ((r.azimuthDeg % 360) + 360) % 360,
    distanceKm: c(r.distanceKm, IMPACT_RANGES.distanceKm),
    headingDeg: ((r.headingDeg % 360) + 360) % 360,
    diameterM: c(r.diameterM, IMPACT_RANGES.diameterM),
    speedKmS: c(r.speedKmS, IMPACT_RANGES.speedKmS),
    entryAngleDeg: c(r.entryAngleDeg, IMPACT_RANGES.entryAngleDeg),
    densityKgM3: c(r.densityKgM3, IMPACT_RANGES.densityKgM3),
    strengthPa: c(r.strengthPa, IMPACT_RANGES.strengthPa),
  };
}

export interface SceneDisplay {
  band?: ObservationBand;
  toneMapping?: ToneMappingMode;
  /** 厳密に描く天体の格子（BH：PG の座標格子、中性子星：表面の経緯線） */
  grid?: boolean;
  /** 時空の歪みシート（フラム放物面＋多体重力井戸）と 3D 光線軌跡（ADR 0080） */
  spacetimeSheet?: boolean;
  spacetimeRays?: boolean;
  /** 古い形：白色矮星の近接描画に地球の大きさのワイヤー球を重ねる（ADR 0024 §2.4）。読むときは sizeRuler の地球に置き換える（ADR 0108） */
  earthCompare?: boolean;
  /** 大きさの物差し（ADR 0108）：ref は物差し（auto で天体の大きさから選ぶ）、at は天体全体（body）か模様（feature） */
  sizeRuler?: { ref: 'auto' | RulerRefId; at: 'body' | 'feature' };
  /** 太陽の近接描画（ADR 0025）：黒点・コロナ（既定は表示）、断面と探針の半径 r/R（0〜1） */
  spots?: boolean;
  corona?: boolean;
  starInterior?: boolean;
  probeRadius?: number;
  /** 地球型・凍結の岩石惑星の雲の量（0〜1、既定 0.5 = 気候のまま。0 で快晴、1 で全天の雲） */
  cloudAmount?: number;
  /** 地上の天気の選択（ADR 0094）：clear・cloudy・rain・storm。書いていなければ晴れ */
  weather?: WeatherKind;
  /** オーロラの Kp（ADR 0047、0〜9、−1 なら描かない）。書いていなければ 2 */
  auroraKp?: number;
  /** 流星の数の倍率（ADR 0030）：1 が実際の数、それ以上は演出 */
  meteorBoost?: number;
  /** 空の重ね書き（ADR 0033 追記）：方位・地平座標の線・赤道座標の線・天体の名前・星座の名前。書いていない項目は既定 */
  overlay?: Partial<Record<SceneOverlayKey, boolean>>;
  /** 望遠鏡をのぞく（ADR 0046）：書いてあれば望遠鏡のまま開く。erect は正立像 */
  telescope?: TelescopeSetup & { erect: boolean };
}

/** 流星の数の倍率の上限（しし座流星群の 1966 年の大出現は ZHR 約 15 万） */
export const METEOR_BOOST_MAX = 1000;

export const SCENE_OVERLAY_KEYS = ['compass', 'gridAltAz', 'gridEq', 'bodyNames', 'constellationNames', 'dsoNames', 'starNames', 'orbits', 'distanceGrid', 'constellationLines', 'radialVelocity', 'magneticField'] as const;
export type SceneOverlayKey = (typeof SCENE_OVERLAY_KEYS)[number];

/**
 * 開いたときのカメラ。distance は R☉。yawDeg・elevationDeg は注視する天体から見たカメラの向き
 * （OrbitCameraRig と同じ：オフセット = (cos e sin y, sin e, cos e cos y)）。fovDeg は縦の視野角（横長の画面で）。
 * 方位角・仰角・視野角は 6C で足した（ADR 0021 §6）。書いていなければ sandbox の既定。
 */
export interface SceneView {
  focus: number | null;
  distance: number;
  yawDeg?: number;
  elevationDeg?: number;
  fovDeg?: number;
}

/** 視点の範囲（仰角は真上・真下を避ける） */
export const VIEW_ELEVATION_MAX_DEG = 89;
// 下限 1°：地表から日食・月などを双眼鏡のように拡大して見る（ADR 0029。以前は 20°）
export const VIEW_FOV_RANGE = { min: 1, max: 120, default: 45 } as const;

export function emptyScene(): SceneDoc {
  return { format: 'astrosandbox-scene', version: 1, bodies: [], gravity: { onePN: true } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function vec(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null;
}

const num = (v: unknown) => (finite(v) ? v : Number.NaN);
/** 0／1 の印（JSON では true／false も受け付ける） */
const flagOf = (v: unknown) => (v === true ? 1 : v === false ? 0 : num(v));

function parseSpec(r: Record<string, unknown>, id: number): BodySpec | null {
  const cls = r.class;
  if (typeof cls !== 'string' || !(BODY_CLASSES as readonly string[]).includes(cls)) return null;
  const name = typeof r.name === 'string' ? r.name.slice(0, 40) : '';
  const base = { id, name };
  let s: BodySpec;
  switch (cls as BodyClass) {
    case 'black_hole':
      // disk・diskTiltDeg・jet は 6C で足した（なければ既定：円盤なし・ジェットなし）
      s = { ...base, class: 'black_hole', mass: num(r.mass), spin: num(r.spin), disk: flagOf(r.disk), diskTiltDeg: num(r.diskTiltDeg), jet: flagOf(r.jet) };
      break;
    case 'star':
      s = { ...base, class: 'star', initialMass: num(r.initialMass), ageYr: num(r.ageYr) };
      // 質量移動で失った質量（ADR 0076 追記 4）：書いてあるときだけ
      if (finite(r.massLost)) s.massLost = r.massLost;
      break;
    case 'neutron_star':
      s = { ...base, class: 'neutron_star', mass: num(r.mass), radiusKm: num(r.radiusKm), spinHz: num(r.spinHz), magneticTiltDeg: num(r.magneticTiltDeg) };
      break;
    case 'white_dwarf':
      // radiusKm・teffK は 6C で足した（ADR 0024 §2.1。なければ質量と半径の関係・15,000 K）
      s = { ...base, class: 'white_dwarf', mass: num(r.mass), radiusKm: num(r.radiusKm), teffK: num(r.teffK) };
      break;
    case 'brown_dwarf':
      s = { ...base, class: 'brown_dwarf', mass: num(r.mass), radius: num(r.radius), teffK: num(r.teffK) };
      break;
    case 'planet':
      // flattening・rotationHours・ring は 6C で足した（なければ球・24 時間・環なし）。obliquityDeg は ADR 0027 V4（なければ 0）
      s = {
        ...base,
        class: 'planet',
        mass: num(r.mass),
        radius: num(r.radius),
        flattening: num(r.flattening),
        rotationHours: num(r.rotationHours),
        ring: flagOf(r.ring),
        obliquityDeg: num(r.obliquityDeg),
        spinPhaseDeg: num(r.spinPhaseDeg),
        poleLonDeg: num(r.poleLonDeg),
      };
      for (const k of PLANET_RING_KEYS) if (finite(r[k])) s[k] = r[k] as number;
      for (const k of PLANET_ATMO_KEYS) if (finite(r[k])) s[k] = r[k] as number;
      for (const k of PLANET_MAG_KEYS) if (finite(r[k])) s[k] = r[k] as number;
      break;
    case 'comet':
      s = { ...base, class: 'comet', radiusKm: num(r.radiusKm), absMag: num(r.absMag), activityN: num(r.activityN), dust: num(r.dust) };
      // 分裂（ADR 0075）：書いてあるときだけ
      for (const k of COMET_SPLIT_KEYS) if (finite(r[k])) s[k] = r[k] as number;
      break;
    case 'probe':
      s = { ...base, class: 'probe' };
      break;
  }
  return clampSpec(s);
}

/**
 * rails の読み込み：天体があり、キーの形が正しく、親が別の天体で rails でないものだけ（同じ天体は最初の 1 つ）。
 * 親が rails になった項目は捨てる（親は積分する天体）
 */
export function parseRails(raw: unknown, bodies: readonly SceneBody[]): SceneRail[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set(bodies.map((b) => b.spec.id));
  const out: SceneRail[] = [];
  for (const r of raw) {
    if (!isRecord(r)) continue;
    const { id, key, parent } = r;
    if (!finite(id) || !finite(parent) || typeof key !== 'string' || !RAIL_KEY_RE.test(key)) continue;
    if (id === parent || !ids.has(id) || !ids.has(parent) || out.some((o) => o.id === id)) continue;
    out.push({ id, key, parent });
  }
  const railIds = new Set(out.map((o) => o.id));
  return out.filter((o) => !railIds.has(o.parent));
}

export function parseScene(raw: unknown): SceneDoc {
  const doc = emptyScene();
  if (!isRecord(raw) || raw.format !== 'astrosandbox-scene' || raw.version !== 1) return doc;
  const seen = new Set<number>();
  if (Array.isArray(raw.bodies)) {
    for (const b of raw.bodies) {
      if (!isRecord(b)) continue;
      const id = b.id;
      if (!finite(id) || !Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      const position = vec(b.position);
      const velocity = vec(b.velocity);
      const spec = parseSpec(b, id);
      if (!spec || !position || !velocity) continue;
      seen.add(id);
      doc.bodies.push({ spec, position, velocity });
    }
  }
  if (isRecord(raw.gravity) && typeof raw.gravity.onePN === 'boolean') doc.gravity.onePN = raw.gravity.onePN;
  if (isRecord(raw.gravity) && raw.gravity.radiationReaction === true) doc.gravity.radiationReaction = true;
  if (isRecord(raw.view) && finite(raw.view.distance) && raw.view.distance > 0) {
    const f = raw.view.focus;
    const view: SceneView = { focus: finite(f) && seen.has(f) ? f : null, distance: raw.view.distance };
    const { yawDeg, elevationDeg, fovDeg } = raw.view;
    if (finite(yawDeg)) view.yawDeg = yawDeg;
    if (finite(elevationDeg)) view.elevationDeg = Math.max(-VIEW_ELEVATION_MAX_DEG, Math.min(VIEW_ELEVATION_MAX_DEG, elevationDeg));
    if (finite(fovDeg)) view.fovDeg = Math.max(VIEW_FOV_RANGE.min, Math.min(VIEW_FOV_RANGE.max, fovDeg));
    doc.view = view;
  }
  if (isRecord(raw.display)) {
    const d: SceneDisplay = {};
    const { band, toneMapping, grid, spacetimeSheet, spacetimeRays, earthCompare, spots, corona, starInterior, probeRadius, cloudAmount, weather, overlay, meteorBoost, telescope, auroraKp, sizeRuler } = raw.display;
    if (isRecord(telescope)) d.telescope = { ...clampTelescope(telescope as Partial<TelescopeSetup>), erect: telescope.erect === true };
    if (typeof band === 'string' && (OBSERVATION_BANDS as readonly string[]).includes(band)) d.band = band as ObservationBand;
    if (typeof toneMapping === 'string' && (TONE_MAPPING_MODES as readonly string[]).includes(toneMapping)) d.toneMapping = toneMapping as ToneMappingMode;
    if (typeof grid === 'boolean') d.grid = grid;
    if (typeof spacetimeSheet === 'boolean') d.spacetimeSheet = spacetimeSheet;
    if (typeof spacetimeRays === 'boolean') d.spacetimeRays = spacetimeRays;
    if (isRecord(sizeRuler)) {
      const ref = typeof sizeRuler.ref === 'string' && (RULER_REF_IDS as readonly string[]).includes(sizeRuler.ref) ? (sizeRuler.ref as RulerRefId) : 'auto';
      d.sizeRuler = { ref, at: sizeRuler.at === 'feature' ? 'feature' : 'body' };
    } else if (earthCompare === true) d.sizeRuler = { ref: 'earth', at: 'body' };
    if (typeof spots === 'boolean') d.spots = spots;
    if (typeof corona === 'boolean') d.corona = corona;
    if (typeof starInterior === 'boolean') d.starInterior = starInterior;
    if (finite(probeRadius)) d.probeRadius = Math.max(0, Math.min(1, probeRadius));
    if (finite(cloudAmount)) d.cloudAmount = Math.max(0, Math.min(1, cloudAmount));
    if (isWeatherKind(weather)) d.weather = weather;
    if (finite(auroraKp)) d.auroraKp = auroraKp < 0 ? -1 : Math.min(9, auroraKp);
    if (finite(meteorBoost)) d.meteorBoost = Math.max(1, Math.min(METEOR_BOOST_MAX, meteorBoost));
    if (isRecord(overlay)) {
      const o: Partial<Record<SceneOverlayKey, boolean>> = {};
      for (const k of SCENE_OVERLAY_KEYS) if (typeof overlay[k] === 'boolean') o[k] = overlay[k] as boolean;
      if (Object.keys(o).length > 0) d.overlay = o;
    }
    if (Object.keys(d).length > 0) doc.display = d;
  }
  const observer = parseObserver(raw.observer, seen);
  if (observer) doc.observer = observer;
  const clocks = parseClocks(raw.clocks, seen);
  if (clocks) doc.clocks = clocks;
  if (finite(raw.standOn) && seen.has(raw.standOn)) doc.standOn = raw.standOn;
  const site = parseStandSite(raw.site);
  if (site) doc.site = site;
  const impact = parseImpact(raw.impact, seen);
  if (impact) doc.impact = impact;
  const cme = parseCme(raw.cme);
  if (cme) doc.cme = cme;
  const epoch = parseEpoch(raw.epoch);
  if (epoch) doc.epoch = epoch;
  const rails = parseRails(raw.rails, doc.bodies);
  if (rails.length > 0) doc.rails = rails;
  if (isRecord(raw.time) && finite(raw.time.log10Rate)) {
    doc.time = { log10Rate: Math.max(RATE_LOG10_RANGE.min, Math.min(RATE_LOG10_RANGE.max, raw.time.log10Rate)) };
  }
  return doc;
}

/** JSON に書き出す形（天体はパラメータを平らに並べる） */
export function serializeScene(doc: SceneDoc): Record<string, unknown> {
  return {
    format: doc.format,
    version: doc.version,
    bodies: doc.bodies.map((b) => ({ ...b.spec, position: [...b.position], velocity: [...b.velocity] })),
    gravity: { ...doc.gravity },
    ...(doc.view ? { view: { ...doc.view } } : {}),
    ...(doc.time ? { time: { ...doc.time } } : {}),
    ...(doc.observer ? { observer: { ...doc.observer } } : {}),
    ...(doc.display ? { display: { ...doc.display } } : {}),
    ...(doc.clocks ? { clocks: doc.clocks.map((c) => ({ ...c })) } : {}),
    ...(doc.standOn !== undefined ? { standOn: doc.standOn } : {}),
    ...(doc.site ? { site: { ...doc.site } } : {}),
    ...(doc.impact ? { impact: { ...doc.impact } } : {}),
    ...(doc.cme ? { cme: { ...doc.cme } } : {}),
    ...(doc.epoch ? { epoch: doc.epoch } : {}),
    ...(doc.rails ? { rails: doc.rails.map((r) => ({ ...r })) } : {}),
  };
}
