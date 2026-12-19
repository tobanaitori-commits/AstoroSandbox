/**
 * シュワルツシルト時空の時計（試験粒子）と、動径方向の光で結ばれる「見え方」（SPEC §10.7、ADR 0013 §1.3〜1.4）。
 *
 * 単位系：R_s = 1, c = 1（M = 1/2）。時間は R_s/c。
 * 座標系：パンルヴェ・グルストラン（PG）座標 ds² = −dT² + (dr + √(1/r) dT)² + r² dΩ²（ADR 0004 と同じ符号規約）。
 *   T − t = 2√r + ln|(√r − 1)/(√r + 1)|（t：シュワルツシルト時間）。T 一定面は雨滴観測者の固有時間がそろう面（同時刻の約束）。
 *
 * 時計：解放時刻 T = 0、そのときの固有時間 τ = 0。
 *   - static      ：r 一定（r > 1）。dτ/dT = √(1 − 1/r)。
 *   - circular    ：円軌道（r > 1.5）。dτ/dT = √(1 − 1.5/r)、dφ/dT = √(M/r³)（Hartle §9.3）。
 *   - raindrop    ：無限遠から静止状態で落ちてきた粒子（ẽ = 1）。dr/dT = −√(1/r)、dτ/dT = 1 → r^{3/2} = r₀^{3/2} − (3/2)T。
 *   - dropFromRest：T < 0 は r₀ で静止、T = 0 で静止解放。サイクロイド r = (r₀/2)(1 + cos η)、τ = (r₀^{3/2}/2)(η + sin η)
 *                   （MTW 式 (31.10)）。T(η) = ∫ u^T (dτ/dη) dη を η 等間隔の表（区間ごとに 20 点ガウス・ルジャンドル）で求め、
 *                   区間内は区間端からの求積＋囲い込みニュートン法で η(T) を解く。
 *
 * 動径方向の光（PG）：null 条件 (dr + √(1/r) dT)² = dT² → dr/dT = ±1 − √(1/r)。
 *   外向き：T − U(r) が一定、U(r) = r + 2√r + 2 ln(√r − 1)（dU/dr = √r/(√r − 1)、r > 1）。
 *   内向き：v = T + r − 2√r + 2 ln(1 + √r) が一定（dv/dr|_T = √r/(√r + 1)、全 r > 0 で正則）。
 *     v はエディントン＝フィンケルシュタインの前進時刻 t + r + ln|r − 1| と同じ量。t* = v − r は内向き EF 時刻。
 *   光子の共変成分（保存エネルギー E = −k_T）：外向き k_r = E/(1 − √(1/r))、内向き k_r = −E/(1 + √(1/r))
 *     （逆計量 g^{TT} = −1, g^{Tr} = √(1/r), g^{rr} = 1 − 1/r の null 条件の 2 根）。
 *   観測者 u の測る振動数 ∝ −k·u = E u^T − k_r u^r。周波数比 g = ν_obs/ν_emit = (−k·u_obs)/(−k·u_emit)。
 *
 * 地平面付近の数値：遠方で受信する光の放射点は r − 1 ∝ e^{−T_obs}（表面重力 κ = 1/2 で指数的に地平面へ近づく）ので、
 *   r を float64 で持つと T_obs ≳ T_H + 70 で r = 1 に丸まる。そこで地平面までの距離（雨滴は s = T_H − T、静止落下は ε = η_H − η）を
 *   独立変数にし、r − 1 と τ_H − τ を桁落ちなしの式で計算する。
 */
import {
  circularOrbitAngularVelocity,
  dropFromRestProperTime,
  dropFromRestRadius,
  freeFallEtaAtRadius,
  freeFallFromRestFourVelocityT,
} from './schwarzschild';

export type ClockKind = 'static' | 'dropFromRest' | 'raindrop' | 'circular';
export const CLOCK_KINDS: readonly ClockKind[] = ['static', 'dropFromRest', 'raindrop', 'circular'];

