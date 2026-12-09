/**
 * N 体の状態と積分器（Milestone 3B, SPEC §8.1, §10.4, §12, ADR 0009）。
 *
 * 単位系：呼び出し側が G と合わせて一貫した単位を選ぶ（G = c = M = 1、G = M = 1、AU・日 など）。
 * 座標系：慣性系のデカルト座標（右手系）。軌道面は通常 xy。
 *
 * 積分器は 2 種類を明確に分離する（SPEC §12）：
 *   - Yoshida4Integrator：固定ステップの 4 次シンプレクティック（H. Yoshida 1990, Phys. Lett. A 150, 262）。
 *     加速度が位置だけで決まる保存系専用。速度依存（1PN）や散逸（2.5PN）の力は受け付けない。
 *   - DormandPrince45Integrator：適応ステップの陽的 Runge–Kutta 5(4)、7 段 FSAL
 *     （Dormand & Prince 1980, J. Comput. Appl. Math. 6, 19）。どの力でも使えるがシンプレクティックではない。
 */

/** 加速度の計算に必要な量（SoA） */
export interface Kinematics {
  count: number;
  mass: Float64Array;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
}

export interface NBodyState extends Kinematics {
  time: number;
}

export interface BodyInit {
  mass: number;
  position: readonly [number, number, number];
  velocity: readonly [number, number, number];
}

export function createState(bodies: readonly BodyInit[]): NBodyState {
  const n = bodies.length;
  const array = (f: (b: BodyInit) => number) => Float64Array.from(bodies, f);
  return {
    count: n,
    time: 0,
    mass: array((b) => b.mass),
    x: array((b) => b.position[0]),
    y: array((b) => b.position[1]),
    z: array((b) => b.position[2]),
    vx: array((b) => b.velocity[0]),
    vy: array((b) => b.velocity[1]),
    vz: array((b) => b.velocity[2]),
  };
}

export function cloneState(s: NBodyState): NBodyState {
  return {
    count: s.count,
    time: s.time,
    mass: s.mass.slice(),
    x: s.x.slice(),
    y: s.y.slice(),
    z: s.z.slice(),
    vx: s.vx.slice(),
    vy: s.vy.slice(),
    vz: s.vz.slice(),
  };
}

export interface ForceModel {
  /** 加速度が速度にも依存する（シンプレクティック分割が使えない） */
  readonly velocityDependent: boolean;
  /** エネルギーを失う（重力波の反作用など） */
  readonly dissipative: boolean;
  accelerations(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void;
}

/** ニュートン重力（軟化なし。完全に重なった組は無視する） */
export class NewtonianGravity implements ForceModel {
  readonly velocityDependent = false;
  readonly dissipative = false;

  constructor(readonly G: number) {}

  accelerations(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void {
    ax.fill(0);
    ay.fill(0);
    az.fill(0);
    for (let i = 0; i < s.count; i++) {
      for (let j = i + 1; j < s.count; j++) {
        const dx = s.x[j] - s.x[i];
        const dy = s.y[j] - s.y[i];
        const dz = s.z[j] - s.z[i];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0) continue;
        const k = this.G / (r2 * Math.sqrt(r2));
        ax[i] += k * s.mass[j] * dx;
        ay[i] += k * s.mass[j] * dy;
        az[i] += k * s.mass[j] * dz;
        ax[j] -= k * s.mass[i] * dx;
        ay[j] -= k * s.mass[i] * dy;
        az[j] -= k * s.mass[i] * dz;
      }
    }
  }
}

export type IntegratorKind = 'yoshida4' | 'dopri45';
export const INTEGRATOR_KINDS: readonly IntegratorKind[] = ['yoshida4', 'dopri45'];

export interface AdvanceResult {
  steps: number;
  rejected: number;
  /** 要求した時間まで進んだ（固定ステップは端数を次回へ持ち越すので常に true） */
  reached: boolean;
  /** stopWhen が成立して止まった */
  stopped: boolean;
  lastStep: number;
  minStep: number;
  maxStep: number;
}

export interface NBodyIntegrator {
  readonly kind: IntegratorKind;
  /** state を duration（≥ 0）だけ進める。stopWhen は受理した各ステップの後に調べる */
  advance(state: NBodyState, duration: number, stopWhen?: (s: NBodyState) => boolean): AdvanceResult;
  /** 状態を外から書き換えたときに内部のキャッシュを捨てる */
  reset(): void;
}

const emptyResult = (): AdvanceResult => ({ steps: 0, rejected: 0, reached: true, stopped: false, lastStep: 0, minStep: Infinity, maxStep: 0 });

function record(r: AdvanceResult, h: number): void {
  r.steps++;
  r.lastStep = h;
  r.minStep = Math.min(r.minStep, h);
  r.maxStep = Math.max(r.maxStep, h);
}

const W1 = 1 / (2 - Math.cbrt(2));
const W0 = -Math.cbrt(2) * W1;
const DRIFT = [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2];
const KICK = [W1, W0, W1];

export class Yoshida4Integrator implements NBodyIntegrator {
  readonly kind = 'yoshida4' as const;
  private pending = 0;
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);
  private az = new Float64Array(0);

