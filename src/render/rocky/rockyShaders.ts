/**
 * sandbox の岩石惑星の近接描画（ADR 0027 V4）の GLSL ES 3.00（THREE.GLSL3）。
 *
 * 座標系・単位系：惑星の中心が原点、長さは惑星の半径 = 1、自転軸 +y。経度 φ は x = sin φ, z = cos φ。
 * uTime は表示時間 [s]、温度は K。出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化）。
 * 可視光以外の帯域は無彩色の強度を出力し、色は HdrPostPipeline の偽色ランプが付ける。
 *
 * 気候の区分（src/physics/planetClimate.ts）ごとに表面と大気を変える：
 *   airless   ：クレーターの地形（解析的な勾配の法線）、ロンメル–ゼーリガーの反射と衝効果（Hapke 1981 の B₀ = 1, h = 0.06）[APPROXIMATION]
 *   thin      ：火星型。錆びた地表と極冠、火星の大気（塵が青を吸う）[APPROXIMATION / 模様は ILLUSTRATIVE]
 *   temperate ：地球型。海・大陸・雲・サングリント（Cox & Munk 1954）、地球の大気
 *   icy       ：凍った惑星（全球凍結）。地球の大気
 *   runaway   ：金星型。雲頂（高度 70 km）を地面として、上層のもやの散乱。紫外線では未知の吸収体の筋
 * 共通：
 *   - 溶岩：直下点の温度 T_ss から各点の T = T_ss μ₀^(1/4)。岩の固相線（1400 K）を超えた所が溶ける [APPROXIMATION]。
 *     熱放射は反射光と同じ単位で B_λ(T) / (希釈係数 × B_λ(T⋆))（代表波長 680, 550, 440 nm のプランクの比）[ESTABLISHED]
 *   - 光源の色：恒星の有効温度の黒体の色（太陽 5772 K で白）[APPROXIMATION]
 *   - 地形・海陸・雲の模様：fBm の演出 [ILLUSTRATIVE]。惑星ごとに uSeed でずらす
 */
import { SKY_BODY_MAX } from '../sandbox/skyBodies';
import { GLSL_EARTH } from './earthTexture';
import { GLSL_MOON } from './moonTexture';
import { GLSL_PLANET_MAPS } from './planetMapTexture';
import { RING_TAU } from '../compact/compactShaders';
import { GLSL_CLOUD_AMOUNT } from './cloudAmount';
import { GLSL_CLOUD_WEATHER } from './cloudWeather';
import { AURORA_SPACE_GAIN, AURORA_STEPS_SPACE, GLSL_AURORA } from './auroraGlsl';
import { EARTH_ATMOSPHERE, MARS_ATMOSPHERE, VENUS_CLOUD_TOP_ATMOSPHERE, type AtmosphereParams } from '../../physics/atmosphereScattering';
import type { PlanetRegime } from '../../physics/planetClimate';
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_ECLIPSE, MAX_OCCLUDERS, atmosphereGlsl } from '../atmosphere/atmosphereGlsl';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';
import { METEOR_MAX } from '../sandbox/meteorView';
import { STAR_MAG_GAMMA, STAR_P0 } from '../../physics/starCatalog';
import { AUREOLE_K, SHADOW_ENLARGEMENT, UMBRA_CENTER_LIGHT, UMBRA_EDGE_GAIN } from '../../physics/eclipse';

/** 区分ごとの大気（airless は大気なし） */
export const REGIME_ATMOSPHERE: Record<PlanetRegime, AtmosphereParams | null> = {
  airless: null,
  thin: MARS_ATMOSPHERE,
  temperate: EARTH_ATMOSPHERE,
  icy: EARTH_ATMOSPHERE,
  runaway: VENUS_CLOUD_TOP_ATMOSPHERE,
};

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
uniform float uEncodeLdr;
uniform int uBand;
uniform vec3 uSunDir;
uniform float uSpin;
uniform float uNucleus;
uniform vec3 uSeed;
uniform int uAtmoSteps;
// 直下点の温度 [K]・恒星の有効温度 [K]・希釈係数（放射照度 / σT⋆⁴）
uniform float uTss;
uniform float uStarT;
uniform float uDilution;
// 恒星の円盤の見かけの半径 [rad]（昼夜の境のぼかし。大気のある区分は atmosphereGlsl の uAtSunRadius と同じ値）
uniform float uSunRadius;
layout(location = 0) out highp vec4 fragColor;

// 太陽の放射照度（表示の単位。comet-showcase の地球と同じ値）
const float SUN_E = 1.8;

vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

// gains：(Hα, 紫外線, X 線, 赤外線) での輝度の割合
vec4 rockyOutput(vec3 c, vec4 gains, float a) {
  c = max(c, vec3(0.0));
  if (uBand != 0 && uBand != 4) {
    float g = uBand == 1 ? gains.x : uBand == 2 ? gains.y : gains.z;
    c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * g);
  }
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}

// 恒星の光の色（太陽で白、輝度 1）
vec3 starColor() {
  return p1BlackbodyChroma(uStarT) / p1BlackbodyChroma(5772.0);
}

// 熱放射を反射光と同じ単位で：B_λ(T) / (希釈係数 × B_λ(T⋆))、λ = (680, 550, 440) nm（c₂ = 0.014388 m·K）
vec3 thermalGlow(float T) {
  if (T < 600.0 || uDilution <= 0.0) return vec3(0.0);
  const vec3 TH = vec3(21159.0, 26160.0, 32700.0);
  return vec3(p1PlanckRatio(TH.r, T, uStarT), p1PlanckRatio(TH.g, T, uStarT), p1PlanckRatio(TH.b, T, uStarT)) / uDilution;
}

// 昼側の各点の温度（熱の再配分なし）
float localTemp(float mu0) {
  return uTss * pow(max(mu0, 0.0), 0.25);
}

// 赤外線の帯域：熱放射 σT⁴ を 300 K の黒体で割った強度（夜側は一様な残りの温度）[ILLUSTRATIVE の規格化]
float infrared(float T) {
  float t = T / 300.0;
  return 0.35 * t * t * t * t;
}

// クレーターの地形：3 次元の格子ごとに 1 個（半径は乱数）。amp は 深さ / 半径（単純クレーターの深さ / 直径 ≈ 0.2 なので約 0.4、Pike 1977）。
// 高さ h と傾き grad（単位球の面での）を足し込む
void craterField(vec3 q, float k, float amp, inout float h, inout vec3 grad, inout float fresh) {
  vec3 p = q * k;
  vec3 c0 = floor(p);
  for (int i = 0; i < 27; i++) {
    vec3 cell = c0 + vec3(float(i % 3) - 1.0, float((i / 3) % 3) - 1.0, float(i / 9) - 1.0);
    float r1 = p1Hash13(cell + uSeed);
    if (r1 < 0.35) continue;
    vec3 c = cell + vec3(p1Hash13(cell + 1.7), p1Hash13(cell + 3.1), p1Hash13(cell + 5.3));
    float rc = 0.12 + 0.38 * pow(p1Hash13(cell + 7.9), 2.0);
    vec3 d = p - c;
    float r = length(d);
    float x = r / rc;
    if (x > 2.2) continue;
    float D = amp * rc;
    // ボウル（x < 1）と、縁の盛り上がり
    float rim = 0.28 * D * exp(-(x - 1.0) * (x - 1.0) / 0.03);
    float dh = (x < 1.0 ? D * (x * x - 1.0) : 0.0) + rim;
    float dhdx = (x < 1.0 ? 2.0 * D * x : 0.0) - rim * 2.0 * (x - 1.0) / 0.03;
    h += dh;
    grad += dhdx / (rc * max(r, 1e-5)) * d;
    // 新しいクレーター（乱数）は明るい放出物
    float age = p1Hash13(cell + 11.3);
    fresh += step(0.9, age) * exp(-x * x * 0.8);
  }
}

// 地形の勾配で法線を傾ける（勾配の接線成分だけ）
vec3 bumpNormal(vec3 n, vec3 grad, float s) {
  vec3 gt = grad - n * dot(grad, n);
  return normalize(n - s * gt);
}
`;

/** 大気のある区分：地表の照度（直射 + 天空照度の表）と、視線の大気遠近法（ADR 0027 V3 第 2 段） */
const ATMO_HELPERS = /* glsl */ `
vec3 groundIllum(vec3 n, vec3 nb, vec3 sunDir) {
  vec3 sunAt = at_sunTransmittance(n * 1.00002, sunDir);
  return sunAt * max(dot(nb, sunDir), 0.0) + at_skyIrradiance(dot(n, sunDir)) * at_skyVis(n * 1.00002, sunDir);
}
// 地表の放射輝度は albedo·E·SUN_E（1/π を SUN_E に含めた単位）なので、空の放射輝度 L は π·SUN_E を掛ける。
// 地表に立つときのシェーダー（AERIAL_DEFERRED）は、main が空の散乱と同じ 1 回の at_scatter でまとめて掛ける（ADR 0053：
// Windows の FXC は呼ぶ場所ごとに積分を複製して、コンパイルが何分もかかった）
#ifdef AERIAL_DEFERRED
vec3 aerial(vec3 col, vec3 worldPos, vec3 V) { return col; }
#else
vec3 aerial(vec3 col, vec3 worldPos, vec3 V) {
  vec2 at = at_sphere(cameraPosition, -V, AT_TOP);
  float tSurf = length(worldPos - cameraPosition);
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, -V, max(at.x, 0.0), tSurf, uSunDir, uAtmoSteps, 1, tv);
  return col * tv + ins * SUN_E * AT_PI * starColor();
}
#endif
`;

function surface(regime: PlanetRegime): string {
  switch (regime) {
    case 'airless':
      return /* glsl */ `
  float h = 0.0;
  vec3 grad = vec3(0.0);
  float fresh = 0.0;
  craterField(q, 6.0, 0.3, h, grad, fresh);
  craterField(q, 19.0, 0.35, h, grad, fresh);
  craterField(q, 61.0, 0.4, h, grad, fresh);
  vec3 nb = bumpNormal(n, grad, 1.0);
  // 海（玄武岩の低地）は暗い：月の海 0.07、高地 0.15（Hapke の目安）
  float mare = smoothstep(0.5, 0.58, p1FbmRot(q * 0.35 + uSeed, 5));
  float base = mix(0.15, 0.07, mare) * (0.85 + 0.3 * p1FbmRot(q * 3.0 + uSeed, 3));
  vec3 albedo = vec3(base) * vec3(1.03, 1.0, 0.95) + vec3(0.12) * min(fresh, 1.0);
  // 月（ADR 0041）：USGS の反射率（Clementine 750 nm）と地形（LOLA の傾き）。細かいクレーターは模様のまま重ねる（地図の 1 画素 約 2.7〜4.7 km より小さい所）
  // 月の地形の影（ADR 0043）：明暗の境の近くで縁の長い影、夜の側でも高い峰だけ照らされる。-1 なら球の明暗の境
  float moonVis = -1.0;
  if (uMoon * uMoonOn > 0.5) {
    vec4 ms = moonSample(q, -1.0);
    moonVis = moonShadow(q, rotY(uSunDir, -uSpin), moonLodQ(q), max(uSunRadius, 1e-4));
    float h2 = 0.0;
    vec3 g2 = vec3(0.0);
    float f2 = 0.0;
    craterField(q, 61.0, 0.25, h2, g2, f2);
    craterField(q, 190.0, 0.3, h2, g2, f2);
    nb = bumpNormal(rotY(ms.yzw, uSpin), rotY(g2, uSpin), 1.0);
    albedo = vec3(ms.x) * vec3(1.03, 1.0, 0.95) * (0.92 + 0.16 * p1FbmRot(q * 400.0 + uSeed, 2));
  }
  // 彗星の核（ADR 0037）：幾何アルベド 0.04〜0.06（67P は 0.065、Ciarniello et al. 2015）で、わずかに赤い [APPROXIMATION]
  if (uNucleus > 0.5) albedo = vec3(base * 0.4) * vec3(1.08, 1.0, 0.9) + vec3(0.03) * min(fresh, 1.0);
  float mu0b = max(dot(nb, uSunDir), 0.0);
  float mu0 = dot(n, uSunDir);
  float muv = max(dot(nb, V), 0.0);
  // ロンメル–ゼーリガー（周縁減光がほとんどない）と衝効果
  float alpha = acos(clamp(dot(uSunDir, V), -1.0, 1.0));
  float B = 1.0 / (1.0 + tan(0.5 * alpha) / 0.06);
  vec3 col = albedo * SUN_E * starColor() * 2.0 * mu0b / max(mu0b + muv, 1e-3) * (1.0 + B) / 1.1 * (moonVis >= 0.0 ? moonVis : clamp(0.5 + 0.5 * asin(clamp(mu0, -1.0, 1.0)) / max(uSunRadius, 1e-4), 0.0, 1.0));
  float T = localTemp(mu0b);
  vec4 gains = vec4(0.4, 0.55, 0.0, 1.0);
`;
    case 'thin':
      return /* glsl */ `
  float h = 0.0;
  vec3 grad = vec3(0.0);
  float fresh = 0.0;
  // 風化で浅くなったクレーター
  craterField(q, 8.0, 0.12, h, grad, fresh);
  craterField(q, 27.0, 0.15, h, grad, fresh);
  fresh = 0.0;
  vec3 nb = bumpNormal(n, grad, 1.0);
  // 明るい地域（塵に覆われた台地）と暗い地域（玄武岩の砂）：火星のアルベド 0.15〜0.3
  float dark = smoothstep(0.47, 0.62, p1FbmRot(q * 0.45 + uSeed, 6));
  vec3 albedo = mix(vec3(0.36, 0.2, 0.11), vec3(0.15, 0.11, 0.08), dark) * (0.85 + 0.3 * p1FbmRot(q * 4.0 + uSeed, 3));
  // 極冠（CO₂ と水の氷）
  float cap = smoothstep(0.88, 0.92, abs(n.y) + 0.06 * (p1FbmRot(q * 2.0 + uSeed, 4) - 0.5));
  albedo = mix(albedo, vec3(0.78, 0.76, 0.74), cap);
  // 火星（ADR 0050）：USGS Viking MDIM 2.1 のカラー（極冠も地図のまま）。細かい起伏は作ったクレーターのまま
  if (uPlanetMap > 0.5 && uPlanetMapsOn.x > 0.5) albedo = pmMars(q, -1.0);
  vec3 col = albedo * groundIllum(n, nb, uSunDir) * SUN_E * starColor();
  col = aerial(col, vWorld, V);
  float T = localTemp(max(dot(nb, uSunDir), 0.0));
  vec4 gains = vec4(0.5, 0.35, 0.0, 1.0);
