/**
 * 大気シンチレーション（星の瞬き）の統計モデル。[ILLUSTRATIVE]（エアマス依存の形は [APPROXIMATION]）
 *
 * 地表視点の明るい星の輝度に、星ごとの時間変動係数 F(t) を掛ける。
 *   F_c(t) = exp( s·(ρ n₀(t) + √(1 − ρ²) n_c(t)) ) / N(s, ρ)      （c = R, G, B）
 *   - n(t)：周波数・位相を星ごとに変えた N_TERMS 本の正弦波の和。平均 0・分散 1 に正規化。
 *   - s：対数強度の標準偏差。対数正規分布の関係 σ_I² = exp(s²) − 1 から目標のシンチレーション指数 σ_I に合わせる
 *     （強度ゆらぎが対数正規に近いことは Dravins et al. 1997, PASP 109, 173 の観測による）。
 *   - N(s, ρ)：時間平均を厳密に 1 にする（平均フラックスを保存する）正規化。正弦波 sin の振幅 a に対して
 *     ⟨exp(a sin θ)⟩ = I₀(a)（第 1 種変形ベッセル関数）なので、通約しない周波数の和では各項の積になる。
 *   - σ_I(X) = σ_sat · tanh(σ_z · X^1.75 / σ_sat)：弱い領域でエアマス X の 1.75 乗に比例
 *     （Young 1967, AJ 72, 747「Reiger の理論の確認」の X^1.75 則）。小口径（肉眼・瞳孔 ~7 mm）では地平線近くで
 *     飽和する（Dravins et al. 1997）ため tanh で上限 σ_sat を設けた。σ_z・σ_sat は肉眼の見た目に合わせた演出値。
 *   - ρ(X)：色（波長）間の相関。地平線近くでは大気分散で波長ごとに光路が分かれ、色ごとに独立に瞬く
 *     （色のちらつき、Dravins et al. 1997–98 の色シンチレーション）。ρ = exp(−((X − 1)/X_c)²) は形だけの演出。
 *   - 周波数帯 1.5〜7 Hz：実際の瞬きは数十〜数百 Hz の成分を含むが、目の時間積分（~50 ms）と 60 fps の表示で
 *     折り返さない帯域に限った「見た目の」瞬き。時間軸は再生倍率によらず実時間（壁時計の秒）で進める。
 *
 * 座標系：観測者（惑星地表と共動）の局所水平座標（高度 = 局所の上方向からの仰角）。
 * 単位系：角度 [rad]、時間 [s]（実時間）、強度は無次元の比。
 */

/** 天頂（X = 1）でのシンチレーション指数（演出値） */
export const SCINT_SIGMA_ZENITH = 0.12;
/** 小口径での飽和値（演出値） */
export const SCINT_SIGMA_SAT = 0.9;
/** エアマス依存の指数（Young 1967） */
export const SCINT_AIRMASS_EXPONENT = 1.75;
/** 色相関が落ちるエアマスのスケール（演出値） */
export const SCINT_CHROMA_X = 4;
/** 正弦波の本数 */
export const SCINT_TERMS = 3;
/** 周波数帯 [Hz] */
export const SCINT_FREQ_MIN = 1.5;
export const SCINT_FREQ_MAX = 7;

/** 1 本の正弦波の振幅（和の分散を 1 にする √(2/N)） */
export const SCINT_TERM_AMPLITUDE = Math.sqrt(2 / SCINT_TERMS);

/**
 * 相対エアマス（Kasten & Young 1989, Applied Optics 28, 4735）。
 * altitudeRad：見かけの高度 [rad]（負は地平線の値に丸める）。
 */
export function airmassKastenYoung(altitudeRad: number): number {
  const e = Math.max(altitudeRad, 0);
  const eDeg = (e * 180) / Math.PI;
  return 1 / (Math.sin(e) + 0.50572 * (eDeg + 6.07995) ** -1.6364);
}

/** シンチレーション指数 σ_I（強度の標準偏差 / 平均）。X：エアマス */
export function scintillationIndex(X: number): number {
  return SCINT_SIGMA_SAT * Math.tanh((SCINT_SIGMA_ZENITH * Math.max(X, 1) ** SCINT_AIRMASS_EXPONENT) / SCINT_SIGMA_SAT);
}

/** 対数正規分布の対数標準偏差 s（σ_I² = exp(s²) − 1） */
export function scintillationLogSigma(sigmaI: number): number {
  return Math.sqrt(Math.log(1 + sigmaI * sigmaI));
}

/** 色間の相関 ρ（1：無彩色の瞬き、0：色ごとに独立） */
export function chromaticCorrelation(X: number): number {
  const u = (Math.max(X, 1) - 1) / SCINT_CHROMA_X;
  return Math.exp(-u * u);
}

/** I₀(x) の級数（x⁸ まで）。本モデルの x ≤ ~0.7 で相対誤差 < 10⁻⁸ */
export function besselI0Series(x: number): number {
  const y = x * x;
  return 1 + y / 4 + (y * y) / 64 + (y * y * y) / 2304 + (y * y * y * y) / 147456;
}

export interface ScintTerms {
  /** 周波数 [Hz]（長さ SCINT_TERMS） */
  freqs: readonly number[];
  /** 位相 [rad] */
  phases: readonly number[];
}

/** 平均 0・分散 1 の時間ノイズ n(t) */
export function scintillationNoise(t: number, terms: ScintTerms): number {
  let n = 0;
  for (let k = 0; k < SCINT_TERMS; k++) n += Math.sin(2 * Math.PI * terms.freqs[k] * t + terms.phases[k]);
  return n * SCINT_TERM_AMPLITUDE;
}

/** ⟨exp(a·n(t))⟩ の対数 = N · ln I₀(a · √(2/N)) */
export function scintillationLogNorm(a: number): number {
  return SCINT_TERMS * Math.log(besselI0Series(a * SCINT_TERM_AMPLITUDE));
}

/**
 * 1 チャンネルの瞬き係数 F(t)（時間平均 1）。
 * s：対数標準偏差、rho：色相関、common：全色共通のノイズ項、channel：このチャンネル固有のノイズ項。
 */
export function scintillationFactor(t: number, s: number, rho: number, common: ScintTerms, channel: ScintTerms): number {
  if (s <= 0) return 1;
  const a0 = s * rho;
  const a1 = s * Math.sqrt(Math.max(1 - rho * rho, 0));
  let lnF = a0 * scintillationNoise(t, common) - scintillationLogNorm(a0);
  if (a1 > 0) lnF += a1 * scintillationNoise(t, channel) - scintillationLogNorm(a1);
  return Math.exp(lnF);
}
