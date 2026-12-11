/**
 * 潮汐破壊の破片の流れ（ADR 0044 §4）。three.js 非依存。単位：太陽単位（G = 1、長さ R☉、時間 t₀）。
 *
 * 恒星が BH の潮汐破壊半径 r_t = 2.44 R (M/m)^(1/3) に入った時刻で恒星を消し、破片の流れに置き換える。
 * - 破片は BH のまわりのケプラー運動の試験粒子（重力を及ぼさない・1PN なし・BH の加速度は無視）[APPROXIMATION]
 * - 比エネルギーの幅 Δε = G M R / r_p²（凍結近似、tde.ts と同じ）、破片 i の比エネルギー ε_i = ε_star + e_i Δε（e_i は tde.ts の generateDebris、一様）
 * - 破片の初めの位置は恒星の中の点（半径 R の球の中、generateDebris の offset）、速度は恒星の速度の向きで大きさを ε_i に合わせる
 * - 最も束縛された破片が戻るまで t_fb = 2π G M / (2Δε)^(3/2)、降着率 ∝ t^(−5/3)（tde.ts の fallbackRate、近点通過から数える）
 * - 束縛された破片は 2 回目の近点を過ぎたら降着した（描かない）とみなす [APPROXIMATION]
 */
import { ROCHE_COEFFICIENT, generateDebris, type TdeDebris } from '../physics/tde';
import { keplerUniversal } from './smallBodies';
import type { Vec3 } from './scene';

export const STREAM_PARTICLES = 3000;

