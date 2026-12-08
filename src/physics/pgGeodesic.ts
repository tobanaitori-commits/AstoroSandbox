/**
 * Painlevé–Gullstrand（PG）デカルト座標での null 測地線の逆追跡（CPU float64 参照実装）。
 * GPU レイトレーサー（src/render/raytracer/bhPhase1Raytracer.ts）の GLSL はこの関数と同じ式・同じ刻み制御を使う。
 * テスト（tests/schwarzschildPhysics.test.ts）で Binet 方程式の積分・臨界衝突パラメータ・弱場の曲がり角、
 * および Milestone 1B の地平面内部の観測者（r_obs < 1）からの光線と照合する。
 *
 * 単位系：R_s = 1, c = 1。座標系：PG デカルト (T, x, y, z)、BH 中心が原点。
 *
 * ハミルトン形式（MTW §25.6 / Hamilton & Lisle 2008 の計量を逆計量にしたもの）：
 *   g^TT = −1, g^Ti = −v^i, g^ij = δ^ij − v^i v^j,   v = −r^{−3/2} x
 *   2H = g^μν p_μ p_ν = |p|² − (E − v·p)² = 0（null）,  p_T = −E（定常性から保存）
 *
 * ── Milestone 1B：非規格化 (E_∞, q) 形式 ──────────────────────────────────────────
 * 1A では E = 1 に規格化した q = −k_spatial / E_∞ を使っていたが、地平面の内側（∂_T が空間的になる領域）では
 * E_∞ = −k_T が 0 や負になり得るので、E_∞ で割らずに
 *   q_i = −k_i（実際の光子の共変空間成分の符号反転）、 E_∞ = −k_T
 * をそのまま状態にとる。逆追跡のアフィンパラメータ λ に対して
 *   a      = E_∞ + v·q            （= 順方向の dT/dλ > 0。T は時間関数なので未来向き光子で常に正）
 *   dx/dλ  = q − a v
 *   dq/dλ  = −a r^{−3/2} [ q − 1.5 (x·q) x / r² ]
 *   dT/dλ  = −a                   （逆追跡なので座標時は減少）
 * H は (E, p) について 2 次同次なので、E_∞ = 1 のとき 1A の式と完全に同一、E_∞ > 0 では λ の再定義だけで
 * 同じ光線になる。E_∞ ≤ 0 でもゼロ除算は起きない。|q| = a が null 条件。
 * いずれも r = 1（地平面）で正則であり、r → 0 でのみ発散する。
 *
 * 光線の運命（逆追跡）：
 *   - E_∞ > 0 かつ b = L/E_∞ < b_c：r = 1 を外向きに通過して無限遠へ脱出（星空が見える）。
 *   - E_∞ ≤ 0、または E_∞ > 0 でも b > b_c で地平面内側から出られない光線：逆向きには過去地平面（r → 1⁺, T → −∞）
 *     へ漸近し、|q| が発散する（＝順方向には無限の赤方偏移）。永遠のブラックホールでは白色穴、
 *     重力崩壊でできた天体では崩壊する星の表面に相当し、いずれも無限に赤方偏移して暗い。ここでは「捕獲（暗黒）」として扱う
 *     （[APPROXIMATION]：崩壊天体の表面は描かない）。
 *   - 地平面の内側では r が時間の役割を持ち、過去向き（逆追跡）の光線は必ず r が増える。したがって逆追跡が特異点に達する
 *     ことはなく、captureRadius（内部モード 0.08）は数値的な保険である。
 *
 * 周波数比：観測者が測るエネルギーを E_obs = 1 として k を作ると g_obs = E_obs / E_∞ = 1/E_∞
 *   （無限遠の静止光源に対する青方偏移）。軌道上の放射体（4 元速度 u_e）との周波数比は
 *   g = 1 / (−k·u_e) = 1 / (u_e^T E_∞ + q·u_e^{spatial} …)（円運動では u^T (E_∞ + Ω q·(n × x))）。
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import { lowerIndex, photonMomentumFromLocalDirection, riverVelocity, type Tetrad } from './schwarzschild';

export interface PgRayState {
  x: Float64Vec3;
  q: Float64Vec3;
}

export interface PgDerivative {
  dx: Float64Vec3;
  dq: Float64Vec3;
  /** a = E_∞ + v·q（= −dT/dλ） */
  a: number;
}

