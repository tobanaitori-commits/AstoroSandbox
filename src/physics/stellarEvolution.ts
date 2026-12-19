/**
 * 恒星進化トラックと惑星の運命（SPEC §11 Milestone 4B）。
 *
 * 単位系：質量 M☉、光度 L☉、半径 R☉、有効温度 K、年齢 年（ZAMS = 0）、軌道長半径 AU。
 * 太陽の値は IAU 2015 Resolution B3 の公称値（L☉ = 3.828×10²⁶ W, R☉ = 6.957×10⁸ m, T_eff☉ = 5772 K）。
 *
 * 出典：
 *   - 進化トラック：MIST v1.2（Choi et al. 2016, ApJ 823, 102; Dotter 2016, ApJS 222, 8）を参考に丸めた代表値。
 *     データは src/data/stellarTracks.json。点の間は年齢について線形補間（logL, logT_eff, 質量）[APPROXIMATION]
 *   - AGB の後（中心星が熱くなり、核燃焼が止まって暗くなる）の時間：Miller Bertolami (2016) A&A 588, A25 の
 *     Table 3（τ_tr・τ_cross）と本文（低質量は明るさが 2 桁落ちるのに 100 kyr 超）[APPROXIMATION]（ADR 0085）
 *   - 半径：シュテファン＝ボルツマンの法則 L = 4πR²σT⁴ → R/R☉ = √(L/L☉) / (T/T☉)²（SPEC §8.1：R は保持せず導出）
 *   - 初期–最終質量関係：Cummings et al. (2018) ApJ 866, 21（MIST に基づく区分線形）
 *   - 質量放出による軌道の広がり：断熱（ゆっくりした等方的な質量放出）で a·M = 一定（Jeans 1924; Hadjidemetriou 1963）
 *   - 平衡温度：T_eq = T_eff √(R★ / 2a) (1 − A)^(1/4)（自転が速く熱が全球に行き渡る惑星）
 *   - 瞬間的な質量放出（超新星）：円軌道は残る質量が元の半分以下なら束縛を失う（Blaauw 1961, BAN 15, 265; Hills 1983）
 *   - 光の曲がり（弱場）：表面すれすれ（衝突パラメータ b = R）で α = 2R_s/R、R_s = 2GM/c²（Einstein 1915; Dyson, Eddington & Davidson 1920）。
 *     中性子星のように R_s/R が大きいと弱場の式は過小評価になる [APPROXIMATION]
 *   - 飲み込み：R★(t) ≥ a(t)。潮汐による軌道の縮み（Schröder & Smith 2008, MNRAS 386, 155）は計算しない [APPROXIMATION]
 */
import tracksJson from '../data/stellarTracks.json';

export const SOLAR_TEFF_K = 5772;
export const R_SUN_M = 6.957e8;
export const AU_M = 1.495978707e11;
/** 1 AU あたりの R☉ */
export const R_SUN_PER_AU = AU_M / R_SUN_M;

export const STELLAR_PHASES = [
  'ms',
  'subgiant',
  'hertzsprung_gap',
  'rgb',
  'core_he',
  'agb',
  'post_agb',
  'white_dwarf',
  'rsg',
] as const;
/** 進化段階（その点から次の点までの区間の段階） */
export type StellarPhaseId = (typeof STELLAR_PHASES)[number];

export const TRACK_MARKERS = [
  'zams',
  'present',
  'tams',
  'rgbBase',
  'rgbTip',
  'heIgnition',
  'blueLoop',
  'agbTip',
  'planetaryNebula',
  'whiteDwarf',
  'rsg',
  'collapse',
] as const;
/** HR 図の段階マーカー */
export type TrackMarkerId = (typeof TRACK_MARKERS)[number];

