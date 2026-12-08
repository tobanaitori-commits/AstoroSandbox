/**
 * 太陽の内部構造と周縁減光（Milestone 2B）。
 *
 * 座標系：太陽中心の球対称座標。半径は rFrac = r / R_sun（R_sun = 695,700 km, IAU 2015 公称値）。
 * 単位系：SI（温度 K、密度 kg/m³、圧力 Pa、平均自由行程 m）。質量は M_sun 単位。
 *
 * 出典：
 *   - J. N. Bahcall, A. M. Serenelli, S. Basu (2005), ApJ 621, L85（BS05(OP) 標準太陽モデル）
 *   - J. Christensen-Dalsgaard et al. (1996), Science 272, 1286（Model S）
 *   - 対流層の底 r = 0.713 R_sun：日震学（Christensen-Dalsgaard et al. 1991, ApJ 378, 413; Basu & Antia 1997）
 *   - IAU 2015 Resolution B3（公称太陽半径・光度・有効温度 5772 K）
 *
 * 重要（データの精度）：下の表は上記モデルの代表値を 2〜3 桁に丸めて書き起こした**近似値**であり、
 * 公開ファイル（bs05op.dat 等）の行をそのまま写したものではない。静水圧平衡・単調性はテストで確認しているが、
 * 数値そのものの原典照合は未実施（docs/TODO.md）。平均自由行程は不透明度の桁の見積もり 1/(κρ) で、
 * 他の列より粗い [APPROXIMATION]。
 */

export const SOLAR_RADIUS_KM = 695700;
export const SOLAR_RADIUS_M = SOLAR_RADIUS_KM * 1000;
export const SOLAR_MASS_KG = 1.98847e30;
export const SOLAR_LUMINOSITY_W = 3.828e26;
export const SOLAR_EFFECTIVE_TEMP_K = 5772;
/** CODATA 2018 [m³ kg⁻¹ s⁻²] */
export const GRAVITATIONAL_CONSTANT = 6.6743e-11;

/** 層の境界 [R_sun]。中心核の外縁 0.25 は慣用の目安（核融合の大半がこの内側）。 */
export const CORE_BOUNDARY = 0.25;
export const RADIATIVE_CONVECTIVE_BOUNDARY = 0.713;
/** 光球の厚み（約 500 km ≈ 0.0007 R_sun）を丸めた表示上の境界 */
export const PHOTOSPHERE_BOUNDARY = 0.999;

export interface SolarModelRow {
  rFrac: number;
  tempK: number;
  densityKgM3: number;
  pressurePa: number;
  enclosedMassSolar: number;
  meanFreePathM: number;
}

const row = (
  rFrac: number,
  tempK: number,
  densityKgM3: number,
  pressurePa: number,
  enclosedMassSolar: number,
  meanFreePathM: number,
): SolarModelRow => ({ rFrac, tempK, densityKgM3, pressurePa, enclosedMassSolar, meanFreePathM });

//   r/R     T [K]     ρ [kg/m³]  P [Pa]    M(r)/M     l [m]
export const SOLAR_MODEL_TABLE: readonly SolarModelRow[] = [
  row(0.0, 1.571e7, 1.529e5, 2.34e16, 0, 5.5e-5),
  row(0.025, 1.553e7, 1.443e5, 2.23e16, 0.0017, 5.9e-5),
  row(0.05, 1.503e7, 1.264e5, 1.94e16, 0.0125, 6.7e-5),
  row(0.075, 1.427e7, 1.059e5, 1.62e16, 0.037, 7.9e-5),
  row(0.1, 1.345e7, 8.7e4, 1.32e16, 0.077, 9.4e-5),
  row(0.15, 1.159e7, 5.64e4, 7.84e15, 0.193, 1.4e-4),
  row(0.2, 9.4e6, 3.52e4, 4.29e15, 0.341, 2.1e-4),
  row(0.25, 7.99e6, 2.07e4, 2.18e15, 0.487, 3.2e-4),
  row(0.3, 6.82e6, 1.205e4, 1.09e15, 0.61, 4.7e-4),
  row(0.35, 5.91e6, 6.92e3, 5.4e14, 0.712, 7.0e-4),
  row(0.4, 5.16e6, 3.99e3, 2.72e14, 0.791, 1.0e-3),
  row(0.45, 4.5e6, 2.32e3, 1.39e14, 0.849, 1.4e-3),
  row(0.5, 3.91e6, 1.35e3, 7.2e13, 0.891, 1.7e-3),
  row(0.55, 3.46e6, 8.13e2, 3.88e13, 0.921, 2.1e-3),
  row(0.6, 3.08e6, 5.05e2, 2.15e13, 0.944, 2.4e-3),
  row(0.65, 2.7e6, 3.28e2, 1.2e13, 0.961, 2.6e-3),
  row(0.7, 2.3e6, 2.08e2, 6.55e12, 0.973, 2.6e-3),
  row(0.713, 2.18e6, 1.86e2, 5.52e12, 0.976, 2.6e-3),
  row(0.75, 1.77e6, 1.37e2, 3.31e12, 0.982, 2.4e-3),
  row(0.8, 1.35e6, 8.65e1, 1.58e12, 0.99, 2.2e-3),
  row(0.85, 9.55e5, 4.92e1, 6.35e11, 0.9948, 2.0e-3),
  row(0.9, 6.08e5, 2.35e1, 1.93e11, 0.9979, 2.0e-3),
  row(0.93, 4.2e5, 1.35e1, 7.7e10, 0.99909, 2.4e-3),
  row(0.95, 2.9e5, 7.0, 2.75e10, 0.99958, 3.2e-3),
  row(0.97, 1.75e5, 2.9, 7.0e9, 0.99985, 6.0e-3),
  row(0.99, 5.5e4, 4.5e-1, 3.2e8, 0.999985, 3.0e-2),
  row(0.999, 1.4e4, 4.5e-3, 5.0e5, 0.9999997, 5.0),
  row(1.0, SOLAR_EFFECTIVE_TEMP_K, 2.0e-4, 1.2e4, 1.0, 1.2e5),
];

