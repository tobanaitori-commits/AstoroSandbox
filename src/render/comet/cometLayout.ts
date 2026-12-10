/**
 * 彗星シーンの表示用レイアウト（three.js 非依存）。物理量は src/physics/cometImpact.ts から受け取り、
 * ここでは画面に収めるための縮尺・圧縮と、決定的な乱数配置だけを行う。
 */
import { mulberry32 } from '../../core/timeController';
import { cometStateAtDistance, dustSyndyneOffset, type EntryTrajectory } from '../../physics/cometImpact';

export const SYNDYNE_BETAS = 6;
export const SYNDYNE_TAUS = 24;

export interface SyndyneGrid {
  /** [β][τ] の順の (反太陽方向, 公転の進行方向) 成分。最大の長さを 1 に規格化（形は保つ） */
  points: Float32Array;
  /** 規格化前の最大の長さ [AU] */
  lengthAu: number;
  /** 代表の β の尾の先端が反太陽方向から後方へ曲がった角 [deg] */
  lagDeg: number;
}

/** β の中心値の前後に広げた扇と、日心距離に応じた放出時間の範囲 */
export function buildDustSyndyneGrid(rAu: number, betaDust: number): SyndyneGrid {
  const state = cometStateAtDistance(rAu);
  const [x, y] = state.position;
  const r = Math.hypot(x, y);
  const rh: [number, number] = [x / r, y / r];
  const vr = state.velocity[0] * rh[0] + state.velocity[1] * rh[1];
  const tx = state.velocity[0] - vr * rh[0];
  const ty = state.velocity[1] - vr * rh[1];
  const tn = Math.hypot(tx, ty);
  const th: [number, number] = [tx / tn, ty / tn];

  const lo = Math.max(0.05, betaDust * 0.4);
  const hi = Math.min(0.8, betaDust * 1.5);
  // 軌道の時間尺度 ∝ r^1.5 に合わせる（1 AU で 20 日）
  const tauMax = 20 * rAu ** 1.5;
  const raw = new Float64Array(SYNDYNE_BETAS * SYNDYNE_TAUS * 2);
  let max = 0;
  for (let b = 0; b < SYNDYNE_BETAS; b++) {
    const beta = lo + ((hi - lo) * b) / (SYNDYNE_BETAS - 1);
    for (let k = 0; k < SYNDYNE_TAUS; k++) {
      const d = dustSyndyneOffset(state, beta, (tauMax * k) / (SYNDYNE_TAUS - 1));
      const i = 2 * (b * SYNDYNE_TAUS + k);
      raw[i] = d[0] * rh[0] + d[1] * rh[1];
      raw[i + 1] = d[0] * th[0] + d[1] * th[1];
      max = Math.max(max, Math.hypot(raw[i], raw[i + 1]));
    }
  }
  const points = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) points[i] = max > 0 ? raw[i] / max : 0;
  const mid = 2 * (Math.floor(SYNDYNE_BETAS / 2) * SYNDYNE_TAUS + SYNDYNE_TAUS - 1);
  return { points, lengthAu: max, lagDeg: (Math.atan2(-raw[mid + 1], raw[mid]) * 180) / Math.PI };
}

// ───────────────────────────── 塵の尾の柱密度の表（ADR 0027 V4） ─────────────────────────────

export const DUST_MAP_W = 256;
export const DUST_MAP_H = 128;
/** 柱密度の上限（上位 3% の値 = 1 に対して） */
export const DUST_MAP_CLIP = 4;