/** 時計の種類ごとの半径の下限 [R_s]（静止・静止落下は地平面の外、円軌道は光子球の外） */
export const CLOCK_MIN_RADIUS: Record<ClockKind, number> = { static: 1, dropFromRest: 1, raindrop: 0, circular: 1.5 };

export interface ClockSpec {
  kind: ClockKind;
  /** static / circular：半径。dropFromRest：解放半径 r₀。raindrop：T = 0 での半径。[R_s] */
  radius: number;
}

export interface ClockEvent {
  r: number;
  /** 固有時間（T = 0 で 0） */
  tau: number;
  /** u^T = dT/dτ（PG） */
  uT: number;
  /** u^r = dr/dτ（PG の r はシュワルツシルトの r と同じ） */
  uR: number;
  /** 円軌道の角度 φ = Ω T（他の種類は 0） */
  phi: number;
  /** 停止半径に達した（以降は止まったまま） */
  ended: boolean;
}

export interface ClockWorldline {
  readonly spec: ClockSpec;
  /** 停止半径に達する座標時（到達しなければ Infinity） */
  readonly endT: number;
  /** 地平面 r = 1 を通過する座標時（通過しなければ null。T = 0 で既に内側なら負） */
  readonly horizonT: number | null;
  at(T: number): ClockEvent;
}

// 20 点ガウス・ルジャンドル則の節点と重み（[−1, 1] の正の半分。Abramowitz & Stegun 表 25.4）
const GL_X = [
  0.0765265211334973, 0.2277858511416451, 0.3737060887154195, 0.5108670019508271, 0.636053680726515, 0.7463319064601508,
  0.8391169718222188, 0.9122344282513259, 0.9639719272779138, 0.9931285991850949,
];
const GL_W = [
  0.1527533871307258, 0.1491729864726037, 0.142096109318382, 0.1316886384491766, 0.1181945319615184, 0.1019301198172404,
  0.0832767415767048, 0.0626720483341091, 0.0406014298003869, 0.0176140071391521,
];

function gaussLegendre(f: (x: number) => number, a: number, b: number, panels = 1): number {
  const h = (b - a) / panels;
  let s = 0;
  for (let p = 0; p < panels; p++) {
    const mid = a + (p + 0.5) * h;
    for (let i = 0; i < GL_X.length; i++) {
      const dx = 0.5 * h * GL_X[i];
      s += GL_W[i] * (f(mid - dx) + f(mid + dx));
    }
  }
  return 0.5 * h * s;
}

/** 静止落下：dT/dη = u^T(r(η)) · (r₀^{3/2}/2)(1 + cos η)。r → 0 では u^T → 1、dτ/dη → 0 */
function dropDTdEta(r0: number, eta: number): number {
  const c = 1 + Math.cos(eta);
  const r = 0.5 * r0 * c;
  if (!(r > 0)) return 0;
  return freeFallFromRestFourVelocityT(r, r0) * 0.5 * r0 ** 1.5 * c;
}


const DROP_TABLE_INTERVALS = 2048;

class DropFromRestTable {
  readonly etaMax: number;
  readonly etas: Float64Array;
  readonly Ts: Float64Array;
  readonly endT: number;
  readonly etaH: number;
  readonly horizonT: number;
  readonly singularityT: number;

  constructor(
    readonly r0: number,
    rStop: number,
  ) {
    this.etaMax = rStop > 0 ? freeFallEtaAtRadius(r0, rStop) : Math.PI;
    const n = DROP_TABLE_INTERVALS;
    this.etas = new Float64Array(n + 1);
    this.Ts = new Float64Array(n + 1);
    const f = (e: number) => dropDTdEta(r0, e);
    for (let i = 1; i <= n; i++) {
      this.etas[i] = (this.etaMax * i) / n;
      this.Ts[i] = this.Ts[i - 1] + gaussLegendre(f, this.etas[i - 1], this.etas[i]);
    }
    this.endT = this.Ts[n];
    this.etaH = freeFallEtaAtRadius(r0, 1);
    this.horizonT = gaussLegendre(f, 0, this.etaH, 64);
    this.singularityT = gaussLegendre(f, 0, Math.PI, 64);
  }

