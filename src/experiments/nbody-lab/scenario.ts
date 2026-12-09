/**
 * nbody-lab の 4 つの再生シナリオ（three.js 非依存・決定的）。
 * advance(dt) の dt は画面（映像）の秒。同じ dt の列なら同じ状態になる（撮影モードの再現性）。
 *
 * 単位系：
 *   BinarySim     ：G = c = M（全質量）= 1。長さ GM/c²、時間 GM/c³
 *   PrecessionSim ：G = M = 1、軌道長半径 a = 1、c = cOverV
 *   TdeSim        ：潮汐半径 r_t = 1、G M_BH = 1（表示単位）。物理量は src/physics/tde.ts（SI）
 *   ThreeBodySim  ：G = 1
 * 座標系：軌道面は物理の xy。描画では (x, y) → シーンの (x, 0, −y)。
 */
import {
  DormandPrince45Integrator,
  NewtonianGravity,
  Yoshida4Integrator,
  angularMomentum,
  createState,
  keplerOrbitState,
  separation,
  totalEnergy,
  type IntegratorKind,
  type NBodyIntegrator,
  type NBodyState,
} from '../../physics/nbodyIntegrators';
import {
  FIGURE_EIGHT,
  PostNewtonianGravity,
  circularBinaryState,
  figureEightState,
  gwFrequency,
  precessionPerOrbit,
} from '../../physics/postNewtonian';
import {
  TDE_DEBRIS_COUNT,
  energySpread,
  fallbackRate,
  fallbackTimeSec,
  generateDebris,
  horizonRadiusM,
  tdeOutcome,
  tidalRadiusM,
  type TdeDebris,
  type TdeOutcome,
} from '../../physics/tde';
import type { NbodySystemId, NbodyViewId } from './params';

export interface NbodySettings {
  integrator: IntegratorKind;
  onePN: boolean;
  cOverV: number;
  massRatio: number;
  bhMassSolar: number;
  penetration: number;
  system: NbodySystemId;
}

/** 速度依存（1PN）・散逸（2.5PN）の力があるシーンは適応積分器に固定する（SPEC §12） */
export function integratorLocked(view: NbodyViewId, onePN: boolean): boolean {
  return view === 'binary_bh' || (view === 'precession' && onePN);
}

/** 軌跡の点列（新しい点が古い点を上書きする） */
export class TrailBuffer {
  private readonly data: Float64Array;
  private next = 0;
  length = 0;

  constructor(readonly capacity: number) {
    this.data = new Float64Array(2 * capacity);
  }

  push(x: number, y: number): void {
    this.data[2 * this.next] = x;
    this.data[2 * this.next + 1] = y;
    this.next = (this.next + 1) % this.capacity;
    this.length = Math.min(this.length + 1, this.capacity);
  }

  /** 古い順にシーン座標 (x, 0, −y) を書き、点の数を返す */
  copyTo(out: Float32Array): number {
    const start = (this.next - this.length + this.capacity) % this.capacity;
    for (let i = 0; i < this.length; i++) {
      const j = (start + i) % this.capacity;
      out[3 * i] = this.data[2 * j];
      out[3 * i + 1] = 0;
      out[3 * i + 2] = -this.data[2 * j + 1];
    }
    return this.length;
  }
}

// ───────────────────────────── 連星 BH（2.5PN） ─────────────────────────────

/** 初期の距離と合体とみなす距離 [GM/c²]。合体直前の PN 近似は破綻する [APPROXIMATION] */
export const BINARY_START_SEPARATION = 14;
export const BINARY_MERGE_SEPARATION = 5;
/** 画面 1 秒あたりの時間 [GM/c³]（質量比が小さいと合体が遅いので少し速める） */
const BINARY_RATE = 110;
export const WAVE_SAMPLES = 128;
/** 重力波の履歴の間隔 [GM/c³] */
export const WAVE_SAMPLE_DT = 4;
const BINARY_TRAIL_DT = 3;
const BINARY_TRAIL_POINTS = 220;
/** 表示上のリングダウンの減衰時間 [GM/c³]（実際の準固有振動より長い）[ILLUSTRATIVE] */
const RINGDOWN_WAVE_TAU = 90;

