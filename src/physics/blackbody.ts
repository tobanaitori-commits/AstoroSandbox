/**
 * 黒体放射の色（ケルビン温度 → CIE XYZ → リニア sRGB）。[ESTABLISHED]（色の数値は CMF 近似の精度内）
 *
 * - 分光放射輝度：プランクの法則 B_λ(λ, T) = 2hc²/λ⁵ / (exp(hc/λkT) − 1)（Rybicki & Lightman 式 (1.52)）
 * - 等色関数：CIE 1931 2° 標準観測者の多峰ガウス近似
 *     C. Wyman, P.-P. Sloan, P. Shirley, "Simple Analytic Approximations to the CIE XYZ Color Matching Functions",
 *     JCGT 2(2), 2013（式 (2)〜(4), multi-lobe fit）
 * - XYZ → リニア sRGB（D65）：IEC 61966-2-1:1999 の行列
 * - 積分：380–780 nm を 2 nm 刻みの台形則
 *
 * 単位：温度 [K]。出力は相対値（blackbodyXyz / blackbodyRadianceRgb は 6500 K で Y = 1 に規格化）。
 * sRGB 色域外（低温の青成分など）の負値は 0 にクリップする。
 */

const H = 6.62607015e-34;
const C = 299_792_458;
const KB = 1.380649e-23;

function lobe(l: number, mu: number, s1: number, s2: number): number {
  const t = (l - mu) / (l < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

/** CIE 1931 等色関数（Wyman et al. 2013 multi-lobe）。λ [nm] */
export function cieXyzBar(lambdaNm: number): [number, number, number] {
  const l = lambdaNm;
  const x = 1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2);
  const y = 0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1);
  const z = 1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8);
  return [x, y, z];
}

/** プランク B_λ [W m⁻³ sr⁻¹]（λ [m]） */
function planckLambda(lambdaM: number, T: number): number {
  const x = (H * C) / (lambdaM * KB * T);
  if (x > 700) return 0;
  return (2 * H * C * C) / lambdaM ** 5 / Math.expm1(x);
}

function rawXyz(T: number): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  const step = 2;
  for (let l = 380; l <= 780; l += step) {
    const w = l === 380 || l === 780 ? 0.5 : 1;
    const b = planckLambda(l * 1e-9, T) * w;
    const [xb, yb, zb] = cieXyzBar(l);
    X += b * xb;
    Y += b * yb;
    Z += b * zb;
  }
  return [X, Y, Z];
}

const Y_6500 = rawXyz(6500)[1];

/** 黒体の XYZ（6500 K で Y = 1 に規格化した絶対的な相対値。温度とともに単調増加） */
export function blackbodyXyz(T: number): [number, number, number] {
  if (!(T > 0)) return [0, 0, 0];
  const [X, Y, Z] = rawXyz(T);
  return [X / Y_6500, Y / Y_6500, Z / Y_6500];
}

/** XYZ → リニア sRGB（D65, IEC 61966-2-1）。負値は 0 にクリップ。 */
export function xyzToLinearSrgb(xyz: [number, number, number]): [number, number, number] {
  const [X, Y, Z] = xyz;
  const r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  const b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return [Math.max(r, 0), Math.max(g, 0), Math.max(b, 0)];
}

/** 黒体の色度（輝度 Y = 1 に規格化したリニア sRGB） */
export function blackbodyLinearRgb(T: number): [number, number, number] {
  const xyz = blackbodyXyz(T);
  if (!(xyz[1] > 0)) return [0, 0, 0];
  return xyzToLinearSrgb([xyz[0] / xyz[1], 1, xyz[2] / xyz[1]]);
}

/** 黒体の可視放射輝度（リニア sRGB、6500 K で Y = 1）。温度とともに明るさも変わる。 */
export function blackbodyRadianceRgb(T: number): [number, number, number] {
  return xyzToLinearSrgb(blackbodyXyz(T));
}

/** GPU 用 LUT の温度範囲（対数等間隔） */
export const BLACKBODY_LUT_TMIN = 800;
export const BLACKBODY_LUT_TMAX = 60000;
export const BLACKBODY_LUT_SIZE = 256;

/**
 * GPU 用 LUT（RGBA：rgb = 放射輝度、a = 輝度 Y）。u = (ln T − ln Tmin)/(ln Tmax − ln Tmin)。
 */
export function buildBlackbodyLut(size = BLACKBODY_LUT_SIZE): Float32Array {
  const out = new Float32Array(size * 4);
  const l0 = Math.log(BLACKBODY_LUT_TMIN);
  const l1 = Math.log(BLACKBODY_LUT_TMAX);
  for (let i = 0; i < size; i++) {
    const T = Math.exp(l0 + ((l1 - l0) * i) / (size - 1));
    const xyz = blackbodyXyz(T);
    const rgb = xyzToLinearSrgb(xyz);
    out.set([rgb[0], rgb[1], rgb[2], xyz[1]], i * 4);
  }
  return out;
}