/** 観測者が内側・地平面近傍（r_obs ≤ 1.02）のときに使う「内部モード」の境界と特異点近傍の打ち切り半径 */
export const INSIDE_MODE_OBSERVER_RADIUS = 1.02;
export const INSIDE_CAPTURE_RADIUS = 0.08;
/** 過去地平面への漸近（|q| の発散）を検出するしきい値：|q|² > 625·max(E_∞², 1)（GLSL と同一） */
export const Q_BLOWUP_FACTOR = 625;

/** 右辺（GLSL の pgDeriv と同一）。eInf = 1 で 1A の規格化形式と同一。 */
export function pgRayDerivatives(x: Float64Vec3, q: Float64Vec3, eInf = 1): PgDerivative {
  const r2 = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
  const r = Math.sqrt(r2);
  const rm32 = 1 / (r * Math.sqrt(r));
  const v: Float64Vec3 = [-rm32 * x[0], -rm32 * x[1], -rm32 * x[2]];
  const vq = v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
  const a = eInf + vq;
  const xq = x[0] * q[0] + x[1] * q[1] + x[2] * q[2];
  const c = (1.5 * xq) / r2;
  return {
    dx: [q[0] - v[0] * a, q[1] - v[1] * a, q[2] - v[2] * a],
    dq: [-a * rm32 * (q[0] - c * x[0]), -a * rm32 * (q[1] - c * x[1]), -a * rm32 * (q[2] - c * x[2])],
    a,
  };
}

/** null 条件の相対誤差 (|q|² − (E_∞ + v·q)²) / |q|² */
export function pgConstraint(x: Float64Vec3, q: Float64Vec3, eInf = 1): number {
  const v = riverVelocity(x);
  const q2 = q[0] ** 2 + q[1] ** 2 + q[2] ** 2;
  const a = eInf + v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
  return (q2 - a * a) / q2;
}

/**
 * 観測者テトラッドと観測者系の方向から、非規格化の逆向き共変運動量 q = −k_spatial と E_∞ = −k_T を作る。
 * gObs = 1/max(E_∞, 1e-6)（GLSL と同一のガード。E_∞ ≤ 0 の光線は無限遠から来ないので星空の参照には使わない）。
 */
export function initialRayFromTetrad(
  x: Float64Vec3,
  t: Tetrad,
  dir: Float64Vec3,
): { q: Float64Vec3; eInf: number; gObs: number } {
  const k = photonMomentumFromLocalDirection(x, t, dir);
  const kl = lowerIndex(x, k);
  const eInf = -kl[0];
  return { q: [-kl[1], -kl[2], -kl[3]], eInf, gObs: 1 / Math.max(eInf, 1e-6) };
}

/** 方向 n（単位ベクトル）を、E = 1 の null 条件 |q| = 1 + v·q を満たすように伸縮する */
export function covectorFromDirection(x: Float64Vec3, n: Float64Vec3): Float64Vec3 {
  const l = Math.hypot(n[0], n[1], n[2]);
  const nn: Float64Vec3 = [n[0] / l, n[1] / l, n[2] / l];
  const v = riverVelocity(x);
  const Q = 1 / (1 - (v[0] * nn[0] + v[1] * nn[1] + v[2] * nn[2]));
  return [Q * nn[0], Q * nn[1], Q * nn[2]];
}

export interface PgGeodesicOptions {
  /** 刻み：|Δx| ≈ stepScale · max(r − 0.6, 0.15) */
  stepScale?: number;
  maxSteps?: number;
  escapeRadius?: number;
  /**
   * 捕獲判定の半径。既定は観測者の位置で切り替える：
   *   r_obs > 1.02（外部）：1.001（1A と同一）
   *   r_obs ≤ 1.02（内部・地平面通過中）：0.08（特異点近傍のみ）＋ |q| の発散（過去地平面への漸近）で捕獲
   */
  captureRadius?: number;
  tetrad?: Tetrad;
  localDirection?: Float64Vec3;
}