export class BinarySim {
  readonly integratorKind: IntegratorKind = 'dopri45';
  readonly state: NBodyState;
  readonly eta: number;
  readonly trails = [new TrailBuffer(BINARY_TRAIL_POINTS), new TrailBuffer(BINARY_TRAIL_POINTS)];
  /** 重力波の履歴（新しい順に [A cos 2φ, A sin 2φ]） */
  readonly wave = new Float32Array(2 * WAVE_SAMPLES);
  readonly playbackRate: number;
  time = 0;
  /** 軌道位相 [rad] */
  phase = 0;
  merged = false;
  ringdownAgeS = 0;
  remnantMass = 1;
  private mergeTime = 0;
  private mergeStrain = 0;
  private nextWave = WAVE_SAMPLE_DT;
  private nextTrail = 0;
  private readonly integrator: NBodyIntegrator;

  constructor(settings: Pick<NbodySettings, 'massRatio' | 'onePN'>) {
    const m1 = 1 / (1 + settings.massRatio);
    const m2 = 1 - m1;
    this.eta = m1 * m2;
    const params = {
      G: 1,
      c: 1,
      m1,
      m2,
      separation: BINARY_START_SEPARATION,
      onePN: settings.onePN,
      radiationReaction: true,
    };
    this.state = circularBinaryState(params);
    this.integrator = new DormandPrince45Integrator(new PostNewtonianGravity(params), { rtol: 1e-9, atol: 1e-11, maxSteps: 20000 });
    this.playbackRate = BINARY_RATE * Math.min(2, Math.sqrt(0.25 / this.eta));
  }

  get separation(): number {
    return this.merged ? 0 : separation(this.state, 0, 1);
  }

  /** f_GW [c³/GM] */
  get gwFrequency(): number {
    return gwFrequency(this.state);
  }

  /** 合体距離でのニュートン周波数に対する比（0〜1、合体後は 1） */
  get gwFrequencyNorm(): number {
    if (this.merged) return 1;
    const ref = Math.sqrt(1 / BINARY_MERGE_SEPARATION ** 3) / Math.PI;
    return Math.min(1, this.gwFrequency / ref);
  }

  /** 四重極の振幅 h ∝ η/r の、合体時の等質量を 1 とした比 */
  get strainNorm(): number {
    if (this.merged) return this.mergeStrain * Math.exp(-(this.time - this.mergeTime) / RINGDOWN_WAVE_TAU);
    return Math.min(1, (4 * this.eta * BINARY_MERGE_SEPARATION) / this.separation);
  }

  /** 次の履歴サンプルまでの経過の割合（0〜1） */
  get waveFraction(): number {
    return 1 - (this.nextWave - this.time) / WAVE_SAMPLE_DT;
  }

  /** 重心から見た天体 i の位置（物理の xy） */
  position(i: number): [number, number] {
    const s = this.state;
    const M = s.mass[0] + s.mass[1];
    const cx = (s.mass[0] * s.x[0] + s.mass[1] * s.x[1]) / M;
    const cy = (s.mass[0] * s.y[0] + s.mass[1] * s.y[1]) / M;
    return [s.x[i] - cx, s.y[i] - cy];
  }

