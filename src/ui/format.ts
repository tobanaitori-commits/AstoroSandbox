import type { TelemetryValue } from '../core/types';
import type { TranslateFn } from '../i18n';

/**
 * 実験が出す文字列値のうち '@' で始まるものは i18n キー（'@key|name=value|…' で差し込み値を渡せる）。
 * 例：'@bhShowcase.undefinedInside.clock'、'@bhShowcase.blueshiftDiverged|max=1000'
 */
export function translateTelemetryString(v: string, t: TranslateFn): string {
  const [key, ...pairs] = v.slice(1).split('|');
  const vars: Record<string, string> = {};
  for (const p of pairs) {
    const i = p.indexOf('=');
    if (i > 0) vars[p.slice(0, i)] = p.slice(i + 1);
  }
  return t(key, vars);
}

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
