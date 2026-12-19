/**
 * 軌道のデータで動く天体（ADR 0042）。three.js 非依存。
 *
 * 公転の速い小さな天体（惑星の衛星・人工衛星）や、エンジンで軌道を変える探査機は、N 体の積分に入れると刻みが細かくなる・
 * 実際の軌跡にならない。そこでこれらは積分せず、日時から位置と速度を決めて書き込む（ほかの天体に重力を及ぼさない）[APPROXIMATION]。
 *
 * 種類：
 * - kepler：親の天体のまわりの歳差する楕円（JPL の衛星の平均軌道要素の形）。基準面の極（赤道 J2000 の赤経・赤緯）と、
 *   基準面の ICRF の赤道との昇交点から測った Ω・ω・M。Ω と ω は一定の速さで回る。
 * - table：親の天体に対する位置・速度の表（黄道 J2000、km・km/s、等間隔）を 3 次エルミート補間（JPL Horizons の値）。
 * - trip：宇宙船の往復（ADR 0102）。親（地球）の静止系で、赤経・赤緯の向きへ固有加速度一定で行って帰る（physics/relativisticTrip.ts）。
 *   キー "trip:<距離 [光年]>:<固有加速度 [g]>:<最高の速さ β>:<赤経 [deg]>:<赤緯 [deg]>" から作る（データの登録は要らない）。
 *   出発はシーンの時刻 0（World が launchMs を決める）。
 *
 * 出力は sandbox の座標（(X, Z, −Y)、R☉ と R☉/t₀）で、親の天体に対する値。
 */
import { EARTH_RADIUS, KM, R_SUN_M, T0_SECONDS } from './units';
import type { Vec3 } from './scene';
import { C_SI, G0, LIGHT_YEAR_M, planTrip, raDecToUnit, tripState, type TripPlan } from '../physics/relativisticTrip';

/** 2000-01-01 12:00 TT（J2000.0）の UTC の ms（TT − UTC = 64.184 s） */
export const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0) - 64184;
const DAY_MS = 86400000;
const D = Math.PI / 180;
/** 黄道傾斜（J2000、IAU 2006） */
const OBLIQUITY_J2000 = 23.4392911 * D;

export interface KeplerRail {
  kind: 'kepler';
  /** 基準面の極（赤道 J2000）[deg] */
  poleRaDeg: number;
  poleDecDeg: number;
  /** 長半径 [km]・離心率・傾斜・昇交点・近点引数・平均近点角（元期）[deg]、元期 [ms UTC] */
  aKm: number;
  e: number;
  iDeg: number;
  nodeDeg: number;
  periDeg: number;
  meanAnomalyDeg: number;
  epochMs: number;
  /** 平均運動 [deg/day]、昇交点と近点引数の回る速さ [deg/day] */
  nDegPerDay: number;
  nodeRateDegPerDay: number;
  periRateDegPerDay: number;
  /**
   * 平均近点角の補正 δM [deg]（等間隔の点を線形補間、範囲の外は端の値）。平均要素では表せない共鳴の秤動（ミマスとテチス）や
   * 太陽の摂動・平均要素の位相のずれを、JPL Horizons の位置に合わせて足す（scripts/buildSatellites.ts）。
   */
  phase?: { t0Ms: number; stepMs: number; deg: readonly number[] };
  /** 使える日時の範囲 [ms UTC]（人工衛星：軌道の更新・大気の抵抗で外れる。外では railInRange が false） */
  validFromMs?: number;
  validToMs?: number;
}

export interface TableRail {
  kind: 'table';
  /** 最初の点の日時 [ms UTC] と間隔 [ms] */
  t0Ms: number;
  stepMs: number;
  /** 1 点 6 個（x, y, z [km], vx, vy, vz [km/s]、黄道 J2000 の標準の向き） */
  data: readonly number[];
}

/**
 * 間隔の揃わない位置・速度の表（探査機：巡航は粗く、惑星の近くは細かい）。t は日時 [ms UTC] の昇順、data は 1 点 6 個
 * （x, y, z [km], vx, vy, vz [km/s]、黄道 J2000 の標準の向き、親に対して）
 */
export interface TrackRail {
  kind: 'track';
  t: readonly number[];
  data: readonly number[];
}

/** 宇宙船の往復（ADR 0102）。dir は目的地の向き（sandbox の座標の単位ベクトル） */
export interface TripRail {
  kind: 'trip';
  plan: TripPlan;
  dir: Vec3;
  /** 出発の日時 [ms UTC] */
  launchMs: number;
  /** キーの値（表示用）：赤経・赤緯 [deg] */
  raDeg: number;
  decDeg: number;
}

