/**
 * 輝線スペクトルの色（ADR 0027 V4、超新星残骸）。three.js 非依存。
 *
 * 単位：波長 nm、流束は相対値。色はリニア sRGB（D65）。
 * 出典・区分：
 *   - 等色関数：CIE 1931 2° の多峰ガウスの近似（Wyman, Sloan & Shirley 2013, JCGT 2(2)）[ESTABLISHED の近似]
 *   - XYZ → リニア sRGB：IEC 61966-2-1 の行列 [ESTABLISHED]。sRGB の外の色（[O III] の純粋な青緑など）は負の成分を 0 にして輝度を合わせ直す [APPROXIMATION]
 *   - [N II] 6548/6584・[O III] 4959/5007 の比 1:3：同じ上の準位からの遷移の確率の比 [ESTABLISHED]
 *   - Hα/Hβ = 2.86：再結合の Case B（10⁴ K）[ESTABLISHED]
 *   - SN 1987A のリングの [N II]・[O III]・[S II] の Hβ に対する比：窒素の多いリングの代表的な値として置いた [APPROXIMATION]
 *   - 彗星のコマの C₂ スワンバンド（d³Π_g → a³Π_u）：バンドの頭の波長は分子分光の値 [ESTABLISHED]、Δv の系列の強さの比は
 *     代表的な値 [APPROXIMATION]（各系列をバンドの頭の 1 本の線で代表させる）
 */

export interface EmissionLine {
  nm: number;
  flux: number;
}

function lobe(l: number, mu: number, s1: number, s2: number): number {
  const t = (l - mu) / (l < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

/** CIE 1931 の等色関数 (x̄, ȳ, z̄) */
export function cieXyz(nm: number): [number, number, number] {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}

/** 輝線の集まりの色（リニア sRGB、輝度 0.2126R + 0.7152G + 0.0722B = 1） */
export function lineChroma(lines: readonly EmissionLine[]): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (const l of lines) {
    const [x, y, z] = cieXyz(l.nm);
    X += l.flux * x;
    Y += l.flux * y;
    Z += l.flux * z;
  }
  const rgb = [
    Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z),
  ];
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return lum > 0 ? [rgb[0] / lum, rgb[1] / lum, rgb[2] / lum] : [0, 0, 0];
}

/** 中心 center・半幅 halfWidth [nm] の狭帯域フィルターに入る流束の割合 */
export function bandFraction(lines: readonly EmissionLine[], center: number, halfWidth: number): number {
  let all = 0;
  let inBand = 0;
  for (const l of lines) {
    all += l.flux;
    if (Math.abs(l.nm - center) <= halfWidth) inBand += l.flux;
  }
  return all > 0 ? inBand / all : 0;
}

const HB = 1;
/** SN 1987A の星周リングの主な輝線（Hβ = 1 の相対流束） */
export const SN1987A_RING_LINES: readonly EmissionLine[] = [
  { nm: 486.1, flux: HB },
  { nm: 656.3, flux: 2.86 * HB },
  { nm: 658.4, flux: 4.0 * HB },
  { nm: 654.8, flux: (4.0 / 3) * HB },
  { nm: 500.7, flux: 1.0 * HB },
  { nm: 495.9, flux: (1.0 / 3) * HB },
  { nm: 671.6, flux: 0.5 * HB },
  { nm: 673.1, flux: 0.7 * HB },
];

/** 彗星のコマの C₂ スワンバンドの系列（バンドの頭の波長、Δv = 0 を 1 とする相対的な強さ） */
export const C2_SWAN_BANDS: readonly EmissionLine[] = [
  { nm: 438.3, flux: 0.1 }, // Δv = +2
  { nm: 473.7, flux: 0.45 }, // Δv = +1
  { nm: 516.5, flux: 1.0 }, // Δv = 0
  { nm: 563.5, flux: 0.35 }, // Δv = −1
  { nm: 619.1, flux: 0.1 }, // Δv = −2
];