  /** η(T)（0 ≤ T ≤ endT） */
  etaAt(T: number): number {
    if (T <= 0) return 0;
    const n = DROP_TABLE_INTERVALS;
    if (T >= this.endT) return this.etaMax;
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.Ts[mid] <= T) lo = mid;
      else hi = mid;
    }
    const a = this.etas[lo];
    const b = this.etas[hi];
    const Ta = this.Ts[lo];
    const target = T - Ta;
    const f = (e: number) => dropDTdEta(this.r0, e);
    // 囲い込みニュートン法：g(η) = ∫_a^η dT/dη − target、[lo, hi] を保ちながら更新
    let x0 = a;
    let x1 = b;
    let eta = a + ((b - a) * target) / Math.max(this.Ts[hi] - Ta, 1e-300);
    for (let it = 0; it < 40; it++) {
      const g = gaussLegendre(f, a, eta) - target;
      if (g > 0) x1 = eta;
      else x0 = eta;
      const d = f(eta);
      let next = d > 0 ? eta - g / d : Number.NaN;
      if (!(next > x0 && next < x1)) next = 0.5 * (x0 + x1);
      if (Math.abs(next - eta) <= 1e-15 * Math.max(1, Math.abs(eta))) {
        eta = next;
        break;
      }
      eta = next;
    }
    return eta;
  }

  /** 地平面までの η の差 ε から、地平面通過までの座標時 s = T_H − T(η_H − ε)（小さい ε でも直接求積） */
  sOfEps(eps: number): number {
    const f = (e: number) => dropDTdEta(this.r0, e);
    return gaussLegendre(f, this.etaH - eps, this.etaH, eps > 0.05 ? 8 : 1);
  }
}

/**
 * 落下する時計（静止解放半径 r₀、雨滴は r₀ = ∞）の事象。
 * u^r = −√(ẽ² − 1 + 1/r) = −√(1/r − 1/r₀)（動径測地線の第一積分、MTW 式 (25.16)、ẽ² = 1 − 1/r₀）。
 */
function fallingEvent(r0: number, r: number, tau: number, ended: boolean): ClockEvent {
  if (!(r > 0)) return { r, tau, uT: 1, uR: -Infinity, phi: 0, ended };
  const ir0 = Number.isFinite(r0) ? 1 / r0 : 0;
  return { r, tau, uT: freeFallFromRestFourVelocityT(r, r0), uR: -Math.sqrt(Math.max(0, 1 / r - ir0)), phi: 0, ended };
}

/**
 * 時計の世界線。rStop > 0 を与えると落下する時計は r = rStop で止まる（特異点手前の自動停止, SPEC §3）。
 * 半径が種類の下限以下なら RangeError。
 */
export function createClockWorldline(spec: ClockSpec, rStop = 0): ClockWorldline & { readonly table?: DropFromRestTable } {
  const { kind, radius } = spec;
  if (!(radius > CLOCK_MIN_RADIUS[kind]) || !Number.isFinite(radius)) {
    throw new RangeError(`clock radius out of range for ${kind}: ${radius}`);
  }
  if (kind === 'static' || kind === 'circular') {
    const rate = kind === 'static' ? Math.sqrt(1 - 1 / radius) : Math.sqrt(1 - 1.5 / radius);
    const omega = kind === 'circular' ? circularOrbitAngularVelocity(radius) : 0;
    return {
      spec,
      endT: Infinity,
      horizonT: null,
      at: (T) => ({ r: radius, tau: rate * T, uT: 1 / rate, uR: 0, phi: omega * T, ended: false }),
    };
  }
  if (kind === 'raindrop') {
    const r15 = radius ** 1.5;
    const stop15 = Math.max(rStop, 0) ** 1.5;
    const endT = (r15 - stop15) / 1.5;
    return {
      spec,
      endT,
      horizonT: (r15 - 1) / 1.5,
      at: (T) => {
        const ended = T >= endT;
        const Tc = ended ? endT : T;
        const r = Math.max(r15 - 1.5 * Tc, 0) ** (2 / 3);
        return fallingEvent(Infinity, r, Tc, ended);
      },
    };
  }
  // dropFromRest
  const table = new DropFromRestTable(radius, rStop);
  const staticRate = Math.sqrt(1 - 1 / radius);
  return {
    spec,
    table,
    endT: table.endT,
    horizonT: table.horizonT,
    at: (T) => {
      if (T <= 0) return { r: radius, tau: staticRate * T, uT: 1 / staticRate, uR: 0, phi: 0, ended: false };
      const ended = T >= table.endT;
      const eta = table.etaAt(T);
      return fallingEvent(radius, dropFromRestRadius(radius, eta), dropFromRestProperTime(radius, eta), ended);
    },
  };
}

