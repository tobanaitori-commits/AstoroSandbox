import * as THREE from 'three';
import type { QualityPreset } from '../../core/types';
import { onlineAverageWeight } from './offlineAccumulation';
import { TONE_MAPPING_INDEX, haltonJitterSequence, type ToneMappingMode } from './postMath';
import { AUTO_EXPOSURE, GLSL_AUTO_EXPOSURE, POST_SETTINGS } from './autoExposure';

/**
 * HDR ポストプロセス基盤（SPEC §4, §9.1）。WebGL2。
 *
 *   シーン（HDR, RGBA16F, ジッタ付き）
 *     → TAA（Halton(2,3) ジッタ＋履歴 ping-pong、3×3 近傍の YCoCg 分散クリップ、Karis の輝度重み）
 *     → ブルーム（13 タップ・Karis 平均＋ソフトニー閾値の前置フィルタ → N 段ダウンサンプル → テント・アップサンプル加算）
 *     → 合成（露出 → トーンマップ〔映像：ACES Filmic（Hill のフィット）／科学：Khronos PBR Neutral〕
 *              / 観測波長の偽色 → sRGB OETF → IGN ディザ）→ 画面
 *
 * 参考：
 *   - B. Karis, "High Quality Temporal Supersampling", SIGGRAPH 2014 Advances（TAA, YCoCg クリップ, 輝度重み）
 *   - M. Salvi, "An Excursion in Temporal Supersampling", GDC 2016（分散クリップ）
 *   - J. Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014
 *     （13 タップ・ダウンサンプル、テント・アップサンプル、Karis 平均、Interleaved Gradient Noise）
 *   - S. Hill, ACES fitted（BakingLab, MIT License）／ K. Narkowicz, "ACES Filmic Tone Mapping Curve" (2015)
 *   - Khronos Group, "PBR Neutral Tone Mapping"（KhronosGroup/ToneMapping, Apache-2.0）
 *
 * EXT_color_buffer_float が無い環境：RGBA8 の 1 パス合成にフォールバック（シーンは c/(1+c) で符号化）。TAA・ブルームは無効。
 */

// 観測波長の一覧は three.js に依らない postMath に置く（シーン JSON の読み込みからも使う）
export { BAND_INDEX, OBSERVATION_BANDS, type ObservationBand } from './postMath';

interface PostQuality {
  taa: boolean;
  jitterSamples: number;
  bloomLevels: number;
}

const POST_QUALITY: Record<QualityPreset, PostQuality> = {
  low: { taa: true, jitterSamples: 8, bloomLevels: 3 },
  medium: { taa: true, jitterSamples: 8, bloomLevels: 4 },
  high: { taa: true, jitterSamples: 16, bloomLevels: 5 },
  ultra: { taa: true, jitterSamples: 16, bloomLevels: 5 },
};

const vertexShader = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const GLSL_HEAD = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out highp vec4 fragColor;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float maxc(vec3 c) { return max(c.r, max(c.g, c.b)); }
// NaN・無限大・負を除く（半精度の上限 65504 の手前で止める）。1 画素の NaN・無限大が TAA の履歴に残ると、
// 動く光源の通り道に黒い点の列がいつまでも残った（ユーザーの指摘 2026-12-12、明るい彗星）
float safeF(float x) { return isnan(x) ? 0.0 : clamp(x, 0.0, 6.0e4); }
vec3 safe3(vec3 c) { return vec3(safeF(c.r), safeF(c.g), safeF(c.b)); }
`;

const taaFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uCurrent;
uniform sampler2D uHistory;
uniform vec2 uTexel;
uniform float uHistoryValid;
uniform float uAlpha;
// 反応マスク（ADR 0030）：1 のとき、今のフレームのアルファ a < 1 の画素は履歴を使わない割合 1 − a（流星のような一瞬の光）
uniform float uReactive;

vec3 toYCoCg(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
vec3 fromYCoCg(vec3 c) { float t = c.x - c.z; return vec3(t + c.y, c.x + c.z, t - c.y); }
// 可逆トーンマップ（HDR の外れ値がクリップ範囲を支配しないように）
vec3 tm(vec3 c) { return c / (1.0 + maxc(c)); }
vec3 itm(vec3 c) { return c / max(1.0 - maxc(c), 1e-4); }

void main() {
  vec4 cur4 = texture(uCurrent, vUv);
  vec3 cur = safe3(cur4.rgb);
  float react = uReactive > 0.5 ? clamp(1.0 - cur4.a, 0.0, 1.0) : 0.0;
  if (uHistoryValid < 0.5) { fragColor = vec4(cur, 1.0); return; }
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec3 s = toYCoCg(tm(safe3(texture(uCurrent, vUv + vec2(float(i), float(j)) * uTexel).rgb)));
      m1 += s;
      m2 += s * s;
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
  vec3 mn = mean - 1.25 * sigma;
  vec3 mx = mean + 1.25 * sigma;
  vec3 hist = safe3(texture(uHistory, vUv).rgb);
  vec3 hy = clamp(toYCoCg(tm(hist)), mn, mx);
  hist = max(itm(fromYCoCg(hy)), vec3(0.0));
  float wc = uAlpha / (1.0 + luma(cur));
  float wh = (1.0 - uAlpha) / (1.0 + luma(hist));
  fragColor = vec4(mix((cur * wc + hist * wh) / (wc + wh), cur, react), 1.0);
}
`;

