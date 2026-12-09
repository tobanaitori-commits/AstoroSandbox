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
