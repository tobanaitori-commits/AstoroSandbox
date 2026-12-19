/**
 * 2体のケプラー軌道要素 (a, e, i, Ω, ω, ν) と相対状態ベクトル (r, v) の相互変換 [ESTABLISHED]。
 * three.js 非依存。単位系は sandbox 標準（G = 1、長さ R☉、質量 M☉、時間 t₀）。
 *
 * 座標の向き（world/solarSystem.ts の toSandbox に一致）：
 *   黄道 J2000 [x_ecl, y_ecl, z_ecl] ↔ sandbox [x_ecl, z_ecl, -y_ecl]
 * つまり sandbox の +y が黄道北極、XZ 面が黄道基準面、+x が春分点方向。
 */

import { T0_SECONDS } from '../world/units';

export type Vec3Tuple = [number, number, number];

/** UI スライダーでの離心率の上限（束縛楕円のみ編集するため 1 未満に抑える） */
export const ORBIT_MAX_E = 0.95;

export interface OrbitalElements {
  /** 軌道長半径 a [R☉] */
  a: number;
  /** 離心率 e (0 ≤ e < 1) */
  e: number;
  /** 軌道傾斜角 i [deg] (0..180) */
  incDeg: number;
  /** 昇交点黄経 Ω [deg] (0..360) */
  omegaDeg: number;
  /** 近点引数 ω [deg] (0..360) */
  argpDeg: number;
  /** 真近点角 ν [deg] (0..360) */
  nuDeg: number;
}

export interface OsculatingOrbit extends OrbitalElements {
  /** 束縛楕円軌道（e < 1 かつ比エネルギー ε < 0）なら true */
  bound: boolean;
  /** 近点距離 q = p / (1 + e) [R☉] */
  periapsis: number;
  /** 遠点距離 Q = a(1 + e) [R☉]。非束縛軌道では null */
  apoapsis: number | null;
  /** 公転周期 T [s]。非束縛軌道では null */
  periodS: number | null;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const dot = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec3Tuple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: readonly number[]): number => Math.hypot(a[0], a[1], a[2]);
const scale = (a: readonly number[], k: number): Vec3Tuple => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: readonly number[], b: readonly number[]): Vec3Tuple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** 角度 [deg] を [0, 360) に正規化する */
export function wrapDeg360(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const w = ((deg % 360) + 360) % 360;
  return w >= 360 || w === 0 ? 0 : w;
}

/** sandbox 座標 [x, y, z] → 黄道基準座標 [x_ecl, y_ecl, z_ecl] (det = +1) */
export function sandboxToEcl(v: readonly number[]): Vec3Tuple {
  return [v[0], -v[2], v[1]];
}

/** 黄道基準座標 [x_ecl, y_ecl, z_ecl] → sandbox 座標 [x, y, z] (det = +1) */
export function eclToSandbox(v: readonly number[]): Vec3Tuple {
  return [v[0], v[2], -v[1]];
}

/** ケプラーの第3法則 T = 2π √(a³/μ) · t₀ [s] */
export function orbitalPeriodSeconds(a: number, mu: number): number {
  return a > 0 && mu > 0 && Number.isFinite(a) && Number.isFinite(mu)
    ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) * T0_SECONDS
    : Number.NaN;
}

/**
 * 中心天体からの相対位置 rRel・相対速度 vRel と μ = m1 + m2 から接触軌道要素を求める [ESTABLISHED]。
 * 中心へまっすぐ落ちる（角運動量 ≈ 0）や無効な入力は null。
 */