/** §8.2 の BodyClass（恒星の段階に対応するもの） */
export type StellarBodyClass = 'main_sequence' | 'red_giant' | 'red_supergiant' | 'white_dwarf';
export const PHASE_BODY_CLASS: Record<StellarPhaseId, StellarBodyClass> = {
  ms: 'main_sequence',
  subgiant: 'red_giant',
  hertzsprung_gap: 'red_giant',
  rgb: 'red_giant',
  core_he: 'red_giant',
  agb: 'red_giant',
  post_agb: 'red_giant',
  white_dwarf: 'white_dwarf',
  rsg: 'red_supergiant',
};

export interface TrackPoint {
  ageYr: number;
  logL: number;
  logTeff: number;
  massSolar: number;
  phase: StellarPhaseId;
  marker?: TrackMarkerId;
}

export interface StellarTrack {
  initialMassSolar: number;
  points: readonly TrackPoint[];
}

export interface StellarState {
  ageYr: number;
  logL: number;
  logTeff: number;
  luminositySolar: number;
  teffK: number;
  radiusSolar: number;
  massSolar: number;
  phase: StellarPhaseId;
  /** 区間の番号（points[segment] 〜 points[segment + 1]） */
  segment: number;
}

// ───────────────────────────── シュテファン＝ボルツマン [ESTABLISHED] ─────────────────────────────

/** R/R☉ = √(L/L☉) / (T/T☉)² */
export function radiusFromLuminosity(luminositySolar: number, teffK: number): number {
  const t = teffK / SOLAR_TEFF_K;
  return Math.sqrt(luminositySolar) / (t * t);
}

/** L/L☉ = (R/R☉)² (T/T☉)⁴ */
export function luminosityFromRadius(radiusSolar: number, teffK: number): number {
  const t = teffK / SOLAR_TEFF_K;
  return radiusSolar * radiusSolar * t * t * t * t;
}

// ───────────────────────────── 重力による光の曲がり [ESTABLISHED（弱場）] ─────────────────────────────

/** 2GM☉/c² [km]（IAU 2015 の GM☉ = 1.3271244×10²⁰ m³/s²） */
export const SCHWARZSCHILD_KM_PER_SOLAR = (2 * 1.3271244e20) / (299792458 * 299792458) / 1000;
/** 典型的な中性子星の半径 [km]（質量 1.4 M☉。状態方程式により 11〜13 km 程度で不確か） */
export const NEUTRON_STAR_RADIUS_KM = 12;
/** BH の質量（表示用の仮定 [M☉]）。実際の残骸の質量は不確か（src/physics/phaseTransitions.ts） */
export const BLACK_HOLE_DISPLAY_MASS_SOLAR = 10;

export function schwarzschildRadiusAU(massSolar: number): number {
  return (SCHWARZSCHILD_KM_PER_SOLAR * massSolar * 1000) / AU_M;
}

/** 表面すれすれを通る光の曲がり角 α = 2R_s/R [rad]（弱場） */
export function limbDeflectionRad(massSolar: number, radiusSolar: number): number {
  return (2 * SCHWARZSCHILD_KM_PER_SOLAR * massSolar * 1000) / (radiusSolar * R_SUN_M);
}

// ───────────────────────────── トラック（JSON） ─────────────────────────────

