/**
 * ポストニュートン補正（Milestone 3B, SPEC §10.4, §12）。
 *
 * 座標系：調和座標の慣性系。単位系は呼び出し側の G・c と一貫させる（G = c = M = 1、AU・日 など）。
 * SPEC §12：擬ニュートンポテンシャル（パチンスキー・ウィータ）とは併用しない。
 *
 * - 1PN：Einstein–Infeld–Hoffmann 方程式（N 体）。右辺の相手の加速度はニュートン値を使う
 *   （Einstein, Infeld & Hoffmann 1938；Will, "Theory and Experiment in Gravitational Physics" §6）。
 * - 2.5PN：重力波の反作用（Damour & Deruelle 1981。形は Kidder 1995, PRD 52, 821 式 (2.2c)）
 *     a_rel = (8G²M²η / 5c⁵r³) [ (3v² + 17GM/3r) ṙ n − (v² + 3GM/r) v ]
 *   2 体の式を組ごとに足し合わせる（3 体以上では近似）。
 * - 円軌道の減衰：da/dt = −(64/5) G³ m₁m₂(m₁+m₂) / (c⁵a³)（Peters 1964, Phys. Rev. 136, B1224）。
 * 有効範囲：v ≪ c。合体直前は PN 展開が破綻する [APPROXIMATION]。
 */
import {
  NewtonianGravity,
  cloneState,
  createState,
  keplerPeriod,
  type ForceModel,
  type Kinematics,
  type NBodyIntegrator,
  type NBodyState,
} from './nbodyIntegrators';

export interface PostNewtonianOptions {
  G: number;
  c: number;
  onePN: boolean;
  radiationReaction: boolean;
}

export class PostNewtonianGravity implements ForceModel {
  readonly velocityDependent: boolean;
  readonly dissipative: boolean;
  private readonly newton: NewtonianGravity;
  private nx = new Float64Array(0);
  private ny = new Float64Array(0);
  private nz = new Float64Array(0);
  private potential = new Float64Array(0);
  /**
   * 放射反作用の符号。時間を戻すとき（速度を反転して前へ積分する、ADR 0033）は −1：
   * 2.5PN の加速度は速度の奇関数なので、反転した速度で求めた値の符号を変えると正しい過去の運動になる（ADR 0044 §3）
   */
  rrSign = 1;

  constructor(private readonly options: PostNewtonianOptions) {
    this.velocityDependent = options.onePN || options.radiationReaction;
    this.dissipative = options.radiationReaction;
    this.newton = new NewtonianGravity(options.G);
  }

