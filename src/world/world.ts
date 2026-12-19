/**
 * サンドボックスのワールド（ADR 0016 §2.3〜2.6）。three.js 非依存の純粋ロジック。
 *
 * 単位系：太陽単位（units.ts、G = 1、c ≈ 686.4）。座標系：慣性系のデカルト座標（y が上）。
 *
 * - 重力：N 体（DormandPrince45Integrator）＋ 1PN（EIH 方程式、PostNewtonianGravity、既定で ON）。時計（質量 0）も同じ配列に入れる。
 * - 時計の固有時間：dτ/dt = (1 − U/c²)√(1 − v²/c²)、U = Σ_j G m_j / r_j（弱い重力は 1PN、Will §4 と同じ次数、速さは特殊相対論の 1/γ、
 *   ADR 0102）[ESTABLISHED（弱場）]。台形則で積分。宇宙船の往復（rails の trip）は親の固有時間から解析解の遅れを引く。
 *   どの天体にも同じ式で固有時間を持たせる（質量のある天体は自分自身の場を除く）。
 * - 接触（ADR 0044）：2 天体の距離が半径の和より小さくなったら、その時刻へ二分法で詰め、相互作用の規則表（physics/interactionRules.ts）を当てはめる。
 *   吸い込み（swallow）は小さい方を消して大きい方へ質量・運動量を足し、続きを積分する。表にない組（uncomputed）と、まだ適用しない結果は
 *   その時刻で止めて contact を報告する（未計算）。出来事は events に残し、時間を戻して出来事の時刻を過ぎる・巻き戻しで戻ると元の天体に戻る。
 *   配置の編集（元に戻す・やり直しを含む）をすると出来事の記録は消える（それより前へ時間を戻しても天体は戻らない）。
 * - 軌道のデータで動く天体（rails、ADR 0042）：積分せず、刻みごとに親の位置 + データの位置（日時 = epoch + 時刻）を書く。
 *   重力を及ぼさない・最短の力学的な時間に数えない [APPROXIMATION]。運動を置き直すと rails を外して積分する天体になる。
 * - 元に戻す（EditHistory）は配置とパラメータ。外した天体を戻すと、外した時点の位置・速度に戻る。時刻は戻らない。
 *   巻き戻し（snapshot / restore）は時刻と運動の状態だけで、配置は変えない（ADR 0014 §2.3）。
 */
import { EditHistory } from '../core/editHistory';
import { choosePrimaries } from '../physics/orbitPath';
import { BH_MERGE_SEPARATION_GM, remnantMass, remnantSpin } from '../physics/bhMerger';
import { nsMergerOutcome, type NsMergerRegime } from '../physics/nsMerger';
import { contactOutcome, interactionOutcome, type InteractionOutcome } from '../physics/interactionRules';
import { horizonRadius, makeStream, tidalRadius, type TdeStream } from './tdeStream';
import { rocheLobeRadius } from '../physics/rocheLobe';

/** 質量移動とみなす、ロッシュ・ローブに対する恒星の大きさの上限（これより深くあふれたら潮汐破壊、ADR 0076 追記 4）[APPROXIMATION] */
export const RLOF_MAX_FILL = 1.5;
import { cometBreakupDistance, fragmentLabel, fragmentLayout } from '../physics/cometBreakup';
import { DormandPrince45Integrator, createState, type ForceModel, type Kinematics, type NBodyState } from '../physics/nbodyIntegrators';
import { SPLIT_NEAR_AU, aimAtPlanet, splitPlan, splitsAtApproach } from '../physics/cometSplitting';
import { PostNewtonianGravity } from '../physics/postNewtonian';
import { BODY_RANGES, MAX_BODIES, clampSpec, deriveBody, type BodySpec, type DerivedBody, type NewBodySpec } from './bodies';
import { J2000_MS, isTripKey, railInRange, railSource, railStateClamped, tripRailFromKey, type RailSource, type TripRail } from './rails';
import { tripState, type TripPlan, type TripState } from '../physics/relativisticTrip';
import { emptyScene, parseEpoch, type SceneDoc, type Vec3 } from './scene';
import { AU, C, EARTH_MASS, GM_SUN_SI, KM, KM_PER_S_PER_UNIT, R_SUN_M, T0_SECONDS } from './units';
import { insolationEarth, planetClimate, type PlanetRegime } from '../physics/planetClimate';
import { peakLuminositySolar, trackForMass } from '../physics/stellarEvolution';

export type PlaceMotion = 'rest' | 'circular';
export type PlaceIssue = 'insideBody' | 'tooMany' | 'invalid';
export type AddResult = { ok: true; id: number } | { ok: false; issue: PlaceIssue };

export interface PlaceAt {
  point: Vec3;
  /** 置く面の法線（円軌道はこの面の中を回る） */
  normal: Vec3;
}

export interface WorldBody {
  spec: BodySpec;
  derived: DerivedBody;
}

export interface Contact {
  a: number;
  b: number;
  time: number;
}

export interface WorldAdvance {
  contact: Contact | null;
  /** 1PN の展開の範囲外に近い組がある（GM/(rc²) の最大値） */
  maxCompactness: number;
}

/** 規則で天体が変わった出来事（ADR 0044） */
/**
 * 非重力の力（ADR 0075）：重力に、天体ごとの太陽から外向きの加速 β G M / r²（恒星ごと）を足す。分裂した彗星の破片の減速。
 * 積分する天体の並び（rails を除いた並び）で setLayout する
 */
class NonGravitationalForce implements ForceModel {
  constructor(readonly inner: PostNewtonianGravity) {}
  get velocityDependent(): boolean {
    return this.inner.velocityDependent;
  }
  get dissipative(): boolean {
    return this.inner.dissipative;
  }
  private beta: Float64Array = new Float64Array(0);
  private star: Uint8Array = new Uint8Array(0);
  private any = false;

  setLayout(beta: Float64Array, star: Uint8Array): void {
    this.beta = beta;
    this.star = star;
    this.any = beta.some((b) => b > 0);
  }

  accelerations(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void {
    this.inner.accelerations(s, ax, ay, az);
    if (!this.any || this.beta.length !== s.count) return;
    for (let i = 0; i < s.count; i++) {
      const b = this.beta[i];
      if (!(b > 0)) continue;
      for (let j = 0; j < s.count; j++) {
        if (!this.star[j]) continue;
        const dx = s.x[i] - s.x[j];
        const dy = s.y[i] - s.y[j];
        const dz = s.z[i] - s.z[j];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0) continue;
        const k = (b * s.mass[j]) / (r2 * Math.sqrt(r2));
        ax[i] += k * dx;
        ay[i] += k * dy;
        az[i] += k * dz;
      }
    }
  }
}

export interface NsMergerInfo {
  remnantClass: 'neutron_star' | 'black_hole';
  regime: NsMergerRegime;
  massSolar: number;
  spin: number;
  uncertain: boolean;
}

export interface WorldEvent {
  time: number;
  outcome: InteractionOutcome;
  ruleId: string;
  /** 関わった 2 天体の id（1 つ目が吸い込む側・残る側） */
  ids: [number, number];
  /** 出来事の後に残った・できた天体の id */
  resultIds: number[];
  /** 関わった 2 天体の出来事の直前のパラメータ（名前の表示用） */
  specs: [BodySpec, BodySpec];
  /** 大気突入（atmospheric_entry）のとき：地表に届いた時の相対速度・突入角（水平から）・突入した天体の直径と密度 */
  entry?: EntryInfo;
  /** 中性子星どうしの合体（ns_ns_merge）のとき：残骸の種類・領域・質量・スピン・不確かさ */
  nsMerger?: NsMergerInfo;
}

export interface EntryInfo {
  speedKmS: number;
  angleDeg: number;
  diameterM: number;
  densityKgM3: number;
  /** 突入した天体の質量 [kg] */
  massKg: number;
  /** 落ちた惑星の気候の区分（大気のある区分だけ、ADR 0024） */
  regime: PlanetRegime;
}

export interface WorldSnapshot {
  time: number;
  bodies: { id: number; pos: Vec3; vel: Vec3; tau: number }[];
}

/** 軌道のデータの参照（キー・親の id） */
export interface RailRef {
  key: string;
  parent: number;
}

interface EditBody {
  spec: BodySpec;
  pos: Vec3;
  vel: Vec3;
  tau: number;
  rail?: RailRef;
}

/** 動いている rails（状態の添字・親の添字・データ） */
interface ActiveRail {
  i: number;
  parent: number;
  src: RailSource;
}

interface EditState {
  bodies: EditBody[];
  onePN: boolean;
  radiationReaction: boolean;
  /**
   * この状態を当てはめるときに、保存した位置・速度へ戻す天体（ドラッグ・円軌道にするで運動を変えた天体、ADR 0017 §2.2）。
   * それ以外の今もある天体は運動を続ける
   */
  restoreMotion: number[];
}

interface EventRecord extends WorldEvent {
  /** 出来事の直前の、関わった天体（時間を戻すとこれに戻す） */
  before: EditBody[];
  /** 潮汐破壊でできた破片の流れの id */
  streamId?: number;
}

