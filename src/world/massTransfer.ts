/**
 * サンドボックスの連星の質量移動（ADR 0076）。three.js 非依存。単位：太陽単位（G = 1、長さ R☉、時間 t₀）。
 *
 * - あふれる側（donor）：恒星・褐色矮星・白色矮星・惑星。受け取る側（accretor）：あふれる側を最も強く引く（G m / r² が最大の）質量のある天体。
 *   2 天体の相対運動が束縛されていて、あふれる側の半径がロッシュ・ローブ（Eggleton、今の間隔で）より大きいとき、流れが出ているとみなす。
 * - 流れの形は連星と一緒に回る座標系で止まって見える（円軌道の定常流）[APPROXIMATION]。回る座標系の x 軸を今の「受け取る側 → あふれる側」に、
 *   z 軸を相対運動の角運動量に合わせ、間隔 a で拡大して置く。粒子は軌跡に沿って進む（τ = Ω t、Ω は半長軸から）。
 * - 流れが出始めた時刻からの経過で、流れが L1 から伸び、円化半径に輪ができ、粘性で円盤に広がる様子を描く（広がる時間は縮めている）[ILLUSTRATIVE]。
 * - 質量は移さない（天体の質量・軌道は変えない）。流れは描くだけ [APPROXIMATION]。
 */
import { pathAt, pathDuration, rocheLobeRadius, rocheStream, type RocheStream, type StreamPath } from '../physics/rocheLobe';
import type { BodyClass } from './bodies';
import type { Vec3 } from './scene';

export const TRANSFER_STREAM_PARTICLES = 1400;
/**
 * ローブを満たしたとみなす割合（ADR 0076 追記 4）：光球がローブの 0.5% 内側でも、大気（圧力のスケールハイト H_p/R ≈ 10⁻³ 程度）が L1 からあふれる
 * （Ritter 1988, A&A 202, 93）。早送りの後はちょうど満たす所に置くので、そこでも流れが出るように [APPROXIMATION]
 */
export const FILL_THRESHOLD = 0.995;

export interface TransferBody {
  id: number;
  cls: BodyClass;
  mass: number;
  radius: number;
  pos: Vec3;
  vel: Vec3;
}

export interface TransferPair {
  donorId: number;
  accretorId: number;
  /** q = M_d / M_a */
  q: number;
  /** 今の間隔 [R☉] */
  separation: number;
  /** 相対運動の半長軸 [R☉] */
  semiMajor: number;
  /** あふれる側の半径 / ロッシュ・ローブの半径 */
  fill: number;
  /** 受け取る側の半径 / 間隔 */
  accretorR: number;
}

const DONOR: ReadonlySet<BodyClass> = new Set<BodyClass>(['star', 'brown_dwarf', 'white_dwarf', 'planet']);

/** あふれている組を、満ちている度合いの大きい順に */
export function findTransfers(bodies: readonly TransferBody[]): TransferPair[] {
  const out: TransferPair[] = [];
  for (const d of bodies) {
    if (!DONOR.has(d.cls) || !(d.mass > 0) || !(d.radius > 0)) continue;
    let best: TransferBody | null = null;
    let bestPull = 0;
    for (const o of bodies) {
      if (o === d || !(o.mass > 0)) continue;
      const r2 = (o.pos[0] - d.pos[0]) ** 2 + (o.pos[1] - d.pos[1]) ** 2 + (o.pos[2] - d.pos[2]) ** 2;
      const pull = o.mass / r2;
      if (pull > bestPull) {
        bestPull = pull;
        best = o;
      }
    }
    if (!best) continue;
    const a = best;
    const rx = d.pos[0] - a.pos[0];
    const ry = d.pos[1] - a.pos[1];
    const rz = d.pos[2] - a.pos[2];
    const r = Math.hypot(rx, ry, rz);
    // 触れている組は接触の規則（ADR 0044）に任せる
    if (!(r > d.radius + a.radius)) continue;
    const vx = d.vel[0] - a.vel[0];
    const vy = d.vel[1] - a.vel[1];
    const vz = d.vel[2] - a.vel[2];
    const M = d.mass + a.mass;
    const eps = (vx * vx + vy * vy + vz * vz) / 2 - M / r;
    if (!(eps < 0)) continue;
    const q = d.mass / a.mass;
    const fill = d.radius / (rocheLobeRadius(q) * r);
    if (!(fill > FILL_THRESHOLD)) continue;
    // 相手の方があふれていれば、そちらを donor にする（両方あふれる接触連星は片方だけ）
    if (DONOR.has(a.cls) && a.radius / (rocheLobeRadius(1 / q) * r) > fill) continue;
    out.push({ donorId: d.id, accretorId: a.id, q, separation: r, semiMajor: -M / (2 * eps), fill, accretorR: a.radius / r });
  }
  return out.sort((x, y) => y.fill - x.fill);
}