  accelerations(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void {
    this.newton.accelerations(s, ax, ay, az);
    if (this.options.onePN) this.add1PN(s, ax, ay, az);
    if (this.options.radiationReaction) this.add25PN(s, ax, ay, az);
  }

  private add1PN(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void {
    const { G, c } = this.options;
    const n = s.count;
    if (this.nx.length !== n) {
      this.nx = new Float64Array(n);
      this.ny = new Float64Array(n);
      this.nz = new Float64Array(n);
      this.potential = new Float64Array(n);
    }
    // ここまでの ax はニュートン加速度
    this.nx.set(ax);
    this.ny.set(ay);
    this.nz.set(az);
    const phi = this.potential.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const r = Math.hypot(s.x[i] - s.x[j], s.y[i] - s.y[j], s.z[i] - s.z[j]);
        if (r > 0) phi[i] += (G * s.mass[j]) / r;
      }
    }
    const ic2 = 1 / (c * c);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const dx = s.x[i] - s.x[j];
        const dy = s.y[i] - s.y[j];
        const dz = s.z[i] - s.z[j];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0) continue;
        const r = Math.sqrt(r2);
        const gm = G * s.mass[j];
        const k = gm / (r2 * r);
        const vi2 = s.vx[i] ** 2 + s.vy[i] ** 2 + s.vz[i] ** 2;
        const vj2 = s.vx[j] ** 2 + s.vy[j] ** 2 + s.vz[j] ** 2;
        const vivj = s.vx[i] * s.vx[j] + s.vy[i] * s.vy[j] + s.vz[i] * s.vz[j];
        const nvj = (dx * s.vx[j] + dy * s.vy[j] + dz * s.vz[j]) / r;
        const xa = -(dx * this.nx[j] + dy * this.ny[j] + dz * this.nz[j]);
        const bracket = vi2 + 2 * vj2 - 4 * vivj - 1.5 * nvj * nvj - 4 * phi[i] - phi[j] + 0.5 * xa;
        const radial = -k * bracket * ic2;
        const along = k * ic2 * (dx * (4 * s.vx[i] - 3 * s.vx[j]) + dy * (4 * s.vy[i] - 3 * s.vy[j]) + dz * (4 * s.vz[i] - 3 * s.vz[j]));
        const drag = (3.5 * gm * ic2) / r;
        ax[i] += radial * dx + along * (s.vx[i] - s.vx[j]) + drag * this.nx[j];
        ay[i] += radial * dy + along * (s.vy[i] - s.vy[j]) + drag * this.ny[j];
        az[i] += radial * dz + along * (s.vz[i] - s.vz[j]) + drag * this.nz[j];
      }
    }
  }

  private add25PN(s: Kinematics, ax: Float64Array, ay: Float64Array, az: Float64Array): void {
    const { G, c } = this.options;
    for (let i = 0; i < s.count; i++) {
      for (let j = i + 1; j < s.count; j++) {
        const M = s.mass[i] + s.mass[j];
        const dx = s.x[i] - s.x[j];
        const dy = s.y[i] - s.y[j];
        const dz = s.z[i] - s.z[j];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0 || M === 0) continue;
        const r = Math.sqrt(r2);
        const ux = s.vx[i] - s.vx[j];
        const uy = s.vy[i] - s.vy[j];
        const uz = s.vz[i] - s.vz[j];
        const v2 = ux * ux + uy * uy + uz * uz;
        const rdot = (dx * ux + dy * uy + dz * uz) / r;
        const eta = (s.mass[i] * s.mass[j]) / (M * M);
        const pre = (this.rrSign * 8 * G * G * M * M * eta) / (5 * c ** 5 * r2 * r);
        const alongN = (pre * (3 * v2 + (17 * G * M) / (3 * r)) * rdot) / r;
        const alongV = -pre * (v2 + (3 * G * M) / r);
        const rx = alongN * dx + alongV * ux;
        const ry = alongN * dy + alongV * uy;
        const rz = alongN * dz + alongV * uz;
        // 相対加速度を重心が動かないように配分する
        const fi = s.mass[j] / M;
        const fj = s.mass[i] / M;
        ax[i] += fi * rx;
        ay[i] += fi * ry;
        az[i] += fi * rz;
        ax[j] -= fj * rx;
        ay[j] -= fj * ry;
        az[j] -= fj * rz;
      }
    }
  }
}

// ───────────────────────────── 近点移動 ─────────────────────────────

/** 水星（単位：AU・日。mu = GM☉ = k²、k はガウス引力定数） */
export const MERCURY = {
  a: 0.38709893,
  e: 0.20563069,
  mu: 0.01720209895 ** 2,
  c: 173.144632674,
  /** 水星質量 / 太陽質量 */
  massRatio: 1.66012e-7,
} as const;

/** 1 周あたりの近点移動 Δφ = 6πμ / (a(1 − e²)c²) [rad] */
export function precessionPerOrbit(mu: number, a: number, e: number, c: number): number {
  return (6 * Math.PI * mu) / (a * (1 - e * e) * c * c);
}

/** 1 周あたりの移動量 [rad] と周期 [日] → ユリウス世紀あたりの秒角 */
export function arcsecPerCentury(radPerOrbit: number, periodDays: number): number {
  return radPerOrbit * (36525 / periodDays) * ((180 * 3600) / Math.PI);
}

/** 角度差を (−π, π] に折り返す */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * 天体 0 のまわりを回る天体 1 の近点（ṙ が負から正に変わる点）を数値的に特定し、1 周あたりの移動角を返す。
 * 近点の時刻はセカント法で詰める。state は書き換えられる。
 */
export function measurePeriapsisAdvance(state: NBodyState, integrator: NBodyIntegrator, orbits: number, G = 1): { perOrbit: number; count: number } {
  const radial = (s: NBodyState) =>
    (s.x[1] - s.x[0]) * (s.vx[1] - s.vx[0]) + (s.y[1] - s.y[0]) * (s.vy[1] - s.vy[0]) + (s.z[1] - s.z[0]) * (s.vz[1] - s.vz[0]);
  const mu = G * (state.mass[0] + state.mass[1]);
  const r = Math.hypot(state.x[1] - state.x[0], state.y[1] - state.y[0]);
  const v2 = (state.vx[1] - state.vx[0]) ** 2 + (state.vy[1] - state.vy[0]) ** 2;
  const chunk = keplerPeriod(mu, 1 / (2 / r - v2 / mu)) / 200;

  let previous = cloneState(state);
  let count = 0;
  let angle = 0;
  let total = 0;
  for (let i = 0; count <= orbits && i < 400 * (orbits + 2); i++) {
    integrator.advance(state, chunk);
    const g0 = radial(previous);
    const g1 = radial(state);
    if (g0 < 0 && g1 >= 0) {
      let t0 = 0;
      let f0 = g0;
      let t1 = state.time - previous.time;
      let f1 = g1;
      let at = state;
      for (let k = 0; k < 8 && f1 !== f0 && f1 !== 0; k++) {
        const t = t1 - (f1 * (t1 - t0)) / (f1 - f0);
        const probe = cloneState(previous);
        integrator.advance(probe, t);
        t0 = t1;
        f0 = f1;
        t1 = t;
        f1 = radial(probe);
        at = probe;
      }
      const now = Math.atan2(at.y[1] - at.y[0], at.x[1] - at.x[0]);
      if (count > 0) total += wrap(now - angle);
      angle = now;
      count++;
    }
    previous = cloneState(state);
  }
  return { perOrbit: count > 1 ? total / (count - 1) : Number.NaN, count };
}