export type SolarLayer = 'core' | 'radiative' | 'convective' | 'photosphere';

export function solarLayer(rFrac: number): SolarLayer {
  if (rFrac < CORE_BOUNDARY) return 'core';
  if (rFrac < RADIATIVE_CONVECTIVE_BOUNDARY) return 'radiative';
  if (rFrac < PHOTOSPHERE_BOUNDARY) return 'convective';
  return 'photosphere';
}

export interface SolarSample extends SolarModelRow {
  layer: SolarLayer;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/**
 * 表の補間。T・ρ・P・l は ln(値) を r について線形（対数線形）。
 * M(r) は線形、ただし中心の第 1 区間は M ∝ r³（中心付近は密度一定とみなせる）。範囲外・非有限は端へクランプ。
 */
export function sampleSolarInterior(rFrac: number): SolarSample {
  const r = clamp01(rFrac);
  let i = 0;
  while (i < SOLAR_MODEL_TABLE.length - 2 && r >= SOLAR_MODEL_TABLE[i + 1].rFrac) i++;
  const a = SOLAR_MODEL_TABLE[i];
  const b = SOLAR_MODEL_TABLE[i + 1];
  const s = (r - a.rFrac) / (b.rFrac - a.rFrac);
  const logLerp = (x: number, y: number) => (s <= 0 ? x : s >= 1 ? y : Math.exp(Math.log(x) * (1 - s) + Math.log(y) * s));
  const sm = i === 0 ? s * s * s : s;
  return {
    rFrac: r,
    tempK: logLerp(a.tempK, b.tempK),
    densityKgM3: logLerp(a.densityKgM3, b.densityKgM3),
    pressurePa: logLerp(a.pressurePa, b.pressurePa),
    enclosedMassSolar: a.enclosedMassSolar * (1 - sm) + b.enclosedMassSolar * sm,
    meanFreePathM: logLerp(a.meanFreePathM, b.meanFreePathM),
    layer: solarLayer(r),
  };
}

// ───────────────────────────── 周縁減光 ─────────────────────────────

/** 観測波長帯（描画側の ObservationBand と同じ文字列） */
export type SolarBand = 'visible' | 'h-alpha' | 'uv' | 'xray' | 'ir';

/**
 * 2 次の周縁減光則  I(μ)/I(1) = 1 − a(1 − μ) − b(1 − μ)²、μ = cos(法線と視線の角)。
 *   visible（550 nm）：a = 0.47, b = 0.23（Cox 2000, Allen's Astrophysical Quantities の太陽周縁減光。
 *     Neckel & Labs 1994, Sol. Phys. 153, 91 の観測と整合）[OBSERVED]
 *   h-alpha（656 nm の連続光）・uv（約 375 nm の近紫外連続光）・ir（約 1.6 μm）：
 *     「短波長ほど減光が強い」という観測傾向を表す丸めた代表値 [APPROXIMATION]
 *   xray：X 線は光球ではなく光学的に薄いコロナから出るため、光球の周縁減光は適用しない（常に 1）。
 */
export const LIMB_DARKENING_COEFFS: Readonly<Record<SolarBand, { a: number; b: number }>> = {
  visible: { a: 0.47, b: 0.23 },
  'h-alpha': { a: 0.4, b: 0.22 },
  uv: { a: 0.7, b: 0.18 },
  xray: { a: 0, b: 0 },
  ir: { a: 0.25, b: 0.1 },
};

export function solarLimbDarkening(mu: number, band: SolarBand): number {
  const m = 1 - clamp01(mu);
  const { a, b } = LIMB_DARKENING_COEFFS[band];
  return 1 - a * m - b * m * m;
}

// ───────────────────────────── GPU 用 LUT ─────────────────────────────

export const SOLAR_INTERIOR_LUT_SIZE = 256;

const LOG_RANGE = {
  temp: [Math.log(SOLAR_EFFECTIVE_TEMP_K), Math.log(SOLAR_MODEL_TABLE[0].tempK)],
  density: [Math.log(2.0e-4), Math.log(SOLAR_MODEL_TABLE[0].densityKgM3)],
  pressure: [Math.log(1.2e4), Math.log(SOLAR_MODEL_TABLE[0].pressurePa)],
} as const;

const encodeLog = (v: number, [lo, hi]: readonly [number, number]) => clamp01((Math.log(v) - lo) / (hi - lo));

/** LUT の R 成分（0..1）→ 温度 [K] */
export function decodeSolarLutTemperature(v: number): number {
  const [lo, hi] = LOG_RANGE.temp;
  return Math.exp(lo + v * (hi - lo));
}

/**
 * 内部断面シェーダー用の 1D LUT（RGBA、i 番目が r = i/(size − 1)）。
 * R = ln T、G = ln ρ、B = ln P を表の範囲で 0..1 に規格化、A = M(r)/M_sun。
 */
export function buildSolarInteriorLut(size = SOLAR_INTERIOR_LUT_SIZE): Float32Array {
  const out = new Float32Array(size * 4);
  for (let i = 0; i < size; i++) {
    const s = sampleSolarInterior(i / (size - 1));
    out.set(
      [
        encodeLog(s.tempK, LOG_RANGE.temp),
        encodeLog(s.densityKgM3, LOG_RANGE.density),
        encodeLog(s.pressurePa, LOG_RANGE.pressure),
        s.enclosedMassSolar,
      ],
      i * 4,
    );
  }
  return out;
}