// ───────────────────────────── 動径方向の光 ─────────────────────────────

/** 動径方向の光の dr/dT（外向き 1 − √(1/r)、内向き −1 − √(1/r)） */
export function radialNullDrdT(r: number, dir: 'in' | 'out'): number {
  return (dir === 'out' ? 1 : -1) - Math.sqrt(1 / r);
}

/** U(r) = r + 2√r + 2 ln(√r − 1)。rMinusOne を与えると √r − 1 = (r − 1)/(√r + 1) で桁落ちなく計算する */
function outgoingU(r: number, rMinusOne = r - 1): number {
  const sr = Math.sqrt(r);
  return r + 2 * sr + 2 * Math.log(rMinusOne / (sr + 1));
}

/** 外向き動径光の保存量 T − U(r)（r > 1） */
export function outgoingNullInvariant(T: number, r: number): number {
  return T - outgoingU(r);
}

/** v(r) − T = r − 2√r + 2 ln(1 + √r) */
function ingoingPart(r: number): number {
  const sr = Math.sqrt(r);
  return r - 2 * sr + 2 * Math.log1p(sr);
}

/** 内向き動径光の保存量（前進時刻）v = T + r − 2√r + 2 ln(1 + √r) */
export function ingoingNullInvariant(T: number, r: number): number {
  return T + ingoingPart(r);
}

/** 内向きエディントン＝フィンケルシュタイン時刻 t* = v − r（時空図の縦軸） */
export function efTime(T: number, r: number): number {
  return ingoingNullInvariant(T, r) - r;
}

// ───────────────────────────── 見え方 ─────────────────────────────

export interface SeenEmission {
  /** 放射の座標時（地平面ごく近くでは T_H に丸まる） */
  Temit: number;
  rEmit: number;
  /** r − 1（桁落ちなし） */
  rMinusOne: number;
  tauEmit: number;
  /** 地平面を通過するまでの残り固有時間 τ_H − τ_emit（地平面を通過しない時計は null） */
  tauToHorizon: number | null;
  /** 周波数比 ν_obs / ν_emit（= 見かけの時計の進み dτ_emit / dτ_obs） */
  freqRatio: number;
}

/**
 * 同じ動径上の遠方の静止観測者（r_obs）が座標時 T_obs に受け取っている、時計からの外向き動径光。
 * 解：T_e − U(r(T_e)) = T_obs − U(r_obs)（左辺は T_e について単調増加）。
 * 円軌道の時計（動径方向の光で結べない）、観測者より外側の時計は null。
 */
