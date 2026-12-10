/**
 * 自動露出（ADR 0027 §2.2 V1、映像品質トラック）。HdrPostPipeline の GPU のパスと同じ式（CPU 側はテストと説明のため）。
 *
 * 測光：基準の露出を掛けた画面の輝度 L を 64×64 に縮め、log2 L の重み付き平均（中央重点、L < 1e-3 の真っ暗な画素は除く：
 * 宇宙の背景で露出が上がりすぎないように）。
 * 順応：log2 L を一次遅れで追う（明るくなるときは速い τ_up、暗くなるときは遅い τ_down：目の明順応・暗順応の非対称）[APPROXIMATION]。
 * 露出の倍率 = 2^EV × key / L_adapt を [2^−maxCutEv, 2^maxBoostEv] に挟む。
 */
export const AUTO_EXPOSURE = {
  /** 画面の平均の目標（中間灰色 0.18 より明るめ：恒星・火球が画面を占めても白く見えるように） */
  key: 0.3,
  tauUpS: 0.6,
  tauDownS: 2.5,
  /** 暗い画面を明るくする上限 [EV]（背景の雑音を持ち上げすぎない） */
  maxBoostEv: 1,
  /** 明るい画面を暗くする上限 [EV] */
  maxCutEv: 6,
  /** 測光から外す暗い画素の輝度 */
  blackCutoff: 1e-3,
  /** 測光の表の大きさ */
  meterSize: 64,
} as const;

/** 前の順応 prev と測った値 meas（どちらも log2 L）から、dt [s] 後の順応 */
export function adaptLog2Luminance(prev: number, meas: number, dt: number, reset: boolean): number {
  if (reset || !Number.isFinite(prev)) return meas;
  if (!(dt > 0)) return prev;
  const tau = meas > prev ? AUTO_EXPOSURE.tauUpS : AUTO_EXPOSURE.tauDownS;
  return prev + (meas - prev) * (1 - Math.exp(-dt / tau));
}

/** 順応した log2 L と EV 補正から露出の倍率 */
export function autoExposureFactor(log2Adapt: number, ev: number): number {
  const lo = -AUTO_EXPOSURE.maxCutEv;
  const hi = AUTO_EXPOSURE.maxBoostEv;
  const e = Math.log2(AUTO_EXPOSURE.key) - log2Adapt;
  return 2 ** (ev + Math.min(hi, Math.max(lo, e)));
}

/**
 * 順応が作り得る明るさの往復の最大頻度の目安 [Hz]：一次遅れは振動しないので、入力が往復しても応答の山と谷は
 * 入力の往復より速くならず、振幅は 1/(2π f τ) で落ちる。半分の振幅が残る上限の周波数 f = 1/(π τ_up) を返す。
 */
export function maxFlashRateHz(): number {
  return 1 / (Math.PI * AUTO_EXPOSURE.tauUpS);
}

/** GLSL：上の 2 つの関数と同じ式 */
export const GLSL_AUTO_EXPOSURE = /* glsl */ `
const float AE_KEY = ${AUTO_EXPOSURE.key.toFixed(4)};
const float AE_TAU_UP = ${AUTO_EXPOSURE.tauUpS.toFixed(4)};
const float AE_TAU_DOWN = ${AUTO_EXPOSURE.tauDownS.toFixed(4)};
const float AE_MAX_BOOST = ${AUTO_EXPOSURE.maxBoostEv.toFixed(4)};
const float AE_MAX_CUT = ${AUTO_EXPOSURE.maxCutEv.toFixed(4)};
float aeFactor(float log2Adapt, float ev) {
  return exp2(ev + clamp(log2(AE_KEY) - log2Adapt, -AE_MAX_CUT, AE_MAX_BOOST));
}
`;

/**
 * 全実験で共有する露出の設定（エンジンのコマンドで変える。各実験の HdrPostPipeline が合成のたびに読む）。
 * captureFps は撮影の順応の時間刻み（決定的：1/fps）。
 */
export const POST_SETTINGS = {
  autoExposure: false,
  exposureEv: 0,
  captureFps: 30,
};
