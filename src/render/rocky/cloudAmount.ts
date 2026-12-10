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

/** GLSL：上の 3 つと同じ式 */
export const GLSL_CLOUD_AMOUNT = /* glsl */ `
uniform float uCloudAmount;
float cloudAmountCover(float c) {
  float a = clamp(uCloudAmount, 0.0, 1.0);
  return a < 0.5 ? c * 2.0 * a : c + (1.0 - c) * (2.0 * a - 1.0);
}
int cloudMarchSteps(float pathKm) {
  return clamp(int(floor(pathKm / 0.35 + 0.5)), 16, 64);
}
float interleavedGradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;
