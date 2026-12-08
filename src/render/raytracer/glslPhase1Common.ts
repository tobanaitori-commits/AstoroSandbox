import { BLACKBODY_LUT_SIZE, BLACKBODY_LUT_TMAX, BLACKBODY_LUT_TMIN } from '../../physics/blackbody';

/**
 * Phase 1 の GLSL ES 3.00 共通部品（レイトレーサーと全天スカイフィールドで共有）。
 * 必要な uniform：
 *   uNoise     : sampler3D（noiseVolume.ts、タイル可能 Perlin, 周期 1）
 *   uBlackbody : sampler2D（blackbodyLut.ts、黒体放射輝度 LUT）
 * 関数名は Phase 0 の GLSL（as*）と衝突しないよう p1 接頭辞。
 */
const f = (v: number) => v.toFixed(8);

export const GLSL_P1_COMMON = /* glsl */ `
uniform highp sampler3D uNoise;
uniform highp sampler2D uBlackbody;

const float P1_PI = 3.14159265358979;
const float P1_TWO_PI = 6.28318530717959;
const float P1_BB_LMIN = ${f(Math.log(BLACKBODY_LUT_TMIN))};
const float P1_BB_LRANGE = ${f(Math.log(BLACKBODY_LUT_TMAX) - Math.log(BLACKBODY_LUT_TMIN))};
const float P1_BB_SIZE = ${f(BLACKBODY_LUT_SIZE)};

// Interleaved Gradient Noise（Jimenez 2014）→ [0,1)。src/render/post/postMath.ts と同一式。
float p1Ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// 整数格子セル用ハッシュ（D. Hoskins "Hash without Sine", MIT License）
float p1Hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float p1Noise(vec3 p) { return texture(uNoise, p).r; }

// FBM：オクターブごとに座標を正確に 2 倍（周期性を保つため）。戻り値はおおよそ [0,1]、平均 0.5。
float p1Fbm(vec3 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * texture(uNoise, p).r;
    n += a;
    a *= 0.5;
    p = p * 2.0 + vec3(0.131, 0.0, 0.377);
  }
  return s / n;
}

// 回転付き FBM（全天用：タイルの繰り返しを目立たせない）
float p1FbmRot(vec3 p, int octaves) {
  const mat3 R = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * texture(uNoise, p).r;
    n += a;
    a *= 0.5;
    p = R * p * 2.03 + vec3(0.17, 0.53, 0.29);
  }
  return s / n;
}

// 黒体の可視放射輝度（リニア sRGB, 6500 K で Y = 1）。src/physics/blackbody.ts の LUT。
vec4 p1BlackbodyFull(float T) {
  if (T < 900.0) return vec4(0.0);
  float u = clamp((log(T) - P1_BB_LMIN) / P1_BB_LRANGE, 0.0, 1.0);
  return texture(uBlackbody, vec2((u * (P1_BB_SIZE - 1.0) + 0.5) / P1_BB_SIZE, 0.5));
}
vec3 p1Blackbody(float T) { return p1BlackbodyFull(T).rgb; }

// 黒体の色度（Y = 1 に規格化）
vec3 p1BlackbodyChroma(float T) {
  vec4 b = p1BlackbodyFull(max(T, 1000.0));
  return b.rgb / max(b.a, 1e-8);
}

// 単一周波数のプランク比 B_ν(ν; T) / B_ν(ν; Tref)。theta = hν/k [K]。
//   B_ν ∝ 1/(e^x − 1) = e^{−x}/(1 − e^{−x})、x = theta/T。指数のオーバーフローを避けた形。
float p1PlanckRatio(float theta, float T, float Tref) {
  float x = max(theta / max(T, 1.0), 1e-3);
  float xr = max(theta / max(Tref, 1.0), 1e-3);
  return exp(min(xr - x, 30.0)) * (1.0 - exp(-xr)) / (1.0 - exp(-x));
}
`;
