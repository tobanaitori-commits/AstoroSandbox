/**
 * ポストプロセス補助関数（CPU 側の参照実装。GLSL 版は hdrPostPipeline.ts に同じ式で実装）。
 */

/** 基数 b の radical inverse（Halton 列の第 index 項, index ≥ 1）。J. H. Halton, Numer. Math. 2, 84 (1960) */
export function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/**
 * TAA 用サブピクセルジッタ（ピクセル単位, [−0.5, 0.5)）。Halton(2,3) の第 1〜n 項。
 * 参考：B. Karis, "High Quality Temporal Supersampling", SIGGRAPH 2014 Advances in Real-Time Rendering。
 */
export function haltonJitterSequence(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) out.push([halton(i, 2) - 0.5, halton(i, 3) - 0.5]);
  return out;
}

/**
 * Interleaved Gradient Noise（J. Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare",
 * SIGGRAPH 2014）。ピクセル座標 → [0, 1)。ボリュームのステップ開始位置とディザリングに使う。
 */
export function interleavedGradientNoise(x: number, y: number): number {
  const f = (v: number) => v - Math.floor(v);
  return f(52.9829189 * f(0.06711056 * x + 0.00583715 * y));
}

type Rgb = [number, number, number];

function mul(m: number[], c: Rgb): Rgb {
  return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2], m[3] * c[0] + m[4] * c[1] + m[5] * c[2], m[6] * c[0] + m[7] * c[1] + m[8] * c[2]];
}

/** ACES Filmic（Stephen Hill の RRT+ODT フィット, "BakingLab" ACES.hlsl, MIT License の式を再実装）。行優先。 */
export const ACES_INPUT = [0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777];
export const ACES_OUTPUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];

export function acesFitted(c: Rgb): Rgb {
  const v = mul(ACES_INPUT, c);
  const f = (x: number) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081);
  const o = mul(ACES_OUTPUT, [f(v[0]), f(v[1]), f(v[2])]);
  return [Math.min(Math.max(o[0], 0), 1), Math.min(Math.max(o[1], 0), 1), Math.min(Math.max(o[2], 0), 1)];
}

/**
 * トーンマッピングのモード（SPEC §4）。
 *   'cinematic'  ：映像モード。Hill の ACES Filmic フィット（高輝度で彩度・色相が変化する＝演出）。
 *   'scientific' ：科学モード。Khronos PBR Neutral（チャンネル間の比を保ち、高輝度域は白へ脱飽和するのみで色相を回さない）。
 */
export type ToneMappingMode = 'cinematic' | 'scientific';
export const TONE_MAPPING_MODES: readonly ToneMappingMode[] = ['cinematic', 'scientific'];
export const TONE_MAPPING_INDEX: Record<ToneMappingMode, number> = { cinematic: 0, scientific: 1 };

/** Khronos PBR Neutral のパラメータ（仕様の既定値） */
export const PBR_NEUTRAL_START_COMPRESSION = 0.8 - 0.04;
export const PBR_NEUTRAL_DESATURATION = 0.15;

/**
 * Khronos PBR Neutral Tone Mapper（Khronos Group, "PBR Neutral Tone Mapping" 仕様 / KhronosGroup/ToneMapping リポジトリ,
 * Apache-2.0 のリファレンス GLSL を再実装）。入力は線形 sRGB（Rec.709 原色）、出力は表示前の線形値 [0, 1)。
 *   1) 黒付近のトー：min(c) < 0.08 では offset = x − 6.25x²、それ以外 0.04 を全チャンネルから差し引く
 *   2) max(c) が startCompression を超えたら、最大チャンネルを 1 − d²/(peak + d − start) に圧縮（全チャンネル同率）
 *   3) 圧縮量に応じて白へ線形補間（脱飽和）。チャンネル同率スケール＋白との mix なので色相（チャンネルの大小関係）は保存。
 * GLSL 版：src/render/post/hdrPostPipeline.ts の pbrNeutral()（同一式）。
 */
export function khronosPbrNeutral(c: Rgb): Rgb {
  const x = Math.min(c[0], c[1], c[2]);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let r = c[0] - offset;
  let g = c[1] - offset;
  let b = c[2] - offset;
  const peak = Math.max(r, g, b);
  if (peak < PBR_NEUTRAL_START_COMPRESSION) return [r, g, b];
  const d = 1 - PBR_NEUTRAL_START_COMPRESSION;
  const newPeak = 1 - (d * d) / (peak + d - PBR_NEUTRAL_START_COMPRESSION);
  const s = newPeak / peak;
  r *= s;
  g *= s;
  b *= s;
  const w = 1 - 1 / (PBR_NEUTRAL_DESATURATION * (peak - newPeak) + 1);
  return [r + (newPeak - r) * w, g + (newPeak - g) * w, b + (newPeak - b) * w];
}

/** モード別トーンマップ（CPU 参照） */
export function toneMap(mode: ToneMappingMode, c: Rgb): Rgb {
  return mode === 'scientific' ? khronosPbrNeutral(c) : acesFitted(c);
}

/** 観測波長（hdrPostPipeline から再エクスポート） */
export type ObservationBand = 'visible' | 'h-alpha' | 'uv' | 'xray' | 'ir';
export const OBSERVATION_BANDS: readonly ObservationBand[] = ['visible', 'h-alpha', 'uv', 'xray', 'ir'];
export const BAND_INDEX: Record<ObservationBand, number> = { visible: 0, 'h-alpha': 1, uv: 2, xray: 3, ir: 4 };
