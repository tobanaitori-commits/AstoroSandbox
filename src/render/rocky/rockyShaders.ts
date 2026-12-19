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
 *   gas・ice  ：ガス惑星・氷惑星の雲頂（1 bar）を地面として、その上の H₂ の大気（氷惑星はメタンが赤を吸う）。立つときだけ（ADR 0058）
 * 衛星（ADR 0058）：見分けた衛星は uLook* の色・模様（moonLooks.ts）で大気なし・薄い大気の地表を塗りかえる
 * 共通：
 *   - 溶岩：直下点の温度 T_ss から各点の T = T_ss μ₀^(1/4)。岩の固相線（1400 K）を超えた所が溶ける [APPROXIMATION]。
 *     熱放射は反射光と同じ単位で B_λ(T) / (希釈係数 × B_λ(T⋆))（代表波長 680, 550, 440 nm のプランクの比）[ESTABLISHED]
 *   - 光源の色：恒星の有効温度の黒体の色（太陽 5772 K で白）[APPROXIMATION]
 *   - 地形・海陸・雲の模様：fBm の演出 [ILLUSTRATIVE]。惑星ごとに uSeed でずらす
 */
import { SKY_BODY_MAX } from '../sandbox/skyBodies';
import { CITY_ROOF_M } from '../../world/standSite';
import { GLSL_EARTH } from './earthTexture';
import { GLSL_MOON } from './moonTexture';
import { GLSL_PLANET_MAPS } from './planetMapTexture';
import { RING_TAU } from '../compact/compactShaders';
import { GLSL_ICE_GIANT } from '../compact/iceGiantGlsl';
import { CLOUD_EDGE, GLSL_CLOUD_AMOUNT } from './cloudAmount';
import { GLSL_CLOUD_WEATHER } from './cloudWeather';
import { GLSL_STRATOCUMULUS } from './stratocumulus';
import { AURORA_SPACE_GAIN, AURORA_STEPS_SPACE, GLSL_AURORA } from './auroraGlsl';
import { AURORA_BOTTOM_KM } from '../../physics/aurora';
import { EARTH_ATMOSPHERE, GAS_GIANT_ATMOSPHERE, ICE_GIANT_ATMOSPHERE, MARS_ATMOSPHERE, VENUS_CLOUD_TOP_ATMOSPHERE, type AtmosphereParams } from '../../physics/atmosphereScattering';
import type { PlanetRegime } from '../../physics/planetClimate';
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { AT_IRR_TEX_H, AT_IRR_TEX_W, AT_IRR_UMBRA_ROW, GLSL_ECLIPSE, MAX_OCCLUDERS, atmosphereGlsl } from '../atmosphere/atmosphereGlsl';
import { UMBRA_LUT_H, UMBRA_LUT_W, UMBRA_LUT_Y0, UMBRA_LUT_Y1 } from '../../physics/umbraLight';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';
import { METEOR_MAX } from '../sandbox/meteorView';
import { STAR_MAG_GAMMA, STAR_P0 } from '../../physics/starCatalog';
import { AUREOLE_K, AUREOLE_SPOTS_MAX, LENS_GLARE_K, SHADOW_ENLARGEMENT, UMBRA_CENTER_LIGHT, UMBRA_EDGE_GAIN } from '../../physics/eclipse';

/** 区分ごとの大気（airless は大気なし） */
export const REGIME_ATMOSPHERE: Record<PlanetRegime, AtmosphereParams | null> = {
  airless: null,
  thin: MARS_ATMOSPHERE,
  temperate: EARTH_ATMOSPHERE,
  icy: EARTH_ATMOSPHERE,
  runaway: VENUS_CLOUD_TOP_ATMOSPHERE,
  gas: GAS_GIANT_ATMOSPHERE,
  ice: ICE_GIANT_ATMOSPHERE,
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
// 光暈を出す光の点（ADR 0029 追記 2026-12-16）：見えている円盤をまとめた向きと重み（和 1）。0 個なら太陽の中心、−1 なら光暈なし（皆既）
uniform vec4 uAur[${AUREOLE_SPOTS_MAX}];
uniform int uAurN;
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
// 高さのある点 p（中心から、半径の単位）の面の照度。太陽の透過率はその点の高さで求めるので、高い峰ほど地平線の下の太陽まで見える
// （観測者の所で日が沈んでも峰だけ夕日に染まる：アルペングロー）。sunSh は地形の影（直達光だけに掛ける）
vec3 groundIllumAt(vec3 p, vec3 nb, vec3 sunDir, float sunSh) {
  vec3 n = normalize(p);
  vec3 sunAt = at_sunTransmittance(p, sunDir);
  return sunAt * max(dot(nb, sunDir), 0.0) * sunSh + at_skyIrradiance(dot(n, sunDir)) * at_skyVis(p, sunDir);
}
vec3 groundIllum(vec3 n, vec3 nb, vec3 sunDir) {
  return groundIllumAt(n * 1.00002, nb, sunDir, 1.0);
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
  // 見分けた衛星（ADR 0058）：表の色・模様、クレーターの起伏の強さ
  if (uLookOn > 0.5) {
    nb = bumpNormal(n, grad * uLookP.y, 1.0);
    albedo = lookAlbedo(q, fresh);
  }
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
  // 月に大気を加えた場合も月の地図・地形を保つ
  if (uMoon * uMoonOn > 0.5) {
    vec4 ms = moonSample(q, -1.0);
    float h2 = 0.0;
    vec3 g2 = vec3(0.0);
    float f2 = 0.0;
    craterField(q, 61.0, 0.25, h2, g2, f2);
    craterField(q, 190.0, 0.3, h2, g2, f2);
    nb = bumpNormal(rotY(ms.yzw, uSpin), rotY(g2, uSpin), 1.0);
    albedo = vec3(ms.x) * vec3(1.03, 1.0, 0.95) * (0.92 + 0.16 * p1FbmRot(q * 400.0 + uSeed, 2));
  }
  // 見分けた衛星（ADR 0058、タイタン）：もやの球は地形を出さない
  if (uLookOn > 0.5) {
    albedo = lookAlbedo(q, 0.0);
    if (uLookQ.w > 0.5) nb = n;
  }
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
  vec3 nb = n;
  vec3 illum = groundIllum(n, n, uSunDir) * SUN_E * starColor();
  float mu0s = dot(n, uSunDir);
#ifdef ROCKY_NO_CLOUDS
  // 宇宙から見る面を地面と雲に分けたとき（ADR 0093）の地面のプログラム：雲・雲の影・雲で弱まる街の明かりは雲のプログラム（rockyCloudFragment）が重ねる
  float cloud = 0.0;
  vec3 col = albedo * illum;
#else
  vec3 cwq;
  float cloudT = cloudCoverW(n, cwq) * (1.0 - gSurfaceView);
  float veil = gSurfaceView > 0.999 ? 0.0 : cloudVeil(n, cwq) * (1.0 - gSurfaceView);
  float cloud = 1.0 - (1.0 - cloudT) * (1.0 - veil);
  // 雲の影：地表から太陽へ向かう光線が雲の層（高さ CLOUD_H）を通る点の雲の量 [APPROXIMATION]
  float shadow = mu0s > 0.0 ? cloudCover(normalize(n + uSunDir * (CLOUD_H / max(mu0s, 0.08)))) : 0.0;
  vec3 col = albedo * illum * (1.0 - 0.75 * shadow * (1.0 - cloud));
#endif
  // 海面の鏡面反射（Cox & Munk 1954、風速 7 m/s）[APPROXIMATION]
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(n, H), 1e-4);
  float s2 = 0.003 + 0.00512 * 7.0;
  float tan2 = (1.0 - nh * nh) / (nh * nh);
  float slope = exp(-tan2 / s2) / (3.14159265 * s2 * nh * nh * nh * nh);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float glint = slope * fres / (4.0 * max(mu, 0.05)) * max(dot(n, uSunDir), 0.0);
  col += at_sunTransmittance(n * 1.00002, uSunDir) * SUN_E * starColor() * glint * water;
#ifndef ROCKY_NO_CLOUDS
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
#endif
  ${regime === 'temperate' ? `// 夜の街の明かり（Black Marble、ADR 0041）：雲が光を散らして弱める（厚い雲で約 15% が抜ける）[APPROXIMATION]。
  // 地表に立つときは足もとの地面には出さない（町の明かりは風景「町」が描く）
  if (uEarth * uEarthOn > 0.5 && gSurfaceView < 0.999) col += cityNightDisplay(earthLights(q, -1.0) * SUN_E * (1.0 - 0.85 * cloud), mu0s) * (1.0 - gSurfaceView) * gCityScale;` : ''}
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
    case 'gas':
    case 'ice':
      return /* glsl */ `
  // ガス惑星・氷惑星の雲頂（ADR 0058）：1 bar の高さを地面とする。色は外から見たときと同じ地図・縞・色、
  // 近くの雲の塊（対流の雲、数百〜数 km）のむらは作ったもの [ILLUSTRATIVE]
  vec3 albedo;
  if (uGasMap > 2.5) albedo = iceGiantAlbedo(q, uGasMap);
  else if (uGasMap > 1.5) albedo = pmSaturn(q.y);
  else if (uGasMap > 0.5 && uPlanetMapsOn.y > 0.5) albedo = pmJupiter(q, -1.0);
  else {
    float glat = asin(clamp(q.y, -1.0, 1.0));
    float gturb = p1FbmRot(vec3(q.x * 2.5, q.y * 9.0, q.z * 2.5) + uSeed, 5) - 0.5;
    float gz = clamp(0.5 + 0.26 * sin(17.0 * (glat + 0.05 * gturb)) + 0.35 * gturb, 0.0, 1.0);
    albedo = ${regime === 'ice' ? 'iceGiantAlbedo(q, 5.0)' : 'mix(vec3(0.52, 0.36, 0.21), vec3(0.93, 0.83, 0.6), gz)'};
  }
  float puff = p1FbmRot(q * 900.0 + uSeed, 4);
  float puff2 = p1FbmRot(q * 9000.0 + uSeed.yzx, 3);
  // 対流の雲の塊：明るい頂と、すき間の暗い深い所（数十 km と数 km の 2 つの尺度）
  float billow = smoothstep(0.32, 0.72, puff) * 0.75 + 0.25 * smoothstep(0.3, 0.7, puff2);
  albedo *= 0.62 + 0.5 * billow;
  ${
    regime === 'ice'
      ? `// 外から見た青緑の多くは雲頂より上のメタンの吸収（ICE_GIANT_ATMOSPHERE が受け持つ）なので、雲頂そのものは白に寄せる
  albedo = mix(albedo, vec3(dot(albedo, vec3(0.3333))) * 1.15, 0.55);`
      : ''
  }
  vec3 nb = n;
  vec3 col = albedo * groundIllum(n, n, uSunDir) * SUN_E * starColor();
  col = aerial(col, vWorld, V);
  // 雲頂の温度：木星 1 bar で約 165 K、天王星で約 76 K
  float T = ${regime === 'ice' ? '76.0' : '165.0'};
  vec4 gains = vec4(0.3, 1.0, 0.0, 1.0);
`;
  }
}

/** 雲の量（地球型・凍結）。雲の層の高さ CLOUD_H は約 10 km（惑星の半径 6371 km に対して）[ILLUSTRATIVE の模様] */
function cloudGlsl(regime: PlanetRegime): string {
  return /* glsl */ `
${GLSL_CLOUD_AMOUNT}
${GLSL_CLOUD_WEATHER}
${regime === 'temperate' ? GLSL_STRATOCUMULUS : ''}
const float CLOUD_H = 0.0016;
// 雲の模様（cloudWeather.ts）：温帯低気圧と台風のねじれ・目・らせんの帯（ADR 0105）→ 帯状の風のずれ（経度を緯度で回す）→ 2 段のドメインワーピング → fBm。
// 緯度ごとの多さ（熱帯収束帯・亜熱帯の晴れ・嵐の通り道）を足す。veil は巻雲のための歪んだ位置 wq を返す
float cloudPattern(vec3 n, out vec3 wq) {
  vec3 cq = rotY(n, -(uSpin * 1.04 + 0.002 * uTime));
  float core, storm;
  cq = cwStorms(cq, uSeed.x, core, storm);
  cq = rotY(cq, cwZonalShear(asin(clamp(cq.y, -1.0, 1.0))));
  vec3 p = cq * 0.8 + uSeed.yzx;
  vec2 w1 = vec2(p1FbmRot(p, 3), p1FbmRot(p + 5.2, 3)) - 0.5;
  vec3 p2 = cq * 1.3 + vec3(w1.x, 0.5 * (w1.x + w1.y), w1.y) * 1.4 + uSeed.zxy;
  vec2 w2 = vec2(p1FbmRot(p2, 3), p1FbmRot(p2 + 3.1, 3)) - 0.5;
  wq = cq + vec3(w1.x, 0.5 * (w1.x + w1.y), w1.y) * 0.35 + vec3(w2.y, 0.5 * (w2.x - w2.y), w2.x) * 0.45;
  float c = p1FbmRot(vec3(wq.x, wq.y * 1.8, wq.z) * 0.6 + uSeed, 6);
  c += 0.12 * (p1FbmRot(wq * 3.4 + uSeed.zxy, 4) - 0.5);
  return c + cloudLatitudeBias(asin(clamp(n.y, -1.0, 1.0))) + storm;
}
// 厚い雲（積雲・層積雲・前線の雲）の量：観測地のまわりだけ雲の量のスライダー（uCloudAmount、既定 0.5 = そのまま）で動かす
float cloudCoverW(vec3 n, out vec3 wq) {
  float pat = cloudPattern(n, wq);
  float deck = 0.0;
  ${
    regime === 'temperate'
      ? `// 地球の画像があれば、明るい乾燥地（砂漠：サハラの雲量は 10〜20%）で雲を減らす [APPROXIMATION]
  if (uEarth * uEarthOn > 0.5) {
    vec4 es = earthSampleLod(rotY(n, -uSpin), 3.0);
    float desert = (1.0 - es.a) * smoothstep(0.12, 0.3, dot(es.rgb, vec3(0.2126, 0.7152, 0.0722))) * smoothstep(0.85, 1.2, es.r / max(es.b, 1e-3) * 0.5);
    pat -= 0.16 * desert;
    // 大陸の西岸沖の層積雲（ADR 0107、stratocumulus.ts）：海の上だけ。閉じた細胞の明暗のむらを付ける
    deck = scDeck(rotY(n, -uSpin)) * smoothstep(0.4, 0.9, es.a);
  }`
      : ''
  }
  float c = smoothstep(${regime === 'icy' ? '0.56, 0.74' : '0.5, 0.63'}, pat);
  // 散らばる小さな積雲（ADR 0106）：貿易風の積雲・晴天積雲・層積雲のちぎれ。亜熱帯の海を含めどの緯度にも細かく散らばり、
  // 厚い雲の少ない所でも海が真っ青にならない。大きな模様の少し多い所に寄せる [ILLUSTRATIVE]
  float sc = p1FbmRot(wq * 16.0 + uSeed.yxz * 3.0, 3) + 0.6 * (pat - 0.5);
  c = max(c, 0.35 * smoothstep(0.6, 0.74, sc));
  if (deck > 0.01) {
    float cells = smoothstep(0.3, 0.7, p1FbmRot(rotY(n, -uSpin) * 90.0 + uSeed.zxy, 3));
    c = max(c, smoothstep(0.15, 0.6, deck) * (0.55 + 0.35 * cells));
  }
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
  const lava = regime !== 'runaway' && regime !== 'gas' && regime !== 'ice';
  return /* glsl */ `
// 地表に立つときの溶岩の割れ目の近景（外から見るときは使わない）
float gCrackK = 0.0;
float gCrackW = 0.0;
// 地表に立つときの日食の目の順応（ADR 0029、rockySurfaceFragment が決める）
float gEyeGain = 1.0;
// 地表に立つとき 1：地面に宇宙から見た雲の白さを混ぜない（雲はボリュームで描く。混ぜると曇りの日に地面が白くなった）。雲の影は残す。
// 高い所（雲の層より上）から見下ろすとき（ADR 0091 追記）は、ボリュームの雲が届かない遠い地面ほど 0 へ（宇宙から見た雲と街の明かりを混ぜる）
float gSurfaceView = 0.0;
// 街の明かりに掛ける倍率：地表に立つときは後で暗順応（nightGainAt、最大 4 倍）を掛けるので、宇宙から見たときと同じ明るさに戻す
float gCityScale = 1.0;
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
  // 環の影（立っている惑星自身の環、ADR 0068 拡張）：直接光の向きに環の面 y = 0 があるとき減衰
  if (uSelfRing > 0.5 && abs(uSunDir.y) > 1e-3) {
    float sSelf = -n.y / uSunDir.y;
    if (sSelf > 0.0) {
      float shSelf = exp(-ringTauScaled(length(n.xz + sSelf * uSunDir.xz), -0.02, uSelfRingParams) / abs(uSunDir.y));
      col *= mix(0.22, 1.0, shSelf);
    }
  }
  outT = T;
  outGains = gains;
  return col;
}
`;
}

function fragmentPrelude(regime: PlanetRegime, clouds = true): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  return /* glsl */ `
${HEADER}
${atmo ? atmosphereGlsl(atmo, { eclipse: true, dynamic: true }) : GLSL_ECLIPSE}
${atmo ? ATMO_HELPERS : ''}
${GLSL_EARTH}
${GLSL_MOON}
${GLSL_PLANET_MAPS}
${RING_TAU}
uniform float uPlanetMap; // 近接描画の地図（ADR 0050）：1 火星
// ガス惑星・氷惑星の雲頂（ADR 0058）：0 作った模様・1 木星・2 土星・3 天王星・4 海王星・5 ほかの氷惑星
uniform float uGasMap;
uniform float uSelfRing;
uniform float uSelfOblate;
uniform vec4 uSelfRingParams;
${GLSL_ICE_GIANT}
// 衛星の見た目（ADR 0058、moonLooks.ts）。P = (暗い地形の割合, クレーター, 光条, 筋)、Q = (火山, 二色, 極冠 0/1/−1/2, もや)
uniform float uLookOn;
uniform vec3 uLookBright;
uniform vec3 uLookDark;
uniform vec4 uLookP;
uniform vec4 uLookQ;
uniform vec3 uLookLine;
uniform vec3 uLookCap;
vec3 lookAlbedo(vec3 q, float fresh) {
  // もやの球（タイタン）：なめらかな色、北半球が少し暗い
  if (uLookQ.w > 0.5) {
    return mix(uLookBright, uLookDark, smoothstep(0.1, 0.7, q.y)) * (0.98 + 0.04 * p1FbmRot(vec3(q.x, q.y * 8.0, q.z) * 1.5 + uSeed, 3));
  }
  float thr = 0.62 - 0.24 * uLookP.x;
  float darkM = uLookP.x > 0.0 ? smoothstep(thr - 0.03, thr + 0.03, p1FbmRot(q * 0.6 + uSeed, 5)) : 0.0;
  vec3 a = mix(uLookBright, uLookDark, darkM) * (0.9 + 0.2 * p1FbmRot(q * 3.0 + uSeed, 3));
  // 筋：曲がった細い線の 2 つの尺度
  if (uLookP.w > 0.0) {
    float l1 = 1.0 - abs(2.0 * p1FbmRot(q * 2.2 + uSeed.yzx, 4) - 1.0);
    float l2 = 1.0 - abs(2.0 * p1FbmRot(q * 5.0 + uSeed.zxy, 3) - 1.0);
    float line = max(smoothstep(0.955, 0.985, l1), 0.6 * smoothstep(0.965, 0.99, l2));
    a = mix(a, uLookLine, uLookP.w * line);
  }
  // 火山（イオ）：赤い堆積の輪と黒い火口
  if (uLookQ.x > 0.0) {
    float v = p1FbmRot(q * 4.0 + uSeed.zyx, 4);
    a = mix(a, uLookDark * 1.2, uLookQ.x * 0.6 * smoothstep(0.64, 0.68, v));
    a = mix(a, vec3(0.05, 0.035, 0.025), uLookQ.x * smoothstep(0.7, 0.73, v));
  }
  // 二色の半球（イアペトゥス）：進む側（体固定の +x）が暗い。極は明るいまま
  if (uLookQ.y > 0.0) {
    float k = smoothstep(-0.15, 0.25, q.x + 0.15 * (p1FbmRot(q * 3.0 + uSeed, 3) - 0.5));
    a = mix(a, uLookDark, uLookQ.y * k * (1.0 - smoothstep(0.75, 0.9, abs(q.y))));
  }
  // 極冠
  if (uLookQ.z != 0.0) {
    float edge = 0.72 + 0.08 * (p1FbmRot(q * 2.0 + uSeed, 3) - 0.5);
    float north = smoothstep(edge, edge + 0.05, q.y);
    float south = smoothstep(edge, edge + 0.05, -q.y);
    float cap = uLookQ.z > 1.5 ? max(north, south) : uLookQ.z > 0.0 ? north : south;
    a = mix(a, uLookCap, cap);
  }
  // 新しいクレーターと光条
  a += uLookBright * 0.8 * uLookP.z * min(fresh, 1.0);
  return a;
}
${clouds && (regime === 'temperate' || regime === 'icy') ? cloudGlsl(regime) : ''}
${GLSL_AURORA}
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
    // 小さい角は級数で（D3D11 の asin は小角で約 12″ ずれる。at_eclipse と同じ、ADR 0029 追記 2026-12-16）
    float sbm = min(1.0, uOcc[i].w / lm);
    float beta = sbm < 0.1 ? sbm * (1.0 + sbm * sbm * (0.16666667 + sbm * sbm * 0.075)) : asin(sbm);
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
// ── Hα フィルター（ADR 0089）：線の中心（656.3 nm、幅 0.05 nm 程度）だけを通す太陽望遠鏡のフィルター ──────────
// 明るさは円盤の中心 = 1 の相対値。彩層の網目・明るい活動領域（プラージュ）・黒点・暗いフィラメント、縁の外のスピキュールの縁取りと紅炎。
// 紅炎の線の中心の明るさは円盤の約 1〜3 割（Tandberg-Hanssen 1995, The Nature of Solar Prominences）。網目の大きさ約 3 万 km（0.04 R☉）。
// 模様の配置・形は [ILLUSTRATIVE]。北は位置角の基準 e2（太陽の自転軸の向きは使わない）
vec2 ha_frame(vec3 rd, vec3 sunO, out float r) {
  vec3 ax = abs(sunO.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 e1 = normalize(cross(ax, sunO));
  vec3 e2 = cross(sunO, e1);
  float a = atan(length(cross(rd, sunO)), dot(rd, sunO));
  vec3 perp = rd - sunO * dot(rd, sunO);
  vec2 d2 = vec2(dot(perp, e1), dot(perp, e2));
  float l = length(d2);
  r = a / max(uSunRadius, 1e-9);
  return l > 1e-12 ? d2 / l * r : vec2(0.0);
}
float ha_disc(vec2 p) {
  float r2 = dot(p, p);
  float mu = sqrt(max(1.0 - r2, 0.0));
  // 球の面の点（縁では模様が縮んで見える）
  vec3 q = vec3(p, mu);
  float n1 = p1FbmRot(q * 9.0 + uSeed, 4);
  float net = smoothstep(0.55, 0.95, 1.0 - abs(2.0 * n1 - 1.0));
  float mott = p1FbmRot(q * 24.0 + uSeed.yzx, 3);
  float I = 0.5 + 0.38 * net + 0.42 * (mott - 0.5);
  // 活動領域（緯度 ±10〜35°）：明るいプラージュと、その中の黒点
  float act = smoothstep(0.58, 0.74, p1FbmRot(q * 0.8 + uSeed.zxy * 1.7, 3)) * exp(-pow((abs(q.y) - 0.35) / 0.17, 2.0));
  I += 0.38 * act * smoothstep(0.4, 0.8, p1FbmRot(q * 4.0 + uSeed.yxz, 3));
  float spot = act * smoothstep(0.7, 0.8, p1FbmRot(q * 2.6 + uSeed * 1.3, 3));
  I *= 1.0 - 0.8 * spot;
  // フィラメント（円盤の上に見える紅炎）：細く曲がった暗い筋
  float f = p1FbmRot(vec3(q.x * 0.7, q.y * 1.8, q.z * 0.7) + uSeed.zyx * 2.1, 4);
  float fil = (1.0 - smoothstep(0.0, 0.018, abs(f - 0.5))) * smoothstep(0.55, 0.7, p1FbmRot(q * 0.6 + uSeed.xzy * 0.7, 2));
  I *= 1.0 - 0.6 * fil;
  // 線の中心では周縁減光が弱い（Hα の彩層）[APPROXIMATION]
  return I * (0.78 + 0.22 * mu);
}
float ha_limb(vec2 p, float r) {
  float h = r - 1.0;
  if (h <= 0.0 || h > 0.2) return 0.0;
  float phi = atan(p.y, p.x);
  vec2 cs = vec2(cos(phi), sin(phi));
  // スピキュールの縁取り（高さ約 1 万 km = 0.015 R☉ の細い草むら）
  float spk = p1FbmRot(vec3(cs * 22.0, h * 18.0) + uSeed, 3);
  float fringe = exp(-h / 0.007) * (0.25 + 0.5 * spk);
  // 紅炎：縁のところどころ（位置角の 1 次元の模様）、高さ 0.02〜0.13 R☉、縦の細い筋とループ
  float where = smoothstep(0.58, 0.72, p1FbmRot(vec3(cs * 0.3, 0.0) + uSeed.yzx, 4));
  float hmax = 0.02 + 0.11 * p1FbmRot(vec3(cs * 0.9, 1.7) + uSeed.zxy, 3);
  float body = where * (1.0 - smoothstep(0.5 * hmax, hmax, h));
  float strands = p1FbmRot(vec3(cs * 6.0 + vec2(h * 4.0, 0.0), h * 3.0) + uSeed.xzy, 4);
  float prom = body * smoothstep(0.35, 0.7, strands) * 0.3;
  return 0.6 * fringe + prom;
}
`;

/**
 * 宇宙から見る面の分け方（ADR 0093）：雲と円盤の上のオーロラを別のプログラムにして、地面のプログラムを軽くする。
 *   clouds：false なら雲を描かない（雲は rockyCloudFragment が重ねる）。地球型・凍結の区分だけ意味がある
 *   aurora：false なら円盤の上のオーロラを描かない（大気の縁のプログラムが auroraOverDisc で描く）
 * 出力を LDR に符号化するとき（後から足し合わせられない）は今までどおり 1 本（clouds・aurora とも true）
 */
export interface RockySpaceSplit {
  clouds: boolean;
  aurora: boolean;
}

/** 宇宙から見る面を分けるか（ADR 0093）。雲のプログラムは雲のある区分だけ */
export function rockySpaceSplit(regime: PlanetRegime, encodeLdr: boolean): RockySpaceSplit {
  if (encodeLdr) return { clouds: true, aurora: true };
  return { clouds: !regimeHasSurfaceClouds(regime), aurora: false };
}

/** 区分ごとの惑星の表面のフラグメントシェーダー */
export function rockyFragment(regime: PlanetRegime, split: RockySpaceSplit = { clouds: true, aurora: true }): string {
  const noClouds = !split.clouds && regimeHasSurfaceClouds(regime);
  return /* glsl */ `
${noClouds ? '#define ROCKY_NO_CLOUDS' : ''}
${fragmentPrelude(regime, !noClouds)}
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
  ${
    split.aurora
      ? `// オーロラ（ADR 0047）：カメラから地表までの視線が発光の殻を通る分（可視光は夜側、紫外線は昼側も）
  if (uAuroraKp >= 0.0 && (uBand == 0 || uBand == 2)) {
    vec2 sp = au_shellSpan(cameraPosition, -V, length(vWorld - cameraPosition));
    if (sp.x < sp.y) {
      vec3 auL = au_integrate(cameraPosition, -V, sp.x, sp.y, ${AURORA_STEPS_SPACE}, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), 1.0) * ${AURORA_SPACE_GAIN.toFixed(2)};
      if (uBand == 2) {
        float uvGain = uAuroraPalette < 0.5 ? 1.8 : uAuroraPalette < 3.5 ? 2.6 : 1.9;
        col += vec3(dot(auL, vec3(0.2126, 0.7152, 0.0722)) * uvGain / max(gains.y, 0.25));
      } else {
        col += auL;
      }
    }
  }`
      : '// 円盤の上のオーロラは大気の縁のプログラムが描く（ADR 0093）'
  }
  fragColor = rockyOutput(col, gains, 1.0);
}
`;
}

/**
 * 宇宙から見る雲のプログラム（ADR 0093）：地面のプログラム（ROCKY_NO_CLOUDS）の上に、同じ球をもう一度描いて合成で重ねる。
 * 合成：色 = 下 × f + 雲の光（blendDst = SrcAlpha、f はアルファ）。1 本のときの式
 *   aerial(((G·(1 − 0.75 s (1 − c)) + 鏡面)(1 − a₁) + C₁a₁)(1 − v) + C_v v + 街の明かり(1 − 0.85 c))
 * を、地面の色 D = aerial(G + 鏡面 + 街の明かり) に掛ける f = (1 − 0.75 s (1 − c))(1 − a₁)(1 − v) と、
 * 雲の光 (C₁a₁(1 − v) + C_v v)·透過 + (1 − f)·大気の散乱 に分ける（aerial は色について 1 次なので、雲と地面の散乱の差はない）。
 * 違うのは鏡面と街の明かりにも雲の影の係数が掛かること・街の明かりの弱まりが (1 − a₁)(1 − v)（1 本では 1 − 0.85 c）になること [APPROXIMATION]。
 * 赤外線（uBand == 4）は雲の温度を含めた色で上書きする（f = 0）。uLayerFade で溶け込ませる
 */
export function rockyCloudFragment(regime: PlanetRegime): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  return /* glsl */ `
${fragmentPrelude(regime)}
uniform float uLayerFade;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vObj);
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(n, V), 0.0, 1.0);
  vec3 cwq;
  float cloudT = cloudCoverW(n, cwq);
  float veil = cloudVeil(n, cwq);
  float cloud = 1.0 - (1.0 - cloudT) * (1.0 - veil);
  float mu0s = dot(n, uSunDir);
  float shadow = mu0s > 0.0 ? cloudCover(normalize(n + uSunDir * (CLOUD_H / max(mu0s, 0.08)))) : 0.0;
  if (cloud < 1e-3 && shadow < 1e-3) discard;
  vec4 gains = vec4(0.5, 0.55, 0.0, 1.0);
  if (uBand == 4) {
    // 赤外線：雲頂の温度を含めた色で上書き
    float lat = abs(n.y);
    float T = ${regime === 'icy' ? '230.0' : '288.0'} - 40.0 * lat * lat - 25.0 * cloud;
    vec3 ir = vec3(infrared(max(T, 0.25 * uTss)) * (0.55 + 0.45 * mu));
    fragColor = rockyOutput(ir * uLayerFade, gains, 1.0 - uLayerFade);
    return;
  }
  vec3 illum = groundIllum(n, n, uSunDir) * SUN_E * starColor();
  float ctex = p1FbmRot(rotY(n, -(uSpin * 1.04 + 0.002 * uTime)) * 7.0 + uSeed.yzx, 4);
  float hC = cloudT * (0.55 + 0.45 * ctex) * 2.0 * CLOUD_H;
  vec3 gH = cwTangentGradient(dFdx(n), dFdy(n), dFdx(hC), dFdy(hC));
  float gl = length(gH);
  gH *= gl > 0.6 ? 0.6 / gl : 1.0;
  vec3 nC = normalize(n - gH);
  vec3 illumC = groundIllum(n, nC, uSunDir) * SUN_E * starColor();
  float a1 = cloudT * mix(0.8, 1.0, smoothstep(0.35, 0.65, ctex));
  vec3 cl = (vec3(0.8) * illumC * (0.82 + 0.3 * ctex) + 0.002) * a1 * (1.0 - veil) + (vec3(0.85) * illum + 0.002) * veil;
  float f = (1.0 - 0.75 * shadow * (1.0 - cloud)) * (1.0 - a1) * (1.0 - veil);
  // 立っている惑星自身の環の影（shadeGround と同じ）：地面の色には地面のプログラムで掛かっている
  if (uSelfRing > 0.5 && abs(uSunDir.y) > 1e-3) {
    float sSelf = -n.y / uSunDir.y;
    if (sSelf > 0.0) cl *= mix(0.22, 1.0, exp(-ringTauScaled(length(n.xz + sSelf * uSunDir.xz), -0.02, uSelfRingParams) / abs(uSunDir.y)));
  }
  ${
    atmo
      ? `// 大気遠近法（aerial と同じ積分）：雲の光は透過 tv を掛け、地面の色から外した分（1 − f）の散乱を足し戻す
  vec2 at = at_sphere(cameraPosition, -V, AT_TOP);
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, -V, max(at.x, 0.0), length(vWorld - cameraPosition), uSunDir, uAtmoSteps, 1, tv) * SUN_E * AT_PI * starColor();
  vec3 src = cl * tv + (1.0 - f) * ins;`
      : 'vec3 src = cl;'
  }
  fragColor = rockyOutput(src * uLayerFade, gains, mix(1.0, f, uLayerFade));
}
`;
}

/** 大気・オーロラの縁（惑星に当たらない光線の、大気の中の弦の単散乱・リム発光） */
export function rockyRimFragment(regime: PlanetRegime, auroraOverDisc = false): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  // auroraOverDisc（ADR 0093）：惑星に当たる光線も捨てず、地表までのオーロラを足す（地面のプログラムから移した分）。
  // 大気の散乱は惑星に当たらない光線だけ（当たる光線の大気遠近法は地面のプログラムの aerial）
  const hitGround = auroraOverDisc
    ? `bool hitG = ground.x < ground.y && ground.y > 0.0;
  float tG = hitG ? max(ground.x, 0.0) : 1e9;`
    : `if (ground.x < ground.y && ground.y > 0.0) discard;
  bool hitG = false;
  float tG = 1e9;`;
  return /* glsl */ `
