/**
 * 準惑星・小惑星・彗星（ADR 0042）。three.js 非依存。
 *
 * データ（scripts/buildSmallBodies.ts）：JPL Horizons の太陽中心の状態ベクトル（黄道 J2000、au・au/day）を決まった間隔の元期で持つ。
 * 日時の位置・速度：いちばん近い元期から太陽の 2 体問題で進める（普遍変数のケプラー、楕円・放物線・双曲線をまとめて扱う。
 * Curtis, Orbital Mechanics for Engineering Students, §3.7、Vallado §2.3）[APPROXIMATION：惑星の摂動を元期の間隔の半分の時間だけ無視する、
 * 小惑星 5 年・彗星 2 年で角度にしておおむね 0.5° 以内]。シーンに置いたあとは N 体で動く。
 */
import data from '../data/ephem/smallBodies.json';

export type SmallBodyKind = 'dwarf' | 'asteroid' | 'comet';

export interface SmallBodyEntry {
  key: string;
  name: string;
  kind: SmallBodyKind;
  radiusKm: number;
  /** GM [km³/s²]（不明は null） */
  gm: number | null;
  rotationHours: number | null;
  albedo: number | null;
  /** 小惑星の絶対等級 H、彗星の全光度 M1・K1、塵の多さ */
  H: number | null;
  m1: number | null;
  k1: number | null;
  dust: number | null;
  /** [日（1970-01-01 UT から）, x, y, z, vx, vy, vz]（太陽中心、黄道 J2000、au・au/day） */
  states: number[][];
}

export const SMALL_BODIES = data as unknown as readonly SmallBodyEntry[];

/** 太陽の GM [au³/day²]（ガウスの引力定数 k² ） */
export const GAUSS_MU = 0.01720209895 ** 2;

type V = [number, number, number];

/** Stumpff の関数 C(z)・S(z) */
function stumpff(z: number): [number, number] {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    return [(1 - Math.cos(s)) / z, (s - Math.sin(s)) / (s * z)];
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z);
    return [(Math.cosh(s) - 1) / -z, (Math.sinh(s) - s) / (s * -z)];
  }
  return [1 / 2 - z / 24 + (z * z) / 720, 1 / 6 - z / 120 + (z * z) / 5040];
}

/** 2 体問題で dt だけ進める（普遍変数 χ をニュートン法で解く。楕円は周期の余りで進める） */
export function keplerUniversal(r0: readonly number[], v0: readonly number[], mu: number, dt: number): { pos: V; vel: V } {
  const r0n = Math.hypot(r0[0], r0[1], r0[2]);
  const v2 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  const rv = r0[0] * v0[0] + r0[1] * v0[1] + r0[2] * v0[2];
  const sq = Math.sqrt(mu);
  const alpha = 2 / r0n - v2 / mu;
  let t = dt;
  if (alpha > 1e-12) {
    const period = (2 * Math.PI) / (sq * alpha ** 1.5);
    t = dt - period * Math.round(dt / period);
  }
  // 初期値（Vallado）
  let chi: number;
  if (alpha > 1e-12) chi = sq * t * alpha;
  else if (alpha < -1e-12) {
    const a = 1 / alpha;
    const sgn = t >= 0 ? 1 : -1;
    const arg = (-2 * mu * alpha * t) / (rv + sgn * Math.sqrt(-mu * a) * (1 - r0n * alpha));
    chi = sgn * Math.sqrt(-a) * Math.log(Math.max(arg, 1e-300));
    // 短い時間では対数の初期値が外れる（arg ≤ 1 で符号が逆になる）：近い時刻の初期値にする
    if (!Number.isFinite(chi) || !(arg > 1)) chi = (sq * t) / r0n;
  } else chi = (sq * t) / r0n;
  for (let it = 0; it < 200; it++) {
    const z = alpha * chi * chi;
    const [C, S] = stumpff(z);
    const f = (rv / sq) * chi * chi * C + (1 - alpha * r0n) * chi ** 3 * S + r0n * chi - sq * t;
    const fp = (rv / sq) * chi * (1 - z * S) + (1 - alpha * r0n) * chi * chi * C + r0n;
    let d = f / fp;
    // 大きすぎる一歩を抑える（双曲線の遠い時刻）
    if (Math.abs(d) > Math.abs(chi) + 1) d = Math.sign(d) * (Math.abs(chi) + 1);
    chi -= d;
    if (Math.abs(d) < 1e-13 * Math.max(1, Math.abs(chi))) break;
  }
  const z = alpha * chi * chi;
  const [C, S] = stumpff(z);
  const f = 1 - ((chi * chi) / r0n) * C;
  const g = t - (chi ** 3 / sq) * S;
  const pos: V = [f * r0[0] + g * v0[0], f * r0[1] + g * v0[1], f * r0[2] + g * v0[2]];
  const rn = Math.hypot(pos[0], pos[1], pos[2]);
  const fd = (sq / (rn * r0n)) * (alpha * chi ** 3 * S - chi);
  const gd = 1 - ((chi * chi) / rn) * C;
  const vel: V = [fd * r0[0] + gd * v0[0], fd * r0[1] + gd * v0[1], fd * r0[2] + gd * v0[2]];
  return { pos, vel };
}

/** 日時の太陽中心の位置・速度（黄道 J2000、au・au/day）。データがなければ null */
export function smallBodyHelioState(b: SmallBodyEntry, dateMs: number): { pos: V; vel: V } | null {
  const st = b.states;
  if (st.length === 0) return null;
  const day = dateMs / 86400000;
  let best = st[0];
  for (const s of st) if (Math.abs(s[0] - day) < Math.abs(best[0] - day)) best = s;
  return keplerUniversal([best[1], best[2], best[3]], [best[4], best[5], best[6]], GAUSS_MU, day - best[0]);
}