export interface PgGeodesicResult {
  fate: 'captured' | 'escaped';
  finalDirection: Float64Vec3;
  rMin: number;
  /** 位置ベクトルが掃いた角度の合計 [rad] */
  sweptAngle: number;
  /** 逆追跡で遡った座標時 ΔT [R_s/c]（光の到達時間） */
  coordinateTimeBack: number;
  maxConstraintError: number;
  /**
   * 保存エネルギーの最大相対誤差 |E − E₀| / |E₀|。E は状態 (x, q) から null 条件で復元した値 E = |q| − v·q
   * （a = E + v·q > 0 なので |q| = a。式は pgGeodesic.ts 冒頭を参照）。
   */
  maxEnergyError: number;
  /** 角運動量 L = |x × q|（PG の空間断面は平坦かつ球対称なので p_φ を含むベクトル全体が保存）の最大相対誤差 */
  maxAngularMomentumError: number;
  gObs: number;
  /** E_∞ = −k_T（E = 1 規格化の入力では 1） */
  eInf: number;
  steps: number;
}

/** 状態から復元したエネルギー E = |q| − v·q（r > 0 で正則。未来向き光子では a = E + v·q = |q| > 0） */
export function pgEnergy(x: Float64Vec3, q: Float64Vec3): number {
  const v = riverVelocity(x);
  return Math.hypot(q[0], q[1], q[2]) - (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]);
}

/** 角運動量ベクトル L = x × q（共変成分 q_i を用いた p_φ の一般化。dL/dλ = 0 は pgRayDerivatives から直接示せる） */
export function pgAngularMomentum(x: Float64Vec3, q: Float64Vec3): Float64Vec3 {
  return [x[1] * q[2] - x[2] * q[1], x[2] * q[0] - x[0] * q[2], x[0] * q[1] - x[1] * q[0]];
}

/**
 * RK4 で逆追跡。q0 を与えた場合は「方向」とみなして E = 1 の null 条件で規格化する。
 * q0 = null の場合は options.tetrad と options.localDirection から非規格化の (E_∞, q) を作る。
 */