${HEADER}
${atmo ? atmosphereGlsl(atmo, { eclipse: true, dynamic: true }) : GLSL_ECLIPSE}
${GLSL_AURORA}
uniform float uLayerFade;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  bool inAtmo = false;
  vec3 col = vec3(0.0);
  ${
    atmo
      ? `vec2 top = at_sphere(cameraPosition, d, AT_TOP);
  vec2 ground = at_sphere(cameraPosition, d, 1.0);
  ${hitGround}
  inAtmo = !hitG && !(top.x > top.y || top.y <= 0.0);
  if (inAtmo) {
    vec3 tv;
    vec3 ins = at_scatter(cameraPosition, d, max(top.x, 0.0), top.y, uSunDir, uAtmoSteps, 0, tv);
    col = ins * SUN_E * AT_PI * starColor();
  }`
      : `vec2 ground = au_sphere(cameraPosition, d, 1.0);
  ${hitGround}`
  }
  // オーロラ（ADR 0047）：惑星の縁の上に立つ発光（可視光＋紫外線）
  bool au = false;
  if (uAuroraKp >= 0.0 && (uBand == 0 || uBand == 2)) {
    vec2 sp = au_shellSpan(cameraPosition, d, tG);
    if (sp.x < sp.y) {
      au = true;
      vec3 auL = au_integrate(cameraPosition, d, sp.x, sp.y, ${AURORA_STEPS_SPACE}, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), 1.0) * ${AURORA_SPACE_GAIN.toFixed(2)};
      if (uBand == 2) {
        float uvGain = uAuroraPalette < 0.5 ? 1.8 : uAuroraPalette < 3.5 ? 2.6 : 1.9;
        col += vec3(dot(auL, vec3(0.2126, 0.7152, 0.0722)) * uvGain / 1.1);
      } else {
        col += auL;
      }
    }
  }
  if (!inAtmo && !au) discard;
  if (uBand == 4) col = vec3(0.0);
  // できたものから描く（ADR 0093）：大気の縁は任意の層。済んだ直後は溶け込ませる
  fragColor = rockyOutput(col * uLayerFade, vec4(0.2, 1.1, 0.02, 0.0), 1.0);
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
// 雲底 [km]：層状の雲（天気の選択、ADR 0094）の覆い方とともに 1.5 km から 0.7 km へ下がる（weather.overcastBaseKm）
#define CL_BASE (1.5 - 0.8 * uOvercast)
const float CL_TOP = 4.5;
const float CL_SIGMA = 40.0;
const float CL_MAXDIST = 70.0;

float clHg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