function fail(msg: string): never {
  throw new Error(`invalid stellar track JSON: ${msg}`);
}

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export function parseStellarTracks(json: unknown): StellarTrack[] {
  if (typeof json !== 'object' || json === null) fail('not an object');
  const tracks = (json as Record<string, unknown>).tracks;
  if (!Array.isArray(tracks) || tracks.length === 0) fail('tracks');
  return tracks.map((t: unknown, i: number) => {
    const o = t as Record<string, unknown>;
    const m = o?.initialMassSolar;
    if (typeof m !== 'number' || !(m > 0)) fail(`tracks[${i}].initialMassSolar`);
    if (!Array.isArray(o.points) || o.points.length < 2) fail(`tracks[${i}].points`);
    const points = o.points.map((p: unknown, k: number): TrackPoint => {
      const q = p as Record<string, unknown>;
      const num = (key: string) => {
        const v = q?.[key];
        if (typeof v !== 'number' || !Number.isFinite(v)) fail(`tracks[${i}].points[${k}].${key}`);
        return v;
      };
      if (!isOneOf(STELLAR_PHASES, q.phase)) fail(`tracks[${i}].points[${k}].phase`);
      if (q.marker !== undefined && !isOneOf(TRACK_MARKERS, q.marker)) fail(`tracks[${i}].points[${k}].marker`);
      const point: TrackPoint = { ageYr: num('ageYr'), logL: num('logL'), logTeff: num('logTeff'), massSolar: num('massSolar'), phase: q.phase };
      if (q.marker !== undefined) point.marker = q.marker as TrackMarkerId;
      return point;
    });
    if (points[0].ageYr !== 0) fail(`tracks[${i}] must start at age 0`);
    for (let k = 1; k < points.length; k++) {
      if (!(points[k].ageYr > points[k - 1].ageYr)) fail(`tracks[${i}].points[${k}].ageYr not increasing`);
      if (points[k].massSolar > points[k - 1].massSolar) fail(`tracks[${i}].points[${k}].massSolar increases`);
    }
    return { initialMassSolar: m, points };
  });
}

export const STELLAR_TRACKS: readonly StellarTrack[] = parseStellarTracks(tracksJson);
export const TRACK_MASSES: readonly number[] = STELLAR_TRACKS.map((t) => t.initialMassSolar);
export const STAR_MASS_RANGE = { min: 0.5, max: 40, default: 1 } as const;

export function trackByMass(initialMassSolar: number): StellarTrack | undefined {
  return STELLAR_TRACKS.find((t) => t.initialMassSolar === initialMassSolar);
}

const TRACK_CACHE = new Map<number, StellarTrack>();

const clampNum = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function buildLowMassTrack(m: number): StellarTrack {
  const base = STELLAR_TRACKS[0];
  const mWD = Math.min(m * 0.95, whiteDwarfMassFromIFMR(m));
  const ageScale = m >= 1 ? m ** -2.75 : m ** -2.5;
  // AGB の後の時間：Miller Bertolami (2016) Table 3（Z₀ = 0.02）の τ_tr + τ_cross が 1.0 M☉ 34.0 kyr → 2.0 M☉ 4.26 kyr
  // （m^-3.0）。1.25 M☉ 付近の急な落ち込みは丸める [APPROXIMATION]（ADR 0085）
  const pnAgeScale = m ** -3;
  const u = Math.log10(m) / Math.log10(5);
  const wdLogLShift = 2 * Math.log10((0.57 / mWD) ** (1 / 3));
  const agbTipIdx = base.points.findIndex((p) => p.marker === 'agbTip');
  const agbTipAge = base.points[agbTipIdx].ageYr;
  const wdIdx = base.points.findIndex((p) => p.marker === 'whiteDwarf');
  const wdBaseAge = base.points[wdIdx].ageYr;
  const scaledAgbTip = agbTipAge * ageScale;
  const scaledWdStart = scaledAgbTip + (wdBaseAge - agbTipAge) * pnAgeScale;

  let prevAge = 0;
  let prevMass = m;
  const points: TrackPoint[] = base.points.map((p, idx) => {
    let ageYr = 0;
    if (idx === 0) ageYr = 0;
    else if (idx <= agbTipIdx) ageYr = p.ageYr * ageScale;
    else if (idx <= wdIdx) ageYr = scaledAgbTip + (p.ageYr - agbTipAge) * pnAgeScale;
    else ageYr = scaledWdStart + (p.ageYr - wdBaseAge);
    if (idx > 0 && !(ageYr > prevAge)) ageYr = prevAge * 1.0001 + 1e-6;
    prevAge = ageYr;

    let dLogL = 0;
    let dLogTeff = 0;
    if (p.phase === 'ms' || p.phase === 'subgiant') {
      dLogL = u * 2.9;
      dLogTeff = u * 0.48;
    } else if (p.phase === 'white_dwarf') {
      dLogL = wdLogLShift;
    } else {
      dLogL = u * 1.1;
      dLogTeff = u * 0.06;
    }
    const logL = p.logL + dLogL;
    const logTeff = p.phase === 'white_dwarf' ? p.logTeff : clampNum(p.logTeff + dLogTeff, 3.42, 5.25);
    const massFrac = clampNum((p.massSolar - 0.57) / (1 - 0.57), 0, 1);
    const massSolar = Math.min(prevMass, mWD + (m - mWD) * massFrac);
    prevMass = massSolar;

    const pt: TrackPoint = { ageYr, logL, logTeff, massSolar, phase: p.phase };
    if (p.marker && !(p.marker === 'present' && Math.abs(m - 1) > 0.02)) pt.marker = p.marker;
    return pt;
  });
  return { initialMassSolar: m, points };
}

