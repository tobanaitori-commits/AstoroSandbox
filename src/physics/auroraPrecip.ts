/**
 * オーロラの電子の降り込みと発光（ADR 0077）。three.js 非依存。
 * 単位：高さ [km]（関数の中で cm に直す）、エネルギー [keV]、エネルギーの流束 [erg cm⁻² s⁻¹]、数密度 [cm⁻³]、
 * 体積の発光率 [光子 cm⁻³ s⁻¹]、柱の明るさ [kR]（1 R = 10⁶ 光子 cm⁻² s⁻¹ の柱、4π で割った値）。
 *
 * - 電離の高さの分布：単一のエネルギーの電子の当てはめの式（Fang et al. 2010, GRL 37, L22106、0.1 keV〜1 MeV、等方の降り込み）[ESTABLISHED]
 *     q(z) = Q₀ f(y) / (Δε H)、y = (2 / E) (ρ H / 6×10⁻⁶)^0.7、f(y) = C₁ y^C₂ e^(−C₃ y^C₄) + C₅ y^C₆ e^(−C₇ y^C₈)、
 *     ln Cᵢ = Σⱼ Pᵢⱼ (ln E)^j、Δε = 0.035 keV（1 対の電離に使うエネルギー）。
 *     H は質量密度の尺度の高さ −dz/d ln ρ で置き換えた [APPROXIMATION：Fang は kT/mg。熱圏の温度の勾配の分だけずれる]。
 * - 降り込む電子のエネルギーの分布：マクスウェル分布 φ(E) ∝ E e^(−E/E₀)（E₀ 特性エネルギー、平均 2E₀）を単一のエネルギーの和で [ESTABLISHED]
 * - 大気：US Standard Atmosphere 1976 の N₂・O₂・O の数密度（80〜500 km、表の値を対数で補間。中程度の太陽活動）[APPROXIMATION：季節・太陽活動で変わる]
 * - 発光（光化学を簡単にした形）[APPROXIMATION]：
 *   緑 OI 557.7 nm：O(¹S) は主に N₂(A³Σu⁺) + O からのエネルギーの移り（Strickland et al. 1989 などの考え方）。
 *     作られる割合 = N₂ が電離に占める割合 × k_O n_O / (k_O n_O + k_O₂ n_O₂)（N₂(A) の O₂ による消光、k_O 2.8×10⁻¹¹・k_O₂ 2.5×10⁻¹² cm³/s）、
 *     消光 A / (A + k n_O₂)（A = 1.35 s⁻¹、k = 4×10⁻¹² e^(−865/T)、T 200 K）。下の縁がくっきりする（約 95 km）。
 *   赤 OI 630.0 nm：O(¹D) は O が電離に占める割合に比例して作られ（電子の衝突・解離再結合をまとめた形）、
 *     消光 A₆₃₀ / (A + k_N₂ n_N₂ + k_O₂ n_O₂ + k_O n_O)（A₆₃₀ = 0.0068、A = 0.0091 s⁻¹、k_N₂ 2.3×10⁻¹¹、k_O₂ 3.1×10⁻¹¹、k_O 1×10⁻¹² cm³/s）。
 *     寿命 110 s なので 200 km より下では消され、柔らかい電子の上の方の赤になる。
 *   青 N₂⁺ 427.8 nm（第 1 負帯）・ピンク N₂ 第 1 正帯（600〜700 nm の見える分）：N₂ の電離に比例（すぐ光る、消光なし）。
 *     強いオーロラのカーテンの下の縁（緑が消される高さ）の赤紫はこの 2 本。
 *   電離の割合は断面積の比 N₂ : O₂ : O = 0.92 : 1 : 0.56（Rees 1989）。
 * - 明るさの尺度（収率）は特性エネルギー E_REF = 3 keV のときに、エネルギーの流束 1 erg cm⁻² s⁻¹ あたり緑 1 kR
 *   （Rees & Luckey 1974 の目安）、青は緑の 0.25、ピンクは 0.4、赤は 0.15 になるように合わせた（ADR 0047 の固定の比を引き継ぐ）[APPROXIMATION]。
 *   ほかのエネルギーでの比（柔らかい電子で赤が強い・硬い電子で下の縁が下がる）は式から出る。
 */