// 局所座標 lp（東 [km], 北 [km], 高度 [km]）の雲の密度（0〜1）。cover は大きな尺度の雲の量
// 縁のぼかしの幅（cloudAmount.ts の CLOUD_EDGE）：雲の量はしきい値だけを動かす（ADR 0065）
const float CL_EDGE = ${CLOUD_EDGE.toFixed(3)};
// Worley ノイズ（uNoise の G・B、noiseVolume.ts）の 1 細胞の大きさ：G 1.2 km、B 0.6 km（テクスチャ座標 1 = 8 細胞 = 9.6 km）
const float CL_WORLEY_K = ${(1 / 9.6).toFixed(5)};
// 雲の中のノイズは微分を使わない引き方（ノイズのテクスチャは mipmap なしなので textureLod 0 と同じ値）。
// 分岐・抜けのあるループの中で暗黙の微分の texture を使うと、D3D のコンパイラがループを展開してコンパイルが長くなる（ADR 0053）
float clFbm(vec3 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= octaves) break;
    s += a * textureLod(uNoise, p, 0.0).r;
    n += a;
    a *= 0.5;
    p = p * 2.0 + vec3(0.131, 0.0, 0.377);
  }
  return s / n;
}
// 入道雲（積乱雲、ADR 0065 追記）：対流の強さ uConvect（季節・緯度・地方時）。雲の量 0 で快晴なら出ない
float clConv() {
  return uConvect * clamp(uCloudAmount / 0.02, 0.0, 1.0);
}
// 雲の層の上端 [km]：入道雲が出うるときは対流圏界面まで
float clLayerTop() {
  return clConv() > 1e-3 ? CB_TOP : CL_TOP;
}
// 入道雲の塔の置き方（ADR 0065 追記・追記 2）：CB_CELL 四方の区画に最大 1 本、出る確率は CB_TOWER_PROB × 対流の強さ（cloudAmount.ts）。
// 区画ごとに中心（区画の中ほど ±3 km）・根元の半径（2.5〜4 km）・強さ（cbTowerStrength。弱いと雄大積雲で 6〜8 km、強いと 11 km でかなとこ）[ILLUSTRATIVE の形]
float clHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// xy の区画の塔：戻り値 x = 中心からの距離 [km]（揺らぎ込み）、y = 根元の半径 [km]、z = 雲頂 [km]、w = かなとこの強さ（塔がなければ y = 0）
vec4 clTower(vec2 xy) {
  float conv = clConv();
  if (conv <= 1e-3) return vec4(1e9, 0.0, CL_TOP, 0.0);
  vec2 cell = floor(xy / CB_CELL);
  vec2 sd = cell + uSeed.xy * 7.0;
  if (clHash(sd) > CB_TOWER_PROB * conv * (1.0 + 2.0 * uStorm)) return vec4(1e9, 0.0, CL_TOP, 0.0);
  vec2 ctr = (cell + 0.5 + (vec2(clHash(sd + 1.3), clHash(sd + 2.7)) - 0.5) * 0.27) * CB_CELL;
  float su = clHash(sd + 4.1);
  float strength = conv * (0.3 + 0.7 * su * su);
  float R0 = 2.5 + 1.5 * clHash(sd + 5.9);
  float top = mix(CL_TOP + 1.5, CB_TOP, smoothstep(0.3, 0.85, strength));
  float anvil = smoothstep(CB_ANVIL_FROM, 0.9, strength);
  return vec4(length(xy - ctr), R0, top, anvil);
}
// 局所の雲頂 [km]：塔の上なら塔の雲頂
float clTopAt(vec2 xy) {
  vec2 w = xy + vec2(0.012, 0.004) * uTime;
  vec4 tw = clTower(w);
  return tw.x < tw.y * 1.3 ? tw.z : CL_TOP;
}
float clDensity(vec3 lp, float cover, bool detail) {
  if (lp.z <= CL_BASE) return 0.0;
  float conv = clConv();
  if (lp.z >= (conv > 1e-3 ? CB_TOP : CL_TOP)) return 0.0;
  vec3 w = lp + vec3(0.012, 0.004, 0.0) * uTime;
  vec4 tw = clTower(w.xy);
  bool tower = tw.y > 0.0 && lp.z < tw.z;
  if (lp.z >= CL_TOP && !tower) return 0.0;
  float shape = smoothstep(0.3, 0.72, clFbm(w * vec3(0.05, 0.05, tower ? 0.07 : 0.11) + uSeed * 0.1, 4));
  // ふつうの積雲の層（雲底 1.5 km・雲頂 4.5 km）
  float d = 0.0;
  float h01 = (lp.z - CL_BASE) / (CL_TOP - CL_BASE);
  float c = (0.3 + 0.5 * cover) * min(1.0, 4.0 * clamp(uCloudAmount, 0.0, 1.0));
  if (h01 < 1.0 && c > 1e-3) {
    // 雲底は平ら、上へ行くほど細る（積雲の形）。晴れでも少し出る下限 0.3 は、雲の量のスライダーを下げると 0 へ（0 で快晴）
    float hShape = smoothstep(0.0, 0.08, h01) * smoothstep(1.0, 0.45, h01);
    d = clamp((shape * hShape - (1.0 - c)) / CL_EDGE, 0.0, 1.0);
  }
  // 層状の雲（乱層雲・層積雲、天気の選択 ADR 0094）：雲底は形のノイズで少し波打ち、雲頂の手前で薄れる。
  // 覆い方 uOvercast が 1 で切れ目なし、0.6 ほどで形の値の低い所に切れ間 [ILLUSTRATIVE の形]
  float ns = 0.0;
  if (uOvercast > 0.0 && h01 < 1.0) {
    float sb = smoothstep(0.0, 0.18, h01 - 0.12 * (1.0 - shape));
    float st = smoothstep(1.0, 0.75, h01);
    ns = clamp((sb * st * (0.35 + 0.65 * shape) - 0.9 * (1.0 - uOvercast)) / 0.25, 0.0, 1.0);
    d = max(d, ns);
  }
  // 入道雲の塔：半径は中ほどで膨らみ、頂は丸く、強い塔は頂の下 1.5 km でかなとこに広がる。雲の量のスライダーが小さくても立つ
  float tv = 0.0;
  float anv = 0.0;
  if (tower) {
    float hz = (lp.z - CL_BASE) / (tw.z - CL_BASE);
    // 根元は細め・中ほどで膨らみ、上 3 割は丸い頂（ドーム）
    float R = tw.y * (0.8 + 0.45 * sin(3.14159 * min(hz, 0.7) / 1.4));
    float dome = clamp((hz - 0.7) / 0.3, 0.0, 1.0);
    R *= sqrt(max(1.0 - dome * dome, 0.0));
    // かなとこの下面は平らな板に見えないよう、形のノイズで高さを揺らす
    float ab = tw.z - 2.0 + 0.9 * shape;
    anv = tw.w * smoothstep(ab, ab + 0.7, lp.z) * smoothstep(tw.z, tw.z - 0.3, lp.z);
    R = max(R, anv * tw.y * 3.0);
    // 輪郭の揺らぎ（塔が円柱に見えないように）
    float r = tw.x * (0.8 + 0.4 * shape);
    tv = clamp((R - r) / (0.45 * max(R, 0.5)), 0.0, 1.0) * smoothstep(0.0, 0.05, hz);
    d = max(d, clamp((tv * (0.7 + 0.3 * shape) - 0.25) / CL_EDGE, 0.0, 1.0));
  }
  if (detail && d > 0.0) {
    // 縁を Worley ノイズの 2 段（1.2 km・0.6 km）で削る（Schneider 2015）。下の方はちぎれた筋（反転）、上はもこもこ [ILLUSTRATIVE の形]
    vec2 wn = textureLod(uNoise, w * CL_WORLEY_K + uSeed * 0.07, 0.0).gb;
    float hf = 0.625 * wn.x + 0.375 * wn.y;
    float ero = mix(1.0 - hf, hf, max(smoothstep(0.1, 0.5, clamp(h01, 0.0, 1.0)), tv));
    // かなとこは削りを弱く（なめらかな繊維状の広がり）
    float k = mix(0.42, 0.3, anv);
    // 層状の雲は削りを弱く（穴だらけにしない）
    k = mix(k, 0.12, step(d, ns));
    d = clamp((d - k * ero) / (1.0 - k * ero), 0.0, 1.0);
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
  float rT = 1.0 + clLayerTop() / Rkm;
  vec2 seg = clShellSegment(ro, rd, rB, rT);
  float t0 = seg.x;
  float t1 = min(seg.y, CL_MAXDIST / Rkm);
  if (t1 <= t0) return col;
  // 雲の量（大きな尺度）は層の中ほどの点で 1 回
  vec3 cm = normalize(ro + rd * (0.5 * (t0 + t1)));
  float cover = cloudCover(cm);
  // 行進（ADR 0065）：雲のない所は粗い歩幅で飛ばし、雲に入ったら一歩戻って細かい歩幅で。細かい歩数の上限は画質で
  // （内蔵 GPU の Low でも 16 歩）。地平線の近くの長い道のりでも雲の中の歩幅が粗くならない（網目の模様が見えた）
  int fineMax = clamp(uAtmoSteps * 4, 16, 64);
  float fine = mix(0.32, 0.18, clamp(float(fineMax - 16) / 48.0, 0.0, 1.0)) / Rkm;
  float coarse = max((t1 - t0) / 24.0, 3.0 * fine);
  // 標本の位置を画素ごとにずらし、フレームごとに黄金比で回す（TAA が平均する。一時停止中も収束する）。
  // ずらしは interleaved gradient noise（白色雑音だと粒が固まり、TAA が履歴を捨てた所でザラザラが見えた）
  // ADR 0067：IGN の位置をフレームごとにずらし（Jimenez 2014 の animated IGN）、白色雑音を半分混ぜる。固定の IGN は暗い所に
  // 斜めの規則的な網目（ハッチング）が残った
  float fr = mod(uFrame, 64.0);
  float wn = fract(sin(dot(gl_FragCoord.xy + fr * vec2(17.31, 9.73), vec2(12.9898, 78.233))) * 43758.5453);
  float jit = fract(interleavedGradientNoise(gl_FragCoord.xy + 5.588238 * fr * vec2(1.0, 0.61803)) + 0.5 * wn);
  float cth = dot(rd, uSunDir);
  float ph[4];
  for (int k = 0; k < 4; k++) {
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
  // 地面からの照り返し（雲底を下から照らす）：地面のアルベド 0.15 × 地面の日射（観測地の太陽の高度）[APPROXIMATION]
  float muG = max(dot(normalize(ro), uSunDir), 0.0);
  vec3 groundUp = 0.15 * at_sunTransmittance(ro, uSunDir) * sunCol * muG / AT_PI;
  float t = t0 + jit * coarse;
  bool inCloud = false;
  int fineLeft = fineMax;
  int empty = 0;
  for (int i = 0; i < 128; i++) {
    if (t >= t1 || T < 0.02 || fineLeft <= 0) break;
    vec3 P = ro + rd * t;
    vec3 off = rd * t * Rkm;
    float alt = (length(P) - 1.0) * Rkm;
    vec3 lp = vec3(dot(off, east), dot(off, north), alt);
    // 遠い雲は薄く消す（行進の上限の手前から）
    float far = 1.0 - smoothstep(0.6, 1.0, t * Rkm / CL_MAXDIST);
    if (!inCloud) {
      // 粗い歩幅：削る前の密度（削ると減るだけなので、0 なら雲はない）
      if (clDensity(lp, cover, false) * far > 0.0) {
        inCloud = true;
        empty = 0;
        t = max(t0, t - coarse) + jit * fine;
      } else t += coarse;
      continue;
    }
    float d = clDensity(lp, cover, true) * far;
    t += fine;
    if (d <= 0.0) {
      // 細かい歩幅で 4 歩続けて雲がなければ、粗い歩幅に戻る
      if (++empty >= 4) inCloud = false;
      continue;
    }
    empty = 0;
    fineLeft--;
    float dt = fine;
    float sig = CL_SIGMA * d;
    // 恒星への影：0.3, 0.9, 1.8 km
    float tauL = 0.0;
    // 影の見本の位置も画素ごとにずらす（固定の 0.3・0.9・1.8 km は影に縞を作った）
    float js = 0.75 + 0.5 * fract(jit * 7.31 + 0.37);
    tauL += clDensity(lp + sunL * 0.3 * js, cover, false) * 0.6;
    tauL += clDensity(lp + sunL * 0.9 * js, cover, false) * 0.6;
    tauL += clDensity(lp + sunL * 1.8 * js, cover, false) * 1.2;
    tauL *= CL_SIGMA;
    vec3 sunT = at_sunTransmittance(normalize(P) * (1.0 + alt / Rkm), uSunDir);
    vec3 S = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      float ak = pow(0.5, float(k));
      S += ak * ph[k] * exp(-tauL * ak);
    }
    // 銀の縁（silver lining、ADR 0067）：太陽の近くを見るとき、雲の縁の薄い所は前方散乱で輝く（鋭い前方の HG g = 0.92）[APPROXIMATION]
    S += 0.6 * clHg(cth, 0.92) * exp(-0.15 * tauL) * (1.0 - smoothstep(0.0, 0.6, d));
    // パウダー効果（Schneider 2015）：雲の縁の薄い所は内側で散乱した光が少なく、太陽を背にして見ると暗い。
    // 太陽の方を見るとき（前方散乱）は効かない [APPROXIMATION]
    float powder = 1.0 - exp(-2.0 * sig * 0.25);
    S *= mix(1.0, 0.35 + 0.65 * powder, 0.5 * (1.0 - cth));
    float topL = clTopAt(lp.xy);
    float h01 = clamp((alt - CL_BASE) / (topL - CL_BASE), 0.0, 1.0);
    // 空からの光：上ほど明るく、下も空の半分は見えている（下限 0.5）。下からは地面の照り返し
    vec3 amb = at_skyIrradiance(dot(normalize(P), uSunDir)) * at_skyVis(normalize(P), uSunDir) * SUN_E * starColor() * mix(0.5, 1.0, h01)
      + groundUp * (1.0 - h01);
    // 層状の雲が空を覆うと、雲の下の方を照らすのは青空ではなく雲を抜けた光（地面の照り返しも同じく減る）[APPROXIMATION]
    amb *= mix(1.0, mix(0.25, 1.0, h01), uOvercast);
    // 厚い雲の層を拡散して抜けてくる光（two-stream、保存散乱で T ≈ 1 / (1 + 0.75 (1 − g) τ)、g = 0.85）。
    // 上の雲の光学的厚さ τ は今の密度 × 雲頂までの高さ。オクターブ近似（S）は数 km の先で光が尽きて、曇り空の雲底が暗い青になった
    // ので、その分を等方な拡散光として足す（薄い所では重ならないよう 1 − e^(−0.1 τ) で入れる）[APPROXIMATION]
    float tauUp = CL_SIGMA * d * max(topL - alt, 0.0);
    float mu0 = max(dot(normalize(P), uSunDir), 0.0);
    vec3 diffuse = sunT * sunCol * mu0 / (1.0 + 0.1125 * tauUp) / AT_PI * (1.0 - exp(-0.1 * tauUp));
    vec3 Lin = sig * (sunT * sunCol * S + amb + diffuse);
    float tr = exp(-sig * dt * Rkm);
    L += T * Lin * (1.0 - tr) / max(sig, 1e-4);
    tSum += t * T * (1.0 - tr);
    wSum += T * (1.0 - tr);
    T *= tr;
  }
  // 透過 2% で打ち切ったときは不透明に（残りの 2% から後ろの太陽の円盤が漏れ、厚い雨雲の向こうに太陽が透けた、ADR 0094）
  if (T < 0.02) T = 0.0;
  cloudA = 1.0 - T;
  if (wSum <= 0.0) return col;
  // 大気遠近法：雲の重みつき平均の距離まで
  vec3 tva;
  vec3 insa = at_scatter(ro, rd, 0.0, tSum / wSum, uSunDir, max(uAtmoSteps / 2, 4), 2, tva);
  return col * T + (L * tva + insa * SUN_E * AT_PI * starColor() * cloudA) * gEyeGain;
}

// ── 雨の日の重ね描き（天気の選択、ADR 0094。式は weather.ts）──────────────
// 雲底より下にいるとき、地面と空に重ねる：層状の雲の下の暗さ（地面）・雨と湿った空気のかすみ・目の前の雨の筋。
// 重ね方：色 = 下の色 × a + rgb（雲のプログラムの合成と同じ形）
// 雲を抜けて雲の下を満たす拡散光の放射輝度：two-stream の透過 1 / (1 + 0.1125 τ) × (太陽の直達 μ₀ / π + 空の光)。雲を抜けた光は白っぽい [APPROXIMATION]
vec3 wxLight(vec3 ro) {
  vec3 up = normalize(ro);
  float mu0 = dot(up, uSunDir);
  vec3 sunCol = SUN_E * AT_PI * starColor();
  vec3 E = at_sunTransmittance(ro, uSunDir) * sunCol * max(mu0, 0.0) / AT_PI + at_skyIrradiance(mu0) * SUN_E * starColor();
  float Tc = mix(1.0, 1.0 / (1.0 + 0.1125 * uOvercastTau), uOvercast);
  vec3 L = E * Tc;
  return mix(L, vec3(dot(L, vec3(0.2126, 0.7152, 0.0722))), 0.75 * uOvercast);
}
// 目の前の雨の筋（0〜1）：落ちる雨粒の像。距離 1.5・3.9・10 m の 3 層、落下 8 m/s の角速度 8/d [rad/s] を 0.03 s だけ引き伸ばす。
// 鉛直の筋は透視で天頂・天底に集まるので、方位の列に沿って並べる（天頂・天底の近くは消す）[ILLUSTRATIVE の形]
float wxStreaks(vec3 rd, vec3 up, vec3 east, vec3 north, float skyFp) {
  float el = asin(clamp(dot(rd, up), -1.0, 1.0));
  float az = atan(dot(rd, east), dot(rd, north));
  float ce = max(cos(el), 0.05);
  float s = 0.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float dist = 1.5 * pow(2.6, fk);
    float om = 8.0 / dist;
    float len = om * 0.03;
    float cellH = len * 2.4;
    float colW = 0.05 / pow(2.0, fk);
    float y = (el + om * uRainClock) / cellH;
    // 風で少し斜めに
    float x = (az + 0.12 * (el + om * uRainClock)) / colW;
    vec2 id = floor(vec2(x, y)) + vec2(17.0 * fk, 31.0 * fk);
    vec2 f = fract(vec2(x, y));
    float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
    if (h > 0.25 + 0.4 * uRainStreak) continue;
    float xo = 0.2 + 0.6 * fract(h * 13.7);
    float y0 = 0.6 * fract(h * 71.3);
    float lu = len / cellH;
    float u = (f.y - y0) / lu;
    float my = smoothstep(0.0, 0.3, u) * smoothstep(1.0, 0.55, u);
    float px = skyFp / (colW * ce);
    float hw = px * (k == 0 ? 1.1 : 0.7);
    float mx = 1.0 - smoothstep(0.5 * hw, 1.5 * hw, abs(f.x - xo));
    s += my * mx * (0.5 - 0.12 * fk);
  }
  return clamp(s, 0.0, 0.6) * uRainStreak * (1.0 - smoothstep(1.05, 1.4, abs(el)));
}
// groundKm：地面の画素はそこまでの距離 [km]、空の画素は負
vec4 weatherOverlay(vec3 ro, vec3 rd, vec3 up, vec3 east, vec3 north, float groundKm, float skyFp) {
  if (uRainBeta <= 0.0 && uOvercast <= 0.0) return vec4(0.0, 0.0, 0.0, 1.0);
  float hKm = (length(ro) - 1.0) * uRadiusKm;
  if (hKm > CL_BASE) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 Lw = wxLight(ro) * gEyeGain;
  // 地面：層状の雲の下では直達光がなく、拡散光だけ（下の色をまとめて暗くする）
  float keep = groundKm >= 0.0 ? 1.0 - uOvercast * (1.0 - 1.0 / (1.0 + 0.1125 * uOvercastTau)) : 1.0;
  // かすみ：雲底までの道のり（地面はその距離）、上限 60 km。光学的に厚い一様な散乱の層の放射輝度はまわりの拡散光と同じ
  float sEl = dot(rd, up);
  float base = max(CL_BASE - hKm, 0.05);
  float path = groundKm >= 0.0 ? min(groundKm, 60.0) : (sEl <= base / 60.0 ? 60.0 : base / sEl);
  float f = 1.0 - exp(-uRainBeta * path);
  vec3 add = Lw * f;
  keep *= 1.0 - f;
  // 雨の筋：雨粒はまわりの光を集めて少し明るく見える
  if (uRainStreak > 0.0) {
    float st = wxStreaks(rd, up, east, north, skyFp);
    add = add * (1.0 - st) + Lw * 1.6 * st;
    keep *= 1.0 - st;
  }
  return vec4(add, keep);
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
// 点 Q から太陽への雲の透過率（描いている雲だけ：観測者から CL_MAXDIST の外は surfaceClouds と同じく薄れる）。
// cover：雲の量の大きな模様（画素ごとに 1 回、crepuscularLoss で）。jv：区間の中の標本の位置（0..1、画素とフレームでずらす）
float crepCloudVis(vec3 Q, vec3 ro, vec3 east, vec3 north, float cover, float jv) {
  float Rkm = uRadiusKm;
  vec2 seg = crepCloudSegment(Q, 1.0 + CL_BASE / Rkm, 1.0 + clLayerTop() / Rkm);
  if (seg.y <= seg.x) return 1.0;
  float b = min(seg.y, seg.x + 40.0 / Rkm);
  // 区間の中の 1 点（画素とフレームでずらし、TAA が平均する）。前は 3 点のループで、外の歩のループと入れ子になり
  // FXC のコンパイルが約 11 秒重かった（ADR 0098）。exp の平均は平均の exp より大きいので、影は少し薄い [APPROXIMATION]
  vec3 P = Q + uSunDir * mix(seg.x, b, jv);
  vec3 off = (P - ro) * Rkm;
  vec3 lp = vec3(dot(off, east), dot(off, north), (length(P) - 1.0) * Rkm);
  float dens = clDensity(lp, cover, false) * (1.0 - smoothstep(0.6, 1.0, length(lp.xy) / CL_MAXDIST));
  return exp(-CL_SIGMA * dens * (b - seg.x) * Rkm);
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
  // 雲の量の大きな模様は画素ごとに 1 回（道のりの中ほどの点から太陽の向きに雲の層の中ほど）。模様は数百 km より大きく、
  // 影を落とす範囲（150 km）の中ではほとんど変わらない [APPROXIMATION]。前は歩ごとに求め、FXC のコンパイルが約 17 秒重かった（ADR 0098）
  vec3 Qc = ro + rd * (0.3 * L);
  vec2 segC = crepCloudSegment(Qc, 1.0 + CL_BASE / Rkm, 1.0 + clLayerTop() / Rkm);
  float cover = cloudCover(normalize(segC.y > segC.x ? Qc + uSunDir * 0.5 * (segC.x + min(segC.y, segC.x + 40.0 / Rkm)) : Qc));
  // 日食の見え方は観測者の所で 1 回（影の柱の範囲 150 km では月の影の中の位置はほとんど変わらない）[APPROXIMATION]
  float eclV = at_eclipseVis(ro, uSunDir);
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
    bool can = alt < clLayerTop() || dot(p, uSunDir) / r < 0.1;
    if (can) {
      float vis = crepCloudVis(p, ro, east, north, cover, fract(jit * 7.31 + float(i) * 0.61803399));
      if (vis < 0.999) {
        vec3 tView = exp(-(od + 0.5 * ext));
        loss += tView * at_sunTransmittanceE(p, uSunDir, eclV) * (AT_BR * d.x * pR + vec3(AT_BM_S * d.y * pM)) * (1.0 - vis) * dt;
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
      if (uBand == 0) withC += ca * cloudNightGlow(up);
      col = uBand == 0 ? withC : mix(col, bandMix(withC, vec4(0.5, 0.55, 0.0, 1.0)), ca);
    }`;

/**
 * 地表の空を描く分け方（ADR 0054）。D3D（ANGLE → FXC）はプログラム 1 本を 1 つのスレッドでコンパイルするので、
 * 地面・空・雲を別のプログラムにすると Chrome が並列にコンパイルできる。
 *   'all'    ：1 本で全部（出力を LDR に符号化するとき。雲を後から重ねる合成ができないため）
 *   'ground' ：地面の画素だけ（空の画素は捨てる）
 *   'sky'    ：空の画素だけ（地面の画素は捨てる）
 *   'clouds' ：雲だけ。合成で前の 2 本の上に重ねる：色 = 下の色 × 透過率 + 雲の光（surfaceCloudBlend）
 * ADR 0054 追記（2026-12-13）：空と地面をさらに分ける
 *   'stars'  ：空の画素の星空・流星だけ。空のプログラムの後に足す：色 = 下の色 + 星の光 × 下のアルファ
 *              （空のプログラムはアルファに「空の明るさへの順応 × 日食の月に隠れない割合 × 空の天体に隠れない割合」を書く）
 *   'water'  ：地面のうち湖面の画素だけ（水面に映る空・星・月）。地面のプログラムは湖面の画素を捨てる
 * ADR 0054 追記 2（2026-12-19）：
 *   'aurora' ：オーロラだけ。空のプログラムの後・星の前に足す：色 = 下の色 + オーロラ × 下のアルファ（空の画素は星と同じ割合、
 *              地面の画素は反応マスク 1 − gReact ≈ 1）。アルファは下のまま
 */
export type SurfacePass = 'all' | 'ground' | 'sky' | 'clouds' | 'stars' | 'water' | 'aurora' | 'features';
const SURFACE_PASS_CODE: Record<SurfacePass, number> = { all: 0, ground: 1, sky: 2, clouds: 3, stars: 4, water: 5, aurora: 6, features: 7 };

/** その風景に形（ビル・木・山並み）のプログラムがあるか（ADR 0101）：高原・湖畔・森林・都市 */
export function surfaceHasFeatures(land: number): boolean {
  return land === 1 || land === 2 || land === 3;
}

/** その区分に雲の層があるか（雲のプログラムを作るか） */
export function regimeHasSurfaceClouds(regime: PlanetRegime): boolean {
  return regime === 'temperate' || regime === 'icy';
}

/** その区分に湖面があるか（水面のプログラムを作るか）。大気のある岩石の区分だけ（ガス惑星・氷惑星の雲頂には地面がない） */
export function regimeHasSurfaceWater(regime: PlanetRegime): boolean {
  return REGIME_ATMOSPHERE[regime] != null && regime !== 'gas' && regime !== 'ice';
}

/**
 * その風景に湖面・海面があるか（ADR 0054 追記 2）。land は風景の番号（standSite の LANDSCAPE_SHADER_INDEX：0 地平線・1 高原と湖畔・
 * 2 森林・3 都市・5 水平線。4 は削った高地天文台、ADR 0097）。湖は高原・湖畔、海面は地球型の水平線だけ（main の lakeW と同じ条件）
 */
export function surfaceHasWater(regime: PlanetRegime, land: number): boolean {
  return regimeHasSurfaceWater(regime) && (land === 1 || (regime === 'temperate' && land === 5));
}

/**
 * 地表の空のプログラムの並び（ADR 0054）。出力を LDR に符号化するときは後から足し合わせられないので 1 本。
 * 風景ごとに別のプログラム（ADR 0054 追記 2）：湖面のプログラムは湖・海のある風景だけ
 */
export function surfacePasses(regime: PlanetRegime, encodeLdr: boolean, land = 0): SurfacePass[] {
  if (encodeLdr) return ['all'];
  return [
    'ground',
    ...(surfaceHasWater(regime, land) ? (['water'] as const) : []),
    ...(surfaceHasFeatures(land) ? (['features'] as const) : []),
    'sky',
    'aurora',
    'stars',
    ...(regimeHasSurfaceClouds(regime) ? (['clouds'] as const) : []),
  ];
}

/**
 * land：風景の番号（surfaceHasWater を参照）。コンパイル時の定数 SF_LAND にして、使わない風景の形の判定（町・森・山並み）を
 * プログラムから外す（ADR 0054 追記 2：1 本に全部の風景が入っていて、FXC のコンパイルが 1〜2 分かかった）
 */
export function rockySurfaceFragment(regime: PlanetRegime, pass: SurfacePass = 'all', landIn = 0): string {
  // 星・空・オーロラ・地面のプログラムは風景によらない 1 本（ADR 0097・0098・0101）：建物・木・山の画素は、後から描く風景の形のプログラムが
  // 上書きする。地面の足もとの違い（湖岸・草地・都市の道）は uLandscape で切り替える
  const land = pass === 'stars' || pass === 'sky' || pass === 'aurora' || pass === 'ground' ? 0 : landIn;
  const atmo = REGIME_ATMOSPHERE[regime];
  // 地面のプログラムは、湖・海のある区分なら（どの風景でも）湖面の画素を捨てる（湖面のプログラムが描く）
  const water = pass === 'ground' ? regimeHasSurfaceWater(regime) : surfaceHasWater(regime, land);
  return /* glsl */ `
#define AERIAL_DEFERRED
#define SF_PASS ${SURFACE_PASS_CODE[pass]}
#define SF_LAND ${Math.round(land)}
// 地面の画素か：分けたプログラムでは定数にして、もう一方の枝をコンパイルしない
#if SF_PASS == 1 || SF_PASS == 5 || SF_PASS == 7
#define SF_GROUND(g) true
#elif SF_PASS == 2 || SF_PASS == 4
#define SF_GROUND(g) false
#else
#define SF_GROUND(g) (g)
#endif
// 湖面の画素か：水面のプログラムでは true、湖面を分ける区分の地面のプログラムでは false
#if SF_PASS == 5
#define SF_WATER(w) true
#elif SF_PASS == 7
// 風景の形のプログラム（ADR 0101）は湖面を描かない
#define SF_WATER(w) false
#elif SF_PASS == 1 && ${water ? 1 : 0}
#define SF_WATER(w) false
#elif ${water ? 0 : 1}
// 湖・海のない風景（ADR 0054 追記 2）
#define SF_WATER(w) false
#else
#define SF_WATER(w) (w)
#endif
// 球の地面の画素か（風景の形のプログラムでは定数 false にして、足もとの地面の枝をコンパイルしない、ADR 0101）
#if SF_PASS == 7
#define SF_FLAT(f) false
#else
#define SF_FLAT(f) (f == 0)
#endif
${fragmentPrelude(regime)}
${GLSL_SKYFIELD}
// 彗星を画面の解像度で（ADR 0059）：地上ではキューブマップ（0.18〜0.35°/画素）に焼かず、sandbox のカメラの向きの 2D の
// テクスチャに描いて足す（望遠鏡で拡大するとぼやけて角ばった）。uSkyPatchVP は天球の向き → クリップ座標
uniform sampler2D uSkyPatch;
uniform mat4 uSkyPatchVP;
uniform float uSkyPatchOn;
vec3 skyPatch(vec3 d) {
  if (uSkyPatchOn < 0.5) return vec3(0.0);
  vec4 c = uSkyPatchVP * vec4(d, 0.0);
  if (c.w <= 0.0) return vec3(0.0);
  vec2 uv = c.xy / c.w * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
  // 勾配を使わない引き方（分岐の中で引くので）。あふれ・NaN は捨てる（画面全体が黒くなる）
  vec3 L = textureLod(uSkyPatch, uv, 0.0).rgb;
  if (any(isnan(L)) || any(isinf(L))) return vec3(0.0);
  return min(L, vec3(400.0));
}
uniform float uPixelAngle;
uniform float uSkyGain;
uniform float uEyeH;
// できたものから描く層の溶け込み（ADR 0093）：星・雲のプログラムだけが使う
uniform float uLayerFade;
// 惑星の半径 [km]（雲の層・大気光の高さの尺度。ADR 0033 で高度を選べるようになるまでは 0.05 / uEyeH だった）
uniform float uRadiusKm;
uniform float uFrame;
// 地上の風景の番号は SF_LAND（コンパイル時の定数、ADR 0054 追記 2）。uLandscape は使わない
uniform float uLandscape;
// オーロラのプログラムの描く側（0：空の画素、1：地面の画素、ADR 0098）
uniform float uAuroraSide;
${regimeHasSurfaceClouds(regime) ? SURFACE_CLOUDS_GLSL : ''}
in vec3 vDir;
in vec3 vBody;
flat in vec3 vM0;
flat in vec3 vM1;
flat in vec3 vM2;

// 恒星の円盤の放射輝度の上限（表示の単位。TAA・ブルームが飽和しすぎないように）
const float SUN_DISC_MAX = 400.0;
// 日食グラス（ADR 0060）：透過率 10⁻⁵（ISO 12312-2 の太陽観察用フィルターの目安、光学濃度 5）。表示の上限で切った円盤は 10⁻⁵ 倍では
// 見えないので、フィルターを通した円盤は周縁減光込みで決めた明るさに描く。色は黒い樹脂フィルムの橙がかった色 [APPROXIMATION]
uniform float uSunFilter;
const float FILTER_T = 1e-5;
const float FILTER_DISC_L = 2.5;
const vec3 FILTER_COLOR = vec3(1.0, 0.72, 0.38);
// Hα フィルター（uSunFilter = 2、ADR 0089）：円盤の中心の表示の明るさと色（線の中心の深い赤）[ILLUSTRATIVE の色]
const float HA_DISC_L = 0.6;
const vec3 HA_COLOR = vec3(1.0, 0.2, 0.09);
vec3 gFilterDisc = vec3(0.0);
// 地平線の丘の高さの目安 [rad]（約 0.8°）[ILLUSTRATIVE]
const float RIDGE_AMP = 0.014;
// 星が半分の明るさに見える空の輝度（表示の単位。昼の空の約 1/100、航海薄明の頃）[APPROXIMATION]
const float STAR_ADAPT_Y = 0.004;
// 暗い空での円盤（月・惑星など）の明るさの倍率（ADR 0073）。満月 ~0.4 → ~2（トーンマップで白に近く、海は見える）[ILLUSTRATIVE]
const float NIGHT_BODY_GAIN = 5.0;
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
  // 光害（ADR 0067、以前は町だけ）の空では街の明かりで目が暗順応しきらない
  float sunEl = dot(up, uSunDir);
  float g = mix(1.0, NIGHT_GAIN, 1.0 - smoothstep(-0.309, -0.105, sunEl));
  return mix(g, 1.0, smoothstep(0.15, 0.7, uNightSky2.z));
}
// ── 夜空と地上の演出（ADR 0066、nightLook.ts）[ILLUSTRATIVE] ──────────────
// 効く夜の深さ：恒星の高度 −6° で 0、−12° で 1（薄明の空は物理のまま）
// 地上に立つ人向けの夜の演出（地平線の光・かすみ・青み・光害の空）は、高く上がるほど弱める：大気光の層（約 90 km）より上では 0
// （高度は 300 km まで、ADR 0091。地上の見え方に合わせた演出が、宇宙から見下ろす地球の縁の上に青白い帯として残った）[ILLUSTRATIVE]
float nightAltF() {
  return 1.0 - smoothstep(20.0, 85.0, uEyeH * uRadiusKm);
}
float nightLookF(vec3 up) {
  return (1.0 - smoothstep(-0.21, -0.105, dot(up, uSunDir))) * nightAltF();
}
// 夜空の青み：天頂は漆黒へ、地平線へミッドナイトブルー
const vec3 NL_BLUE = vec3(0.42, 0.6, 1.0);
// 地平線の淡い青い光（稜線を浮かび上がらせる）。天頂の大気光の 8 倍 × 強さ、高さ約 5° で 1/e
// 色は地平線のすぐ上で冷たいシアン寄り（大気光の緑と夜の青の間）、上へ行くほど深い青（ADR 0067）
const vec3 NL_GLOW = vec3(0.36, 0.56, 1.0);
const vec3 NL_GLOW_LOW = vec3(0.32, 0.62, 0.92);
const float NL_GLOW_L = AIRGLOW_ZENITH * 8.0;
vec3 nightGlowColor(float el) {
  return mix(NL_GLOW_LOW, NL_GLOW, smoothstep(0.0, 0.12, el));
}
vec3 nightGlowAt(float el) {
  return nightGlowColor(el) * NL_GLOW_L * uNightGround.y * uSkyGain * exp(-max(el, 0.0) / 0.09) * nightAltF();
}
// 水面に映る夜空（向き R、観測者の天頂 up）：キューブマップの天の川・暗い星・星雲、大気光と地平線の光、明るい星（星表の点を
// 少しぼかして）。水たまり・海の映り込み（ADR 0067）。ng は暗順応の倍率
vec3 nightReflSky(vec3 R, vec3 up, float ng) {
  vec3 Rs = vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R));
  vec4 cb = texture(uSkyCube, Rs);
  if (uSkyCubeLdr > 0.5) cb.rgb = cb.rgb / max(1.0 - cb.rgb, vec3(1e-3));
  float elR = asin(clamp(dot(R, up), -1.0, 1.0));
  vec3 sky = (cb.rgb + skyPatch(Rs)) * uSkyGain * ng;
  sky += (AIRGLOW_ZENITH * uSkyGain * mix(AIRGLOW_COLOR, NL_BLUE, uNightSky.w) * 2.0 + nightGlowAt(elR)) * ng;
  sky += p1CatalogStars(Rs, uPixelAngle * 1.6, uPixelAngle * 0.62, 1.0, 0, vec4(0.0)) * uSkyGain;
  return sky;
}