  advance(dt: number): void {
    if (!(dt > 0)) return;
    if (this.merged) this.ringdownAgeS += dt;
    const end = this.time + this.playbackRate * dt;
    const touching = (s: NBodyState) => separation(s, 0, 1) <= BINARY_MERGE_SEPARATION;
    while (end - this.time > 1e-9) {
      const chunk = Math.min(end, this.nextWave, this.merged ? end : this.nextTrail + 1e-9) - this.time;
      if (this.merged) {
        // 合体後は残ったブラックホール 1 個。位相は直前の角速度で進める（表示用）
        this.phase += Math.PI * this.gwFrequency * chunk;
        this.time += chunk;
      } else {
        const omega = Math.PI * this.gwFrequency;
        const before = this.state.time;
        const r = this.integrator.advance(this.state, chunk, touching);
        const done = this.state.time - before;
        this.phase += 0.5 * (omega + Math.PI * this.gwFrequency) * done;
        this.time += done;
        if (r.stopped || !r.reached) this.merge();
        if (!this.merged && this.time >= this.nextTrail) {
          for (let i = 0; i < 2; i++) this.trails[i].push(...this.position(i));
          this.nextTrail += BINARY_TRAIL_DT;
        }
      }
      if (this.time >= this.nextWave - 1e-9) {
        this.wave.copyWithin(2, 0);
        const a = this.strainNorm;
        this.wave[0] = a * Math.cos(2 * this.phase);
        this.wave[1] = a * Math.sin(2 * this.phase);
        this.nextWave += WAVE_SAMPLE_DT;
      }
    }
  }

  private merge(): void {
    this.mergeStrain = this.strainNorm;
    this.mergeTime = this.time;
    this.merged = true;
    // 非回転・等質量の合体で放射されるエネルギーは約 4.8 %（数値相対論の値。質量比は η² で外挿）[APPROXIMATION]
    this.remnantMass = 1 - 0.048 * (4 * this.eta) ** 2;
  }
}

// ───────────────────────────── 近点移動（1PN） ─────────────────────────────

export const PRECESSION_ECCENTRICITY = 0.5;
const PRECESSION_RATE = (2 * Math.PI) / 2.6;
const PRECESSION_SAMPLE = (2 * Math.PI) / 180;
const PRECESSION_TRAIL_POINTS = 180 * 14;

export class PrecessionSim {
  readonly integratorKind: IntegratorKind;
  readonly state: NBodyState;
  readonly trail = new TrailBuffer(PRECESSION_TRAIL_POINTS);
  readonly predictedShiftRad: number;
  /** 近点通過の回数 */
  passages = 0;
  private totalShift = 0;
  private lastAngle = 0;
  private pending = 0;
  private readonly integrator: NBodyIntegrator;

  constructor(settings: Pick<NbodySettings, 'integrator' | 'onePN' | 'cOverV'>) {
    const e = PRECESSION_ECCENTRICITY;
    this.state = keplerOrbitState({ G: 1, m1: 1, m2: 1e-7, a: 1, e, startAt: 'apoapsis' });
    this.integratorKind = integratorLocked('precession', settings.onePN) ? 'dopri45' : settings.integrator;
    this.predictedShiftRad = settings.onePN ? precessionPerOrbit(1, 1, e, settings.cOverV) : 0;
    const force = settings.onePN
      ? new PostNewtonianGravity({ G: 1, c: settings.cOverV, onePN: true, radiationReaction: false })
      : new NewtonianGravity(1);
    this.integrator =
      this.integratorKind === 'yoshida4'
        ? new Yoshida4Integrator(force, PRECESSION_SAMPLE / 8)
        : new DormandPrince45Integrator(force, { rtol: 1e-11, atol: 1e-13 });
    this.trail.push(...this.position());
  }

  position(): [number, number] {
    return [this.state.x[1] - this.state.x[0], this.state.y[1] - this.state.y[0]];
  }

  /** 実測した 1 周あたりの近点移動 [rad]（2 回通過するまで null） */
  get measuredShiftRad(): number | null {
    return this.passages > 1 ? this.totalShift / (this.passages - 1) : null;
  }

  private relative(): [number, number, number, number] {
    const s = this.state;
    return [s.x[1] - s.x[0], s.y[1] - s.y[0], s.vx[1] - s.vx[0], s.vy[1] - s.vy[0]];
  }

  advance(dt: number): void {
    if (!(dt > 0)) return;
    this.pending += PRECESSION_RATE * dt;
    while (this.pending >= PRECESSION_SAMPLE) {
      this.pending -= PRECESSION_SAMPLE;
      const a = this.relative();
      this.integrator.advance(this.state, PRECESSION_SAMPLE);
      const b = this.relative();
      this.trail.push(b[0], b[1]);
      const ga = a[0] * a[2] + a[1] * a[3];
      const gb = b[0] * b[2] + b[1] * b[3];
      if (ga < 0 && gb >= 0) this.passPeriapsis(a, b, ga / (ga - gb));
    }
  }

