/**
 * オーロラ（ADR 0047）。three.js 非依存。角度は [deg]（関数の引数・戻り値は名前に Deg / Rad）、高さ [km]、明るさ [kR]（キロレイリー）。
 * 座標は体固定の単位ベクトル [cos φ sin λ, sin φ, cos φ cos λ]（φ 緯度、λ 東経。rockyShaders の q、cloudAmount.standSiteBody と同じ）。
 *
 * - 地磁気：中心にある双極子。IGRF-14 の 2025.0 の 1 次の係数 g₁⁰・g₁¹・h₁¹ から地磁気の北極（80.8°N, 72.8°W）[APPROXIMATION：双極子だけ、年変化なし]
 * - 磁気地方時 MLT：地磁気の軸のまわりの、太陽からの経度差（正午 12 時、真夜中 0 時、東へ進むほど遅い時刻）[ESTABLISHED]
 * - オーロラの帯（オーバル）：赤道側の境の地磁気緯度は真夜中 66° − 2 Kp、正午 75° − Kp、その間は cos(2π MLT/24) でつなぐ。
 *   幅は真夜中 5 + 0.8 Kp、正午 2.5 + 0.3 Kp [deg]。Feldstein のオーバルの Kp による広がり（Holzworth & Meng 1975、Starkov 1994）の形を直線で写した値 [APPROXIMATION]
 * - 明るさ：オーバルの中の緑（OI 557.7 nm）の天頂方向の柱の明るさ I₀ = 1.2 × 10^(Kp/4.2) kR（Kp 0 で 1.2、Kp 4 で 10、Kp 9 で 165）。
 *   国際明るさ階級 IBC I〜IV（1・10・100・1000 kR）の静穏〜嵐の範囲 [APPROXIMATION]
 * - 高さ：緑は 110 km をピーク（下 σ 8 km・上 σ 35 km）、赤（OI 630.0 nm）は 230 km（下 40・上 80）、青（N₂⁺ 427.8 nm）は 108 km（下 6・上 20）。
 *   赤・青の比は緑の 0.15・0.25。嵐（Kp 5 以上）では赤道側に広い赤い光が足される [APPROXIMATION]
 */
export type V3 = [number, number, number];

/** IGRF-14 の 2025.0 の 1 次のガウス係数 [nT]（Alken et al. 2025、IGRF-14） */
export const IGRF_2025 = { g10: -29350.0, g11: -1410.3, h11: 4545.5 } as const;

/** 地磁気の北極（双極子の軸が北半球で地表と交わる点）の緯度・経度 [deg] */
export function geomagneticPoleDeg(c: { g10: number; g11: number; h11: number } = IGRF_2025): { latDeg: number; lonDeg: number } {
  const b0 = Math.hypot(c.g10, c.g11, c.h11);
  const colat = Math.acos(-c.g10 / b0);
  const lon = Math.atan2(-c.h11, -c.g11);
  return { latDeg: 90 - (colat * 180) / Math.PI, lonDeg: (lon * 180) / Math.PI };
}

export function bodyVector(latDeg: number, lonDeg: number): V3 {
  const p = (latDeg * Math.PI) / 180;
  const l = (lonDeg * Math.PI) / 180;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
}

const pole = geomagneticPoleDeg();
/** 地磁気の北極の体固定の向き */
export const MAG_POLE: V3 = bodyVector(pole.latDeg, pole.lonDeg);

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 地磁気緯度 [deg]（u は単位ベクトル） */
export function magLatDeg(u: V3): number {
  return (Math.asin(Math.max(-1, Math.min(1, dot(u, MAG_POLE)))) * 180) / Math.PI;
}

/** 磁気地方時 [h]（0〜24）。sun は体固定の太陽の向き */
export function magLocalTime(u: V3, sun: V3): number {
  const m = MAG_POLE;
  const sp = norm([sun[0] - m[0] * dot(sun, m), sun[1] - m[1] * dot(sun, m), sun[2] - m[2] * dot(sun, m)]);
  const pp = norm([u[0] - m[0] * dot(u, m), u[1] - m[1] * dot(u, m), u[2] - m[2] * dot(u, m)]);
  const phi = Math.atan2(dot(cross(sp, pp), m), dot(sp, pp));
  const t = 12 + (phi * 12) / Math.PI;
  return ((t % 24) + 24) % 24;
}

