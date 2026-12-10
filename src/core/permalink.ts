/**
 * URL パーマリンク共有（SPEC §2「UI・共有・授業モード」, Milestone 1B）。
 *
 *   ?exp=bh-showcase&preset=hover-vs-fall&view=split&mass=supermassive&band=visible&tm=cinematic&r0=2.2&disk=1&grid=0
 *
 * - exp   ：実験 ID（'bh-showcase' | 'kerr-bh' | 'sun-showcase' | 'compact-objects' | 'comet-showcase' | 'nbody-lab' |
 *           'supernova-lab' | 'stellar-evolution' | 'wormhole-lab' | 'sandbox' | 'phase0-spike'）。不正・欠落は 'bh-showcase'。
 * - sandbox：preset（SANDBOX_PRESET_IDS）/ scene（編集したシーンの符号：src/world/sceneCode.ts、ADR 0017 §2.5。preset より優先）/
 *           plane（xz | xy | yz | view）/ ex（見やすく：1 | 0）。壊れた scene は捨てる（既定のプリセットで開く）。
 * - wormhole-lab：preset / view（traverse | time_machine）/ shape（ellis | dneg）/ a・mw（dneg の円筒半長・レンズ幅 [ρ]）/
 *           l（カメラの符号付き固有距離 ℓ [ρ]。負 = 喉の向こう側）/ beta / trip [yr] / sep [ly] / grid / tm。
 * - stellar-evolution：preset / m（初期質量 [M☉]：1 | 5 | 15 | 25）/ scale（exaggerated | real）/
 *           tp（試しの惑星の最初の軌道 [AU]）/ auto / band / tm。
 * - supernova-lab：preset / view（sn1987a | type_ia | light_echo）/ sheet（ダスト層の距離 [ly]）/ auto / band / tm。
 * - nbody-lab：preset / view（binary_bh | precession | tde | three_body）/ integ（yoshida4 | dopri45）/
 *           sys（figure8 | pythagorean）/ cv（c/v）/ q（質量比）/ mbh（BH 質量 [M☉]）/ pen（貫通度 β）/ pn / jet / band / tm。
 *           チャープ音の ON/OFF は共有しない（開いた直後は常に OFF）。
 * - comet-showcase：preset / view（earth_comet | surface_comet | sl9 | chelyabinsk）/ beta / rau（太陽距離 [AU]）/
 *           sl9s（SL9 の引張強度 [Pa]）/ angle（突入角 [deg]）/ mpa（突入体の強度 [MPa]）/ roche / auto / band / tm。
 * - compact-objects：preset / view（neutron_star | white_dwarf | brown_dwarf | gas_giant）/ ms（質量 [M☉]）/ rkm（半径 [km]）/
 *           hz（自転 [Hz]）/ mtilt（磁軸の傾き [deg]）/ grid / earth / ring / band / tm。数値は範囲へクランプする。
 *           パルス音の ON/OFF は共有しない（開いた直後は常に OFF）。
 * - sun-showcase：preset / view（overview | photosphere | interior）/ probe（深さプローブ [R_sun], 0〜1）/ band / tm /
 *           spots / corona。例：?exp=sun-showcase&preset=solar-interior-walk&view=interior&probe=0.713&band=visible&tm=scientific
 * - kerr-bh：preset / obs（zamo | prograde）/ chi / tilt [deg] / r（順行軌道半径 [r_g = GM/c²]）/ jet / disk / mass / band / tm。
 *           数値は範囲へクランプする。
 * - preset：JSON プリセット ID（src/data/presets/bh-showcase.json）。明示したパラメータがプリセットを上書きする。
 * - view / mass / band / tm：列挙値。不正値は捨てる（プリセット／既定値へフォールバック）。
 * - r0    ：自由落下の開始半径 [R_s]（単位系 R_s = 1）。視点の範囲（落下 1.5〜15、分割 1.05〜6）へクランプ。
 *           非有限値は捨てる。r0 が意味を持たない視点（俯瞰・地表）では捨てる。
 * - disk / grid：'1' | '0' | 'true' | 'false'。
 * 例外は投げない（共有 URL は外部入力なので、どんな文字列でも安全な状態に落とす）。
 * 個人情報・操作ログは含めない（SPEC §2 プライバシー）。
 */