/** 1 対の電離に使うエネルギー [keV]（Fang et al. 2010） */
export const DELTA_EPS_KEV = 0.035;
export const ERG_TO_KEV = 6.241509e8;
const AMU_G = 1.66053907e-24;

/** Fang et al. (2010) の表 1 の係数 Pᵢⱼ（i = 1〜8、j = 0〜3） */
export const FANG2010_P: readonly (readonly [number, number, number, number])[] = [
  [1.24616e0, 1.45903e0, -2.42269e-1, 5.95459e-2],
  [2.23976e0, -4.22918e-7, 1.36458e-2, 2.53332e-3],
  [1.41754e0, 1.44597e-1, 1.70433e-2, 6.39717e-4],
  [2.48775e-1, -1.5089e-1, 6.30894e-9, 1.23707e-3],
  [-4.65119e-1, -1.05081e-1, -8.95701e-2, 1.2245e-2],
  [3.86019e-1, 1.7543e-3, -7.4296e-4, 4.60881e-4],
  [-6.45454e-1, 8.49555e-4, -4.28581e-2, -2.99302e-3],
  [9.4893e-1, 1.97385e-1, -2.5066e-3, -2.06938e-3],
];

/** 係数 C₁〜C₈（単一のエネルギー E [keV]） */
export function fangCoeffs(eKeV: number): number[] {
  const L = Math.log(eKeV);
  return FANG2010_P.map((p) => Math.exp(p[0] + p[1] * L + p[2] * L * L + p[3] * L * L * L));
}

/** エネルギーの散逸の関数 f(y)（C は fangCoeffs） */
export function fangF(y: number, C: readonly number[]): number {
  return C[0] * y ** C[1] * Math.exp(-C[2] * y ** C[3]) + C[4] * y ** C[5] * Math.exp(-C[6] * y ** C[7]);
}

/** US Standard Atmosphere 1976 の数密度 [cm⁻³]（高さ [km]、N₂、O₂、O） */
export const ATMOSPHERE_US76: readonly (readonly [number, number, number, number])[] = [
  [80, 3.0e14, 8.05e13, 5e9],
  [85, 1.3e14, 3.5e13, 6e10],
  [90, 5.55e13, 1.48e13, 2.4e11],
  [95, 2.15e13, 5.4e12, 4.4e11],
  [100, 9.21e12, 2.15e12, 4.3e11],
  [105, 3.9e12, 7.5e11, 2.6e11],
  [110, 1.6e12, 2.4e11, 1.5e11],
  [120, 3.73e11, 4.4e10, 9.3e10],
  [130, 1.3e11, 1.4e10, 5.0e10],
  [140, 6.2e10, 5.5e9, 2.9e10],
  [150, 3.1e10, 2.6e9, 1.8e10],
  [160, 1.75e10, 1.3e9, 1.3e10],
  [180, 6.7e9, 4.5e8, 7.2e9],
  [200, 2.6e9, 1.6e8, 4.0e9],
  [250, 4.5e8, 2.7e7, 1.5e9],
  [300, 1.0e8, 5.0e6, 5.1e8],
  [350, 2.2e7, 6.0e5, 2.2e8],
  [400, 4.0e6, 1.0e5, 9.5e7],
  [450, 8.0e5, 2.0e4, 4.2e7],
  [500, 1.5e5, 3.0e3, 1.8e7],
];

export interface AtmoState {
  nN2: number;
  nO2: number;
  nO: number;
  /** 質量密度 [g cm⁻³] */
  rho: number;
  /** 尺度の高さ [cm]：上にある柱の質量 ÷ 密度（ρH = 柱の質量。等温なら kT/mg と同じ） */
  Hcm: number;
}