export type RailSource = KeplerRail | TableRail | TrackRail | TripRail;

/** 2 点の 3 次エルミート補間（s ∈ [0, 1]、h は区間の長さ [s]） */
function hermite(d: readonly number[], p0: number, p1: number, s: number, h: number): { pos: Vec3; vel: Vec3 } {
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
  const h10 = s ** 3 - 2 * s ** 2 + s;
  const h01 = -2 * s ** 3 + 3 * s ** 2;
  const h11 = s ** 3 - s ** 2;
  const g00 = (6 * s ** 2 - 6 * s) / h;
  const g10 = 3 * s ** 2 - 4 * s + 1;
  const g01 = (-6 * s ** 2 + 6 * s) / h;
  const g11 = 3 * s ** 2 - 2 * s;
  const pos: Vec3 = [0, 0, 0];
  const vel: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const x0 = d[p0 + c];
    const x1 = d[p1 + c];
    const v0 = d[p0 + 3 + c];
    const v1 = d[p1 + 3 + c];
    pos[c] = h00 * x0 + h10 * h * v0 + h01 * x1 + h11 * h * v1;
    vel[c] = g00 * x0 + g10 * v0 + g01 * x1 + g11 * v1;
  }
  return { pos, vel };
}

/** track の位置・速度（黄道 J2000、km・km/s）。範囲の外は null */
export function trackStateEcl(r: TrackRail, dateMs: number): { pos: Vec3; vel: Vec3 } | null {
  const t = r.t;
  const n = t.length;
  if (n < 2 || !(dateMs >= t[0]) || dateMs > t[n - 1]) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= dateMs) lo = mid;
    else hi = mid;
  }
  const h = (t[hi] - t[lo]) / 1000;
  return hermite(r.data, lo * 6, hi * 6, (dateMs - t[lo]) / (t[hi] - t[lo]), h);
}

export interface RailState {
  pos: Vec3;
  vel: Vec3;
}

/** 黄道 J2000（標準）→ sandbox */
const eclToSandbox = (v: readonly number[], k: number): Vec3 => [v[0] * k, v[2] * k, -v[1] * k];
/** 赤道 J2000 → 黄道 J2000（標準） */
function eqToEcl(v: readonly number[]): Vec3 {
  const c = Math.cos(OBLIQUITY_J2000);
  const s = Math.sin(OBLIQUITY_J2000);
  return [v[0], c * v[1] + s * v[2], -s * v[1] + c * v[2]];
}

const POS_K = KM;
const VEL_K = KM * T0_SECONDS;

/** ケプラー方程式 M = E − e sin E（楕円） */
function eccentricAnomaly(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 30; k++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-14) break;
  }
  return E;
}

/** 平均近点角の補正 δM [deg] */
export function phaseCorrection(r: KeplerRail, dateMs: number): number {
  const p = r.phase;
  if (!p || p.deg.length === 0) return 0;
  const u = (dateMs - p.t0Ms) / p.stepMs;
  const last = p.deg.length - 1;
  if (!(u > 0)) return p.deg[0];
  if (u >= last) return p.deg[last];
  const k = Math.floor(u);
  return p.deg[k] + (p.deg[k + 1] - p.deg[k]) * (u - k);
}