export function stateToOrbitalElements(
  rRel: readonly number[],
  vRel: readonly number[],
  mu: number,
): OsculatingOrbit | null {
  if (!(mu > 0) || !Number.isFinite(mu)) return null;
  const r = sandboxToEcl(rRel);
  const v = sandboxToEcl(vRel);
  const rn = norm(r);
  const vn = norm(v);
  if (!(rn > 0) || !Number.isFinite(rn) || !Number.isFinite(vn)) return null;

  const h = cross(r, v);
  const hn = norm(h);
  if (!(hn > 1e-12 * rn * Math.max(vn, 1e-300))) return null;

  const hHat = scale(h, 1 / hn);
  // 離心率ベクトル e = (v × h)/μ - r/|r|
  const ev = sub(scale(cross(v, h), 1 / mu), scale(r, 1 / rn));
  const e = norm(ev);
  const p = (hn * hn) / mu;
  const eps = 0.5 * vn * vn - mu / rn;
  const bound = e < 1 - 1e-7 && eps < 0;
  const a = bound
    ? p / (1 - e * e)
    : Math.abs(eps) > 1e-15 * (mu / rn)
      ? -mu / (2 * eps)
      : Number.POSITIVE_INFINITY;
  const periapsis = p / (1 + e);
  const apoapsis = bound ? a * (1 + e) : null;
  const periodS = bound ? orbitalPeriodSeconds(a, mu) : null;

  const incDeg = Math.acos(Math.max(-1, Math.min(1, hHat[2]))) * RAD2DEG;

  // 昇交点ベクトル n = z_ecl × h = [-h_y, h_x, 0]
  const nx = -h[1];
  const ny = h[0];
  const nn = Math.hypot(nx, ny);
  let omegaDeg: number;
  let nHat: Vec3Tuple;
  if (nn < 1e-9 * hn) {
    omegaDeg = 0;
    nHat = [1, 0, 0];
  } else {
    nHat = [nx / nn, ny / nn, 0];
    omegaDeg = wrapDeg360(Math.atan2(nHat[1], nHat[0]) * RAD2DEG);
  }

  // 軌道面内の直交基底 (nHat, hHat × nHat) は順行・逆行どちらでも整合する
  const qN = cross(hHat, nHat);
  let argpDeg: number;
  let nuDeg: number;
  if (e < 1e-6) {
    argpDeg = 0;
    nuDeg = wrapDeg360(Math.atan2(dot(qN, r), dot(nHat, r)) * RAD2DEG);
  } else {
    const eHat = scale(ev, 1 / e);
    const qE = cross(hHat, eHat);
    argpDeg = wrapDeg360(Math.atan2(dot(qN, eHat), dot(nHat, eHat)) * RAD2DEG);
    nuDeg = wrapDeg360(Math.atan2(dot(qE, r), dot(eHat, r)) * RAD2DEG);
  }

  return {
    a,
    e,
    incDeg,
    omegaDeg,
    argpDeg,
    nuDeg,
    bound,
    periapsis,
    apoapsis,
    periodS,
  };
}

/**
 * ケプラー軌道要素 (a, e, i, Ω, ω, ν) と μ から sandbox 座標の相対位置・相対速度を計算する [ESTABLISHED]。
 * 束縛楕円 (a > 0, 0 ≤ e < 1) のみ対応。
 */
export function orbitalElementsToState(
  el: OrbitalElements,
  mu: number,
): { r: Vec3Tuple; v: Vec3Tuple } | null {
  if (
    !(el.a > 0) ||
    !(el.e >= 0 && el.e < 1) ||
    !(mu > 0) ||
    !Number.isFinite(el.a) ||
    !Number.isFinite(el.e) ||
    !Number.isFinite(el.incDeg) ||
    !Number.isFinite(el.omegaDeg) ||
    !Number.isFinite(el.argpDeg) ||
    !Number.isFinite(el.nuDeg) ||
    !Number.isFinite(mu)
  ) {
    return null;
  }

  const p = el.a * (1 - el.e * el.e);
  const nu = el.nuDeg * DEG2RAD;
  const cosNu = Math.cos(nu);
  const sinNu = Math.sin(nu);
  const denom = 1 + el.e * cosNu;
  if (!(denom > 0)) return null;

  const rMag = p / denom;
  const xP = rMag * cosNu;
  const yP = rMag * sinNu;
  const vFac = Math.sqrt(mu / p);
  const vxP = -vFac * sinNu;
  const vyP = vFac * (el.e + cosNu);

  const om = el.omegaDeg * DEG2RAD;
  const inc = el.incDeg * DEG2RAD;
  const ap = el.argpDeg * DEG2RAD;
  const cO = Math.cos(om);
  const sO = Math.sin(om);
  const cI = Math.cos(inc);
  const sI = Math.sin(inc);
  const co = Math.cos(ap);
  const so = Math.sin(ap);

  // R_z(Ω) R_x(i) R_z(ω) による周焦点座標 (P, Q) → 黄道基準座標
  const P: Vec3Tuple = [
    cO * co - sO * so * cI,
    sO * co + cO * so * cI,
    so * sI,
  ];
  const Q: Vec3Tuple = [
    -cO * so - sO * co * cI,
    -sO * so + cO * co * cI,
    co * sI,
  ];

  const rEcl: Vec3Tuple = [
    xP * P[0] + yP * Q[0],
    xP * P[1] + yP * Q[1],
    xP * P[2] + yP * Q[2],
  ];
  const vEcl: Vec3Tuple = [
    vxP * P[0] + vyP * Q[0],
    vxP * P[1] + vyP * Q[1],
    vxP * P[2] + vyP * Q[2],
  ];

  return {
    r: eclToSandbox(rEcl),
    v: eclToSandbox(vEcl),
  };
}

/** 非束縛軌道・中心落下からの安全な円軌道初期化（現在の角度と安全距離を保つ） */
export function defaultSafeOrbit(rRel: readonly number[], minSafeR: number): OrbitalElements {
  const r = sandboxToEcl(rRel);
  const d = norm(r);
  const nuDeg = d > 1e-12 ? wrapDeg360(Math.atan2(r[1], r[0]) * RAD2DEG) : 0;
  return {
    a: Math.max(d, minSafeR),
    e: 0,
    incDeg: 0,
    omegaDeg: 0,
    argpDeg: 0,
    nuDeg,
  };
}
