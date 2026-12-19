/**
 * 視線速度とドップラー（ADR 0090）。
 *
 * 視線速度 v_r = (v_天体 − v_観測者) · n̂（n̂ は観測者から天体への単位ベクトル）。正は遠ざかる（赤方偏移）、負は近づく（青方偏移）。
 * 単位：位置・速度はサンドボックスの単位（R☉、R☉/t₀、ADR 0016）、出力は km/s。
 * ドップラー：相対論の縦ドップラー 1 + z = √((1 + β)/(1 − β))（β = v_r / c。横ドップラーは無視、Rybicki & Lightman 1979 §4.9）。
 */

import { KM_PER_S_PER_UNIT } from '../world/units';

const C_KMS = 299792.458;

export function radialVelocityKmS(relPos: readonly number[], relVel: readonly number[]): number {
  const d = Math.hypot(relPos[0], relPos[1], relPos[2]);
  if (!(d > 0)) return 0;
  return ((relVel[0] * relPos[0] + relVel[1] * relPos[1] + relVel[2] * relPos[2]) / d) * KM_PER_S_PER_UNIT;
}

/** 縦ドップラーの赤方偏移 z（|v| は光速未満に抑える） */
export function dopplerZ(vKmS: number): number {
  const b = Math.max(-0.999999, Math.min(0.999999, vKmS / C_KMS));
  return Math.sqrt((1 + b) / (1 - b)) - 1;
}

/** 色の飽和の速さ [km/s]（対数で 1 km/s 〜 これ） */
export const RV_SATURATE_KMS = 1e4;

/** 視線速度 → −1（近づく、青）〜 +1（遠ざかる、赤）。対数の目盛り（惑星の 30 km/s でも BH の連星の数千 km/s でも差が見える） */
export function radialVelocityTone(vKmS: number): number {
  if (!Number.isFinite(vKmS) || vKmS === 0) return 0;
  const t = Math.log10(1 + Math.abs(vKmS)) / Math.log10(1 + RV_SATURATE_KMS);
  return Math.sign(vKmS) * Math.min(1, t);
}

/** 色（CSS の rgb）：青 → 白 → 赤 */
export function radialVelocityColor(vKmS: number): string {
  const t = radialVelocityTone(vKmS);
  const blue = [96, 165, 250];
  const white = [235, 235, 235];
  const red = [248, 113, 113];
  const to = t < 0 ? blue : red;
  const k = Math.min(1, Math.abs(t) * 1.6);
  const c = white.map((w, i) => Math.round(w + (to[i] - w) * k));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** 表示の文字（+12.3 km/s・−1,234 km/s） */
export function formatRadialVelocity(vKmS: number): string {
  const a = Math.abs(vKmS);
  const s = vKmS > 0 ? '+' : vKmS < 0 ? '−' : '±';
  const body = a >= 1000 ? Math.round(a).toLocaleString('en-US') : a >= 10 ? a.toFixed(1) : a.toFixed(2);
  return `${s}${body} km/s`;
}
