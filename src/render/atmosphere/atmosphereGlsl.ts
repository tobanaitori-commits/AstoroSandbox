/**
 * 惑星の大気の散乱の GLSL（ADR 0027 V3）。式と係数は src/physics/atmosphereScattering.ts と同じ。
 *
 * 長さの単位は惑星の半径 = 1、惑星の中心が原点。RGB は代表波長 (680, 550, 440) nm。太陽の放射照度は呼ぶ側で掛ける。
 * 第 2 段（Hillaire 2020）：視線に沿って標本をとり、各標本で
 *   単散乱 = 太陽への透過率（表 uAtTrans）× 位相 × 散乱係数、多重散乱 = Ψ_ms（表 uAtMs）× 散乱係数
 * を足す [APPROXIMATION]。地表の拡散光は天空照度の表 uAtIrr。表は src/physics/atmosphereLuts.ts（CPU で前計算）、
 * テクスチャは atmosphereTextures.ts の atmosphereUniforms(a) を material の uniforms に入れる。
 */
import { IRR_LUT_W, MS_LUT_SIZE, TRANS_LUT_H, TRANS_LUT_W } from '../../physics/atmosphereLuts';
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import type { QualityPreset } from '../../core/types';

/** 視線に沿った標本の数（品質ごと。撮影は offline） */
export const ATMOSPHERE_STEPS: Record<QualityPreset | 'offline', number> = { low: 8, medium: 12, high: 16, ultra: 24, offline: 32 };

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : x.toPrecision(8));
const v3 = (a: readonly number[], s: number) => `vec3(${a.map((x) => f(x * s)).join(', ')})`;