/** kepler の天体の位置・速度（赤道 J2000、km・km/s、親に対して） */
export function keplerStateEq(r: KeplerRail, dateMs: number): { pos: Vec3; vel: Vec3 } {
  const t = (dateMs - r.epochMs) / DAY_MS;
  const n = r.nDegPerDay * D;
  const M = ((r.meanAnomalyDeg + phaseCorrection(r, dateMs)) * D + n * t) % (2 * Math.PI);
  const node = (r.nodeDeg + r.nodeRateDegPerDay * t) * D;
  const peri = (r.periDeg + r.periRateDegPerDay * t) * D;
  const inc = r.iDeg * D;
  const e = r.e;
  const a = r.aKm;
  const E = eccentricAnomaly(M, e);
  const cE = Math.cos(E);
  const sE = Math.sin(E);
  const b = a * Math.sqrt(1 - e * e);
  // 近点の向き P・半通径の向き Q の座標（軌道面）
  const xp = a * (cE - e);
  const yp = b * sE;
  const nRad = n / 86400;
  const Edot = nRad / (1 - e * cE);
  const vxp = -a * sE * Edot;
  const vyp = b * cE * Edot;
  // 軌道面 → 基準面（x = 基準面の昇交点、z = 基準面の極）：Rz(Ω) Rx(i) Rz(ω)
  const rot = (x: number, y: number): Vec3 => {
    const cw = Math.cos(peri);
    const sw = Math.sin(peri);
    const x1 = cw * x - sw * y;
    const y1 = sw * x + cw * y;
    const ci = Math.cos(inc);
    const si = Math.sin(inc);
    const y2 = ci * y1;
    const z2 = si * y1;
    const cn = Math.cos(node);
    const sn = Math.sin(node);
    return [cn * x1 - sn * y2, sn * x1 + cn * y2, z2];
  };
  const pr = rot(xp, yp);
  const vr = rot(vxp, vyp);
  // 基準面 → 赤道 J2000：x = Q（ẑ × N、基準面の ICRF の赤道との昇交点）、y = N × Q、z = N
  const ra = r.poleRaDeg * D;
  const dec = r.poleDecDeg * D;
  const N: Vec3 = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  let Q: Vec3 = [-N[1], N[0], 0];
  const ql = Math.hypot(Q[0], Q[1]);
  Q = ql > 1e-12 ? [Q[0] / ql, Q[1] / ql, 0] : [1, 0, 0];
  const Y: Vec3 = [N[1] * Q[2] - N[2] * Q[1], N[2] * Q[0] - N[0] * Q[2], N[0] * Q[1] - N[1] * Q[0]];
  const toEq = (v: Vec3): Vec3 => [v[0] * Q[0] + v[1] * Y[0] + v[2] * N[0], v[0] * Q[1] + v[1] * Y[1] + v[2] * N[1], v[0] * Q[2] + v[1] * Y[2] + v[2] * N[2]];
  return { pos: toEq(pr), vel: toEq(vr) };
}

/** 表の範囲（ms UTC）。範囲の外では null（その天体はまだない・もうない） */
export function tableSpan(r: TableRail): { start: number; end: number } {
  return { start: r.t0Ms, end: r.t0Ms + (r.data.length / 6 - 1) * r.stepMs };
}

/** table の天体の位置・速度（黄道 J2000 の標準の向き、km・km/s）。3 次エルミート補間 */
export function tableStateEcl(r: TableRail, dateMs: number): { pos: Vec3; vel: Vec3 } | null {
  const n = r.data.length / 6;
  const u = (dateMs - r.t0Ms) / r.stepMs;
  if (!(u >= 0) || u > n - 1) return null;
  const k = Math.min(Math.floor(u), n - 2);
  const s = u - k;
  const h = r.stepMs / 1000;
  const d = r.data;
  const p0 = k * 6;
  const p1 = p0 + 6;
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
  const h10 = s ** 3 - 2 * s ** 2 + s;
  const h01 = -2 * s ** 3 + 3 * s ** 2;
  const h11 = s ** 3 - s ** 2;
  const g00 = (6 * s ** 2 - 6 * s) / h;
  const g10 = 3 * s ** 2 - 4 * s + 1;
  const g01 = (-6 * s ** 2 + 6 * s) / h;
  const g11 = 3 * s ** 2 - 2 * s;
  const pos: Vec3 = [0, 0, 0];
  const vel: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const x0 = d[p0 + c];
    const x1 = d[p1 + c];
    const v0 = d[p0 + 3 + c];
    const v1 = d[p1 + 3 + c];
    pos[c] = h00 * x0 + h10 * h * v0 + h01 * x1 + h11 * h * v1;
    vel[c] = g00 * x0 + g10 * v0 + g01 * x1 + g11 * v1;
  }
  return { pos, vel };
}

// ── 宇宙船の往復（ADR 0102） ──

/** 出発・帰着の位置：親（地球）の中心から目的地の向きへ地球の半径の 2 倍（地表の内側で接触にならないよう）[APPROXIMATION] */
export const TRIP_LAUNCH_OFFSET = 2 * EARTH_RADIUS;
/** キーの値の範囲：距離 [光年]・固有加速度 [g]・最高の速さ β */
export const TRIP_RANGES = { distanceLy: { min: 0.001, max: 1e6 }, accelG: { min: 0.01, max: 100 }, betaMax: { min: 0.01, max: 1 } } as const;
const TRIP_KEY_RE = /^trip:([0-9.e+-]+):([0-9.e+-]+):([0-9.e+-]+):([0-9.e+-]+):([0-9.e+-]+)$/;

export interface TripKeyParams {
  distanceLy: number;
  accelG: number;
  betaMax: number;
  raDeg: number;
  decDeg: number;
}