export interface TdeStream {
  /** 通し番号（出来事と結ぶ） */
  id: number;
  /** 破片が回る BH の id */
  hostId: number;
  /** 壊れた恒星の id */
  starId: number;
  /** 壊れた時刻（世界の時刻） */
  t0: number;
  /** G M_BH */
  mu: number;
  starMass: number;
  starRadius: number;
  /** 壊れた時の恒星の BH に対する位置・速度 */
  x0: Vec3;
  v0: Vec3;
  /** 恒星の軌道の近点距離 */
  rp: number;
  /** 恒星の軌道の比エネルギー */
  epsStar: number;
  /** 比エネルギーの幅 Δε */
  deltaE: number;
  /** 最も束縛された破片が戻るまで（近点通過から）[t₀] */
  tfb: number;
  /** 壊れた時から近点通過まで [t₀]（近点を過ぎた後に壊れたときは 0 以下） */
  tPeri: number;
  debris: TdeDebris;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossV = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** 潮汐破壊半径 r_t = 2.44 R (M_BH/M)^(1/3)（tde.ts と同じ係数） */
export function tidalRadius(starMass: number, starRadius: number, bhMass: number): number {
  return ROCHE_COEFFICIENT * starRadius * Math.cbrt(bhMass / starMass);
}

/** BH の地平面の半径 r_+ = (1 + √(1 − χ²)) G M / c² */
export function horizonRadius(bhMass: number, spin: number, c: number): number {
  const chi = Math.min(1, Math.abs(spin));
  return ((1 + Math.sqrt(1 - chi * chi)) * bhMass) / (c * c);
}

/** 近点距離と、近点までの時間（2 体のケプラー、普遍の式：r_p = h²/(μ(1+e))、時間は離心近点角・放物線・双曲線で） */
export function periapsisOf(mu: number, x: Vec3, v: Vec3): { rp: number; tPeri: number; eps: number } {
  const r = norm(x);
  const eps = dot(v, v) / 2 - mu / r;
  const h = norm(crossV(x, v));
  const e = Math.sqrt(Math.max(0, 1 + (2 * eps * h * h) / (mu * mu)));
  const rp = (h * h) / (mu * (1 + e));
  const rv = dot(x, v);
  // 近点までの時間：今の位置の真近点角 ν から
  const cosNu = Math.max(-1, Math.min(1, ((h * h) / (mu * r) - 1) / Math.max(e, 1e-12)));
  let nu = Math.acos(cosNu);
  if (rv < 0) nu = -nu;
  let tFromPeri: number;
  if (Math.abs(e - 1) < 1e-6) {
    const D = Math.tan(nu / 2);
    // Barker の式：t = √(2 r_p³/μ) (D + D³/3)
    tFromPeri = Math.sqrt((2 * rp ** 3) / mu) * (D + D ** 3 / 3);
  } else if (e < 1) {
    const a = -mu / (2 * eps);
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
    tFromPeri = Math.sqrt(a ** 3 / mu) * (E - e * Math.sin(E));
  } else {
    const a = mu / (2 * eps);
    const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    tFromPeri = Math.sqrt(a ** 3 / mu) * (e * Math.sinh(F) - F);
  }
  return { rp, tPeri: -tFromPeri, eps };
}

export function makeStream(o: { id: number; hostId: number; starId: number; t0: number; bhMass: number; starMass: number; starRadius: number; x0: Vec3; v0: Vec3; seed?: number; count?: number }): TdeStream {
  const mu = o.bhMass;
  const { rp, tPeri, eps } = periapsisOf(mu, o.x0, o.v0);
  const deltaE = (mu * o.starRadius) / (rp * rp);
  const tfb = (2 * Math.PI * mu) / (2 * deltaE) ** 1.5;
  return {
    id: o.id,
    hostId: o.hostId,
    starId: o.starId,
    t0: o.t0,
    mu,
    starMass: o.starMass,
    starRadius: o.starRadius,
    x0: [...o.x0] as Vec3,
    v0: [...o.v0] as Vec3,
    rp,
    epsStar: eps,
    deltaE,
    tfb,
    tPeri,
    debris: generateDebris(o.count ?? STREAM_PARTICLES, o.seed ?? 1644),
  };
}

/** 束縛された破片の割合 */
export function streamBoundFraction(s: TdeStream): number {
  let n = 0;
  for (const e of s.debris.energy) if (s.epsStar + e * s.deltaE < 0) n++;
  return n / s.debris.energy.length;
}

/** 降着率 [M☉ / t₀]（tde.ts の fallbackRate と同じ式、近点通過から数える）。積分すると恒星の質量の半分 */
export function streamFallbackRate(s: TdeStream, t: number): number {
  const since = t - s.t0 - s.tPeri;
  if (!(since >= s.tfb)) return 0;
  return (s.starMass / (3 * s.tfb)) * (since / s.tfb) ** (-5 / 3);
}

/**
 * 時刻 t の破片の BH に対する位置（xyz を並べた配列、count × 3）。まだ降着していない破片だけを前に詰め、個数を返す。
 * 時刻が壊れる前なら 0 個
 */
export function streamPositions(s: TdeStream, t: number, out: Float64Array): number {
  const dt = t - s.t0;
  if (!(dt >= 0)) return 0;
  const n = s.debris.energy.length;
  const vhat: Vec3 = [s.v0[0], s.v0[1], s.v0[2]];
  const vl = norm(vhat);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const eps = s.epsStar + s.debris.energy[i] * s.deltaE;
    const x: Vec3 = [
      s.x0[0] + s.debris.offset[3 * i] * s.starRadius,
      s.x0[1] + s.debris.offset[3 * i + 1] * s.starRadius,
      s.x0[2] + s.debris.offset[3 * i + 2] * s.starRadius,
    ];
    const sp = Math.sqrt(Math.max(0, 2 * (eps + s.mu / norm(x))));
    const v: Vec3 = [(vhat[0] / vl) * sp, (vhat[1] / vl) * sp, (vhat[2] / vl) * sp];
    if (eps < 0) {
      // 2 回目の近点を過ぎたら降着した
      const a = -s.mu / (2 * eps);
      const P = 2 * Math.PI * Math.sqrt(a ** 3 / s.mu);
      if (dt > s.tPeri + P) continue;
    }
    const p = keplerUniversal(x, v, s.mu, dt).pos;
    if (!p.every(Number.isFinite)) continue;
    out[3 * k] = p[0];
    out[3 * k + 1] = p[1];
    out[3 * k + 2] = p[2];
    k++;
  }
  return k;
}