`;
    case 'temperate':
    case 'icy':
      return /* glsl */ `
  float hgt = p1FbmRot(q * 0.23 + uSeed, 6) + 0.12 * (p1FbmRot(q * 1.7 + uSeed, 4) - 0.5);
  float elev = hgt - 0.52;
  float land = smoothstep(-0.003, 0.003, elev);
  float lat = abs(n.y);
  float moist = p1FbmRot(q * 0.7 + uSeed.zxy, 4);
  vec3 ground = mix(vec3(0.20, 0.14, 0.07), vec3(0.035, 0.09, 0.03), smoothstep(0.42, 0.56, moist));
  ground = mix(ground, vec3(0.32, 0.23, 0.11), smoothstep(0.18, 0.34, lat) * (1.0 - smoothstep(0.42, 0.58, lat)) * (1.0 - smoothstep(0.46, 0.56, moist)));
  ground = mix(ground, vec3(0.13, 0.10, 0.08), smoothstep(0.05, 0.14, elev));
  vec3 ocean = mix(vec3(0.012, 0.075, 0.13), vec3(0.004, 0.018, 0.065), smoothstep(0.0, 0.07, -elev));
  vec3 albedo = mix(ocean, ground, land);
  ${
    regime === 'temperate'
      ? `// 地球（isEarthLike）：実際の地表の画像。海は水の色（反射率 1〜4%）、青さの多くは大気のレイリー散乱（aerial）で出る
  if (uEarth * uEarthOn > 0.5) {
    vec4 es = earthSample(q);
    land = 1.0 - es.a;
    albedo = mix(es.rgb * 0.85, vec3(0.008, 0.02, 0.042), es.a);
  }`
      : ''
  }
  ${
    regime === 'icy'
      ? `// 全球凍結：海は氷（青白い氷河の氷と雪）、陸の一部だけ岩が出る
  float snow = smoothstep(0.35, 0.65, p1FbmRot(q * 2.3 + uSeed, 4));
  vec3 iceCol = mix(vec3(0.55, 0.66, 0.78), vec3(0.86, 0.88, 0.92), snow);
  albedo = mix(iceCol, mix(ground * 0.8, iceCol, 0.6 + 0.4 * snow), land);
  float water = 0.0;`
      : `float ice = smoothstep(0.86, 0.91, lat + 0.25 * (p1FbmRot(q * 1.3 + uSeed, 4) - 0.5));
  albedo = mix(albedo, vec3(0.75, 0.80, 0.86), ice);
  // 海氷：海の上だけ（画像の陸の氷（南極・グリーンランド）はそのまま）
  if (uEarth * uEarthOn > 0.5) ice *= 1.0 - land;
  float water = (1.0 - land) * (1.0 - ice);`
  }
  vec3 cwq;
  float cloudT = cloudCoverW(n, cwq) * (1.0 - gSurfaceView);
  float veil = gSurfaceView > 0.5 ? 0.0 : cloudVeil(n, cwq);
  float cloud = 1.0 - (1.0 - cloudT) * (1.0 - veil);
  vec3 nb = n;
  vec3 illum = groundIllum(n, n, uSunDir) * SUN_E * starColor();
  // 雲の影：地表から太陽へ向かう光線が雲の層（高さ CLOUD_H）を通る点の雲の量 [APPROXIMATION]
  float mu0s = dot(n, uSunDir);
  float shadow = mu0s > 0.0 ? cloudCover(normalize(n + uSunDir * (CLOUD_H / max(mu0s, 0.08)))) : 0.0;
  vec3 col = albedo * illum * (1.0 - 0.75 * shadow * (1.0 - cloud));
  // 海面の鏡面反射（Cox & Munk 1954、風速 7 m/s）[APPROXIMATION]
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(n, H), 1e-4);
  float s2 = 0.003 + 0.00512 * 7.0;
  float tan2 = (1.0 - nh * nh) / (nh * nh);
  float slope = exp(-tan2 / s2) / (3.14159265 * s2 * nh * nh * nh * nh);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float glint = slope * fres / (4.0 * max(mu, 0.05)) * max(dot(n, uSunDir), 0.0);
  col += at_sunTransmittance(n * 1.00002, uSunDir) * SUN_E * starColor() * glint * water;
  // 雲頂のむら：厚い雲（アルベド約 0.8）と薄い雲・切れ目（下が透ける）[ILLUSTRATIVE の模様]
  float ctex = p1FbmRot(rotY(n, -(uSpin * 1.04 + 0.002 * uTime)) * 7.0 + uSeed.yzx, 4);
  // 雲頂の擬似法線：雲頂の高さ h（厚い雲の量 × むら、最大で約 2 CLOUD_H）の接平面の勾配を画面の微分から解き、太陽の当たり方を変える。
  // 明暗の境の近くで雲の太陽側が照らされ（大気を斜めに通った赤い光）、反対側が影になる [APPROXIMATION]
  float hC = cloudT * (0.55 + 0.45 * ctex) * 2.0 * CLOUD_H;
  vec3 gH = cwTangentGradient(dFdx(n), dFdy(n), dFdx(hC), dFdy(hC));
  float gl = length(gH);
  gH *= gl > 0.6 ? 0.6 / gl : 1.0;
  vec3 nC = normalize(n - gH);
  vec3 illumC = groundIllum(n, nC, uSunDir) * SUN_E * starColor();
  // 厚い雲（不透明度 0.8〜1）、その上に巻雲のベール（0.3 まで、下が透ける）
  col = mix(col, vec3(0.8) * illumC * (0.82 + 0.3 * ctex) + 0.002, cloudT * mix(0.8, 1.0, smoothstep(0.35, 0.65, ctex)));
  col = mix(col, vec3(0.85) * illum + 0.002, veil);
  ${regime === 'temperate' ? `// 夜の街の明かり（Black Marble、ADR 0041）：雲が光を散らして弱める（厚い雲で約 15% が抜ける）[APPROXIMATION]。
  // 地表に立つときは足もとの地面には出さない（町の明かりは風景「町」が描く）
  if (uEarth * uEarthOn > 0.5 && gSurfaceView < 0.5) col += cityNightDisplay(earthLights(q, -1.0) * SUN_E * (1.0 - 0.85 * cloud), mu0s);` : ''}
  col = aerial(col, vWorld, V);
  float T = ${regime === 'icy' ? '230.0' : '288.0'} - 40.0 * lat * lat - 25.0 * cloud;
  vec4 gains = vec4(0.5, 0.55, 0.0, 1.0);
`;
    case 'runaway':
      return /* glsl */ `
  // 雲頂（硫酸の雲、アルベド約 0.75）。可視ではほとんど模様がない
  vec3 cq = rotY(n, -(uSpin * 60.0 + 0.01 * uTime));
  // スーパーローテーション（雲頂は約 4 日で一周）の東西の筋と、赤道付近の Y 字の模様（紫外線の吸収体）
  float lat = n.y;
  float zonal = p1FbmRot(vec3(cq.x * 1.2, lat * 6.0, cq.z * 1.2) + uSeed, 5);
  float yshape = exp(-pow(lat / 0.35, 2.0)) * smoothstep(0.45, 0.7, p1FbmRot(vec3(cq.x, abs(lat) * 2.5, cq.z) * 1.3 + uSeed, 4));
  float absorber = clamp(0.6 * yshape + 0.5 * (zonal - 0.5), 0.0, 1.0);
  vec3 albedo = vec3(0.9, 0.84, 0.66) * (0.97 - 0.04 * absorber);
  if (uBand == 2) albedo = vec3(0.6 * (1.0 - 0.75 * absorber));
  vec3 nb = n;
  vec3 col = albedo * groundIllum(n, n, uSunDir) * SUN_E * starColor();
  col = aerial(col, vWorld, V);
  // 雲頂は約 230 K、赤外線では夜側の下層の熱がもれる（演出）
  float T = 230.0 + 15.0 * (1.0 - absorber);
  vec4 gains = vec4(0.3, 1.0, 0.0, 1.0);
`;
  }
}

/** 雲の量（地球型・凍結）。雲の層の高さ CLOUD_H は約 10 km（惑星の半径 6371 km に対して）[ILLUSTRATIVE の模様] */
function cloudGlsl(regime: PlanetRegime): string {
  return /* glsl */ `
${GLSL_CLOUD_AMOUNT}
${GLSL_CLOUD_WEATHER}
const float CLOUD_H = 0.0016;
// 雲の模様（cloudWeather.ts）：温帯低気圧のねじれ → 帯状の風のずれ（経度を緯度で回す）→ 2 段のドメインワーピング → fBm。
// 緯度ごとの多さ（熱帯収束帯・亜熱帯の晴れ・嵐の通り道）を足す。veil は巻雲のための歪んだ位置 wq を返す
float cloudPattern(vec3 n, out vec3 wq) {
  vec3 cq = rotY(n, -(uSpin * 1.04 + 0.002 * uTime));
  float core;
  cq = cwCycloneTwist(cq, uSeed.x, core);
  cq = rotY(cq, cwZonalShear(asin(clamp(cq.y, -1.0, 1.0))));
  vec3 p = cq * 0.8 + uSeed.yzx;
  vec2 w1 = vec2(p1FbmRot(p, 3), p1FbmRot(p + 5.2, 3)) - 0.5;
  vec3 p2 = cq * 1.3 + vec3(w1.x, 0.5 * (w1.x + w1.y), w1.y) * 1.4 + uSeed.zxy;
  vec2 w2 = vec2(p1FbmRot(p2, 3), p1FbmRot(p2 + 3.1, 3)) - 0.5;
  wq = cq + vec3(w1.x, 0.5 * (w1.x + w1.y), w1.y) * 0.35 + vec3(w2.y, 0.5 * (w2.x - w2.y), w2.x) * 0.45;
  float c = p1FbmRot(vec3(wq.x, wq.y * 1.8, wq.z) * 0.6 + uSeed, 6);
  c += 0.12 * (p1FbmRot(wq * 3.4 + uSeed.zxy, 4) - 0.5);
  return c + cloudLatitudeBias(asin(clamp(n.y, -1.0, 1.0))) + 0.05 * core;
}
// 厚い雲（積雲・層積雲・前線の雲）の量：観測地のまわりだけ雲の量のスライダー（uCloudAmount、既定 0.5 = そのまま）で動かす
float cloudCoverW(vec3 n, out vec3 wq) {
  float pat = cloudPattern(n, wq);
  ${
    regime === 'temperate'
      ? `// 地球の画像があれば、明るい乾燥地（砂漠：サハラの雲量は 10〜20%）で雲を減らす [APPROXIMATION]
  if (uEarth * uEarthOn > 0.5) {
    vec4 es = earthSampleLod(rotY(n, -uSpin), 3.0);
    float desert = (1.0 - es.a) * smoothstep(0.12, 0.3, dot(es.rgb, vec3(0.2126, 0.7152, 0.0722))) * smoothstep(0.85, 1.2, es.r / max(es.b, 1e-3) * 0.5);
    pat -= 0.16 * desert;
  }`
      : ''
  }
  float c = smoothstep(${regime === 'icy' ? '0.56, 0.74' : '0.5, 0.63'}, pat);
  return cloudAmountLocal(c, rotY(n, -uSpin));
}
float cloudCover(vec3 n) {
  vec3 wq;
  return cloudCoverW(n, wq);
}
// 巻雲のベール（高い薄い雲、不透明度 0.3 まで）：東西に長い筋（ジェット気流に沿う）。厚い雲の多い緯度に多い [ILLUSTRATIVE の模様]
float cloudVeil(vec3 n, vec3 wq) {
  float ci = p1FbmRot(vec3(wq.x * 1.4, wq.y * 6.0, wq.z * 1.4) + uSeed.zyx + 2.0, 4);
  ci += 0.5 * cloudLatitudeBias(asin(clamp(n.y, -1.0, 1.0)));
  return 0.25 * cloudAmountLocal(smoothstep(0.55, 0.75, ci), rotY(n, -uSpin));
}
`;
}

/**
 * 区分ごとの地表の陰影：法線 n（惑星の座標系）、視線の逆向き V、地表の点 vWorld から、表示の放射輝度と温度 T・帯域の割合 gains。
 * 惑星を外から見るとき（rockyFragment）と地表に立つとき（rockySurfaceFragment）で共通
 */
function shadeGlsl(regime: PlanetRegime): string {
  const lava = regime !== 'runaway';
  return /* glsl */ `
