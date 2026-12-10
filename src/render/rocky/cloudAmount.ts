/**
 * 地表から見上げる雲・外から見る雲の量（ADR 0027 追記：雲の量のスライダーとザラザラの解消）。
 * GLSL（rockyShaders.ts の cloudCover・surfaceClouds）と同じ式。テストのために TypeScript にも置く。
 */

/** スライダーの既定：気候で決まる雲の量のまま */
export const CLOUD_AMOUNT_DEFAULT = 0.5;

/**
 * 気候の雲の量 c（0〜1）を、スライダーの値 a（0〜1）で動かす [ILLUSTRATIVE の操作]。
 * a < 0.5：c · 2a（0 で快晴）、a > 0.5：c + (1 − c)(2a − 1)（1 で全天の雲）
 */
export function cloudCoverWithAmount(c: number, a: number): number {
  const x = Math.max(0, Math.min(1, a));
  return x < 0.5 ? c * 2 * x : c + (1 - c) * (2 * x - 1);
}

/** 雲の層のレイマーチの歩数：層の中の道のり [km] を約 0.35 km ごとに（16〜64） */
export function cloudMarchSteps(pathKm: number): number {
  return Math.max(16, Math.min(64, Math.round(pathKm / 0.35)));
}

/** 画素ごとの標本のずらし（Jimenez 2014、"Next Generation Post Processing in Call of Duty: Advanced Warfare"）。白色雑音より粒がそろう */
export function interleavedGradientNoise(x: number, y: number): number {
  const f = (v: number) => v - Math.floor(v);
  return f(52.9829189 * f(0.06711056 * x + 0.00583715 * y));
}

/**
 * スライダーが効く範囲（観測地からの中心角 [rad]）：0.15 rad（約 950 km）まで全部、0.3 rad（約 1,900 km）より外は効かない。
 * 天気（高気圧・低気圧）の大きさは 1,000〜2,000 km なので、宇宙から見ればほかの所には気候どおりの雲がある [APPROXIMATION]
 */
export const LOCAL_WEATHER_INNER = 0.15;
export const LOCAL_WEATHER_OUTER = 0.3;
export function localWeatherWeight(angle: number): number {
  const t = Math.min(1, Math.max(0, (angle - LOCAL_WEATHER_INNER) / (LOCAL_WEATHER_OUTER - LOCAL_WEATHER_INNER)));
  return 1 - t * t * (3 - 2 * t);
}

/** 地表に立つ観測地（緯度 latDeg・経度 lonDeg、東が正）の体固定の向き（rockyShaders の q = rotY(n, −spin) の座標。closeRouting.rockyStandPose と同じ点） */
export function standSiteBody(latDeg: number, lonDeg = 0): [number, number, number] {
  const p = (latDeg * Math.PI) / 180;
  const l = (lonDeg * Math.PI) / 180;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
}

/**
 * 緯度 φ [rad] ごとの雲の多さの片寄り（雲の模様のしきい値に足す）。熱帯収束帯（北緯約 6°）・中緯度の嵐の通り道（約 55°）で多く、
 * 亜熱帯の高気圧の帯（約 24°）で少ない。帯状平均の雲量（ISCCP、Rossow & Schiffer 1999, BAMS 80, 2261。MODIS も同じ形）の形を写した値 [APPROXIMATION]
 */
export function cloudLatitudeBias(lat: number): number {
  const d = (180 / Math.PI) * lat;
  const g = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
  return 0.12 * g(d, 6, 8) - 0.12 * g(Math.abs(d), 24, 9) + 0.1 * g(Math.abs(d), 55, 12);
}

/** 地表に立つ観測地の緯度 [deg]（closeRouting.ROCKY_STAND_LAT_DEG と同じ値。テストで確かめる） */
export const CLOUD_SITE_LAT_DEG = 35;
const f = (x: number) => x.toFixed(8);

/** GLSL：上の式と同じ。STAND_SITE は観測地の体固定の向き */
export const GLSL_CLOUD_AMOUNT = /* glsl */ `
uniform float uCloudAmount;
// 観測地の体固定の向き（ADR 0033 で地点を選べるように一様変数に。既定は北緯 35°・経度 0）
uniform vec3 uStandSite;
#define STAND_SITE uStandSite
float cloudAmountCover(float c) {
  float a = clamp(uCloudAmount, 0.0, 1.0);
  return a < 0.5 ? c * 2.0 * a : c + (1.0 - c) * (2.0 * a - 1.0);
}
// q：体固定の向き。観測地のまわりだけスライダーを効かせる
float cloudAmountLocal(float c, vec3 q) {
  float ang = acos(clamp(dot(q, STAND_SITE), -1.0, 1.0));
  float t = clamp((ang - ${f(LOCAL_WEATHER_INNER)}) / (${f(LOCAL_WEATHER_OUTER)} - ${f(LOCAL_WEATHER_INNER)}), 0.0, 1.0);
  return mix(cloudAmountCover(c), c, t * t * (3.0 - 2.0 * t));
}
float cloudLatitudeBias(float lat) {
  float d = 57.29578 * lat;
  float ad = abs(d);
  return 0.12 * exp(-pow((d - 6.0) / 8.0, 2.0)) - 0.12 * exp(-pow((ad - 24.0) / 9.0, 2.0)) + 0.1 * exp(-pow((ad - 55.0) / 12.0, 2.0));
}
int cloudMarchSteps(float pathKm) {
  return clamp(int(floor(pathKm / 0.35 + 0.5)), 16, 64);
}
float interleavedGradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;
