/**
 * 時計の時刻を「計算できる桁まで」表示する（ADR 0026 §3）。
 *
 * 時計の固有時間・見えている時刻は倍精度（相対 2.2e-16）で、閉じた式または Gauss–Legendre 積分＋ニュートン法
 * （許容 1e-15）で求める（src/physics/schwarzschildClocks.ts）。座標時 T は 1 コマごとの和なので、
 * 解放後の短い τ でも絶対誤差は |T|·ε 程度になる。これらをまとめて相対 1e-14（≈ 45ε）を計算の不確かさとし、
 * それより細かい桁は出さない。物理モデル（理想的な時計・シュワルツシルト時空）の妥当性はこの不確かさに含めない。
 */

/** 計算の相対不確かさ（倍精度の丸め＋世界線の数値解法） */
export const CLOCK_TIME_REL_UNC = 1e-14;

/** 値 value [s] の計算の不確かさ [s]。scale は桁落ちの基準（同じ計算に入る最大の時刻、例：いまの座標時 T） */
export function clockTimeUncertainty(value: number, scale = 0): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return Math.max(Math.abs(value), Math.abs(scale)) * CLOCK_TIME_REL_UNC + 1e-40;
}

/** 2 つの時刻の差と、その不確かさ（両方の不確かさの和） */
export function preciseDifference(a: number, b: number, scale = 0): { value: number; unc: number } {
  const big = Math.max(Math.abs(a), Math.abs(b), Math.abs(scale));
  return { value: a - b, unc: 2 * clockTimeUncertainty(big) };
}

export type PreciseUnit = 's' | 'ms' | 'us' | 'ns' | 'ps' | 'fs' | '';

const UNITS: [number, PreciseUnit][] = [
  [1, 's'],
  [1e-3, 'ms'],
  [1e-6, 'us'],
  [1e-9, 'ns'],
  [1e-12, 'ps'],
  [1e-15, 'fs'],
];

const MAX_DECIMALS = 15;

function group3(digits: string, fromLeft: boolean): string {
  const out: string[] = [];
  if (fromLeft) {
    for (let i = 0; i < digits.length; i += 3) out.push(digits.slice(i, i + 3));
  } else {
    for (let i = digits.length; i > 0; i -= 3) out.unshift(digits.slice(Math.max(0, i - 3), i));
  }
  return out.join(' ');
}

export interface PreciseText {
  /** 数字（3 桁ごとに空白、負号は U+2212）。単位は含まない */
  text: string;
  unit: PreciseUnit;
  /** 値が不確かさより小さい（計算できる範囲を超えた） */
  belowPrecision: boolean;
}

/** sec [s] を不確かさ unc [s] より細かい桁を出さずに書く */
export function formatPreciseSeconds(sec: number, unc: number): PreciseText {
  if (!Number.isFinite(sec) || !(unc > 0)) return { text: '', unit: '', belowPrecision: false };
  const a = Math.abs(sec);
  if (a === 0) {
    const [, unit] = UNITS.find(([u]) => u <= unc) ?? UNITS[UNITS.length - 1];
    return { text: '0', unit, belowPrecision: false };
  }
  if (a < unc) return { text: '', unit: '', belowPrecision: true };
  const [size, unit] = UNITS.find(([u]) => a >= u) ?? UNITS[UNITS.length - 1];
  const decimals = Math.min(MAX_DECIMALS, Math.max(0, Math.floor(-Math.log10(unc / size) + 1e-9)));
  const v = a / size;
  if (v >= 1e21) return { text: `${sec < 0 ? '−' : ''}${v.toExponential(3)}`, unit, belowPrecision: false };
  const [ip, fp] = v.toFixed(decimals).split('.');
  const text = `${sec < 0 ? '−' : ''}${group3(ip, false)}${fp ? `.${group3(fp, true)}` : ''}`;
  return { text, unit, belowPrecision: false };
}
