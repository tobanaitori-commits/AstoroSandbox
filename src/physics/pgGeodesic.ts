/**
 * Painlevé–Gullstrand（PG）デカルト座標での null 測地線の逆追跡（CPU float64 参照実装）。
 * GPU レイトレーサー（src/render/raytracer/bhPhase1Raytracer.ts）の GLSL はこの関数と同じ式・同じ刻み制御を使う。
 * テスト（tests/schwarzschildPhysics.test.ts）で Binet 方程式の積分・臨界衝突パラメータ・弱場の曲がり角と照合する。
 *
 * 単位系：R_s = 1, c = 1。座標系：PG デカルト (T, x, y, z)、BH 中心が原点。
 *
 * ハミルトン形式（MTW §25.6 / Hamilton & Lisle 2008 の計量を逆計量にしたもの）：
 *   g^TT = −1, g^Ti = −v^i, g^ij = δ^ij − v^i v^j,   v = −r^{−3/2} x
 *   H = ½ g^μν p_μ p_ν = 0（null）
 * 定常性から p_T = −E は保存。E = 1 に規格化した「逆向き」の共変運動量 q_i = −k_i（k は実際の光子の運動量）
 * を状態にとると、逆追跡のアフィンパラメータ λ に対して
 *   dx/dλ = q − v (1 + v·q)
 *   dq/dλ = −(1 + v·q) r^{−3/2} [ q − 1.5 (x·q) x / r² ]
 *   dT/dλ = −(1 + v·q)        （逆追跡なので座標時は減少。|q| = |1 + v·q| が null 条件）
 * いずれも r = 1（地平面）で正則であり、r → 0 でのみ発散する。
 *
 * 周波数比：観測者が測るエネルギーを E_obs = 1 として k を作ると、E_∞ = −k_T。
 *   q = −k_spatial / E_∞,   g_obs = E_obs / E_∞ = 1/E_∞（無限遠の静止光源に対する青方偏移）
 * 軌道上の放射体（4 元速度 u_e）との周波数比は g = g_obs / (−k̂·u_e)、−k̂·u_e = u_e^T + q·u_e^{spatial}。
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
  /** 1 + v·q（= −dT/dλ） */
  a: number;
}

/** 右辺（GLSL の pgDeriv と同一） */
export function pgRayDerivatives(x: Float64Vec3, q: Float64Vec3): PgDerivative {
  const r2 = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
  const r = Math.sqrt(r2);
  const rm32 = 1 / (r * Math.sqrt(r));
  const v: Float64Vec3 = [-rm32 * x[0], -rm32 * x[1], -rm32 * x[2]];
  const vq = v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
  const a = 1 + vq;
  const xq = x[0] * q[0] + x[1] * q[1] + x[2] * q[2];
  const c = (1.5 * xq) / r2;
  return {
    dx: [q[0] - v[0] * a, q[1] - v[1] * a, q[2] - v[2] * a],
    dq: [-a * rm32 * (q[0] - c * x[0]), -a * rm32 * (q[1] - c * x[1]), -a * rm32 * (q[2] - c * x[2])],
    a,
  };
}

/** null 条件の相対誤差 (|q|² − (1 + v·q)²) / |q|² */
export function pgConstraint(x: Float64Vec3, q: Float64Vec3): number {
  const v = riverVelocity(x);
  const q2 = q[0] ** 2 + q[1] ** 2 + q[2] ** 2;
  const a = 1 + v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
  return (q2 - a * a) / q2;
}

/** 観測者テトラッドと観測者系の方向から、規格化した逆向き運動量 q と g_obs = E_obs/E_∞ を作る */
export function initialRayFromTetrad(x: Float64Vec3, t: Tetrad, dir: Float64Vec3): { q: Float64Vec3; gObs: number } {
  const k = photonMomentumFromLocalDirection(x, t, dir);
  const kl = lowerIndex(x, k);
  const eInf = -kl[0];
  return { q: [-kl[1] / eInf, -kl[2] / eInf, -kl[3] / eInf], gObs: 1 / eInf };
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
  /** 捕獲判定の半径（既定 1.001。GPU では 1.01） */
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
   * 保存エネルギーの最大相対誤差 |E − 1|。E は状態 (x, q) から null 条件で復元した値 E = |q| − v·q
   * （H ∝ |p|² − (E − v·p)² = 0、q = −p, E = 1 に規格化。式は pgGeodesic.ts 冒頭を参照）。
   */
  maxEnergyError: number;
  /** 角運動量 L = |x × q|（PG の空間断面は平坦かつ球対称なので p_φ を含むベクトル全体が保存）の最大相対誤差 */
  maxAngularMomentumError: number;
  gObs: number;
  steps: number;
}