export function integratePgNullGeodesic(
  x0: Float64Vec3,
  q0: Float64Vec3 | null,
  options: PgGeodesicOptions = {},
): PgGeodesicResult {
  const stepScale = options.stepScale ?? 0.02;
  const maxSteps = options.maxSteps ?? 400_000;
  let x: Float64Vec3 = [...x0];
  let q: Float64Vec3;
  let gObs = 1;
  let eInf = 1;
  if (q0) {
    q = covectorFromDirection(x, q0);
  } else {
    if (!options.tetrad || !options.localDirection) throw new Error('tetrad and localDirection are required');
    const init = initialRayFromTetrad(x, options.tetrad, options.localDirection);
    q = init.q;
    eInf = init.eInf;
    gObs = init.gObs;
  }
  const r0 = Math.hypot(...x);
  const inside = r0 <= INSIDE_MODE_OBSERVER_RADIUS;
  const rCap = options.captureRadius ?? (inside ? INSIDE_CAPTURE_RADIUS : 1.001);
  const rEsc = options.escapeRadius ?? Math.max(2 * r0, 400);
  const qBlowup2 = Q_BLOWUP_FACTOR * Math.max(eInf * eInf, 1);
  let rMin = r0;
  let swept = 0;
  let tBack = 0;
  let maxErr = Math.abs(pgConstraint(x, q, eInf));
  const e0 = pgEnergy(x, q);
  const eScale = Math.max(Math.abs(eInf), 1e-9);
  const l0v = pgAngularMomentum(x, q);
  const l0 = Math.hypot(...l0v);
  // 動径光線（L ≈ 0）で丸め誤差（|x| ~ 400 での x × q の打ち消し）を相対化しないよう、分母の下限を r₀|q₀| の 10⁻⁴ とする
  // （L ≥ 10⁻⁴ r₀|q₀|、すなわち視線と動径のなす角 ≳ 0.006° では純粋な相対誤差）
  const lScale = Math.max(l0, 1e-4 * r0 * Math.hypot(...q));
  let maxEErr = Math.abs(e0 - eInf) / eScale;
  let maxLErr = 0;
  const conserved = () => ({ maxEnergyError: maxEErr, maxAngularMomentumError: maxLErr });
  const add = (a: Float64Vec3, b: Float64Vec3, s: number): Float64Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
  const captured = (i: number, dir: Float64Vec3): PgGeodesicResult => ({
    fate: 'captured',
    finalDirection: dir,
    rMin,
    sweptAngle: swept,
    coordinateTimeBack: tBack,
    maxConstraintError: maxErr,
    ...conserved(),
    gObs,
    eInf,
    steps: i,
  });

  // E_∞ ≤ 0：無限遠から来た光ではない（地平面内側のみで起こる）→ 積分せずに暗黒（GLSL の steps = 0 と同一）
  if (!(eInf > 0)) return captured(0, [0, 0, 0]);

  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(...x);
    const k1 = pgRayDerivatives(x, q, eInf);
    if (r < rCap) return captured(i, k1.dx);
    if (inside && q[0] * q[0] + q[1] * q[1] + q[2] * q[2] > qBlowup2) return captured(i, k1.dx);
    if (r > rEsc && x[0] * k1.dx[0] + x[1] * k1.dx[1] + x[2] * k1.dx[2] > 0) {
      const l = Math.hypot(...k1.dx);
      return {
        fate: 'escaped',
        finalDirection: [k1.dx[0] / l, k1.dx[1] / l, k1.dx[2] / l],
        rMin,
        sweptAngle: swept,
        coordinateTimeBack: tBack,
        maxConstraintError: maxErr,
        ...conserved(),
        gObs,
        eInf,
        steps: i,
      };
    }
    const stepLen = stepScale * Math.max(r - 0.6, 0.15);
    const h = stepLen / Math.hypot(...k1.dx);
    const k2 = pgRayDerivatives(add(x, k1.dx, h / 2), add(q, k1.dq, h / 2), eInf);
    const k3 = pgRayDerivatives(add(x, k2.dx, h / 2), add(q, k2.dq, h / 2), eInf);
    const k4 = pgRayDerivatives(add(x, k3.dx, h), add(q, k3.dq, h), eInf);
    const xn: Float64Vec3 = [0, 0, 0];
    const qn: Float64Vec3 = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      xn[j] = x[j] + (h / 6) * (k1.dx[j] + 2 * k2.dx[j] + 2 * k3.dx[j] + k4.dx[j]);
      qn[j] = q[j] + (h / 6) * (k1.dq[j] + 2 * k2.dq[j] + 2 * k3.dq[j] + k4.dq[j]);
    }
    tBack += (h / 6) * (k1.a + 2 * k2.a + 2 * k3.a + k4.a);
    const cx = x[1] * xn[2] - x[2] * xn[1];
    const cy = x[2] * xn[0] - x[0] * xn[2];
    const cz = x[0] * xn[1] - x[1] * xn[0];
    swept += Math.atan2(Math.hypot(cx, cy, cz), x[0] * xn[0] + x[1] * xn[1] + x[2] * xn[2]);
    x = xn;
    q = qn;
    const rn = Math.hypot(...x);
    if (rn < rMin) rMin = rn;
    const qn2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2];
    if (rn > rCap && (!inside || qn2 <= qBlowup2)) {
      maxErr = Math.max(maxErr, Math.abs(pgConstraint(x, q, eInf)));
      maxEErr = Math.max(maxEErr, Math.abs(pgEnergy(x, q) - eInf) / eScale);
      if (lScale > 0) {
        const lv = pgAngularMomentum(x, q);
        maxLErr = Math.max(maxLErr, Math.hypot(lv[0] - l0v[0], lv[1] - l0v[1], lv[2] - l0v[2]) / lScale);
      }
    }
  }
  return captured(maxSteps, [0, 0, 0]);
}