/** 往復のキーを読む（形が違う・範囲の外は null） */
export function parseTripKey(key: string): TripKeyParams | null {
  const m = TRIP_KEY_RE.exec(key);
  if (!m) return null;
  const [distanceLy, accelG, betaMax, raDeg, decDeg] = m.slice(1).map(Number);
  if (![distanceLy, accelG, betaMax, raDeg, decDeg].every(Number.isFinite)) return null;
  const R = TRIP_RANGES;
  if (distanceLy < R.distanceLy.min || distanceLy > R.distanceLy.max) return null;
  if (accelG < R.accelG.min || accelG > R.accelG.max) return null;
  if (betaMax < R.betaMax.min || betaMax > R.betaMax.max) return null;
  if (raDeg < 0 || raDeg > 360 || decDeg < -90 || decDeg > 90) return null;
  return { distanceLy, accelG, betaMax, raDeg, decDeg };
}

/** 往復のキーを作る（数字は短く。キーの長さの上限 48 文字に収める） */
export function tripKey(p: TripKeyParams): string {
  const f = (v: number, d: number) => String(Number(v.toFixed(d)));
  return `trip:${f(p.distanceLy, 4)}:${f(p.accelG, 3)}:${f(p.betaMax, 6)}:${f(p.raDeg, 3)}:${f(p.decDeg, 3)}`;
}

export function isTripKey(key: string): boolean {
  return key.startsWith('trip:');
}

/** キーと出発の日時から往復の軌道を作る */
export function tripRailFromKey(key: string, launchMs: number): TripRail | null {
  const p = parseTripKey(key);
  if (!p) return null;
  const plan = planTrip({ distanceM: p.distanceLy * LIGHT_YEAR_M, accel: p.accelG * G0, betaMax: p.betaMax });
  return { kind: 'trip', plan, dir: eclToSandbox(eqToEcl(raDecToUnit(p.raDeg, p.decDeg)), 1), launchMs, raDeg: p.raDeg, decDeg: p.decDeg };
}

/** 往復の位置・速度（親に対して、sandbox の座標） */
function tripRailState(r: TripRail, dateMs: number): RailState {
  const st = tripState(r.plan, (dateMs - r.launchMs) / 1000);
  const x = TRIP_LAUNCH_OFFSET + st.x / R_SUN_M;
  const v = (st.beta * C_SI * T0_SECONDS) / R_SUN_M;
  return { pos: [r.dir[0] * x, r.dir[1] * x, r.dir[2] * x], vel: [r.dir[0] * v, r.dir[1] * v, r.dir[2] * v] };
}

/** 親に対する位置・速度（sandbox の座標）。その日時に天体がなければ null */
export function railState(r: RailSource, dateMs: number): RailState | null {
  if (r.kind === 'trip') return tripRailState(r, dateMs);
  if (r.kind === 'kepler') {
    const s = keplerStateEq(r, dateMs);
    return { pos: eclToSandbox(eqToEcl(s.pos), POS_K), vel: eclToSandbox(eqToEcl(s.vel), VEL_K) };
  }
  const s = r.kind === 'track' ? trackStateEcl(r, dateMs) : tableStateEcl(r, dateMs);
  return s ? { pos: eclToSandbox(s.pos, POS_K), vel: eclToSandbox(s.vel, VEL_K) } : null;
}

// ── データの置き場（キー → 軌道のデータ）。データ（衛星・探査機の表）は大きいので、使うときに読み込んで登録する ──

const SOURCES = new Map<string, RailSource>();

/** キーの形（シーンに書く）：英小文字・数字・: - _ . */
export const RAIL_KEY_RE = /^[a-z0-9:._-]{1,48}$/;

export function registerRailSource(key: string, src: RailSource): void {
  SOURCES.set(key, src);
}

export function railSource(key: string): RailSource | undefined {
  return SOURCES.get(key);
}

/** 日時がデータの範囲の中か（kepler・trip はいつでも中。table は表の範囲） */
export function railInRange(r: RailSource, dateMs: number): boolean {
  if (r.kind === 'trip') return true;
  if (r.kind === 'kepler') return !(dateMs < (r.validFromMs ?? -Infinity)) && !(dateMs > (r.validToMs ?? Infinity));
  if (r.kind === 'track') return dateMs >= r.t[0] && dateMs <= r.t[r.t.length - 1];
  const sp = tableSpan(r);
  return dateMs >= sp.start && dateMs <= sp.end;
}

/** 範囲の外は端の値に留める（探査機の打ち上げ前・データの終わりの後。表示側は railInRange で隠す） */
export function railStateClamped(r: RailSource, dateMs: number): RailState {
  if (r.kind === 'kepler' || r.kind === 'trip') return railState(r, dateMs)!;
  if (r.kind === 'track') return railState(r, Math.max(r.t[0], Math.min(r.t[r.t.length - 1], dateMs)))!;
  const sp = tableSpan(r);
  return railState(r, Math.max(sp.start, Math.min(sp.end, dateMs)))!;
}