  constructor(
    private readonly force: ForceModel,
    readonly fixedStep: number,
  ) {
    if (force.velocityDependent || force.dissipative) {
      throw new Error('Yoshida4Integrator requires a conservative, velocity-independent force model');
    }
    if (!(fixedStep > 0)) throw new RangeError(`invalid step: ${fixedStep}`);
  }

  /** 固定ステップを 1 回（drift–kick の合成） */
  step(s: NBodyState): void {
    if (this.ax.length !== s.count) {
      this.ax = new Float64Array(s.count);
      this.ay = new Float64Array(s.count);
      this.az = new Float64Array(s.count);
    }
    const h = this.fixedStep;
    for (let k = 0; k < 4; k++) {
      const c = DRIFT[k] * h;
      for (let i = 0; i < s.count; i++) {
        s.x[i] += c * s.vx[i];
        s.y[i] += c * s.vy[i];
        s.z[i] += c * s.vz[i];
      }
      if (k === 3) break;
      this.force.accelerations(s, this.ax, this.ay, this.az);
      const d = KICK[k] * h;
      for (let i = 0; i < s.count; i++) {
        s.vx[i] += d * this.ax[i];
        s.vy[i] += d * this.ay[i];
        s.vz[i] += d * this.az[i];
      }
    }
    s.time += h;
  }

  /** 刻み幅は変えない（変えるとシンプレクティック性が失われる）。端数は次回へ持ち越す */
  advance(s: NBodyState, duration: number, stopWhen?: (s: NBodyState) => boolean): AdvanceResult {
    const r = emptyResult();
    this.pending += duration;
    const h = this.fixedStep;
    while (this.pending >= h * (1 - 1e-9)) {
      this.step(s);
      this.pending -= h;
      record(r, h);
      if (stopWhen?.(s)) {
        r.stopped = true;
        this.pending = 0;
        break;
      }
    }
    return r;
  }

  reset(): void {
    this.pending = 0;
  }
}

// Dormand–Prince 5(4) の Butcher 表（自律系なので節点 c_i は不要）
const A: readonly (readonly number[])[] = [
  [],
  [1 / 5],
  [3 / 40, 9 / 40],
  [44 / 45, -56 / 15, 32 / 9],
  [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
  [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656],
  // 7 段目の係数は 5 次解の重みと同じ（FSAL）
  [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84],
];
/** 5 次解 − 4 次解の重み */
const E = [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40];

export interface DormandPrinceOptions {
  /** 絶対・相対許容誤差（位置と速度の各成分） */
  atol?: number;
  rtol?: number;
  initialStep?: number;
  /** advance 1 回あたりの試行ステップ数の上限（超えたら reached = false） */
  maxSteps?: number;
  /** これより小さい刻みが必要になったら打ち切る */
  minStep?: number;
}

interface Stage {
  y: Float64Array;
  view: Kinematics;
}

export class DormandPrince45Integrator implements NBodyIntegrator {
  readonly kind = 'dopri45' as const;
  private readonly atol: number;
  private readonly rtol: number;
  private readonly maxSteps: number;
  private readonly hMin: number;
  private h: number;
  private count = 0;
  private y0 = new Float64Array(0);
  private k: Float64Array[] = [];
  private stage: Stage | null = null;
  private cached: NBodyState | null = null;
  private cachedTime = 0;

  constructor(
    private readonly force: ForceModel,
    options: DormandPrinceOptions = {},
  ) {
    this.atol = options.atol ?? 1e-12;
    this.rtol = options.rtol ?? 1e-10;
    this.maxSteps = options.maxSteps ?? 2_000_000;
    this.hMin = options.minStep ?? 1e-14;
    this.h = options.initialStep ?? 1e-3;
  }

  reset(): void {
    this.cached = null;
  }

  private allocate(s: NBodyState): void {
    if (this.count === s.count) return;
    const n = s.count;
    this.count = n;
    this.y0 = new Float64Array(6 * n);
    this.k = Array.from({ length: 7 }, () => new Float64Array(6 * n));
    const y = new Float64Array(6 * n);
    const part = (i: number) => y.subarray(i * n, (i + 1) * n);
    this.stage = { y, view: { count: n, mass: s.mass, x: part(0), y: part(1), z: part(2), vx: part(3), vy: part(4), vz: part(5) } };
    this.cached = null;
  }

  /** stage.y の状態の時間微分を k に書く */
  private derivative(k: Float64Array): void {
    const { y, view } = this.stage!;
    const n = this.count;
    k.set(y.subarray(3 * n));
    this.force.accelerations(view, k.subarray(3 * n, 4 * n), k.subarray(4 * n, 5 * n), k.subarray(5 * n));
  }

  advance(s: NBodyState, duration: number, stopWhen?: (s: NBodyState) => boolean): AdvanceResult {
    const r = emptyResult();
    if (!(duration > 0)) return r;
    this.allocate(s);
    const n = this.count;
    const { y, view } = this.stage!;
    view.mass = s.mass;
    const parts = [s.x, s.y, s.z, s.vx, s.vy, s.vz];
    parts.forEach((a, i) => this.y0.set(a, i * n));
    const k = this.k;
    if (this.cached !== s || this.cachedTime !== s.time) {
      y.set(this.y0);
      this.derivative(k[0]);
    }

    const target = s.time + duration;
    const eps = 1e-12 * duration;
    for (let attempt = 0; target - s.time > eps; attempt++) {
      if (attempt >= this.maxSteps) {
        r.reached = false;
        break;
      }
      const remaining = target - s.time;
      const clipped = this.h >= remaining;
      const h = clipped ? remaining : this.h;

      for (let stage = 1; stage < 7; stage++) {
        const a = A[stage];
        for (let i = 0; i < 6 * n; i++) {
          let sum = 0;
          for (let j = 0; j < a.length; j++) sum += a[j] * k[j][i];
          y[i] = this.y0[i] + h * sum;
        }
        this.derivative(k[stage]);
      }
      // y は 5 次解（FSAL）
      let err2 = 0;
      for (let i = 0; i < 6 * n; i++) {
        let e = 0;
        for (let j = 0; j < 7; j++) e += E[j] * k[j][i];
        const scale = this.atol + this.rtol * Math.max(Math.abs(this.y0[i]), Math.abs(y[i]));
        const q = (h * e) / scale;
        err2 += q * q;
      }
      const err = Math.sqrt(err2 / (6 * n));
      const factor = Number.isFinite(err) ? Math.min(5, Math.max(0.2, 0.9 * Math.max(err, 1e-10) ** -0.2)) : 0.2;

      if (!(err <= 1)) {
        r.rejected++;
        this.h = h * factor;
        if (this.h < this.hMin) {
          r.reached = false;
          break;
        }
        continue;
      }
      this.y0.set(y);
      parts.forEach((a, i) => a.set(y.subarray(i * n, (i + 1) * n)));
      s.time = clipped ? target : s.time + h;
      k[0].set(k[6]);
      // 目標時刻に合わせて切り詰めたステップは、次回の刻みを小さくしない
      this.h = clipped ? Math.max(this.h, h * factor) : h * factor;
      record(r, h);
      if (stopWhen?.(s)) {
        r.stopped = true;
        break;
      }
    }
    this.cached = s;
    this.cachedTime = s.time;
    return r;
  }
}

export function separation(s: Kinematics, i: number, j: number): number {
  return Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i], s.z[j] - s.z[i]);
}