import type { PresetConfig, TelemetryValue } from './types';
import {
  BANDS,
  DEFAULT_PRESET_ID,
  MASSES,
  PRESET_IDS,
  TONE_MAPS,
  VIEWS,
  clampStartRadius,
  presetById,
  presetToConfig,
  startRadiusRange,
  type BhPresetId,
  type MassPreset,
  type ViewMode,
} from '../experiments/bh-showcase/params';
import {
  DEFAULT_KERR_PRESET_ID,
  KERR_OBSERVER_MODES,
  KERR_PRESET_IDS,
  clampOrbitRadius,
  clampTiltDeg,
  kerrPresetById,
  kerrPresetToConfig,
  type KerrObserverMode,
  type KerrPresetId,
} from '../experiments/kerr-bh/params';
import {
  DEFAULT_SUN_PRESET_ID,
  SUN_PRESET_IDS,
  SUN_VIEWS,
  clampProbeRadius,
  sunPresetById,
  sunPresetToConfig,
  type SunPresetId,
  type SunViewMode,
} from '../experiments/sun-showcase/params';
import {
  COMPACT_BODIES,
  COMPACT_PRESET_IDS,
  DEFAULT_COMPACT_PRESET_ID,
  MAGNETIC_TILT_RANGE,
  NS_MASS_RANGE,
  NS_RADIUS_RANGE,
  SPIN_RANGE,
  clampTo,
  compactPresetById,
  compactPresetToConfig,
  type CompactBodyId,
  type CompactPresetId,
  type NumberRange,
} from '../experiments/compact-objects/params';
import {
  CH_ANGLE_RANGE,
  CH_STRENGTH_RANGE,
  COMET_PRESET_IDS,
  COMET_VIEWS,
  DEFAULT_COMET_PRESET_ID,
  DUST_BETA_RANGE,
  SL9_STRENGTH_RANGE,
  SUN_DISTANCE_RANGE,
  cometPresetById,
  cometPresetToConfig,
  type CometPresetId,
  type CometViewId,
} from '../experiments/comet-showcase/params';
import {
  BH_MASS_RANGE,
  C_OVER_V_RANGE,
  DEFAULT_NBODY_PRESET_ID,
  MASS_RATIO_RANGE,
  NBODY_PRESET_IDS,
  NBODY_SYSTEMS,
  NBODY_VIEWS,
  PENETRATION_RANGE,
  nbodyPresetById,
  nbodyPresetToConfig,
  type NbodyPresetId,
  type NbodySystemId,
  type NbodyViewId,
} from '../experiments/nbody-lab/params';
import {
  DEFAULT_SUPERNOVA_PRESET_ID,
  SHEET_DISTANCE_RANGE,
  SUPERNOVA_PRESET_IDS,
  SUPERNOVA_VIEWS,
  supernovaPresetById,
  supernovaPresetToConfig,
  type SupernovaPresetId,
  type SupernovaViewId,
} from '../experiments/supernova-lab/params';
import {
  DEFAULT_STELLAR_PRESET_ID,
  SCALE_MODES,
  STELLAR_PRESET_IDS,
  TEST_PLANET_RANGE,
  clampTo as clampStellar,
  stellarPresetById,
  stellarPresetToConfig,
  type ScaleMode,
  type StellarPresetId,
} from '../experiments/stellar-evolution/params';
import { TRACK_MASSES } from '../physics/stellarEvolution';
import {
  BETA_RANGE,
  DEFAULT_WORMHOLE_PRESET_ID,
  DNEG_A_RANGE,
  DNEG_M_RANGE,
  SEPARATION_RANGE,
  TRIP_RANGE,
  WORMHOLE_PRESET_IDS,
  WORMHOLE_VIEWS,
  clampSignedEll,
  clampTo as clampWormhole,
  wormholePresetById,
  wormholePresetToConfig,
  type WormholePresetId,
  type WormholeViewId,
} from '../experiments/wormhole-lab/params';
import {
  DEFAULT_SANDBOX_PRESET_ID,
  PLACE_PLANES,
  SANDBOX_PRESET_IDS,
  type PlacePlane,
  type SandboxPresetId,
} from '../experiments/sandbox/params';
import { decodeSceneCode } from '../world/sceneCode';
import { WORMHOLE_SHAPES, type WormholeShape } from '../physics/wormhole';
import { clampSpin } from '../physics/kerr';
import { INTEGRATOR_KINDS, type IntegratorKind } from '../physics/nbodyIntegrators';
import type { ObservationBand } from '../render/post/hdrPostPipeline';
import type { ToneMappingMode } from '../render/post/postMath';

export type PermalinkExperiment =
  | 'bh-showcase'
  | 'kerr-bh'
  | 'sun-showcase'
  | 'compact-objects'
  | 'comet-showcase'
  | 'nbody-lab'
  | 'supernova-lab'
  | 'stellar-evolution'
  | 'wormhole-lab'
  | 'sandbox'
  | 'phase0-spike';
export const PERMALINK_EXPERIMENTS: readonly PermalinkExperiment[] = [
  'bh-showcase',
  'kerr-bh',
  'sun-showcase',
  'compact-objects',
  'comet-showcase',
  'nbody-lab',
  'supernova-lab',
  'stellar-evolution',
  'wormhole-lab',
  'sandbox',
  'phase0-spike',
];

export interface PermalinkState {
  exp: PermalinkExperiment;
  preset?:
    | BhPresetId
    | KerrPresetId
    | SunPresetId
    | CompactPresetId
    | CometPresetId
    | NbodyPresetId
    | SupernovaPresetId
    | StellarPresetId
    | WormholePresetId
    | SandboxPresetId;
  /** wormhole-lab：形状・カメラの符号付き ℓ [ρ]・タイムマシンの β / T [yr] / D [ly] */
  shape?: WormholeShape;
  dnegA?: number;
  dnegM?: number;
  cameraEll?: number;
  beta?: number;
  tripYears?: number;
  separationLy?: number;
  /** stellar-evolution：初期質量 [M☉]・表示スケール・試しの惑星の軌道 [AU] */
  initialMassSolar?: number;
  scale?: ScaleMode;
  testPlanetAU?: number;
  /** supernova-lab の最初のダスト層の距離 [ly]（autoTimeScale は comet-showcase と共用） */
  sheetDistanceLy?: number;
  /** nbody-lab（jet は kerr-bh と共用） */
  integrator?: IntegratorKind;
  system?: NbodySystemId;
  onePN?: boolean;
  cOverV?: number;
  massRatio?: number;
  bhMassSolar?: number;
  penetration?: number;
  /** comet-showcase */
  betaDust?: number;
  sunDistanceAu?: number;
  sl9StrengthPa?: number;
  entryAngleDeg?: number;
  strengthMPa?: number;
  rocheGuide?: boolean;
  autoTimeScale?: boolean;
  /** compact-objects の中性子星パラメータと表示切替 */
  nsMass?: number;
  nsRadiusKm?: number;
  spinHz?: number;
  magneticTiltDeg?: number;
  earth?: boolean;
  ring?: boolean;
  /** sun-showcase の深さプローブ [R_sun] */
  probe?: number;
  spots?: boolean;
  corona?: boolean;
  /** kerr-bh の観測者モード */
  obs?: KerrObserverMode;
  chi?: number;
  tilt?: number;
  /** kerr-bh の順行軌道半径 [r_g] */
  r?: number;
  jet?: boolean;
  view?: ViewMode | SunViewMode | CompactBodyId | CometViewId | NbodyViewId | SupernovaViewId | WormholeViewId;
  mass?: MassPreset;
  band?: ObservationBand;
  tm?: ToneMappingMode;
  /** 開始半径 [R_s] */
  r0?: number;
  disk?: boolean;
  grid?: boolean;
  /** sandbox：編集したシーンの符号（ADR 0017 §2.5）・置く面・見やすく */
  scene?: string;
  plane?: PlacePlane;
  exaggerate?: boolean;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): T | undefined {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined;
}