export interface DustDensityMap {
  /** RG：(柱密度（上位 3% の値 = 1、DUST_MAP_CLIP で切る）, 平均の放出からの時間 τ/τ_max)。行は y（公転の進行方向）、列は x（反太陽方向） */
  data: Float32Array;
  /** 表の範囲（シンダイン格子と同じ規格化の座標） */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/** シェーダーの syndyne() と同じ補間（扇の外の β は端の差で延長） */
function syndynePoint(points: Float32Array, bf: number, tf: number): [number, number] {
  const B = SYNDYNE_BETAS;
  const T = SYNDYNE_TAUS;
  const cb = Math.min(Math.max(bf, 0), 1) * (B - 1);
  const ct = Math.min(Math.max(tf, 0), 1) * (T - 1);
  const b0 = Math.min(Math.floor(cb), B - 2);
  const t0 = Math.min(Math.floor(ct), T - 2);
  const fb = cb - b0;
  const ft = ct - t0;
  const at = (b: number, t: number, c: number) => points[2 * (b * T + t) + c];
  const lerp = (a: number, b: number, w: number) => a + (b - a) * w;
  const out: [number, number] = [0, 0];
  for (let c = 0; c < 2; c++) {
    const p = lerp(lerp(at(b0, t0, c), at(b0, t0 + 1, c), ft), lerp(at(b0 + 1, t0, c), at(b0 + 1, t0 + 1, c), ft), fb);
    const spread = lerp(at(B - 1, t0, c), at(B - 1, t0 + 1, c), ft) - lerp(at(0, t0, c), at(0, t0 + 1, c), ft);
    out[c] = p + spread * (bf - Math.min(Math.max(bf, 0), 1));
  }
  return out;
}

/**
 * 塵の尾の軌道面での柱密度：(β, τ) を細かく標本にとってシンダイン格子から位置を求め、表へ重みを積む。
 * 標本は (β, τ) で一様なので、表の密度は自然にヤコビアンの逆数（扇が広がるほど薄い）になる [APPROXIMATION]。
 * 重み：β の分布（扇の中央が多い）× 放出の割合（一定＋間欠的な噴出 = シンクロンの縞「ストリエ」。噴出の時刻はシードで決める [ILLUSTRATIVE]）。
 */
export function buildDustDensityMap(grid: SyndyneGrid, seed: number): DustDensityMap {
  const NB = 160;
  const NT = 360;
  const bfAt = (i: number) => -0.25 + (1.5 * i) / (NB - 1);
  const tfAt = (k: number) => k / (NT - 1);
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < NB; i += 3) {
    for (let k = 0; k < NT; k += 3) {
      const [x, y] = syndynePoint(grid.points, bfAt(i), tfAt(k));
      xMin = Math.min(xMin, x);
      xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y);
      yMax = Math.max(yMax, y);
    }
  }
  const pad = 0.04 * Math.max(xMax - xMin, yMax - yMin);
  xMin -= pad;
  xMax += pad;
  yMin -= pad;
  yMax += pad;

  const rnd = mulberry32(seed);
  const bursts = Array.from({ length: 7 }, () => ({ t: 0.08 + 0.85 * rnd(), w: 0.006 + 0.01 * rnd(), a: 0.6 + 1.0 * rnd() }));
  const dens = new Float64Array(DUST_MAP_W * DUST_MAP_H);
  const tauSum = new Float64Array(DUST_MAP_W * DUST_MAP_H);
  const sx = (DUST_MAP_W - 1) / (xMax - xMin);
  const sy = (DUST_MAP_H - 1) / (yMax - yMin);
  for (let i = 0; i < NB; i++) {
    const bf = bfAt(i);
    const wb = Math.exp(-(((bf - 0.5) / 0.42) ** 2));
    for (let k = 0; k < NT; k++) {
      const tf = tfAt(k);
      let rate = 0.55;
      for (const b of bursts) rate += b.a * Math.exp(-(((tf - b.t) / b.w) ** 2));
      const taper = Math.min(1, tf / 0.02) * (tf > 0.8 ? 1 - (tf - 0.8) / 0.2 : 1);
      const w = wb * rate * taper;
      if (!(w > 0)) continue;
      const [x, y] = syndynePoint(grid.points, bf, tf);
      const fx = (x - xMin) * sx;
      const fy = (y - yMin) * sy;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const ax = fx - ix;
      const ay = fy - iy;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const xx = ix + dx;
          const yy = iy + dy;
          if (xx < 0 || yy < 0 || xx >= DUST_MAP_W || yy >= DUST_MAP_H) continue;
          const ww = w * (dx ? ax : 1 - ax) * (dy ? ay : 1 - ay);
          dens[yy * DUST_MAP_W + xx] += ww;
          tauSum[yy * DUST_MAP_W + xx] += ww * tf;
        }
      }
    }
  }
  // 放出速度の広がりの代わりに 3×3 のぼかしを 1 回
  const blur = new Float64Array(dens.length);
  const blurTau = new Float64Array(dens.length);
  for (let y = 0; y < DUST_MAP_H; y++) {
    for (let x = 0; x < DUST_MAP_W; x++) {
      let a = 0;
      let b = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= DUST_MAP_W || yy >= DUST_MAP_H) continue;
          const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          a += dens[yy * DUST_MAP_W + xx] * k;
          b += tauSum[yy * DUST_MAP_W + xx] * k;
          n += k;
        }
      }
      blur[y * DUST_MAP_W + x] = a / n;
      blurTau[y * DUST_MAP_W + x] = b / n;
    }
  }
  // 核のすぐそばは全シンダインが集まって密度が発散する（そこはコマの光に埋もれる）。上位 3% の値で規格化し、DUST_MAP_CLIP で切る
  const nz = Array.from(blur).filter((v) => v > 0).sort((a, b) => a - b);
  const norm = nz.length ? nz[Math.min(nz.length - 1, Math.floor(0.97 * nz.length))] : 1;
  const data = new Float32Array(DUST_MAP_W * DUST_MAP_H * 2);
  for (let i = 0; i < blur.length; i++) {
    data[2 * i] = norm > 0 ? Math.min(DUST_MAP_CLIP, blur[i] / norm) : 0;
    data[2 * i + 1] = blur[i] > 0 ? blurTau[i] / blur[i] : 1;
  }
  return { data, xMin, xMax, yMin, yMax };
}