export function seenByDistantObserver(wl: ClockWorldline, rObs: number, Tobs: number): SeenEmission | null {
  const { kind, radius } = wl.spec;
  if (kind === 'circular' || !(rObs > 1)) return null;
  const target = outgoingNullInvariant(Tobs, rObs);
  const obsFactor = 1 / Math.sqrt(1 - 1 / rObs);
  const staticAt = (r: number, rate: number): SeenEmission | null => {
    if (!(r < rObs)) return null;
    const Te = target + outgoingU(r);
    return { Temit: Te, rEmit: r, rMinusOne: r - 1, tauEmit: rate * Te, tauToHorizon: null, freqRatio: rate * obsFactor };
  };
  if (kind === 'static') return staticAt(radius, Math.sqrt(1 - 1 / radius));

  const horizonT = wl.horizonT!;
  if (kind === 'dropFromRest') {
    const t = (wl as { table?: DropFromRestTable }).table!;
    // 解放前（静止）に出た光か
    const pre = staticAt(radius, Math.sqrt(1 - 1 / radius));
    if (pre && pre.Temit <= 0) return { ...pre, tauToHorizon: dropFromRestProperTime(radius, t.etaH) - pre.tauEmit };
    if (!(radius < rObs)) return null;
    const r15 = 0.5 * radius ** 1.5;
    // ε = η_H − η ∈ (0, η_H]：F(ε) = T_H − s(ε) − U(r(ε)) − target は ε について単調減少
    const state = (eps: number) => {
      const rM1 = radius * Math.sin(t.etaH - 0.5 * eps) * Math.sin(0.5 * eps);
      const r = 1 + rM1;
      const s = t.sOfEps(eps);
      return { r, rM1, s, F: horizonT - s - outgoingU(r, rM1) - target };
    };
    const eps = solveLogBisection((e) => state(e).F, 1e-300, t.etaH);
    const st = state(eps);
    const eta = t.etaH - eps;
    const tauToHorizon = r15 * (eps + 2 * Math.cos(t.etaH - 0.5 * eps) * Math.sin(0.5 * eps));
    const ev = fallingEvent(radius, st.r, dropFromRestProperTime(radius, eta), false);
    return {
      Temit: horizonT - st.s,
      rEmit: st.r,
      rMinusOne: st.rM1,
      tauEmit: ev.tau,
      tauToHorizon,
      freqRatio: obsFactor / emitterFactorOutgoing(ev, st.r, st.rM1),
    };
  }
  // raindrop：s = T_H − T_e > 0、r^{3/2} = 1 + 1.5 s
  // 受信時刻にまだ観測者より外にいる雨滴の光は（それ以前も外にいたので）外向きには届かない
  if (Tobs < horizonT && !(wl.at(Tobs).r < rObs)) return null;
  const state = (s: number) => {
    const rM1 = Math.expm1((2 / 3) * Math.log1p(1.5 * s));
    const r = 1 + rM1;
    return { r, rM1, F: horizonT - s - outgoingU(r, rM1) - target };
  };
  let hi = 1;
  while (state(hi).F > 0 && hi < 1e12) hi *= 4;
  const s = solveLogBisection((x) => state(x).F, 1e-300, hi);
  const st = state(s);
  const ev = fallingEvent(Infinity, st.r, horizonT - s, false);
  return {
    Temit: horizonT - s,
    rEmit: st.r,
    rMinusOne: st.rM1,
    tauEmit: horizonT - s,
    tauToHorizon: s,
    freqRatio: obsFactor / emitterFactorOutgoing(ev, st.r, st.rM1),
  };
}

/** 外向き光に対する放射体の −k·u / E = u^T − u^r/(1 − √(1/r))（1 − 1/√r = (r − 1)/(√r(√r + 1))） */
function emitterFactorOutgoing(ev: ClockEvent, r: number, rMinusOne: number): number {
  const sr = Math.sqrt(r);
  const oneMinus = rMinusOne / (sr * (sr + 1));
  return ev.uT - ev.uR / oneMinus;
}

/** F(x) = 0 を x ∈ [lo, hi]（F(lo) > 0 ≥ F(hi) を想定、単調減少）で、ln x の二分法で解く。端で符号が変わらなければ端を返す */
function solveLogBisection(F: (x: number) => number, lo: number, hi: number): number {
  if (F(hi) > 0) return hi;
  if (F(lo) <= 0) return lo;
  let a = Math.log(lo);
  let b = Math.log(hi);
  for (let i = 0; i < 200 && b - a > 1e-15 * Math.max(1, Math.abs(a)); i++) {
    const m = 0.5 * (a + b);
    if (F(Math.exp(m)) > 0) a = m;
    else b = m;
  }
  return Math.exp(0.5 * (a + b));
}

