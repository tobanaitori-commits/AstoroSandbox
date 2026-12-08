import type { TelemetryValue } from '../core/types';

/** 計測器表示用の数値フォーマット（極端なスケールは指数表記） */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e6 || a < 1e-3) return v.toExponential(3);
  if (Number.isInteger(v)) return String(v);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(3);
  return v.toPrecision(4);
}

export function formatValue(v: TelemetryValue): string {
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
}