// 撮影モード（1C）：決定的マルチサンプルのオンライン平均 acc ← mix(acc, sample, 1/(s+1))（offlineAccumulation.ts と同一式）
const accumFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uSample;
uniform sampler2D uPrev;
uniform float uWeight;
void main() {
  vec3 s = safe3(texture(uSample, vUv).rgb);
  vec3 p = safe3(texture(uPrev, vUv).rgb);
  fragColor = vec4(mix(p, s, uWeight), 1.0);
}
`;

const downFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
uniform float uPrefilter;
uniform vec3 uCurve; // (threshold − knee, 2·knee, 0.25/knee)
uniform float uThreshold;

vec3 S(float x, float y) { return safe3(texture(uSrc, vUv + vec2(x, y) * uSrcTexel).rgb); }
vec3 karisAvg(vec3 a, vec3 b, vec3 c, vec3 d, out float w) {
  vec3 m = (a + b + c + d) * 0.25;
  w = 1.0 / (1.0 + luma(m));
  return m;
}
void main() {
  vec3 a = S(-2.0, -2.0); vec3 b = S(0.0, -2.0); vec3 c = S(2.0, -2.0);
  vec3 d = S(-1.0, -1.0); vec3 e = S(1.0, -1.0);
  vec3 f = S(-2.0, 0.0); vec3 g = S(0.0, 0.0); vec3 h = S(2.0, 0.0);
  vec3 i = S(-1.0, 1.0); vec3 j = S(1.0, 1.0);
  vec3 k = S(-2.0, 2.0); vec3 l = S(0.0, 2.0); vec3 m = S(2.0, 2.0);
  vec3 o;
  if (uPrefilter > 0.5) {
    // Karis 平均：明るい単一ピクセル（星・光子リングのスパイク）がちらつかないよう、グループごとに 1/(1+L) で重み付け
    float w0; float w1; float w2; float w3; float w4;
    vec3 g0 = karisAvg(d, e, i, j, w0);
    vec3 g1 = karisAvg(a, b, f, g, w1);
    vec3 g2 = karisAvg(b, c, g, h, w2);
    vec3 g3 = karisAvg(f, g, k, l, w3);
    vec3 g4 = karisAvg(g, h, l, m, w4);
    w0 *= 0.5; w1 *= 0.125; w2 *= 0.125; w3 *= 0.125; w4 *= 0.125;
    o = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    // ソフトニー閾値
    float br = maxc(o);
    float rq = clamp(br - uCurve.x, 0.0, uCurve.y);
    rq = uCurve.z * rq * rq;
    o *= max(rq, br - uThreshold) / max(br, 1e-5);
  } else {
    o = (d + e + i + j) * 0.125 + (a + c + k + m) * 0.03125 + (b + f + h + l) * 0.0625 + g * 0.125;
  }
  fragColor = vec4(max(o, vec3(0.0)), 1.0);
}
`;

const upFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uLower;
uniform sampler2D uCurrent;
uniform vec2 uLowerTexel;
uniform float uLowerWeight;
vec3 tent(sampler2D t, vec2 uv, vec2 tx) {
  vec3 s = texture(t, uv + vec2(-1.0, -1.0) * tx).rgb;
  s += texture(t, uv + vec2(0.0, -1.0) * tx).rgb * 2.0;
  s += texture(t, uv + vec2(1.0, -1.0) * tx).rgb;
  s += texture(t, uv + vec2(-1.0, 0.0) * tx).rgb * 2.0;
  s += texture(t, uv).rgb * 4.0;
  s += texture(t, uv + vec2(1.0, 0.0) * tx).rgb * 2.0;
  s += texture(t, uv + vec2(-1.0, 1.0) * tx).rgb;
  s += texture(t, uv + vec2(0.0, 1.0) * tx).rgb * 2.0;
  s += texture(t, uv + vec2(1.0, 1.0) * tx).rgb;
  return s / 16.0;
}
void main() {
  fragColor = vec4(texture(uCurrent, vUv).rgb + tent(uLower, vUv, uLowerTexel) * uLowerWeight, 1.0);
}
`;

// 自動露出（ADR 0027 V1、式は autoExposure.ts）：測光（64×64 に縮めて log2 L の重み付き和）
const meterFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uSrc;
uniform float uBase;
uniform float uDecodeLdr;
void main() {
  vec2 o = vec2(0.25 / ${AUTO_EXPOSURE.meterSize}.0);
  float acc = 0.0;
  float w = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 d = vec2(k == 1 || k == 3 ? 1.0 : -1.0, k >= 2 ? 1.0 : -1.0) * o;
    vec3 c = texture(uSrc, vUv + d).rgb;
    if (uDecodeLdr > 0.5) c = c / max(1.0 - c, vec3(1e-3));
    float L = luma(c) * uBase;
    if (L > ${AUTO_EXPOSURE.blackCutoff.toExponential()}) { acc += log2(L); w += 1.0; }
  }
  vec2 cv = vUv - 0.5;
  float cw = exp(-dot(cv, cv) * 4.0); // 中央重点
  fragColor = vec4(acc * cw, w * cw, 0.0, 1.0);
}
`;