function buildIntermediateMassTrack(m: number): StellarTrack {
  const base = STELLAR_TRACKS[1];
  const mWD = Math.min(m * 0.95, whiteDwarfMassFromIFMR(m));
  const ageScale = (m / 5) ** -2.55;
  const u = (Math.log10(m) - Math.log10(5)) / Math.log10(5);
  const wdLogLShift = 2 * Math.log10((1.0 / mWD) ** (1 / 3));
  const wdIdx = base.points.findIndex((p) => p.marker === 'whiteDwarf');
  const wdBaseAge = base.points[wdIdx].ageYr;
  const scaledWdStart = wdBaseAge * ageScale;

  let prevAge = 0;
  let prevMass = m;
  const points: TrackPoint[] = base.points.map((p, idx) => {
    let ageYr = 0;
    if (idx === 0) ageYr = 0;
    else if (idx <= wdIdx) ageYr = p.ageYr * ageScale;
    else ageYr = scaledWdStart + (p.ageYr - wdBaseAge);
    if (idx > 0 && !(ageYr > prevAge)) ageYr = prevAge * 1.0001 + 1e-6;
    prevAge = ageYr;

    let dLogL = 0;
    let dLogTeff = 0;
    if (p.phase === 'ms' || p.phase === 'hertzsprung_gap') {
      dLogL = u * 2.95;
      dLogTeff = u * 0.48;
    } else if (p.phase === 'white_dwarf') {
      dLogL = wdLogLShift;
    } else {
      dLogL = u * 2.2;
      dLogTeff = u * 0.1;
    }
    const logL = p.logL + dLogL;
    const logTeff = p.phase === 'white_dwarf' ? p.logTeff : clampNum(p.logTeff + dLogTeff, 3.42, 5.3);
    const massFrac = clampNum((p.massSolar - 1.0) / (5 - 1.0), 0, 1);
    const massSolar = Math.min(prevMass, mWD + (m - mWD) * massFrac);
    prevMass = massSolar;

    const pt: TrackPoint = { ageYr, logL, logTeff, massSolar, phase: p.phase };
    if (p.marker) pt.marker = p.marker;
    return pt;
  });
  return { initialMassSolar: m, points };
}

function buildHighMassTrack(m: number): StellarTrack {
  const t15 = STELLAR_TRACKS[2];
  const t25 = STELLAR_TRACKS[3];
  const u = (Math.log10(m) - Math.log10(15)) / (Math.log10(25) - Math.log10(15));
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  let prevAge = 0;
  let prevFrac = 1;
  const points: TrackPoint[] = t15.points.map((p15, idx) => {
    const p25 = t25.points[idx];
    let ageYr = idx === 0 ? 0 : 10 ** lerp(Math.log10(p15.ageYr), Math.log10(p25.ageYr), u);
    if (idx > 0 && !(ageYr > prevAge * 1.0001)) ageYr = prevAge * 1.0001;
    prevAge = ageYr;

    const logL = clampNum(lerp(p15.logL, p25.logL, u), 3.4, 6.0);
    const logTeff = clampNum(lerp(p15.logTeff, p25.logTeff, u), 3.48, 4.72);
    const rawFrac = lerp(p15.massSolar / 15, p25.massSolar / 25, clampNum(u, -0.4, 1.5));
    const frac = Math.min(prevFrac, clampNum(rawFrac, 0.35, 1.0));
    prevFrac = frac;

    const pt: TrackPoint = { ageYr, logL, logTeff, massSolar: m * frac, phase: p15.phase };
    if (p15.marker) pt.marker = p15.marker;
    return pt;
  });
  return { initialMassSolar: m, points };
}