// 夜の地面を照らす空（nightReflSky から星表の点を除いたもの。地面の明るさの見積もり用）
vec3 nightSkyNoStars(vec3 R, vec3 up, float ng) {
  vec3 Rs = vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R));
  vec4 cb = texture(uSkyCube, Rs);
  if (uSkyCubeLdr > 0.5) cb.rgb = cb.rgb / max(1.0 - cb.rgb, vec3(1e-3));
  float elR = asin(clamp(dot(R, up), -1.0, 1.0));
  return (cb.rgb * uSkyGain + AIRGLOW_ZENITH * uSkyGain * mix(AIRGLOW_COLOR, NL_BLUE, uNightSky.w) * 2.0 + nightGlowAt(elR)) * ng;
}
// 空の明るさの cos 重みの平均（天頂と高度 30° の 4 方位の 5 点、暗順応の前）。夜の地面の照らし方に使う
vec3 nightSkyAverage(vec3 up, vec3 east, vec3 north) {
  vec3 s = nightSkyNoStars(up, up, 1.0);
  s += nightSkyNoStars(normalize(0.5 * up + 0.866 * north), up, 1.0);
  s += nightSkyNoStars(normalize(0.5 * up + 0.866 * east), up, 1.0);
  s += nightSkyNoStars(normalize(0.5 * up - 0.866 * north), up, 1.0);
  s += nightSkyNoStars(normalize(0.5 * up - 0.866 * east), up, 1.0);
  return s / 5.0;
}
vec3 gNightSkyAvg = vec3(0.0);
// 夜の地面（草地・土）の反射率。写真の地面の見え方に合わせて少し高め [ILLUSTRATIVE]
const float NIGHT_SKY_ALBEDO = 0.25;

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
// 地図のある惑星（ADR 0050）：x 極半径 / 赤道半径、y 環があるか（1/0）、および環パラメータ
uniform vec2 uSkyBShape[${SKY_BODY_MAX}];
uniform vec4 uSkyBRingParams[${SKY_BODY_MAX}];
// その天体から見た恒星の向き（ADR 0051）：惑星は観測者から見た向きと最大 10° 以上ずれ、欠け方が変わる
uniform vec3 uSkyBSun[${SKY_BODY_MAX}];
uniform int uSkyBN;
// 立っている惑星（半径 1、原点）の影（月食）：rgb = 恒星をじかに見たときに対する照度の比。
// 大気のある惑星は大気で屈折して影に入る光から計算した表（ADR 0086）、大気のない惑星は幾何の式（ADR 0038、planetShadowLight と同じ）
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
// 大気のない惑星・表の外（β/α が UMBRA_LUT_Y0..Y1 の外）の幾何の式（ADR 0038）：恒星の円盤の見えている割合と、決め打ちの赤い光
vec3 sf_planetShadowGeo(float sep, float beta) {
  if (sep >= beta + uSunRadius) return vec3(1.0);
  float white = 1.0 - sf_discOverlap(uSunRadius, beta, sep);
  float u = min(sep / max(beta - uSunRadius, 1e-9), 1.2);
  float red = SF_ATMO * ${UMBRA_CENTER_LIGHT.toExponential(3)} * exp(${UMBRA_EDGE_GAIN.toFixed(3)} * u) * (1.0 - white);
  // 色：中心ほど深い赤、縁は橙 [APPROXIMATION]
  vec3 rc = mix(vec3(1.0, 0.2, 0.05), vec3(1.0, 0.5, 0.22), clamp(u, 0.0, 1.0));
  return vec3(white) + red * rc / dot(rc, vec3(0.2126, 0.7152, 0.0722));
}
vec3 sf_planetShadow(vec3 P) {
  float r = max(length(P), 1.0);
  // 離角は atan2 で（acos は 1 の近くで float の精度が足りない）、小さい見かけの半径は級数で（D3D11 の asin の誤差、ADR 0029 追記）
  float sep = atan(length(cross(uSunDir, P)), max(-dot(uSunDir, P), 0.0) + 1e-30);
  if (dot(uSunDir, P) > 0.0) return vec3(1.0);
  float x = 1.0 / r;
  float beta = x < 0.1 ? x * (1.0 + x * x * (0.16666667 + x * x * 0.075)) : asin(x);
${atmo ? `  // 大気で屈折して影に入る光の表（ADR 0086、src/physics/umbraLight.ts）：列は sep/(β(1 + 大気の厚さ) + α)、行は β/α の対数
  float span = beta * uAtP0.x + uSunRadius;
  if (sep >= span) return vec3(1.0);
  float yl = log(beta / max(uSunRadius, 1e-9) / ${UMBRA_LUT_Y0.toFixed(4)}) / ${Math.log(UMBRA_LUT_Y1 / UMBRA_LUT_Y0).toFixed(6)};
  if (yl >= 0.0 && yl <= 1.0) {
    vec2 uv = vec2((0.5 + sep / span * ${(UMBRA_LUT_W - 1).toFixed(1)}) / ${AT_IRR_TEX_W.toFixed(1)},
      (${(AT_IRR_UMBRA_ROW + 0.5).toFixed(1)} + yl * ${(UMBRA_LUT_H - 1).toFixed(1)}) / ${AT_IRR_TEX_H.toFixed(1)});
    return max(textureLod(uAtIrr, uv, 0.0).rgb, vec3(0.0));
  }
  return sf_planetShadowGeo(sep, beta * ${SHADOW_ENLARGEMENT.toFixed(4)});` : `  return sf_planetShadowGeo(sep, beta);`}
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
// 環付きの天体（y = 0 の面、単位：赤道半径）の光線交差と単散乱 I/F [APPROXIMATION]
void sf_skyRing(int i, vec3 o, vec3 d, vec3 S, float ob, float pr, float dim, out float aR, out vec3 Lr, out float tR) {
  aR = 0.0;
  Lr = vec3(0.0);
  tR = abs(d.y) > 1e-6 ? -o.y / d.y : -1.0;
  if (tR <= 0.0) return;
  vec3 q = o + d * tR;
  float r = length(q.xz);
  float dr = pr / max(abs(d.y), 0.05);
  vec4 rp = uSkyBRingParams[i];
  float tau = ringTauScaled(r, dr, rp);
  if (tau <= 0.0) return;
  aR = clamp(1.0 - exp(-tau / max(abs(d.y), 0.08)), 0.0, 0.97);
  float mu = max(abs(d.y), 0.02);
  float mu0 = max(abs(S.y), 0.02);
  bool litSide = -d.y * S.y > 0.0;
  float cosTh = dot(d, S);
  // 粒の反射率と塵の割合は環の種類ごと（ADR 0095）
  float IF = ringIF(tau, mu, mu0, litSide, ringAlbedoPhase(tau, cosTh, rp));
  vec3 tint = ringTint(r, rp);
  // 近接描画の表示の係数 11 を、面の明るさの係数 1.15 で割って空の天体の尺度に [ILLUSTRATIVE]
  Lr = tint * (9.6 * IF * sf_ellShadow(q, S, ob)) * SUN_E * starColor();
  aR *= dim;
}
// 地図のある惑星（ADR 0050）：その天体の座標（uSkyBM、+y が自転軸）で扁平楕円体と環の面を光線で解く。
// 面はランベルト反射、環は近接描画（compactShaders の ringFragment）と同じ単散乱の I/F と表示の係数、環と惑星の互いの影
// 模様のある惑星（火星・木星・土星）の円盤：楕円体との交点（ADR 0051）。kP：覆う割合、Li：環の影を掛ける前の光、
// tP：交点までの距離（赤道半径の単位、交わらなければ 1e9）、pRing：体の座標の交点（環の影は呼ぶ側で 1 回、ADR 0098）
void sf_mappedDisc(int i, vec3 ro, float pa, float beta, float dim, float pr, vec3 o, vec3 d, vec3 S, float ob, out float kP, out vec3 Li, out float tP, out vec3 pRing) {
  float R = uSkyB[i].w;
  vec3 C = uSkyB[i].xyz;
  mat3 M = uSkyBM[i];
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
  kP = clamp(0.5 + (1.0 - h) / pr, 0.0, 1.0) * dim;
  float sq = sqrt(max(disc, 0.0)) / A;
  tP = -B / A - sq;
  Li = vec3(0.0);
  pRing = vec3(0.0, 1.0, 0.0);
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
    // 地図の平均は幾何アルベド p。ランベルト球の満ちた形の円盤の平均は (2/3)·a なので a = 1.5 p（ADR 0051。以前は 2/3 倍に暗かった）
    Li = 1.5 * a * max(dot(N, S), 0.0) * SUN_E * starColor();
    // 衛星の影（体の座標 → 立っている天体の座標：M は直交行列）
    if (uMetN > 0) Li *= sf_pointShadows(ro, C + R * (transpose(M) * p), uSkyBSun[i]);
    pRing = p;
  } else {
    kP = 0.0;
  }
  if (disc <= 0.0) tP = 1e9;
}
float sf_skyBodies(vec3 ro, vec3 rd, float pa, out vec3 L) {
  L = vec3(0.0);
  float cover = 0.0;
  // この中のノイズ（p1Noise・p1FbmRot）は暗黙の微分の texture なので、D3D では上限が定数のループでないとコンパイルできない。
  // 環・環の影・重ね方は模様のある惑星と同じ 1 か所で（FXC は呼ぶ場所ごとに複製する、ADR 0098）
  for (int i = 0; i < ${SKY_BODY_MAX}; i++) {
    if (i >= uSkyBN) break;
    vec3 C = uSkyB[i].xyz;
    float R = max(uSkyB[i].w, 1e-9);
    mat3 M = uSkyBM[i];
    vec3 dm = C - ro;
    float lm = length(dm);
    vec3 c = dm / lm;
    // 小さい角は級数で（D3D11 の asin は小角で約 6e-5 rad ずれ、小さい円盤では大きさが何割も変わる。ADR 0029 追記 2026-12-16）
    float sbk = min(1.0, uSkyB[i].w / lm);
    float beta = sbk < 0.1 ? sbk * (1.0 + sbk * sbk * (0.16666667 + sbk * sbk * 0.075)) : asin(sbk);
    // 画素より小さい円盤は面積の比で薄める（光の量を保つ）
    float w = max(beta, pa);
    float dim = min(1.0, (beta / w) * (beta / w));
    // 1 画素の大きさ（赤道半径の単位）
    float pr = pa / max(beta, 1e-9);
    vec3 o = M * (ro - C) / R;
    vec3 d = M * rd;
    vec3 S = M * uSkyBSun[i];
    float ob = uSkyBShape[i].x;
    bool ringed = uSkyBShape[i].y > 0.5;
    float aR = 0.0;
    vec3 Lr = vec3(0.0);
    float tR = -1.0;
    if (ringed) sf_skyRing(i, o, d, S, ob, pr, dim, aR, Lr, tR);
    float k = 0.0;
    vec3 Li = vec3(0.0);
    float tP = 1e9;
    vec3 pRing = vec3(0.0, 1.0, 0.0);
    if (uSkyBAlb[i].w > 3.5) {
      sf_mappedDisc(i, ro, pa, beta, dim, pr, o, d, S, ob, k, Li, tP, pRing);
    } else {
      float ang = atan(length(cross(rd, c)), dot(rd, c));
      k = clamp(0.5 + (w - ang) / pa, 0.0, 1.0) * dim;
      if (k > 0.0) {
        float q = clamp(ang / w, 0.0, 1.0);
        vec3 perp = rd - c * dot(rd, c);
        perp = length(perp) > 1e-9 ? normalize(perp) : vec3(0.0);
        vec3 nm = normalize(-c * sqrt(1.0 - q * q) + perp * q);
        vec3 Sd = uSkyBSun[i];
        float mu0 = dot(nm, Sd);
        float mu = max(dot(nm, -rd), 1e-3);
        vec3 a = uSkyBAlb[i].rgb;
        float mode = uSkyBAlb[i].w;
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
        pRing = M * nm;
        tP = lm / R - sqrt(max(0.0, 1.0 - q * q));
      }
    }
    if (k <= 0.0 && aR <= 0.0) continue;
    // 環の影（円盤の上）
    if (ringed && k > 0.0 && abs(S.y) > 1e-3) {
      float sHit = -pRing.y / S.y;
      if (sHit > 0.0) Li *= exp(-ringTauScaled(length(pRing.xz + sHit * S.xz), -0.02, uSkyBRingParams[i]) / abs(S.y));
    }
    if (k > 0.0 && aR > 0.0 && tR > tP) {
      L = mix(L, Lr, aR);
      L = mix(L, Li, k);
    } else {
      if (k > 0.0) L = mix(L, Li, k);
      if (aR > 0.0) L = mix(L, Lr, aR);
    }
    cover = max(cover, max(k, aR));
  }
  return cover;
}
// 湖面・海面に映る空の天体（ADR 0068）。波の傾きで崩れて流れる映り込みなので、模様（月の反射率と地形・地球の画像と雲・木星の地図）と
// 環は描かず、平均の反射率の球（月と岩石は Lommel–Seeliger、ほかはランベルト）と立っている惑星の影（月食）だけ。
// sf_skyBodies をそのまま呼ぶと湖面のプログラムのコンパイルが約 3 割重かった（湖面のプログラムの切り分け 2026-12-19、ADR 0054 追記 3）[APPROXIMATION]
float sf_skyBodiesRefl(vec3 ro, vec3 rd, float pa, out vec3 L) {
  L = vec3(0.0);
  float cover = 0.0;
  // 上限は uniform（テクスチャを読まないので定数でなくてよい。D3D のコンパイラが展開しないように、ADR 0051）
  for (int i = 0; i < min(uSkyBN, ${SKY_BODY_MAX}); i++) {
    vec3 dm = uSkyB[i].xyz - ro;
    float lm = length(dm);
    vec3 c = dm / lm;
    float sbk = min(1.0, uSkyB[i].w / lm);
    float beta = sbk < 0.1 ? sbk * (1.0 + sbk * sbk * (0.16666667 + sbk * sbk * 0.075)) : asin(sbk);
    float ang = atan(length(cross(rd, c)), dot(rd, c));
    float w = max(beta, pa);
    float k = clamp(0.5 + (w - ang) / pa, 0.0, 1.0) * min(1.0, (beta / w) * (beta / w));
    if (k <= 0.0) continue;
    float q = clamp(ang / w, 0.0, 1.0);
    vec3 perp = rd - c * dot(rd, c);
    perp = length(perp) > 1e-9 ? normalize(perp) : vec3(0.0);
    vec3 nm = normalize(-c * sqrt(1.0 - q * q) + perp * q);
    vec3 Sd = uSkyBSun[i];
    float m0 = max(dot(nm, Sd), 0.0);
    float mu = max(dot(nm, -rd), 1e-3);
    float mode = uSkyBAlb[i].w;
    vec3 Li;
    if (mode > 2.5 && mode < 3.5) {
      float ph = acos(clamp(dot(Sd, -c), -1.0, 1.0));
      float Bo = 1.0 / (1.0 + tan(0.5 * ph) / 0.06);
      Li = uSkyBAlb[i].rgb * 2.0 * m0 / (m0 + mu) * (1.0 + Bo) / 1.1;
    } else if (mode > 0.5 && mode < 1.5) {
      Li = uSkyBAlb[i].rgb * 2.0 * m0 / (m0 + mu);
    } else {
      Li = uSkyBAlb[i].rgb * m0;
    }
    Li *= SUN_E * starColor();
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
// 点の惑星・衛星の明るさは、星表の星と同じ「等級 → 表示」の換算（starCatalog.starDisplayPeak、γ で圧縮した演出の尺度）で描く。
// 前は光の量そのもの（太陽の放射照度の比 × SUN_E、昼の尺度）で描いていたので、夜の尺度の星と並ぶと金星（−4 等）でさえ
// 1 等星より暗く見えた（ユーザーの指摘 2026-12-12）。等級は m = −26.74 − 2.5 log₁₀(放射照度の比)（太陽の V 等級）[ESTABLISHED]
// 「見やすく」（uPointBoost）：1.5 等明るく、広がりを 4 倍（どの倍率でも数画素の玉）[ILLUSTRATIVE]
uniform float uPointBoost;
vec3 sf_pointBodies(vec3 ro, vec3 rd, float pa, out vec3 front) {
  vec3 back = vec3(0.0);
  front = vec3(0.0);
  float sig = 0.62 * pa;
  // 上限は uniform（D3D のコンパイラがループを展開しないように。展開するとコンパイルが数分かかる、ADR 0051）
  for (int i = 0; i < min(uMetN, ${METEOR_MAX}); i++) {
    float F = uMetP[i].x;
    if (F == 0.0) continue;
    vec3 v = normalize(uMetH[i].xyz - ro);
    float ang = atan(length(cross(v, rd)), dot(v, rd));
    // 見かけの等級は CPU で計算したもの（uMetH.w：反射の等級・恒星の光度・食を含む）。光の量 F は恒星からの距離の減光を
    // 含まない（その位置での照度との比）ので等級には使わない（ユーザーの指摘 2026-12-12：天王星が 6 等ほど明るすぎた）
    float m = uMetH[i].w - 1.5 * uPointBoost - uSkyTune.x;
    float peak = ${STAR_P0.toFixed(4)} * pow(10.0, -0.4 * ${STAR_MAG_GAMMA.toFixed(4)} * m);
    // 明るいほど少し大きく見えるが、星（上限 2.5 倍）より控えめに 1.4 倍まで：肉眼の惑星は瞬かない鋭い点に近い。
    // 金星（−4 等）を星と同じに広げると大きな光の玉に見えた（ユーザーの指摘 2026-12-12）。全体の光の量は保つ [ILLUSTRATIVE]
    float tsz = 1.0 + uSkyTune.y;
    float grow = clamp(pow(peak, 0.2) * tsz, 1.0, 1.4 * tsz);
    float w = exp(-0.5 * ang * ang / (sig * sig * grow * grow)) / (grow * grow);
    if (w < 1e-5) continue;
    vec3 L = peak * w * vec3(1.0, 0.95, 0.86) / 0.9541 * starColor();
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
// 光害の強さは独立の値（uNightSky2.z、0〜1、ADR 0067）：空に足す明るさは自然の夜空の 10^(1.6x) − 1 倍（nightLook.ts の lightPollutionSkyFactor）。
// 0.7（町の初期値）で約 12 倍（Bortle 6）
float lpSkyFactor() {
  return pow(10.0, 1.6 * clamp(uNightSky2.z, 0.0, 1.0)) - 1.0;
}
#define LP_ZENITH (AIRGLOW_ZENITH * lpSkyFactor())
// 色：ナトリウム灯の橙と白色 LED の混ざり
const vec3 LP_COLOR = vec3(0.98, 0.8, 0.62);
// 夜の雲を下から見たときの明るさ（雲の不透明度 1 あたり、表示の単位。ユーザーの指摘 2026-12-15：光害の空で雲が黒く見えた）。
//   - 街明かり：雲底が地上の照明の上向きの光を返す。曇ると都市の夜空は晴れた夜の数倍〜10 倍明るい（Kyba et al. 2011,
//     PLoS ONE 6, e17307、ベルリン）。晴れた空の天頂の光害の明るさの 2.5 倍（郊外）〜7.5 倍（都市）[APPROXIMATION]
//   - 光害のない所：上から来る大気光・星明かりを雲が通す分だけ（晴れた空の約 3 割）。暗い所では雲は黒い影に見える [APPROXIMATION]
vec3 cloudNightGlow(vec3 up) {
  vec3 c = AIRGLOW_ZENITH * uSkyGain * mix(AIRGLOW_COLOR, NL_BLUE, uNightSky.w) * 2.0 * 0.3 * nightGainAt(up);
  if (uNightSky2.z > 0.0 && uBand == 0) c += LP_ZENITH * uSkyGain * LP_COLOR * (2.5 + 5.0 * uNightSky2.z);
  return c;
}
// 窓の明かり（表示の単位）[ILLUSTRATIVE]
const float WINDOW_L = 0.3;
// 1 階の高さ [km]
const float FLOOR_KM = 0.0034;

// 都市（ADR 0034・0067・0068）[ILLUSTRATIVE]：観測者のまわり（半径 220 m）は開けた中央公園・展望広場。その外（〜4 km）に
// 2D グリッド DDA による真の 3D ビル群（複数段セットバック・屋上・ペントハウス・尖塔・3D 円錐電波塔）と遠景スカイライン。
float cityHash1(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float cityHash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

const float CITY_CELL = 0.088;   // 88 m 街区
// 中央の 4 区画（観測者が立つビルの区画）にはほかのビルを立てない（ADR 0099：前は半径 220 m の広場で、手前が広く暗い面だった）
const float CITY_INNER = 0.10;
// 観測者が立つビル（ADR 0099）：屋上の高さ [km]（standSite.ts の CITY_ROOF_M）、屋上の半幅、手すり壁の高さ・厚さ [km]
const float CITY_ROOF = ${(CITY_ROOF_M / 1000).toFixed(4)};
const float ROOF_HALF = 0.014;
const float PARAPET_H = 0.0011;
const float PARAPET_T = 0.00035;
const float CITY_OUTER = 3.95;   // 3D DDA 追跡上限 [km]
const float CITY_MAX_H = 0.36;   // 最大タワー + 尖塔高さ [km]
const float TOWER_D = 1.95;
const float TOWER_H = 0.34;

struct CityHit {
  float t;        // 視線距離 [km]（未命中なら負）
  float id;       // 建物 ID（>= 9000 電波塔, >= 8000 遠景スカイライン）
  float h;        // 建物総高 [km]
  float z;        // 曲面地面からの高さ [km]
  float wallU;    // 壁面横座標 [km]
  float roofRim;  // 屋上縁からの距離 [km]
  vec3 norm;      // 局所接空間法線（東, 北, 上）
  float kind;     // 0: 壁, 1: 屋上, 2: 電波塔, 3: 遠景スカイライン, 4: 尖塔・ペントハウス
};

// 4 つの都心クラスタ密度（北・NNE 正面に主都心 CBD、WNW・ESE・南に副都心）
float cityDistrict(vec2 p) {
  vec2 d1 = p - vec2(0.24, 1.38);
  vec2 d2 = p - vec2(-1.18, 0.68);
  vec2 d3 = p - vec2(1.32, -0.32);
  vec2 d4 = p - vec2(-0.42, -1.38);
  float c1 = exp(-dot(d1, d1) / 0.62);
  float c2 = exp(-dot(d2, d2) / 0.58) * 0.86;
  float c3 = exp(-dot(d3, d3) / 0.64) * 0.78;
  float c4 = exp(-dot(d4, d4) / 0.72) * 0.68;
  return clamp(0.18 + max(max(c1, c2), max(c3, c4)) * 0.82, 0.18, 1.0);
}

// 3D 軸平行箱との交差判定（スラブ法、ゼロ除算・NaN 防止済み）
bool cityBoxHit(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax, out float tHit, out vec3 nHit) {
  vec3 rds = vec3(
    abs(rd.x) < 1e-7 ? (rd.x >= 0.0 ? 1e-7 : -1e-7) : rd.x,
    abs(rd.y) < 1e-7 ? (rd.y >= 0.0 ? 1e-7 : -1e-7) : rd.y,
    abs(rd.z) < 1e-7 ? (rd.z >= 0.0 ? 1e-7 : -1e-7) : rd.z
  );
  vec3 invD = 1.0 / rds;
  vec3 t0 = (bMin - ro) * invD;
  vec3 t1 = (bMax - ro) * invD;
  vec3 tSm = min(t0, t1);
  vec3 tBg = max(t0, t1);
  float tNear = max(max(tSm.x, tSm.y), tSm.z);
  float tFar = min(min(tBg.x, tBg.y), tBg.z);
  if (tFar < max(tNear, 0.0)) return false;
  tHit = tNear > 0.0 ? tNear : tFar;
  if (tNear <= 0.0) {
    nHit = vec3(0.0, 0.0, 1.0);
    return true;
  }
  vec3 sgn = -sign(rds);
  if (tSm.x >= tSm.y && tSm.x >= tSm.z) nHit = vec3(sgn.x, 0.0, 0.0);
  else if (tSm.y >= tSm.z) nHit = vec3(0.0, sgn.y, 0.0);
  else nHit = vec3(0.0, 0.0, sgn.z);
  return true;
}

// 2D グリッド DDA による真の 3D ビル群レイキャスト
bool cityTrace(vec2 rh, float rv, float hKm, out CityHit hit) {
  hit.t = -1.0;
  if (hKm > 8.0 || (hKm > CITY_MAX_H && rv >= 0.0)) return false;
  float rhLen = length(rh);
  if (rhLen < 1e-4) return false;
  float tStart = max(CITY_INNER / rhLen, rv < -1e-5 ? max(0.0, (CITY_MAX_H - hKm) / rv) : 0.0);
  float tEnd = min(CITY_OUTER / rhLen, rv > 1e-5 ? (CITY_MAX_H - hKm) / rv : (rv < -1e-5 ? (-0.005 - hKm) / rv : 1e9));
  if (tEnd <= tStart) return false;

  vec2 p0 = rh * tStart;
  vec2 stepDir = vec2(rh.x >= 0.0 ? 1.0 : -1.0, rh.y >= 0.0 ? 1.0 : -1.0);
  vec2 invRh = 1.0 / (abs(rh) + vec2(1e-7));
  vec2 cell = floor(p0 / CITY_CELL);
  vec2 tDelta = CITY_CELL * invRh;
  vec2 cellOrigin = cell * CITY_CELL;
  vec2 distB = vec2(
    stepDir.x > 0.0 ? (cellOrigin.x + CITY_CELL - p0.x) : (p0.x - cellOrigin.x),
    stepDir.y > 0.0 ? (cellOrigin.y + CITY_CELL - p0.y) : (p0.y - cellOrigin.y)
  );
  vec2 tSide = tStart + distB * invRh;
  float tCur = tStart;
  float rSafe = max(uRadiusKm, 100.0);
  int maxSt = min(48, uAtmoSteps * 5);

  for (int st = 0; st < 48; st++) {
    if (st >= maxSt) break;
    float tNext = min(tSide.x, tSide.y);
    vec2 cc = (cell + 0.5) * CITY_CELL;
    float d = length(cc);
    if (d >= CITY_INNER && d <= CITY_OUTER) {
      float distW = cityDistrict(cc);
      float h0 = cityHash2(cell + uSeed.xy * 13.7);
      if (!(distW < 0.55 && h0 < 0.08)) {
        float h1 = cityHash2(cell + vec2(17.3, 41.9) + uSeed.xy * 7.1);
        float edgeRamp = smoothstep(CITY_INNER, 0.55, d);
        float outerRamp = 1.0 - smoothstep(3.15, CITY_OUTER, d);
        float tall = pow(max(h1, 1e-4), mix(3.0, 1.35, distW));
        float H = (0.018 + (0.036 + 0.24 * distW) * tall) * mix(0.75, 1.0, edgeRamp) * mix(0.32, 1.0, outerRamp);
        if (distW > 0.72 && h1 > 0.87 && edgeRamp > 0.7) {
          H = max(H, 0.25 + 0.07 * cityHash2(cell + vec2(91.1, 3.7)));
        }
        float zCurv = d * d / (2.0 * rSafe);
        float zA = hKm + rv * tCur + zCurv;
        float zB = hKm + rv * min(tNext, tEnd) + zCurv;
        float maxZ = H + (H > 0.14 ? 0.042 : 0.008);
        if (min(zA, zB) <= maxZ) {
          float h2 = cityHash2(cell + vec2(53.1, 19.7));
          float h3 = cityHash2(cell + vec2(83.9, 67.3));
          float h4 = cityHash2(cell + vec2(29.3, 97.1));
          float h5 = cityHash2(cell + vec2(11.7, 73.9));
          float aveX = step(abs(mod(cell.x, 4.0)), 0.5) * 0.005;
          float aveY = step(abs(mod(cell.y, 4.0)), 0.5) * 0.005;
          vec2 pad = vec2(0.009 + 0.007 * h2 + aveX, 0.009 + 0.007 * h3 + aveY);
          vec2 jitter = (vec2(h4, h5) - 0.5) * 0.006;
          vec2 b0 = cell * CITY_CELL + pad + jitter;
          vec2 b1 = (cell + 1.0) * CITY_CELL - pad + jitter;
          b1 = max(b1, b0 + vec2(0.028));

          vec3 lro = vec3(0.0, 0.0, hKm + zCurv);
          vec3 lrd = vec3(rh.x, rh.y, rv);
          float bestT = 1e9;
          vec3 bestN = vec3(0.0, 0.0, 1.0);
          vec2 bestMin = b0;
          vec2 bestMax = b1;
          float bestKind = 0.0;

          float th;
          vec3 nh;
          bool tiered = H > 0.068 && h4 > 0.32;
          float H1 = tiered ? H * (0.52 + 0.24 * h5) : H;
          if (cityBoxHit(lro, lrd, vec3(b0, -0.01), vec3(b1, H1), th, nh) && th < bestT) {
            bestT = th; bestN = nh; bestMin = b0; bestMax = b1;
            bestKind = nh.z > 0.5 ? 1.0 : 0.0;
          }
          if (tiered) {
            vec2 inset = (b1 - b0) * (0.12 + 0.07 * h2);
            vec2 u0 = b0 + inset;
            vec2 u1 = b1 - inset;
            if (cityBoxHit(lro, lrd, vec3(u0, H1 - 0.002), vec3(u1, H), th, nh) && th < bestT) {
              bestT = th; bestN = nh; bestMin = u0; bestMax = u1;
              bestKind = nh.z > 0.5 ? 1.0 : 0.0;
            }
          }
          if (H > 0.12 && h2 > 0.42) {
            vec2 pIn = (b1 - b0) * 0.28;
            vec2 p0b = b0 + pIn;
            vec2 p1b = b1 - pIn;
            if (cityBoxHit(lro, lrd, vec3(p0b, H - 0.001), vec3(p1b, H + 0.007), th, nh) && th < bestT) {
              bestT = th; bestN = nh; bestMin = p0b; bestMax = p1b;
              bestKind = nh.z > 0.5 ? 1.0 : 4.0;
            }
          }
          if (H > 0.17 && h3 > 0.55) {
            vec2 ctr = 0.5 * (b0 + b1);
            vec2 s0 = ctr - vec2(0.0013);
            vec2 s1 = ctr + vec2(0.0013);
            if (cityBoxHit(lro, lrd, vec3(s0, H), vec3(s1, H + 0.036), th, nh) && th < bestT) {
              bestT = th; bestN = nh; bestMin = s0; bestMax = s1;
              bestKind = 4.0;
            }
          }

          if (bestT < 1e8) {
            vec3 hp = lro + lrd * bestT;
            float wallU = abs(bestN.x) > 0.5 ? (hp.y - bestMin.y) : (hp.x - bestMin.x);
            float rimX = min(hp.x - bestMin.x, bestMax.x - hp.x);
            float rimY = min(hp.y - bestMin.y, bestMax.y - hp.y);
            hit.t = bestT;
            hit.id = cell.x * 73.0 + cell.y * 157.0 + 17.0;
            hit.h = H;
            hit.z = hp.z;
            hit.wallU = wallU;
            hit.roofRim = min(rimX, rimY);
            hit.norm = bestN;
            hit.kind = bestKind;
            return true;
          }
        }
      }
    }
    if (tNext >= tEnd) break;
    tCur = tNext;
    if (tSide.x < tSide.y) {
      tSide.x += tDelta.x;
      cell.x += stepDir.x;
    } else {
      tSide.y += tDelta.y;
      cell.y += stepDir.y;
    }
  }
  return false;
}

// 観測者が立つビルの屋上と手すり壁（ADR 0099）[ILLUSTRATIVE]：屋上は観測者を中心に一辺 28 m、縁に高さ 1.1 m の壁。
// kind 5：屋上の床、6：手すり壁。目が屋上より下（降りる途中など）のときは描かない
bool cityRoof(vec2 rh, float rv, float hKm, out CityHit hit) {
  hit.t = -1.0;
  if (hKm <= CITY_ROOF) return false;
  vec3 lro = vec3(0.0, 0.0, hKm);
  vec3 lrd = vec3(rh, rv);
  float bestT = 1e9;
  vec3 bestN = vec3(0.0, 0.0, 1.0);
  float kind = 5.0;
  float th;
  vec3 nh;
  if (cityBoxHit(lro, lrd, vec3(-ROOF_HALF, -ROOF_HALF, -0.01), vec3(ROOF_HALF, ROOF_HALF, CITY_ROOF), th, nh) && th > 0.0) {
    bestT = th;
    bestN = nh;
    kind = nh.z > 0.5 ? 5.0 : 6.0;
  }
  // 手すり壁：4 辺の細い箱（上限は uniform から：FXC が展開しないように、ADR 0051 §8）
  for (int k = 0; k < 4 + min(uBand, 0); k++) {
    float sx = k == 0 ? 1.0 : k == 1 ? -1.0 : 0.0;
    float sy = k == 2 ? 1.0 : k == 3 ? -1.0 : 0.0;
    vec2 lo = sx != 0.0 ? vec2(sx > 0.0 ? ROOF_HALF - PARAPET_T : -ROOF_HALF, -ROOF_HALF) : vec2(-ROOF_HALF, sy > 0.0 ? ROOF_HALF - PARAPET_T : -ROOF_HALF);
    vec2 hi = sx != 0.0 ? vec2(sx > 0.0 ? ROOF_HALF : -ROOF_HALF + PARAPET_T, ROOF_HALF) : vec2(ROOF_HALF, sy > 0.0 ? ROOF_HALF : -ROOF_HALF + PARAPET_T);
    if (cityBoxHit(lro, lrd, vec3(lo, CITY_ROOF - 0.0001), vec3(hi, CITY_ROOF + PARAPET_H), th, nh) && th > 0.0 && th < bestT) {
      bestT = th;
      bestN = nh;
      kind = 6.0;
    }
  }
  if (bestT > 1e8) return false;
  vec3 hp = lro + lrd * bestT;
  hit.t = bestT;
  hit.id = 7777.0;
  hit.h = CITY_ROOF;
  hit.z = hp.z;
  hit.wallU = abs(bestN.x) > 0.5 ? hp.y : hp.x;
  hit.roofRim = ROOF_HALF - max(abs(hp.x), abs(hp.y));
  hit.norm = bestN;
  hit.kind = kind;
  return true;
}

// 3D 円錐型ランドマーク電波塔（2 本の展望デッキ + 頂上アンテナ）
bool cityLandmarkTower(vec2 rh, float rv, float hKm, out CityHit hit) {
  hit.t = -1.0;
  float rh2 = dot(rh, rh);
  if (rh2 < 1e-8) return false;
  float az0 = 0.27 + 0.14 * (fract(uSeed.x * 0.173) - 0.5);
  vec2 c = vec2(sin(az0), cos(az0));
  vec2 tc = c * TOWER_D;
  float tClosest = dot(tc, rh) / rh2;
  if (tClosest <= 0.0) return false;
  vec2 perp = rh * tClosest - tc;
  float dPerp = length(perp);
  if (dPerp > 0.036) return false;

  float zCurv = TOWER_D * TOWER_D / (2.0 * max(uRadiusKm, 100.0));
  float zApprox = hKm + rv * tClosest + zCurv;
  if (zApprox < -0.02 || zApprox > TOWER_H + 0.045) return false;

  float zC = clamp(zApprox, 0.0, TOWER_H);
  float rTw = zApprox > TOWER_H ? 0.0014 : 0.026 * pow(max(1.0 - zC / TOWER_H, 1e-4), 1.55) + 0.0022;
  if (zApprox > 0.140 && zApprox < 0.162) rTw = max(rTw, 0.016);
  if (zApprox > 0.242 && zApprox < 0.258) rTw = max(rTw, 0.011);
  if (dPerp > rTw) return false;

  float dz = sqrt(max(rTw * rTw - dPerp * dPerp, 0.0));
  float t = max(tClosest - dz / sqrt(rh2), 0.01);
  float z = hKm + rv * t + zCurv;
  if (z < 0.0 || z > TOWER_H + 0.038) return false;

  vec2 rel = rh * t - tc;
  vec2 rn = length(rel) > 1e-6 ? normalize(rel) : -c;
  hit.t = t;
  hit.id = 9999.0;
  hit.h = TOWER_H;
  hit.z = z;
  hit.wallU = atan(rn.x, rn.y) * rTw;
  hit.roofRim = 0.0;
  hit.norm = normalize(vec3(rn.x, rn.y, 0.06));
  hit.kind = 2.0;
  return true;
}

// 遠景スカイライン（4 km 以遠の霞んだ高層ビル群シルエット）
bool cityFarSkyline(vec2 rh, float rv, float hKm, out CityHit hit) {
  hit.t = -1.0;
  if (rv < -0.025 || rv > 0.055 || hKm > 1.5) return false;
  float rhLen = length(rh);
  if (rhLen < 1e-4) return false;
  vec2 dirH = rh / rhLen;
  float az = atan(dirH.x, dirH.y);
  float rSafe = max(uRadiusKm, 100.0);

  for (int layer = 0; layer < 2; layer++) {
    float D = layer == 0 ? 4.9 : 7.4;
    float w = layer == 0 ? 0.024 : 0.017;
    float off = layer == 0 ? 0.19 : 0.63;
    float bi = floor(az / w + off);
    float bid = 8000.0 + float(layer) * 500.0 + bi;
    if (cityHash1(bid) < 0.12) continue;
    float azc = (bi + 0.5 - off) * w;
    vec2 cn = vec2(sin(azc), cos(azc));
    float den = dot(rh, cn);
    if (den < 1e-3) continue;
    float t = D / den;
    float lat = dot(rh * t, vec2(cn.y, -cn.x));
    float hw = D * tan(0.5 * w) * (0.72 + 0.22 * cityHash1(bid + 3.0));
    if (abs(lat) > hw) continue;
    float distW = cityDistrict(cn * (layer == 0 ? 1.6 : 1.9));
    float H = (0.024 + (layer == 0 ? 0.16 : 0.19) * distW * pow(max(cityHash1(bid + 5.0), 1e-4), 1.7));
    if (cityHash1(bid + 9.0) > 0.5 && abs(lat) > hw * 0.65) H *= 0.72;
    float z = hKm + rv * t + D * D / (2.0 * rSafe);
    if (z < 0.0 || z > H) continue;
    hit.t = t;
    hit.id = bid;
    hit.h = H;
    hit.z = z;
    hit.wallU = lat;
    hit.roofRim = 0.0;
    hit.norm = vec3(-cn.x, -cn.y, 0.0);
    hit.kind = 3.0;
    return true;
  }
  return false;
}

// 純 ALU の滑らかな 2D ノイズ（texture(uNoise) を使わないため FXC コンパイル・ループ内で安全）
float lsValNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = cityHash2(i);
  float b = cityHash2(i + vec2(1.0, 0.0));
  float c = cityHash2(i + vec2(0.0, 1.0));
  float d = cityHash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float lsRidgeFbm(vec2 p, float ridgeMix) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  // 上限は uniform から：定数だと FXC が 4 オクターブを展開し、山並みの関数の複製ごとに 4 倍になった（2026-12-19、ADR 0051 §8）
  for (int i = 0; i < 4 + min(uBand, 0); i++) {
    float v = lsValNoise2(p);
    float rv = 1.0 - abs(2.0 * v - 1.0);
    rv = rv * rv * (1.25 - 0.25 * rv);
    sum += amp * mix(v, rv, ridgeMix);
    norm += amp;
    p = rot * p * 2.07 + vec2(13.1, 7.7);
    amp *= 0.48;
  }
  return sum / norm;
}

// 地平線の奥の山並み（ADR 0066・0067、ADR 0068 刷新）[ILLUSTRATIVE]：3 層（12・35・90 km、高原・湖畔は 9.5・22・46 km）。
// 純 ALU の尾根ノイズで稜線と斜面の陰影を描き、湖面反射（seaShade）からも同じ関数を呼んで山影を水鏡に映す。高地（マウナケア・アタカマ等）のテラス高度 < 6.5 km では周辺の山並みが地平線に映える
const float FR_D[3] = float[3](12.0, 35.0, 90.0);
float farRidgeDist(int k, int land) {
  return land == 1 ? (k == 0 ? 9.5 : k == 1 ? 22.0 : 46.0) : FR_D[k];
}
float farRidge(vec2 hz, int k, float hKm, float sc, int land, out float peakKm) {
  float D = farRidgeDist(k, land);
  float effH = hKm < 6.5 ? min(hKm, 0.18) : (hKm - 6.32);
  if (land == 1) {
    // 稜線の傾き（ADR 0096 追記）：奥の層の斜面は 50% が 6°・90% が 21°・99% が 36° 以下（前は 15・43・62°で、尖った峰が並んだ）。
    // 横の周期を広げ・尾根の鋭さ（rMix）と峰を細らせる冪を下げ・岩のむらを弱め・頂を柔らかく頭打ちに [ILLUSTRATIVE]
    float fk = k == 0 ? 2.6 : k == 1 ? 3.6 : 4.0;
    float rMix = k == 0 ? 0.42 : k == 1 ? 0.55 : 0.60;
    vec2 sp = hz * fk + vec2(17.3 * float(k), 31.7) + uSeed.xy * 11.3;
    float nEnv = lsRidgeFbm(hz * (1.35 + 0.45 * float(k)) + vec2(41.9 * float(k), 19.3) + uSeed.xy * 7.1, 0.35);
    float env = smoothstep(0.24, 0.78, nEnv);
    float n = lsRidgeFbm(sp, rMix);
    // 頂は柔らかく頭打ち（r (1 − r/4)、r ≤ 1.6）：1 で切ると、尖りを弱めた分だけ頂が平らな台地になった
    float rLin = clamp((n - 0.22) / 0.64, 0.0, 1.6);
    float rRaw = rLin * (1.0 - 0.25 * rLin);
    float crest = pow(rRaw, k == 0 ? 1.1 : 1.05);
    if (k >= 1) {
      float crag = lsRidgeFbm(hz * (fk * 2.9) + vec2(53.1 * float(k), 71.3) + uSeed.xy * 13.7, 0.92);
      crest = clamp(crest + 0.07 * (crag - 0.38) * (0.35 + 0.65 * crest), 0.0, 1.08);
    }
    float northBoost = 0.72 + 0.50 * smoothstep(-0.35, 0.55, hz.y);
    float H = k == 0 ? 0.48 : k == 1 ? 1.95 : 5.5;
    float prof = k == 0
      ? (0.08 + 0.92 * (0.28 * env + 0.72 * crest * (0.42 + 0.58 * env)))
      : (0.08 + 0.92 * (0.18 * env + 0.82 * crest * (0.34 + 0.66 * env)));
    peakKm = sc * H * northBoost * prof;
    return (peakKm - effH) / D - D / (2.0 * max(uRadiusKm, 100.0));
  }
  float fk = k == 0 ? 0.75 : k == 1 ? 1.15 : 1.60;
  float rMix = k == 0 ? 0.14 : k == 1 ? 0.22 : 0.28;
  vec2 sp = hz * fk + vec2(17.3 * float(k), 31.7) + uSeed.xy * 11.3;
  float n = lsRidgeFbm(sp, rMix);
  float rn = smoothstep(0.18, 0.86, n);
  float H = k == 0 ? 0.26 : k == 1 ? 0.68 : 1.25;
  peakKm = sc * H * (0.14 + 0.86 * rn);
  return (peakKm - effH) / D - D / (2.0 * max(uRadiusKm, 100.0));
}
// 稜線の仰角 e（向き hz）と、e が el より上のときだけすぐ横（hzOff）の仰角 e2（斜面の向き用）を返す (e, e2)。
// farRidge を呼ぶ場所を 1 つにまとめる（FXC は呼ぶ場所ごとに複製する。地表の空のコンパイルが重くなった分の切り分け 2026-12-19）。
// ループの上限は uniform から（定数だと FXC が展開する、ADR 0051 §8）。e2 を求めないときは e2 = e
vec2 farRidgePair(vec2 hz, vec2 hzOff, float el, int k, float hKm, float sc, int land, out float peakKm) {
  vec2 e = vec2(0.0);
  peakKm = 0.0;
  for (int j = 0; j < 2 + min(uBand, 0); j++) {
    float pkJ;
    float v = farRidge(j == 0 ? hz : hzOff, k, hKm, sc, land, pkJ);
    if (j == 0) {
      e = vec2(v);
      peakKm = pkJ;
      if (!(el < v)) break;
    } else e.y = v;
  }
  return e;
}

// 3D 森林（ADR 0068 刷新）[ILLUSTRATIVE]：観測者のまわり（半径 68 m）は開けた草地、その外（〜850 m）に
// 純 ALU 2D グリッド DDA による真の 3D 針葉樹林（幹 + 多段円錐の枝葉 + 3D 法線）と遠景の樹林帯
struct ForestHit {
  float t;
  float id;
  float zf;
  float bough;
  vec3 norm;
  float kind; // 0: 葉, 1: 幹, 2: 遠景樹林帯
};
const float FOREST_CELL = 0.026;
const float FOREST_INNER = 0.068;
const float FOREST_OUTER = 0.85;
const float FOREST_MAX_H = 0.036;

bool forestTrace(vec2 rh, float rv, float hLocal, out ForestHit hit) {
  hit.t = -1.0;
  if (hLocal > 1.5 || (hLocal > FOREST_MAX_H && rv >= 0.0)) return false;
  float rhLen = length(rh);
  if (rhLen < 1e-4) return false;
  float tStart = max(FOREST_INNER / rhLen, rv < -1e-5 ? max(0.0, (FOREST_MAX_H - hLocal) / rv) : 0.0);
  float tEnd = min(FOREST_OUTER / rhLen, rv > 1e-5 ? (FOREST_MAX_H - hLocal) / rv : (rv < -1e-5 ? (-0.004 - hLocal) / rv : 1e9));
  if (tEnd <= tStart) return false;

  vec2 p0 = rh * tStart;
  vec2 stepDir = vec2(rh.x >= 0.0 ? 1.0 : -1.0, rh.y >= 0.0 ? 1.0 : -1.0);
  vec2 invRh = 1.0 / (abs(rh) + vec2(1e-7));
  vec2 cell = floor(p0 / FOREST_CELL);
  vec2 tDelta = FOREST_CELL * invRh;
  vec2 cellOrigin = cell * FOREST_CELL;
  vec2 distB = vec2(
    stepDir.x > 0.0 ? (cellOrigin.x + FOREST_CELL - p0.x) : (p0.x - cellOrigin.x),
    stepDir.y > 0.0 ? (cellOrigin.y + FOREST_CELL - p0.y) : (p0.y - cellOrigin.y)
  );
  vec2 tSide = tStart + distB * invRh;
  float rSafe = max(uRadiusKm, 100.0);
  float rh2 = dot(rh, rh);
  int maxSt = min(40, uAtmoSteps * 4);

  for (int st = 0; st < 40; st++) {
    if (st >= maxSt) break;
    float tNext = min(tSide.x, tSide.y);
    vec2 cc = (cell + 0.5) * FOREST_CELL;
    float d = length(cc);
    if (d >= FOREST_INNER && d <= FOREST_OUTER) {
      float tid = cell.x * 71.0 + cell.y * 163.0 + 37.0;
      float h0 = cityHash2(cell + uSeed.xy * 9.3);
      float dens = lsValNoise2(cc * 4.2 + uSeed.xy * 1.7);
      // 北向きに細道・視界の抜けを 1 本作る
      bool onTrail = abs(cc.x - 0.022 * sin(cc.y * 14.0)) < 0.013 && cc.y > 0.0 && cc.y < 0.17;
      if (!onTrail && h0 < smoothstep(0.18, 0.72, dens) * 0.92 + 0.12) {
        float h1 = cityHash2(cell + vec2(13.7, 29.1) + uSeed.xy * 3.7);
        float h2 = cityHash2(cell + vec2(43.9, 11.3));
        float h3 = cityHash2(cell + vec2(79.3, 53.7));
        float h4 = cityHash2(cell + vec2(19.7, 89.3));
        float h5 = cityHash2(cell + vec2(61.1, 37.9));
        vec2 tc = cc + (vec2(h2, h3) - 0.5) * (0.68 * FOREST_CELL);
        float tClosest = dot(tc, rh) / rh2;
        if (tClosest > 0.0) {
          float H = (0.014 + 0.019 * pow(max(h1, 1e-4), 1.25)) * (0.78 + 0.34 * dens);
          float R0 = H * (0.21 + 0.08 * h4);
          vec2 perp = rh * tClosest - tc;
          float dPerp = length(perp);
          if (dPerp <= R0 * 1.05) {
            float dzCyl = sqrt(max(R0 * R0 - dPerp * dPerp, 0.0)) / rhLen;
            float tFront = max(tClosest - dzCyl * 0.65, 0.005);
            float zCurv = d * d / (2.0 * rSafe);
            float z0 = hLocal + rv * tFront + zCurv;
            float zf = z0 / H;
            if (zf >= -0.05 && zf <= 1.0) {
              vec2 rel = rh * tFront - tc;
              vec2 rn = length(rel) > 1e-6 ? normalize(rel) : normalize(-tc);
              float phi = atan(rn.x, rn.y);
              float tiers = 5.0 + floor(4.0 * h5);
              float zClamp = clamp(zf, 0.0, 1.0);
              float tierF = fract((1.0 - zClamp) * tiers);
              float boughShape = 0.54 + 0.46 * pow(tierF, 0.72);
              float branchWave = 0.87 + 0.13 * sin(phi * (5.0 + floor(3.0 * h2)) + floor((1.0 - zClamp) * tiers) * 2.1);
              float rCrown = (1.0 - zClamp) * R0 * boughShape * branchWave;
              float rTrunk = R0 * 0.11;
              bool hitFoliage = zf >= 0.13 && dPerp <= rCrown;
              bool hitTrunk = zf < 0.16 && dPerp <= rTrunk;
              if (hitFoliage || hitTrunk) {
                float rUse = hitFoliage ? rCrown : rTrunk;
                float dzHit = sqrt(max(rUse * rUse - dPerp * dPerp, 0.0)) / rhLen;
                float tHit = max(tClosest - dzHit, 0.005);
                vec2 relH = rh * tHit - tc;
                vec2 rnH = length(relH) > 1e-6 ? normalize(relH) : rn;
                hit.t = tHit;
                hit.id = tid;
                hit.zf = zClamp;
                hit.bough = tierF;
                hit.kind = hitFoliage ? 0.0 : 1.0;
                hit.norm = normalize(vec3(rnH.x, rnH.y, hitFoliage ? (0.38 + 0.38 * (1.0 - tierF)) : 0.0));
                return true;
              }
            }
          }
        }
      }
    }
    if (tNext >= tEnd) break;
    if (tSide.x < tSide.y) {
      tSide.x += tDelta.x;
      cell.x += stepDir.x;
    } else {
      tSide.y += tDelta.y;
      cell.y += stepDir.y;
    }
  }
  return false;
}

bool forestFarCanopy(vec2 rh, float rv, float hLocal, out ForestHit hit) {
  hit.t = -1.0;
  if (hLocal > 1.5 || rv < -0.025 || rv > 0.045) return false;
  float rhLen = length(rh);
  if (rhLen < 1e-4) return false;
  vec2 dirH = rh / rhLen;
  float az = atan(dirH.x, dirH.y);
  float D = 1.05;
  float t = D / rhLen;
  float z = hLocal + rv * t + D * D / (2.0 * max(uRadiusKm, 100.0));
  float H = 0.017 + 0.013 * lsValNoise2(vec2(az * 52.0, 2.3) + uSeed.xy * 3.1) + 0.005 * lsValNoise2(vec2(az * 155.0, 5.1));
  if (z < -0.02 || z > H) return false;
  hit.t = t;
  hit.id = floor(az * 80.0);
  hit.zf = clamp(z / max(H, 0.001), 0.0, 1.0);
  hit.bough = lsValNoise2(vec2(az * 140.0, z * 450.0));
  hit.norm = normalize(vec3(-dirH.x, -dirH.y, 0.32));
  hit.kind = 2.0;
  return true;
}

// 建物の壁（アルベド 0.22、壁の向き nb で太陽を受ける）
// litPos：照らされる点（中心から、半径の単位。山並みは峰の高さ、ほかは地面のすぐ上）、sunSh：地形の影（直達光だけ）
vec3 ls_facade(vec3 n, vec3 nb, vec3 wp, vec3 V, vec3 litPos, float sunSh) {
  ${atmo ? `return aerial(0.22 * groundIllumAt(litPos, nb, uSunDir, sunSh) * SUN_E * starColor(), wp, V);`
         : `return 0.22 * max(dot(nb, uSunDir), 0.0) * sunSh * clamp(dot(normalize(litPos), uSunDir) * 50.0 + 0.5, 0.0, 1.0) * SUN_E * starColor();`}
}
${atmo ? `
// 海面：フレネル反射（水 n = 1.33、Schlick）で空を映し、太陽のきらめきは Cox & Munk (1954) の波の傾きの分布（風速 5 m/s）、
// 水の中から戻る光（深い海のアルベド約 0.02、青緑）。近くの波は波長 4〜40 m の 4 つの深水波（ω = √(g k)）で、画素より細かい波は消す
// （その傾きはきらめきの分布が受け持つ）。近くの波は風上の向きのまわりに散らした 7 つの波（波長 2〜35 m）。空・天の川・彗星の映り込みはキューブマップから [APPROXIMATION]
const float SEA_SIGMA2 = 0.003 + 0.00512 * 5.0;
// 湖（ADR 0068）：calm = 1 で波を小さく（振幅 0.3 倍・波長も短く）、細かい波の傾きの分散も小さく（σ² = 0.0025、さざ波）。
// 月・夕日・明るい星・天の川の映り込みは細く縦に伸びた光の柱になる
// 湖面のプログラム（SF_PASS 5）で seaShade が一緒に求める視線の大気（main がそのまま使う）
vec3 gSeaViewIns = vec3(0.0);
vec3 gSeaViewTv = vec3(1.0);
vec3 seaShade(vec3 n, vec3 rd, vec3 wp, float t, vec3 east, vec3 north, float calm, float shoreDist, float hKm) {
  float s2 = mix(SEA_SIGMA2, 0.0022, calm);
  float Rm = uRadiusKm * 1000.0;
  vec3 dw = rd * t;
  vec2 p = vec2(dot(dw, east), dot(dw, north)) * Rm;
  float foot = t * Rm * uPixelAngle / max(-dot(rd, n), 0.02);
  vec2 grad = vec2(0.0);
  float shoreCalm = mix(0.32, 1.0, smoothstep(0.0, 28.0, shoreDist));
  float nlS = nightLookF(n);
  // 風上の向きのまわり ±70° に散らした 7 つの波（波長 2〜35 m、位相も散らす）。上限は uniform から（break のないループは FXC が展開する、ADR 0051 §8）
  for (int i = 0; i < 7 + min(uBand, 0); i++) {
    float fi = float(i);
    float lambda = mix(42.0, 6.0, calm) * pow(0.62, fi);
    float k = 6.2831853 / lambda;
    float ang = 0.6 + 1.22 * (ls_hash(fi * 3.1) - 0.5) * 2.0;
    vec2 dir = vec2(cos(ang), sin(ang));
    float fade = 1.0 - smoothstep(0.25, 1.0, foot * 2.2 / lambda);
    grad += dir * (mix(0.046, 0.011, calm) * cos(dot(dir, p) * k - sqrt(9.81 * k) * uTime + 6.2831853 * ls_hash(fi + 0.5))) * fade;
  }
  grad *= shoreCalm;
  // 画素より細かい波の傾き：Cox & Munk のガウス分布から画素ごと・フレームごとに引く（夜は外洋のざらつきを抑えてうねりと光の道を見せる）
  float fr = mod(uFrame, 64.0);
  float h1 = fract(sin(dot(gl_FragCoord.xy + 17.0 * fr, vec2(12.9898, 78.233))) * 43758.5453);
  float h2 = fract(sin(dot(gl_FragCoord.xy + 31.0 * fr, vec2(39.3468, 11.135))) * 24634.6345);
  float scatterScale = mix(1.0, 0.34, nlS * (1.0 - calm));
  grad += sqrt(-2.0 * log(max(h1, 1e-6))) * vec2(cos(6.2831853 * h2), sin(6.2831853 * h2)) * sqrt(0.5 * s2) * shoreCalm * scatterScale;
  vec3 nw = normalize(n - east * grad.x - north * grad.y);
  vec3 V = -rd;
  // 斜めに見る遠くの海はこちらを向いた波の面を見るので、反射率は 1 まで上がらない
  float mu = max(dot(nw, V), 0.12);
  float F = 0.02 + 0.98 * pow(1.0 - mu, 5.0);
  vec3 R = reflect(rd, nw);
  R = normalize(R + n * max(0.0, 0.002 - dot(R, n)));
  vec3 wpl = n * 1.000002;
  vec2 top = at_sphere(wpl, R, AT_TOP);
  vec3 tvR;
  vec3 sky;
#if SF_PASS == 5
  // 湖面のプログラム：水面に映る空（水面から反射の向きに大気の上端まで）と、視線の大気（目から水面まで、main の空気遠近）を
  // 1 か所の at_scatter で。FXC は呼ぶ場所ごとに積分を複製し、2 か所あると湖面のプログラムのコンパイルが約 3 割重かった（ADR 0054 追記 3）
  {
    vec3 roV = wp - rd * t;
    vec2 topV = at_sphere(roV, rd, AT_TOP);
    for (int j = 0; j < 2 + min(uBand, 0); j++) {
      bool refl = j == 0;
      vec3 tj;
      vec3 sj = at_scatter(refl ? wpl : roV, refl ? R : rd, refl ? 0.0 : max(topV.x, 0.0), refl ? max(top.y, 0.0) : t, uSunDir, uAtmoSteps, 1, tj);
      if (refl) {
        sky = sj;
        tvR = tj;
      } else {
        gSeaViewIns = sj;
        gSeaViewTv = tj;
      }
    }
  }
#else
  sky = at_scatter(wpl, R, 0.0, max(top.y, 0.0), uSunDir, uAtmoSteps, 1, tvR);
#endif
  sky *= SUN_E * AT_PI * starColor();
  sky += AIRGLOW_ZENITH * uSkyGain * mix(1.15, 1.5, calm) * AIRGLOW_COLOR;
  // 星空・天の川・彗星（キューブマップに焼いたもの。星表の明るい星の点は入らない）を反射の向きで
  vec4 cb0 = texture(uSkyCube, vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R)));
  if (uSkyCubeLdr > 0.5) cb0.rgb = cb0.rgb / max(1.0 - cb0.rgb, vec3(1e-3));
  sky += (cb0.rgb + skyPatch(vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R)))) * uSkyGain * tvR;
  // 湖面・海面に映る月・惑星の円盤（ADR 0068）
  {
    vec3 bL;
    float kb = sf_skyBodiesRefl(wpl, R, uPixelAngle * 1.5, bL);
    sky = sky * (1.0 - kb) + bL * tvR;
  }
  // 夜の海（ADR 0067）：明るい星と地平線の光も映す。波の傾きは画素・フレームごとに乱れるので、TAA で縦に伸びた光の道になる。
  // 水面の反射の強さで反射率を持ち上げる（星景写真の水鏡の見え方）[ILLUSTRATIVE]
  if (nlS > 0.0) {
    float kwS = uNightSky2.w * nlS;
    sky += p1CatalogStars(vec3(dot(vM0, R), dot(vM1, R), dot(vM2, R)), uPixelAngle * 1.2, uPixelAngle * 0.62, 1.0, 0, vec4(0.0)) * uSkyGain * tvR * (1.0 + kwS);
    sky += nightGlowAt(asin(clamp(dot(R, n), -1.0, 1.0))) * nlS * mix(0.28, 0.5, calm);
    F = mix(F, 1.0, 0.14 * min(kwS, 2.0));
  }
  // 湖面の向こうの山並みを水面に映し、山影の下にある星空を遮蔽する（ADR 0068 刷新）
  if (calm > 0.5 && uNightGround.x > 0.0) {
    vec2 hzR = vec2(dot(R, east), dot(R, north));
    hzR /= max(length(hzR), 1e-6);
    float elR = asin(clamp(dot(R, n), -1.0, 1.0));
    for (int k = 0; k < 3 + min(uBand, 0); k++) {
      float pkR;
      vec2 eRR = farRidgePair(hzR, normalize(hzR + vec2(-hzR.y, hzR.x) * 0.0045), elR, k, hKm, uNightGround.x, 1, pkR);
      float eR = eRR.x;
      if (elR < eR) {
        float dMtR = farRidgeDist(k, 1);
        float eR2 = eRR.y;
        vec3 sideR = normalize(east * (-hzR.y) + north * hzR.x);
        float slopeR = clamp((eR2 - eR) / 0.0045, -2.2, 2.2);
        vec3 mtNR = normalize(n * 0.48 - east * hzR.x - north * hzR.y - sideR * slopeR);
        float effHR = hKm < 6.5 ? min(hKm, 0.18) : (hKm - 6.32);
        float mtZR = effHR + elR * dMtR + dMtR * dMtR / (2.0 * max(uRadiusKm, 100.0));
        float mtFracR = clamp(mtZR / max(pkR, 0.05), 0.0, 1.0);
        vec3 lakeLayerBase = k == 0 ? vec3(0.09, 0.13, 0.10)
          : k == 1 ? mix(vec3(0.10, 0.13, 0.11), vec3(0.16, 0.17, 0.19), smoothstep(0.25, 0.75, mtFracR))
          : vec3(0.17, 0.19, 0.21);
        vec3 mtBase = lakeLayerBase * (0.62 + 0.58 * lsValNoise2(hzR * 26.0 + vec2(elR * 120.0, float(k) * 7.0)));
        ${regime === 'temperate' ? `float slR = 0.5 + 4.5 * (1.0 - uStandSite.y * uStandSite.y);
        float flatTopR = smoothstep(0.16, 0.52, dot(mtNR, n));
        mtBase = mix(mtBase, vec3(0.72, 0.76, 0.84), flatTopR * smoothstep(slR - 0.15, slR + 0.25, mtZR));` : ''}
        // 映る山にも、峰の高さの太陽と麓の尾根の影（ADR 0096、谷筋のむらは省く）
        float shR = smoothstep(0.285 - 0.30 * mtFracR, 0.315 - 0.30 * mtFracR, asin(clamp(dot(uSunDir, n), -1.0, 1.0)));
        vec3 mtCol = mtBase * (groundIllumAt(n * (1.0 + max(mtZR, 0.0) / max(uRadiusKm, 1.0)), mtNR, uSunDir, shR) * SUN_E * starColor()
          + NIGHT_GROUND_ALBEDO * AIRGLOW_ZENITH * uSkyGain * (1.6 + 0.8 * max(dot(mtNR, normalize(east * 0.35 + north * 0.5 + n * 0.8)), 0.0)) * AIRGLOW_COLOR * nightGainAt(n));
        if (uNightGround.w > 0.0 && uBand == 0) {
          float foR = uNightGround.w * nlS * (1.0 - exp(-dMtR / 30.0)) * 0.85;
          vec3 fogCR = (nightGlowAt(max(elR, 0.0)) * 0.8 + nightGlowColor(0.0) * NL_GLOW_L * uSkyGain * 0.1) * nightGainAt(n);
          mtCol = mix(mtCol, fogCR, clamp(foR, 0.0, 1.0));
        }
        sky = mtCol * 0.82;
        break;
      }
    }
  }
  vec3 col = F * sky;
  // 太陽のきらめき：L = E F p(tan β) / (4 μv cos⁴β)、E = π SUN_E（太陽に垂直な照度）
  vec3 H = normalize(uSunDir + V);
  float cb = max(dot(H, n), 1e-3);
  float tan2 = (1.0 - cb * cb) / (cb * cb);
  float pr = exp(-tan2 / s2) / (3.14159265 * s2);
  float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  vec3 sunAt = at_sunTransmittance(wpl, uSunDir);
  // 山並みに隠れている太陽は湖面に直接きらめかない（ADR 0068 追記）
  float sunVis = smoothstep(-0.01, 0.01, dot(n, uSunDir));
  if (uOccN > 0) sunVis *= at_eclipse(wpl, uSunDir, uSunRadius);
  if (calm > 0.5 && uNightGround.x > 0.0 && sunVis > 0.0) {
    vec2 hzSun = vec2(dot(uSunDir, east), dot(uSunDir, north));
    float hzLen = length(hzSun);
    if (hzLen > 1e-5) {
      hzSun /= hzLen;
      float sunEl = asin(clamp(dot(uSunDir, n), -1.0, 1.0));
      float ridgeEl = -1.0;
      // 上限は uniform から：break のないループは FXC が展開し、山並みの関数が 3 つ複製された（2026-12-19、ADR 0051 §8）
      for (int k = 0; k < 3 + min(uBand, 0); k++) {
        float pkS;
        ridgeEl = max(ridgeEl, farRidgePair(hzSun, hzSun, 1e9, k, 0.0, uNightGround.x, 1, pkS).x);
      }
      float rSun = max(uSunRadius, 0.004);
      sunVis *= smoothstep(ridgeEl - rSun, ridgeEl + rSun, sunEl);
    }
  }
  col += min(AT_PI * SUN_E * Fs * pr / (4.0 * max(dot(n, V), 0.02) * cb * cb * cb * cb), SUN_DISC_MAX) * sunAt * starColor() * sunVis;
  vec3 waterBot = mix(vec3(0.012, 0.016, 0.018), vec3(0.004, 0.014, 0.02), smoothstep(0.0, 12.0, shoreDist));
  col += (1.0 - F) * waterBot * groundIllum(n, n, uSunDir) * SUN_E * starColor();
  return aerial(col, wp, V);
}` : ''}

// 光害の空（町、ADR 0034）
vec3 sf_lightPollution(float el) {
  ${atmo ? `if (uNightSky2.z > 0.0 && uBand == 0) return LP_ZENITH * uSkyGain * (1.0 + 2.0 * exp(-max(el, 0.0) / 0.12)) * LP_COLOR * nightAltF();` : ''}
  return vec3(0.0);
}

// 星空と流星（帯域の扱いはキューブマップの側）。空の天体に隠れる分・視線の透過・空の明るさへの順応・日食の月は呼ぶ側が掛ける。
// 1 本のときと、星のプログラム（ADR 0054 追記）で同じ式を使う
vec3 sf_starLight(vec3 ro, vec3 rd, vec3 up, float el, vec3 skyD, float skyFp, vec3 lp) {
  float ng = nightGainAt(up);
  // 星の瞬き（大気のある天体、可視光）：エアマス X の瞬きの強さ（Young 1967 の X^1.75 則、BH の地表視点と同じ scintillation.ts）[APPROXIMATION]
  vec4 scint = vec4(0.0);
  ${atmo ? `if (uBand == 0 && el > 0.0) {
    float X = p1Airmass(el);
    float sI = p1ScintIndex(X);
    scint = vec4(sqrt(log(1.0 + sI * sI)), p1ScintChroma(X), uTime, 0.0);
  }` : ''}
  // 光条の向きの基準（観測者の天頂、星空の座標）
  gStarUp = vec3(dot(vM0, up), dot(vM1, up), dot(vM2, up));
  vec3 skyL = max((p1Sky(skyD, skyFp, skyFp, 1.0, uBand, scint) + skyPatch(skyD)) * uSkyGain, vec3(0.0));
  // 暗順応の増幅は暗い光（天の川・暗い星）にだけ効かせる：L + (g − 1) L / (1 + L / L_k)、L_k = 0.05。
  // 明るい星まで 4 倍にするとブルームで大きな玉ににじんだ [ILLUSTRATIVE]
  skyL += (ng - 1.0) * skyL / (1.0 + skyL / 0.05);
  // 光害の空では、背景との明るさの比（コントラスト）が小さい淡い光（天の川・暗い星）が見えなくなる。明るい星の点は残る [APPROXIMATION]
  // 光害が強いほど暗い星・天の川が消える（限界等級が下がる）
  if (uNightSky2.z > 0.0) skyL *= smoothstep(0.1, 1.0, ls_lum(skyL) / max(ls_lum(lp), 1e-9));
  // 流星（ADR 0030）：星と同じ表示の尺度で、暗順応・大気の透過を同じに受ける
  if (uMetN > 0 && uBand == 0) {
    vec3 met = sf_meteors(ro, rd, skyFp) * uSkyGain;
    skyL += met;
    // 一瞬の光なので TAA の履歴を使わない（アルファで知らせる、hdrPostPipeline の反応マスク）
    gReact = smoothstep(0.002, 0.03, dot(met, vec3(0.2126, 0.7152, 0.0722)));
  }
  return skyL;
}

// 立っている天体自身の環（赤道面 y = 0）：地表・雲頂から見上げる空に環のアーチと惑星の影を描く
float sf_selfRing(vec3 ro, vec3 rd, float pa, out vec3 Lr) {
  Lr = vec3(0.0);
  float tR = abs(rd.y) > 1e-6 ? -ro.y / rd.y : -1.0;
  if (tR <= 0.0) return 0.0;
  vec3 q = ro + rd * tR;
  float r = length(q.xz);
  float dr = pa * tR / max(abs(rd.y), 0.05);
  float tau = ringTauScaled(r, dr, uSelfRingParams);
  if (tau <= 0.0) return 0.0;
  float aR = clamp(1.0 - exp(-tau / max(abs(rd.y), 0.08)), 0.0, 0.96);
  float mu = max(abs(rd.y), 0.02);
  float mu0 = max(abs(uSunDir.y), 0.02);
  bool litSide = -rd.y * uSunDir.y > 0.0;
  float cosTh = dot(rd, uSunDir);
  // 粒の反射率と塵の割合は環の種類ごと（ADR 0095）
  float IF = ringIF(tau, mu, mu0, litSide, ringAlbedoPhase(tau, cosTh, uSelfRingParams));
  vec3 tint = ringTint(r, uSelfRingParams);
  float sh = sf_ellShadow(q, uSunDir, uSelfOblate);
  Lr = tint * (9.6 * IF * sh + 0.008 * ringAmbientScale(uSelfRingParams)) * SUN_E * starColor();
  return aR;
}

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
  vec2 g = sf_unitSphere(ro, rd);
  bool onSphere = g.x < g.y && g.y > 0.0;
  // 地上の風景（ADR 0034・0068 刷新）：land 0 地平線・1 高原と湖畔・2 3D 森林・3 3D 都市・5 水平線（外洋の海）。4 の高地天文台は削った（ADR 0097）
  // feat：0 球の地面（湖面・海面も）・2 3D 建物・3 山並み・6 3D 森林の木
  // 風景ごとに別のプログラム（ADR 0054 追記 2）：定数なので、ほかの風景の枝はコンパイルされない
  const int land = SF_LAND;
  // 足もとの地面の風景（ADR 0101）：地面のプログラムは風景によらない 1 本なので uniform から。ほかは定数
  ${pass === 'ground' ? 'int landG = int(uLandscape + 0.5);' : 'const int landG = SF_LAND;'}
  float hKm = uEyeH * uRadiusKm;
  float nightF = 1.0 - smoothstep(-0.105, 0.05, dot(up, uSunDir));
  int feat = 0;
  float tF = 1e9;
  float shadeF = 1.0;
  CityHit ch;
  ch.t = -1.0;
  ch.id = 0.0;
  ch.h = 0.0;
  ch.z = 0.0;
  ch.wallU = 0.0;
  ch.roofRim = 0.0;
  ch.norm = vec3(0.0, 0.0, 1.0);
  ch.kind = 0.0;
  vec3 bldN = up;
#if SF_PASS != 5 && SF_LAND == 3
  if (land == 3) {
    vec2 rh = vec2(dot(rd, east), dot(rd, north));
    float rv = dot(rd, up);
    CityHit th;
    bool hitC = cityTrace(rh, rv, hKm, ch);
    if (cityLandmarkTower(rh, rv, hKm, th) && (!hitC || th.t < ch.t)) {
      ch = th;
      hitC = true;
    }
    if (!hitC) hitC = cityFarSkyline(rh, rv, hKm, ch);
    // 立っているビルの屋上と手すり壁（いちばん手前）
    if (cityRoof(rh, rv, hKm, th) && (!hitC || th.t < ch.t)) {
      ch = th;
      hitC = true;
    }
    if (hitC && ch.t > 0.0) {
      feat = 2;
      tF = ch.t / uRadiusKm;
      bldN = normalize(east * ch.norm.x + north * ch.norm.y + up * ch.norm.z);
    }
  }
#endif
  ForestHit fh;
  fh.t = -1.0;
  fh.id = 0.0;
  fh.zf = 0.0;
  fh.bough = 0.0;
  fh.norm = vec3(0.0, 0.0, 1.0);
  fh.kind = 0.0;
  vec3 treeN = up;
#if SF_PASS != 5 && SF_LAND == 2
  if (land == 2) {
    vec2 rh = vec2(dot(rd, east), dot(rd, north));
    float rv = dot(rd, up);
    float hForest = hKm < 1.5 ? 0.0020 : (hKm - 1.498);
    bool hitF = forestTrace(rh, rv, hForest, fh);
    if (!hitF) hitF = forestFarCanopy(rh, rv, hForest, fh);
    if (hitF && fh.t > 0.0) {
      feat = 6;
      tF = fh.t / uRadiusKm;
      treeN = normalize(east * fh.norm.x + north * fh.norm.y + up * fh.norm.z);
    }
  }
#endif
  float mtZ = 0.0;
  float mtFrac = 1.0;
  int mtLayer = 0;
  vec3 mtN = up;
  // 山並みの地形の影（直達光だけに掛ける、ADR 0096）
  float mtSh = 1.0;
  ${regime === 'gas' || regime === 'ice' ? '' : `// 遠くの山並み（ADR 0066〜0068 刷新）：高原・湖畔・森林の地平線の奥に 3 層（12・35・90 km、高原・湖畔は 9.5・22・46 km）と 3D 斜面陰影 [ILLUSTRATIVE]
#if SF_LAND == 1 || SF_LAND == 2
  if (uNightGround.x > 0.0 && (land == 1 || land == 2) && feat == 0 && !onSphere) {
    float effH = hKm < 6.5 ? min(hKm, 0.18) : (hKm - 6.32);
    for (int k = 0; k < 3 + min(uBand, 0); k++) {
      float pk;
      float dStep = land == 1 ? 0.0045 : 0.008;
      vec2 ee = farRidgePair(hz, normalize(hz + vec2(-hz.y, hz.x) * dStep), el, k, hKm, uNightGround.x, land, pk);
      float e = ee.x;
      if (el < e) {
        feat = 3;
        mtLayer = k;
        float dMt = farRidgeDist(k, land);
        tF = dMt / uRadiusKm;
        float e2 = ee.y;
        vec3 side = normalize(east * (-hz.y) + north * hz.x);
        float slope = land == 1 ? clamp((e2 - e) / dStep, -2.2, 2.2) : clamp((e2 - e) / dStep, -1.8, 1.8);
        mtN = normalize(up * 0.48 - east * hz.x - north * hz.y - side * slope);
        float ridgeTex = lsValNoise2(hz * (26.0 + 12.0 * float(k)) + vec2(el * 180.0 / float(k + 1), float(k) * 7.3));
        shadeF = land == 1 ? (0.62 + 0.58 * ridgeTex) : (0.65 + 0.55 * ridgeTex);
        mtZ = effH + el * dMt + dMt * dMt / (2.0 * max(uRadiusKm, 100.0));
        mtFrac = clamp(mtZ / max(pk, 0.05), 0.0, 1.0);
        // 谷筋と尾根（ADR 0096）[ILLUSTRATIVE]：斜面を下る向きに伸びた尾根のむら（横 約 0.9 km × 縦 約 2.5 km）。
        // 方位の向きの傾きで法線を横に振り（上下でも陰影が変わる。前は方位の傾きだけで、明るさが縦の縞になった）、谷の奥を暗く。
        // 画素より細かくなる遠い層では弱める
        float az = atan(hz.x, hz.y) * dMt;
        float gw = clamp(0.9 / max(dMt * uPixelAngle * 3.0, 1e-4), 0.0, 1.0);
        vec2 gq = vec2(az / 0.9, mtZ / 2.5 + 0.35 * lsValNoise2(vec2(az * 0.37, float(k) * 5.1)));
        float g0 = lsRidgeFbm(gq + vec2(float(k) * 19.7, 3.1), 0.85);
        float g1 = lsRidgeFbm(gq + vec2(float(k) * 19.7 + 0.12, 3.1), 0.85);
        mtN = normalize(mtN - side * clamp((g1 - g0) / 0.12, -3.0, 3.0) * 0.55 * gw);
        shadeF *= mix(1.0, 0.72 + 0.42 * g0, gw);
        // 低い太陽の地形の影（ADR 0096）[ILLUSTRATIVE]：峰より低い所ほど、まわりの尾根が太陽を隠す仰角が高い
        // （麓で約 17°、峰で 0°、谷筋で揺らぐ）。夕方は麓から影に入り、峰だけが残る
        float hAng = 0.30 * (1.0 - mtFrac) + 0.05 * (0.5 - g0) * gw;
        float sunElMt = asin(clamp(dot(uSunDir, normalize(ro + rd * tF)), -1.0, 1.0));
        mtSh = smoothstep(hAng - 0.015, hAng + 0.015, sunElMt);
        break;
      }
    }
  }
#endif`}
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
${regimeHasSurfaceClouds(regime) ? `  if (uBand == 4) discard;
  float ca = 0.0;
  vec3 cl = vec3(0.0);
  if (!(ground && uEyeH * uRadiusKm <= CL_BASE)) cl = surfaceClouds(ro, rd, east, north, vec3(0.0), ca);
  // 雨の日の重ね描き（ADR 0094）：地面の画素も覆う
  float gKm = ground ? (feat == 1 ? sqrt(max(r * r - 1.0, 0.0)) : feat >= 2 ? tF : max(g.x, 0.0)) * uRadiusKm : -1.0;
  vec4 wo = uBand == 0 ? weatherOverlay(ro, rd, up, east, north, gKm, skyFp) : vec4(0.0, 0.0, 0.0, 1.0);
  if (ca <= 0.0 && wo.a >= 1.0) discard;
  if (uBand == 0) cl += ca * cloudNightGlow(up);
  // 日食グラス：雲の光は消え、透過（後ろの太陽の円盤を弱める分）だけ残す
  if (uSunFilter > 0.5) {
    cl *= FILTER_T;
    wo.rgb *= FILTER_T;
  }
  // できたものから描く（ADR 0093）：コンパイルが済んだ直後は uLayerFade（0 → 1）で溶け込ませる
  if (uBand == 0) {
    // 下 × (1 − ca) + 雲 の上に雨の重ね描き：下 × (1 − ca) a + 雲 × a + rgb
    fragColor = vec4((cl * wo.a + wo.rgb) * uLayerFade, mix(1.0, (1.0 - ca) * wo.a, uLayerFade));
  } else {
    // 可視以外の帯域：mix(下, bandMix(下 × T + 雲), ca)。下の色は無彩色（bandMix の後）なので
    // 下 × (1 − ca + ca g T) + ca bandMix(雲) と同じ
    vec4 gn = vec4(0.5, 0.55, 0.0, 1.0);
    float gg = uBand == 1 ? gn.x : uBand == 2 ? gn.y : gn.z;
    fragColor = vec4(uLayerFade * ca * bandMix(cl, gn), mix(1.0, 1.0 - ca + ca * gg * (1.0 - ca), uLayerFade));
  }
` : '  discard;'}
#elif SF_PASS == 4
  // 星のプログラム（ADR 0054 追記、ADR 0097 で描く順を変えた）：空の画素の星空・流星。いちばん先に不透明で描き、
  // 地面のプログラムが地面・建物・木・山の画素を上書きし、空のプログラムが 色 = 空 + 下 × アルファ（順応 × 日食の月に隠れない割合
  // × 空の天体に隠れない割合）で重ねる。風景によらない 1 本なので、ここで除くのは球の地面だけ。アルファは TAA の反応マスク
  if (ground) discard;
  // 視線の透過は透過率の表から（1 本のときは散乱の積分と一緒に求めた値。違いは積分の刻みの分だけ）[APPROXIMATION]
  vec3 tv = vec3(1.0);
  ${atmo ? 'tv = at_transLut(r, dot(ro, rd) / r);' : ''}
  // 火球の画素は TAA の履歴を使わない（1 本のときと同じ順：火球の後に流星が上書き）
  if (uFlash.w > 0.0) gReact = max(gReact, smoothstep(0.02, 0.5, dot(sf_fireball(rd, skyFp) * tv, vec3(0.2126, 0.7152, 0.0722))));
  vec3 starL = sf_starLight(ro, rd, up, el, skyD, skyFp, sf_lightPollution(el)) * tv;
  if (uSunFilter > 0.5) starL *= FILTER_T;
  fragColor = vec4(starL * uLayerFade, 1.0 - gReact);
#elif SF_PASS == 6
  // オーロラのプログラム（ADR 0054 追記 2）：空のプログラムから外した重い積分。色 = 下 + オーロラ で足す
  // （空の画素は後の空のプログラムが 順応 × 日食の月に隠れない割合 × 空の天体・環に隠れない割合 を掛ける。1 本のときは空の天体・環に
  //  隠れない。円盤はオーロラより桁違いに明るいので差は見えない [APPROXIMATION]。地面の画素は地面の後にそのまま足す（前は反応マスク 1 − gReact ≈ 1 を掛けた）。
  //  風景によらない 1 本なので、地面は球だけ：高い所（オーロラの層より上）から見る建物・木・山は画素より小さい [APPROXIMATION]）
  if (!(uAuroraKp >= 0.0 && (uBand == 0 || uBand == 2))) discard;
  // 同じプログラムを 2 回描く（ADR 0098）：空の画素は空のプログラムの前（空が見え方の割合を掛ける）、地面の画素は地面の後
  if (uAuroraSide < 0.5 ? ground : !ground) discard;
  float auHigh = step(${AURORA_BOTTOM_KM.toFixed(1)} * max(uAuroraHScale, 1.0), uEyeH * uAuroraRkm);
  // 層より下から地面を見る視線は発光の層を通らない（1 本のときも 0）
  if (ground && auHigh < 0.5) discard;
  float tG = feat == 1 ? sqrt(max(r * r - 1.0, 0.0)) : feat >= 2 ? tF : max(g.x, 0.0);
  vec3 wpA = feat == 1 ? normalize(ro + rd * tG) : ro + rd * tG;
  vec3 auL = au_groundIntegrate(ro, rd, au_ign(gl_FragCoord.xy + uFrame * 5.588), ground ? length(wpA - ro) : 1e9) * uSkyGain;
  float uvGain = uAuroraPalette < 0.5 ? 1.8 : uAuroraPalette < 3.5 ? 2.6 : 1.9;
  if (uBand == 2) auL = vec3(dot(auL, vec3(0.2126, 0.7152, 0.0722)) * uvGain * 1.1);
  vec3 auC = auL * nightGainAt(up);
  if (!ground) {
    // 視線の透過は透過率の表から（星のプログラムと同じ近似）
    vec3 tv = vec3(1.0);
    ${atmo ? 'tv = at_transLut(r, dot(ro, rd) / r);' : ''}
    auC *= mix(tv, vec3(1.0), auHigh);
  }
  if (uSunFilter > 0.5) auC *= FILTER_T;
  fragColor = vec4(auC * uLayerFade, 0.0);
#else
#if SF_PASS == 7
  // 風景の形のプログラム（ADR 0101）：ビル・木・山並みの画素だけ。地面・空の後に上書きする
  if (feat == 0) discard;
#elif SF_PASS == 1 || SF_PASS == 5
  if (!ground) discard;
#elif SF_PASS == 2
  if (ground) discard;
#endif
  vec3 wp = ro;
  vec4 gains = vec4(0.0);
  float starK = 0.0;
  if (SF_GROUND(ground)) {
    // 地面：球との交点、地平線の丘（地平線までの距離の点で塗る）、風景の建物・山並み（その距離の点）
    float t = feat == 1 ? sqrt(max(r * r - 1.0, 0.0)) : feat >= 2 ? tF : max(g.x, 0.0);
    vec3 n = normalize(ro + rd * t);
    wp = feat == 1 ? n : ro + rd * t;
    // 足元のむら（約 2 × 目の高さと 30 倍の大きさ）。画素より細かくなる遠くでは消す [ILLUSTRATIVE]
    float k = 0.5 / uEyeH;
    float foot = t * uPixelAngle / max(-dot(rd, n), 0.03);
    // 高い所から見下ろすとき（降りる途中、ADR 0052）は宇宙から見た地面と同じになるよう消す（ガス・氷惑星は 10 km 上空に浮かぶためしきい値を上げる）
    ${regime === 'gas' || regime === 'ice' ? 'float lowEye = 1.0 - smoothstep(14.0, 32.0, uEyeH * uRadiusKm);' : 'float lowEye = 1.0 - smoothstep(1.0, 8.0, uEyeH * uRadiusKm);'}
    float near = (1.0 - smoothstep(0.15, 0.6, foot * k)) * lowEye;
    float mid = (1.0 - smoothstep(0.15, 0.6, foot * k / 30.0)) * lowEye;
    // 溶岩の割れ目は目の高さの約 8 倍の大きさ
    gCrackK = 0.12 / uEyeH;
    gCrackW = 1.0 - smoothstep(0.15, 0.6, foot * gCrackK * 4.0);
    // 湖・海（ADR 0068 刷新）：高原・湖畔は緩やかな湾曲の汀線と砂礫岸、水平線は 360° の大海原
    bool lakeW = false;
    float shoreDist = -100.0;
    if (landG == 1 && SF_FLAT(feat)) {
      vec3 offl = (wp - ro) * uRadiusKm * 1000.0;
      float ahead = dot(offl, north);
      float side = dot(offl, east);
      float shoreLine = 22.0 - 0.00008 * side * side
        + 18.0 * (lsValNoise2(vec2(side * 0.012, 2.7) + uSeed.xy) - 0.5)
        + 5.0 * (lsValNoise2(vec2(side * 0.055, 6.1)) - 0.5);
      shoreDist = ahead - shoreLine;
      lakeW = shoreDist > 0.0;
    }${regime === 'temperate' ? ` else if (landG == 5 && SF_FLAT(feat)) {
      lakeW = true;
      shoreDist = 1000.0;
    }` : ''}
    // 壁・木・山の陰影は枝ごとに法線と色だけ決め、ls_facade は枝の後で 1 回だけ呼ぶ
    // （FXC は呼ぶ場所ごとに地面の照明・日食の見え方を複製する。地表の空のコンパイルが重くなった分の切り分け 2026-12-19）
    bool fac = false;
    vec3 facN = n;
    vec3 facTint = vec3(0.0);
    vec3 facAdd = vec3(0.0);
    float facMul = 1.0;
    vec3 facPos = n * 1.00002;
    float facSh = 1.0;
    // 湖面・海面は水面のプログラムで（ADR 0054 追記）
#if SF_PASS == 5
    if (!lakeW) discard;
#elif SF_PASS == 1 && ${water ? 1 : 0}
    if (lakeW) discard;
#endif
    ${atmo ? `
#if SF_PASS != 7
    if (SF_WATER(lakeW)) {
      col = seaShade(n, rd, wp, t, east, north, land == 5 ? 0.0 : 1.0, shoreDist, hKm);
      T = 285.0;
      gains = vec4(0.1, 0.3, 0.0, 1.0);
    } else
#endif
    ` : ''} if (feat == 2) {
      // 3D 建物の壁・屋上・塔：ガラスカーテンウォール、石材/コンクリート、太陽・空のフレネル反射
      float bStyle = cityHash1(ch.id + 3.1);
      bool isGlass = ch.kind < 0.5 && (ch.h > 0.08 || bStyle > 0.42);
      vec3 matTint = ch.kind == 5.0 ? vec3(0.50, 0.49, 0.47)
        : ch.kind == 6.0 ? vec3(0.62, 0.61, 0.59)
        : ch.kind == 1.0 ? vec3(0.55, 0.54, 0.52)
        : ch.kind == 2.0 ? vec3(0.85, 0.88, 0.92)
        : ch.kind == 3.0 ? vec3(0.62, 0.66, 0.74)
        : isGlass ? vec3(0.36, 0.48, 0.62)
        : mix(vec3(0.82, 0.78, 0.72), vec3(0.64, 0.62, 0.60), bStyle);
      float ao = ch.kind == 3.0 || ch.kind >= 5.0 ? 1.0 : (0.52 + 0.48 * smoothstep(0.0, 0.04, ch.z));
      if (ch.kind == 5.0) {
        // 屋上の床（ADR 0099）：60 cm 角の舗装の目地（画素より細かくなる遠くでは消す）と、手すり壁の足もとの陰
        vec3 offr = (wp - ro) * uRadiusKm;
        vec2 pr = vec2(dot(offr, east), dot(offr, north)) / 0.0006;
        float fw = max(length(offr) * uPixelAngle / max(-dot(rd, up), 0.05) / 0.0006, 1e-3);
        vec2 gl = abs(fract(pr) - 0.5);
        float joint = (1.0 - smoothstep(0.42, 0.48, max(gl.x, gl.y))) ;
        float tile = 0.92 + 0.12 * cityHash2(floor(pr));
        ao *= mix(1.0, mix(0.8, 1.0, joint) * tile, 1.0 - smoothstep(0.3, 0.8, fw));
        ao *= mix(0.7, 1.0, smoothstep(0.0, 0.0012, ch.roofRim));
      }
      fac = true;
      facN = bldN;
      facTint = matTint * ao;
      if (isGlass) {
        float fmu = 1.0 - clamp(dot(bldN, -rd), 0.0, 1.0);
        float fres = 0.04 + 0.42 * fmu * fmu * fmu * fmu;
        vec3 skyRefl = mix(vec3(0.18, 0.28, 0.46), vec3(0.015, 0.025, 0.05) + LP_ZENITH * uSkyGain * 0.8 * LP_COLOR, nightF)
          * max(dot(n, uSunDir) + 0.25, 0.15);
        facAdd = skyRefl * fres * (0.4 + 0.6 * smoothstep(0.02, 0.15, ch.z));
      }
      if (ch.kind == 1.0) facMul = mix(0.62, 1.0, smoothstep(0.0, 0.0025, ch.roofRim));
      T = 288.0;
      gains = vec4(0.5, 0.55, 0.0, 1.0);
    } else if (feat == 6) {
      // 3D 針葉樹林：幹（暗い樹皮）と多段円錐の枝葉・遠景樹林帯を 3D 法線で陰影付け
      fac = true;
      facN = treeN;
      if (fh.kind > 1.5) {
        facTint = vec3(0.12, 0.18, 0.13) * (0.75 + 0.35 * fh.bough);
      } else if (fh.kind > 0.5) {
        facTint = vec3(0.20, 0.14, 0.10);
      } else {
        float tv = cityHash1(fh.id + 23.0);
        vec3 pineTint = mix(vec3(0.14, 0.25, 0.16), vec3(0.24, 0.33, 0.20), tv);
        float crownAO = (0.50 + 0.50 * smoothstep(0.08, 0.65, fh.zf)) * (0.72 + 0.28 * fh.bough);
        facTint = pineTint * crownAO;
      }
      T = 285.0;
      gains = vec4(0.4, 0.6, 0.0, 1.0);
    } else if (feat == 3) {
      // 3D 斜面陰影の山並み（惑星の種類・色に合わせる）
      vec3 mtBase = ${
        !atmo
          ? 'uLookOn > 0.5 ? mix(uLookDark, uLookBright, 0.55) * 1.35 : vec3(0.22, 0.22, 0.24)'
          : regime === 'thin'
            ? 'vec3(0.38, 0.21, 0.13)'
            : regime === 'icy'
              ? 'vec3(0.50, 0.56, 0.64)'
              : regime === 'runaway'
                ? 'vec3(0.32, 0.27, 0.20)'
                : 'land == 2 ? vec3(0.14, 0.20, 0.15) : (mtLayer == 0 ? vec3(0.13, 0.18, 0.14) : mtLayer == 1 ? mix(vec3(0.14, 0.18, 0.15), vec3(0.22, 0.23, 0.25), smoothstep(0.25, 0.75, mtFrac)) : vec3(0.23, 0.25, 0.28))'
      };
      fac = true;
      facN = mtN;
      facTint = mtBase * 2.2;
      // 太陽はその点の高さで（峰だけ夕日に染まる）、麓は尾根の影（ADR 0096）
      facPos = n * (1.0 + max(mtZ, 0.0) / max(uRadiusKm, 1.0));
      facSh = mtSh;
      T = 278.0;
      gains = vec4(0.45, 0.5, 0.0, 1.0);
    } else {
#if SF_PASS != 7
      ${regimeHasSurfaceClouds(regime) ? `// 雲の層より上から見下ろすとき（高度は 300 km まで、ADR 0091 追記）：ボリュームの雲は観測者から CL_MAXDIST までしか描かないので、
      // その先の地面には宇宙から見たときの雲（と街の明かり）を混ぜる。ボリュームの雲が薄れる距離（CL_MAXDIST の 6〜10 割）で入れ替える。
      // 雲の層より下からは地面の上の雲頂は見えないので混ぜない（曇りの日に地面が白くなる）[APPROXIMATION]
      gSurfaceView = 1.0 - smoothstep(6.0, 12.0, hKm) * smoothstep(0.6, 1.0, length(wp - ro) * uRadiusKm / CL_MAXDIST);
      gCityScale = 1.0 / max(nightGainAt(up), 1.0);` : ''}
      col = shadeGround(n, -rd, wp, T, gains);
      gSurfaceView = 1.0;
#endif
    }
    if (fac) col = (ls_facade(n, facN, wp, -rd, facPos, facSh) * facTint + facAdd) * facMul;
    ${regime === 'temperate' ? `// 山の雪（雪線は緯度で 0.5 + 4.5 cos² φ km。急斜面では岩肌が出やすい）[ILLUSTRATIVE]
    if (feat == 3) {
      float sl = 0.5 + 4.5 * (1.0 - uStandSite.y * uStandSite.y);
      float flatTop = land == 1 ? smoothstep(0.16, 0.52, dot(mtN, up)) : smoothstep(0.22, 0.58, dot(mtN, up));
      float snowNoise = 0.45 * (lsValNoise2(hz * 38.0 + el * 260.0) - 0.5);
      col *= mix(1.0, 3.0, flatTop * smoothstep(sl - 0.20, sl + 0.25, mtZ + snowNoise));
    }` : ''}
    col *= shadeF;
    // 空の近い天体の光（地球照・月明かり、ADR 0036）。夜の明るさの尺度（月のない夜の照度 = 太陽の約 2×10⁻⁸ が夜の地面の基準）へ、
    // 目の順応の圧縮 (E / E_night)^0.4 で移す（満月の夜は月のない夜の約 7 倍、月から見た満ちた地球の光は約 24 倍に見える）[ILLUSTRATIVE]
    {
      vec3 Eb = sf_skyBodyLight(ro, n);
      col += NIGHT_GROUND_ALBEDO * AIRGLOW_ZENITH * uSkyGain * 2.0 * pow(Eb / 2e-8, vec3(0.4)) * normalize(starColor() + 1e-6) * 1.732;
    }
    ${
      atmo
        ? `// 町の夜の地面・壁は街灯で照らされる [ILLUSTRATIVE]
    // 光害の空・街灯が地面を照らす（町の足元は街灯で明るい）
    if (uNightSky2.z > 0.0) col += (feat == 2 ? 0.03 : landG == 3 ? 0.12 : 0.04) * LP_ZENITH * uSkyGain * 3.0 * LP_COLOR * nightF;
    // 夜の地面：拡散面の明るさ = 反射率 × 空の明るさの cos 重みの平均（ユーザーの指摘 2026-12-15：光害の空の下でも地面が暗すぎた）。
    // 空は天頂と高度 30° の 4 方位の 5 点（天の川・大気光・地平線の光・光害）。雲があれば、その割合だけ雲の夜の明るさ
    // （cloudNightGlow：光害の下では晴れた空より明るい）に置き換える。この後で暗順応 nightGainAt を掛けるので、ここでは掛けない [APPROXIMATION]
    // 雲の割合は雲の量のスライダー（uCloudAmount、0.5 で約半分）から。模様の関数（cloudCover）は地面のシェーダーを重くするので使わない
    {
      float ngA = max(nightGainAt(up), 1.0);
      gNightSkyAvg = nightSkyAverage(up, east, north) + sf_lightPollution(0.9) / ngA;
      vec3 sAvg = gNightSkyAvg;
      ${regimeHasSurfaceClouds(regime) ? 'sAvg = mix(sAvg, cloudNightGlow(up) / ngA, clamp(uCloudAmount, 0.0, 1.0));' : ''}
      col += NIGHT_GROUND_ALBEDO * sAvg;
    }`
        : `// 大気のない天体の夜側：天の川・星明かりで地表と山の輪郭を保つ
    col += NIGHT_GROUND_ALBEDO * AIRGLOW_ZENITH * uSkyGain * 1.6 * vec3(0.76, 0.82, 0.94);`
    }
    col *= nightGainAt(up);
    // 火球の光で照らす（昼の尺度、平均の反射率 0.15）[APPROXIMATION]
    if (uFlash.w > 0.0) col += 0.15 * SUN_E * uFlash.w * max(dot(n, uFlash.xyz), 0.0) * vec3(1.0, 0.95, 0.85);
    vec3 q = rotY(n, -uSpin);
    if (feat != 2 && landG != 3) {
      col *= mix(1.0, 0.7 + 0.6 * p1FbmRot(q * k + uSeed, 4), near * 0.8) * mix(1.0, 0.75 + 0.5 * p1FbmRot(q * (k / 30.0) + uSeed.zxy, 4), mid * 0.6);
    }
    // 丘は少し暗く（斜面の陰影の平均）
    if (feat == 1) col *= 0.8;
    // 手前の地面・雲頂（ADR 0066・0067）：星明かりと大気光の環境光で底上げし、凹凸・草地・湖岸砂礫・雲海を見せる
    if ((uNightGround.z > 0.0 || uNightSky2.w > 0.0) && SF_FLAT(feat) && landG != 3 && !SF_WATER(lakeW)) {
      float nl = nightLookF(up);
      if (nl > 0.0) {
        float kz = uNightGround.z * nl;
        float kw = uNightSky2.w * nl;
        float ngG = nightGainAt(up);
        vec3 offm = (wp - ro) * uRadiusKm * 1000.0;
        vec2 pm = vec2(dot(offm, east), dot(offm, north));
        // 高さ場（約 12 m の起伏）の傾き：上を向いた面ほど全天の星明かりを受け、北東の空を向いた面は明るい
        vec3 hp = vec3(pm * 0.08, 1.7) + uSeed;
        float h0 = p1FbmRot(hp, 4);
        vec2 gr = vec2(p1FbmRot(hp + vec3(0.25, 0.0, 0.0), 4) - h0, p1FbmRot(hp + vec3(0.0, 0.25, 0.0), 4) - h0) * 10.0;
        float facing = inversesqrt(1.0 + dot(gr, gr));
        float key = clamp(dot(normalize(vec3(-gr, 1.0)), normalize(vec3(0.35, 0.5, 0.8))), 0.0, 1.0);
        float fade = max(near, 0.6 * mid);
        float relief = mix(1.0, 0.25 + 0.5 * facing + 0.8 * key, fade);
        if (landG == 0) {
          // 水平線：地面は暗く穏やかで滑らかな夜の地平（大気なし・雲頂は起伏を残す）
          ${regime === 'gas' || regime === 'ice' || !atmo ? 'relief = mix(1.0, relief, 0.7);' : 'relief = mix(1.0, relief, 0.25); kz *= 0.55;'}
        }
        ${
          regime === 'gas' || regime === 'ice'
            ? `if (kz > 0.0) {
          // ガス・氷惑星の夜側雲頂：10 km 下の広大な対流雲のうねり＋星明かり・オーロラ照り返し
          vec2 cloudKm = vec2(dot(offm, east), dot(offm, north)) * 0.001;
          float cWave = p1FbmRot(vec3(cloudKm * 0.045, 2.1) + uSeed, 4);
          float cFine = p1FbmRot(vec3(cloudKm * 0.28, 5.4) + uSeed.yzx, 3);
          float cRelief = mix(1.0, 0.48 + 0.55 * cWave + 0.42 * cFine, mid);
          vec3 deckC = ${regime === 'ice' ? 'vec3(0.22, 0.38, 0.54)' : 'vec3(0.36, 0.31, 0.27)'};
          vec3 auTint = uAuroraKp >= 0.0 ? (uAuroraPalette < 0.5 ? vec3(0.18, 0.42, 0.24) : vec3(0.42, 0.16, 0.34)) * min(uAuroraKp / 8.0, 1.0) * 0.45 : vec3(0.0);
          col += kz * (deckC + auTint) * AIRGLOW_ZENITH * uSkyGain * ngG * 1.15 * cRelief;
          col *= mix(1.0, cRelief, 0.55);
        }`
            : atmo
              ? `if (kz > 0.0) {
          vec3 groundTint = vec3(0.78, 0.92, 1.2);
          col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))) * groundTint, min(0.6 * kz, 0.8));
          vec3 ambC = vec3(0.3, 0.55, 0.8);
          col += kz * ambC * AIRGLOW_ZENITH * uSkyGain * ngG * 0.9;
          // 描いている夜空そのもので照らす（ユーザーの指摘 2026-12-15：空だけ明るく地面が真っ黒）。拡散面の明るさ
          // = 反射率 × 空の明るさの cos 重みの平均。天頂と高度 30° の 4 方位の 5 点で近似（星表の点は除く）。
          // 表示モードで持ち上げた天の川・地平線の光の色も地面に乗る。肉眼リアル（uNightGround.z = 0）では足さない [APPROXIMATION]
          // 空の平均は夜の地面の基本の明るさで求めた値（gNightSkyAvg、暗順応の前）を使う
          col += uNightGround.z * nl * NIGHT_SKY_ALBEDO * gNightSkyAvg * ngG * mix(1.0, relief, fade);
          col *= mix(1.0, relief, min(kz, 1.0));
        }`
              : `if (kz > 0.0) {
          vec3 bodyAmb = uLookOn > 0.5 ? mix(uLookDark, uLookBright, 0.55) * 1.2 : vec3(0.34, 0.36, 0.40);
          col += kz * bodyAmb * AIRGLOW_ZENITH * uSkyGain * ngG * 0.85 * relief;
          col *= mix(1.0, relief, min(kz, 1.0));
        }`
        }
        ${regime === 'temperate' ? `if (landG == 1 || landG == 2) {
          // 草地（湖畔・森林）：近くは細かい筋、森の近くは木陰でわずかに落ち着く
          float blade = ls_hash2(floor(pm * vec2(14.0, 3.5) + floor(pm.yx * 0.7)));
          col *= mix(vec3(1.0), vec3(0.85, 1.0, 0.9) * (0.75 + 0.5 * blade), min(kz, 1.0) * near * 0.8);
          if (landG == 2) {
            float dForest = length(pm) * 0.001;
            col *= mix(1.0, 0.62, smoothstep(0.042, 0.068, dForest));
          }
        }
        if (landG == 1) {
          // 湖岸の濡れた砂礫帯（汀線から 14 m 以内）：湿った小石の色とほのかな水面の艶
          float beach = 1.0 - smoothstep(-14.0, -1.5, shoreDist);
          float wetEdge = exp(-max(-shoreDist, 0.0) / 3.2);
          float pebble = 0.72 + 0.52 * ls_hash2(floor(pm * 7.5));
          col = mix(col, col * vec3(0.55, 0.58, 0.62) * pebble, beach * 0.85);
          col += wetEdge * nightGlowAt(0.05) * nl * 0.25 * min(0.5 + 0.5 * kw, 1.5);
        }` : ''}
      }
    }
    // 夜の 3D 森（ADR 0068 刷新）：大気光・星明かりで梢の立体感と奥行きを残す [ILLUSTRATIVE]
    if (feat == 6 && uNightGround.z > 0.0) {
      float nl = nightLookF(up);
      float ngF = nightGainAt(up);
      vec3 topAir = vec3(0.28, 0.48, 0.76) * AIRGLOW_ZENITH * uSkyGain * ngF;
      float upLit = clamp(0.45 + 0.55 * dot(treeN, up), 0.18, 1.0);
      float rim = fh.kind < 0.5 ? (0.35 + 0.65 * fh.zf) * (0.60 + 0.40 * fh.bough) : (fh.kind > 1.5 ? 0.36 : 0.18);
      col += uNightGround.z * nl * topAir * upLit * rim * 0.65;
    }
    // 夜の山並み（3D 斜面の明暗を大気光・星明かりでも残す）[ILLUSTRATIVE]
    if (feat == 3 && uNightGround.z > 0.0) {
      float nl = nightLookF(up);
      float ngM = nightGainAt(up);
      float slopeKey = clamp(dot(mtN, normalize(east * 0.35 + north * 0.5 + up * 0.8)), 0.0, 1.0);
      vec3 mtAmb = ${
        !atmo
          ? 'uLookOn > 0.5 ? mix(uLookDark, uLookBright, 0.6) * 0.9 : vec3(0.42, 0.44, 0.48)'
          : regime === 'thin'
            ? 'vec3(0.42, 0.28, 0.22)'
            : regime === 'icy'
              ? 'vec3(0.45, 0.52, 0.64)'
              : 'vec3(0.24, 0.42, 0.68)'
      };
      col += uNightGround.z * nl * mtAmb * AIRGLOW_ZENITH * uSkyGain * ngM * (0.20 + 0.45 * slopeKey);
    }
    // 都市のビル群の発光・窓・航空障害灯・街並み（ADR 0067・0068）[ILLUSTRATIVE]
    if (feat == 2) {
      if (ch.kind >= 5.0) {
        // 屋上（ADR 0099）：夜は街明かり（光害の空）を受け、床の縁に沿った足もと灯が並ぶ [ILLUSTRATIVE]
        float upF = ch.kind == 5.0 ? 1.0 : 0.6;
        col += (LP_ZENITH * uSkyGain * 1.4 * LP_COLOR + AIRGLOW_ZENITH * uSkyGain * 0.6 * NL_BLUE) * upF * nightGainAt(up) * nightF * 0.5;
        if (ch.kind == 6.0 && ch.norm.z < 0.5) {
          float lamp = smoothstep(0.35, 0.0, abs(fract(ch.wallU / 0.004) - 0.5) * 2.0) * (1.0 - smoothstep(CITY_ROOF + 0.00015, CITY_ROOF + 0.0003, ch.z));
          col += vec3(1.0, 0.86, 0.62) * WINDOW_L * 0.25 * lamp * nightF;
        }
      } else if (ch.kind == 0.0) {
        // 建築的・相関のある窓の明かり（オフィススイート・低層商業フロア・設備階、距離アンチエイリアシング付き）
        float bStyle = cityHash1(ch.id + 3.1);
        bool isOffice = ch.h > 0.075 || bStyle > 0.48;
        vec2 cw = vec2(ch.wallU / 0.0028, ch.z / FLOOR_KM);
        vec2 ci = floor(cw);
        vec2 cf = fract(cw);
        float winX = smoothstep(0.14, 0.22, cf.x) * (1.0 - smoothstep(0.78, 0.86, cf.x));
        float winY = smoothstep(0.22, 0.30, cf.y) * (1.0 - smoothstep(0.80, 0.88, cf.y));
        float inWin = winX * winY;
        bool isLobby = ci.y < 1.5 && ch.z > 0.0006;
        float suiteW = isOffice ? 5.0 : 2.0;
        float suiteX = floor(ci.x / suiteW);
        float floorBias = mix(0.72, 1.0, cityHash1(ci.y * 0.37 + ch.id * 0.19));
        float occ = (isOffice ? 0.24 + 0.34 * cityHash1(ch.id + 13.0) : 0.28 + 0.32 * cityHash1(ch.id + 13.0)) * floorBias;
        float suiteLit = step(cityHash2(vec2(suiteX, ci.y) + ch.id * 0.123), occ);
        float lit = isLobby ? 0.92 : (suiteLit * step(0.14, cityHash2(ci + ch.id * 0.41)) * step(1.0, ci.y));
        if (ch.h > 0.12 && mod(ci.y, 14.0) > 12.5) lit = 0.0;
        float px = (FLOOR_KM / ch.t) / uPixelAngle;
        float wl = mix(lit * 0.36, inWin * lit, smoothstep(1.4, 3.6, px));
        float hc = cityHash2(vec2(suiteX, ci.y) + ch.id * 0.71);
        vec3 wc = isLobby ? vec3(1.0, 0.82, 0.52)
          : isOffice ? (hc < 0.48 ? vec3(0.84, 0.92, 1.0) : hc < 0.82 ? vec3(1.0, 0.94, 0.82) : vec3(1.0, 0.78, 0.48))
          : (hc < 0.65 ? vec3(1.0, 0.76, 0.44) : hc < 0.90 ? vec3(1.0, 0.91, 0.76) : vec3(0.85, 0.92, 1.0));
        float varI = 0.65 + 0.65 * cityHash2(vec2(suiteX, ci.y) + ch.id * 0.31);
        col += WINDOW_L * wl * wc * varI * nightF;
        // 高層ビル頂部のわずかな建築照明ライン
        if (ch.h > 0.14 && cityHash1(ch.id + 23.0) > 0.55 && ch.z > ch.h - 0.004 && ch.z < ch.h - 0.0005) {
          vec3 crownCol = cityHash1(ch.id + 29.0) > 0.5 ? vec3(0.75, 0.88, 1.0) : vec3(1.0, 0.82, 0.52);
          col += WINDOW_L * 0.55 * crownCol * nightF;
        }
      } else if (ch.kind == 3.0) {
        // 遠景スカイライン：細かいフリッカーのない水平帯の明かり
        float fIdx = floor(ch.z / FLOOR_KM);
        float bandLit = step(0.52, cityHash2(vec2(floor(ch.wallU / 0.018), fIdx) + ch.id * 0.17));
        float hc = cityHash1(fIdx * 1.31 + ch.id * 0.29);
        vec3 wc = hc < 0.45 ? vec3(0.84, 0.91, 1.0) : vec3(1.0, 0.79, 0.50);
        col += WINDOW_L * 0.18 * bandLit * wc * step(0.005, ch.z) * nightF;
      } else if (ch.kind == 2.0) {
        // ランドマーク電波塔：構造アップライト・2 つの展望デッキ発光・点滅する赤い航空障害灯
        float deck1 = smoothstep(0.140, 0.144, ch.z) * (1.0 - smoothstep(0.158, 0.162, ch.z));
        float deck2 = smoothstep(0.242, 0.245, ch.z) * (1.0 - smoothstep(0.255, 0.258, ch.z));
        float deckGlow = max(deck1, deck2);
        float shaftGlow = (0.35 + 0.65 * exp(-ch.z / 0.14)) * (0.4 + 0.6 * smoothstep(0.3, 0.8, abs(cos(ch.wallU * 90.0)))) * step(ch.z, TOWER_H);
        col += WINDOW_L * (0.45 * shaftGlow * vec3(1.0, 0.84, 0.62) + 1.35 * deckGlow * vec3(0.82, 0.94, 1.0)) * nightF;
        float blinkT = 0.25 + 0.75 * smoothstep(0.35, 0.65, 0.5 + 0.5 * sin(uTime * 3.14159));
        float topBeacon = smoothstep(TOWER_H + 0.022, TOWER_H + 0.028, ch.z);
        float deckBeacon = step(abs(ch.z - 0.257), 0.0018) * step(0.85, abs(sin(ch.wallU * 80.0)));
        col += vec3(1.0, 0.10, 0.04) * 3.2 * WINDOW_L * max(topBeacon * blinkT, deckBeacon) * nightF;
      }
      // 高いビルの屋上・尖塔の赤い航空障害灯（ADR 0068、100 m 以上）
      if (ch.h > 0.10 && ch.kind != 2.0 && ch.kind != 3.0) {
        float sz = max(0.0022, 1.4 * uPixelAngle * ch.t);
        float beacon = 0.0;
        if (ch.kind == 4.0 && ch.z > ch.h + 0.015) {
          beacon = smoothstep(sz, 0.2 * sz, abs(ch.z - (ch.h + 0.034)));
        } else if (ch.z > ch.h - sz * 1.4) {
          float dd = ch.kind == 1.0 ? abs(ch.roofRim - 0.003) : length(vec2(ch.wallU - 0.018, ch.z - (ch.h - 0.001)));
          beacon = smoothstep(sz, 0.15 * sz, dd);
        }
        if (beacon > 0.0) {
          float blink = 0.25 + 0.75 * step(fract(uTime * 0.5 + cityHash1(ch.id + 31.0)), 0.5);
          col += vec3(1.0, 0.10, 0.04) * 3.0 * WINDOW_L * beacon * blink * nightF;
        }
      }
      // 街路からの暖かい見上げ光と距離による都市の空気遠近（奥行き）
      float streetUp = exp(-max(ch.z, 0.0) / 0.028) * nightF * (0.25 + 0.75 * uNightSky2.z);
      col += vec3(1.0, 0.74, 0.44) * WINDOW_L * 0.10 * streetUp;
      float hazeK = (1.0 - exp(-ch.t / 4.2)) * (0.28 + 0.52 * exp(-max(ch.z, 0.0) / 0.085)) * nightF;
      vec3 hazeC = (LP_ZENITH * uSkyGain * 1.9 * LP_COLOR + nightGlowAt(0.0) * 0.25 + AIRGLOW_ZENITH * uSkyGain * 0.5 * NL_BLUE) * nightGainAt(up);
      col = mix(col, hazeC, clamp(hazeK, 0.0, 0.88));
    }
    // 都市の地面（中央展望広場 + 建物と厳密一致する 88 m 街区の大通り・街灯 + 遠景の光海、モアレ防止 AA 付き）
    if (landG == 3 && SF_FLAT(feat)) {
      vec3 offc = (wp - ro) * uRadiusKm;
      vec2 pKm = vec2(dot(offc, east), dot(offc, north));
      float dKm = length(pKm);
      float footKm = max(t * uRadiusKm * uPixelAngle / max(-dot(rd, n), 0.03), 1e-5);

      float parkMask = 1.0 - smoothstep(CITY_INNER - 0.015, CITY_INNER + 0.005, dKm);
      vec2 cell = floor(pKm / CITY_CELL);
      vec2 local = (fract(pKm / CITY_CELL) - 0.5) * CITY_CELL;
      vec2 edgeDist = 0.5 * CITY_CELL - abs(local);
      float aveX = step(abs(mod(cell.x, 4.0)), 0.5);
      float aveY = step(abs(mod(cell.y, 4.0)), 0.5);
      float hwX = 0.0075 + 0.0035 * aveX;
      float hwY = 0.0075 + 0.0035 * aveY;
      float stX = 1.0 - smoothstep(hwX - footKm, hwX + footKm, edgeDist.x);
      float stY = 1.0 - smoothstep(hwY - footKm, hwY + footKm, edgeDist.y);
      float street = max(stX, stY);
      float intersection = stX * stY;

      // 街灯（22 m おき、遠距離では解析的平均へ滑らかに移行しモアレを防止）
      float lampSpace = 0.022;
      vec2 lpX = vec2(edgeDist.x - 0.0068, (fract(pKm.y / lampSpace) - 0.5) * lampSpace);
      vec2 lpY = vec2(edgeDist.y - 0.0068, (fract(pKm.x / lampSpace) - 0.5) * lampSpace);
      float lampPt = max(exp(-dot(lpX, lpX) / 4.8e-6) * stX, exp(-dot(lpY, lpY) / 4.8e-6) * stY);
      float aaLamp = 1.0 - smoothstep(0.0012, 0.0035, footKm);
      float lampGlow = mix(0.14 * street, lampPt, aaLamp) + 0.28 * intersection;

      // 中央広場の環状プロムナードと外周灯
      float ringRoad = exp(-pow((dKm - 0.21) / max(0.006, footKm), 2.0));
      float innerWalk = exp(-pow((dKm - 0.11) / max(0.003, footKm), 2.0)) * 0.45;
      float parkLamp = ringRoad * (0.4 + 0.6 * smoothstep(0.4, 0.9, cos(atan(pKm.y, pKm.x) * 48.0)));

      // 遠方の都市光の絨毯（3.2 km 以遠で地平線へ溶け込む光の海）
      float farCity = smoothstep(3.2, 4.4, dKm);
      float distW = cityDistrict(pKm * 0.42);
      float farGlow = distW * (0.35 + 0.65 * cityHash2(floor(pKm * 3.0))) * exp(-max(dKm - 4.0, 0.0) / 14.0);

      vec3 roadCol = col * mix(0.24, 0.42, street) + WINDOW_L * lampGlow * vec3(1.0, 0.78, 0.46) * nightF * (0.45 + 0.55 * uNightSky2.z);
      vec3 parkCol = col * 0.32 + WINDOW_L * (parkLamp * 0.75 + innerWalk * 0.12) * vec3(1.0, 0.82, 0.54) * nightF;
      vec3 farCol = col * 0.22 + WINDOW_L * farGlow * 0.28 * vec3(1.0, 0.76, 0.46) * nightF * (0.4 + 0.6 * uNightSky2.z);
      col = mix(mix(roadCol, farCol, farCity), parkCol, parkMask);
    }
  }
  // 視線の大気：地面の大気遠近法（地面まで、標本は地面の側に寄せる）と空の散乱（大気の上端まで、足元の側に寄せる）を
  // 1 回の at_scatter で（ADR 0053）。地面の色は大気を通る前の値なので、雪・むら・夜の明かりも透過率の内側に入る
  vec3 tv = vec3(1.0);
  ${
    atmo
      ? `vec2 top = at_sphere(ro, rd, AT_TOP);
  // 大気の上端より上に立つとき（高度は 300 km まで、ADR 0091）は視線が大気に入る所から積分する（真空に標本を使わない）。
  // 大気に当たらない視線（top.y < 0）は長さ 0
  float scA = max(top.x, 0.0);
  float scB = max(top.y, scA);
  int scW = 2;
  if (SF_GROUND(ground)) {
    scA = max(top.x, 0.0);
    scB = length(wp - ro);
    scW = 1;
  }
#if SF_PASS == 5
  // 湖面のプログラムは seaShade が水面に映る空と一緒に求めた（呼ぶ場所を 1 つに）
  vec3 ins = gSeaViewIns;
  tv = gSeaViewTv;
#else
  vec3 ins = at_scatter(ro, rd, scA, scB, uSunDir, uAtmoSteps, scW, tv);
#endif`
      : ''
  }
  // オーロラ（ADR 0047）：視線 1 本につき 1 回。空と、発光の層の下端（85 km）より上に上がったときに見下ろす地面（ADR 0091 追記）。
  // 層より上からは発光は大気のほとんどより手前にあるので、視線の透過率を掛けない（地球の縁をかすめる視線で消えた）[APPROXIMATION]
  vec3 auL = vec3(0.0);
  float auHigh = step(${AURORA_BOTTOM_KM.toFixed(1)} * max(uAuroraHScale, 1.0), uEyeH * uAuroraRkm);
  // 分けたときはオーロラのプログラム（SF_PASS 6）が後から足す（ADR 0054 追記 2）
#if SF_PASS == 0
  if (uAuroraKp >= 0.0 && (uBand == 0 || uBand == 2)) {
    auL = au_groundIntegrate(ro, rd, au_ign(gl_FragCoord.xy + uFrame * 5.588), SF_GROUND(ground) ? length(wp - ro) : 1e9) * uSkyGain;
    float uvGain = uAuroraPalette < 0.5 ? 1.8 : uAuroraPalette < 3.5 ? 2.6 : 1.9;
    if (uBand == 2) auL = vec3(dot(auL, vec3(0.2126, 0.7152, 0.0722)) * uvGain * 1.1);
  }
#endif
  if (SF_GROUND(ground)) {
    ${atmo ? `col = col * tv + ins * SUN_E * AT_PI * starColor();
    // 遠くのかすみ（ADR 0066・0067）：地面は距離（30 km で 1/e、最大 0.85）で空の光の色に溶ける。遠い山ほど淡く、稜線が重なって見える [ILLUSTRATIVE]
    if (uNightGround.w > 0.0 && uBand == 0) {
      float dk = length(wp - ro) * uRadiusKm;
      // 高い所から見下ろすとき（ADR 0091）：かすみは下層（約 8 km）を通る分だけ。真下を 300 km から見ても白く飛ばない [ILLUSTRATIVE]
      dk *= min(1.0, 8.0 / max(hKm, 1e-3));
      float fo = uNightGround.w * nightLookF(up) * (1.0 - exp(-dk / 30.0)) * 0.85;
      // 山の裾（ADR 0068）：低い所ほど地表の霞に沈む（峰の高さの下 4 割で強く）。裾が帯のように浮かず、地面に溶ける
      if (feat == 3) fo = mix(fo, 1.0, uNightGround.w * nightLookF(up) * 0.55 * (1.0 - smoothstep(0.0, 0.45, mtFrac)));
      // 3D 森の木：奥行きに応じた淡い朝霧・夜霧（遠景樹林帯ほど空に馴染む）
      if (feat == 6) fo = max(fo, uNightGround.w * nightLookF(up) * (0.04 + 0.22 * smoothstep(0.12, 1.05, dk)));
      // かすみの色はその仰角の空の光（地平線の光・大気光・光害）の 8 割：遠い層ほど青白く、それでも後ろの空よりは暗い（稜線が見える）
      vec3 fogC = (nightGlowAt(max(el, 0.0)) * 0.8 + nightGlowColor(0.0) * NL_GLOW_L * uSkyGain * 0.1
        + LP_ZENITH * uSkyGain * 2.4 * LP_COLOR) * nightGainAt(up);
      col = mix(col, fogC, clamp(fo, 0.0, 1.0));
    }` : ''}
    if (uBand == 4) col = vec3(infrared(max(T, 0.25 * uTss)));
    col = bandMix(col, gains) * eyeGain;
    // 高く上がったとき（ADR 0091 追記）：地面の手前のオーロラ（夜の地面と同じ暗順応）
    col += auL * nightGainAt(up);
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
    // 日食のときは見えている円盤の光の点からの和（ADR 0029 追記 2026-12-16）：三日月・ダイヤモンドリングでは残った光のそばだけが明るい。
    // 点のごく近くは太陽の半径の 0.2 倍で頭打ち（円盤の画素の上限 SUN_DISC_MAX でも切る）
    if (uAurN >= 0) {
      float aur = 0.0;
      if (uAurN == 0) {
        float thA = atan(length(cross(rd, uSunDir)), dot(rd, uSunDir));  // 日食でないときは視差は効かない
        aur = 1.0 / max(thA * thA, uSunRadius * uSunRadius);
      } else {
        float th0 = 0.04 * uSunRadius * uSunRadius;
        // 上限は uniform（D3D のコンパイラがループを展開しないように、ADR 0051）
        for (int i = 0; i < min(uAurN, ${AUREOLE_SPOTS_MAX}); i++) {
          float th = atan(length(cross(rd, uAur[i].xyz)), dot(rd, uAur[i].xyz));
          aur += uAur[i].w / max(th * th, th0);
        }
      }
      float visA = uOccN > 0 ? at_eclipse(ro, uSunDir, uSunRadius) : 1.0;
      // 日食のあいだはレンズの中のにじみ（目の Stiles–Holladay の 1/10、LENS_GLARE_K）も同じ光の点から。太陽の円盤は表示の上限で切ってあり、
      // 画素より細い三日月・ビーズの光がブルームに残らないので、ダイヤモンドリングのまばゆさはこの項で出す
      float kA = ${AUREOLE_K.toExponential(3)} + (uAurN != 0 ? ${LENS_GLARE_K.toExponential(3)} : 0.0);
      // 上限は見えている割合を掛けた後で（先に切ると光の点のまわりに半径 0.6 R の平らな円ができる）
      col += min(AT_PI * kA * SUN_E * aur * visA, SUN_DISC_MAX) * starColor() * tv;
    }`
        : ''
    }
    vec3 scat = col;
    // 日食の遮蔽天体（月）の円盤：覆う割合 occ と、その面の明るさ moonL（ADR 0029）
    vec3 moonL;
    float occ = sf_occluders(ro, rd, moonL);
    // 恒星の円盤（周縁のぼかしは 1 画素）
    // 観測者から見た恒星の向き（日食の視差、ADR 0029 追記 2026-12-16）：月の円盤と同じ観測者から見る
    vec3 sunO = uOccSunD > 0.0 ? normalize(uSunDir * uOccSunD - ro) : uSunDir;
    float a = atan(length(cross(rd, sunO)), dot(rd, sunO));
    float disc = 1.0 - smoothstep(uSunRadius - uPixelAngle, uSunRadius + uPixelAngle, a);
    // 円盤は表示の上限で切ってあるので目の順応を掛けない（掛けるとにじみで欠けた形が消える）
    vec3 discL = disc * (1.0 - occ) * min(SUN_E / max(uSunRadius * uSunRadius, 1e-8), SUN_DISC_MAX) * starColor() * tv / eyeGain;
    col += discL;
    if (uSunFilter > 1.5) {
      // Hα フィルター：太陽面の彩層と、縁の外の紅炎（月に隠された所は見えない）
      float hr;
      vec2 hp = ha_frame(rd, sunO, hr);
      float Id = ha_disc(hr < 1.0 ? hp : hp * (0.999 / max(hr, 1e-6)));
      float Il = ha_limb(hp, hr);
      gFilterDisc = (1.0 - occ) * mix(Il, Id, disc) * HA_DISC_L * HA_COLOR * tv;
    } else if (uSunFilter > 0.5) {
      // 周縁減光 I(μ)/I(1) = 1 − 0.6 (1 − μ)（可視の線形近似）。tv は低い太陽が赤く暗くなる分
      float mu = sqrt(max(1.0 - (a * a) / max(uSunRadius * uSunRadius, 1e-12), 0.0));
      gFilterDisc = disc * (1.0 - occ) * (1.0 - 0.6 * (1.0 - mu)) * FILTER_DISC_L * FILTER_COLOR * tv;
    }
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
    vec3 lp = sf_lightPollution(el);
    col += lp;
    float ng = nightGainAt(up);
    // 星空・流星。分けたときは星のプログラム（SF_PASS 4）が後から足す
#if SF_PASS == 2
    vec3 skyL = vec3(0.0);
#else
    vec3 skyL = sf_starLight(ro, rd, up, el, skyD, skyFp, lp);
#endif
    // 点の惑星・衛星（ADR 0051）：星と同じ尺度・同じ順応（奥の点は円盤に隠れる、手前の点は隠れない）
    vec3 ptF = vec3(0.0);
    if (uMetN > 0 && uBand == 0) skyL += sf_pointBodies(ro, rd, skyFp, ptF) * uSkyGain;
    // 立っている惑星自身の環（土星など、空の雲頂・地表から見上げる環のアーチ）
    float ringA = 0.0;
    vec3 ringL = vec3(0.0);
    if (uSelfRing > 0.5 && uBand != 4) ringA = sf_selfRing(ro, rd, skyFp, ringL);
    // 空の近い天体の円盤（ADR 0036）：後ろの星空を隠す
    vec3 bodyL;
    float kb = sf_skyBodies(ro, rd, skyFp, bodyL);
    skyL *= (1.0 - kb) * (1.0 - ringA);
    col += (skyL + ptF * uSkyGain) * tv * adapt * (1.0 - occ);
    // 星のプログラムが星の光に掛ける割合
    starK = adapt * (1.0 - occ) * (1.0 - kb) * (1.0 - ringA);
    // 夜の暗順応（ADR 0073）：円盤・環を視覚の尺度で合成
    if (uBand != 4) {
      col += ringL * tv * (1.0 - occ) * eyeGain * mix(1.0, 2.5, adapt) * (1.0 - kb);
      col += bodyL * tv * (1.0 - occ) * eyeGain * mix(1.0, NIGHT_BODY_GAIN, adapt);
    }
    ${atmo ? `{
      // 大気光：高さ H の層を見上げる道のりの比 1/√(1 − (R/(R+H))² cos² el)
      float Rk = uRadiusKm;
      float kk = Rk / (Rk + AIRGLOW_H_KM);
      float ce = cos(max(el, 0.0));
      float vr = 1.0 / sqrt(max(1.0 - kk * kk * ce * ce, 1e-3));
      // 夜空の青み（ADR 0066）：大気光の色をミッドナイトブルーへ、地平線の減光の赤茶けた色を抜き（明るさは同じ）、天頂は漆黒へ [ILLUSTRATIVE]
      float nl = nightLookF(up);
      float bl = uNightSky.w * nl;
      vec3 agC = mix(AIRGLOW_COLOR, NL_BLUE, bl);
      vec3 tvA = mix(tv, vec3(dot(tv, vec3(0.2126, 0.7152, 0.0722))), bl);
      float grad = mix(1.0, mix(0.25, 1.0, pow(1.0 - max(el, 0.0) / 1.5708, 4.0)), bl);
      float b0 = uBand == 0 ? 1.0 : 0.0;
      // 大気光の層より上から見るとき（ADR 0091）は見上げる空に大気光はない（縁の上の細い線だけで、ここでは描かない）
      col += AIRGLOW_ZENITH * uSkyGain * vr * agC * tvA * grad * adapt * (1.0 - occ) * ng * b0 * (1.0 - smoothstep(0.8, 1.1, uEyeH * Rk / AIRGLOW_H_KM));
      // 地平線の淡い青い光（山の稜線が浮かび上がる）
      col += nightGlowAt(el) * nl * adapt * (1.0 - occ) * ng * b0;
    }` : ''}
    // オーロラ（ADR 0047）：夜光・星と同じ夜の尺度（紫外線は昼側も描く）。雲はこの後で重なる
    col += auL * mix(tv, vec3(1.0), auHigh) * adapt * (1.0 - occ) * ng;
  }
  // 雲（地上から見上げる空、降りる途中に雲底より上から見下ろす地面も、ADR 0052）
  ${regimeHasSurfaceClouds(regime) ? `#if SF_PASS == 0
  if (!(onSphere || feat != 0) || uEyeH * uRadiusKm > CL_BASE) {${SURFACE_CLOUDS}
  }
  // 雨の日の重ね描き（ADR 0094）
  if (uBand == 0) {
    bool gW = onSphere || feat != 0;
    float gKmW = gW ? (feat == 1 ? sqrt(max(r * r - 1.0, 0.0)) : feat >= 2 ? tF : max(g.x, 0.0)) * uRadiusKm : -1.0;
    vec4 woW = weatherOverlay(ro, rd, up, east, north, gKmW, skyFp);
    col = col * woW.a + woW.rgb;
  }
#endif` : ''}
  // 日食グラス：空・地面・星はほとんど消え、太陽の円盤（欠けた形）だけが見える
  if (uSunFilter > 0.5) col = col * FILTER_T + gFilterDisc;
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
#if SF_PASS == 2
  // 空のプログラム：色 = 空 + 下（星・オーロラ）× アルファ で重ねる（ADR 0097）。反応マスクは先に描いた星のプログラムのまま
  fragColor = vec4(col, starK);
#else
  fragColor = vec4(col, 1.0 - gReact);
#endif
#endif
}
`;
}