// 順応（1×1）：測光の平均を前の値と一次遅れで混ぜる
const adaptFrag = /* glsl */ `
${GLSL_HEAD}
${GLSL_AUTO_EXPOSURE}
uniform sampler2D uMeter;
uniform sampler2D uPrev;
uniform float uDt;
uniform float uReset;
void main() {
  float s = 0.0;
  float w = 0.0;
  for (int y = 0; y < ${AUTO_EXPOSURE.meterSize}; y++) {
    for (int x = 0; x < ${AUTO_EXPOSURE.meterSize}; x++) {
      vec4 m = texelFetch(uMeter, ivec2(x, y), 0);
      s += m.r;
      w += m.g;
    }
  }
  float prev = uReset > 0.5 ? log2(AE_KEY) : texelFetch(uPrev, ivec2(0), 0).r;
  float meas = w > 1e-3 ? s / w : prev;
  float tau = meas > prev ? AE_TAU_UP : AE_TAU_DOWN;
  float a = uReset > 0.5 ? 1.0 : 1.0 - exp(-uDt / tau);
  fragColor = vec4(prev + (meas - prev) * a, 0.0, 0.0, 1.0);
}
`;

const compositeFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uBloomTexel;
uniform float uBloomStrength;
uniform float uExposure;
uniform float uAutoExposure;
uniform float uExposureEv;
uniform sampler2D uAdapt;
uniform float uVignette;
uniform float uDecodeLdr;
uniform float uFrame;
uniform int uBand;
// 望遠鏡（ADR 0046）：(入り, 視野の円の半径（画面の縦の半分 = 1）, 縦横比, 倒立像)
uniform vec4 uScope;

// ACES Filmic（S. Hill のフィット。GLSL の mat3 は列優先なので転置して記述）。src/render/post/postMath.ts と同一。
const mat3 ACES_IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 ACES_OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 rrtOdt(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 c) { return clamp(ACES_OUT * rrtOdt(ACES_IN * c), 0.0, 1.0); }

// Khronos PBR Neutral（科学モード。src/render/post/postMath.ts khronosPbrNeutral と同一式）。
// チャンネル同率の圧縮＋白への脱飽和のみ → 黒体放射の色相（チャンネルの大小関係）を保つ。
vec3 pbrNeutral(vec3 color) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

${GLSL_AUTO_EXPOSURE}

uniform int uToneMap; // 0: 映像 ACES Filmic, 1: 科学 Khronos PBR Neutral
vec3 toneMap(vec3 c) { return uToneMap == 1 ? clamp(pbrNeutral(max(c, vec3(0.0))), 0.0, 1.0) : aces(c); }

vec3 srgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// 観測波長の偽色ランプ（出力は sRGB 値）[APPROXIMATION]
vec3 ramp4(float t, vec3 c0, vec3 c1, vec3 c2, vec3 c3) {
  t = clamp(t, 0.0, 1.0) * 3.0;
  if (t < 1.0) return mix(c0, c1, t);
  if (t < 2.0) return mix(c1, c2, t - 1.0);
  return mix(c2, c3, t - 2.0);
}
vec3 falseColor(int band, float t) {
  if (band == 1) return ramp4(t, vec3(0.0), vec3(0.32, 0.0, 0.03), vec3(0.92, 0.10, 0.16), vec3(1.0, 0.80, 0.84));
  if (band == 2) return ramp4(t, vec3(0.0), vec3(0.14, 0.02, 0.38), vec3(0.52, 0.30, 1.0), vec3(0.92, 0.88, 1.0));
  if (band == 3) return ramp4(t, vec3(0.0), vec3(0.0, 0.06, 0.32), vec3(0.10, 0.70, 1.0), vec3(0.95, 1.0, 1.0));
  return ramp4(t, vec3(0.0), vec3(0.30, 0.02, 0.0), vec3(1.0, 0.45, 0.05), vec3(1.0, 0.95, 0.72));
}