/** 任意の初期質量 M☉（0.5〜40 M☉）に対応する進化トラックを返す（基準質量 1/5/15/25 は元データをそのまま返す） */
export function trackForMass(initialMassSolar: number): StellarTrack {
  const m = Number.isFinite(initialMassSolar) ? clampNum(initialMassSolar, STAR_MASS_RANGE.min, STAR_MASS_RANGE.max) : STAR_MASS_RANGE.default;
  const exact = trackByMass(m);
  if (exact) return exact;
  const key = Math.round(m * 1000) / 1000;
  const exactKey = trackByMass(key);
  if (exactKey) return exactKey;
  const cached = TRACK_CACHE.get(key);
  if (cached) return cached;
  const track = key < 2.2 ? buildLowMassTrack(key) : key < 8.0 ? buildIntermediateMassTrack(key) : buildHighMassTrack(key);
  if (TRACK_CACHE.size > 256) TRACK_CACHE.clear();
  TRACK_CACHE.set(key, track);
  return track;
}

export function trackEndAge(track: StellarTrack): number {
  return track.points[track.points.length - 1].ageYr;
}

export function trackMarkers(track: StellarTrack): { marker: TrackMarkerId; ageYr: number; index: number }[] {
  const out: { marker: TrackMarkerId; ageYr: number; index: number }[] = [];
  track.points.forEach((p, index) => {
    if (p.marker) out.push({ marker: p.marker, ageYr: p.ageYr, index });
  });
  return out;
}

/** 区間の番号（ageYr を含む [points[i], points[i+1])）。範囲外は端の区間 */
export function trackSegment(track: StellarTrack, ageYr: number): number {
  const p = track.points;
  let lo = 0;
  let hi = p.length - 1;
  if (ageYr <= p[0].ageYr) return 0;
  if (ageYr >= p[hi].ageYr) return hi - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid].ageYr <= ageYr) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** 年齢 ageYr の状態（点の間は年齢について線形補間 [APPROXIMATION]、範囲外は端の値） */
export function stellarStateAt(track: StellarTrack, ageYr: number): StellarState {
  const p = track.points;
  const segment = trackSegment(track, ageYr);
  const a = p[segment];
  const b = p[segment + 1];
  const f = Math.min(1, Math.max(0, (ageYr - a.ageYr) / (b.ageYr - a.ageYr)));
  const logL = a.logL + (b.logL - a.logL) * f;
  const logTeff = a.logTeff + (b.logTeff - a.logTeff) * f;
  const luminositySolar = 10 ** logL;
  const teffK = 10 ** logTeff;
  return {
    ageYr,
    logL,
    logTeff,
    luminositySolar,
    teffK,
    radiusSolar: radiusFromLuminosity(luminositySolar, teffK),
    massSolar: a.massSolar + (b.massSolar - a.massSolar) * f,
    phase: f >= 1 && segment + 1 === p.length - 1 ? b.phase : a.phase,
    segment,
  };
}

/**
 * 年齢 ageYr までのいちばん大きな光度 [L☉]（ADR 0085：惑星が失った大気は光が弱まっても戻らない）。
 * 点の間は logL について線形なので、最大は通った点か今の値のどちらか
 */
export function peakLuminositySolar(track: StellarTrack, ageYr: number): number {
  let logL = stellarStateAt(track, ageYr).logL;
  for (const p of track.points) {
    if (p.ageYr > ageYr) break;
    if (p.logL > logL) logL = p.logL;
  }
  return 10 ** logL;
}

