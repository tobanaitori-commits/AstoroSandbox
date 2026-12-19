/**
 * 地上の天気の選択（ADR 0094）：晴れ・くもり・雨・雷雨。雲の量のスライダー（cloudAmount.ts）と、雨の日の空の値をまとめて決める。
 * three.js 非依存。GLSL（rockyShaders.ts の weatherOverlay・clDensity の層状の雲）と同じ式をテストのためにここにも置く。
 * 距離 [km]、降水強度 [mm/h]。
 */

export const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'storm'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];
export const WEATHER_DEFAULT: WeatherKind = 'clear';

export function isWeatherKind(v: unknown): v is WeatherKind {
  return typeof v === 'string' && (WEATHER_KINDS as readonly string[]).includes(v);
}

export interface WeatherParams {
  /** 選んだときに雲の量のスライダーへ入れる値（cloudAmount.ts、0.5 で気候のまま） */
  cloudAmount: number;
  /** 層状の雲（乱層雲・層積雲）の覆い方 0〜1。1 で全天の切れ目のない層、0.6 ほどで切れ間が少し残る */
  overcast: number;
  /** 層状の雲の光学的厚さ τ（可視、雲頂から雲底まで） */
  tau: number;
  /** 降水強度 [mm/h]（0 で降らない） */
  rainMmH: number;
  /** 雷雨：入道雲の塔を近くに多く立てる 0〜1 */
  storm: number;
}

/**
 * 天気ごとの値 [ILLUSTRATIVE の目安]。
 * - くもり：層積雲、τ ≈ 15（切れ間が少し残る）
 * - 雨：乱層雲、τ ≈ 50、並の雨 4 mm/h
 * - 雷雨：積乱雲の下、τ ≈ 150、強い雨 30 mm/h、塔が近くに多く立つ（雷の光は未実装）
 * 雲の光学的厚さは層積雲で十数、乱層雲で数十〜100、積乱雲で 100 以上という大きさの目安に合わせた
 */
export function weatherParams(kind: WeatherKind): WeatherParams {
  switch (kind) {
    case 'cloudy':
      return { cloudAmount: 0.8, overcast: 0.6, tau: 15, rainMmH: 0, storm: 0 };
    case 'rain':
      return { cloudAmount: 1, overcast: 1, tau: 50, rainMmH: 4, storm: 0 };
    case 'storm':
      return { cloudAmount: 0.85, overcast: 0.85, tau: 150, rainMmH: 30, storm: 1 };
    default:
      return { cloudAmount: 0.02, overcast: 0, tau: 0, rainMmH: 0, storm: 0 };
  }
}

/**
 * 厚い雲の層を拡散して抜ける光の割合（two-stream の保存散乱、g = 0.85）：T ≈ 1 / (1 + 0.75 (1 − g) τ) = 1 / (1 + 0.1125 τ)
 * [APPROXIMATION]（保存散乱の two-stream 近似の標準形。rockyShaders の雲の拡散光も同じ式）
 */
export function overcastTransmission(tau: number): number {
  return 1 / (1 + 0.1125 * Math.max(0, tau));
}

/**
 * 雨の中の可視光の消散係数 β [1/km]：β = 0.2 R^0.7（R [mm/h]）に、雨のない湿った空気の分 0.05 を足す [ILLUSTRATIVE の当てはめ]。
 * 4 mm/h で視程約 7 km、30 mm/h で約 2 km（強い雨の視程が 1〜3 km ほどになるという目安に合わせた）
 */
export function rainExtinctionPerKm(rainMmH: number): number {
  const r = Math.max(0, rainMmH);
  return 0.05 + 0.2 * Math.pow(r, 0.7);
}

/** 視程 [km]：コシュミーダーの式 V = 3.912 / β（コントラストの閾値 2%）[ESTABLISHED] */
export function visibilityKm(betaPerKm: number): number {
  return 3.912 / Math.max(betaPerKm, 1e-6);
}

/** かすみの層（雲底より下）を通る道のり [km]：地面の画素はその距離、空は雲底までの斜めの道のり（地平の近くは maxKm まで） */
export function hazePathKm(elevationRad: number, baseKm: number, groundDistKm: number | null, maxKm = 60): number {
  if (groundDistKm !== null) return Math.min(groundDistKm, maxKm);
  const s = Math.sin(elevationRad);
  return s <= baseKm / maxKm ? maxKm : baseKm / s;
}

/** かすみの不透明度：1 − exp(−β L) */
export function hazeOpacity(betaPerKm: number, pathKm: number): number {
  return 1 - Math.exp(-Math.max(0, betaPerKm) * Math.max(0, pathKm));
}

/** 層状の雲の雲底 [km]：覆い方とともに 1.5 km（積雲の雲底）から 0.7 km（乱層雲）へ下がる [ILLUSTRATIVE] */
export function overcastBaseKm(overcast: number): number {
  return 1.5 - 0.8 * Math.max(0, Math.min(1, overcast));
}

/** 目の前の雨の筋の濃さ（0〜1）：降水強度とともに増え、30 mm/h でほぼ 1 [ILLUSTRATIVE] */
export function rainStreakStrength(rainMmH: number): number {
  return 1 - Math.exp(-Math.max(0, rainMmH) / 10);
}

/** 入道雲の塔の出る確率の倍率：雷雨で 3 倍（cloudAmount.CB_TOWER_PROB に掛ける） */
export function stormTowerBoost(storm: number): number {
  return 1 + 2 * Math.max(0, Math.min(1, storm));
}