function parseBool(v: string | null): boolean | undefined {
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

/** r0 の表記（小数 3 桁まで、末尾の 0 は省く） */
function roundRadius(r: number): number {
  return Number(r.toFixed(3));
}

// ───────────────────────────── kerr-bh ─────────────────────────────

/** 値の集まり（クエリ or telemetry().state）から kerr-bh の状態を検証して取り出す */
function kerrState(get: (key: string) => unknown, keys: { obs: string; chi: string; tilt: string; r: string; tm: string }): PermalinkState {
  const out: PermalinkState = { exp: 'kerr-bh' };
  const num = (key: string): number | undefined => {
    const v = get(key);
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const preset = oneOf(KERR_PRESET_IDS, get('preset'));
  const obs = oneOf(KERR_OBSERVER_MODES, get(keys.obs));
  const mass = oneOf(MASSES, get('mass'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(keys.tm));
  const chi = num(keys.chi);
  const tilt = num(keys.tilt);
  const r = num(keys.r);
  if (preset) out.preset = preset;
  if (obs) out.obs = obs;
  if (chi !== undefined) out.chi = clampSpin(chi);
  if (tilt !== undefined) out.tilt = clampTiltDeg(tilt);
  if (r !== undefined) out.r = r;
  if (mass) out.mass = mass;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function decodeKerr(params: URLSearchParams): PermalinkState {
  const out = kerrState((k) => params.get(k), { obs: 'obs', chi: 'chi', tilt: 'tilt', r: 'r', tm: 'tm' });
  const jet = parseBool(params.get('jet'));
  const disk = parseBool(params.get('disk'));
  if (jet !== undefined) out.jet = jet;
  if (disk !== undefined) out.disk = disk;
  return out;
}

function kerrFromState(state: Record<string, TelemetryValue>): PermalinkState {
  const out = kerrState((k) => state[k], { obs: 'view', chi: 'spin', tilt: 'tiltDeg', r: 'orbitRadius', tm: 'toneMapping' });
  if (typeof state.jet === 'boolean') out.jet = state.jet;
  if (typeof state.disk === 'boolean') out.disk = state.disk;
  return out;
}

function kerrConfig(s: PermalinkState): PresetConfig {
  const base = kerrPresetById(s.preset ?? DEFAULT_KERR_PRESET_ID) ?? kerrPresetById(DEFAULT_KERR_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...kerrPresetToConfig(base) };
  if (s.obs) c.view = s.obs;
  if (s.chi !== undefined) c.spin = s.chi;
  if (s.tilt !== undefined) c.tiltDeg = s.tilt;
  if (s.jet !== undefined) c.jet = s.jet;
  if (s.disk !== undefined) c.disk = s.disk;
  if (s.mass) c.mass = s.mass;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  if (c.view === 'prograde') {
    c.orbitRadius = clampOrbitRadius(Number(c.spin), s.r ?? (typeof c.orbitRadius === 'number' ? c.orbitRadius : Number.NaN));
  }
  return c;
}

// ───────────────────────────── sun-showcase ─────────────────────────────

/** 値の集まり（クエリ or telemetry().state）から sun-showcase の状態を検証して取り出す */
function sunState(get: (key: string) => unknown, keys: { probe: string; tm: string }): PermalinkState {
  const out: PermalinkState = { exp: 'sun-showcase' };
  const preset = oneOf(SUN_PRESET_IDS, get('preset'));
  const view = oneOf(SUN_VIEWS, get('view'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(keys.tm));
  const raw = get(keys.probe);
  const probe = raw === null || raw === undefined || String(raw).trim() === '' ? Number.NaN : Number(raw);
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (Number.isFinite(probe)) out.probe = roundRadius(clampProbeRadius(probe));
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function decodeSun(params: URLSearchParams): PermalinkState {
  const out = sunState((k) => params.get(k), { probe: 'probe', tm: 'tm' });
  const spots = parseBool(params.get('spots'));
  const corona = parseBool(params.get('corona'));
  if (spots !== undefined) out.spots = spots;
  if (corona !== undefined) out.corona = corona;
  return out;
}

function sunFromState(state: Record<string, TelemetryValue>): PermalinkState {
  const out = sunState((k) => state[k], { probe: 'probeRadius', tm: 'toneMapping' });
  if (typeof state.spots === 'boolean') out.spots = state.spots;
  if (typeof state.corona === 'boolean') out.corona = state.corona;
  return out;
}

function sunConfig(s: PermalinkState): PresetConfig {
  const base = sunPresetById(s.preset ?? DEFAULT_SUN_PRESET_ID) ?? sunPresetById(DEFAULT_SUN_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...sunPresetToConfig(base) };
  const view = oneOf(SUN_VIEWS, s.view);
  if (view && view !== base.params.view) {
    c.view = view;
    // プリセットのカメラは元の視点専用（距離と視野角は意味が違う）
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
    delete c.fovDeg;
  }
  if (s.probe !== undefined) c.probeRadius = s.probe;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  if (s.spots !== undefined) c.spots = s.spots;
  if (s.corona !== undefined) c.corona = s.corona;
  return c;
}

// ───────────────────────────── compact-objects ─────────────────────────────

const COMPACT_NUMBERS: readonly { field: 'nsMass' | 'nsRadiusKm' | 'spinHz' | 'magneticTiltDeg'; query: string; range: NumberRange }[] = [
  { field: 'nsMass', query: 'ms', range: NS_MASS_RANGE },
  { field: 'nsRadiusKm', query: 'rkm', range: NS_RADIUS_RANGE },
  { field: 'spinHz', query: 'hz', range: SPIN_RANGE },
  { field: 'magneticTiltDeg', query: 'mtilt', range: MAGNETIC_TILT_RANGE },
];

/** 値の集まり（クエリ or telemetry().state）から compact-objects の状態を検証して取り出す */
function compactState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'compact-objects' };
  const preset = oneOf(COMPACT_PRESET_IDS, get('preset'));
  const view = oneOf(COMPACT_BODIES, get('view'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  for (const { field, query, range } of COMPACT_NUMBERS) {
    const raw = get(fromQuery ? query : field);
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) out[field] = roundRadius(clampTo(range, n));
  }
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : typeof v === 'string' ? parseBool(v) : undefined);
  const grid = bool(get('grid'));
  const earth = bool(get(fromQuery ? 'earth' : 'earthCompare'));
  const ring = bool(get(fromQuery ? 'ring' : 'ringParticles'));
  if (grid !== undefined) out.grid = grid;
  if (earth !== undefined) out.earth = earth;
  if (ring !== undefined) out.ring = ring;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function compactConfig(s: PermalinkState): PresetConfig {
  const base = compactPresetById(s.preset ?? DEFAULT_COMPACT_PRESET_ID) ?? compactPresetById(DEFAULT_COMPACT_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...compactPresetToConfig(base) };
  const view = oneOf(COMPACT_BODIES, s.view);
  if (view && view !== base.params.view) {
    c.view = view;
    // プリセットのカメラは元の天体専用
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
  }
  for (const { field } of COMPACT_NUMBERS) {
    const v = s[field];
    if (v !== undefined) c[field] = v;
  }
  if (s.grid !== undefined) c.grid = s.grid;
  if (s.earth !== undefined) c.earthCompare = s.earth;
  if (s.ring !== undefined) c.ringParticles = s.ring;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

// ───────────────────────────── comet-showcase ─────────────────────────────

const COMET_NUMBERS: readonly {
  field: 'betaDust' | 'sunDistanceAu' | 'sl9StrengthPa' | 'entryAngleDeg' | 'strengthMPa';
  query: string;
  range: NumberRange;
}[] = [
  { field: 'betaDust', query: 'beta', range: DUST_BETA_RANGE },
  { field: 'sunDistanceAu', query: 'rau', range: SUN_DISTANCE_RANGE },
  { field: 'sl9StrengthPa', query: 'sl9s', range: SL9_STRENGTH_RANGE },
  { field: 'entryAngleDeg', query: 'angle', range: CH_ANGLE_RANGE },
  { field: 'strengthMPa', query: 'mpa', range: CH_STRENGTH_RANGE },
];

/** 値の集まり（クエリ or telemetry().state）から comet-showcase の状態を検証して取り出す */
function cometState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'comet-showcase' };
  const preset = oneOf(COMET_PRESET_IDS, get('preset'));
  const view = oneOf(COMET_VIEWS, get('view'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  for (const { field, query, range } of COMET_NUMBERS) {
    const raw = get(fromQuery ? query : field);
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) out[field] = roundRadius(clampTo(range, n));
  }
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : typeof v === 'string' ? parseBool(v) : undefined);
  const roche = bool(get(fromQuery ? 'roche' : 'rocheGuide'));
  const auto = bool(get(fromQuery ? 'auto' : 'autoTimeScale'));
  if (roche !== undefined) out.rocheGuide = roche;
  if (auto !== undefined) out.autoTimeScale = auto;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function cometConfig(s: PermalinkState): PresetConfig {
  const base = cometPresetById(s.preset ?? DEFAULT_COMET_PRESET_ID) ?? cometPresetById(DEFAULT_COMET_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...cometPresetToConfig(base) };
  const view = oneOf(COMET_VIEWS, s.view);
  if (view && view !== base.params.view) {
    c.view = view;
    // プリセットのカメラは元の視点専用
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
  }
  for (const { field } of COMET_NUMBERS) {
    const v = s[field];
    if (v !== undefined) c[field] = v;
  }
  if (s.rocheGuide !== undefined) c.rocheGuide = s.rocheGuide;
  if (s.autoTimeScale !== undefined) c.autoTimeScale = s.autoTimeScale;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

// ───────────────────────────── nbody-lab ─────────────────────────────

const NBODY_NUMBERS: readonly {
  field: 'cOverV' | 'massRatio' | 'bhMassSolar' | 'penetration';
  query: string;
  range: NumberRange;
}[] = [
  { field: 'cOverV', query: 'cv', range: C_OVER_V_RANGE },
  { field: 'massRatio', query: 'q', range: MASS_RATIO_RANGE },
  { field: 'bhMassSolar', query: 'mbh', range: BH_MASS_RANGE },
  { field: 'penetration', query: 'pen', range: PENETRATION_RANGE },
];

/** 値の集まり（クエリ or telemetry().state）から nbody-lab の状態を検証して取り出す */
function nbodyState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'nbody-lab' };
  const preset = oneOf(NBODY_PRESET_IDS, get('preset'));
  const view = oneOf(NBODY_VIEWS, get('view'));
  const integrator = oneOf(INTEGRATOR_KINDS, get(fromQuery ? 'integ' : 'integrator'));
  const system = oneOf(NBODY_SYSTEMS, get(fromQuery ? 'sys' : 'system'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (integrator) out.integrator = integrator;
  if (system) out.system = system;
  for (const { field, query, range } of NBODY_NUMBERS) {
    const raw = get(fromQuery ? query : field);
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) out[field] = roundRadius(clampTo(range, n));
  }
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : typeof v === 'string' ? parseBool(v) : undefined);
  const onePN = bool(get(fromQuery ? 'pn' : 'onePN'));
  const jet = bool(get('jet'));
  if (onePN !== undefined) out.onePN = onePN;
  if (jet !== undefined) out.jet = jet;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function nbodyConfig(s: PermalinkState): PresetConfig {
  const base = nbodyPresetById(s.preset ?? DEFAULT_NBODY_PRESET_ID) ?? nbodyPresetById(DEFAULT_NBODY_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...nbodyPresetToConfig(base) };
  const view = oneOf(NBODY_VIEWS, s.view);
  if (view && view !== base.params.view) c.view = view;
  if (s.system) c.system = s.system;
  // プリセットのカメラは元のシーン（と 3 体の配置）専用
  if (c.view !== base.params.view || c.system !== base.params.system) {
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
  }
  for (const { field } of NBODY_NUMBERS) {
    const v = s[field];
    if (v !== undefined) c[field] = v;
  }
  if (s.integrator) c.integrator = s.integrator;
  if (s.onePN !== undefined) c.onePN = s.onePN;
  if (s.jet !== undefined) c.jet = s.jet;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

// ───────────────────────────── supernova-lab ─────────────────────────────

/** 値の集まり（クエリ or telemetry().state）から supernova-lab の状態を検証して取り出す */
function supernovaState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'supernova-lab' };
  const preset = oneOf(SUPERNOVA_PRESET_IDS, get('preset'));
  const view = oneOf(SUPERNOVA_VIEWS, get('view'));
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  const raw = get(fromQuery ? 'sheet' : 'sheetDistanceLy');
  if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) out.sheetDistanceLy = roundRadius(clampTo(SHEET_DISTANCE_RANGE, n));
  }
  const rawAuto = get(fromQuery ? 'auto' : 'autoTimeScale');
  const auto = typeof rawAuto === 'boolean' ? rawAuto : typeof rawAuto === 'string' ? parseBool(rawAuto) : undefined;
  if (auto !== undefined) out.autoTimeScale = auto;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function supernovaConfig(s: PermalinkState): PresetConfig {
  const base = supernovaPresetById(s.preset ?? DEFAULT_SUPERNOVA_PRESET_ID) ?? supernovaPresetById(DEFAULT_SUPERNOVA_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...supernovaPresetToConfig(base) };
  const view = oneOf(SUPERNOVA_VIEWS, s.view);
  if (view && view !== base.params.view) {
    c.view = view;
    // プリセットのカメラは元のシーン専用
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
  }
  if (s.sheetDistanceLy !== undefined) c.sheetDistanceLy = s.sheetDistanceLy;
  if (s.autoTimeScale !== undefined) c.autoTimeScale = s.autoTimeScale;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

// ───────────────────────────── stellar-evolution ─────────────────────────────

/** 値の集まり（クエリ or telemetry().state）から stellar-evolution の状態を検証して取り出す */
function stellarState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'stellar-evolution' };
  const preset = oneOf(STELLAR_PRESET_IDS, get('preset'));
  if (preset) out.preset = preset;
  const rawMass = get(fromQuery ? 'm' : 'initialMassSolar');
  const mass = rawMass === null || rawMass === undefined || String(rawMass).trim() === '' ? Number.NaN : Number(rawMass);
  if (TRACK_MASSES.includes(mass)) out.initialMassSolar = mass;
  const scale = oneOf(SCALE_MODES, get('scale'));
  if (scale) out.scale = scale;
  const rawTp = get(fromQuery ? 'tp' : 'testPlanetAU');
  if (rawTp !== null && rawTp !== undefined && String(rawTp).trim() !== '') {
    const n = Number(rawTp);
    if (Number.isFinite(n)) out.testPlanetAU = roundRadius(clampStellar(TEST_PLANET_RANGE, n));
  }
  const rawAuto = get(fromQuery ? 'auto' : 'autoTimeScale');
  const auto = typeof rawAuto === 'boolean' ? rawAuto : typeof rawAuto === 'string' ? parseBool(rawAuto) : undefined;
  if (auto !== undefined) out.autoTimeScale = auto;
  const band = oneOf(BANDS, get('band'));
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (band) out.band = band;
  if (tm) out.tm = tm;
  return out;
}

function stellarConfig(s: PermalinkState): PresetConfig {
  const base = stellarPresetById(s.preset ?? DEFAULT_STELLAR_PRESET_ID) ?? stellarPresetById(DEFAULT_STELLAR_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...stellarPresetToConfig(base) };
  if (s.initialMassSolar !== undefined && s.initialMassSolar !== base.params.initialMassSolar) {
    c.initialMassSolar = s.initialMassSolar;
    // プリセットのカメラと開始マーカーは元の質量専用
    delete c.cameraDistance;
    delete c.elevationDeg;
    delete c.yawDeg;
    delete c.startMarker;
  }
  if (s.scale) c.scale = s.scale;
  if (s.testPlanetAU !== undefined) c.testPlanetAU = s.testPlanetAU;
  if (s.autoTimeScale !== undefined) c.autoTimeScale = s.autoTimeScale;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

// ───────────────────────────── sandbox ─────────────────────────────

/**
 * sandbox：プリセットのままなら preset、編集したら scene（シーンの符号。読めるものだけ）。置く面・見やすくも共有する。
 * fromState では scene を持つのは preset が空のときだけ（プリセットのままの共有は短い URL にする）
 */
function sandboxState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'sandbox' };
  const p = oneOf(SANDBOX_PRESET_IDS, get('preset'));
  if (p) out.preset = p;
  const scene = get(fromQuery ? 'scene' : 'sceneCode');
  if (typeof scene === 'string' && (fromQuery || !p) && decodeSceneCode(scene)) out.scene = scene;
  const plane = oneOf(PLACE_PLANES, get('plane'));
  if (plane) out.plane = plane;
  const ex = fromQuery ? parseBool(get('ex') as string | null) : get('exaggerate');
  if (typeof ex === 'boolean') out.exaggerate = ex;
  return out;
}

// ───────────────────────────── wormhole-lab ─────────────────────────────

const WORMHOLE_NUMBERS = [
  { field: 'dnegA', query: 'a', range: DNEG_A_RANGE },
  { field: 'dnegM', query: 'mw', range: DNEG_M_RANGE },
  { field: 'cameraEll', query: 'l', range: null },
  { field: 'beta', query: 'beta', range: BETA_RANGE },
  { field: 'tripYears', query: 'trip', range: TRIP_RANGE },
  { field: 'separationLy', query: 'sep', range: SEPARATION_RANGE },
] as const;

/** 値の集まり（クエリ or telemetry().state）から wormhole-lab の状態を検証して取り出す */
function wormholeState(get: (key: string) => unknown, fromQuery: boolean): PermalinkState {
  const out: PermalinkState = { exp: 'wormhole-lab' };
  const preset = oneOf(WORMHOLE_PRESET_IDS, get('preset'));
  const view = oneOf(WORMHOLE_VIEWS, get('view'));
  const shape = oneOf(WORMHOLE_SHAPES, get('shape'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (shape) out.shape = shape;
  for (const { field, query, range } of WORMHOLE_NUMBERS) {
    const raw = get(fromQuery ? query : field);
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    out[field] = roundRadius(range ? clampWormhole(range, n) : clampSignedEll(n));
  }
  const rawGrid = get('grid');
  const grid = typeof rawGrid === 'boolean' ? rawGrid : typeof rawGrid === 'string' ? parseBool(rawGrid) : undefined;
  if (grid !== undefined) out.grid = grid;
  const tm = oneOf(TONE_MAPS, get(fromQuery ? 'tm' : 'toneMapping'));
  if (tm) out.tm = tm;
  return out;
}

function wormholeConfig(s: PermalinkState): PresetConfig {
  const base = wormholePresetById(s.preset ?? DEFAULT_WORMHOLE_PRESET_ID) ?? wormholePresetById(DEFAULT_WORMHOLE_PRESET_ID)!;
  const c: Record<string, string | number | boolean> = { ...wormholePresetToConfig(base) };
  const view = oneOf(WORMHOLE_VIEWS, s.view);
  if (view) c.view = view;
  if (s.shape) c.shape = s.shape;
  for (const { field } of WORMHOLE_NUMBERS) {
    const v = s[field];
    if (v !== undefined) c[field] = v;
  }
  if (s.grid !== undefined) c.grid = s.grid;
  if (s.tm) c.toneMapping = s.tm;
  return c;
}

/** 状態 → クエリ文字列（'?exp=…'）。キーの順序は固定。 */
export function encodePermalink(s: PermalinkState): string {
  const parts: [string, string][] = [['exp', s.exp]];
  if (s.exp === 'bh-showcase') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.mass) parts.push(['mass', s.mass]);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
    if (s.r0 !== undefined && Number.isFinite(s.r0)) parts.push(['r0', String(roundRadius(s.r0))]);
    if (s.disk !== undefined) parts.push(['disk', s.disk ? '1' : '0']);
    if (s.grid !== undefined) parts.push(['grid', s.grid ? '1' : '0']);
  } else if (s.exp === 'kerr-bh') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.obs) parts.push(['obs', s.obs]);
    for (const k of ['chi', 'tilt', 'r'] as const) {
      const v = s[k];
      if (v !== undefined && Number.isFinite(v)) parts.push([k, String(roundRadius(v))]);
    }
    if (s.jet !== undefined) parts.push(['jet', s.jet ? '1' : '0']);
    if (s.disk !== undefined) parts.push(['disk', s.disk ? '1' : '0']);
    if (s.mass) parts.push(['mass', s.mass]);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'sun-showcase') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.probe !== undefined && Number.isFinite(s.probe)) parts.push(['probe', String(roundRadius(s.probe))]);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
    if (s.spots !== undefined) parts.push(['spots', s.spots ? '1' : '0']);
    if (s.corona !== undefined) parts.push(['corona', s.corona ? '1' : '0']);
  } else if (s.exp === 'compact-objects') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    for (const { field, query } of COMPACT_NUMBERS) {
      const v = s[field];
      if (v !== undefined && Number.isFinite(v)) parts.push([query, String(roundRadius(v))]);
    }
    if (s.grid !== undefined) parts.push(['grid', s.grid ? '1' : '0']);
    if (s.earth !== undefined) parts.push(['earth', s.earth ? '1' : '0']);
    if (s.ring !== undefined) parts.push(['ring', s.ring ? '1' : '0']);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'comet-showcase') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    for (const { field, query } of COMET_NUMBERS) {
      const v = s[field];
      if (v !== undefined && Number.isFinite(v)) parts.push([query, String(roundRadius(v))]);
    }
    if (s.rocheGuide !== undefined) parts.push(['roche', s.rocheGuide ? '1' : '0']);
    if (s.autoTimeScale !== undefined) parts.push(['auto', s.autoTimeScale ? '1' : '0']);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'nbody-lab') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.integrator) parts.push(['integ', s.integrator]);
    if (s.system) parts.push(['sys', s.system]);
    for (const { field, query } of NBODY_NUMBERS) {
      const v = s[field];
      if (v !== undefined && Number.isFinite(v)) parts.push([query, String(roundRadius(v))]);
    }
    if (s.onePN !== undefined) parts.push(['pn', s.onePN ? '1' : '0']);
    if (s.jet !== undefined) parts.push(['jet', s.jet ? '1' : '0']);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'stellar-evolution') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.initialMassSolar !== undefined) parts.push(['m', String(s.initialMassSolar)]);
    if (s.scale) parts.push(['scale', s.scale]);
    if (s.testPlanetAU !== undefined && Number.isFinite(s.testPlanetAU)) parts.push(['tp', String(roundRadius(s.testPlanetAU))]);
    if (s.autoTimeScale !== undefined) parts.push(['auto', s.autoTimeScale ? '1' : '0']);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'wormhole-lab') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.shape) parts.push(['shape', s.shape]);
    for (const { field, query } of WORMHOLE_NUMBERS) {
      const v = s[field];
      if (v !== undefined && Number.isFinite(v)) parts.push([query, String(roundRadius(v))]);
    }
    if (s.grid !== undefined) parts.push(['grid', s.grid ? '1' : '0']);
    if (s.tm) parts.push(['tm', s.tm]);
  } else if (s.exp === 'sandbox') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.scene) parts.push(['scene', s.scene]);
    if (s.plane) parts.push(['plane', s.plane]);
    if (s.exaggerate !== undefined) parts.push(['ex', s.exaggerate ? '1' : '0']);
  } else if (s.exp === 'supernova-lab') {
    if (s.preset) parts.push(['preset', s.preset]);
    if (s.view) parts.push(['view', s.view]);
    if (s.sheetDistanceLy !== undefined && Number.isFinite(s.sheetDistanceLy)) {
      parts.push(['sheet', String(roundRadius(s.sheetDistanceLy))]);
    }
    if (s.autoTimeScale !== undefined) parts.push(['auto', s.autoTimeScale ? '1' : '0']);
    if (s.band) parts.push(['band', s.band]);
    if (s.tm) parts.push(['tm', s.tm]);
  }
  return `?${parts.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/**
 * クエリがこれより長い共有 URL は、パラメータを # の後ろ（フラグメント）に置く。フラグメントはサーバーへ送られないので、
 * 要求の行・ヘッダーの長さの上限（Node の既定 16 KB、多くのサーバーで 8 KB）に当たらない（天体の多いシーン、ADR 0042）
 */
export const SHARE_QUERY_MAX = 6000;

/** 共有用の絶対 URL（base は origin + pathname） */
export function buildShareUrl(base: string, s: PermalinkState): string {
  const q = encodePermalink(s);
  return q.length > SHARE_QUERY_MAX ? `${base}#${q.slice(1)}` : `${base}${q}`;
}