/** ニュートン力学の全エネルギー */
export function totalEnergy(s: Kinematics, G: number): number {
  let e = 0;
  for (let i = 0; i < s.count; i++) {
    e += 0.5 * s.mass[i] * (s.vx[i] ** 2 + s.vy[i] ** 2 + s.vz[i] ** 2);
    for (let j = i + 1; j < s.count; j++) e -= (G * s.mass[i] * s.mass[j]) / separation(s, i, j);
  }
  return e;
}

export function angularMomentum(s: Kinematics): [number, number, number] {
  const L: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < s.count; i++) {
    const m = s.mass[i];
    L[0] += m * (s.y[i] * s.vz[i] - s.z[i] * s.vy[i]);
    L[1] += m * (s.z[i] * s.vx[i] - s.x[i] * s.vz[i]);
    L[2] += m * (s.x[i] * s.vy[i] - s.y[i] * s.vx[i]);
  }
  return L;
}

/** ケプラー周期 T = 2π√(a³/μ), μ = G(m1 + m2) */
export function keplerPeriod(mu: number, a: number): number {
  return 2 * Math.PI * Math.sqrt((a * a * a) / mu);
}

export interface KeplerOrbitParams {
  G: number;
  m1: number;
  m2: number;
  /** 相対軌道の長半径と離心率（0 ≤ e < 1） */
  a: number;
  e: number;
  /** 開始位置（近点は +x、遠点は −x） */
  startAt?: 'periapsis' | 'apoapsis';
}

/** 重心系の 2 体ケプラー軌道（xy 面、反時計回り） */
export function keplerOrbitState(p: KeplerOrbitParams): NBodyState {
  const M = p.m1 + p.m2;
  const sign = p.startAt === 'apoapsis' ? -1 : 1;
  const r = p.a * (1 - sign * p.e);
  const v = Math.sqrt((p.G * M * (1 + sign * p.e)) / r);
  const x = sign * r;
  const vy = sign * v;
  const f1 = -p.m2 / M;
  const f2 = p.m1 / M;
  return createState([
    { mass: p.m1, position: [f1 * x, 0, 0], velocity: [0, f1 * vy, 0] },
    { mass: p.m2, position: [f2 * x, 0, 0], velocity: [0, f2 * vy, 0] },
  ]);
}