/** prefix 付きの関数群（at_scatter / at_sunTransmittance など）を返す */
export function atmosphereGlsl(a: AtmosphereParams): string {
  const R = a.planetRadiusM;
  return /* glsl */ `
const float AT_TOP = ${f(1 + a.topM / R)};
const vec3 AT_BR = ${v3(a.rayleighScatteringPerM, R)};
const float AT_HR = ${f(a.rayleighScaleHeightM / R)};
const float AT_BM_S = ${f(a.mieScatteringPerM * R)};
const float AT_BM_E = ${f(a.mieExtinctionPerM * R)};
const float AT_HM = ${f(a.mieScaleHeightM / R)};
const float AT_G = ${f(a.mieG)};
const vec3 AT_BO = ${v3(a.ozoneAbsorptionPerM, R)};
const float AT_OC = ${f(a.ozoneCenterM / R)};
const float AT_OW = ${f(a.ozoneHalfWidthM / R)};
const vec3 AT_BMA = ${v3(a.mieAbsorptionPerM ?? [0, 0, 0], R)};
const float AT_H = ${f(Math.sqrt((1 + a.topM / R) ** 2 - 1))};
const float AT_PI = 3.14159265;
uniform highp sampler2D uAtTrans;
uniform highp sampler2D uAtMs;
uniform highp sampler2D uAtIrr;

// 原点中心・半径 rad の球と光線の交点 (t0, t1)。当たらなければ t0 > t1
vec2 at_sphere(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - rad * rad;
  float d = b * b - c;
  if (d < 0.0) return vec2(1.0, -1.0);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
}

// 高さ h での (レイリー, ミー, オゾン) の相対密度
vec3 at_density(float h) {
  return vec3(exp(-h / AT_HR), exp(-h / AT_HM), max(0.0, 1.0 - abs(h - AT_OC) / AT_OW));
}

vec3 at_extinction(vec3 d) {
  return AT_BR * d.x + (vec3(AT_BM_E) + AT_BMA) * d.y + AT_BO * d.z;
}

// 透過率の表（Bruneton 2017 の座標）：半径 r・天頂角の余弦 μ から大気の上端まで
vec3 at_transLut(float r, float mu) {
  r = clamp(r, 1.0, AT_TOP);
  float rho = sqrt(max(r * r - 1.0, 0.0));
  float d = max(0.0, -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + AT_TOP * AT_TOP, 0.0)));
  float dMin = AT_TOP - r;
  float dMax = rho + AT_H;
  float xm = dMax > dMin ? (d - dMin) / (dMax - dMin) : 0.0;
  vec2 x = clamp(vec2(xm, rho / AT_H), 0.0, 1.0);
  vec2 uv = (0.5 + x * vec2(${f(TRANS_LUT_W - 1)}, ${f(TRANS_LUT_H - 1)})) / vec2(${f(TRANS_LUT_W)}, ${f(TRANS_LUT_H)});
  return texture(uAtTrans, uv).rgb;
}

// 太陽の円盤の見かけの半径 [rad]（0 なら 1 au から見た太陽 0.00465）。呼ぶ側が uniform で渡す
uniform float uAtSunRadius;

// 半径 r の点から、天頂角の余弦 μ の向きの太陽の円盤のうち地平線より上に出ている割合（線形の近似）[APPROXIMATION]
float at_sunVisible(float r, float mu) {
  float a = uAtSunRadius > 0.0 ? uAtSunRadius : 0.00465;
  float muH = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  float delta = asin(clamp(mu, -1.0, 1.0)) - asin(muH);
  return clamp(0.5 + 0.5 * delta / a, 0.0, 1.0);
}

// 点 p から太陽への透過率（惑星に遮られた円盤の部分を除く）
vec3 at_sunTransmittance(vec3 p, vec3 sunDir) {
  float r = max(length(p), 1.0);
  float mu = dot(p, sunDir) / length(p);
  float vis = at_sunVisible(r, mu);
  if (vis <= 0.0) return vec3(0.0);
  if (r > AT_TOP) {
    // 大気の外：大気に入る点から
    vec2 tt = at_sphere(p, sunDir, AT_TOP);
    if (tt.x > tt.y || tt.y <= 0.0) return vec3(vis);
    p += sunDir * max(tt.x, 0.0);
    r = length(p);
    mu = dot(p, sunDir) / r;
  }
  // 円盤の一部が沈みかけているときは、見えている部分の透過率を地平線のすぐ上の値で代表させる
  float muH = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  return at_transLut(r, max(mu, muH + 1e-3)) * vis;
}

// 多重散乱 Ψ_ms（高さの比 (r − 1)/(上端 − 1)・太陽の天頂角の余弦）
vec3 at_ms(float r, float muS) {
  vec2 x = clamp(vec2(0.5 * muS + 0.5, (r - 1.0) / (AT_TOP - 1.0)), 0.0, 1.0);
  return texture(uAtMs, (0.5 + x * ${f(MS_LUT_SIZE - 1)}) / ${f(MS_LUT_SIZE)}).rgb;
}

// 地表の水平面が受ける空の光（太陽の放射照度 1）
vec3 at_skyIrradiance(float muS) {
  float x = clamp(0.5 * muS + 0.5, 0.0, 1.0);
  return texture(uAtIrr, vec2((0.5 + x * ${f(IRR_LUT_W - 1)}) / ${f(IRR_LUT_W)}, 0.5)).rgb;
}

float at_rayleighPhase(float mu) { return 0.0596831 * (1.0 + mu * mu); }
float at_miePhase(float mu) {
  float g2 = AT_G * AT_G;
  return 0.1193662 * (1.0 - g2) * (1.0 + mu * mu) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * AT_G * mu, 1.5));
}

// 光線 ro + t rd の [tA, tB] での散乱の放射輝度（単散乱 + 多重散乱、太陽の放射照度 1）と透過率。
// warp：標本の寄せ方（0 一様、1 区間の終わり＝地面側、2 区間の始め＝地面から見上げるとき。ミーの層が薄いため）
vec3 at_scatter(vec3 ro, vec3 rd, float tA, float tB, vec3 sunDir, int n, int warp, out vec3 trans) {
  trans = vec3(1.0);
  if (tB <= tA) return vec3(0.0);
  float mu = dot(rd, sunDir);
  float pR = at_rayleighPhase(mu);
  float pM = at_miePhase(mu);
  vec3 sum = vec3(0.0);
  vec3 od = vec3(0.0);
  float tPrev = tA;
  for (int i = 0; i < 64; i++) {
    if (i >= n) break;
    float u = (float(i) + 1.0) / float(n);
    float w = warp == 1 ? 1.0 - (1.0 - u) * (1.0 - u) : warp == 2 ? u * u : u;
    float t = mix(tA, tB, w);
    float dt = t - tPrev;
    float tm = 0.5 * (t + tPrev);
    tPrev = t;
    vec3 p = ro + rd * tm;
    float r = length(p);
    vec3 d = at_density(max(r - 1.0, 0.0));
    vec3 ext = at_extinction(d) * dt;
    vec3 tView = exp(-(od + 0.5 * ext));
    vec3 tSun = at_sunTransmittance(p, sunDir);
    vec3 scat = AT_BR * d.x + vec3(AT_BM_S * d.y);
    sum += tView * (tSun * (AT_BR * d.x * pR + vec3(AT_BM_S * d.y * pM)) + at_ms(r, dot(p, sunDir) / r) * scat) * dt;
    od += ext;
  }
  trans = exp(-od);
  return sum;
}
`;
}
