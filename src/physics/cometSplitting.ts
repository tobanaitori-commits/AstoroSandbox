/**
 * 大彗星の核の一部が、惑星のそばを通るときにはがれる（ADR 0075）。three.js 非依存。単位は world と同じ（G = 1、M☉・R☉・t₀）。
 *
 * 観測にもとづく部分（Boehnhardt 2004「Split comets」Comets II pp. 301–316、Sekanina 1977・1982）：
 * - 彗星は潮汐によらず（熱の応力・自転・ガスの圧力など）核の一部を落とすことがある（ウェスト彗星 1976・百武彗星 1996・73P など）。
 * - 破片は小さく（数十 m〜数 km）、多くは数日〜数週間で暗くなって消える。割れたときに親も増光する。
 * - 破片は親より大きい非重力の減速（太陽の引力の 1e-5〜1e-3）を受けて親の後ろへ遅れる。小さい破片ほど大きい。
 *
 * 演出の部分 [ILLUSTRATIVE]（ユーザーの要望 2026-12-13：映画のように、地球のそばを通ったときに割れて破片が地球に落ちる）：
 * - 割れる時：割れやすさ f（0〜1）の彗星が、惑星に最も近づいたとき（距離 SPLIT_NEAR_AU 以内）に確率 f で割れる。
 *   惑星の潮汐は 0.1 au では核を割るには何桁も足りないので、物理の起こり方ではない。
 * - 離れる速さ：本物は 0.1〜数 m/s で、0.1 au 先から目で分かれて見えるまで何週間もかかる。
 *   落ちない破片は 0.2〜1 km/s で離す。
 * - 落ちる破片（1 個）：その惑星の中心に当たる軌道に乗せる。惑星に対する速さは親の彗星の惑星に対する速さと同じ
 *   （突入の速さが彗星として自然な値になる）。太陽と惑星の重力を入れて狙いを当てはめる（aimAtPlanet）。
 */

/** 割れる範囲：惑星からの距離 [au] */
export const SPLIT_NEAR_AU = 0.5;
/** 1 つの彗星が割れる回数の上限（破片は割れない） */
export const SPLIT_MAX_EVENTS = 1;
/** 親の増光 [等級] と戻る時間 [日]（ウェスト彗星は分裂のころ数等の増光）[APPROXIMATION] */
export const PARENT_BURST_MAG = 1.5;
export const PARENT_BURST_DECAY_DAYS = 3;
/** 破片の増光の戻る時間 [日]（Boehnhardt 2004：二次的な破片の多くは数日〜数週間で消える）[APPROXIMATION] */
export const BURST_DECAY_DAYS_MIN = 4;
export const BURST_DECAY_DAYS_MAX = 12;
/** 落ちない破片の離れる速さ [km/s]（演出）[ILLUSTRATIVE] */
export const DRIFT_DV_KMS_MIN = 0.2;
export const DRIFT_DV_KMS_MAX = 1.0;
/** 落ちる破片の半径：親の 2%（下限 0.1 km）[ILLUSTRATIVE] */
export const IMPACTOR_RADIUS_FRAC = 0.02;
/** 破片の半径の下限 [km]（bodies.ts の彗星の下限と同じ） */
const MIN_FRAGMENT_KM = 0.1;

/** 決まった乱数（mulberry32）。seed から [0, 1) を順に返す */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedOf = (id: number, k: number, salt: number) => (Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca77) ^ salt) >>> 0;

/** k 回目（0 始まり）の最接近で割れるか：割れやすさ f の確率（同じ彗星・同じ回目なら毎回同じ） */
export function splitsAtApproach(id: number, k: number, fragility: number): boolean {
  if (!(fragility > 0) || k >= SPLIT_MAX_EVENTS) return false;
  if (fragility >= 1) return true;
  return rng(seedOf(id, k, 0x51ed270b))() < fragility;
}