/** 衝突まで secondsToImpact の砕片と衝突点の距離 [R_J]。実距離（数百 R_J）を対数で圧縮 [ILLUSTRATIVE] */
export function sl9ApproachDistanceRj(secondsToImpact: number): number {
  return 0.9 * Math.log(1 + Math.max(secondsToImpact, 0) / 7200);
}

/** 決定的な乱数の vec4 配列（粒子の属性） */
export function seededAttributes(count: number, seed: number): Float32Array {
  const rnd = mulberry32(seed);
  const out = new Float32Array(count * 4);
  for (let i = 0; i < out.length; i++) out[i] = rnd();
  return out;
}

// ───────────────────────────── 大気突入の軌跡 ─────────────────────────────

/** チェリャビンスクのシーンの単位長 = 10 km */
export const KM_PER_UNIT = 10;
export const EARTH_RADIUS_UNITS = 637.1;

/** 地球中心が (0, −R, 0)。downrange は爆発の位置を原点にした値 */
export function entryScenePosition(altitudeKm: number, downrangeKm: number): [number, number, number] {
  const r = EARTH_RADIUS_UNITS + altitudeKm / KM_PER_UNIT;
  const a = downrangeKm / KM_PER_UNIT / EARTH_RADIUS_UNITS;
  return [r * Math.sin(a), r * Math.cos(a) - EARTH_RADIUS_UNITS, 0];
}

/** 爆発（エネルギー解放が最大）の地点の downrange [km] */
export function peakDownrangeKm(traj: EntryTrajectory): number {
  let best = traj.samples[0];
  for (const s of traj.samples) if (Math.abs(s.t - traj.peakTimeSec) < Math.abs(best.t - traj.peakTimeSec)) best = s;
  return best.downrangeKm;
}