// 地表に立つときの溶岩の割れ目の近景（外から見るときは使わない）
float gCrackK = 0.0;
float gCrackW = 0.0;
// 地表に立つときの日食の目の順応（ADR 0029、rockySurfaceFragment が決める）
float gEyeGain = 1.0;
// 地表に立つとき 1：地面に宇宙から見た雲の白さを混ぜない（雲はボリュームで描く。混ぜると曇りの日に地面が白くなった）。雲の影は残す
float gSurfaceView = 0.0;
vec3 shadeGround(vec3 n, vec3 V, vec3 vWorld, out float outT, out vec4 outGains) {
  float mu = clamp(dot(n, V), 0.0, 1.0);
  vec3 q = rotY(n, -uSpin);
${surface(regime)}
  ${
    lava
      ? `// 溶岩：昼側の固相線を超えた所。冷えた皮の割れ目から熱放射 [APPROXIMATION]
  // 溶岩の海は平らなので、温度は地形で傾けない法線で
  float Tm = localTemp(dot(n, uSunDir));
  float melt = smoothstep(1400.0, 1700.0, Tm);
  if (melt > 0.0) {
    // 割れ目の模様。地表に立つときは近くだけ細かい尺度（gCrackK、重み gCrackW）に切り替える
    float cf = p1FbmRot(q * 9.0 + uSeed + 0.01 * uTime, 4);
    if (gCrackW > 0.0) cf = mix(cf, p1FbmRot(q * gCrackK + uSeed, 4), gCrackW);
    float crack = smoothstep(0.42, 0.5, 1.0 - abs(2.0 * cf - 1.0));
    // 溶けた所は地形（クレーター）が消えて平らな暗い皮になる（玄武岩のガラス質の皮、アルベド約 0.05）
    vec3 crust = vec3(0.05, 0.045, 0.04) * SUN_E * starColor() * max(dot(n, uSunDir), 0.0);
    col = mix(col, crust, melt);
    // 溶岩の海の対流の温度むら ±8 %（演出）。固相線に近い所だけ皮が張り、割れ目が光る
    float conv = p1FbmRot(q * 5.0 + uSeed + vec3(0.0, 0.004 * uTime, 0.0), 4) - 0.5;
    if (gCrackW > 0.0) conv = mix(conv, p1FbmRot(q * (gCrackK * 0.5) + uSeed.yzx + vec3(0.0, 0.05 * uTime, 0.0), 4) - 0.5, gCrackW);
    float skin = 1.0 - smoothstep(1700.0, 2000.0, Tm);
    float Tglow = Tm * (1.0 + 0.16 * conv) - 300.0 * skin * (1.0 - crack);
    T = mix(T, Tm, melt);
    col += thermalGlow(Tglow) * melt * mix(1.0, mix(0.35, 1.0, crack), skin);
  }`
      : ''
  }
  outT = T;
  outGains = gains;
  return col;
}
`;
}

function fragmentPrelude(regime: PlanetRegime): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  return /* glsl */ `
${HEADER}
${atmo ? atmosphereGlsl(atmo, { eclipse: true }) : GLSL_ECLIPSE}
${atmo ? ATMO_HELPERS : ''}
${GLSL_EARTH}
${GLSL_MOON}
${GLSL_PLANET_MAPS}
${RING_TAU}
uniform float uPlanetMap; // 近接描画の地図（ADR 0050）：1 火星
${regime === 'temperate' || regime === 'icy' ? cloudGlsl(regime) : ''}
${regime === 'temperate' ? GLSL_AURORA : ''}
${shadeGlsl(regime)}
`;
}

/**
 * 地表から見上げる日食（ADR 0029）。単位・向きは rockySurfaceFragment と同じ（惑星の半径 = 1、自転しない傾いた座標系）。
 * - 月の円盤：Lommel–Seeliger の反射（アルベド 0.12）＋地球照（昼の面の 2×10⁻⁴、[APPROXIMATION]）。縁は 1 画素でぼかす
 * - コロナ：Baumbach (1937) の面輝度 × 恒星の円盤の（上限で切らない）放射輝度。筋（ストリーマー）の模様は [ILLUSTRATIVE]
 * - 彩層・紅炎：縁のすぐ外の Hα の赤い輪（明るさ 2×10⁻⁴、模様は [ILLUSTRATIVE]）
 */
const GLSL_SURFACE_ECLIPSE = /* glsl */ `
const float MOON_ALBEDO = 0.12;
const float EARTHSHINE = 2e-4;
float sf_occluders(vec3 ro, vec3 rd, out vec3 L) {
  L = vec3(0.0);
  float cover = 0.0;
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int i = 0; i < min(uOccN, ${MAX_OCCLUDERS}); i++) {
    vec3 dm = uOcc[i].xyz - ro;
    float lm = length(dm);
    vec3 c = dm / lm;
    float beta = asin(min(1.0, uOcc[i].w / lm));
    float ang = atan(length(cross(rd, c)), dot(rd, c));
    float k = 1.0 - smoothstep(beta - uPixelAngle, beta + uPixelAngle, ang);
    if (k <= 0.0) continue;
    // 円盤の上の点の法線：中心からの離れ q と、視線の向きの接線成分
    float q = clamp(ang / beta, 0.0, 1.0);
    vec3 perp = rd - c * dot(rd, c);
    perp = length(perp) > 1e-9 ? normalize(perp) : vec3(0.0);
    vec3 nm = normalize(-c * sqrt(1.0 - q * q) + perp * q);
    float mu0 = max(dot(nm, uSunDir), 0.0);
    float mu = max(dot(nm, -rd), 1e-3);
    float ls = 2.0 * mu0 / (mu0 + mu);
    vec3 Li = MOON_ALBEDO * SUN_E * starColor() * (ls + EARTHSHINE);
    L = mix(L, Li, k);
    cover = max(cover, k);
  }
  return cover;
}
float sf_corona_b(float r) {
  float x = max(r, 1.0);
  return 1e-6 * (0.0532 * pow(x, -2.5) + 1.425 * pow(x, -7.0) + 2.565 * pow(x, -17.0));
}
vec3 sf_corona(vec3 rd, float a) {
  float r = a / max(uSunRadius, 1e-6);
  if (r <= 1.0 || r > 12.0) return vec3(0.0);
  // 恒星のまわりの位置角
  vec3 ax = abs(uSunDir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 e1 = normalize(cross(ax, uSunDir));
  vec3 e2 = cross(uSunDir, e1);
  float phi = atan(dot(rd, e2), dot(rd, e1));
  vec2 cs = vec2(cos(phi), sin(phi));
  // 筋：位置角に細かく、半径に沿ってゆっくり変わる模様。赤道方向（e1 の軸）に寄せる [ILLUSTRATIVE]
  float rays = p1FbmRot(vec3(cs * 7.0, log(r) * 1.2) + uSeed, 4);
  float big = p1FbmRot(vec3(cs * 1.6, log(r) * 0.4) + uSeed.zxy, 3);
  float eq = 0.35 + 1.3 * cs.x * cs.x;
  float m = eq * mix(0.25, 2.6, smoothstep(0.35, 0.72, rays)) * mix(0.5, 1.6, big);
  float discL = SUN_E / max(uSunRadius * uSunRadius, 1e-8);
  vec3 col = sf_corona_b(r) * m * discL * vec3(1.0, 0.98, 0.95) * starColor();
  // 彩層と紅炎（Hα 656 nm の赤）
  float prom = smoothstep(0.62, 0.8, p1FbmRot(vec3(cs * 14.0, 0.0) + uSeed.yzx, 4));
  float h = (r - 1.0) / (0.012 + 0.05 * prom);
  col += 2e-4 * discL * exp(-h * h) * vec3(1.0, 0.18, 0.28);
  return col;
}
`;

/** 区分ごとの惑星の表面のフラグメントシェーダー */
export function rockyFragment(regime: PlanetRegime): string {
  return /* glsl */ `
${fragmentPrelude(regime)}
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vObj);
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(n, V), 0.0, 1.0);
  float T;
  vec4 gains;
  vec3 col = shadeGround(n, V, vWorld, T, gains);
  if (uBand == 4) col = vec3(infrared(max(T, 0.25 * uTss)) * (0.55 + 0.45 * mu));
  ${regime === 'temperate' ? `// オーロラ（ADR 0047）：カメラから地表までの視線が発光の殻を通る分（夜の側だけ）
  if (uAuroraKp >= 0.0 && uBand == 0) {
    vec2 sp = au_shellSpan(cameraPosition, -V, length(vWorld - cameraPosition));
    if (sp.x < sp.y) col += au_integrate(cameraPosition, -V, sp.x, sp.y, ${AURORA_STEPS_SPACE}, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), 1.0) * ${AURORA_SPACE_GAIN.toFixed(2)};
  }` : ''}
  fragColor = rockyOutput(col, gains, 1.0);
}
`;
}

/** 大気の縁（惑星に当たらない光線の、大気の中の弦の単散乱。comet-showcase の atmosphereFragment と同じ） */
export function rockyRimFragment(regime: PlanetRegime): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  if (!atmo) throw new Error('airless planet has no atmosphere rim');
  return /* glsl */ `