export const KP_RANGE = { min: 0, max: 9, default: 2 } as const;

/** 真夜中を 1、正午を 0 にする重み (1 + cos(2π MLT/24)) / 2 */
export function midnightWeight(mlt: number): number {
  return 0.5 * (1 + Math.cos((2 * Math.PI * mlt) / 24));
}

/** オーバルの赤道側・極側の境の地磁気緯度 [deg] */
export function ovalBoundsDeg(mlt: number, kp: number): { eqDeg: number; poleDeg: number } {
  const w = midnightWeight(mlt);
  const eq = 75 - kp + (66 - 2 * kp - (75 - kp)) * w;
  const width = 2.5 + 0.3 * kp + (5 + 0.8 * kp - (2.5 + 0.3 * kp)) * w;
  return { eqDeg: eq, poleDeg: eq + width };
}

/** I₀ = PEAK_KR_K0 × 10^(Kp / PEAK_KR_DECADE) */
export const PEAK_KR_K0 = 1.2;
export const PEAK_KR_DECADE = 4.2;
/** オーバルの中の緑の天頂方向の柱の明るさ [kR] */
export function peakGreenKr(kp: number): number {
  return PEAK_KR_K0 * 10 ** (kp / PEAK_KR_DECADE);
}

/** 高さの分布（片側ずつのガウス関数）。積分が 1 [1/km] になるように割る */
export interface EmissionProfile {
  peakKm: number;
  sigmaLowKm: number;
  sigmaHighKm: number;
}
export const PROFILE_GREEN: EmissionProfile = { peakKm: 110, sigmaLowKm: 8, sigmaHighKm: 35 };
export const PROFILE_RED: EmissionProfile = { peakKm: 230, sigmaLowKm: 40, sigmaHighKm: 80 };
export const PROFILE_BLUE: EmissionProfile = { peakKm: 108, sigmaLowKm: 6, sigmaHighKm: 20 };
export const RED_RATIO = 0.15;
export const BLUE_RATIO = 0.25;
/** 嵐（Kp 5 より上）の赤道側の広い赤い光：オーバルの緑の柱に対する比（Kp 9 で約 10 kR。低緯度の赤いオーロラは数〜数十 kR）[APPROXIMATION] */
export const STORM_RED_RATIO = 0.06;
/** 発光を調べる高さの範囲 [km] */
export const AURORA_BOTTOM_KM = 85;
export const AURORA_TOP_KM = 450;

export function profilePerKm(p: EmissionProfile, hKm: number): number {
  const s = hKm < p.peakKm ? p.sigmaLowKm : p.sigmaHighKm;
  const x = (hKm - p.peakKm) / s;
  return Math.exp(-x * x) / ((Math.sqrt(Math.PI) / 2) * (p.sigmaLowKm + p.sigmaHighKm));
}

/**
 * 地磁気緯度 obsDeg の地表から、高さ hKm の発光が地平線の上に見える一番遠いオーバルの地磁気緯度 [deg]（同じ磁気子午線の上）。
 * 地平線までの角距離 arccos(R/(R+h))
 */
export function horizonReachDeg(hKm: number, radiusKm = 6371): number {
  return (Math.acos(radiusKm / (radiusKm + hKm)) * 180) / Math.PI;
}

/** 赤い光の上の方（見える範囲の目安）[km] */
export const RED_SIGHT_KM = 300;
export type AuroraSight = 'equatorward' | 'overhead' | 'green' | 'red' | 'none';
/**
 * 真夜中（オーバルが最も赤道側）に、地磁気緯度 magLatDeg の地表から見えるオーロラ：赤道側の空（オーバルより極側にいる）、頭の上（オーバルの中）、
 * 極側の空に緑まで、赤だけ（地平線の近く）、見えない
 */
export function auroraSightAtMidnight(magLatDeg: number, kp: number): AuroraSight {
  const lat = Math.abs(magLatDeg);
  const { eqDeg: eq, poleDeg } = ovalBoundsDeg(0, kp);
  if (lat > poleDeg) return 'equatorward';
  if (lat >= eq) return 'overhead';
  if (eq - lat < horizonReachDeg(PROFILE_GREEN.peakKm)) return 'green';
  if (eq - lat < horizonReachDeg(RED_SIGHT_KM)) return 'red';
  return 'none';
}