  /** 近点での離心率ベクトル e = (v × h)/μ − r̂（Laplace–Runge–Lenz）の向きを記録する */
  private passPeriapsis(a: readonly number[], b: readonly number[], s: number): void {
    const [x, y, vx, vy] = a.map((v, i) => v + s * (b[i] - v));
    const mu = this.state.mass[0] + this.state.mass[1];
    const h = x * vy - y * vx;
    const r = Math.hypot(x, y);
    const angle = Math.atan2((-vx * h) / mu - y / r, (vy * h) / mu - x / r);
    if (this.passages > 0) this.totalShift += Math.atan2(Math.sin(angle - this.lastAngle), Math.cos(angle - this.lastAngle));
    this.lastAngle = angle;
    this.passages++;
  }
}

// ───────────────────────────── 3 体 ─────────────────────────────

interface SystemDef {
  state: () => NBodyState;
  /** 軌跡の点の間隔と、固定ステップはその何分の 1 か */
  sample: number;
  substeps: number;
  rate: number;
  endTime: number;
}

const SYSTEMS: Record<NbodySystemId, SystemDef> = {
  figure8: { state: figureEightState, sample: FIGURE_EIGHT.period / 240, substeps: 4, rate: FIGURE_EIGHT.period / 5, endTime: Infinity },
  // ピタゴラス 3 体問題（Burrau 1913；Szebehely & Peters 1967）：質量 3, 4, 5 を静止状態から放す。近接遭遇が起きる
  pythagorean: {
    state: () =>
      createState([
        { mass: 3, position: [1, 3, 0], velocity: [0, 0, 0] },
        { mass: 4, position: [-2, -1, 0], velocity: [0, 0, 0] },
        { mass: 5, position: [1, -1, 0], velocity: [0, 0, 0] },
      ]),
    sample: 0.02,
    substeps: 10,
    rate: 2.5,
    endTime: 70,
  },
};
const THREE_BODY_TRAIL_POINTS = 480;

export class ThreeBodySim {
  readonly integratorKind: IntegratorKind;
  readonly state: NBodyState;
  readonly trails: TrailBuffer[];
  readonly fixedStep: number;
  energyError = 0;
  angularError = 0;
  /** 直近に受理した刻み幅 */
  lastStep = 0;
  minSeparation = Infinity;
  finished = false;
  private pending = 0;
  private readonly def: SystemDef;
  private readonly integrator: NBodyIntegrator;
  private readonly e0: number;
  private readonly l0: number;
  private readonly lScale: number;

  constructor(settings: Pick<NbodySettings, 'integrator' | 'system'>) {
    this.def = SYSTEMS[settings.system];
    this.state = this.def.state();
    this.integratorKind = settings.integrator;
    this.fixedStep = this.def.sample / this.def.substeps;
    const force = new NewtonianGravity(1);
    this.integrator =
      this.integratorKind === 'yoshida4'
        ? new Yoshida4Integrator(force, this.fixedStep)
        : new DormandPrince45Integrator(force, { rtol: 1e-11, atol: 1e-13, maxSteps: 20000 });
    this.e0 = totalEnergy(this.state, 1);
    this.l0 = angularMomentum(this.state)[2];
    // 全角運動量がゼロの解があるので、誤差は系の代表的な大きさ M√(GMR) でも割る
    const M = this.state.mass.reduce((a, m) => a + m, 0);
    this.lScale = M * Math.sqrt(M * separation(this.state, 0, 1));
    this.trails = Array.from({ length: this.state.count }, () => new TrailBuffer(THREE_BODY_TRAIL_POINTS));
    this.measure();
  }