/** 流れの形のキャッシュ（q と受け取る側の半径 / 間隔を 2% 刻みに丸める） */
const cache = new Map<string, RocheStream>();
const quant = (v: number) => Math.round(Math.log(v) / Math.log(1.02));
export function cachedStream(q: number, accretorR: number): RocheStream {
  const key = `${quant(q)}:${quant(Math.max(accretorR, 1e-9))}`;
  let s = cache.get(key);
  if (!s) {
    if (cache.size > 64) cache.clear();
    s = rocheStream(1.02 ** quant(q), 1.02 ** quant(Math.max(accretorR, 1e-9)));
    cache.set(key, s);
  }
  return s;
}

/** 決まった疑似乱数（粒子ごとのばらつき）[0, 1) */
function hash01(i: number, salt: number): number {
  let h = Math.imul(i ^ (salt * 0x9e3779b9), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * 始まりからの経過（無次元の時間 s = Ω (t − t_on)）[ILLUSTRATIVE な時間の目安]：
 * - 流れは L1 から出始め、s 以前に出た粒子はない（出た時刻 = 今 − 年齢）
 * - 真ん中の筋が近点を過ぎた時刻 s_ring に、円化半径 R_circ に輪ができる
 * - 円盤は DISK_FILL の間に濃くなり、内縁・外縁は R_circ から DISK_SPREAD の時定数で広がる（粘性で広がる）。
 *   実際の粘性の時間は公転の何十〜何百倍だが、見える長さに縮めている
 * - 流れは今の円盤の外縁 r_edge(s) で止める（ホットスポット）
 */
export const DISK_FILL = 2 * Math.PI * 2;
export const DISK_SPREAD = 2 * Math.PI * 1.5;

/** 温度の目安 [K]（色だけに使う）[ILLUSTRATIVE]：円盤の外縁・ホットスポット・内縁の上限 */
export const DISK_T_OUT = 5500;
export const HOTSPOT_T = 14000;

export interface TransferFrame {
  stream: RocheStream;
  /** 書いた粒子の数（流れ + 円盤） */
  n: number;
  /** 受け取る側の位置（ワールド） */
  host: Vec3;
  /** 今の円盤の外縁（ワールド、R☉。円盤がなければ 0） */
  diskOuter: number;
  /** 円盤（なければ null）：回る座標系の軸、間隔 a [R☉]、内縁・外縁 [a]、濃さ 0〜1、ホットスポットの向き（回る座標系の角 [rad]）、τ = Ω t */
  disk: { ex: Vec3; ez: Vec3; a: number; rIn: number; rOut: number; fill: number; hotspot: number; tau: number; mu: number } | null;
}

export interface TransferOut {
  /** ワールド座標（xyz を並べる） */
  pos: Float64Array;
  /** 色の温度 [K] */
  temp: Float32Array;
  /** 粒子のぼかしの大きさ（ワールド、R☉） */
  size: Float32Array;
  /**
   * 明るさの重み 0〜1：流れに沿った粒子の間隔 / ぼかしの大きさ。粒子は同じ時間おきに出るので、遅い所（L1 の近く）ほど重なる。
   * 重ねても流れの明るさがそろうように割る [ILLUSTRATIVE]
   */
  weight: Float32Array;
}

export function makeTransferOut(): TransferOut {
  const n = TRANSFER_STREAM_PARTICLES;
  return { pos: new Float64Array(3 * n), temp: new Float32Array(n), size: new Float32Array(n), weight: new Float32Array(n) };
}

/** 軌跡が受け取る側（原点）から r_edge の内側に初めて入る時間（入らなければ軌跡の長さ） */
function laneEnd(lane: StreamPath, rEdge: number): number {
  for (let i = 0; i < lane.n; i++) {
    const r = Math.hypot(lane.pos[3 * i], lane.pos[3 * i + 1], lane.pos[3 * i + 2]);
    if (r < rEdge) return i * lane.step;
  }
  return pathDuration(lane);
}

/**
 * 時刻 t の粒子を out に書く。tOn は流れが出始めた時刻（世界の時刻）。donor・accretor はワールドの位置・速度・質量、donorTeff はあふれる側の温度
 */
export function transferParticles(pair: TransferPair, donor: TransferBody, accretor: TransferBody, t: number, tOn: number, donorTeff: number, out: TransferOut): TransferFrame {
  const s = cachedStream(pair.q, pair.accretorR);
  const a = pair.separation;
  // 回る座標系の軸（x：受け取る側 → あふれる側、z：角運動量）
  const ex: Vec3 = [(donor.pos[0] - accretor.pos[0]) / a, (donor.pos[1] - accretor.pos[1]) / a, (donor.pos[2] - accretor.pos[2]) / a];
  const v: Vec3 = [donor.vel[0] - accretor.vel[0], donor.vel[1] - accretor.vel[1], donor.vel[2] - accretor.vel[2]];
  let ez: Vec3 = [ex[1] * v[2] - ex[2] * v[1], ex[2] * v[0] - ex[0] * v[2], ex[0] * v[1] - ex[1] * v[0]];
  const lz = Math.hypot(ez[0], ez[1], ez[2]);
  ez = lz > 0 ? [ez[0] / lz, ez[1] / lz, ez[2] / lz] : [0, 1, 0];
  const ey: Vec3 = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
  const M = donor.mass + accretor.mass;
  const omega = Math.sqrt(M / pair.semiMajor ** 3);
  const tau = omega * t;
  const since = omega * (t - tOn);
  const h = accretor.pos;
  const { pos, temp, size, weight } = out;
  const put = (k: number, x: number, y: number, z: number) => {
    pos[3 * k] = h[0] + a * (x * ex[0] + y * ey[0] + z * ez[0]);
    pos[3 * k + 1] = h[1] + a * (x * ex[1] + y * ey[1] + z * ez[1]);
    pos[3 * k + 2] = h[2] + a * (x * ex[2] + y * ey[2] + z * ez[2]);
  };
  if (!(since >= 0)) return { stream: s, n: 0, host: [h[0], h[1], h[2]], diskOuter: 0, disk: null };
  // 輪ができる時刻と、今の円盤の外縁
  const sRing = pathDuration(s.lanes[0]);
  const rOut = s.diskOuter;
  const diskAge = since - sRing;
  const rEdge = s.disk && diskAge > 0 ? s.rCirc + (rOut - s.rCirc) * (1 - Math.exp(-diskAge / DISK_SPREAD)) : 0;
  const p = [0, 0, 0];
  const p2 = [0, 0, 0];
  const width = 0.03;
  let k = 0;
  const lanes = s.lanes.length;
  const perLane = Math.floor(TRANSFER_STREAM_PARTICLES / lanes);
  for (let l = 0; l < lanes; l++) {
    const lane = s.lanes[l];
    const T = pathDuration(lane);
    if (!(T > 0)) continue;
    const end = rEdge > 0 ? laneEnd(lane, rEdge) : T;
    for (let j = 0; j < perLane; j++) {
      const i = l * perLane + j;
      // 粒子の年齢（軌跡に沿って進む。並びが規則的に見えないよう少しずらす）
      const age = (((tau + ((j + hash01(i, 7)) / perLane) * T) % T) + T) % T;
      // 始まりより前に出た粒子・円盤の縁より先の粒子は描かない
      if (age > since || age > end) continue;
      pathAt(lane, age, p);
      // 速さ（回る座標系）から、隣の粒子までの道のり = 速さ × 出る間隔 T / perLane
      pathAt(lane, Math.min(T, age + lane.step), p2);
      const sp = Math.hypot(p2[0] - p[0], p2[1] - p[1], p2[2] - p[2]) / lane.step;
      weight[k] = Math.min(1, (sp * T) / perLane / width);
      const jit = 0.006;
      put(k, p[0], p[1] + jit * (hash01(i, 1) - 0.5), p[2] + jit * (hash01(i, 2) - 0.5));
      // 色：あふれる側の温度のまま進み、終わりの 15% でホットスポット（円盤の縁・表面に当たる所）の温度へ
      const f = Math.max(0, (age / end - 0.85) / 0.15);
      temp[k] = donorTeff + (HOTSPOT_T - donorTeff) * f * f;
      // 流れの太さ（音速 / Ω ほど）
      size[k] = width * a;
      k++;
    }
  }
  let disk: TransferFrame['disk'] = null;
  if (s.disk && diskAge > 0) {
    // 内縁：受け取る側の表面の 1.5 倍（BH などで小さすぎれば外縁の 1%）。輪（R_circ）から内側・外側へ広がる
    const rInFinal = Math.min(s.rCirc * 0.5, Math.max(1.5 * pair.accretorR, 0.01 * rOut));
    const spread = 1 - Math.exp(-diskAge / DISK_SPREAD);
    const rIn = s.rCirc - (s.rCirc - rInFinal) * spread;
    // ホットスポット：真ん中の筋が今の外縁に届く所の向き
    pathAt(s.lanes[0], laneEnd(s.lanes[0], rEdge), p);
    const hotspot = Math.atan2(p[1], p[0]);
    disk = { ex, ez, a, rIn: Math.min(rIn, rEdge * 0.98), rOut: rEdge, fill: Math.min(1, diskAge / DISK_FILL), hotspot, tau, mu: pair.q / (1 + pair.q) };
  }
  return { stream: s, n: k, host: [h[0], h[1], h[2]], diskOuter: disk ? rEdge * a : 0, disk };
}