/** 状態から復元したエネルギー E = |q| − v·q（E = 1 規格化。r > 0 で正則） */
export function pgEnergy(x: Float64Vec3, q: Float64Vec3): number {
  const v = riverVelocity(x);
  return Math.hypot(q[0], q[1], q[2]) - (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]);
}

/** 角運動量ベクトル L = x × q（共変成分 q_i を用いた p_φ の一般化。dL/dλ = 0 は pgRayDerivatives から直接示せる） */
export function pgAngularMomentum(x: Float64Vec3, q: Float64Vec3): Float64Vec3 {
  return [x[1] * q[2] - x[2] * q[1], x[2] * q[0] - x[0] * q[2], x[0] * q[1] - x[1] * q[0]];
}

/**
 * RK4 で逆追跡。q0 を与えた場合は「方向」とみなして null 条件で規格化する。
 * q0 = null の場合は options.tetrad と options.localDirection から初期条件を作る。
 */
export function integratePgNullGeodesic(
  x0: Float64Vec3,
  q0: Float64Vec3 | null,
  options: PgGeodesicOptions = {},
): PgGeodesicResult {
  const stepScale = options.stepScale ?? 0.02;
  const maxSteps = options.maxSteps ?? 400_000;
  const rCap = options.captureRadius ?? 1.001;
  let x: Float64Vec3 = [...x0];
  let q: Float64Vec3;
  let gObs = 1;
  if (q0) {
    q = covectorFromDirection(x, q0);
  } else {
    if (!options.tetrad || !options.localDirection) throw new Error('tetrad and localDirection are required');
    const init = initialRayFromTetrad(x, options.tetrad, options.localDirection);
    q = init.q;
    gObs = init.gObs;
  }
  const r0 = Math.hypot(...x);
  const rEsc = options.escapeRadius ?? Math.max(2 * r0, 400);
  let rMin = r0;
  let swept = 0;
  let tBack = 0;
  let maxErr = Math.abs(pgConstraint(x, q));
  const e0 = pgEnergy(x, q);
  const l0v = pgAngularMomentum(x, q);
  const l0 = Math.hypot(...l0v);
  let maxEErr = Math.abs(e0 - 1);
  let maxLErr = 0;
  const conserved = () => ({ maxEnergyError: maxEErr, maxAngularMomentumError: maxLErr });
  const add = (a: Float64Vec3, b: Float64Vec3, s: number): Float64Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];

  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(...x);
    const k1 = pgRayDerivatives(x, q);
    if (r < rCap) {
      return { fate: 'captured', finalDirection: k1.dx, rMin, sweptAngle: swept, coordinateTimeBack: tBack, maxConstraintError: maxErr, ...conserved(), gObs, steps: i };
    }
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
        steps: i,
      };
    }
    const stepLen = stepScale * Math.max(r - 0.6, 0.15);
    const h = stepLen / Math.hypot(...k1.dx);
    const k2 = pgRayDerivatives(add(x, k1.dx, h / 2), add(q, k1.dq, h / 2));
    const k3 = pgRayDerivatives(add(x, k2.dx, h / 2), add(q, k2.dq, h / 2));
    const k4 = pgRayDerivatives(add(x, k3.dx, h), add(q, k3.dq, h));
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
    if (rn > rCap) {
      maxErr = Math.max(maxErr, Math.abs(pgConstraint(x, q)));
      maxEErr = Math.max(maxEErr, Math.abs(pgEnergy(x, q) - 1));
      if (l0 > 0) {
        const lv = pgAngularMomentum(x, q);
        maxLErr = Math.max(maxLErr, Math.hypot(lv[0] - l0v[0], lv[1] - l0v[1], lv[2] - l0v[2]) / l0);
      }
    }
  }
  return { fate: 'captured', finalDirection: [0, 0, 0], rMin, sweptAngle: swept, coordinateTimeBack: tBack, maxConstraintError: maxErr, ...conserved(), gObs, steps: maxSteps };
}