vec3 tentBloom(vec2 uv) {
  vec2 tx = uBloomTexel;
  vec3 s = texture(uBloom, uv + vec2(-1.0, -1.0) * tx).rgb;
  s += texture(uBloom, uv + vec2(0.0, -1.0) * tx).rgb * 2.0;
  s += texture(uBloom, uv + vec2(1.0, -1.0) * tx).rgb;
  s += texture(uBloom, uv + vec2(-1.0, 0.0) * tx).rgb * 2.0;
  s += texture(uBloom, uv).rgb * 4.0;
  s += texture(uBloom, uv + vec2(1.0, 0.0) * tx).rgb * 2.0;
  s += texture(uBloom, uv + vec2(-1.0, 1.0) * tx).rgb;
  s += texture(uBloom, uv + vec2(0.0, 1.0) * tx).rgb * 2.0;
  s += texture(uBloom, uv + vec2(1.0, 1.0) * tx).rgb;
  return s / 16.0;
}

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  // 望遠鏡の倒立像（180° 回す）
  vec2 suv = uScope.x > 0.5 && uScope.w > 0.5 ? 1.0 - vUv : vUv;
  vec3 hdr = safe3(texture(uScene, suv).rgb);
  if (uDecodeLdr > 0.5) hdr = hdr / max(1.0 - hdr, vec3(1e-3));
  vec3 c = hdr;
  if (uBloomStrength > 0.0) c += tentBloom(suv) * uBloomStrength;
  float expo = uExposure;
  if (uAutoExposure > 0.5) expo *= aeFactor(texelFetch(uAdapt, ivec2(0), 0).r, uExposureEv);
  else expo *= exp2(uExposureEv);
  c *= expo;
  vec2 cv = vUv - 0.5;
  c *= mix(1.0, smoothstep(0.95, 0.15, length(cv * vec2(1.25, 1.0))), uVignette);
  // 接眼レンズの視野の円（外は視野絞りで黒）。縁は 2 画素ほどでぼかす
  if (uScope.x > 0.5) {
    float rr = length(cv * vec2(uScope.z, 1.0)) * 2.0;
    c *= 1.0 - smoothstep(uScope.y - 2.0 * uBloomTexel.y, uScope.y, rr);
  }
  vec3 o;
  if (uBand == 0) {
    o = srgb(toneMap(c));
  } else {
    float t = toneMap(vec3(luma(c))).g;
    o = falseColor(uBand, pow(t, 0.85));
  }
  // 三角分布ディザ（±1 LSB）でバンディングを除去
  float n = ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0)) + ign(gl_FragCoord.yx * 1.37 + 17.0 + 3.17 * mod(uFrame, 64.0)) - 1.0;
  o += n / 255.0;
  // 視野の外（表示の補助。本物の視野絞りの外は真っ黒だが、黒い夜空と境が見えないため）：
  // 外を暗い灰色にし、縁に細い明るい輪を引く。視野の中は変えない
  if (uScope.x > 0.5) {
    float rr = length(cv * vec2(uScope.z, 1.0)) * 2.0;
    float px = max(fwidth(rr), 1e-5);
    float outside = smoothstep(uScope.y, uScope.y + px, rr);
    float rim = smoothstep(uScope.y, uScope.y + px, rr) * (1.0 - smoothstep(uScope.y + 2.0 * px, uScope.y + 3.5 * px, rr));
    vec3 surround = vec3(0.085, 0.092, 0.11) + 0.025 * smoothstep(uScope.y + 3.0 * px, uScope.y + 60.0 * px, rr);
    o = mix(o, surround, outside);
    o += rim * vec3(0.16, 0.18, 0.22);
  }
  fragColor = vec4(o, 1.0);
}
`;

/** 望遠鏡の環の数・光条の片側のタップ数（ADR 0050） */
export const SCOPE_RINGS = 5;
export const SCOPE_SPIKE_TAPS = 24;

/** 望遠鏡の像の形（後処理に渡す値）。shiftPx は像の揺れ [px]、rings は明環（半径 [px]・エネルギー）、spikeW は光条の片側 1 タップの重み（線 2 本の縦横） */
export interface ScopePost {
  sigmaPx: number;
  radius: number;
  flip: boolean;
  shiftPx?: readonly [number, number];
  core?: number;
  rings?: readonly { rPx: number; energy: number }[];
  spikeStepPx?: number;
  spikeW?: readonly number[];
}

/**
 * 望遠鏡の星の像（ADR 0046）：回折とシーイングの像をガウス関数（σ [px]）で近似して 1 方向にぼかす（縦と横の 2 回）[APPROXIMATION]
 */
const scopeBlurFrag = /* glsl */ `
${GLSL_HEAD}
// 星の像の山（skyCatalogGpu の peak の上限 400 × PSF の補正）より十分大きく、3σ の切り口が見えない明るさ [APPROXIMATION]
const float SCOPE_IN_MAX = 4000.0;
uniform sampler2D uSrc;
uniform vec2 uStep;
uniform float uSigma;
uniform vec2 uShift;
void main() {
  float R = ceil(3.0 * uSigma);
  float k = -0.5 / (uSigma * uSigma);
  vec3 acc = vec3(0.0);
  float ws = 0.0;
  // 像の揺れ（ADR 0050）：uShift [uv] だけずらして読む
  vec2 uv = vUv - uShift;
  for (int i = -64; i <= 64; i++) {
    float x = float(i);
    if (abs(x) > R) continue;
    float w = exp(k * x * x);
    // NaN・無限大は読む所で除く：縦横に分けたぼかしは 1 画素の NaN を (2R+1)² の黒い長方形に、無限大を明るい四角に広げた
    // （ユーザーの指摘 2026-12-19：宇宙から口径 1000 mm で木星を見ると看板のような形）
    // 上限 SCOPE_IN_MAX：ぼかしは 3σ で切るので、極端に明るい点（半精度の上限 6×10⁴）は切り口が四角い光の縁になった
    acc += min(safe3(texture(uSrc, uv + x * uStep).rgb), vec3(SCOPE_IN_MAX)) * w;
    ws += w;
  }
  fragColor = vec4(acc / ws, 1.0);
}
`;

/**
 * 望遠鏡の像の環と光条（ADR 0050）：ぼかした像から、明環の半径の円周（16 方向）と光条の線（画面の縦横）に沿って集める。
 * 中心の山の重み uCore + 環のエネルギー + 光条の割合 = 1（光の量を保つ）。画素より細い環は中心の山に含める
 */
const scopeHaloFrag = /* glsl */ `
${GLSL_HEAD}
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uCore;
uniform vec4 uRings[${SCOPE_RINGS}];
uniform int uRingN;
uniform float uSpikeW[${SCOPE_SPIKE_TAPS}];
uniform int uSpikeN;
uniform float uSpikeStep;
void main() {
  vec3 acc = safe3(texture(uSrc, vUv).rgb) * uCore;
  for (int r = 0; r < ${SCOPE_RINGS}; r++) {
    if (r >= uRingN) break;
    vec4 R = uRings[r];
    vec3 s = vec3(0.0);
    for (int a = 0; a < 16; a++) {
      float th = (float(a) + 0.5 * float(r)) * 0.39269908;
      s += safe3(texture(uSrc, vUv + R.x * vec2(cos(th), sin(th)) * uTexel).rgb);
    }
    acc += s * (R.y / 16.0);
  }
  for (int j = 0; j < ${SCOPE_SPIKE_TAPS}; j++) {
    if (j >= uSpikeN) break;
    float t = float(j + 1) * uSpikeStep;
    vec3 s = safe3(texture(uSrc, vUv + vec2(t, 0.0) * uTexel).rgb) + safe3(texture(uSrc, vUv - vec2(t, 0.0) * uTexel).rgb)
           + safe3(texture(uSrc, vUv + vec2(0.0, t) * uTexel).rgb) + safe3(texture(uSrc, vUv - vec2(0.0, t) * uTexel).rgb);
    acc += s * uSpikeW[j];
  }
  // 足し合わせで半精度の上限を超えると無限大になる
  fragColor = vec4(safe3(acc), 1.0);
}
`;

function makeMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

export class HdrPostPipeline {
  /** float/half-float のカラーバッファに描画できるか */
  readonly supportsFloat: boolean;
  /** シーン（レイトレーサー）の描画先：RGBA16F, LinearFilter, depthBuffer あり */
  readonly sceneTarget: THREE.WebGLRenderTarget;

  exposure = 1;
  exposureEv = 0;
  bloomStrength = 0.6;
  bloomThreshold = 1.0;
  bloomKnee = 0.6;
  vignette = 0.3;
  band = 0;
  /** トーンマッピング（映像 ACES Filmic ／ 科学 Khronos PBR Neutral） */
  toneMapping: ToneMappingMode = 'cinematic';
  /**
   * 望遠鏡（ADR 0046）：星の像の σ [px]（回折とシーイング）、視野の円の半径（画面の縦の半分 = 1）、倒立像。null なら使わない。
   * ぼかしは float のバッファがあるときだけ
   */
  scope: ScopePost | null = null;
  private scopeTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private readonly scopeMat: THREE.ShaderMaterial;
  private readonly haloMat: THREE.ShaderMaterial;

  private readonly history: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly taaMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly accumMat: THREE.ShaderMaterial;
  private readonly meterMat: THREE.ShaderMaterial;
  private readonly adaptMat: THREE.ShaderMaterial;
  private meter: THREE.WebGLRenderTarget | null = null;
  private adapt: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private adaptRead = 0;
  /** 順応の値が有効か（自動露出を入れた直後・撮影の始めは測った値から始める） */
  private adaptValid = false;
  private lastAdaptMs = -1;
  /** 撮影モードの蓄積バッファ（ping-pong）。撮影開始時に遅延確保し、releaseOffline() で解放（リアルタイムのメモリを増やさない） */
  private accum: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private accumRead = 0;
  private readonly rtType: THREE.TextureDataType;
  private width = 0;
  private height = 0;
  private quality: PostQuality = POST_QUALITY.high;
  private jitterSeq: [number, number][] = haltonJitterSequence(16);
  private frameIndex = 0;
  private readIndex = 0;
  private historyValid = false;
  /** 反応マスク（ADR 0030）：true の間、シーンのアルファ a < 1 の画素は TAA の履歴を 1 − a だけ使わない（既定 false：アルファを見ない） */
  reactiveAlpha = false;
  /** 今フレームのジッタ（NDC 単位） */
  readonly jitterNdc = new THREE.Vector2();

  constructor(renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext();
    this.supportsFloat = gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;
    const type = this.supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.rtType = type;
    const rt = (depth: boolean) =>
      new THREE.WebGLRenderTarget(1, 1, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: depth,
        generateMipmaps: false,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
      });
    this.sceneTarget = rt(true);
    this.history = this.supportsFloat ? [rt(false), rt(false)] : null;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.taaMat = makeMaterial(taaFrag, {
      uCurrent: { value: null },
      uHistory: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uHistoryValid: { value: 0 },
      uAlpha: { value: 0.1 },
      uReactive: { value: 0 },
    });
    this.downMat = makeMaterial(downFrag, {
      uSrc: { value: null },
      uSrcTexel: { value: new THREE.Vector2() },
      uPrefilter: { value: 0 },
      uCurve: { value: new THREE.Vector3() },
      uThreshold: { value: 1 },
    });
    this.upMat = makeMaterial(upFrag, {
      uLower: { value: null },
      uCurrent: { value: null },
      uLowerTexel: { value: new THREE.Vector2() },
      uLowerWeight: { value: 1 },
    });
    this.compositeMat = makeMaterial(compositeFrag, {
      uScene: { value: null },
      uBloom: { value: null },
      uBloomTexel: { value: new THREE.Vector2() },
      uBloomStrength: { value: 0 },
      uExposure: { value: 1 },
      uAutoExposure: { value: 0 },
      uExposureEv: { value: 0 },
      uAdapt: { value: null },
      uVignette: { value: 0.3 },
      uDecodeLdr: { value: this.supportsFloat ? 0 : 1 },
      uFrame: { value: 0 },
      uBand: { value: 0 },
      uToneMap: { value: 0 },
      uScope: { value: new THREE.Vector4() },
    });
    this.scopeMat = makeMaterial(scopeBlurFrag, { uSrc: { value: null }, uStep: { value: new THREE.Vector2() }, uSigma: { value: 1 }, uShift: { value: new THREE.Vector2() } });
    this.haloMat = makeMaterial(scopeHaloFrag, {
      uSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uCore: { value: 1 },
      uRings: { value: Array.from({ length: SCOPE_RINGS }, () => new THREE.Vector4()) },
      uRingN: { value: 0 },
      uSpikeW: { value: new Array<number>(SCOPE_SPIKE_TAPS).fill(0) },
      uSpikeN: { value: 0 },
      uSpikeStep: { value: 1 },
    });
    this.meterMat = makeMaterial(meterFrag, { uSrc: { value: null }, uBase: { value: 1 }, uDecodeLdr: { value: 0 } });
    this.adaptMat = makeMaterial(adaptFrag, { uMeter: { value: null }, uPrev: { value: null }, uDt: { value: 0 }, uReset: { value: 1 } });
    if (this.supportsFloat) {
      const n = AUTO_EXPOSURE.meterSize;
      const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false } as const;
      this.meter = new THREE.WebGLRenderTarget(n, n, opts);
      this.adapt = [new THREE.WebGLRenderTarget(1, 1, opts), new THREE.WebGLRenderTarget(1, 1, opts)];
    }
    this.accumMat = makeMaterial(accumFrag, {
      uSample: { value: null },
      uPrev: { value: null },
      uWeight: { value: 1 },
    });
    this.quad = new THREE.Mesh(geometry, this.compositeMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** シーンを c/(1+c) で符号化する必要があるか（float バッファ非対応時） */
  get encodeLdr(): boolean {
    return !this.supportsFloat;
  }

  get taaEnabled(): boolean {
    return this.supportsFloat && this.quality.taa;
  }

  get bloomLevels(): number {
    return this.supportsFloat ? this.quality.bloomLevels : 0;
  }

  setQuality(q: QualityPreset): void {
    const next = POST_QUALITY[q];
    if (next === this.quality) return;
    this.quality = next;
    this.jitterSeq = haltonJitterSequence(next.jitterSamples);
    this.rebuildBloomChain();
    this.resetHistory();
  }

  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.sceneTarget.setSize(w, h);
    this.history?.forEach((t) => t.setSize(w, h));
    this.rebuildBloomChain();
    this.resetHistory();
  }

  resetHistory(): void {
    this.historyValid = false;
  }

  /** フレーム開始：今フレームのサブピクセルジッタ（NDC）を返す */
  beginFrame(): THREE.Vector2 {
    if (this.taaEnabled && this.width > 0) {
      const [jx, jy] = this.jitterSeq[this.frameIndex % this.jitterSeq.length];
      this.jitterNdc.set((2 * jx) / this.width, (2 * jy) / this.height);
    } else {
      this.jitterNdc.set(0, 0);
    }
    return this.jitterNdc;
  }

  get frame(): number {
    return this.frameIndex;
  }

  /** シーン描画後に呼ぶ。motionFactor ∈ [0,1]（カメラの動き。大きいほど履歴を弱める） */
  render(renderer: THREE.WebGLRenderer, motionFactor: number): void {
    let resolved: THREE.Texture = this.sceneTarget.texture;

    // 1) TAA
    if (this.taaEnabled && this.history) {
      const read = this.history[this.readIndex];
      const write = this.history[1 - this.readIndex];
      const u = this.taaMat.uniforms;
      u.uCurrent.value = this.sceneTarget.texture;
      u.uHistory.value = read.texture;
      (u.uTexel.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      u.uHistoryValid.value = this.historyValid ? 1 : 0;
      u.uAlpha.value = THREE.MathUtils.lerp(0.075, 0.55, THREE.MathUtils.clamp(motionFactor, 0, 1));
      u.uReactive.value = this.reactiveAlpha ? 1 : 0;
      this.pass(renderer, this.taaMat, write);
      this.readIndex = 1 - this.readIndex;
      this.historyValid = true;
      resolved = write.texture;
    }

    // 2) ブルーム → 3) 合成（画面へ）
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = this.lastAdaptMs < 0 ? 0 : Math.min(0.25, (now - this.lastAdaptMs) / 1000);
    this.lastAdaptMs = now;
    this.bloomAndComposite(renderer, resolved, null, this.frameIndex, POST_SETTINGS.autoExposure ? dt : -1);
    this.frameIndex++;
  }

  // ── 撮影モード（Milestone 1C, SPEC §9.1）：TAA を使わない決定的マルチサンプル蓄積 ──────────────

  /**
   * オフライン・フレームの開始。蓄積バッファ（sceneTarget と同じ形式・解像度：RGBA16F、非対応端末は RGBA8）を
   * 必要なら確保する。各サンプルは sceneTarget に描いてから accumulateSample(renderer, s) を呼ぶ。
   */
  beginOfflineFrame(): void {
    const w = this.width;
    const h = this.height;
    if (!this.accum || this.accum[0].width !== w || this.accum[0].height !== h) {
      this.accum?.forEach((t) => t.dispose());
      const make = () =>
        new THREE.WebGLRenderTarget(w, h, {
          type: this.rtType,
          format: THREE.RGBAFormat,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
          depthBuffer: false,
          generateMipmaps: false,
        });
      this.accum = [make(), make()];
    }
    this.accumRead = 0;
  }

  /** sceneTarget に描いたサンプル s（0 始まり）を重み 1/(s+1) で蓄積バッファへ平均（s = 0 は上書き） */
  accumulateSample(renderer: THREE.WebGLRenderer, s: number): void {
    if (!this.accum) throw new Error('beginOfflineFrame() has not been called');
    const read = this.accum[this.accumRead];
    const write = this.accum[1 - this.accumRead];
    const u = this.accumMat.uniforms;
    u.uSample.value = this.sceneTarget.texture;
    u.uPrev.value = read.texture;
    u.uWeight.value = onlineAverageWeight(s);
    this.pass(renderer, this.accumMat, write);
    this.accumRead = 1 - this.accumRead;
  }

  /**
   * 蓄積結果にブルーム（品質プリセットの段数、撮影時は Ultra で 5 段）→ 露出 → トーンマップ（映像 ACES / 科学 Neutral）
   * → 観測波長 LUT → sRGB → ディザを掛けて outTarget（RGBA8）へ描く。ディザのシードはフレーム番号（決定的）。
   */
  finishOfflineFrame(renderer: THREE.WebGLRenderer, outTarget: THREE.WebGLRenderTarget, frameIndex: number): void {
    if (!this.accum) throw new Error('beginOfflineFrame() has not been called');
    // 自動露出：撮影の刻みは 1/fps（決定的）。科学モードの撮影では固定（ADR 0027 §2.2）
    const auto = POST_SETTINGS.autoExposure && this.toneMapping !== 'scientific';
    if (frameIndex === 0) this.adaptValid = false;
    this.bloomAndComposite(renderer, this.accum[this.accumRead].texture, outTarget, frameIndex, auto ? 1 / Math.max(1, POST_SETTINGS.captureFps) : -1);
    renderer.setRenderTarget(null);
  }

  /** 撮影終了：蓄積バッファを解放し、TAA 履歴を捨てる（解像度が戻るため） */
  releaseOffline(): void {
    this.accum?.forEach((t) => t.dispose());
    this.accum = null;
    this.resetHistory();
  }

  private bloomAndComposite(
    renderer: THREE.WebGLRenderer,
    resolved: THREE.Texture,
    target: THREE.WebGLRenderTarget | null,
    ditherFrame: number,
    /** 自動露出の時間刻み [s]。負なら自動露出を使わない */
    adaptDt = -1,
  ): void {
    // 1') 自動露出の測光と順応（GPU だけ、読み戻しなし）
    const auto = adaptDt >= 0 && this.meter !== null && this.adapt !== null;
    if (auto) {
      const mu = this.meterMat.uniforms;
      mu.uSrc.value = resolved;
      mu.uBase.value = this.exposure;
      mu.uDecodeLdr.value = this.supportsFloat ? 0 : 1;
      this.pass(renderer, this.meterMat, this.meter);
      const au = this.adaptMat.uniforms;
      au.uMeter.value = this.meter!.texture;
      au.uPrev.value = this.adapt![this.adaptRead].texture;
      au.uDt.value = adaptDt;
      au.uReset.value = this.adaptValid ? 0 : 1;
      this.pass(renderer, this.adaptMat, this.adapt![1 - this.adaptRead]);
      this.adaptRead = 1 - this.adaptRead;
      this.adaptValid = true;
    } else {
      this.adaptValid = false;
    }

    // 1'') 望遠鏡の星の像のぼかし（縦・横の 2 回、σ は 21 px まで：3σ が 64 タップに収まる）
    const sc = this.scope;
    const shifted = !!sc?.shiftPx && (sc.shiftPx[0] !== 0 || sc.shiftPx[1] !== 0);
    const halo = !!sc && this.supportsFloat && ((sc.rings?.length ?? 0) > 0 || (sc.spikeW?.length ?? 0) > 0);
    if (sc && (sc.sigmaPx > 0.3 || shifted || halo) && this.supportsFloat) {
      if (!this.scopeTargets || this.scopeTargets[0].width !== this.width || this.scopeTargets[0].height !== this.height) {
        this.scopeTargets?.forEach((t) => t.dispose());
        const make = () =>
          new THREE.WebGLRenderTarget(this.width, this.height, {
            type: this.rtType,
            format: THREE.RGBAFormat,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: false,
            generateMipmaps: false,
            wrapS: THREE.ClampToEdgeWrapping,
            wrapT: THREE.ClampToEdgeWrapping,
          });
        this.scopeTargets = [make(), make()];
      }
      const su = this.scopeMat.uniforms;
      su.uSigma.value = Math.min(Math.max(sc.sigmaPx, 0.3), 21);
      su.uSrc.value = resolved;
      (su.uStep.value as THREE.Vector2).set(1 / this.width, 0);
      (su.uShift.value as THREE.Vector2).set((sc.shiftPx?.[0] ?? 0) / this.width, 0);
      this.pass(renderer, this.scopeMat, this.scopeTargets[0]);
      su.uSrc.value = this.scopeTargets[0].texture;
      (su.uStep.value as THREE.Vector2).set(0, 1 / this.height);
      (su.uShift.value as THREE.Vector2).set(0, (sc.shiftPx?.[1] ?? 0) / this.height);
      this.pass(renderer, this.scopeMat, this.scopeTargets[1]);
      resolved = this.scopeTargets[1].texture;
      if (halo) {
        const hu = this.haloMat.uniforms;
        hu.uSrc.value = resolved;
        (hu.uTexel.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
        hu.uCore.value = sc.core ?? 1;
        const rings = (sc.rings ?? []).slice(0, SCOPE_RINGS);
        rings.forEach((r, i) => (hu.uRings.value as THREE.Vector4[])[i].set(r.rPx, r.energy, 0, 0));
        hu.uRingN.value = rings.length;
        const sw = (sc.spikeW ?? []).slice(0, SCOPE_SPIKE_TAPS);
        const arr = hu.uSpikeW.value as number[];
        for (let i = 0; i < SCOPE_SPIKE_TAPS; i++) arr[i] = sw[i] ?? 0;
        hu.uSpikeN.value = sw.length;
        hu.uSpikeStep.value = sc.spikeStepPx ?? 1;
        this.pass(renderer, this.haloMat, this.scopeTargets[0]);
        resolved = this.scopeTargets[0].texture;
      }
    }

    // 2) ブルーム
    const totalEv = POST_SETTINGS.exposureEv + this.exposureEv;
    const evGain = 2 ** totalEv;
    const levels = this.bloomLevels;
    if (levels > 0 && this.down.length === levels) {
      const du = this.downMat.uniforms;
      const thr = this.bloomThreshold / evGain;
      const knee = Math.max(this.bloomKnee / evGain, 1e-4);
      (du.uCurve.value as THREE.Vector3).set(thr - knee, 2 * knee, 0.25 / knee);
      du.uThreshold.value = thr;
      let src: THREE.Texture = resolved;
      let srcW = this.width;
      let srcH = this.height;
      for (let i = 0; i < levels; i++) {
        du.uSrc.value = src;
        (du.uSrcTexel.value as THREE.Vector2).set(1 / srcW, 1 / srcH);
        du.uPrefilter.value = i === 0 ? 1 : 0;
        this.pass(renderer, this.downMat, this.down[i]);
        src = this.down[i].texture;
        srcW = this.down[i].width;
        srcH = this.down[i].height;
      }
      const uu = this.upMat.uniforms;
      for (let i = levels - 2; i >= 0; i--) {
        const lower = i === levels - 2 ? this.down[levels - 1] : this.up[i + 1];
        uu.uLower.value = lower.texture;
        uu.uCurrent.value = this.down[i].texture;
        (uu.uLowerTexel.value as THREE.Vector2).set(1 / lower.width, 1 / lower.height);
        uu.uLowerWeight.value = 1;
        this.pass(renderer, this.upMat, this.up[i]);
      }
    }

    // 3) 合成
    const cu = this.compositeMat.uniforms;
    cu.uScene.value = resolved;
    if (levels > 0 && this.down.length === levels) {
      const top = levels >= 2 ? this.up[0] : this.down[0];
      cu.uBloom.value = top.texture;
      (cu.uBloomTexel.value as THREE.Vector2).set(1 / top.width, 1 / top.height);
      cu.uBloomStrength.value = this.bloomStrength / levels;
    } else {
      cu.uBloom.value = this.sceneTarget.texture;
      cu.uBloomStrength.value = 0;
    }
    cu.uExposure.value = this.exposure;
    cu.uAutoExposure.value = auto ? 1 : 0;
    cu.uExposureEv.value = totalEv;
    cu.uAdapt.value = auto ? this.adapt![this.adaptRead].texture : null;
    cu.uVignette.value = this.vignette;
    cu.uBand.value = this.band;
    cu.uToneMap.value = TONE_MAPPING_INDEX[this.toneMapping];
    cu.uFrame.value = ditherFrame;
    (cu.uScope.value as THREE.Vector4).set(sc ? 1 : 0, sc ? sc.radius : 1, this.width / Math.max(this.height, 1), sc?.flip ? 1 : 0);
    this.pass(renderer, this.compositeMat, target);
  }

  dispose(): void {
    this.sceneTarget.dispose();
    this.history?.forEach((t) => t.dispose());
    this.accum?.forEach((t) => t.dispose());
    this.accum = null;
    this.scopeTargets?.forEach((t) => t.dispose());
    this.scopeMat.dispose();
    this.haloMat.dispose();
    for (const t of [...this.down, ...this.up]) t.dispose();
    this.quad.geometry.dispose();
    this.meter?.dispose();
    this.adapt?.forEach((t) => t.dispose());
    for (const m of [this.taaMat, this.downMat, this.upMat, this.compositeMat, this.accumMat, this.meterMat, this.adaptMat]) m.dispose();
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  private rebuildBloomChain(): void {
    for (const t of [...this.down, ...this.up]) t.dispose();
    this.down = [];
    this.up = [];
    if (!this.supportsFloat || this.width === 0) return;
    let w = this.width;
    let h = this.height;
    for (let i = 0; i < this.quality.bloomLevels; i++) {
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
      const make = () =>
        new THREE.WebGLRenderTarget(w, h, {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          generateMipmaps: false,
        });
      this.down.push(make());
      this.up.push(make());
    }
  }
}
