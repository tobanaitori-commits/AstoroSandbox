/**
 * サンドボックスの大気突入の知らせ（ADR 0044 §6、6D-5）。three.js 非依存。
 *
 * ワールドが記録した突入の値（地表での相対速度・突入角・直径・密度・質量）から：
 * - 運動エネルギー E = ½ m v² [Mt TNT]（1 Mt = 4.184×10¹⁵ J）
 * - 地球に似た大気（気候の区分 temperate）なら、comet-showcase と同じ突入の計算（cometImpact.ts の simulateEntry：指数大気・抵抗・
 *   アブレーション・パンケーキ破砕）で、空中で爆発する高度か地表に届くか。ほかの大気（薄い・暴走温室・凍った・巨大惑星）は
 *   大気の模型がないので計算しない [APPROXIMATION]。
 * 強度：彗星 10⁴ Pa（ゆるい氷と塵、強度の範囲の下限）、ほかは 1.5 MPa（チェリャビンスク）[APPROXIMATION]。
 */
import { IMPACT_RANGES } from '../world/scene';
import { CHELYABINSK, simulateEntry } from './cometImpact';

export const MT_TNT_J = 4.184e15;
export const COMET_ENTRY_STRENGTH_PA = 1e4;

export interface EntryInput {
  speedKmS: number;
  angleDeg: number;
  diameterM: number;
  densityKgM3: number;
  massKg: number;
  regime: string;
}

export interface EntrySummary {
  energyMt: number;
  /** 地球に似た大気で計算したか */
  computed: boolean;
  /** 空中で爆発した高度 [km]（地表に届いたら null） */
  airburstKm: number | null;
  reachedGround: boolean;
}

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

export function entrySummary(e: EntryInput, comet: boolean): EntrySummary {
  const energyMt = (0.5 * e.massKg * (e.speedKmS * 1000) ** 2) / MT_TNT_J;
  if (e.regime !== 'temperate') return { energyMt, computed: false, airburstKm: null, reachedGround: false };
  const traj = simulateEntry({
    diameterM: e.diameterM,
    speedKmS: Math.max(e.speedKmS, IMPACT_RANGES.speedKmS[0]),
    entryAngleDeg: clamp(e.angleDeg, IMPACT_RANGES.entryAngleDeg),
    densityKgM3: clamp(e.densityKgM3, [300, 8000]),
    tensileStrengthPa: comet ? COMET_ENTRY_STRENGTH_PA : CHELYABINSK.tensileStrengthPa,
  });
  return { energyMt, computed: true, airburstKm: traj.reachedGround ? null : traj.peakAltitudeKm, reachedGround: traj.reachedGround };
}