function densities(hKm: number): { nN2: number; nO2: number; nO: number; rho: number } {
  const T = ATMOSPHERE_US76;
  let i = 0;
  while (i < T.length - 2 && hKm > T[i + 1][0]) i++;
  const a = T[i];
  const b = T[i + 1];
  const s = (hKm - a[0]) / (b[0] - a[0]);
  const lerp = (k: 1 | 2 | 3) => Math.exp(Math.log(a[k]) + (Math.log(b[k]) - Math.log(a[k])) * s);
  const nN2 = lerp(1);
  const nO2 = lerp(2);
  const nO = lerp(3);
  return { nN2, nO2, nO, rho: (nN2 * 28.0134 + nO2 * 31.9988 + nO * 15.9994) * AMU_G };
}

/** 柱の質量 [g cm⁻²] の表（COL_TOP_KM から下へ COL_DZ_KM おき。上の端は ρH の外挿） */
const COL_BOTTOM_KM = 60;
const COL_TOP_KM = 1000;
const COL_DZ_KM = 0.25;
const COLUMN: Float64Array = (() => {
  const n = Math.round((COL_TOP_KM - COL_BOTTOM_KM) / COL_DZ_KM) + 1;
  const c = new Float64Array(n);
  const top = densities(COL_TOP_KM).rho;
  const below = densities(COL_TOP_KM - 10).rho;
  c[n - 1] = top * ((10 * 1e5) / Math.log(below / top));
  for (let k = n - 2; k >= 0; k--) {
    const h = COL_BOTTOM_KM + k * COL_DZ_KM;
    c[k] = c[k + 1] + 0.5 * (densities(h).rho + densities(h + COL_DZ_KM).rho) * COL_DZ_KM * 1e5;
  }
  return c;
})();

/** 高さ hKm の上にある大気の柱の質量 [g cm⁻²] */
export function columnMassAbove(hKm: number): number {
  const x = Math.max(0, Math.min(COLUMN.length - 1.000001, (hKm - COL_BOTTOM_KM) / COL_DZ_KM));
  const k = Math.floor(x);
  const s = x - k;
  return Math.exp(Math.log(COLUMN[k]) * (1 - s) + Math.log(COLUMN[k + 1]) * s);
}

/** 高さ hKm の大気（表の外は端の 2 点で外挿） */
export function atmosphereAt(hKm: number): AtmoState {
  const d = densities(hKm);
  return { ...d, Hcm: columnMassAbove(hKm) / d.rho };
}

/** 単一のエネルギー E [keV]・エネルギーの流束 Q [erg cm⁻² s⁻¹] の電子による高さ hKm の電離率 [cm⁻³ s⁻¹] */
export function ionizationRateMono(hKm: number, eKeV: number, qErg: number, C: readonly number[] = fangCoeffs(eKeV), at: AtmoState = atmosphereAt(hKm)): number {
  const y = (2 / eKeV) * ((at.rho * at.Hcm) / 6e-6) ** 0.7;
  return (qErg * ERG_TO_KEV * fangF(y, C)) / (DELTA_EPS_KEV * at.Hcm);
}

/** マクスウェル分布の和に使う単一のエネルギーの格子 [keV]（0.1〜1000 keV、対数で等間隔） */
const MONO_N = 72;
const MONO_E = Array.from({ length: MONO_N }, (_, i) => 0.1 * 10 ** ((4 * (i + 0.5)) / MONO_N));
const MONO_C = MONO_E.map(fangCoeffs);

/** 単一のエネルギーの格子のそれぞれの電離率 [cm⁻³ s⁻¹]（1 erg cm⁻² s⁻¹） */
function monoRates(hKm: number): Float64Array {
  const at = atmosphereAt(hKm);
  const r = new Float64Array(MONO_N);
  for (let k = 0; k < MONO_N; k++) r[k] = ionizationRateMono(hKm, MONO_E[k], 1, MONO_C[k], at);
  return r;
}

/** 格子の重み（特性エネルギー E₀ のマクスウェル分布のエネルギーの流束の割合、和が 1） */
function maxwellWeights(e0KeV: number): Float64Array {
  const w = new Float64Array(MONO_N);
  let s = 0;
  for (let k = 0; k < MONO_N; k++) {
    const e = MONO_E[k];
    w[k] = e ** 3 * Math.exp(-e / e0KeV);
    s += w[k];
  }
  for (let k = 0; k < MONO_N; k++) w[k] /= s;
  return w;
}