  advance(dt: number): void {
    if (!(dt > 0) || this.finished) return;
    this.pending += this.def.rate * dt;
    while (this.pending >= this.def.sample && !this.finished) {
      this.pending -= this.def.sample;
      const r = this.integrator.advance(this.state, this.def.sample);
      if (r.steps > 0) this.lastStep = r.lastStep;
      this.measure();
      if (this.state.time >= this.def.endTime) this.finished = true;
    }
  }

  private measure(): void {
    const s = this.state;
    const e = Math.abs((totalEnergy(s, 1) - this.e0) / this.e0);
    const l = Math.abs(angularMomentum(s)[2] - this.l0) / Math.max(Math.abs(this.l0), this.lScale);
    if (!Number.isFinite(e) || !Number.isFinite(l)) {
      this.finished = true;
      return;
    }
    this.energyError = e;
    this.angularError = l;
    for (let i = 0; i < s.count; i++) {
      this.trails[i].push(s.x[i], s.y[i]);
      for (let j = i + 1; j < s.count; j++) this.minSeparation = Math.min(this.minSeparation, separation(s, i, j));
    }
  }
}

// ───────────────────────────── 潮汐破壊 ─────────────────────────────

/** 表示単位でのエネルギー幅（実際より大きく、束縛破片が画面内を戻るようにする）[ILLUSTRATIVE] */
export const TDE_DISPLAY_SPREAD = 0.15;
/** 表示単位で最も束縛された破片の周期 */
export const TDE_DISPLAY_RETURN = (2 * Math.PI) / (2 * TDE_DISPLAY_SPREAD) ** 1.5;
export const TDE_START_TIME = -9;
const TDE_RATE = 3;
const SECONDS_PER_YEAR = 365.25 * 86400;

/** 太陽型の星（1 M☉, 1 R☉）が放物線軌道でシュワルツシルト BH（χ = 0）に近づく */
export class TdeSim {
  readonly outcome: TdeOutcome;
  readonly tidalRadiusM: number;
  readonly horizonRadiusM: number;
  readonly periapsisM: number;
  /** 地平面半径（表示単位 = r_t） */
  readonly horizon: number;
  /** 近点距離（表示単位） */
  readonly rp: number;
  /** 破壊されるが近点が地平面の内側（破片は戻らない） */
  readonly plunges: boolean;
  readonly fallbackTimeSec: number;
  readonly debris: TdeDebris = generateDebris(TDE_DEBRIS_COUNT, 1644);
  /** 表示時刻（近点通過が 0） */
  tau = TDE_START_TIME;

  constructor(settings: Pick<NbodySettings, 'bhMassSolar' | 'penetration'>) {
    const m = settings.bhMassSolar;
    this.outcome = tdeOutcome(1, 1, m, 0);
    this.tidalRadiusM = tidalRadiusM(1, 1, m);
    this.horizonRadiusM = horizonRadiusM(m, 0);
    this.periapsisM = this.tidalRadiusM / settings.penetration;
    this.horizon = this.horizonRadiusM / this.tidalRadiusM;
    this.rp = 1 / settings.penetration;
    this.plunges = this.outcome === 'disrupted' && this.periapsisM <= this.horizonRadiusM;
    this.fallbackTimeSec = fallbackTimeSec(m, energySpread(m, 1, this.periapsisM));
  }

  /** 近点通過からの実時間 [s]（表示上の周期を t_fb に対応させる） */
  get elapsedSec(): number {
    return (Math.max(this.tau, 0) / TDE_DISPLAY_RETURN) * this.fallbackTimeSec;
  }

  /** フォールバック率 [M☉/年] */
  get fallbackRate(): number {
    if (this.outcome === 'swallowed' || this.plunges) return 0;
    return fallbackRate(this.elapsedSec, this.fallbackTimeSec, 1) * SECONDS_PER_YEAR;
  }

  /** 降着の明るさ（ピークを 1 とした比） */
  get accretionLevel(): number {
    const peak = fallbackRate(this.fallbackTimeSec, this.fallbackTimeSec, 1) * SECONDS_PER_YEAR;
    return this.fallbackRate / peak;
  }

  advance(dt: number): void {
    if (dt > 0) this.tau += TDE_RATE * dt;
  }
}