${HEADER}
${atmosphereGlsl(atmo, { eclipse: true })}
${regime === 'temperate' ? GLSL_AURORA : ''}
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  vec2 top = at_sphere(cameraPosition, d, AT_TOP);
  vec2 ground = at_sphere(cameraPosition, d, 1.0);
  if (ground.x < ground.y && ground.y > 0.0) discard;
  bool inAtmo = !(top.x > top.y || top.y <= 0.0);
  vec3 col = vec3(0.0);
  if (inAtmo) {
    vec3 tv;
    vec3 ins = at_scatter(cameraPosition, d, max(top.x, 0.0), top.y, uSunDir, uAtmoSteps, 0, tv);
    col = ins * SUN_E * AT_PI * starColor();
  }
  ${regime === 'temperate' ? `// オーロラ（ADR 0047）：惑星の縁の上に立つ発光（縁の殻は 450 km まで広げてある）
  bool au = false;
  if (uAuroraKp >= 0.0 && uBand == 0) {
    vec2 sp = au_shellSpan(cameraPosition, d, 1e9);
    if (sp.x < sp.y) {
      au = true;
      col += au_integrate(cameraPosition, d, sp.x, sp.y, ${AURORA_STEPS_SPACE}, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), 1.0) * ${AURORA_SPACE_GAIN.toFixed(2)};
    }
  }
  if (!inAtmo && !au) discard;` : 'if (!inAtmo) discard;'}
  if (uBand == 4) col = vec3(0.0);
  fragColor = rockyOutput(col, vec4(0.2, 1.1, 0.02, 0.0), 1.0);
}
`;
}

export const rockyVertex = /* glsl */ `
out vec3 vObj;
out vec3 vWorld;
void main() {
  vObj = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/**
 * 地表に立つ観測者の全天（ADR 0027 V4）。メッシュは skyDome と同じく天体の座標系へ回した球で、
 * vDir は天球の向き（背景のキューブマップ）、vBody は惑星の座標系での視線の向き。
 */
export const rockySurfaceVertex = /* glsl */ `
out vec3 vDir;
out vec3 vBody;
// 惑星の座標系 → 天球の向き（海に映る空をキューブマップから引く、ADR 0034）
flat out vec3 vM0;
flat out vec3 vM1;
flat out vec3 vM2;
void main() {
  vDir = position;
  vBody = mat3(modelMatrix) * position;
  vM0 = modelMatrix[0].xyz;
  vM1 = modelMatrix[1].xyz;
  vM2 = modelMatrix[2].xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vBody + cameraPosition, 1.0);
}
`;

/**
 * 地表に立つ観測者（カメラが目の高さ uEyeH、惑星の半径 = 1）から見た空と地面（ADR 0027 V4）。
 *   空    ：カメラから大気の上端までの単散乱 + 多重散乱の表（Hillaire 2020）。標本は手前に寄せる（warp 2）。
 *           星空・ほかの天体（キューブマップ）は視線の透過率で減光。恒星の円盤は放射輝度 E/Ω = SUN_E/α²（上限あり）。
 *   地面  ：球との交点を外から見るときと同じ shadeGround で（大気遠近法も同じ）。
 *           地平線の丘のシルエットと足元の細かいむらは演出 [ILLUSTRATIVE]
 *   大気のない天体は空が黒く、星が昼でも見える。
 */
/**
 * 地表から見上げる雲（地球型・凍結）：積雲の層（雲底 1.5 km・雲頂 4.5 km）のボリュームのレイマーチ（Schneider 2015 の考え方）。
 *   座標：観測者の局所座標（東・北 [km]）と、球の中心からの高度 [km]。地球の丸みは高度で入る。
 *   密度：大きな尺度の雲の量は外からの描画と同じ cloudCover（晴れでも少し出るよう下限）、形は低周波の fBm を
 *         高さの形（雲底は平ら・上は丸く）と雲の量で切り、高周波の fBm で縁を削る [ILLUSTRATIVE の形]。
 *   光：消散係数 σ = 40 km⁻¹ × 密度（積雲の目安 20〜100 km⁻¹）、単散乱アルベド 1。恒星へ 3 歩の影の行進、
 *       厚い層を拡散して抜ける光は two-stream（Bohren 1987）の T ≈ 1/(1 + 0.75 (1 − g) τ)、
 *       位相関数は前方 g = 0.8 と後方 g = −0.3 の HG の混合、多重散乱は Wrenninge (2013) のオクターブ近似（3 段）、
 *       空からの光は天空照度の表。標本ごとの積分は Hillaire (2015) のエネルギー保存の形 [APPROXIMATION]。
 *   観測者と雲の間は大気遠近法（雲の重みつき平均の距離までの散乱と透過率）。
 */
const SURFACE_CLOUDS_GLSL = /* glsl */ `
const float CL_BASE = 1.5;
const float CL_TOP = 4.5;
const float CL_SIGMA = 40.0;
const float CL_MAXDIST = 70.0;

float clHg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

// 局所座標 lp（東 [km], 北 [km], 高度 [km]）の雲の密度（0〜1）。cover は大きな尺度の雲の量
float clDensity(vec3 lp, float cover, bool detail) {
  float h01 = (lp.z - CL_BASE) / (CL_TOP - CL_BASE);
  if (h01 <= 0.0 || h01 >= 1.0) return 0.0;
  // 雲底は平ら、上へ行くほど細る（積雲の形）
  float hShape = smoothstep(0.0, 0.08, h01) * smoothstep(1.0, 0.45, h01);
  vec3 w = lp + vec3(0.012, 0.004, 0.0) * uTime;
  float shape = smoothstep(0.3, 0.72, p1Fbm(w * vec3(0.05, 0.05, 0.11) + uSeed * 0.1, 4));
  // 晴れでも少し出る下限 0.3 は、雲の量のスライダーを下げると 0 へ（0 で快晴）
  float c = (0.3 + 0.5 * cover) * min(1.0, 4.0 * clamp(uCloudAmount, 0.0, 1.0));
  if (c < 1e-3) return 0.0;
  float d = clamp((shape * hShape - (1.0 - c)) / c, 0.0, 1.0);
  if (detail && d > 0.0) {
    // もこもこした縁：|2n − 1| を反転した「うねり」の雑音で削る
    float e = 1.0 - abs(2.0 * p1Fbm(w * 0.28 + uSeed.yzx * 0.1, 2) - 1.0);
    d = clamp(d - 0.45 * (1.0 - e) * (1.0 - d), 0.0, 1.0);
  }
  return d;
}

// 雲を重ねる。col は雲の後ろの空、戻り値は雲を重ねた色（帯域の変換は呼ぶ側）
// 光線（Q、向き d）が雲の層（半径 rB〜rT の殻）を通る最初の区間 [a, b]（なければ a ≥ b）。
// 地上から見上げるときも、降りる途中に上や層の中から見下ろすときも（ADR 0052）
vec2 clShellSegment(vec3 Q, vec3 d, float rB, float rT) {
  vec2 tt = at_sphere(Q, d, rT);
  if (tt.x > tt.y || tt.y <= 0.0) return vec2(1.0, 0.0);
  float a = max(tt.x, 0.0);
  float b = tt.y;
  vec2 tb = at_sphere(Q, d, rB);
  if (tb.x < tb.y) {
    if (tb.x <= a && tb.y > a) a = tb.y;
    else if (tb.x > a) b = min(b, tb.x);
  }
  return vec2(a, b);
}
vec3 surfaceClouds(vec3 ro, vec3 rd, vec3 east, vec3 north, vec3 col, out float cloudA) {
  cloudA = 0.0;
  float Rkm = uRadiusKm;
  float rB = 1.0 + CL_BASE / Rkm;
  float rT = 1.0 + CL_TOP / Rkm;
  vec2 seg = clShellSegment(ro, rd, rB, rT);
  float t0 = seg.x;
  float t1 = min(seg.y, CL_MAXDIST / Rkm);
  if (t1 <= t0) return col;
  // 雲の量（大きな尺度）は層の中ほどの点で 1 回
  vec3 cm = normalize(ro + rd * (0.5 * (t0 + t1)));
  float cover = cloudCover(cm);
  // 歩数は層の中の道のり（約 0.35 km ごと）、画質で上限（内蔵 GPU の Low でも 16 歩）
  int N = min(cloudMarchSteps((t1 - t0) * Rkm), clamp(uAtmoSteps * 4, 16, 64));
  float dt = (t1 - t0) / float(N);
  // 標本の位置を画素ごとにずらし、フレームごとに黄金比で回す（TAA が平均する。一時停止中も収束する）。
  // ずらしは interleaved gradient noise（白色雑音だと粒が固まり、TAA が履歴を捨てた所でザラザラが見えた）
  float jit = fract(interleavedGradientNoise(gl_FragCoord.xy) + 0.61803399 * mod(uFrame, 64.0));
  float cth = dot(rd, uSunDir);
  float ph[3];
  for (int k = 0; k < 3; k++) {
    float gk = pow(0.5, float(k));
    ph[k] = mix(clHg(cth, -0.3 * gk), clHg(cth, 0.8 * gk), 0.7);
  }
  vec3 sunCol = SUN_E * AT_PI * starColor();
  vec3 L = vec3(0.0);
  float T = 1.0;
  float tSum = 0.0;
  float wSum = 0.0;
  // 影の行進の向き（局所座標）
  vec3 sunL = vec3(dot(uSunDir, east), dot(uSunDir, north), dot(uSunDir, normalize(ro)));
  for (int i = 0; i < 64; i++) {
    if (i >= N || T < 0.02) break;
    float t = t0 + (float(i) + jit) * dt;
    vec3 P = ro + rd * t;
    vec3 off = rd * t * Rkm;
    float alt = (length(P) - 1.0) * Rkm;
    vec3 lp = vec3(dot(off, east), dot(off, north), alt);
    float d = clDensity(lp, cover, true);
    // 遠い雲は薄く消す（行進の上限の手前から）
    d *= 1.0 - smoothstep(0.6, 1.0, t * Rkm / CL_MAXDIST);
    if (d <= 0.0) continue;
    float sig = CL_SIGMA * d;
    // 恒星への影：0.3, 0.9, 1.8 km
    float tauL = 0.0;
    tauL += clDensity(lp + sunL * 0.3, cover, false) * 0.6;
    tauL += clDensity(lp + sunL * 0.9, cover, false) * 0.6;
    tauL += clDensity(lp + sunL * 1.8, cover, false) * 1.2;
    tauL *= CL_SIGMA;
    vec3 sunT = at_sunTransmittance(normalize(P) * (1.0 + alt / Rkm), uSunDir);
    vec3 S = vec3(0.0);
    for (int k = 0; k < 3; k++) {
      float ak = pow(0.5, float(k));
      S += ak * ph[k] * exp(-tauL * ak);
    }
    float h01 = clamp((alt - CL_BASE) / (CL_TOP - CL_BASE), 0.0, 1.0);
    vec3 amb = at_skyIrradiance(dot(normalize(P), uSunDir)) * at_skyVis(normalize(P), uSunDir) * SUN_E * starColor() * mix(0.35, 1.0, h01);
    // 厚い雲の層を拡散して抜けてくる光（two-stream、保存散乱で T ≈ 1 / (1 + 0.75 (1 − g) τ)、g = 0.85）。
    // 上の雲の光学的厚さ τ は今の密度 × 雲頂までの高さ。オクターブ近似（S）は数 km の先で光が尽きて、曇り空の雲底が暗い青になった
    // ので、その分を等方な拡散光として足す（薄い所では重ならないよう 1 − e^(−0.1 τ) で入れる）[APPROXIMATION]
    float tauUp = CL_SIGMA * d * max(CL_TOP - alt, 0.0);
    float mu0 = max(dot(normalize(P), uSunDir), 0.0);
    vec3 diffuse = sunT * sunCol * mu0 / (1.0 + 0.1125 * tauUp) / AT_PI * (1.0 - exp(-0.1 * tauUp));
    vec3 Lin = sig * (sunT * sunCol * S + amb + diffuse);
    float tr = exp(-sig * dt * Rkm);
    L += T * Lin * (1.0 - tr) / max(sig, 1e-4);
    tSum += t * T * (1.0 - tr);
    wSum += T * (1.0 - tr);
    T *= tr;
  }
  cloudA = 1.0 - T;
  if (wSum <= 0.0) return col;
  // 大気遠近法：雲の重みつき平均の距離まで
  vec3 tva;
  vec3 insa = at_scatter(ro, rd, 0.0, tSum / wSum, uSunDir, max(uAtmoSteps / 2, 4), 2, tva);
  return col * T + (L * tva + insa * SUN_E * AT_PI * starColor() * cloudA) * gEyeGain;
}

// ── 薄明光線・反薄明光線（ADR 0045、crepuscular.ts と同じ式）──────────────
// 雲の影の中の空気は太陽の光を散乱しない。視線に沿って、雲の透過率 V で弱まった分の単散乱を空から引く。
// 影は太陽に平行な柱なので、太陽の方では太陽へ、反対の空では反太陽点へ収束して見える。
const float CREP_DIST = 150.0;
// 点 Q から太陽へ進む光線が雲の層を通る最初の区間 [a, b]（なければ a ≥ b）
vec2 crepCloudSegment(vec3 Q, float rB, float rT) {
  vec2 tt = at_sphere(Q, uSunDir, rT);
  if (tt.x > tt.y || tt.y <= 0.0) return vec2(1.0, 0.0);
  float a = max(tt.x, 0.0);
  float b = tt.y;
  vec2 tb = at_sphere(Q, uSunDir, rB);
  if (tb.x < tb.y) {
    if (tb.x <= a && tb.y > a) a = tb.y;
    else if (tb.x > a) b = min(b, tb.x);
  }
  return vec2(a, b);
}
// 点 Q から太陽への雲の透過率（描いている雲だけ：観測者から CL_MAXDIST の外は surfaceClouds と同じく薄れる）
float crepCloudVis(vec3 Q, vec3 ro, vec3 east, vec3 north) {
  float Rkm = uRadiusKm;
  vec2 seg = crepCloudSegment(Q, 1.0 + CL_BASE / Rkm, 1.0 + CL_TOP / Rkm);
  if (seg.y <= seg.x) return 1.0;
  float b = min(seg.y, seg.x + 40.0 / Rkm);
  float cover = cloudCover(normalize(Q + uSunDir * 0.5 * (seg.x + b)));
  float sum = 0.0;
  for (int k = 0; k < 3; k++) {
    vec3 P = Q + uSunDir * mix(seg.x, b, (float(k) + 0.5) / 3.0);
    vec3 off = (P - ro) * Rkm;
    vec3 lp = vec3(dot(off, east), dot(off, north), (length(P) - 1.0) * Rkm);
    sum += clDensity(lp, cover, false) * (1.0 - smoothstep(0.6, 1.0, length(lp.xy) / CL_MAXDIST));
  }
  return exp(-CL_SIGMA * sum * (b - seg.x) * Rkm / 3.0);
}
// 雲の影で空から欠ける光（太陽の放射照度 1、at_scatter の単散乱の項と同じ）。tMax は大気の上端まで
vec3 crepuscularLoss(vec3 ro, vec3 rd, vec3 east, vec3 north, float tMax) {
  if (uCloudAmount <= 0.0) return vec3(0.0);
  float Rkm = uRadiusKm;
  float L = min(tMax, CREP_DIST / Rkm);
  float mu = dot(rd, uSunDir);
  float pR = at_rayleighPhase(mu);
  float pM = at_miePhase(mu);
  int N = clamp(uAtmoSteps * 2, 16, 32);
  float jit = fract(interleavedGradientNoise(gl_FragCoord.xy + 17.0) + 0.61803399 * mod(uFrame, 64.0));
  vec3 od = vec3(0.0);
  vec3 loss = vec3(0.0);
  for (int i = 0; i < 32; i++) {
    if (i >= N) break;
    float u0 = float(i) / float(N);
    float u1 = float(i + 1) / float(N);
    float u = (float(i) + jit) / float(N);
    float t = L * u * u;
    float dt = L * (u1 * u1 - u0 * u0);
    vec3 p = ro + rd * t;
    float r = length(p);
    float alt = (r - 1.0) * Rkm;
    vec3 d = at_density(max(r - 1.0, 0.0));
    vec3 ext = at_extinction(d) * dt;
    // 太陽が十分高い所では、雲頂より上の空気に影は落ちない
    bool can = alt < CL_TOP || dot(p, uSunDir) / r < 0.1;
    if (can) {
      float vis = crepCloudVis(p, ro, east, north);
      if (vis < 0.999) {
        vec3 tView = exp(-(od + 0.5 * ext));
        loss += tView * at_sunTransmittance(p, uSunDir) * (AT_BR * d.x * pR + vec3(AT_BM_S * d.y * pM)) * (1.0 - vis) * dt;
      }
    }
    od += ext;
  }
  return loss;
}
`;

const SURFACE_CLOUDS = /* glsl */ `
    if (uBand != 4) {
      // 可視光はそのまま重ねる。ほかの帯域は雲の色を無彩色の強度にして雲の不透明度で重ねる（近似）
      float ca;
      vec3 withC = surfaceClouds(ro, rd, east, north, col, ca);
      col = uBand == 0 ? withC : mix(col, bandMix(withC, vec4(0.5, 0.55, 0.0, 1.0)), ca);
    }`;

/**
 * 地表の空を描く分け方（ADR 0054）。D3D（ANGLE → FXC）はプログラム 1 本を 1 つのスレッドでコンパイルするので、
 * 地面・空・雲を別のプログラムにすると Chrome が並列にコンパイルできる。
 *   'all'    ：1 本で全部（出力を LDR に符号化するとき。雲を後から重ねる合成ができないため）
 *   'ground' ：地面の画素だけ（空の画素は捨てる）
 *   'sky'    ：空の画素だけ（地面の画素は捨てる）
 *   'clouds' ：雲だけ。合成で前の 2 本の上に重ねる：色 = 下の色 × 透過率 + 雲の光（surfaceCloudBlend）
 */
export type SurfacePass = 'all' | 'ground' | 'sky' | 'clouds';
const SURFACE_PASS_CODE: Record<SurfacePass, number> = { all: 0, ground: 1, sky: 2, clouds: 3 };

/** その区分に雲の層があるか（雲のプログラムを作るか） */
export function regimeHasSurfaceClouds(regime: PlanetRegime): boolean {
  return regime === 'temperate' || regime === 'icy';
}

export function rockySurfaceFragment(regime: PlanetRegime, pass: SurfacePass = 'all'): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  return /* glsl */ `
#define AERIAL_DEFERRED
#define SF_PASS ${SURFACE_PASS_CODE[pass]}
// 地面の画素か：分けたプログラムでは定数にして、もう一方の枝をコンパイルしない
#if SF_PASS == 1
#define SF_GROUND(g) true
#elif SF_PASS == 2
#define SF_GROUND(g) false
#else
#define SF_GROUND(g) (g)
#endif
${fragmentPrelude(regime)}
${GLSL_SKYFIELD}
uniform float uPixelAngle;
uniform float uSkyGain;
uniform float uEyeH;
// 惑星の半径 [km]（雲の層・大気光の高さの尺度。ADR 0033 で高度を選べるようになるまでは 0.05 / uEyeH だった）
uniform float uRadiusKm;
uniform float uFrame;
// 地上の風景（ADR 0034）：0 平原・1 海・2 山頂・3 町
uniform float uLandscape;
${regimeHasSurfaceClouds(regime) ? SURFACE_CLOUDS_GLSL : ''}
in vec3 vDir;
in vec3 vBody;
flat in vec3 vM0;
flat in vec3 vM1;
flat in vec3 vM2;

// 恒星の円盤の放射輝度の上限（表示の単位。TAA・ブルームが飽和しすぎないように）
const float SUN_DISC_MAX = 400.0;
// 地平線の丘の高さの目安 [rad]（約 0.8°）[ILLUSTRATIVE]
const float RIDGE_AMP = 0.014;
// 星が半分の明るさに見える空の輝度（表示の単位。昼の空の約 1/100、航海薄明の頃）[APPROXIMATION]
const float STAR_ADAPT_Y = 0.004;
// 暗順応（ADR 0033）：恒星が地平線の下 18° より深い夜は、星空・夜光・地面を NIGHT_GAIN 倍に見せる（目の暗順応・長時間露光の写真の見え方）。
// 恒星の高度 −6°（市民薄明の終わり）で 1 倍 [ILLUSTRATIVE]
const float NIGHT_GAIN = 4.0;
// 大気光（夜光）の天頂の明るさ：約 22 mag/″²（自然の夜空の背景、Leinert et al. 1998）を深宇宙天体と同じ換算（21.5 mag/″² → 0.08）、
// 全天の係数 0.4 と uSkyGain を掛けた値。色はわずかに緑（OI 557.7 nm）[APPROXIMATION]
const float AIRGLOW_ZENITH = 0.05 * 0.4;
const vec3 AIRGLOW_COLOR = vec3(0.85, 1.0, 0.8);
// 夜光の層の高さ（約 90 km）。地平線に近いほど層を斜めに見るので明るい（van Rhijn の式）[ESTABLISHED]
const float AIRGLOW_H_KM = 90.0;
// 夜の地面の反射率（星明かりと夜光の照度 × 平均の反射率、無彩色）[ILLUSTRATIVE]
const float NIGHT_GROUND_ALBEDO = 0.15;
float nightGainAt(vec3 up) {
  // 町（ADR 0034）では街の明かりで目が暗順応しきらない
  if (uLandscape > 2.5) return 1.0;
  float sunEl = dot(up, uSunDir);
  return mix(1.0, NIGHT_GAIN, 1.0 - smoothstep(-0.309, -0.105, sunEl));
}

// 可視以外の帯域は無彩色の強度（rockyOutput と同じ）
vec3 bandMix(vec3 c, vec4 gains) {
  c = max(c, vec3(0.0));
  if (uBand != 0 && uBand != 4) {
    float g = uBand == 1 ? gains.x : uBand == 2 ? gains.y : gains.z;
    c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * g);
  }
  return c;
}

// 単位球との交点の距離（近い方, 遠い方）。当たらなければ x > y
vec2 sf_unitSphere(vec3 ro, vec3 rd) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.0;
  float D = b * b - c;
  if (D < 0.0) return vec2(1.0, -1.0);
  float s = sqrt(D);
  return vec2(-b - s, -b + s);
}

${GLSL_SURFACE_ECLIPSE}

// ── 流星と点の天体の uniform（ADR 0030・0051）。空の円盤に衛星の影を落とすので先に宣言する ──
uniform vec4 uMetH[${METEOR_MAX}];
uniform vec4 uMetT[${METEOR_MAX}];
uniform int uMetN;
// 点の天体（ADR 0051）：x = 光の量（SUN_E の単位、手前なら負）、y = 観測者からの距離、z = 半径（半径の単位）、w = その位置の恒星の見かけの半径
uniform vec4 uMetP[${METEOR_MAX}];
// 球の影（src/render/sandbox/skyBodies.ts の sphereShadowLight と同じ式）
float sf_sphereShadow(float dPerp, float t, float r, float theta) {
  if (t <= 0.0) return 1.0;
  float pen = t * theta;
  float ru = r - pen;
  float rp = r + pen;
  if (dPerp >= rp) return 1.0;
  float deep = ru > 0.0 ? 0.0 : 1.0 - min(1.0, (r / pen) * (r / pen));
  float inner = abs(ru);
  if (dPerp <= inner) return deep;
  float s = (dPerp - inner) / (rp - inner);
  return deep + (1.0 - deep) * s * s * (3.0 - 2.0 * s);
}
// 空の円盤の点 X に落ちる衛星の影（木星面の衛星の影の経過、ADR 0051）。S は X での恒星の向き
float sf_pointShadows(vec3 ro, vec3 X, vec3 S) {
  float light = 1.0;
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int j = 0; j < min(uMetN, ${METEOR_MAX}); j++) {
    vec4 P = uMetP[j];
    if (P.z <= 0.0) continue;
    vec3 Pc = ro + normalize(uMetH[j].xyz - ro) * P.y;
    vec3 v = Pc - X;
    float t = dot(v, S);
    light *= sf_sphereShadow(length(v - S * t), t, P.z, P.w);
  }
  return light;
}

// ── 空の近い天体（ADR 0036）：月から見た地球などを画素ごとに ──────────────
uniform vec4 uSkyB[${SKY_BODY_MAX}];
uniform mat3 uSkyBM[${SKY_BODY_MAX}];
// rgb = アルベド、w = 見え方（0 ランベルト・1 月と同じ Lommel–Seeliger・2 地球の画像）
uniform vec4 uSkyBAlb[${SKY_BODY_MAX}];
// 地図のある惑星（ADR 0050）：x 極半径 / 赤道半径、y 環があるか（1/0）
uniform vec2 uSkyBShape[${SKY_BODY_MAX}];
// その天体から見た恒星の向き（ADR 0051）：惑星は観測者から見た向きと最大 10° 以上ずれ、欠け方が変わる
uniform vec3 uSkyBSun[${SKY_BODY_MAX}];
uniform int uSkyBN;
// 立っている惑星（半径 1、原点）の影（月食、ADR 0038。src/physics/eclipse.ts の planetShadowLight と同じ式）：
// rgb = 恒星の円盤の見えている割合（白）＋ 大気で屈折した赤い光（満月に対する比）
const float SF_ATMO = ${atmo ? '1.0' : '0.0'};
float sf_discOverlap(float a, float b, float d) {
  if (d >= a + b) return 0.0;
  if (d <= b - a) return 1.0;
  if (d <= a - b) return (b * b) / (a * a);
  float ca = clamp((d * d + a * a - b * b) / (2.0 * d * a), -1.0, 1.0);
  float cb = clamp((d * d + b * b - a * a) / (2.0 * d * b), -1.0, 1.0);
  float k = sqrt(max(0.0, (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)));
  return clamp((a * a * acos(ca) + b * b * acos(cb) - 0.5 * k) / (3.14159265 * a * a), 0.0, 1.0);
}
vec3 sf_planetShadow(vec3 P) {
  float r = max(length(P), 1.0);
  float sep = acos(clamp(dot(uSunDir, -P / r), -1.0, 1.0));
  float beta = asin(min(1.0, 1.0 / r)) * mix(1.0, ${SHADOW_ENLARGEMENT.toFixed(4)}, SF_ATMO);
  if (sep >= beta + uSunRadius) return vec3(1.0);
  float white = 1.0 - sf_discOverlap(uSunRadius, beta, sep);
  float u = min(sep / max(beta - uSunRadius, 1e-9), 1.2);
  float red = SF_ATMO * ${UMBRA_CENTER_LIGHT.toExponential(3)} * exp(${UMBRA_EDGE_GAIN.toFixed(3)} * u) * (1.0 - white);
  // 色：中心ほど深い赤、縁は橙（地球の縁をかすめる光の大気の透過。中心へ届く光ほど低い所を通る）[APPROXIMATION]
  vec3 rc = mix(vec3(1.0, 0.2, 0.05), vec3(1.0, 0.5, 0.22), clamp(u, 0.0, 1.0));
  return vec3(white) + red * rc / dot(rc, vec3(0.2126, 0.7152, 0.0722));
}
// 扁平楕円体（赤道半径 1、極半径 b）が p から向き l を遮るか（compactShaders の planetShadow と同じ）
float sf_ellShadow(vec3 p, vec3 l, float b) {
  vec3 o = vec3(p.x, p.y / b, p.z);
  vec3 d = vec3(l.x, l.y / b, l.z);
  float A = dot(d, d);
  float B = dot(o, d);
  float disc = B * B - A * (dot(o, o) - 1.0);
  if (disc <= 0.0 || B > 0.0) return 1.0;
  return 1.0 - smoothstep(0.0, 0.012 * A, disc);
}
// 地図のある惑星（ADR 0050）：その天体の座標（uSkyBM、+y が自転軸）で扁平楕円体と環の面を光線で解く。
// 面はランベルト反射、環は近接描画（compactShaders の ringFragment）と同じ単散乱の I/F と表示の係数、環と惑星の互いの影
void sf_mapped(int i, vec3 ro, vec3 rd, float pa, inout vec3 L, inout float cover) {
  float R = uSkyB[i].w;
  vec3 C = uSkyB[i].xyz;
  mat3 M = uSkyBM[i];
  float lm = length(C - ro);
  float beta = asin(min(1.0, R / lm));
  float w = max(beta, pa);
  float dim = min(1.0, (beta / w) * (beta / w));
  // 1 画素の大きさ（赤道半径の単位）
  float pr = pa / max(beta, 1e-9);
  vec3 o = M * (ro - C) / R;
  vec3 d = M * rd;
  vec3 S = M * uSkyBSun[i];
  float ob = uSkyBShape[i].x;
  bool ringed = uSkyBShape[i].y > 0.5;
  float mode = uSkyBAlb[i].w;
  vec3 os = vec3(o.x, o.y / ob, o.z);
  vec3 ds = vec3(d.x, d.y / ob, d.z);
  float A = dot(ds, ds);
  float B = dot(os, ds);
  // 遠い天体（数千半径）では B² − A(|o|² − 1) が float32 で桁落ちするので、視線にいちばん近い点 pc から求める
  vec3 pc = os - ds * (B / A);
  float h2 = dot(pc, pc);
  float disc = A * (1.0 - h2);
  float h = sqrt(h2);
  float kP = clamp(0.5 + (1.0 - h) / pr, 0.0, 1.0) * dim;
  float sq = sqrt(max(disc, 0.0)) / A;
  float tP = -B / A - sq;
  vec3 Li = vec3(0.0);
  if (kP > 0.0 && tP > 0.0) {
    vec3 ps = pc - ds * sq;
    if (disc <= 0.0) ps = normalize(ps);
    vec3 p = vec3(ps.x, ps.y * ob, ps.z);
    vec3 N = normalize(vec3(ps.x, ps.y / ob, ps.z));
    float lod = clamp(log2(650.0 / max(2.0 * beta / pa, 1.0)), 0.0, 8.0);
    vec3 a = uSkyBAlb[i].rgb;
    if (mode < 4.5) {
      if (uPlanetMapsOn.x > 0.5) a = pmMars(normalize(p), lod);
    } else if (mode < 5.5) {
      if (uPlanetMapsOn.y > 0.5) a = pmJupiter(normalize(p), lod);
    } else {
      // 縞（平均の輝度は SATURN_MEAN_ALBEDO）
      a = pmSaturn(N.y) * (0.97 + 0.06 * p1Noise(vec3(N.y * 180.0, 0.3, 0.7)));
    }
    float ringLight = 1.0;
    if (ringed && abs(S.y) > 1e-3) {
      float s = -p.y / S.y;
      if (s > 0.0) ringLight = exp(-ringTau(length(p.xz + s * S.xz), 0.0) / abs(S.y));
    }
    // 地図の平均は幾何アルベド p。ランベルト球の満ちた形の円盤の平均は (2/3)·a なので a = 1.5 p（ADR 0051。以前は 2/3 倍に暗かった）
    Li = 1.5 * a * max(dot(N, S), 0.0) * ringLight * SUN_E * starColor();
    // 衛星の影（体の座標 → 立っている天体の座標：M は直交行列）
    if (uMetN > 0) Li *= sf_pointShadows(ro, C + R * (transpose(M) * p), uSkyBSun[i]);
  } else {
    kP = 0.0;
  }
  // 環（y = 0 の面）
  float aR = 0.0;
  vec3 Lr = vec3(0.0);
  float tR = abs(d.y) > 1e-6 ? -o.y / d.y : -1.0;
  if (ringed && tR > 0.0) {
    vec3 q = o + d * tR;
    float r = length(q.xz);
    float dr = pr / max(abs(d.y), 0.05);
    float tau = ringTau(r, 1.0 - smoothstep(0.004, 0.02, dr));
    if (tau > 0.0) {
      aR = clamp(1.0 - exp(-tau / max(abs(d.y), 0.08)), 0.0, 0.97);
      float mu = max(abs(d.y), 0.02);
      float mu0 = max(abs(S.y), 0.02);
      bool litSide = -d.y * S.y > 0.0;
      float cosTh = dot(d, S);
      float fd = tau < 0.2 ? 0.35 : 0.03;
      float g1 = 1.0 + 0.09 + 0.6 * cosTh;
      float g2 = 1.0 + 0.49 - 1.4 * cosTh;
      float wP = (1.0 - fd) * 0.55 * (1.0 - 0.09) / pow(max(g1, 1e-4), 1.5) + fd * 0.6 * (1.0 - 0.49) / pow(max(g2, 1e-4), 1.5);
      float IF;
      if (litSide) IF = wP * mu0 / (4.0 * (mu + mu0)) * (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0)));
      else if (abs(mu - mu0) < 1e-4) IF = wP * mu0 * tau / (4.0 * mu * mu) * exp(-tau / mu);
      else IF = wP * mu0 / (4.0 * (mu - mu0)) * (exp(-tau / mu) - exp(-tau / mu0));
      vec3 tint = mix(vec3(0.55, 0.46, 0.38), vec3(0.92, 0.84, 0.70), smoothstep(1.45, 1.65, r));
      tint = mix(tint, vec3(0.74, 0.73, 0.70), smoothstep(1.98, 2.05, r));
      // 近接描画の表示の係数 11 を、面の明るさの係数 1.15 で割って空の天体の尺度に [ILLUSTRATIVE]
      Lr = tint * (9.6 * IF * sf_ellShadow(q, S, ob)) * SUN_E * starColor();
      aR *= dim;
    }
  }
  bool ringBehind = kP > 0.0 && disc > 0.0 && tR > tP;
  if (ringBehind) {
    L = mix(L, Lr, aR);
    L = mix(L, Li, kP);
  } else {
    L = mix(L, Li, kP);
    L = mix(L, Lr, aR);
  }
  cover = max(cover, max(kP, aR));
}
float sf_skyBodies(vec3 ro, vec3 rd, float pa, out vec3 L) {
  L = vec3(0.0);
  float cover = 0.0;
  // この中のノイズ（p1Noise・p1FbmRot）は暗黙の微分の texture なので、D3D では上限が定数のループでないとコンパイルできない
  for (int i = 0; i < ${SKY_BODY_MAX}; i++) {
    if (i >= uSkyBN) break;
    if (uSkyBAlb[i].w > 3.5) {
      sf_mapped(i, ro, rd, pa, L, cover);
      continue;
    }
    vec3 dm = uSkyB[i].xyz - ro;
    float lm = length(dm);
    vec3 c = dm / lm;
    float beta = asin(min(1.0, uSkyB[i].w / lm));
    float ang = atan(length(cross(rd, c)), dot(rd, c));
    // 画素より小さい円盤は面積の比で薄める（光の量を保つ）
    float w = max(beta, pa);
    float k = clamp(0.5 + (w - ang) / pa, 0.0, 1.0) * min(1.0, (beta / w) * (beta / w));
    if (k <= 0.0) continue;
    float q = clamp(ang / w, 0.0, 1.0);
    vec3 perp = rd - c * dot(rd, c);
    perp = length(perp) > 1e-9 ? normalize(perp) : vec3(0.0);
    vec3 nm = normalize(-c * sqrt(1.0 - q * q) + perp * q);
    vec3 Sd = uSkyBSun[i];
    float mu0 = dot(nm, Sd);
    float mu = max(dot(nm, -rd), 1e-3);
    vec3 a = uSkyBAlb[i].rgb;
    float mode = uSkyBAlb[i].w;
    vec3 Li;
    if (mode > 2.5) {
      // 月（ADR 0041）：USGS の反射率と LOLA の地形（その天体の傾き・自転で回した座標）。Lommel–Seeliger と衝効果
      vec3 tq = normalize(uSkyBM[i] * nm);
      float m0 = max(mu0, 0.0);
      if (uMoonOn > 0.5) {
        float lod = clamp(log2(1300.0 / max(2.0 * beta / pa, 1.0)), 0.0, 8.0);
        vec4 ms = moonSample(tq, lod);
        a = vec3(ms.x) * vec3(1.03, 1.0, 0.95);
        // 体固定の法線 → 立っている天体の座標系（uSkyBM は直交行列なので転置が逆）
        vec3 nb = normalize(transpose(uSkyBM[i]) * ms.yzw);
        // 地形の影（ADR 0043）：太陽の向きを体固定に
        m0 = max(dot(nb, Sd), 0.0) * moonShadow(tq, normalize(uSkyBM[i] * Sd), lod, 0.00465);
        mu = max(dot(nb, -rd), 1e-3);
      }
      float ph = acos(clamp(dot(Sd, -c), -1.0, 1.0));
      float Bo = 1.0 / (1.0 + tan(0.5 * ph) / 0.06);
      Li = a * SUN_E * starColor() * 2.0 * m0 / (m0 + mu) * (1.0 + Bo) / 1.1;
    } else if (mode > 1.5) {
      // 地球：Blue Marble（その天体の傾き・自転で回した座標）、雲の模様と大気の縁の青は演出 [ILLUSTRATIVE]
      vec3 tq = normalize(uSkyBM[i] * nm);
      if (uEarthOn > 0.5) {
        float lod = clamp(log2(1300.0 / max(2.0 * beta / pa, 1.0)), 0.0, 8.0);
        vec4 es = earthSampleLod(tq, lod);
        a = mix(es.rgb * 0.85, vec3(0.008, 0.02, 0.042), es.a);
      }
      vec3 wq = tq + 0.35 * (vec3(p1FbmRot(tq * 1.1 + 7.3, 3), p1FbmRot(tq * 1.1 + 2.9, 3), p1FbmRot(tq * 1.1 + 5.1, 3)) - 0.5);
      float cl = smoothstep(0.54, 0.72, p1FbmRot(vec3(wq.x, wq.y * 1.8, wq.z) * 1.2 + vec3(3.1, 1.7, 0.4), 5));
      a = mix(a, vec3(0.7), cl);
      Li = a * max(mu0, 0.0) * SUN_E * starColor();
      // 夜の街の明かり（ADR 0041）
      if (uEarthOn > 0.5) Li += cityNightDisplay(earthLights(tq, clamp(log2(1300.0 / max(2.0 * beta / pa, 1.0)), 0.0, 8.0)) * SUN_E * (1.0 - 0.85 * cl), mu0);
      float limb = pow(1.0 - mu, 3.0);
      Li += vec3(0.1, 0.22, 0.55) * 0.12 * smoothstep(-0.15, 0.3, mu0) * (0.3 + 2.0 * limb) * SUN_E * starColor();
    } else if (mode > 0.5) {
      float m0 = max(mu0, 0.0);
      Li = a * SUN_E * starColor() * 2.0 * m0 / (m0 + mu);
    } else {
      Li = a * max(mu0, 0.0) * SUN_E * starColor();
    }
    // 立っている惑星の影（月食）。暗くなった円盤は目の順応で明るさを圧縮して見せる（輝度の 0.25 乗）[ILLUSTRATIVE]
    vec3 sh = sf_planetShadow(uSkyB[i].xyz + nm * uSkyB[i].w);
    float shl = dot(sh, vec3(0.2126, 0.7152, 0.0722));
    if (shl < 0.9999) Li *= sh * pow(max(shl, 1e-6), -0.75);
    L = mix(L, Li, k);
    cover = max(cover, k);
  }
  return cover;
}
// 空の近い天体が向き n の面を照らす照度（恒星に垂直な照度に対する比）：ランベルト球の (2/3) a Φ(α) sin²β [ESTABLISHED]
vec3 sf_skyBodyLight(vec3 ro, vec3 n) {
  vec3 E = vec3(0.0);
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int i = 0; i < min(uSkyBN, ${SKY_BODY_MAX}); i++) {
    vec3 dm = uSkyB[i].xyz - ro;
    float lm = length(dm);
    vec3 c = dm / lm;
    float sb = min(1.0, uSkyB[i].w / lm);
    float al = acos(clamp(dot(uSkyBSun[i], -c), -1.0, 1.0));
    float phi = (sin(al) + (3.14159265 - al) * cos(al)) / 3.14159265;
    E += (2.0 / 3.0) * uSkyBAlb[i].rgb * max(phi, 0.0) * sb * sb * max(dot(n, c), 0.0) * sf_planetShadow(uSkyB[i].xyz);
  }
  return E;
}

// ── 流星（ADR 0030）：頭から尾へ暗くなる線。明るさは星と同じ表示（P₀ · 10^(−0.4 γ m)）、幅は 1 画素 ──
// 流星の画素の反応マスク（0..1、main の最後にアルファ 1 − gReact で書く）
float gReact = 0.0;
vec3 sf_meteors(vec3 ro, vec3 rd, float pa) {
  vec3 acc = vec3(0.0);
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int i = 0; i < min(uMetN, ${METEOR_MAX}); i++) {
    vec3 H = uMetH[i].xyz;
    vec3 T = uMetT[i].xyz;
    vec3 sg = H - T;
    vec3 w0 = T - ro;
    float a = dot(sg, sg);
    float b = dot(sg, rd);
    float d = dot(sg, w0);
    float e = dot(rd, w0);
    float den = a - b * b;
    float s = den > 1e-14 ? clamp((b * e - d) / den, 0.0, 1.0) : 1.0;
    vec3 v = normalize(T + sg * s - ro);
    float ang = atan(length(cross(v, rd)), dot(v, rd));
    float sig = 0.7 * pa;
    float w = exp(-0.5 * ang * ang / (sig * sig));
    if (w < 1e-4) continue;
    float peak = ${STAR_P0.toFixed(3)} * pow(10.0, -0.4 * ${STAR_MAG_GAMMA.toFixed(3)} * uMetH[i].w);
    // 色は速さで：遅い流星は Na・Fe の黄橙、速い流星は Mg・O（557.7 nm）・Ca⁺ の緑がかった青白 [APPROXIMATION]
    // 速さが負のものは点にしか見えない惑星・小天体（ADR 0042 追記）：日の光の反射の暖かい白
    vec3 c = uMetT[i].w < 0.0 ? vec3(1.0, 0.95, 0.86) : mix(vec3(1.0, 0.8, 0.5), vec3(0.75, 1.0, 0.92), smoothstep(25.0, 60.0, uMetT[i].w));
    c /= dot(c, vec3(0.2126, 0.7152, 0.0722));
    acc += c * peak * w * s * s;
  }
  return acc;
}

// 点にしか見えない天体の実際の光の量（ADR 0051）：光の量 F（SUN_E の単位）を流星の点と同じ幅のガウスに L = F·SUN_E / (2π σ²)。
// 空の円盤と同じ尺度なので、望遠鏡で木星の面と衛星の明るさの比が正しくなる。手前の点（経過）は円盤に隠されない
vec3 sf_pointBodies(vec3 ro, vec3 rd, float pa, out vec3 front) {
  vec3 back = vec3(0.0);
  front = vec3(0.0);
  float sig = 0.7 * pa;
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int i = 0; i < min(uMetN, ${METEOR_MAX}); i++) {
    float F = uMetP[i].x;
    if (F == 0.0) continue;
    vec3 v = normalize(uMetH[i].xyz - ro);
    float ang = atan(length(cross(v, rd)), dot(v, rd));
    float w = exp(-0.5 * ang * ang / (sig * sig));
    if (w < 1e-4) continue;
    vec3 L = abs(F) * SUN_E / (6.2831853 * sig * sig) * w * vec3(1.0, 0.95, 0.86) / 0.9541 * starColor();
    if (F < 0.0) front += L;
    else back += L;
  }
  return back;
}

// ── 小惑星の大気突入（ADR 0039）：火球（太陽と同じ昼の尺度）と煙の痕 ──
// uFlash：xyz = 火球の向き（観測者から）、w = 放射照度 / 太陽の放射照度。uTrailP：痕の折れ線（天体の中心から、半径の単位）、
// uTrailW：x = 半幅（半径の単位）、y = 日に照らされた塵の明るさ、z = 熱く光る明るさ（頭の側ほど明るい）
uniform vec4 uFlash;
uniform vec3 uTrailP[8];
uniform int uTrailN;
uniform vec4 uTrailW;
vec3 sf_fireball(vec3 rd, float pa) {
  if (uFlash.w <= 0.0) return vec3(0.0);
  float ang = atan(length(cross(rd, uFlash.xyz)), dot(rd, uFlash.xyz));
  float sig = pa;
  // 点の光の放射照度 k·E☉ を幅 1 画素のガウスに：L = k SUN_E / (2σ²)（太陽の円盤と同じ規格化）。表示の上限で切る
  float L = min(uFlash.w * SUN_E / (2.0 * sig * sig), SUN_DISC_MAX) * exp(-0.5 * ang * ang / (sig * sig));
  // 大気の前方散乱で火球のまわりが明るくなる（光の 1% を約 10° に）[ILLUSTRATIVE]
  float halo = uFlash.w * SUN_E * 0.01 * exp(-ang * ang / 0.03) / 0.094;
  return (L + halo) * vec3(1.0, 0.95, 0.85);
}
vec3 sf_trail(vec3 ro, vec3 rd) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i + 1 < 8; i++) {
    if (i + 1 >= uTrailN) break;
    vec3 T = uTrailP[i];
    vec3 H = uTrailP[i + 1];
    vec3 sg = H - T;
    vec3 w0 = T - ro;
    float a = dot(sg, sg);
    float b = dot(sg, rd);
    float d = dot(sg, w0);
    float e = dot(rd, w0);
    float den = a - b * b;
    float s = den > 1e-14 ? clamp((b * e - d) / den, 0.0, 1.0) : 1.0;
    vec3 P = T + sg * s;
    float dist = length(P - ro);
    vec3 v = (P - ro) / dist;
    float ang = atan(length(cross(v, rd)), dot(v, rd));
    float w = uTrailW.x / dist;
    float k = exp(-0.5 * ang * ang / (w * w));
    if (k < 1e-3) continue;
    float along = (float(i) + s) / float(uTrailN - 1);
    // 日に照らされた塵（白っぽい灰色）と、熱く光る所（橙、頭の側）[ILLUSTRATIVE]
    acc = max(acc, k * (uTrailW.y * vec3(0.95, 0.92, 0.88) + uTrailW.z * along * along * vec3(1.0, 0.55, 0.25)));
  }
  return acc;
}

// ── 地上の風景（ADR 0034）──────────────────────────────
float ls_hash(float x) { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
float ls_hash2(vec2 x) { return fract(sin(dot(x, vec2(127.1, 311.7))) * 43758.5453); }
float ls_lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// 光害（町）：天頂 約 19.5 mag/″²（郊外、Bortle 6。自然の夜空 22 mag/″² の約 10 倍、Falchi et al. 2016 の郊外の値）、
// 地平線に近いほど明るい（街の光の散乱、約 3 倍）。色はナトリウム灯と白色 LED の混ざった橙 [APPROXIMATION]
const float LP_ZENITH = AIRGLOW_ZENITH * 10.0;
const vec3 LP_COLOR = vec3(1.0, 0.78, 0.55);
// 窓の明かり（表示の単位）[ILLUSTRATIVE]
const float WINDOW_L = 0.3;
// 1 階の高さ [km]
const float FLOOR_KM = 0.0032;

// 町の建物（[ILLUSTRATIVE]）：方位 az [rad] の建物。row 0 = 近くの列（120〜370 m、高さ 8〜100 m）、1 = 遠くの列（0.8〜2.3 km）。
// 戻り値：x = 上端の仰角（建物がなければ −10）、y = 距離 [km]、z = 建物の番号、w = 建物の中の横の位置 0〜1
vec4 townBuilding(float az, float hKm, int row) {
  float w = row == 0 ? 0.06 : 0.02;
  float u = az / w + (row == 0 ? 0.0 : 0.37);
  float i = floor(u);
  float f = fract(u);
  float id = i + float(row) * 1000.0;
  float h = ls_hash(id);
  float edge = 0.06 + 0.1 * ls_hash(id + 7.0);
  bool present = h > (row == 0 ? 0.25 : 0.1) && f > edge && f < 1.0 - edge;
  float dist = row == 0 ? 0.12 + 0.25 * ls_hash(id + 3.0) : 0.8 + 1.5 * ls_hash(id + 3.0);
  float H = row == 0 ? 0.008 + 0.09 * pow(ls_hash(id + 5.0), 2.5) : 0.01 + 0.06 * pow(ls_hash(id + 5.0), 2.0);
  return vec4(present ? (H - hKm) / dist : -10.0, dist, id, (f - edge) / (1.0 - 2.0 * edge));
}

// 山頂から見る山並み（[ILLUSTRATIVE]）：距離 MT_D[i] [km] の 4 列の稜線の仰角。峰の高さは max(h, 3 km) × (0.45 + 0.55 × 尾根のノイズ²)、
// 地球の丸みで d²/(2R) 下がる。近い列ほど大きな山（方位の模様が粗い）
const float MT_D[4] = float[4](8.0, 22.0, 55.0, 130.0);
const float MT_K[4] = float[4](0.6, 1.1, 1.9, 3.2);
float mountainRidge(vec2 hz, int i, float hKm, out float peakKm) {
  float n = p1FbmRot(vec3(hz * MT_K[i], 11.0 + 7.0 * float(i)) + uSeed, 3);
  // 尾根のノイズ（1 − |2n − 1|）を少し丸めて、斜面 20〜30° の目安に
  float rn = smoothstep(0.0, 1.0, 1.0 - abs(2.0 * n - 1.0));
  peakKm = max(hKm, 3.0) * (0.6 + 0.4 * rn) * (1.0 - 0.06 * float(i));
  return (peakKm - hKm) / MT_D[i] - MT_D[i] / (2.0 * uRadiusKm);
}

// 建物の壁（アルベド 0.22、壁の向き nb で太陽を受ける）
vec3 ls_facade(vec3 n, vec3 nb, vec3 wp, vec3 V) {
  ${atmo ? `return aerial(0.22 * groundIllum(n, nb, uSunDir) * SUN_E * starColor(), wp, V);`
         : `return 0.22 * max(dot(nb, uSunDir), 0.0) * clamp(dot(n, uSunDir) * 50.0 + 0.5, 0.0, 1.0) * SUN_E * starColor();`}
}
${atmo ? `
// 海面：フレネル反射（水 n = 1.33、Schlick）で空を映し、太陽のきらめきは Cox & Munk (1954) の波の傾きの分布（風速 5 m/s）、
// 水の中から戻る光（深い海のアルベド約 0.02、青緑）。近くの波は波長 4〜40 m の 4 つの深水波（ω = √(g k)）で、画素より細かい波は消す
// （その傾きはきらめきの分布が受け持つ）。近くの波は風上の向きのまわりに散らした 7 つの波（波長 2〜35 m）。空・天の川・彗星の映り込みはキューブマップから [APPROXIMATION]
const float SEA_SIGMA2 = 0.003 + 0.00512 * 5.0;
vec3 seaShade(vec3 n, vec3 rd, vec3 wp, float t, vec3 east, vec3 north) {
  float Rm = uRadiusKm * 1000.0;
  vec3 dw = rd * t;
  vec2 p = vec2(dot(dw, east), dot(dw, north)) * Rm;
  float foot = t * Rm * uPixelAngle / max(-dot(rd, n), 0.02);
  vec2 grad = vec2(0.0);
  // 風上の向きのまわり ±70° に散らした 7 つの波（波長 2〜35 m、位相も散らす）
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float lambda = 35.0 * pow(0.62, fi);
    float k = 6.2831853 / lambda;
    float ang = 0.6 + 1.22 * (ls_hash(fi * 3.1) - 0.5) * 2.0;
    vec2 dir = vec2(cos(ang), sin(ang));
    float fade = 1.0 - smoothstep(0.25, 1.0, foot * 3.0 / lambda);
    grad += dir * (0.035 * cos(dot(dir, p) * k - sqrt(9.81 * k) * uTime + 6.2831853 * ls_hash(fi + 0.5))) * fade;
  }
  // 画素より細かい波の傾き：Cox & Munk のガウス分布から画素ごと・フレームごとに引く（TAA が平均して、空と彗星の映り込みが
  // 波で縦に伸びた光の柱になる）
  float fr = mod(uFrame, 64.0);
  float h1 = fract(sin(dot(gl_FragCoord.xy + 17.0 * fr, vec2(12.9898, 78.233))) * 43758.5453);
  float h2 = fract(sin(dot(gl_FragCoord.xy + 31.0 * fr, vec2(39.3468, 11.135))) * 24634.6345);
  grad += sqrt(-2.0 * log(max(h1, 1e-6))) * vec2(cos(6.2831853 * h2), sin(6.2831853 * h2)) * sqrt(0.5 * SEA_SIGMA2);
  vec3 nw = normalize(n - east * grad.x - north * grad.y);
  vec3 V = -rd;
  // 斜めに見る遠くの海はこちらを向いた波の面を見るので、反射率は 1 まで上がらない
  float mu = max(dot(nw, V), 0.12);
  float F = 0.02 + 0.98 * pow(1.0 - mu, 5.0);
  vec3 R = reflect(rd, nw);
  R = normalize(R + n * max(0.0, 0.03 - dot(R, n)));
  vec3 wpl = n * 1.000002;
  vec2 top = at_sphere(wpl, R, AT_TOP);
  vec3 tvR;
  vec3 sky = at_scatter(wpl, R, 0.0, max(top.y, 0.0), uSunDir, uAtmoSteps, 1, tvR) * SUN_E * AT_PI * starColor();
  sky += AIRGLOW_ZENITH * uSkyGain * 1.5 * AIRGLOW_COLOR;
  // 星空・天の川・彗星（キューブマップに焼いたもの。星表の明るい星の点は入らない）を反射の向きで
  vec4 cb0 = texture(uSkyCube, vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R)));
  if (uSkyCubeLdr > 0.5) cb0.rgb = cb0.rgb / max(1.0 - cb0.rgb, vec3(1e-3));
  sky += cb0.rgb * uSkyGain * tvR;
  vec3 col = F * sky;
  // 太陽のきらめき：L = E F p(tan β) / (4 μv cos⁴β)、E = π SUN_E（太陽に垂直な照度）
  vec3 H = normalize(uSunDir + V);
  float cb = max(dot(H, n), 1e-3);
  float tan2 = (1.0 - cb * cb) / (cb * cb);
  float pr = exp(-tan2 / SEA_SIGMA2) / (3.14159265 * SEA_SIGMA2);
  float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  vec3 sunAt = at_sunTransmittance(wpl, uSunDir);
  col += min(AT_PI * SUN_E * Fs * pr / (4.0 * max(dot(n, V), 0.02) * cb * cb * cb * cb), SUN_DISC_MAX) * sunAt * starColor()
      * smoothstep(-0.01, 0.01, dot(n, uSunDir));
  col += (1.0 - F) * vec3(0.004, 0.014, 0.02) * groundIllum(n, n, uSunDir) * SUN_E * starColor();
  return aerial(col, wp, V);
}` : ''}

void main() {
  vec3 rd = normalize(vBody);
  // この画素の天球上の角幅 [rad]（画面の微分。分岐の外で求める）。直線投影では画面の端ほど 1 画素の角が小さい
  // （縦 120° の端で中心の 1/4）。中心の値（uPixelAngle）を全面に使うと、広角で端の星が 4 倍の楕円ににじんだ
  vec3 skyD = normalize(vDir);
  float skyFp = clamp(max(length(dFdx(skyD)), length(dFdy(skyD))), uPixelAngle * 0.2, uPixelAngle);
  vec3 ro = cameraPosition;
  float r = length(ro);
  vec3 up = ro / r;
  // 地平線の座標（観測者とともに自転する東・北）
  vec3 ax = abs(up.y) > 0.999 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 east = normalize(cross(ax, up));
  vec3 north = cross(up, east);
  float el = asin(clamp(dot(rd, up), -1.0, 1.0));
  // 球の地平線の伏角
  float dip = acos(clamp(1.0 / r, -1.0, 1.0));
  vec2 hz = vec2(dot(rd, east), dot(rd, north));
  hz /= max(length(hz), 1e-6);
  float ridge = RIDGE_AMP * (smoothstep(0.35, 0.75, p1FbmRot(vec3(hz * 1.7, 0.0) + uSeed, 5)) * 0.8
      + 0.2 * p1FbmRot(vec3(hz * 9.0, 3.0) + uSeed, 3));
  vec2 g = sf_unitSphere(ro, rd);
  bool onSphere = g.x < g.y && g.y > 0.0;
  // 地上の風景（ADR 0034）。feat：0 球の地面（海）・1 地平線の丘・2 建物・3 山並み・4 足元の山頂
  int land = int(uLandscape + 0.5);
  float hKm = uEyeH * uRadiusKm;
  float nightF = 1.0 - smoothstep(-0.105, 0.05, dot(up, uSunDir));
  int feat = 0;
  float tF = 1e9;
  float shadeF = 1.0;
  vec4 bld = vec4(0.0);
  bool nearRow = false;
  if (land == 1) ridge = 0.0;
  if (land == 3) {
    float az = atan(hz.x, hz.y);
    vec4 b0 = townBuilding(az, hKm, 0);
    vec4 b1 = townBuilding(az, hKm, 1);
    if (el < b0.x && el > -hKm / b0.y) {
      feat = 2; bld = b0; nearRow = true;
    } else if (el < b1.x && el > -hKm / b1.y) {
      feat = 2; bld = b1;
    }
    if (feat == 2) tF = bld.y / uRadiusKm;
    ridge *= 0.3;
  }
  float mtZ = 0.0;
  if (land == 2) {
    // 足元の山頂（真下に近い向き）
    float edge = -0.38 + 0.12 * p1FbmRot(vec3(hz * 3.0, 5.0) + uSeed, 3);
    if (el < edge) {
      feat = 4;
      tF = 0.05 / uRadiusKm / max(-sin(el), 0.05);
    } else {
      for (int i = 0; i < 4; i++) {
        float pk;
        float e = mountainRidge(hz, i, hKm, pk);
        if (el < e) {
          feat = 3;
          tF = MT_D[i] / uRadiusKm;
          // 岩肌のむら（方位と高さの模様）
          shadeF = 0.55 + 0.6 * p1FbmRot(vec3(hz * 40.0 / float(i + 1), el * 160.0 / float(i + 1)) + uSeed.zxy, 4);
          // その点の海抜 [km]
          mtZ = hKm + el * MT_D[i] + MT_D[i] * MT_D[i] / (2.0 * uRadiusKm);
          break;
        }
      }
    }
  }
  if (feat == 0 && !onSphere && el < ridge - dip) feat = 1;
  if (onSphere && feat >= 2 && max(g.x, 0.0) < tF) feat = 0;
  vec3 col;
  float T = 0.0;
  // 日食のときの目の順応（ADR 0029）：観測者から見えている円盤の割合 v で全体を明るく見せる。g = max(v, 0.03)^-0.6（最大約 8 倍）[ILLUSTRATIVE]。
  // 星空は順応の前の空の明るさで出るので掛けない
  float eyeGain = uOccN > 0 ? pow(max(at_eclipse(ro, uSunDir, uSunRadius), 0.03), -0.6) : 1.0;
  gEyeGain = eyeGain;
  gSurfaceView = 1.0;
  bool ground = onSphere || feat != 0;
#if SF_PASS == 3
  // 雲のプログラム：地上から見上げる空と、雲底より上から見下ろす地面（ADR 0052）。重ね方は surfaceCloudBlend
${regimeHasSurfaceClouds(regime) ? `  if ((ground && uEyeH * uRadiusKm <= CL_BASE) || uBand == 4) discard;
  float ca;
  vec3 cl = surfaceClouds(ro, rd, east, north, vec3(0.0), ca);
  if (ca <= 0.0) discard;
  if (uBand == 0) {
    fragColor = vec4(cl, 1.0 - ca);
  } else {
    // 可視以外の帯域：mix(下, bandMix(下 × T + 雲), ca)。下の色は無彩色（bandMix の後）なので
    // 下 × (1 − ca + ca g T) + ca bandMix(雲) と同じ
    vec4 gn = vec4(0.5, 0.55, 0.0, 1.0);
    float gg = uBand == 1 ? gn.x : uBand == 2 ? gn.y : gn.z;
    fragColor = vec4(ca * bandMix(cl, gn), 1.0 - ca + ca * gg * (1.0 - ca));
  }