export interface DistantClockView {
  /** 遠方の時計が光を出した座標時 */
  Temit: number;
  /** 遠方の時計の固有時間（T = 0 で 0） */
  tauDistant: number;
  /** 周波数比 ν_obs / ν_emit（< 1 なら赤方偏移＝遠方の時計が遅く見える） */
  freqRatio: number;
}

/**
 * 時計（事象 (T, r)、4 元速度 u^T, u^r）が見ている、同じ動径上の遠方の静止時計 r_d の時刻（内向き動径光）。
 *   T_e = v(T, r) − (r_d − 2√r_d + 2 ln(1 + √r_d))、τ_d = √(1 − 1/r_d) T_e。
 *   周波数比 = (u^T + u^r/(1 + √(1/r))) · √(1 − 1/r_d)。
 */
export function distantClockSeenBy(ev: ClockEvent, T: number, rd: number): DistantClockView {
  const Temit = ingoingNullInvariant(T, ev.r) - ingoingPart(rd);
  const rate = Math.sqrt(1 - 1 / rd);
  const obs = ev.uT + ev.uR / (1 + Math.sqrt(1 / ev.r));
  return { Temit, tauDistant: rate * Temit, freqRatio: obs * rate };
}

/**
 * 落下する時計が特異点（r → 0）に達するまでに見る、遠方の静止時計の最後の時刻。v(T_sing, 0) = T_sing。
 * 静止・円軌道の時計は null。
 */
export function distantClockFinalSeen(
  wl: ClockWorldline,
  rd: number,
): { TSingularity: number; Temit: number; tauDistant: number } | null {
  const { kind, radius } = wl.spec;
  let TSingularity: number;
  if (kind === 'raindrop') TSingularity = radius ** 1.5 / 1.5;
  else if (kind === 'dropFromRest') TSingularity = (wl as { table?: DropFromRestTable }).table!.singularityT;
  else return null;
  const Temit = TSingularity - ingoingPart(rd);
  return { TSingularity, Temit, tauDistant: Math.sqrt(1 - 1 / rd) * Temit };
}

export interface DistantInfinityView {
  /** Elapsed proper time on a distant clock at infinity seen via radial ingoing light since (T = 0, r = r0) [R_s/c] */
  elapsedDistant: number;
  /** Instantaneous apparent rate dτ_distant_seen / dτ_obs = ν_obs / ν_emit (< 1 redshifted/slower, > 1 blueshifted/faster) */
  freqRatio: number;
}

/**
 * 事象 (T, r) の観測者（4 元速度 u^T, u^r）が見ている無限遠の静止時計の経過時間と進み方（内向き動径光）。
 * 単位系：R_s = 1, c = 1、PG 座標（Hamilton & Lisle, Am. J. Phys. 76, 519 (2008); MTW §25.5 & §31）。
 *   - 経過時間：r_d → ∞ の極限で Δτ_d_seen = T_emit(T, r) − T_emit(0, r₀) = v(T, r) − v(0, r₀) = ingoingNullInvariant(T, r) − ingoingPart(r₀)
 *     （地平面 r = 1 を含め全 r > 0 で連続・正則）。
 *   - 瞬間比：dτ_d_seen / dτ_obs = −k·u_obs / E = u^T + u^r / (1 + √(1/r))（distantClockSeenBy の r_d → ∞ 極限）。
 */
export function seenDistantFromInfinity(
  T: number,
  r: number,
  r0: number,
  uT: number,
  uR: number,
): DistantInfinityView {
  const elapsedDistant = ingoingNullInvariant(T, r) - ingoingPart(r0);
  const freqRatio = uT + uR / (1 + Math.sqrt(1 / r));
  return { elapsedDistant, freqRatio };
}