export interface SplitFragment {
  radiusKm: number;
  /** 落ち着いた後の絶対等級（表面積の比） */
  absMag: number;
  /** 割れた直後の増光 [等級]（absMag − burstMag から始まる） */
  burstMag: number;
  burstDecayDays: number;
  /** 非重力の減速（太陽の引力に対する比、太陽から外向き）。落ちる破片は 0（狙いを外さない） */
  ngBeta: number;
  /** 離れる速さ [km/s] と向き（単位ベクトル）。落ちる破片は aimAtPlanet で決めるので使わない */
  dvKmS: number;
  dir: [number, number, number];
  /** 惑星に落ちる破片 */
  impactor: boolean;
}

export interface SplitPlan {
  fragments: SplitFragment[];
  parentBurstMag: number;
  parentBurstDecayDays: number;
}

function fragmentLook(parent: { radiusKm: number; absMag: number }, radiusKm: number, decayDays: number) {
  const absMag = parent.absMag - 5 * Math.log10(radiusKm / parent.radiusKm);
  // 割れた直後は親より 1 等暗い明るさから
  return { absMag, burstMag: Math.max(0, absMag - (parent.absMag + 1)), burstDecayDays: decayDays };
}

/** k 回目の分裂の中身（決まった乱数）：落ちる破片 1 個と、離れていく破片 0〜2 個 */
export function splitPlan(parent: { id: number; radiusKm: number; absMag: number }, k: number): SplitPlan {
  const r = rng(seedOf(parent.id, k, 0x2c1b3c6d));
  const decay = () => BURST_DECAY_DAYS_MIN + (BURST_DECAY_DAYS_MAX - BURST_DECAY_DAYS_MIN) * r();
  const fragments: SplitFragment[] = [];
  const ri = Math.max(MIN_FRAGMENT_KM, IMPACTOR_RADIUS_FRAC * parent.radiusKm);
  fragments.push({ radiusKm: ri, ...fragmentLook(parent, ri, decay()), ngBeta: 0, dvKmS: 0, dir: [1, 0, 0], impactor: true });
  const nDrift = Math.min(2, Math.floor(r() * 3));
  for (let i = 0; i < nDrift; i++) {
    const radiusKm = Math.min(0.15 * parent.radiusKm, Math.max(MIN_FRAGMENT_KM, (0.05 + 0.1 * r()) * parent.radiusKm));
    const look = fragmentLook(parent, radiusKm, decay());
    const ngBeta = Math.min(1e-3, Math.max(1e-5, 1e-4 / radiusKm));
    const dvKmS = DRIFT_DV_KMS_MIN + (DRIFT_DV_KMS_MAX - DRIFT_DV_KMS_MIN) * r();
    const z = 2 * r() - 1;
    const ph = 2 * Math.PI * r();
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    fragments.push({ radiusKm, ...look, ngBeta, dvKmS, dir: [s * Math.cos(ph), s * Math.sin(ph), z], impactor: false });
  }
  return { fragments, parentBurstMag: PARENT_BURST_MAG, parentBurstDecayDays: PARENT_BURST_DECAY_DAYS };
}

/** 増光による絶対等級のずれ（負 = 明るい）：時刻 t [s] に、t0 [s] で −burstMag、e 倍の時間 decayDays [日] で 0 へ */
export function burstMagOffset(burstMag: number, t0Sec: number, decayDays: number, tSec: number): number {
  if (!(burstMag > 0) || tSec < t0Sec || !(decayDays > 0)) return 0;
  return -burstMag * Math.exp(-(tSec - t0Sec) / (decayDays * 86400));
}

type V3 = [number, number, number];

/** 引き寄せる天体（位置・速度・質量、G = 1） */
export interface Attractor {
  pos: V3;
  vel: V3;
  mass: number;
}

/**
 * 試験粒子を位置 pos から時間 T 後に惑星 attractors[target] の中心に当てる速度（G = 1）。
 * 引き寄せる天体どうしも動かす（4 次のルンゲ＝クッタ、steps 刻み）。狙いは外れの向きのニュートン法（数値の微分）。
 * 戻り値：速度と、当てはめた後の外れの距離
 */
