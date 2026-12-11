/**
 * 日食の見え方の表（ADR 0053）。
 *
 * 周縁減光のある太陽円盤（角半径 α）が、角半径 β・中心離角 θ の円盤に隠されずに見えている明るさの割合
 * limbDarkenedVisibility(α, β, θ) は、小角の平面近似では比 k = β/α と D = θ/α だけで決まる。これを 2 次元の表にして、
 * シェーダーでは双線形補間で 1 回引く [APPROXIMATION]（表と積分の差は tests/eclipseLut.test.ts）。
 * ガウス求積の式（12 点の acos）は呼ぶ場所ごとに Windows の FXC で複製されて、近接描画の地表のシェーダーのコンパイルが
 * 4 分ほどかかっていた。
 *
 * 座標：
 * - s（行）：k を atan で写した 0..1。k = 1（皆既と金環の境）のまわり ±ECL_LUT_KW を細かく、k → ∞ で 1。
 * - u（列）：k < 1 では中心（金環の中央）から内側に入りきる位置 D = 1 − k（第 2・第 3 接触の折れ目）までを
 *   u ∈ [0, ECL_LUT_U1]、その先 D ≤ 1 + k を [ECL_LUT_U1, 1] に（折れ目がいつも同じ列に来るので補間が角を丸めない）。
 *   k ≥ 1 では部分の区間 D ∈ [k − 1, k + 1] を [ECL_LUT_U1, 1] に、u < ECL_LUT_U1 は皆既（0）。k = 1 の両側で写し方が
 *   つながるので、行の間の補間も崩れない。部分の区間の中は t = (1 − cos πw)/2 で両端（接触の近く。見え方が
 *   (距離)^1.5 で立ち上がる）に列を寄せる。区間の外は呼ぶ側で 0（皆既）・1（重ならない）。
 * - 値：R = 見え方（皆既の近くの小さい値を半精度でも保つ）、G = (1 − 見え方)/k²（小さい天体の通過では隠す割合が k² に比例
 *   するので、k の向きの補間が粗くても合う）。k < ECL_LUT_KG では G を使う。
 */
import { SUN_LIMB_DARKENING_U, limbDarkenedVisibility } from './eclipse';

/** 表の行（k の向き）の数 */
export const ECL_LUT_K = 256;
/** 表の列（D の向き）の数 */
export const ECL_LUT_D = 128;
/** k の写しの幅：s ∝ atan((k − 1)/ECL_LUT_KW) */
export const ECL_LUT_KW = 0.1;
/** k < 1 で折れ目 D = 1 − k を置く列（0..1）。k ≥ 1 では部分の区間の始まり */
export const ECL_LUT_U1 = 0.5;
/** これより小さい k では G = (1 − 見え方)/k² から引く */
export const ECL_LUT_KG = 0.5;

/** k = 0 の行の写す前の値（s を 0..1 にそろえる） */
export const ECL_S0 = 0.5 + Math.atan(-1 / ECL_LUT_KW) / Math.PI;
const S0 = ECL_S0;

function sOfK(k: number): number {
  return (0.5 + Math.atan((k - 1) / ECL_LUT_KW) / Math.PI - S0) / (1 - S0);
}

function kOfS(s: number): number {
  if (s >= 1) return 1e4; // 太陽に比べてずっと大きい円盤（縁はほぼ直線）
  return Math.min(1e4, Math.max(0, 1 + ECL_LUT_KW * Math.tan(Math.PI * (s * (1 - S0) + S0 - 0.5))));
}

// 部分の区間の割合 t ∈ [0, 1] ↔ 列の割合 w ∈ [0, 1]（両端に寄せる）
const tOfW = (w: number) => 0.5 * (1 - Math.cos(Math.PI * w));
const wOfT = (t: number) => Math.acos(Math.min(1, Math.max(-1, 1 - 2 * t))) / Math.PI;

function uOfD(k: number, D: number): number {
  const c = Math.abs(1 - k);
  if (k < 1 && D <= c) return (ECL_LUT_U1 * D) / c;
  return ECL_LUT_U1 + (1 - ECL_LUT_U1) * wOfT((D - c) / (1 + k - c));
}

function dOfU(k: number, u: number): number {
  const c = Math.abs(1 - k);
  if (u <= ECL_LUT_U1) return k < 1 ? (c * u) / ECL_LUT_U1 : c;
  return c + (1 + k - c) * tOfW((u - ECL_LUT_U1) / (1 - ECL_LUT_U1));
}

/** k = β/α、D = θ/α → 表の座標（s 行・u 列、どちらも 0..1） */
export function eclipseLutCoords(k: number, D: number): { s: number; u: number } {
  return { s: Math.min(1, Math.max(0, sOfK(k))), u: Math.min(1, Math.max(0, uOfD(k, D))) };
}

// 小さい円盤（k → 0）の (1 − 見え方)/k²：中心 D の点の周縁減光の明るさ / 円盤の平均（D ≥ 1 は 0）
function smallDiscG(D: number): number {
  if (D >= 1) return 0;
  const U = SUN_LIMB_DARKENING_U;
  const mu = Math.sqrt(1 - D * D);
  return (1 - U * (1 - mu)) / (2 * ((1 - U) / 2 + U / 3));
}

/** 表（行 s・列 u の順、ECL_LUT_K × ECL_LUT_D、各 2 値 [見え方, (1 − 見え方)/k²]） */
export function buildEclipseLut(): Float32Array {
  const out = new Float32Array(ECL_LUT_K * ECL_LUT_D * 2);
  for (let i = 0; i < ECL_LUT_K; i++) {
    const k = kOfS(i / (ECL_LUT_K - 1));
    for (let j = 0; j < ECL_LUT_D; j++) {
      const u = j / (ECL_LUT_D - 1);
      const D = dOfU(k, u);
      const v = j === ECL_LUT_D - 1 ? 1 : k >= 1 && u <= ECL_LUT_U1 ? 0 : limbDarkenedVisibility(1, k, D);
      const o = (i * ECL_LUT_D + j) * 2;
      out[o] = v;
      out[o + 1] = k > 1e-3 ? (1 - v) / (k * k) : smallDiscG(D);
    }
  }
  return out;
}

/** 表を双線形補間で引く（シェーダーと同じ。区間の外は 0 か 1） */
export function sampleEclipseLut(lut: Float32Array, k: number, D: number): number {
  if (D >= k + 1) return 1;
  if (D <= k - 1) return 0;
  const { s, u } = eclipseLutCoords(k, D);
  const x = u * (ECL_LUT_D - 1);
  const y = s * (ECL_LUT_K - 1);
  const x0 = Math.min(Math.floor(x), ECL_LUT_D - 2);
  const y0 = Math.min(Math.floor(y), ECL_LUT_K - 2);
  const fx = x - x0;
  const fy = y - y0;
  const c = k < ECL_LUT_KG ? 1 : 0;
  const at = (i: number, j: number) => lut[(i * ECL_LUT_D + j) * 2 + c];
  const a = at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx;
  const b = at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx;
  const val = a * (1 - fy) + b * fy;
  return c === 1 ? Math.min(1, Math.max(0, 1 - val * k * k)) : val;
}