/** 特性エネルギー E₀ [keV] のマクスウェル分布（エネルギーの流束 Q [erg cm⁻² s⁻¹]）による電離率 [cm⁻³ s⁻¹] */
export function ionizationRateMaxwellian(hKm: number, e0KeV: number, qErg: number): number {
  // エネルギーの流束の分布 E · E φ(E) ∝ E² e^(−E/E₀) を d ln E の格子で（重み E³ e^(−E/E₀)）。
  // 格子で切れた分（0.1 keV より下）は残りに配り直す（エネルギーの流束を保つ）[APPROXIMATION]
  const r = monoRates(hKm);
  const w = maxwellWeights(e0KeV);
  let s = 0;
  for (let k = 0; k < MONO_N; k++) s += w[k] * r[k];
  return qErg * s;
}

/** 電離のうち N₂・O₂・O の割合（断面積の比 0.92 : 1 : 0.56、Rees 1989） */
export function ionFractions(at: AtmoState): { n2: number; o2: number; o: number } {
  const a = 0.92 * at.nN2;
  const b = 1.0 * at.nO2;
  const c = 0.56 * at.nO;
  const s = a + b + c;
  return { n2: a / s, o2: b / s, o: c / s };
}

/** 各発光の作られ方と消光（収率の定数を掛ける前の、電離 1 対あたりの重み） */
export function emissionWeights(hKm: number): { green: number; red: number; blue: number; pink: number } {
  const at = atmosphereAt(hKm);
  const f = ionFractions(at);
  // O(¹S)：N₂(A) + O のエネルギーの移り、N₂(A) の O₂ による消光、O(¹S) の O₂ による消光（T 200 K）
  const transfer = (2.8e-11 * at.nO) / (2.8e-11 * at.nO + 2.5e-12 * at.nO2);
  const k1s = 4e-12 * Math.exp(-865 / 200);
  const green = f.n2 * transfer * (1.35 / (1.35 + k1s * at.nO2));
  // O(¹D)：寿命 110 s、N₂・O₂・O による消光
  const red = f.o * (0.0068 / (0.0091 + 2.3e-11 * at.nN2 + 3.1e-11 * at.nO2 + 1e-12 * at.nO));
  return { green, red, blue: f.n2, pink: f.n2 };
}

/** 収率を合わせる特性エネルギー [keV] */
export const E_REF_KEV = 3;
/** E_REF での柱の明るさの比（緑に対して）。ADR 0047 の固定の比 */
export const REF_RATIOS = { red: 0.15, blue: 0.25, pink: 0.4 } as const;
/** E_REF・1 erg cm⁻² s⁻¹ での緑の柱 [kR] */
export const REF_GREEN_KR_PER_ERG = 1;

/** 高さの格子（柱の積分と表に使う）[km] */
export const PRECIP_BOTTOM_KM = 80;
export const PRECIP_TOP_KM = 500;

export type Line = 'green' | 'red' | 'blue' | 'pink';
export const LINES: readonly Line[] = ['green', 'red', 'blue', 'pink'];

/** 収率を掛ける前の、柱の積分 ∫ q w dz [cm⁻² s⁻¹]（1 erg cm⁻² s⁻¹） */
function rawColumn(e0KeV: number, line: Line, dzKm = 0.5): number {
  let s = 0;
  for (let h = PRECIP_BOTTOM_KM + dzKm / 2; h < PRECIP_TOP_KM; h += dzKm) s += ionizationRateMaxwellian(h, e0KeV, 1) * emissionWeights(h)[line];
  return s * dzKm * 1e5;
}