/** 起動時に読むパラメータ：クエリ、なければフラグメント（#exp=… の形） */
export function launchSearch(search: string, hash: string): string {
  if (search && search !== '?') return search;
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  return /^exp=/.test(h) ? `?${h}` : '';
}

/** クエリ文字列 → 状態（不正値は捨てる。例外を投げない） */
export function decodePermalink(search: string): PermalinkState {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return { exp: 'bh-showcase' };
  }
  const exp = oneOf(PERMALINK_EXPERIMENTS, params.get('exp')) ?? 'bh-showcase';
  const out: PermalinkState = { exp };
  if (exp === 'kerr-bh') return decodeKerr(params);
  if (exp === 'sun-showcase') return decodeSun(params);
  if (exp === 'compact-objects') return compactState((k) => params.get(k), true);
  if (exp === 'comet-showcase') return cometState((k) => params.get(k), true);
  if (exp === 'nbody-lab') return nbodyState((k) => params.get(k), true);
  if (exp === 'supernova-lab') return supernovaState((k) => params.get(k), true);
  if (exp === 'stellar-evolution') return stellarState((k) => params.get(k), true);
  if (exp === 'wormhole-lab') return wormholeState((k) => params.get(k), true);
  if (exp === 'sandbox') return sandboxState((k) => params.get(k), true);
  if (exp !== 'bh-showcase') return out;

  const preset = oneOf(PRESET_IDS, params.get('preset'));
  const view = oneOf(VIEWS, params.get('view'));
  const mass = oneOf(MASSES, params.get('mass'));
  const band = oneOf(BANDS, params.get('band'));
  const tm = oneOf(TONE_MAPS, params.get('tm'));
  const disk = parseBool(params.get('disk'));
  const grid = parseBool(params.get('grid'));
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (mass) out.mass = mass;
  if (band) out.band = band;
  if (tm) out.tm = tm;

  const r0Raw = params.get('r0');
  if (r0Raw !== null && r0Raw.trim() !== '') {
    const r0 = Number(r0Raw);
    const effectiveView = view ?? (preset ? presetById(preset)?.params.view : undefined);
    if (Number.isFinite(r0) && effectiveView && startRadiusRange(effectiveView)) {
      out.r0 = roundRadius(clampStartRadius(effectiveView, r0));
    }
  }
  if (disk !== undefined) out.disk = disk;
  if (grid !== undefined) out.grid = grid;
  return out;
}