export function aimAtPlanet(pos: V3, attractors: readonly Attractor[], target: number, T: number, steps = 600): { vel: V3; miss: number } {
  const n = attractors.length;
  const miss = (v: V3): V3 => {
    // 状態：[粒子, 天体…] の位置と速度
    const m = attractors.map((a) => a.mass);
    let y = [...pos, ...v, ...attractors.flatMap((a) => [...a.pos, ...a.vel])];
    const f = (s: number[]): number[] => {
      const d = new Array(s.length).fill(0);
      const P = (k: number) => [s[6 + k * 6], s[6 + k * 6 + 1], s[6 + k * 6 + 2]];
      // 粒子
      d[0] = s[3];
      d[1] = s[4];
      d[2] = s[5];
      for (let j = 0; j < n; j++) {
        const q = P(j);
        const dx = q[0] - s[0];
        const dy = q[1] - s[1];
        const dz = q[2] - s[2];
        const r3 = Math.max(Math.hypot(dx, dy, dz), 1e-9) ** 3;
        d[3] += (m[j] * dx) / r3;
        d[4] += (m[j] * dy) / r3;
        d[5] += (m[j] * dz) / r3;
      }
      for (let i = 0; i < n; i++) {
        const o = 6 + i * 6;
        d[o] = s[o + 3];
        d[o + 1] = s[o + 4];
        d[o + 2] = s[o + 5];
        const qi = P(i);
        for (let j = 0; j < n; j++) {
          if (j === i) continue;
          const qj = P(j);
          const dx = qj[0] - qi[0];
          const dy = qj[1] - qi[1];
          const dz = qj[2] - qi[2];
          const r3 = Math.max(Math.hypot(dx, dy, dz), 1e-9) ** 3;
          d[o + 3] += (m[j] * dx) / r3;
          d[o + 4] += (m[j] * dy) / r3;
          d[o + 5] += (m[j] * dz) / r3;
        }
      }
      return d;
    };
    const h = T / steps;
    const add = (a: number[], b: number[], k: number) => a.map((x, i) => x + k * b[i]);
    for (let s = 0; s < steps; s++) {
      const k1 = f(y);
      const k2 = f(add(y, k1, h / 2));
      const k3 = f(add(y, k2, h / 2));
      const k4 = f(add(y, k3, h));
      y = y.map((x, i) => x + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    }
    const o = 6 + target * 6;
    return [y[0] - y[o], y[1] - y[o + 1], y[2] - y[o + 2]];
  };
  const tg = attractors[target];
  // 初めの推定：惑星の T 後の位置（等速）へまっすぐ
  let v: V3 = [0, 1, 2].map((i) => (tg.pos[i] + tg.vel[i] * T - pos[i]) / T) as V3;
  let e = miss(v);
  for (let it = 0; it < 8 && Math.hypot(...e) > 0; it++) {
    const dv = Math.max(Math.hypot(...v), 1e-12) * 1e-6;
    // ヤコビ行列 J[i][j] = ∂e_i/∂v_j
    const J = [0, 1, 2].map(() => [0, 0, 0]);
    for (let j = 0; j < 3; j++) {
      const vp = [...v] as V3;
      vp[j] += dv;
      const ep = miss(vp);
      for (let i = 0; i < 3; i++) J[i][j] = (ep[i] - e[i]) / dv;
    }
    const step = solve3(J, e);
    v = [v[0] - step[0], v[1] - step[1], v[2] - step[2]];
    e = miss(v);
  }
  return { vel: v, miss: Math.hypot(...e) };
}

function solve3(A: number[][], b: number[]): V3 {
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  if (!(Math.abs(D) > 0)) return [0, 0, 0];
  const col = (k: number) => A.map((row, i) => row.map((x, j) => (j === k ? b[i] : x)));
  return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D];
}