` : '  discard;'}
#else
#if SF_PASS == 1
  if (!ground) discard;
#elif SF_PASS == 2
  if (ground) discard;
#endif
  vec3 wp = ro;
  vec4 gains = vec4(0.0);
  if (SF_GROUND(ground)) {
    // 地面：球との交点、地平線の丘（地平線までの距離の点で塗る）、風景の建物・山並み（その距離の点）
    float t = feat == 1 ? sqrt(max(r * r - 1.0, 0.0)) : feat >= 2 ? tF : max(g.x, 0.0);
    vec3 n = normalize(ro + rd * t);
    wp = feat == 1 ? n : ro + rd * t;
    // 足元のむら（約 2 × 目の高さと 30 倍の大きさ）。画素より細かくなる遠くでは消す [ILLUSTRATIVE]
    float k = 0.5 / uEyeH;
    float foot = t * uPixelAngle / max(-dot(rd, n), 0.03);
    // 高い所から見下ろすとき（降りる途中、ADR 0052）は宇宙から見た地面と同じになるよう、1〜8 km で消す
    float lowEye = 1.0 - smoothstep(1.0, 8.0, uEyeH * uRadiusKm);
    float near = (1.0 - smoothstep(0.15, 0.6, foot * k)) * lowEye;
    float mid = (1.0 - smoothstep(0.15, 0.6, foot * k / 30.0)) * lowEye;
    // 溶岩の割れ目は目の高さの約 8 倍の大きさ
    gCrackK = 0.12 / uEyeH;
    gCrackW = 1.0 - smoothstep(0.15, 0.6, foot * gCrackK * 4.0);
    ${atmo ? `if (land == 1 && feat == 0) {
      col = seaShade(n, rd, wp, t, east, north);
      T = 290.0;
      gains = vec4(0.1, 0.3, 0.0, 1.0);
    } else` : ''} if (feat == 2) {
      // 建物の壁：視線に向き合う鉛直の面
      vec3 hor = rd - up * dot(rd, up);
      col = ls_facade(n, -normalize(hor), wp, -rd);
      T = 288.0;
      gains = vec4(0.5, 0.55, 0.0, 1.0);
    } else {
      col = shadeGround(n, -rd, wp, T, gains);
    }
    ${regime === 'temperate' ? `// 山の雪（雪線は緯度で 0.5 + 4.5 cos² φ km：赤道 5 km・35° で 3.5 km・アルプス 2.7 km の目安）[ILLUSTRATIVE]
    if (feat == 3) {
      float sl = 0.5 + 4.5 * (1.0 - uStandSite.y * uStandSite.y);
      col *= mix(1.0, 3.2, smoothstep(sl - 0.15, sl + 0.25, mtZ + 0.4 * (p1FbmRot(vec3(hz * 40.0, el * 300.0), 3) - 0.5)));
    }` : ''}
    col *= shadeF;
    // 空の近い天体の光（地球照・月明かり、ADR 0036）。夜の明るさの尺度（月のない夜の照度 = 太陽の約 2×10⁻⁸ が夜の地面の基準）へ、
    // 目の順応の圧縮 (E / E_night)^0.4 で移す（満月の夜は月のない夜の約 7 倍、月から見た満ちた地球の光は約 24 倍に見える）[ILLUSTRATIVE]
    {
      vec3 Eb = sf_skyBodyLight(ro, n);
      col += NIGHT_GROUND_ALBEDO * AIRGLOW_ZENITH * uSkyGain * 2.0 * pow(Eb / 2e-8, vec3(0.4)) * normalize(starColor() + 1e-6) * 1.732;
    }
    ${atmo ? `// 町の夜の地面・壁は街灯で照らされる [ILLUSTRATIVE]
    if (land == 3) col += (feat == 2 ? 0.03 : 0.12) * LP_ZENITH * uSkyGain * 3.0 * LP_COLOR * nightF;` : ''}
    ${atmo ? `// 夜の地面：夜光と星明かりの照度（夜光の天頂の明るさ × π の半分くらい）で薄く照らす
    col += NIGHT_GROUND_ALBEDO * AIRGLOW_ZENITH * uSkyGain * 2.0 * AIRGLOW_COLOR;` : ''}
    col *= nightGainAt(up);
    // 火球の光で照らす（昼の尺度、平均の反射率 0.15）[APPROXIMATION]
    if (uFlash.w > 0.0) col += 0.15 * SUN_E * uFlash.w * max(dot(n, uFlash.xyz), 0.0) * vec3(1.0, 0.95, 0.85);
    vec3 q = rotY(n, -uSpin);
    col *= mix(1.0, 0.7 + 0.6 * p1FbmRot(q * k + uSeed, 4), near * 0.8) * mix(1.0, 0.75 + 0.5 * p1FbmRot(q * (k / 30.0) + uSeed.zxy, 4), mid * 0.6);
    // 丘は少し暗く（斜面の陰影の平均）
    if (feat == 1) col *= 0.8;
    // 窓の明かり（夜）。1 階が 3 画素より小さいときは平均の明るさ（灯る割合 0.3 × 窓の面積 0.3）
    if (feat == 2) {
      float nc = floor(3.0 + 5.0 * ls_hash(bld.z + 11.0));
      vec2 cw = vec2(bld.w * nc, (hKm + el * bld.y) / FLOOR_KM);
      vec2 ci = floor(cw);
      vec2 cf = fract(cw);
      float inWin = step(0.2, cf.x) * step(cf.x, 0.8) * step(0.3, cf.y) * step(cf.y, 0.8);
      float lit = step(ls_hash2(ci + bld.z * 0.123), 0.3);
      float px = (FLOOR_KM / bld.y) / uPixelAngle;
      float wl = nearRow ? mix(0.09, inWin * lit, smoothstep(2.0, 4.0, px)) : 0.09;
      vec3 wc = ls_hash2(ci + bld.z * 0.71) < 0.3 ? vec3(0.85, 0.9, 1.0) : vec3(1.0, 0.75, 0.45);
      col += WINDOW_L * wl * wc * nightF;
    }
  }
  // 視線の大気：地面の大気遠近法（地面まで、標本は地面の側に寄せる）と空の散乱（大気の上端まで、足元の側に寄せる）を
  // 1 回の at_scatter で（ADR 0053）。地面の色は大気を通る前の値なので、雪・むら・夜の明かりも透過率の内側に入る
  vec3 tv = vec3(1.0);
  ${
    atmo
      ? `vec2 top = at_sphere(ro, rd, AT_TOP);
  float scA = 0.0;
  float scB = max(top.y, 0.0);
  int scW = 2;
  if (SF_GROUND(ground)) {
    scA = max(top.x, 0.0);
    scB = length(wp - ro);
    scW = 1;
  }
  vec3 ins = at_scatter(ro, rd, scA, scB, uSunDir, uAtmoSteps, scW, tv);`
      : ''
  }
  if (SF_GROUND(ground)) {
    ${atmo ? 'col = col * tv + ins * SUN_E * AT_PI * starColor();' : ''}
    if (uBand == 4) col = vec3(infrared(max(T, 0.25 * uTss)));
    col = bandMix(col, gains) * eyeGain;
  } else {
    col = vec3(0.0);
    ${
      atmo
        ? `
    ${regime === 'temperate' || regime === 'icy' ? `// 薄明光線・反薄明光線（ADR 0045）：雲の影の中の空気の分を引く
    if (uBand != 4) ins = max(ins - crepuscularLoss(ro, rd, east, north, max(top.y, 0.0)), vec3(0.0));` : ''}
    col = ins * SUN_E * AT_PI * starColor();
    // 太陽のまわりの光暈（塵・水滴の前方への回折、K E / θ²、ADR 0042 追記）。見えている円盤の割合で弱まるので、部分日食では
    // 隠れ残った光がコロナより明るく、皆既の直前に初めてコロナが勝つ。tv は視線の透過率（太陽の近くでは太陽への透過率とほぼ同じ）
    {
      float thA = atan(length(cross(rd, uSunDir)), dot(rd, uSunDir));
      float visA = uOccN > 0 ? at_eclipse(ro, uSunDir, uSunRadius) : 1.0;
      col += min(AT_PI * ${AUREOLE_K.toExponential(3)} * SUN_E / max(thA * thA, uSunRadius * uSunRadius), SUN_DISC_MAX) * visA * starColor() * tv;
    }`
        : ''
    }
    vec3 scat = col;
    // 日食の遮蔽天体（月）の円盤：覆う割合 occ と、その面の明るさ moonL（ADR 0029）
    vec3 moonL;
    float occ = sf_occluders(ro, rd, moonL);
    // 恒星の円盤（周縁のぼかしは 1 画素）
    float a = atan(length(cross(rd, uSunDir)), dot(rd, uSunDir));
    float disc = 1.0 - smoothstep(uSunRadius - uPixelAngle, uSunRadius + uPixelAngle, a);
    // 円盤は表示の上限で切ってあるので目の順応を掛けない（掛けるとにじみで欠けた形が消える）
    vec3 discL = disc * (1.0 - occ) * min(SUN_E / max(uSunRadius * uSunRadius, 1e-8), SUN_DISC_MAX) * starColor() * tv / eyeGain;
    col += discL;
    // 火球と煙の痕（ADR 0039）
    if (uFlash.w > 0.0) {
      vec3 fbL = sf_fireball(rd, skyFp) * tv;
      col += fbL;
      // 火球は速く動くので TAA の履歴を使わない（流星と同じ反応マスク）
      gReact = max(gReact, smoothstep(0.02, 0.5, dot(fbL, vec3(0.2126, 0.7152, 0.0722))));
    }
    if (uTrailN > 1) col += sf_trail(ro, rd) * tv;
    // コロナと彩層（月に隠されない所だけ。昼の空・太陽のまわりの光暈より暗いので、皆既のときだけ見える）
    if (uOccN > 0) col += sf_corona(rd, a) * (1.0 - occ) * tv;
    col += moonL * occ * tv;
    // 星空の見え方は空の明るさへの目の順応で決める：昼の空（表示の輝度 ~0.1 以上）では見えず、薄明で現れる [APPROXIMATION]。
    // 背景のキューブマップの明るさは演出の単位なので、恒星の円盤と同じ物理の比（約 10⁻¹¹）にはしない
    float skyY = dot(scat, vec3(0.2126, 0.7152, 0.0722));
    float adapt = 1.0 / (1.0 + skyY * skyY / (STAR_ADAPT_Y * STAR_ADAPT_Y));
    col = uBand == 4 ? vec3(0.0) : bandMix(col, vec4(0.2, 1.1, 0.02, 0.0)) * eyeGain;
    // 光害（町、ADR 0034）
    vec3 lp = vec3(0.0);
    ${atmo ? `if (land == 3 && uBand == 0) {
      lp = LP_ZENITH * uSkyGain * (1.0 + 2.0 * exp(-max(el, 0.0) / 0.12)) * LP_COLOR;
      col += lp;
    }` : ''}
    // 星空・ほかの天体（帯域の扱いはキューブマップの側）
    float ng = nightGainAt(up);
    // 星の瞬き（大気のある天体、可視光）：エアマス X の瞬きの強さ（Young 1967 の X^1.75 則、BH の地表視点と同じ scintillation.ts）[APPROXIMATION]
    vec4 scint = vec4(0.0);
    ${atmo ? `if (uBand == 0 && el > 0.0) {
      float X = p1Airmass(el);
      float sI = p1ScintIndex(X);
      scint = vec4(sqrt(log(1.0 + sI * sI)), p1ScintChroma(X), uTime, 0.0);
    }` : ''}
    vec3 skyL = max(p1Sky(skyD, skyFp, skyFp, 1.0, uBand, scint) * uSkyGain, vec3(0.0));
    // 暗順応の増幅は暗い光（天の川・暗い星）にだけ効かせる：L + (g − 1) L / (1 + L / L_k)、L_k = 0.05。
    // 明るい星まで 4 倍にするとブルームで大きな玉ににじんだ [ILLUSTRATIVE]
    skyL += (ng - 1.0) * skyL / (1.0 + skyL / 0.05);
    // 光害の空では、背景との明るさの比（コントラスト）が小さい淡い光（天の川・暗い星）が見えなくなる。明るい星の点は残る [APPROXIMATION]
    if (land == 3) skyL *= smoothstep(0.1, 1.0, ls_lum(skyL) / max(ls_lum(lp), 1e-9));
    // 流星（ADR 0030）：星と同じ表示の尺度で、暗順応・大気の透過を同じに受ける
    if (uMetN > 0 && uBand == 0) {
      vec3 met = sf_meteors(ro, rd, skyFp) * uSkyGain;
      skyL += met;
      // 一瞬の光なので TAA の履歴を使わない（アルファで知らせる、hdrPostPipeline の反応マスク）
      gReact = smoothstep(0.002, 0.03, dot(met, vec3(0.2126, 0.7152, 0.0722)));
    }
    // 空の近い天体の円盤（ADR 0036）：後ろの星空を隠す
    vec3 bodyL;
    float kb = sf_skyBodies(ro, rd, skyFp, bodyL);
    skyL *= 1.0 - kb;
    col += skyL * tv * adapt * (1.0 - occ);
    // 点の天体の実際の光の量（ADR 0051）：奥の点は円盤に隠れる
    if (uMetN > 0) {
      vec3 ptF;
      vec3 ptB = sf_pointBodies(ro, rd, skyFp, ptF);
      bodyL += ptB * (1.0 - kb) + ptF;
    }
    if (uBand != 4) col += bodyL * tv * (1.0 - occ) * eyeGain;
    ${atmo ? `{
      // 大気光：高さ H の層を見上げる道のりの比 1/√(1 − (R/(R+H))² cos² el)
      float Rk = uRadiusKm;
      float kk = Rk / (Rk + AIRGLOW_H_KM);
      float ce = cos(max(el, 0.0));
      float vr = 1.0 / sqrt(max(1.0 - kk * kk * ce * ce, 1e-3));
      col += AIRGLOW_ZENITH * uSkyGain * vr * AIRGLOW_COLOR * tv * adapt * (1.0 - occ) * ng * (uBand == 0 ? 1.0 : 0.0);
    }` : ''}
    ${regime === 'temperate' ? `// オーロラ（ADR 0047）：夜光・星と同じ夜の尺度（空の明るさへの順応・暗順応・視線の透過）。雲はこの後で重なる
    if (uAuroraKp >= 0.0 && uBand == 0) {
      col += au_groundIntegrate(ro, rd, interleavedGradientNoise(gl_FragCoord.xy + uFrame * 5.588)) * uSkyGain * tv * adapt * (1.0 - occ) * ng;
    }` : ''}
  }
  // 雲（地上から見上げる空、降りる途中に雲底より上から見下ろす地面も、ADR 0052）
  ${regimeHasSurfaceClouds(regime) ? `#if SF_PASS == 0
  if (!(onSphere || feat != 0) || uEyeH * uRadiusKm > CL_BASE) {${SURFACE_CLOUDS}
  }
#endif` : ''}
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0 - gReact);
#endif
}
`;
}
