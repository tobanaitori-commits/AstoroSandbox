import { halton } from './postMath';

/**
 * 撮影モードの決定的オフライン・マルチサンプル蓄積（SPEC §9.1, §9.2, Milestone 1C）の CPU 側ヘルパー。
 *
 *   - TAA は使わない（履歴の再投影は曲がった光線空間で厳密に定義できず、ゴーストが残るため）。
 *     代わりに 1 フレームあたり N 個のサブピクセル・ジッタ（Halton(2,3) 列の第 1〜N 項, ピクセル単位 [−0.5, 0.5)）で
 *     同じ時刻のシーンを N 回描き、オンライン平均 acc ← acc·(1 − w) + x·w, w = 1/(s + 1) で HDR のまま平均する
 *     （ボックスフィルタの超標本化アンチエイリアス）。
 *   - Windows の GPU タイムアウト検出（TDR, 既定 2 秒）を踏まないよう、1 回のレイトレースを横長の帯（ストリップ）に分け、
 *     帯ごとに GPU 完了待ち（fence）＋マクロタスクへのイールドを挟む。
 *
 * 参考：J. H. Halton (1960), Numer. Math. 2, 84 ／ B. P. Welford (1962), Technometrics 4, 419（オンライン平均）。
 */

/** 撮影時のレイトレーサー品質（リアルタイム Ultra 以上の高ステップ化） */
export const OFFLINE_RAY_QUALITY = {
  maxSteps: 420,
  stepScale: 0.048,
  volumeStep: 0.55,
  maxVolumeSamples: 64,
  fbmOctaves: 4,
} as const;

/** 1 ストリップの最大行数（1080p で 5 帯、9:16 の 1920 行で 8 帯） */
export const OFFLINE_TILE_ROWS = 240;

/** サンプル s（0 始まり）のサブピクセルジッタ [px]。Halton(2,3) の第 s+1 項 − 0.5。 */
export function offlineSampleJitter(s: number): [number, number] {
  return [halton(s + 1, 2) - 0.5, halton(s + 1, 3) - 0.5];
}

/** オンライン平均の重み：s 番目（0 始まり）のサンプルを w = 1/(s+1) で混ぜると算術平均になる */
export function onlineAverageWeight(s: number): number {
  return 1 / (s + 1);
}

/**
 * レイトレーサーの uFrame（IGN ディザ・ボリューム開始位置のシード）。固定シードのオフセット＋フレーム k とサンプル s から決定的に決まる。
 * （シェーダー側は mod(uFrame, 64) で使う）
 */
export function offlineFrameSeed(seedOffset: number, frameIndex: number, samplesPerFrame: number, sample: number): number {
  return seedOffset + frameIndex * samplesPerFrame + sample;
}

export interface StripTile {
  /** 下端の行（WebGL のピクセル座標, 下から） */
  y: number;
  height: number;
}

/** 高さ height の画像を maxRows 行以下の横帯に分割（重なり・隙間なし） */
export function stripTiles(height: number, maxRows: number): StripTile[] {
  const h = Math.max(1, Math.floor(height));
  const rows = Math.max(1, Math.floor(maxRows));
  const out: StripTile[] = [];
  for (let y = 0; y < h; y += rows) out.push({ y, height: Math.min(rows, h - y) });
  return out;
}