/** 名前の長さの上限（scene.ts の読み込みと同じ） */
const NAME_MAX = 40;

/** 強い重力の目印のしきい値 GM/(rc²)（ADR 0016 §2.3） */
export const STRONG_FIELD_COMPACTNESS = 0.05;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

export class World {
  private specs: BodySpec[] = [];
  private derived: DerivedBody[] = [];
  private s: NBodyState = createState([]);
  private tau = new Float64Array(0);
  private railRefs: (RailRef | undefined)[] = [];
  private active: ActiveRail[] = [];
  /** active のうち宇宙船の往復（ADR 0102） */
  private trips: (ActiveRail & { src: TripRail })[] = [];
  /** 時刻 0 の日時 [ms UTC]（rails の日時 = epochMs + 時刻） */
  epochMs = J2000_MS;
  /** 時間を戻しているときの rails の時計：日時の時刻 = railT0 + railSign (s.time − railT0)、速度は railSign 倍 */
  private railSign = 1;
  private railT0 = 0;
  private onePN: boolean;
  /** 2.5PN の放射反作用（ADR 0044 §3） */
  private rr: boolean;
  private force!: PostNewtonianGravity;
  private ngForce!: NonGravitationalForce;
  private integrator!: DormandPrince45Integrator;
  /** 彗星の分裂（ADR 0075）：彗星 id → 割れた回数・最接近を調べた回数、彗星 id:惑星 id → 直前の距離の変わる速さ */
  private splitCount = new Map<number, number>();
  private approachCount = new Map<number, number>();
  private rangeRate = new Map<string, number>();
  /** 組ごとの接触の距離（i * n + j、i < j）。ふつうは半径の和、BH どうしは合体の距離 5 G(M₁+M₂)/c² */
  private contactDist = new Float64Array(0);
  /** 組ごとの潮汐破壊の距離 r_t（規則が潮汐破壊で r_t > r_+ の組だけ、ほかは 0。ADR 0044 §4） */
  private tidalDist = new Float64Array(0);
  /** 潮汐破壊の組の、壊れる恒星の番号 + 1（それ以外は 0）。質量移動との見分けに使う（ADR 0076 追記 4） */
  private tdeStar = new Int32Array(0);
  /** 潮汐破壊の破片の流れ（ADR 0044 §4） */
  private streamList: TdeStream[] = [];
  private nextStreamId = 1;
  /**
   * 彗星の分裂でできた破片の組（天体の id → 組の番号、ADR 0044 §5）。同じ組の破片どうしはぶつからず、
   * 破片は重力を及ぼさない試験粒子（質量は規則・表示には使う）。破片は再び分裂しない [APPROXIMATION]
   */
  private fragGroup = new Map<number, number>();
  private nextFragGroup = 1;
  private nextId = 1;
  private readonly history = new EditHistory<EditState>({ limit: 100, coalesceMs: 800 });
  /** 接触して止まっているとき（編集・元に戻す・巻き戻しで消える） */
  contact: Contact | null = null;
  /** 配置・パラメータが変わるたびに増える（描画の作り直しの判定用） */
  version = 0;
  /** 規則で天体が変わった出来事（時刻の順） */
  private eventLog: EventRecord[] = [];
  /** 出来事の数の通し番号（画面の知らせの判定用。時間を戻して消えても減らない） */
  eventSerial = 0;
  /** 時間を戻している間（規則を当てはめない） */
  private reversing = false;

  constructor(options: { onePN?: boolean; radiationReaction?: boolean } = {}) {
    this.onePN = options.onePN ?? true;
    this.rr = options.radiationReaction ?? false;
    this.makeIntegrator();
  }

  private makeIntegrator(): void {
    this.force = new PostNewtonianGravity({ G: 1, c: C, onePN: this.onePN, radiationReaction: this.rr });
    this.ngForce = new NonGravitationalForce(this.force);
    this.integrator = new DormandPrince45Integrator(this.ngForce, { rtol: 1e-10, atol: 1e-12, maxSteps: 200_000 });
  }

  // ── 読み取り ──────────────────────────────────────────────

  get time(): number {
    return this.s.time;
  }

  get bodies(): readonly WorldBody[] {
    return this.specs.map((spec, i) => ({ spec, derived: this.derived[i] }));
  }

  /** 潮汐破壊の破片の流れ */
  get streams(): readonly TdeStream[] {
    return this.streamList;
  }

  /** 規則で天体が変わった出来事（時刻の順） */
  get events(): readonly WorldEvent[] {
    return this.eventLog.map(({ before: _b, ...e }) => e);
  }

  get gravityOnePN(): boolean {
    return this.onePN;
  }