let yieldCache: Record<Line, number> | null = null;
/** 収率（電離 1 対・重み 1 あたりの光子）。E_REF で REF_RATIOS・REF_GREEN_KR_PER_ERG になるように */
export function lineYields(): Record<Line, number> {
  if (yieldCache) return yieldCache;
  const target: Record<Line, number> = {
    green: REF_GREEN_KR_PER_ERG,
    red: REF_GREEN_KR_PER_ERG * REF_RATIOS.red,
    blue: REF_GREEN_KR_PER_ERG * REF_RATIOS.blue,
    pink: REF_GREEN_KR_PER_ERG * REF_RATIOS.pink,
  };
  const y = {} as Record<Line, number>;
  for (const l of LINES) y[l] = (target[l] * 1e9) / rawColumn(E_REF_KEV, l);
  yieldCache = y;
  return y;
}

/** 高さ hKm の体積の発光 [kR/km]（特性エネルギー E₀、エネルギーの流束 1 erg cm⁻² s⁻¹） */
export function emissionPerKm(hKm: number, e0KeV: number): Record<Line, number> {
  const q = ionizationRateMaxwellian(hKm, e0KeV, 1);
  const w = emissionWeights(hKm);
  const y = lineYields();
  // 光子 cm⁻³ s⁻¹ → 1 km の柱 [光子 cm⁻² s⁻¹] → kR
  const k = (q * 1e5) / 1e9;
  return { green: k * w.green * y.green, red: k * w.red * y.red, blue: k * w.blue * y.blue, pink: k * w.pink * y.pink };
}

/** 柱の明るさ [kR]（特性エネルギー E₀、エネルギーの流束 1 erg cm⁻² s⁻¹） */
export function columnKr(e0KeV: number, dzKm = 0.5): Record<Line, number> {
  const out = { green: 0, red: 0, blue: 0, pink: 0 };
  for (let h = PRECIP_BOTTOM_KM + dzKm / 2; h < PRECIP_TOP_KM; h += dzKm) {
    const e = emissionPerKm(h, e0KeV);
    for (const l of LINES) out[l] += e[l] * dzKm;
  }
  return out;
}

/** 表の範囲：特性エネルギー [keV]（対数で等間隔）と高さ [km] */
export const TABLE_E_MIN_KEV = 0.1;
export const TABLE_E_MAX_KEV = 30;
export const TABLE_E_N = 40;
export const TABLE_H_MIN_KM = 85;
export const TABLE_H_MAX_KM = 450;
export const TABLE_H_N = 512;

export function tableEnergyKeV(i: number): number {
  return TABLE_E_MIN_KEV * (TABLE_E_MAX_KEV / TABLE_E_MIN_KEV) ** (i / (TABLE_E_N - 1));
}
export function tableHeightKm(j: number): number {
  return TABLE_H_MIN_KM + ((TABLE_H_MAX_KM - TABLE_H_MIN_KM) * j) / (TABLE_H_N - 1);
}

/**
 * GPU に渡す表：幅 TABLE_E_N（特性エネルギー）× 高さ TABLE_H_N（高さ）× RGBA（緑・赤・青・ピンク）[kR/km、1 erg cm⁻² s⁻¹]。
 * 画素 (i, j) は tableEnergyKeV(i)・tableHeightKm(j) の値（テクスチャの座標は画素の中心）
 */
export function buildEmissionTable(): Float32Array {
  const out = new Float32Array(TABLE_E_N * TABLE_H_N * 4);
  const y = lineYields();
  const W = Array.from({ length: TABLE_E_N }, (_, i) => maxwellWeights(tableEnergyKeV(i)));
  for (let j = 0; j < TABLE_H_N; j++) {
    const h = tableHeightKm(j);
    const r = monoRates(h);
    const ew = emissionWeights(h);
    for (let i = 0; i < TABLE_E_N; i++) {
      let q = 0;
      for (let k = 0; k < MONO_N; k++) q += W[i][k] * r[k];
      const k = (q * 1e5) / 1e9;
      const o = (j * TABLE_E_N + i) * 4;
      out[o] = k * ew.green * y.green;
      out[o + 1] = k * ew.red * y.red;
      out[o + 2] = k * ew.blue * y.blue;
      out[o + 3] = k * ew.pink * y.pink;
    }
  }
  return out;
}