// ───────────────────────────── 連星のインスパイラル ─────────────────────────────

export function petersDaDt(G: number, c: number, m1: number, m2: number, a: number): number {
  return (-(64 / 5) * G ** 3 * m1 * m2 * (m1 + m2)) / (c ** 5 * a ** 3);
}

/** Peters の円軌道解 a(t) = (a₀⁴ − (256/5)(G³/c⁵) m₁m₂M t)^(1/4)。合体後は 0 */
export function petersSeparation(a0: number, t: number, G: number, c: number, m1: number, m2: number): number {
  const a4 = a0 ** 4 - ((256 / 5) * G ** 3 * m1 * m2 * (m1 + m2) * t) / c ** 5;
  return Math.max(a4, 0) ** 0.25;
}

export interface CircularBinaryParams extends PostNewtonianOptions {
  m1: number;
  m2: number;
  separation: number;
}

/**
 * ほぼ円軌道の連星。1PN を含むときは ω² = (GM/a³)[1 + (η − 3)GM/(ac²)]（調和座標の円軌道）、
 * 反作用を含むときは Peters の動径速度を与えて、余分な離心率が出ないようにする。
 */
export function circularBinaryState(p: CircularBinaryParams): NBodyState {
  const M = p.m1 + p.m2;
  const eta = (p.m1 * p.m2) / (M * M);
  const gamma = (p.G * M) / (p.separation * p.c * p.c);
  const omega2 = ((p.G * M) / p.separation ** 3) * (p.onePN ? 1 + (eta - 3) * gamma : 1);
  const vt = Math.sqrt(Math.max(omega2, 0)) * p.separation;
  const vr = p.radiationReaction ? petersDaDt(p.G, p.c, p.m1, p.m2, p.separation) : 0;
  const f1 = -p.m2 / M;
  const f2 = p.m1 / M;
  return createState([
    { mass: p.m1, position: [f1 * p.separation, 0, 0], velocity: [f1 * vr, f1 * vt, 0] },
    { mass: p.m2, position: [f2 * p.separation, 0, 0], velocity: [f2 * vr, f2 * vt, 0] },
  ]);
}

/** 四重極放射の主な周波数 f_GW = 2 f_orb = ω/π（ω は相対位置の瞬時角速度） */
export function gwFrequency(s: Kinematics, i = 0, j = 1): number {
  const dx = s.x[j] - s.x[i];
  const dy = s.y[j] - s.y[i];
  const dz = s.z[j] - s.z[i];
  const ux = s.vx[j] - s.vx[i];
  const uy = s.vy[j] - s.vy[i];
  const uz = s.vz[j] - s.vz[i];
  const h = Math.hypot(dy * uz - dz * uy, dz * ux - dx * uz, dx * uy - dy * ux);
  const r2 = dx * dx + dy * dy + dz * dz;
  return r2 > 0 ? h / r2 / Math.PI : 0;
}

// ───────────────────────────── 3 体の周期解 ─────────────────────────────

/**
 * 8 の字解（Chenciner & Montgomery 2000, Ann. Math. 152, 881）。初期値は C. Simó による値。
 * G = m = 1。x2 = −x1, x3 = 0, v1 = v2 = −v3/2。
 */
export const FIGURE_EIGHT = {
  x1: [0.97000436, -0.24308753] as const,
  v3: [-0.93240737, -0.86473146] as const,
  period: 6.32591398,
};

export function figureEightState(): NBodyState {
  const [x, y] = FIGURE_EIGHT.x1;
  const [vx, vy] = FIGURE_EIGHT.v3;
  return createState([
    { mass: 1, position: [x, y, 0], velocity: [-vx / 2, -vy / 2, 0] },
    { mass: 1, position: [-x, -y, 0], velocity: [-vx / 2, -vy / 2, 0] },
    { mass: 1, position: [0, 0, 0], velocity: [vx, vy, 0] },
  ]);
}