  get gravityRadiationReaction(): boolean {
    return this.rr;
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  /** 軌道のデータで動いている天体か（データが読み込まれていないときは積分する天体として扱い false） */
  isRail(id: number): boolean {
    const i = this.indexOf(id);
    return i >= 0 && this.active.some((a) => a.i === i);
  }

  railRef(id: number): RailRef | undefined {
    const i = this.indexOf(id);
    return i < 0 ? undefined : this.railRefs[i];
  }

  /** 世界の時刻 t の日時 [ms UTC] */
  dateMsAt(t: number): number {
    return this.epochMs + t * T0_SECONDS * 1000;
  }

  /** 今の日時が軌道のデータの範囲の中か（rails でない天体は true。探査機の打ち上げ前・データの後は false で、描画で隠す） */
  inRailRange(id: number): boolean {
    const i = this.indexOf(id);
    const a = this.active.find((x) => x.i === i);
    return !a || railInRange(a.src, this.dateMsAt(this.s.time));
  }

  indexOf(id: number): number {
    return this.specs.findIndex((s) => s.id === id);
  }

  body(id: number): WorldBody | undefined {
    const i = this.indexOf(id);
    return i < 0 ? undefined : { spec: this.specs[i], derived: this.derived[i] };
  }

  position(id: number): Vec3 {
    const i = this.indexOf(id);
    return i < 0 ? [Number.NaN, Number.NaN, Number.NaN] : [this.s.x[i], this.s.y[i], this.s.z[i]];
  }

  velocity(id: number): Vec3 {
    const i = this.indexOf(id);
    return i < 0 ? [Number.NaN, Number.NaN, Number.NaN] : [this.s.vx[i], this.s.vy[i], this.s.vz[i]];
  }

  /** a の b に対する位置 */
  relative(a: number, b: number): Vec3 {
    return sub(this.position(a), this.position(b));
  }

  properTime(id: number): number {
    const i = this.indexOf(id);
    return i < 0 ? Number.NaN : this.tau[i];
  }

  /** 天体 i の時計の進み dτ/dt（弱い重力の 1PN） */
  clockRate(id: number): number {
    const i = this.indexOf(id);
    return i < 0 ? Number.NaN : this.rateAt(i);
  }

  /** 天体 i の時計の遅れ dτ/dt − 1（桁落ちしない形） */
  clockRateMinus1(id: number): number {
    const i = this.indexOf(id);
    return i < 0 ? Number.NaN : this.rateMinus1At(i);
  }

  /**
   * dτ/dt − 1 = (1 − U/c²) √(1 − v²/c²) − 1（ADR 0102）。弱い重力の 1PN の −U/c² − v²/(2c²) と同じ次数で、
   * 速さの項は光速に近くても正しい特殊相対論の 1/γ。v ≥ c（ニュートン力学の積分で光速を超えた天体）は時計が止まる扱い（−1）。
   * 宇宙船の往復（rails の trip）は親の時計の進みに、親に対する速さの 1/γ を掛ける（親の静止系の特殊相対論）
   */
  private rateMinus1At(i: number): number {
    const trip = this.trips.length > 0 ? this.tripOf(i) : undefined;
    if (trip) {
      const st = tripState(trip.src.plan, this.tripSeconds(trip.src));
      const parent = this.rateMinus1At(trip.parent);
      const self = 1 / st.gamma - 1;
      return parent + self + parent * self;
    }
    const s = this.s;
    let U = 0;
    for (let j = 0; j < s.count; j++) {
      if (j === i || s.mass[j] === 0) continue;
      const r = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i], s.z[j] - s.z[i]);
      if (r > 0) U += s.mass[j] / r;
    }
    const b2 = (s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i] + s.vz[i] * s.vz[i]) / (C * C);
    // √(1 − β²) − 1 = −β² / (1 + √(1 − β²))（遅いときに桁落ちしない）
    const root = Math.sqrt(Math.max(0, 1 - b2));
    const sr = b2 >= 1 ? -1 : -b2 / (1 + root);
    const g = -U / (C * C);
    return g + sr + g * sr;
  }

  /** 宇宙船の往復（rails の trip）で動いている天体なら、その rails（ADR 0102） */
  private tripOf(i: number): (ActiveRail & { src: TripRail }) | undefined {
    return this.trips.find((a) => a.i === i);
  }

  /** 往復の出発からの地球の時間 [s] */
  private tripSeconds(src: TripRail): number {
    return (this.dateMsAt(this.s.time) - src.launchMs) / 1000;
  }

  /**
   * 往復の宇宙船の固有時間を、親の固有時間から特殊相対論の遅れ（地球の時間 − 船の時間）を引いて書く（ADR 0102）。
   * 刻みの台形則では、光速に近い速さの急な変化を追えないため解析解を使う [APPROXIMATION：親の時計の進みとの積の項（~10⁻⁸ の相対）を省く]
   */
  private writeTripTau(): void {
    for (const a of this.trips) {
      const st = tripState(a.src.plan, this.tripSeconds(a.src));
      this.tau[a.i] = this.tau[a.parent] - st.lag / T0_SECONDS;
    }
  }

  /** 往復の宇宙船の今の状態（往復でない天体は null、ADR 0102） */
  tripInfo(id: number): { state: TripState; plan: TripPlan; raDeg: number; decDeg: number; parent: number; dir: Vec3 } | null {
    const i = this.indexOf(id);
    const a = i < 0 ? undefined : this.tripOf(i);
    if (!a) return null;
    return {
      state: tripState(a.src.plan, this.tripSeconds(a.src)),
      plan: a.src.plan,
      raDeg: a.src.raDeg,
      decDeg: a.src.decDeg,
      parent: this.specs[a.parent].id,
      dir: [...a.src.dir] as Vec3,
    };
  }

  private rateAt(i: number): number {
    return 1 + this.rateMinus1At(i);
  }

  /** その点で重力が最も強い天体（m/r² が最大、質量 0 は除く） */
  dominantBody(point: Vec3, exclude = -1): number | null {
    let best = -1;
    let bestG = 0;
    for (let i = 0; i < this.s.count; i++) {
      if (this.specs[i].id === exclude || this.s.mass[i] === 0) continue;
      const r = len(sub(point, [this.s.x[i], this.s.y[i], this.s.z[i]]));
      const g = r > 0 ? this.s.mass[i] / (r * r) : Infinity;
      if (g > bestG) {
        bestG = g;
        best = i;
      }
    }
    return best < 0 ? null : this.specs[best].id;
  }

  /** 組の中で最大の GM/(rc²)（強い重力の目印） */
  maxCompactness(): number {
    const s = this.s;
    let m = 0;
    for (let i = 0; i < s.count; i++) {
      for (let j = 0; j < s.count; j++) {
        if (i === j || s.mass[j] === 0) continue;
        const r = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i], s.z[j] - s.z[i]);
        if (r > 0) m = Math.max(m, s.mass[j] / (r * C * C));
      }
    }
    return m;
  }

  /**
   * いちばん短い力学的な時間 [t₀]：組ごとの 2π√(r³/(G(m_i + m_j)))（いまの間隔を長半径とみなした公転周期）の最小。
   * どちらも質量 0 の組は数えない。重力のある組がなければ Infinity（自動の速さと 1 フレームの上限に使う, ADR 0016 §2.8）
   */
  shortestDynamicalTime(): number {
    const s = this.s;
    let best = Infinity;
    const rail = new Uint8Array(s.count);
    for (const a of this.active) rail[a.i] = 1;
    for (let i = 0; i < s.count; i++) {
      if (rail[i]) continue;
      for (let j = i + 1; j < s.count; j++) {
        if (rail[j]) continue;
        const m = s.mass[i] + s.mass[j];
        if (!(m > 0)) continue;
        const r = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i], s.z[j] - s.z[i]);
        if (r > 0) best = Math.min(best, 2 * Math.PI * Math.sqrt((r * r * r) / m));
      }
    }
    return best;
  }

  /** 置けない理由（置けるなら null）。exclude（動かしている天体）を指定したときは数の上限を見ない */
  placementIssue(point: Vec3, radius = 0, exclude = -1): PlaceIssue | null {
    if (!point.every(Number.isFinite)) return 'invalid';
    if (exclude < 0 && this.specs.length >= MAX_BODIES) return 'tooMany';
    for (let i = 0; i < this.s.count; i++) {
      if (this.specs[i].id === exclude) continue;
      const d = len(sub(point, [this.s.x[i], this.s.y[i], this.s.z[i]]));
      if (d < this.derived[i].radius + radius) return 'insideBody';
    }
    return null;
  }

  // ── 状態の組み立て ────────────────────────────────────────

  private capture(restoreMotion: readonly number[] = []): EditState {
    return {
      onePN: this.onePN,
      radiationReaction: this.rr,
      restoreMotion: [...restoreMotion],
      bodies: this.specs.map((spec, i) => ({
        spec,
        pos: [this.s.x[i], this.s.y[i], this.s.z[i]],
        vel: [this.s.vx[i], this.s.vy[i], this.s.vz[i]],
        tau: this.tau[i],
        ...(this.railRefs[i] ? { rail: { ...this.railRefs[i]! } } : {}),
      })),
    };
  }

  private rebuild(list: EditBody[]): void {
    const time = this.s.time;
    this.specs = list.map((b) => b.spec);
    this.derived = this.specs.map(deriveBody);
    this.s = createState(list.map((b, i) => ({ mass: this.fragGroup.has(b.spec.id) ? 0 : this.derived[i].mass, position: b.pos, velocity: b.vel })));
    this.s.time = time;
    this.tau = Float64Array.from(list, (b) => b.tau);
    this.railRefs = list.map((b) => b.rail);
    const n = list.length;
    this.contactDist = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let d = this.derived[i].radius + this.derived[j].radius;
        if (this.specs[i].class === 'black_hole' && this.specs[j].class === 'black_hole') {
          d = Math.max(d, (BH_MERGE_SEPARATION_GM * (this.derived[i].mass + this.derived[j].mass)) / (C * C));
        }
        const gi = this.fragGroup.get(this.specs[i].id);
        this.contactDist[i * n + j] = gi !== undefined && gi === this.fragGroup.get(this.specs[j].id) ? 0 : d;
      }
    }
    this.tidalDist = new Float64Array(n * n);
    this.tdeStar = new Int32Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const res = interactionOutcome('tidal', this.pairBody(i), this.pairBody(j));
        if (res.outcome === 'breakup') {
          const host = res.absorber === 0 ? i : j;
          const cm = host === i ? j : i;
          if (this.fragGroup.has(this.specs[cm].id) || this.breakupCount(cm, res.rule?.fragments) < 2) continue;
          const rb = cometBreakupDistance(this.derived[host].mass, this.derived[cm].radius, res.rule?.tensileStrengthPa ?? 30);
          if (rb > this.contactDist[i * n + j]) this.tidalDist[i * n + j] = rb;
          continue;
        }
        if (res.outcome !== 'tidal_disruption') continue;
        const bh = res.absorber === 0 ? i : j;
        const st = bh === i ? j : i;
        const spec = this.specs[bh];
        const spin = spec.class === 'black_hole' ? spec.spin : 0;
        const rt = tidalRadius(this.derived[st].mass, this.derived[st].radius, this.derived[bh].mass);
        if (rt > horizonRadius(this.derived[bh].mass, spin, C) && rt > this.contactDist[i * n + j]) {
          this.tidalDist[i * n + j] = rt;
          this.tdeStar[i * n + j] = st + 1;
        }
      }
    }
    this.active = [];
    const railIds = new Set(list.filter((b) => b.rail).map((b) => b.spec.id));
    list.forEach((b, i) => {
      // 往復（trip）はキーから作り、出発はシーンの時刻 0（ADR 0102）
      const src = b.rail ? (isTripKey(b.rail.key) ? (tripRailFromKey(b.rail.key, this.epochMs) ?? undefined) : railSource(b.rail.key)) : undefined;
      const parent = b.rail ? this.specs.findIndex((sp) => sp.id === b.rail!.parent) : -1;
      if (src && parent >= 0 && parent !== i && !railIds.has(b.rail!.parent)) this.active.push({ i, parent, src });
    });
    this.trips = this.active.filter((a): a is ActiveRail & { src: TripRail } => a.src.kind === 'trip');
    this.writeRails();
    this.writeTripTau();
    this.integrator.reset();
    this.contact = null;
    this.version++;
  }

  private commit(next: EditBody[], key?: string, timeMs?: number, restoreMotion: readonly number[] = []): void {
    this.history.record(this.capture(restoreMotion), key !== undefined ? { key, time: timeMs } : {});
    this.eventLog = [];
    this.rebuild(next);
  }

  /** 元に戻す／やり直しの状態を今に当てはめる：今もある天体は運動を続け、戻ってきた天体は保存した状態から */
  private applyEdit(target: EditState): void {
    this.eventLog = [];
    const now = new Map(this.capture().bodies.map((b) => [b.spec.id, b]));
    if (target.onePN !== this.onePN || target.radiationReaction !== this.rr) {
      this.onePN = target.onePN;
      this.rr = target.radiationReaction;
      this.makeIntegrator();
    }
    this.rebuild(
      target.bodies.map((b) => {
        const cur = now.get(b.spec.id);
        return cur && !target.restoreMotion.includes(b.spec.id) ? { ...cur, spec: b.spec } : b;
      }),
    );
  }

  // ── 編集 ──────────────────────────────────────────────────

  add(spec: NewBodySpec, at: PlaceAt, motion: PlaceMotion): AddResult {
    const id = this.nextId;
    const full = clampSpec({ ...spec, id, name: spec.name ?? '' } as BodySpec);
    const d = deriveBody(full);
    const issue = this.placementIssue(at.point, d.radius);
    if (issue) return { ok: false, issue };
    this.nextId++;
    const vel = motion === 'circular' ? this.circularVelocity(at.point, at.normal, d.mass) : ([0, 0, 0] as Vec3);
    const list = this.capture().bodies;
    list.push({ spec: full, pos: [...at.point], vel, tau: 0 });
    this.commit(list);
    return { ok: true, id };
  }

  /** その点で重力が最も強い天体の周りの円軌道の速度（置く面の中、反時計回り）。天体がなければ静止 */
  circularVelocity(point: Vec3, normal: Vec3, mass = 0, exclude = -1): Vec3 {
    const dom = this.dominantBody(point, exclude);
    if (dom === null) return [0, 0, 0];
    const j = this.indexOf(dom);
    const c: Vec3 = [this.s.x[j], this.s.y[j], this.s.z[j]];
    const r = sub(point, c);
    const rl = len(r);
    if (!(rl > 0)) return [this.s.vx[j], this.s.vy[j], this.s.vz[j]];
    const rh = scale(r, 1 / rl);
    let t = cross(normal, rh);
    if (len(t) < 1e-9) t = cross(Math.abs(rh[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], rh);
    t = scale(t, 1 / len(t));
    const v = Math.sqrt((this.s.mass[j] + mass) / rl);
    return [this.s.vx[j] + v * t[0], this.s.vy[j] + v * t[1], this.s.vz[j] + v * t[2]];
  }

  /**
   * 天体を別の天体に入れ替える（ユーザーの要望 2026-12-12、ADR 0064）：番号・位置・速度はそのまま、値は spec。
   * 種類が変わるときは名前を消す（「太陽」のまま BH にならないように）。軌跡の表に乗っていた天体は外して N 体で動かす。
   * 大きくなってほかの天体と重なるなら入れ替えない
   */
  replace(id: number, spec: NewBodySpec): AddResult {
    const i = this.indexOf(id);
    if (i < 0) return { ok: false, issue: 'invalid' };
    const cur = this.specs[i];
    const name = spec.name ?? (spec.class === cur.class ? cur.name : '');
    const full = clampSpec({ ...spec, id, name } as BodySpec);
    const d = deriveBody(full);
    const at: Vec3 = [this.s.x[i], this.s.y[i], this.s.z[i]];
    const issue = this.placementIssue(at, d.radius, id);
    if (issue) return { ok: false, issue };
    const list = this.capture().bodies;
    const { rail: _rail, ...rest } = list[i];
    list[i] = { ...rest, spec: full, tau: 0 };
    this.commit(list);
    return { ok: true, id };
  }

  /**
   * 大質量星の超新星爆発・重力崩壊によるコンパクト天体への相転移（あるいはその復元）：
   * ID・位置・速度を保ったまま（断熱膨張なしで急激な質量減少がそのまま N 体軌道へ反映される）入れ替える。
   */
  collapseStar(id: number, spec: NewBodySpec, skipPlacementCheck = false): AddResult {
    const i = this.indexOf(id);
    if (i < 0) return { ok: false, issue: 'invalid' };
    const name = spec.name ?? this.specs[i].name;
    const full = clampSpec({ ...spec, id, name } as BodySpec);
    const d = deriveBody(full);
    if (!skipPlacementCheck && d.radius > this.derived[i].radius) {
      const at: Vec3 = [this.s.x[i], this.s.y[i], this.s.z[i]];
      const issue = this.placementIssue(at, d.radius, id);
      if (issue) return { ok: false, issue };
    }
    const list = this.capture().bodies;
    const { rail: _rail, ...rest } = list[i];
    list[i] = { ...rest, spec: full, tau: 0 };
    this.commit(list);
    return { ok: true, id };
  }

  remove(id: number): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.commit(this.capture().bodies.filter((_, k) => k !== i));
    return true;
  }

  /** パラメータを変える（範囲に収める）。同じ天体への連続した変更は 1 回の「元に戻す」にまとめる */
  update(id: number, patch: Partial<Record<string, number | string>>, timeMs?: number): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    const cur = this.specs[i];
    const p = typeof patch.name === 'string' ? { ...patch, name: patch.name.slice(0, NAME_MAX) } : patch;
    const next = clampSpec({ ...cur, ...p, id: cur.id, class: cur.class } as BodySpec);
    if (JSON.stringify(next) === JSON.stringify(cur)) return false;
    const list = this.capture().bodies;
    list[i] = { ...list[i], spec: next };
    this.commit(list, `param:${id}:${Object.keys(patch).sort().join(',')}`, timeMs);
    return true;
  }

  /** 現在の配置・位置・速度を 1 回分の「元に戻す」に記録する（恒星進化再生の開始前など） */
  pushUndoSnapshot(): void {
    this.history.record(this.capture(this.specs.map((s) => s.id)), {});
  }

  /** 恒星進化の連続再生用：年齢だけを更新し、質量が減ったぶんだけ周囲の軌道を断熱膨張（a·M = 一定）させる */
  setStarAge(id: number, ageYr: number, adiabatic = true): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    const cur = this.specs[i];
    if (cur.class !== 'star') return false;
    const next = clampSpec({ ...cur, ageYr } as BodySpec);
    if (next.class !== 'star' || next.ageYr === cur.ageYr) return false;

    const prevMass = this.derived[i].mass;
    const d = deriveBody(next);
    this.specs[i] = next;
    this.derived[i] = d;
    this.s.mass[i] = d.mass;

    if (adiabatic && prevMass > 0 && d.mass > 0 && Math.abs(d.mass - prevMass) > 1e-9) {
      const n = this.specs.length;
      const parents = choosePrimaries(
        Array.from({ length: n }, (_, k) => ({
          mass: this.derived[k].mass,
          pos: [this.s.x[k], this.s.y[k], this.s.z[k]] as const,
        })),
      );
      const isRail = new Set(this.active.map((a) => a.i));
      const scaleR = prevMass / d.mass;
      const scaleV = d.mass / prevMass;
      const sx = this.s.x[i];
      const sy = this.s.y[i];
      const sz = this.s.z[i];
      const svx = this.s.vx[i];
      const svy = this.s.vy[i];
      const svz = this.s.vz[i];
      const deltaP: ([number, number, number] | null)[] = new Array(n).fill(null);
      const deltaV: ([number, number, number] | null)[] = new Array(n).fill(null);
      for (let j = 0; j < n; j++) {
        if (j === i || parents[j] !== i || isRail.has(j)) continue;
        deltaP[j] = [(this.s.x[j] - sx) * (scaleR - 1), (this.s.y[j] - sy) * (scaleR - 1), (this.s.z[j] - sz) * (scaleR - 1)];
        deltaV[j] = [(this.s.vx[j] - svx) * (scaleV - 1), (this.s.vy[j] - svy) * (scaleV - 1), (this.s.vz[j] - svz) * (scaleV - 1)];
      }
      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        let curIdx = k;
        let hops = 0;
        while (curIdx >= 0 && !deltaP[curIdx] && hops++ < n) curIdx = parents[curIdx];
        const dp = curIdx >= 0 ? deltaP[curIdx] : null;
        const dv = curIdx >= 0 ? deltaV[curIdx] : null;
        if (dp && dv) {
          this.s.x[k] += dp[0];
          this.s.y[k] += dp[1];
          this.s.z[k] += dp[2];
          this.s.vx[k] += dv[0];
          this.s.vy[k] += dv[1];
          this.s.vz[k] += dv[2];
        }
      }
      if (isRail.size > 0) this.writeRails();
    }

    this.version++;
    return true;
  }

  /** 時刻ジャンプ（朝・昼・夜など）にあわせて惑星の基準自転角だけを進める（位置・速度・編集履歴は変えない） */
  shiftPlanetSpins(deltaSeconds: number): void {
    if (!(deltaSeconds !== 0) || !Number.isFinite(deltaSeconds)) return;
    let changed = false;
    for (let i = 0; i < this.specs.length; i++) {
      const sp = this.specs[i];
      if (sp.class !== 'planet' || !(sp.rotationHours > 0)) continue;
      const dDeg = (deltaSeconds / (sp.rotationHours * 3600)) * 360;
      const spinPhaseDeg = (((sp.spinPhaseDeg + dDeg) % 360) + 360) % 360;
      this.specs[i] = { ...sp, spinPhaseDeg };
      changed = true;
    }
    if (changed) this.version++;
  }

  /**
   * 何個かの天体の値・位置・速度をまとめて変える（1 回の「元に戻す」、ADR 0076 追記 4 の質量移動の早送り）。
   * spec は丸ごと入れ替え（番号はそのまま、種類が同じなら名前も）。重なりの確認はしない
   */
  applyChanges(changes: readonly { id: number; spec?: NewBodySpec; pos?: Vec3; vel?: Vec3 }[]): boolean {
    const list = this.capture().bodies;
    const moved: number[] = [];
    for (const c of changes) {
      const i = this.indexOf(c.id);
      if (i < 0) return false;
      const cur = list[i];
      const spec = c.spec ? clampSpec({ ...c.spec, id: c.id, name: c.spec.name ?? (c.spec.class === cur.spec.class ? cur.spec.name : '') } as BodySpec) : cur.spec;
      const { rail: _rail, ...rest } = cur;
      list[i] = { ...(c.pos || c.vel ? rest : cur), spec, pos: c.pos ? [...c.pos] : cur.pos, vel: c.vel ? [...c.vel] : cur.vel };
      if (c.pos || c.vel) moved.push(c.id);
    }
    this.commit(list, undefined, undefined, moved);
    return true;
  }

  /** 位置・速度を置き直す（ドラッグ・「円軌道にする」。円軌道は normal の面の中） */
  setMotion(id: number, pos: Vec3 | null, vel: Vec3 | 'circular' | null, key?: string, timeMs?: number, normal: Vec3 = [0, 1, 0]): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    const list = this.capture().bodies;
    const p = pos ?? list[i].pos;
    const v = vel === 'circular' ? this.circularVelocity(p, normal, this.derived[i].mass, id) : (vel ?? list[i].vel);
    list[i] = { ...list[i], pos: [...p], vel: [...v], rail: undefined };
    this.commit(list, key, timeMs, [id]);
    return true;
  }

  /**
   * ドラッグで位置だけを動かす（速度は変えない、ADR 0017 §2.2）。他の天体と重なる位置へは動かさず、理由を返す。
   * 1 回のドラッグは同じ key と同じ timeMs（つかんだ時刻）で呼ぶと 1 回の「元に戻す」にまとまる。
   */
  move(id: number, pos: Vec3, key: string, timeMs: number): PlaceIssue | null {
    const i = this.indexOf(id);
    if (i < 0) return 'invalid';
    const issue = this.placementIssue(pos, this.derived[i].radius, id);
    if (issue) return issue;
    this.setMotion(id, pos, null, key, timeMs);
    return null;
  }

  /** 2.5PN の放射反作用（重力波）の入り切り。元に戻すの記録に入る */
  setRadiationReaction(on: boolean): void {
    if (on === this.rr) return;
    this.history.record(this.capture());
    this.rr = on;
    this.makeIntegrator();
    this.version++;
  }

  setOnePN(on: boolean): void {
    if (on === this.onePN) return;
    this.history.record(this.capture());
    this.onePN = on;
    this.makeIntegrator();
    this.version++;
  }

  undo(): boolean {
    const prev = this.history.undo(this.capture(this.history.peekUndo()?.restoreMotion));
    if (!prev) return false;
    this.applyEdit(prev);
    return true;
  }

  redo(): boolean {
    const next = this.history.redo(this.capture(this.history.peekRedo()?.restoreMotion));
    if (!next) return false;
    this.applyEdit(next);
    return true;
  }

  // ── 時間 ──────────────────────────────────────────────────

  private contactPair(): [number, number] | null {
    const s = this.s;
    const n = s.count;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const rr = Math.max(this.contactDist[i * n + j], this.tidalDist[i * n + j]);
        if (rr <= 0) continue;
        const d = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i], s.z[j] - s.z[i]);
        if (d < rr) {
          // 潮汐破壊の距離の内側でも、束縛された軌道で恒星がロッシュ・ローブを少しあふれているだけなら質量移動（壊さない）
          const st = this.tdeStar[i * n + j] - 1;
          if (st >= 0 && d >= this.contactDist[i * n + j] && this.gentleTransfer(st, st === i ? j : i, d)) continue;
          return [i, j];
        }
      }
    }
    return null;
  }

  private copyState(src: NBodyState, dst: NBodyState): void {
    dst.time = src.time;
    dst.x.set(src.x);
    dst.y.set(src.y);
    dst.z.set(src.z);
    dst.vx.set(src.vx);
    dst.vy.set(src.vy);
    dst.vz.set(src.vz);
  }

  /**
   * 時間を dt（t₀）だけ進める。接触したらその時刻で止める。
   * dt < 0 は過去へ（ADR 0033）：ニュートン重力も 1PN（EIH）の加速度も速度の偶関数なので運動方程式は時間反転に対称。
   * 速度を反転して |dt| 進め、速度を戻して時刻・固有時間を逆向きに数える（接触していれば外して戻る）
   */
  advance(dt: number): WorldAdvance {
    if (dt < 0 && Number.isFinite(dt)) return this.advanceBackward(-dt);
    return this.advanceForward(dt);
  }

  private flipVelocities(): void {
    const s = this.s;
    for (let i = 0; i < s.count; i++) {
      s.vx[i] = -s.vx[i];
      s.vy[i] = -s.vy[i];
      s.vz[i] = -s.vz[i];
    }
  }

  private advanceBackward(d: number): WorldAdvance {
    // 出来事の時刻ごとに区切って戻り、出来事の時刻で元の天体に戻す
    let left = d;
    let r: WorldAdvance = { contact: null, maxCompactness: this.maxCompactness() };
    for (let guard = 0; guard < 1000 && left > 0; guard++) {
      const ev = this.eventLog[this.eventLog.length - 1];
      const t = this.s.time;
      const toEv = ev && ev.time <= t && ev.time >= t - left ? t - ev.time : -1;
      const chunk = toEv >= 0 ? toEv : left;
      if (chunk > 0) {
        r = this.backwardChunk(chunk);
        if (r.contact) return r;
      }
      left -= chunk;
      if (toEv >= 0) {
        this.s.time = ev.time;
        this.revertEvent();
      } else break;
    }
    return r;
  }

  private backwardChunk(d: number): WorldAdvance {
    this.contact = null;
    const t0 = this.s.time;
    const tau0 = this.tau.slice();
    this.flipVelocities();
    this.integrator.reset();
    this.railSign = -1;
    this.railT0 = t0;
    this.reversing = true;
    this.force.rrSign = -1;
    let r: WorldAdvance;
    try {
      r = this.advanceForward(d);
    } finally {
      this.railSign = 1;
      this.reversing = false;
      this.force.rrSign = 1;
    }
    this.flipVelocities();
    this.integrator.reset();
    const elapsed = this.s.time - t0;
    this.s.time = t0 - elapsed;
    for (let i = 0; i < this.tau.length; i++) this.tau[i] = tau0[i] - (this.tau[i] - tau0[i]);
    this.writeRails();
    this.writeTripTau();
    const hit = r.contact;
    if (hit) this.contact = { ...hit, time: this.s.time };
    return { contact: this.contact, maxCompactness: r.maxCompactness };
  }

  /** rails の天体の位置・速度を、親の今の状態とデータ（今の日時）から書く */
  private writeRails(): void {
    if (this.active.length === 0) return;
    const s = this.s;
    const t = this.railT0 + this.railSign * (s.time - this.railT0);
    const date = this.dateMsAt(this.railSign > 0 ? s.time : t);
    for (const a of this.active) {
      const st = railStateClamped(a.src, date);
      s.x[a.i] = s.x[a.parent] + st.pos[0];
      s.y[a.i] = s.y[a.parent] + st.pos[1];
      s.z[a.i] = s.z[a.parent] + st.pos[2];
      s.vx[a.i] = s.vx[a.parent] + this.railSign * st.vel[0];
      s.vy[a.i] = s.vy[a.parent] + this.railSign * st.vel[1];
      s.vz[a.i] = s.vz[a.parent] + this.railSign * st.vel[2];
    }
  }

  private blankState(n: number, mass: Float64Array): NBodyState {
    const st = createState([]);
    Object.assign(st, { count: n, mass, x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n) });
    Object.assign(st, { vx: new Float64Array(n), vy: new Float64Array(n), vz: new Float64Array(n) });
    return st;
  }

  private advanceForward(dt: number, depth = 0): WorldAdvance {
    if (this.contact || !(dt > 0) || this.s.count === 0) {
      if (!this.contact && dt > 0 && this.s.count === 0) this.s.time += dt;
      return { contact: this.contact, maxCompactness: this.maxCompactness() };
    }
    const n = this.s.count;
    const end = this.s.time + dt;
    // 積分する天体（rails を除く）。rails がなければ状態そのもの
    const railMask = new Uint8Array(n);
    for (const a of this.active) railMask[a.i] = 1;
    const dyn = Array.from({ length: n }, (_, i) => i).filter((i) => !railMask[i]);
    const subset = dyn.length < n;
    let work = this.s;
    if (subset) {
      work = this.blankState(dyn.length, Float64Array.from(dyn, (i) => this.s.mass[i]));
      work.time = this.s.time;
      dyn.forEach((i, k) => {
        work.x[k] = this.s.x[i];
        work.y[k] = this.s.y[i];
        work.z[k] = this.s.z[i];
        work.vx[k] = this.s.vx[i];
        work.vy[k] = this.s.vy[i];
        work.vz[k] = this.s.vz[i];
      });
      this.integrator.reset();
    }
    /** 積分の状態を全体の状態へ写し、rails を書く */
    const sync = (w: NBodyState) => {
      if (!subset) return;
      const s = this.s;
      s.time = w.time;
      dyn.forEach((i, k) => {
        s.x[i] = w.x[k];
        s.y[i] = w.y[k];
        s.z[i] = w.z[k];
        s.vx[i] = w.vx[k];
        s.vy[i] = w.vy[k];
        s.vz[i] = w.vz[k];
      });
      this.writeRails();
    };
    const m = work.count;
    // 非重力の力（ADR 0075）：積分する天体の並びで
    this.ngForce.setLayout(
      Float64Array.from(dyn, (i) => {
        const sp = this.specs[i];
        return sp.class === 'comet' ? (sp.ngBeta ?? 0) : 0;
      }),
      Uint8Array.from(dyn, (i) => (this.specs[i].class === 'star' ? 1 : 0)),
    );
    const prev = this.blankState(m, work.mass);
    this.copyState(work, prev);
    let split: [number, number] | null = null;
    let rates = Float64Array.from({ length: n }, (_, i) => this.rateAt(i));
    const prevTau = this.tau.slice();
    let lastT = this.s.time;
    let hit: [number, number] | null = null;
    if (m > 0) {
      this.integrator.advance(work, dt, (w) => {
        sync(w);
        hit = this.contactPair();
        if (hit) return true;
        const h = w.time - lastT;
        const next = Float64Array.from({ length: n }, (_, i) => this.rateAt(i));
        for (let i = 0; i < n; i++) this.tau[i] += 0.5 * (rates[i] + next[i]) * h;
        rates = next;
        lastT = w.time;
        this.copyState(w, prev);
        prevTau.set(this.tau);
        // 彗星の分裂（ADR 0075）：惑星に最も近づいた所で止める
        if (!this.reversing && depth < 64) {
          split = this.splitDue();
          if (split) return true;
        }
        return false;
      });
      sync(work);
    }
    if (!hit && split) {
      this.integrator.reset();
      this.applySplit(split[0], split[1]);
      const rest = end - this.s.time;
      return rest > 0 ? this.advanceForward(rest, depth + 1) : { contact: null, maxCompactness: this.maxCompactness() };
    }
    if (hit) {
      // 二分法で接触の時刻へ詰める：prev（直前に受理した状態）から、接触しない最長の時間だけ進めた状態にする
      const span = work.time - prev.time;
      let lo = 0;
      let hi = span;
      const trial = this.blankState(m, work.mass);
      const at = (d: number) => {
        this.copyState(prev, trial);
        this.integrator.reset();
        if (d > 0) this.integrator.advance(trial, d);
        if (subset) sync(trial);
        else this.copyState(trial, this.s);
      };
      for (let k = 0; k < 40 && hi - lo > 1e-12 * Math.max(1, span); k++) {
        const mid = 0.5 * (lo + hi);
        at(mid);
        if (this.contactPair()) hi = mid;
        else lo = mid;
      }
      at(hi);
      this.integrator.reset();
      const setTau = () => {
        const h = this.s.time - prev.time;
        for (let i = 0; i < n; i++) this.tau[i] = prevTau[i] + rates[i] * h;
      };
      setTau();
      const [a, b] = this.contactPair() ?? (hit as [number, number]);
      // 規則を当てはめる（接触の直前の状態で）。当てはまらなければ止める（未計算）
      if (!this.reversing && depth < 64 && this.ruleApplies(a, b)) {
        at(lo);
        this.integrator.reset();
        setTau();
        this.applyContactRule(a, b);
        const rest = end - this.s.time;
        return rest > 0 ? this.advanceForward(rest, depth + 1) : { contact: null, maxCompactness: this.maxCompactness() };
      }
      this.contact = { a: this.specs[a].id, b: this.specs[b].id, time: this.s.time };
    }
    if (subset) this.integrator.reset();
    this.writeTripTau();
    return { contact: this.contact, maxCompactness: this.maxCompactness() };
  }

  // ── 相互作用の規則（ADR 0044） ─────────────────────────────

  private pairBody(i: number) {
    return { cls: this.specs[i].class, mass: this.derived[i].mass, radius: this.derived[i].radius };
  }

  /** 接触の規則で、いま適用できる結果か（swallow・merge。潮汐破壊などは 6D-3 以降） */
  /**
   * 恒星 st が相手 o のまわりの束縛された軌道にいて、ロッシュ・ローブ（Eggleton、今の間隔 d）の RLOF_MAX_FILL 倍より小さい（ADR 0076 追記 4）。
   * 小さい質量比では、ローブをちょうど満たす恒星はいつも流体のロッシュ限界 2.44 R (M/m)^(1/3) の内側にある（r_L ≈ 0.49 q^(1/3) a）ので、
   * これを潮汐破壊にしないため。放物線・双曲線で入ってくる恒星と、ローブの 1.5 倍より深く入った恒星は今までどおり壊す [APPROXIMATION]
   */
  private gentleTransfer(st: number, o: number, d: number): boolean {
    const s = this.s;
    const vx = s.vx[st] - s.vx[o];
    const vy = s.vy[st] - s.vy[o];
    const vz = s.vz[st] - s.vz[o];
    const M = s.mass[st] + s.mass[o];
    if (!((vx * vx + vy * vy + vz * vz) / 2 - M / d < 0)) return false;
    return this.derived[st].radius < RLOF_MAX_FILL * rocheLobeRadius(s.mass[st] / s.mass[o]) * d;
  }

  private ruleApplies(i: number, j: number): boolean {
    if (this.tidalAt(i, j) > 0) return true;
    const o = contactOutcome(this.pairBody(i), this.pairBody(j)).outcome;
    return o === 'swallow' || o === 'merge' || o === 'atmospheric_entry';
  }

  private tidalAt(i: number, j: number): number {
    const n = this.s.count;
    return this.tidalDist[Math.min(i, j) * n + Math.max(i, j)] ?? 0;
  }

  /** 潮汐破壊（ADR 0044 §4）：恒星を消し、BH のまわりの破片の流れにする。BH の質量・速度は変えない（破片が運動量を持つ）[APPROXIMATION] */
  private applyTidal(i: number, j: number): void {
    const res = interactionOutcome('tidal', this.pairBody(i), this.pairBody(j));
    const bh = res.absorber === 0 ? i : j;
    const st = bh === i ? j : i;
    const list = this.capture().bodies;
    const before = [list[bh], list[st]].map((b) => ({ ...b, pos: [...b.pos] as Vec3, vel: [...b.vel] as Vec3 }));
    const x0 = sub(list[st].pos, list[bh].pos);
    const v0 = sub(list[st].vel, list[bh].vel);
    const stream = makeStream({
      id: this.nextStreamId++,
      hostId: this.specs[bh].id,
      starId: this.specs[st].id,
      t0: this.s.time,
      bhMass: this.derived[bh].mass,
      starMass: this.derived[st].mass,
      starRadius: this.derived[st].radius,
      x0,
      v0,
    });
    const idBh = this.specs[bh].id;
    const idSt = this.specs[st].id;
    this.rebuild(list.filter((_, k) => k !== st));
    this.streamList.push(stream);
    this.eventLog.push({ time: this.s.time, outcome: 'tidal_disruption', ruleId: res.rule?.id ?? '', ids: [idBh, idSt], resultIds: [idBh], specs: [before[0].spec, before[1].spec], before, streamId: stream.id });
    this.eventSerial++;
  }

  /** 彗星 i の破片の数（規則の数。核の半径の下限 0.1 km と天体の数の上限で減らす） */
  private breakupCount(i: number, ruleCount = 21): number {
    const spec = this.specs[i];
    if (spec.class !== 'comet') return 0;
    const bySize = Math.floor((spec.radiusKm / BODY_RANGES.comet.radiusKm.min) ** 3 + 1e-9);
    return Math.min(ruleCount, bySize, MAX_BODIES - this.s.count + 1);
  }

  /**
   * 彗星の潮汐分裂（ADR 0044 §5）：核を同じ体積の破片に分け、主天体の向きの直線の上に核の直径の幅で並べる。
   * 速度は核と同じ。主天体の質量・速度は変えない（彗星の質量は無視できる）[APPROXIMATION]
   */
  private applyBreakup(i: number, j: number): void {
    const res = interactionOutcome('tidal', this.pairBody(i), this.pairBody(j));
    const host = res.absorber === 0 ? i : j;
    const cm = host === i ? j : i;
    const spec = this.specs[cm];
    if (spec.class !== 'comet') return;
    const n = this.breakupCount(cm, res.rule?.fragments);
    const list = this.capture().bodies;
    const before = [list[host], list[cm]].map((b) => ({ ...b, pos: [...b.pos] as Vec3, vel: [...b.vel] as Vec3 }));
    const x = sub(list[cm].pos, list[host].pos);
    const r = Math.hypot(...x);
    const u = x.map((c) => c / r) as Vec3;
    const lay = fragmentLayout(n, this.derived[cm].radius);
    const group = this.nextFragGroup++;
    const base = spec.name.trim();
    const frags: EditBody[] = lay.offsets.map((off, k) => {
      const id = this.nextId++;
      this.fragGroup.set(id, group);
      const label = fragmentLabel(k, n);
      const fs: BodySpec = {
        ...spec,
        id,
        name: (base ? `${base} ${label}` : label).slice(0, NAME_MAX),
        radiusKm: spec.radiusKm / Math.cbrt(n),
        absMag: Math.min(BODY_RANGES.comet.absMag.max, spec.absMag + lay.deltaMag),
      };
      const p = list[cm].pos;
      return { spec: fs, pos: [p[0] - u[0] * off, p[1] - u[1] * off, p[2] - u[2] * off], vel: [...list[cm].vel] as Vec3, tau: list[cm].tau };
    });
    const idHost = this.specs[host].id;
    const idCm = spec.id;
    this.rebuild([...list.filter((_, k) => k !== cm), ...frags]);
    this.eventLog.push({ time: this.s.time, outcome: 'breakup', ruleId: res.rule?.id ?? '', ids: [idHost, idCm], resultIds: frags.map((f) => f.spec.id), specs: [before[0].spec, before[1].spec], before });
    this.eventSerial++;
  }

  /**
   * 彗星の分裂の時か（ADR 0075）：割れやすさのある彗星（破片でない）が、いちばん近い惑星（SPLIT_NEAR_AU 以内）に
   * 最も近づいた（距離の変わる速さが負から 0 以上へ）とき、決まった乱数で割れるなら [彗星, 惑星] の番号
   */
  private splitDue(): [number, number] | null {
    const s = this.s;
    const near = SPLIT_NEAR_AU * AU;
    for (let c = 0; c < this.specs.length; c++) {
      const sc = this.specs[c];
      if (sc.class !== 'comet' || !((sc.fragility ?? 0) > 0) || this.fragGroup.has(sc.id)) continue;
      let best = -1;
      let bestD = near;
      for (let p = 0; p < this.specs.length; p++) {
        if (this.specs[p].class !== 'planet') continue;
        const d = Math.hypot(s.x[c] - s.x[p], s.y[c] - s.y[p], s.z[c] - s.z[p]);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (best < 0) continue;
      const key = `${sc.id}:${this.specs[best].id}`;
      const rr = (s.x[c] - s.x[best]) * (s.vx[c] - s.vx[best]) + (s.y[c] - s.y[best]) * (s.vy[c] - s.vy[best]) + (s.z[c] - s.z[best]) * (s.vz[c] - s.vz[best]);
      const before = this.rangeRate.get(key);
      this.rangeRate.set(key, rr);
      if (before === undefined || !(before < 0) || rr < 0) continue;
      const k = this.approachCount.get(sc.id) ?? 0;
      this.approachCount.set(sc.id, k + 1);
      if (splitsAtApproach(sc.id, this.splitCount.get(sc.id) ?? 0, sc.fragility ?? 0)) return [c, best];
    }
    return null;
  }

  /**
   * 彗星の核の一部がはがれる（ADR 0075）：落ちる破片 1 個を惑星の中心へ向かう軌道に（惑星に対する速さは親と同じ）、
   * ほかの破片は演出の速さで離す。親と破片は同じ組（質量なし・組の中ではぶつからない）。親も増光する
   */
  private applySplit(ci: number, pi: number): void {
    const spec = this.specs[ci];
    if (spec.class !== 'comet') return;
    const list = this.capture().bodies;
    const before = [list[pi], list[ci]].map((b) => ({ ...b, pos: [...b.pos] as Vec3, vel: [...b.vel] as Vec3 }));
    const k = this.splitCount.get(spec.id) ?? 0;
    this.splitCount.set(spec.id, k + 1);
    const plan = splitPlan({ id: spec.id, radiusKm: spec.radiusKm, absMag: spec.absMag }, k);
    const time = this.s.time;
    const parent = list[ci];
    const planet = list[pi];
    const group = this.nextFragGroup++;
    this.fragGroup.set(spec.id, group);
    // 狙いの計算に入れる天体：恒星と、その惑星
    const attractors = list
      .map((b, i) => ({ b, i }))
      .filter(({ b, i }) => b.spec.class === 'star' || i === pi)
      .map(({ b, i }) => ({ pos: [...b.pos] as [number, number, number], vel: [...b.vel] as [number, number, number], mass: this.derived[i].mass, isTarget: i === pi }));
    const target = attractors.findIndex((a) => a.isTarget);
    const rel = sub(parent.pos, planet.pos);
    const vrel = Math.hypot(...sub(parent.vel, planet.vel));
    const base = spec.name.trim();
    const labels = 'BCDEFG';
    const kmS = 1 / KM_PER_S_PER_UNIT;
    const frags: EditBody[] = plan.fragments.map((f, n) => {
      const id = this.nextId++;
      this.fragGroup.set(id, group);
      const label = labels[n] ?? String(n + 2);
      const fs: BodySpec = {
        ...spec,
        id,
        name: (base ? `${base} ${label}` : label).slice(0, NAME_MAX),
        radiusKm: f.radiusKm,
        absMag: Math.min(BODY_RANGES.comet.absMag.max, f.absMag),
        burstMag: f.burstMag,
        burstTime: time,
        burstDecayDays: f.burstDecayDays,
        ngBeta: f.ngBeta,
        fragility: 0,
      };
      let vel: Vec3;
      if (f.impactor && target >= 0 && vrel > 0) {
        const T = Math.hypot(...rel) / vrel;
        vel = aimAtPlanet([...parent.pos] as [number, number, number], attractors, target, T).vel as Vec3;
      } else {
        vel = [0, 1, 2].map((a) => parent.vel[a] + f.dir[a] * f.dvKmS * kmS) as Vec3;
      }
      return { spec: clampSpec(fs), pos: [...parent.pos] as Vec3, vel, tau: parent.tau };
    });
    const newParent: EditBody = {
      ...parent,
      spec: clampSpec({ ...spec, burstMag: plan.parentBurstMag, burstTime: time, burstDecayDays: plan.parentBurstDecayDays }),
      pos: [...parent.pos] as Vec3,
      vel: [...parent.vel] as Vec3,
    };
    const idPlanet = this.specs[pi].id;
    this.rebuild([...list.filter((_, i) => i !== ci), newParent, ...frags]);
    this.eventLog.push({ time, outcome: 'split', ruleId: 'comet_split', ids: [idPlanet, spec.id], resultIds: [spec.id, ...frags.map((f) => f.spec.id)], specs: [before[0].spec, before[1].spec], before });
    this.eventSerial++;
  }

  /** 吸い込み：小さい方を消し、大きい方に質量（質量を持つ種類だけ）と運動量を足す。位置は大きい方のまま [APPROXIMATION] */
  private applyContactRule(i: number, j: number): void {
    if (this.tidalAt(i, j) > 0) {
      if (interactionOutcome('tidal', this.pairBody(i), this.pairBody(j)).outcome === 'breakup') this.applyBreakup(i, j);
      else this.applyTidal(i, j);
      return;
    }
    const res = contactOutcome(this.pairBody(i), this.pairBody(j));
    let outcome = res.outcome;
    let entry: EntryInfo | undefined;
    if (outcome === 'atmospheric_entry') {
      const host = res.absorber === 0 ? i : j;
      entry = this.entryInfo(host, host === i ? j : i);
      // 大気のない惑星（月など）には吸い込みとして落ちる
      if (!entry) outcome = 'swallow';
    }
    // 合体は重い方の id を残す
    const big = res.outcome === 'merge' ? (this.derived[i].mass >= this.derived[j].mass ? i : j) : res.absorber === 0 ? i : j;
    const small = big === i ? j : i;
    const list = this.capture().bodies;
    const before = [list[big], list[small]].map((b) => ({ ...b, pos: [...b.pos] as Vec3, vel: [...b.vel] as Vec3 }));
    const mb = this.derived[big].mass;
    const ms = this.derived[small].mass;
    const railBig = this.active.some((a) => a.i === big);
    let vel = list[big].vel;
    if (!railBig && mb + ms > 0) {
      const vs = list[small].vel;
      vel = [0, 1, 2].map((k) => (mb * vel[k] + ms * vs[k]) / (mb + ms)) as Vec3;
    }
    const spec = list[big].spec;
    let nextSpec = 'mass' in spec && ms > 0 ? clampSpec({ ...spec, mass: spec.mass + ms } as BodySpec) : spec;
    let pos = list[big].pos;
    let nsMerger: NsMergerInfo | undefined;
    if (res.outcome === 'merge' && spec.class === 'black_hole') {
      // BH の合体（ADR 0044 §3）：重心に、放射した分を引いた質量と、合体のスピン。反跳は入れない [APPROXIMATION]
      const ps = list[small].pos;
      pos = [0, 1, 2].map((k) => (mb * pos[k] + ms * ps[k]) / (mb + ms)) as Vec3;
      nextSpec = clampSpec({ ...spec, mass: remnantMass(mb, ms), spin: remnantSpin(mb, ms) });
    } else if (res.outcome === 'merge' && spec.class === 'neutron_star') {
      // 中性子星どうしの合体（ADR 0087）：重心位置に統合し、残骸質量に応じて重い中性子星または BH へ崩壊。反跳は入れない [APPROXIMATION]
      const ps = list[small].pos;
      pos = [0, 1, 2].map((k) => (mb * pos[k] + ms * ps[k]) / (mb + ms)) as Vec3;
      const smallSpec = list[small].spec;
      const r2Km = smallSpec.class === 'neutron_star' ? smallSpec.radiusKm : spec.radiusKm;
      const spin2Hz = smallSpec.class === 'neutron_star' ? smallSpec.spinHz : spec.spinHz;
      const out = nsMergerOutcome(mb, ms, spec.radiusKm, r2Km, spec.spinHz, spin2Hz);
      nsMerger = {
        remnantClass: out.remnantClass,
        regime: out.regime,
        massSolar: out.remnantMassSolar,
        spin: out.remnantSpin,
        uncertain: out.uncertain,
      };
      if (out.remnantClass === 'black_hole') {
        nextSpec = clampSpec({ id: spec.id, name: '', class: 'black_hole', mass: out.remnantMassSolar, spin: out.remnantSpin, disk: 0, diskTiltDeg: 0, jet: 0 });
      } else {
        nextSpec = clampSpec({ ...spec, mass: out.remnantMassSolar, radiusKm: out.remnantRadiusKm, spinHz: out.remnantSpinHz });
      }
    }
    if (res.outcome === 'merge') {
      const { rail: _rail, ...bigBase } = list[big];
      list[big] = { ...bigBase, spec: nextSpec, vel, pos };
    } else {
      list[big] = { ...list[big], spec: nextSpec, vel, pos };
    }
    const idBig = this.specs[big].id;
    const idSmall = this.specs[small].id;
    this.rebuild(list.filter((_, k) => k !== small));
    const rec: EventRecord = { time: this.s.time, outcome, ruleId: res.rule?.id ?? '', ids: [idBig, idSmall], resultIds: [idBig], specs: [before[0].spec, before[1].spec], before };
    if (entry) rec.entry = entry;
    if (nsMerger) rec.nsMerger = nsMerger;
    this.eventLog.push(rec);
    this.eventSerial++;
  }

  /**
   * 大気突入の値（ADR 0044 §6）。惑星の気候の区分（ADR 0024、恒星の光度と距離から）が airless なら undefined。
   * 速さ・角度は接触の時刻（地表）の相対速度 [APPROXIMATION：大気の上端 100 km との差は無視]。
   */
  private entryInfo(host: number, imp: number): EntryInfo | undefined {
    const hp = this.position(this.specs[host].id);
    const stars = this.specs.flatMap((sp, k) => {
      const L = this.derived[k].luminosity;
      if (sp.class !== 'star' || L === null) return [];
      const q = this.position(sp.id);
      const peak = Math.max(L, peakLuminositySolar(trackForMass(sp.initialMass), sp.ageYr));
      return [{ luminosity: L, peak, distanceAu: Math.hypot(q[0] - hp[0], q[1] - hp[1], q[2] - hp[2]) / AU }];
    });
    // 失った大気は戻らない（ADR 0085）：それまでのいちばん強い光で大気の有無を決める
    const peakS = insolationEarth(stars.map((st) => ({ luminosity: st.peak, distanceAu: st.distanceAu })));
    const climate = planetClimate(this.derived[host].mass / EARTH_MASS, this.derived[host].radius / KM, insolationEarth(stars), peakS);
    if (climate.regime === 'airless') return undefined;
    const x = this.relative(this.specs[imp].id, this.specs[host].id);
    const hv = this.velocity(this.specs[host].id);
    const iv = this.velocity(this.specs[imp].id);
    const v = [iv[0] - hv[0], iv[1] - hv[1], iv[2] - hv[2]];
    const sp = Math.hypot(v[0], v[1], v[2]);
    const r = Math.hypot(...x);
    const down = sp > 0 && r > 0 ? -(v[0] * x[0] + v[1] * x[1] + v[2] * x[2]) / (sp * r) : 1;
    const radiusM = this.derived[imp].radius * R_SUN_M;
    const massKg = (this.derived[imp].mass * GM_SUN_SI) / 6.6743e-11;
    const vol = (4 / 3) * Math.PI * radiusM ** 3;
    return {
      speedKmS: sp * KM_PER_S_PER_UNIT,
      angleDeg: (Math.asin(Math.min(1, Math.max(-1, down))) * 180) / Math.PI,
      diameterM: 2 * radiusM,
      densityKgM3: vol > 0 ? massKg / vol : 0,
      massKg,
      regime: climate.regime,
    };
  }

  /** いちばん新しい出来事を取り消す（関わった天体を出来事の直前に戻す） */
  private revertEvent(): void {
    const ev = this.eventLog.pop();
    if (!ev) return;
    // 彗星の分裂（ADR 0075）：親を組から外し、割れた回数を戻す
    if (ev.outcome === 'split') {
      const id = ev.ids[1];
      this.fragGroup.delete(id);
      this.splitCount.set(id, Math.max(0, (this.splitCount.get(id) ?? 1) - 1));
    }
    if (ev.streamId !== undefined) this.streamList = this.streamList.filter((s) => s.id !== ev.streamId);
    const gone = new Set([...ev.ids, ...ev.resultIds]);
    const list = this.capture().bodies.filter((b) => !gone.has(b.spec.id));
    list.push(...ev.before.map((b) => ({ ...b, pos: [...b.pos] as Vec3, vel: [...b.vel] as Vec3 })));
    list.sort((x, y) => x.spec.id - y.spec.id);
    this.rebuild(list);
  }

  // ── 巻き戻し ──────────────────────────────────────────────

  snapshot(): WorldSnapshot {
    return {
      time: this.s.time,
      bodies: this.capture().bodies.map((b) => ({ id: b.spec.id, pos: b.pos, vel: b.vel, tau: b.tau })),
    };
  }

  /**
   * 時刻と運動の状態を戻す（配置は変えない：あとから置いた天体は今の状態のまま、外した天体は戻らない）。
   * 積分器は作り直す（適応刻みの幅の履歴を捨てる）：同じスナップショットからは何度でも同じ結果になる（撮影、ADR 0018 §2.2）
   */
  restore(snap: WorldSnapshot): void {
    // スナップショットより後の出来事を取り消す（消えた天体が戻る）
    while (this.eventLog.length > 0 && this.eventLog[this.eventLog.length - 1].time > snap.time) this.revertEvent();
    const saved = new Map(snap.bodies.map((b) => [b.id, b]));
    const list = this.capture().bodies.map((b) => {
      const v = saved.get(b.spec.id);
      return v ? { spec: b.spec, pos: [...v.pos] as Vec3, vel: [...v.vel] as Vec3, tau: v.tau } : b;
    });
    this.s.time = snap.time;
    this.makeIntegrator();
    this.rebuild(list);
  }

  // ── シーン JSON ───────────────────────────────────────────

  toScene(): SceneDoc {
    const doc = emptyScene();
    doc.gravity.onePN = this.onePN;
    if (this.rr) doc.gravity.radiationReaction = true;
    const list = this.capture().bodies;
    doc.bodies = list.map((b) => ({ spec: { ...b.spec }, position: b.pos, velocity: b.vel }));
    const rails = list.filter((b) => b.rail).map((b) => ({ id: b.spec.id, key: b.rail!.key, parent: b.rail!.parent }));
    if (rails.length > 0) doc.rails = rails;
    return doc;
  }

  /** シーンを読み込む（時刻 0、元に戻すの履歴は消す） */
  load(doc: SceneDoc): void {
    this.onePN = doc.gravity.onePN;
    this.rr = doc.gravity.radiationReaction === true;
    this.makeIntegrator();
    this.s = createState([]);
    const ep = doc.epoch ? parseEpoch(doc.epoch) : null;
    this.epochMs = ep ? Date.parse(ep) : J2000_MS;
    const rails = new Map((doc.rails ?? []).map((r) => [r.id, { key: r.key, parent: r.parent }]));
    this.fragGroup.clear();
    this.rebuild(doc.bodies.map((b) => ({ spec: clampSpec(b.spec), pos: [...b.position], vel: [...b.velocity], tau: 0, rail: rails.get(b.spec.id) })));
    this.s.time = 0;
    this.nextId = Math.max(0, ...doc.bodies.map((b) => b.spec.id)) + 1;
    this.history.clear();
    this.eventLog = [];
    this.streamList = [];
  }

  /** 内部確認用：今の状態での接触の組（テスト・表示用） */
  overlapping(): [number, number] | null {
    const p = this.contactPair();
    return p ? [this.specs[p[0]].id, this.specs[p[1]].id] : null;
  }
}