/**
 * パーマリンク → 実験の setup に渡す PresetConfig。
 * JSON プリセット（指定なしは既定プリセット）を土台に、明示パラメータで上書きする。phase0-spike は undefined（実験側の既定）。
 */
export function permalinkToPresetConfig(s: PermalinkState): PresetConfig | undefined {
  if (s.exp === 'kerr-bh') return kerrConfig(s);
  if (s.exp === 'sun-showcase') return sunConfig(s);
  if (s.exp === 'compact-objects') return compactConfig(s);
  if (s.exp === 'comet-showcase') return cometConfig(s);
  if (s.exp === 'nbody-lab') return nbodyConfig(s);
  if (s.exp === 'supernova-lab') return supernovaConfig(s);
  if (s.exp === 'stellar-evolution') return stellarConfig(s);
  if (s.exp === 'wormhole-lab') return wormholeConfig(s);
  if (s.exp === 'sandbox') {
    const c: Record<string, string | number | boolean> = { preset: s.preset ?? DEFAULT_SANDBOX_PRESET_ID };
    if (s.scene) c.scene = s.scene;
    if (s.plane) c.plane = s.plane;
    if (s.exaggerate !== undefined) c.exaggerate = s.exaggerate;
    return c;
  }
  if (s.exp !== 'bh-showcase') return undefined;
  const base = presetById(s.preset ?? DEFAULT_PRESET_ID) ?? presetById(DEFAULT_PRESET_ID);
  const c: Record<string, string | number | boolean> = base ? { ...presetToConfig(base) } : {};
  if (s.view) c.view = s.view;
  if (s.mass) c.mass = s.mass;
  if (s.band) c.band = s.band;
  if (s.tm) c.toneMapping = s.tm;
  if (s.disk !== undefined) c.disk = s.disk;
  if (s.grid !== undefined) c.showGrid = s.grid;
  const view = oneOf(VIEWS, c.view);
  const range = view ? startRadiusRange(view) : null;
  if (view && range) {
    const r = s.r0 ?? (typeof c.startRadius === 'number' ? c.startRadius : range.default);
    c.startRadius = clampStartRadius(view, r);
  } else {
    delete c.startRadius;
  }
  return c;
}