// ───────────────────────────── 初期–最終質量関係 [APPROXIMATION] ─────────────────────────────

/** Cummings et al. (2018) の MIST に基づく区分線形の関係（0.83 〜 7.20 M☉）。範囲外は端の式で外挿 */
export function whiteDwarfMassFromIFMR(initialMassSolar: number): number {
  const m = initialMassSolar;
  if (m < 2.85) return 0.08 * m + 0.489;
  if (m < 3.6) return 0.187 * m + 0.184;
  return 0.107 * m + 0.471;
}

// ───────────────────────────── 惑星 ─────────────────────────────

export type PlanetId = 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter';

/** 太陽系の惑星の軌道長半径 [AU]（観測値）とボンドアルベド */
export const SOLAR_SYSTEM_PLANETS: readonly { id: PlanetId; aAU: number; bondAlbedo: number }[] = [
  { id: 'mercury', aAU: 0.387, bondAlbedo: 0.088 },
  { id: 'venus', aAU: 0.723, bondAlbedo: 0.76 },
  { id: 'earth', aAU: 1, bondAlbedo: 0.306 },
  { id: 'mars', aAU: 1.524, bondAlbedo: 0.25 },
  { id: 'jupiter', aAU: 5.203, bondAlbedo: 0.343 },
];

/** 断熱的な質量放出：a·M = 一定 → a = a₀ M₀ / M */
export function adiabaticOrbitAU(a0AU: number, initialMassSolar: number, massSolar: number): number {
  return (a0AU * initialMassSolar) / massSolar;
}

/**
 * 瞬間的な質量放出の後も円軌道が束縛されているか。速度は変わらず、比エネルギー v²/2 − GM'/a（v² = GM/a）が
 * 負のまま ⇔ M' > M/2（Blaauw 1961）。爆発の反跳（キック）は考えない。
 */
export function boundAfterSuddenMassLoss(massBeforeSolar: number, massAfterSolar: number): boolean {
  return massAfterSolar > massBeforeSolar / 2;
}

/** 平衡温度 T_eq = T_eff √(R★ / 2a) (1 − A)^(1/4) [K] */
export function equilibriumTemperatureK(teffK: number, radiusSolar: number, aAU: number, bondAlbedo: number): number {
  return teffK * Math.sqrt(radiusSolar / (2 * aAU * R_SUN_PER_AU)) * Math.pow(1 - bondAlbedo, 0.25);
}

/** 星の表面と軌道の差 R★ − a(t) [AU]（正なら飲み込まれている） */
function engulfMargin(track: StellarTrack, a0AU: number, ageYr: number): number {
  const s = stellarStateAt(track, ageYr);
  return s.radiusSolar / R_SUN_PER_AU - adiabaticOrbitAU(a0AU, track.initialMassSolar, s.massSolar);
}

/**
 * 初めて R★(t) ≥ a(t) になる年齢 [年]（なければ null）。
 * 各区間を細かく調べてから二分法で 1 年まで詰める（区間内の R は線形補間した logL, logT から求めるので単調とは限らない）。
 */
export function planetEngulfmentAge(track: StellarTrack, a0AU: number): number | null {
  const p = track.points;
  const SUB = 64;
  for (let i = 0; i < p.length - 1; i++) {
    let prevT = p[i].ageYr;
    if (engulfMargin(track, a0AU, prevT) >= 0) return prevT;
    for (let k = 1; k <= SUB; k++) {
      const t = p[i].ageYr + ((p[i + 1].ageYr - p[i].ageYr) * k) / SUB;
      if (engulfMargin(track, a0AU, t) >= 0) {
        let lo = prevT;
        let hi = t;
        while (hi - lo > 1) {
          const mid = 0.5 * (lo + hi);
          if (engulfMargin(track, a0AU, mid) >= 0) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      prevT = t;
    }
  }
  return null;
}