/** 実験が telemetry().state に出している状態から、共有用のパーマリンク状態を作る */
export function permalinkFromState(exp: PermalinkExperiment, state: Record<string, TelemetryValue>): PermalinkState {
  if (exp === 'kerr-bh') return kerrFromState(state);
  if (exp === 'sun-showcase') return sunFromState(state);
  if (exp === 'compact-objects') return compactState((k) => state[k], false);
  if (exp === 'comet-showcase') return cometState((k) => state[k], false);
  if (exp === 'nbody-lab') return nbodyState((k) => state[k], false);
  if (exp === 'supernova-lab') return supernovaState((k) => state[k], false);
  if (exp === 'stellar-evolution') return stellarState((k) => state[k], false);
  if (exp === 'wormhole-lab') return wormholeState((k) => state[k], false);
  if (exp === 'sandbox') return sandboxState((k) => state[k], false);
  if (exp !== 'bh-showcase') return { exp };
  const out: PermalinkState = { exp };
  const preset = oneOf(PRESET_IDS, state.preset);
  const view = oneOf(VIEWS, state.view);
  const mass = oneOf(MASSES, state.mass);
  const band = oneOf(BANDS, state.band);
  const tm = oneOf(TONE_MAPS, state.toneMapping);
  if (preset) out.preset = preset;
  if (view) out.view = view;
  if (mass) out.mass = mass;
  if (band) out.band = band;
  if (tm) out.tm = tm;
  if (view && startRadiusRange(view) && typeof state.startRadius === 'number' && Number.isFinite(state.startRadius)) {
    out.r0 = roundRadius(clampStartRadius(view, state.startRadius));
  }
  if (typeof state.disk === 'boolean') out.disk = state.disk;
  if (typeof state.showGrid === 'boolean') out.grid = state.showGrid;
  return out;
}
