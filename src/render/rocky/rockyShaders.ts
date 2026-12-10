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
import { EARTH_ATMOSPHERE, MARS_ATMOSPHERE, VENUS_CLOUD_TOP_ATMOSPHERE, type AtmosphereParams } from '../../physics/atmosphereScattering';
import type { PlanetRegime } from '../../physics/planetClimate';
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { atmosphereGlsl } from '../atmosphere/atmosphereGlsl';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';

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
  return sunAt * max(dot(nb, sunDir), 0.0) + at_skyIrradiance(dot(n, sunDir));
}
// 地表の放射輝度は albedo·E·SUN_E（1/π を SUN_E に含めた単位）なので、空の放射輝度 L は π·SUN_E を掛ける
vec3 aerial(vec3 col, vec3 worldPos, vec3 V) {
  vec2 at = at_sphere(cameraPosition, -V, AT_TOP);
  float tSurf = length(worldPos - cameraPosition);
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, -V, max(at.x, 0.0), tSurf, uSunDir, uAtmoSteps, 1, tv);
  return col * tv + ins * SUN_E * AT_PI * starColor();
}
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
  float mu0b = max(dot(nb, uSunDir), 0.0);
  float mu0 = dot(n, uSunDir);
  float muv = max(dot(nb, V), 0.0);
  // ロンメル–ゼーリガー（周縁減光がほとんどない）と衝効果
  float alpha = acos(clamp(dot(uSunDir, V), -1.0, 1.0));
  float B = 1.0 / (1.0 + tan(0.5 * alpha) / 0.06);
  vec3 col = albedo * SUN_E * starColor() * 2.0 * mu0b / max(mu0b + muv, 1e-3) * (1.0 + B) / 1.1 * clamp(0.5 + 0.5 * asin(clamp(mu0, -1.0, 1.0)) / max(uSunRadius, 1e-4), 0.0, 1.0);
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
    regime === 'icy'
      ? `// 全球凍結：海は氷（青白い氷河の氷と雪）、陸の一部だけ岩が出る
  float snow = smoothstep(0.35, 0.65, p1FbmRot(q * 2.3 + uSeed, 4));
  vec3 iceCol = mix(vec3(0.55, 0.66, 0.78), vec3(0.86, 0.88, 0.92), snow);
  albedo = mix(iceCol, mix(ground * 0.8, iceCol, 0.6 + 0.4 * snow), land);
  float water = 0.0;`
      : `float ice = smoothstep(0.86, 0.91, lat + 0.25 * (p1FbmRot(q * 1.3 + uSeed, 4) - 0.5));
  albedo = mix(albedo, vec3(0.75, 0.80, 0.86), ice);
  float water = (1.0 - land) * (1.0 - ice);`
  }
  float cloud = cloudCover(n);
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
  col = mix(col, vec3(0.77) * illum + 0.002, cloud * 0.92);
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
const float CLOUD_H = 0.0016;
float cloudCover(vec3 n) {
  vec3 cq = rotY(n, -(uSpin * 1.04 + 0.002 * uTime));
  float warp = p1FbmRot(cq * 0.9 + uSeed.yzx, 4) - 0.5;
  float c = p1FbmRot(vec3(cq.x, cq.y * 1.9, cq.z) * 0.55 + warp * 0.45 + uSeed, 6);
  return smoothstep(${regime === 'icy' ? '0.58, 0.74' : '0.49, 0.68'}, c + 0.05 * sin(9.0 * n.y));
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
${atmo ? atmosphereGlsl(atmo) : ''}
${atmo ? ATMO_HELPERS : ''}
${regime === 'temperate' || regime === 'icy' ? cloudGlsl(regime) : ''}
${shadeGlsl(regime)}
`;
}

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
${atmosphereGlsl(atmo)}
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  vec2 top = at_sphere(cameraPosition, d, AT_TOP);
  vec2 ground = at_sphere(cameraPosition, d, 1.0);
  if (top.x > top.y || top.y <= 0.0 || (ground.x < ground.y && ground.y > 0.0)) discard;
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, d, max(top.x, 0.0), top.y, uSunDir, uAtmoSteps, 0, tv);
  vec3 col = ins * SUN_E * AT_PI * starColor();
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
void main() {
  vDir = position;
  vBody = mat3(modelMatrix) * position;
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
 * 地表から見上げる雲（地球型・凍結）：高さ CLOUD_H の層の底。雲の量は外からの描画と同じ cloudCover（大きな尺度）、
 * その中の積雲の形は細かい fBm（約 CLOUD_H、少しゆがめる）で、画素より細かい所は平均に寄せる。
 * 雲の底の明るさは 雲のアルベド × 雲の高さの照度 × (1 − 0.55 × 濃さ)（厚い雲ほど底が暗い）[ILLUSTRATIVE]。
 * 観測者と雲の間は大気遠近法（同じ表の単散乱 + 多重散乱、歩数は半分）
 */
const SURFACE_CLOUDS = /* glsl */ `
    float bc = dot(ro, rd);
    float cc = dot(ro, ro) - (1.0 + CLOUD_H) * (1.0 + CLOUD_H);
    float Dc = bc * bc - cc;
    if (Dc > 0.0 && cc < 0.0) {
      float tc = -bc + sqrt(Dc);
      vec3 cn = normalize(ro + rd * tc);
      float cover = cloudCover(cn);
      vec3 cq = rotY(cn, -(uSpin * 1.04 + 0.002 * uTime));
      float kd = 1.3 / CLOUD_H;
      float footC = tc * uPixelAngle * kd * 8.0 / max(dot(rd, cn), 0.03);
      float fade = 1.0 - smoothstep(0.2, 0.8, footC);
      vec3 cw = cq * kd + uSeed.zyx;
      cw += 0.6 * (vec3(p1FbmRot(cw * 0.5, 3), p1FbmRot(cw * 0.5 + 7.1, 3), p1FbmRot(cw * 0.5 + 3.7, 3)) - 0.5);
      float det = mix(0.5, p1FbmRot(cw, 5), fade);
      float thr = 1.0 - (0.32 + 0.6 * cover);
      float d = smoothstep(thr - 0.08, thr + 0.12, det);
      if (d > 0.0) {
        vec3 cloudCol = 0.77 * groundIllum(cn, cn, uSunDir) * SUN_E * starColor() * (1.0 - 0.55 * d);
        // 薄い縁は太陽の光を前方へ散乱して光る（水滴の位相関数をヘニエイ–グリーンスタイン g = 0.6 で、等方を 1 とした比）[APPROXIMATION]
        const float CG = 0.6;
        float hgN = (1.0 - CG * CG) / pow(1.0 + CG * CG - 2.0 * CG * dot(rd, uSunDir), 1.5);
        cloudCol += 0.77 * 0.35 * hgN * d * (1.0 - d) * 4.0 * at_sunTransmittance(cn * (1.0 + CLOUD_H), uSunDir) * max(dot(cn, uSunDir), 0.0) * SUN_E * starColor();
        vec3 tvc;
        vec3 insc = at_scatter(ro, rd, 0.0, tc, uSunDir, max(uAtmoSteps / 2, 4), 2, tvc);
        cloudCol = cloudCol * tvc + insc * SUN_E * AT_PI * starColor();
        cloudCol = uBand == 4 ? vec3(infrared(255.0)) : bandMix(cloudCol, vec4(0.5, 0.55, 0.0, 1.0));
        col = mix(col, cloudCol, 0.95 * d);
      }
    }`;

export function rockySurfaceFragment(regime: PlanetRegime): string {
  const atmo = REGIME_ATMOSPHERE[regime];
  return /* glsl */ `
${fragmentPrelude(regime)}
${GLSL_SKYFIELD}
uniform float uPixelAngle;
uniform float uSkyGain;
uniform float uEyeH;
in vec3 vDir;
in vec3 vBody;

// 恒星の円盤の放射輝度の上限（表示の単位。TAA・ブルームが飽和しすぎないように）
const float SUN_DISC_MAX = 400.0;
// 地平線の丘の高さの目安 [rad]（約 0.8°）[ILLUSTRATIVE]
const float RIDGE_AMP = 0.014;
// 星が半分の明るさに見える空の輝度（表示の単位。昼の空の約 1/100、航海薄明の頃）[APPROXIMATION]
const float STAR_ADAPT_Y = 0.004;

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

void main() {
  vec3 rd = normalize(vBody);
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
  vec3 col;
  float T = 0.0;
  if (onSphere || el < ridge - dip) {
    // 地面：球との交点、または地平線の丘（地平線までの距離の点で塗る）
    float t = onSphere ? max(g.x, 0.0) : sqrt(max(r * r - 1.0, 0.0));
    vec3 n = normalize(ro + rd * t);
    vec3 wp = onSphere ? ro + rd * t : n;
    vec4 gains;
    // 足元のむら（約 2 × 目の高さと 30 倍の大きさ）。画素より細かくなる遠くでは消す [ILLUSTRATIVE]
    float k = 0.5 / uEyeH;
    float foot = t * uPixelAngle / max(-dot(rd, n), 0.03);
    float near = 1.0 - smoothstep(0.15, 0.6, foot * k);
    float mid = 1.0 - smoothstep(0.15, 0.6, foot * k / 30.0);
    // 溶岩の割れ目は目の高さの約 8 倍の大きさ
    gCrackK = 0.12 / uEyeH;
    gCrackW = 1.0 - smoothstep(0.15, 0.6, foot * gCrackK * 4.0);
    col = shadeGround(n, -rd, wp, T, gains);
    vec3 q = rotY(n, -uSpin);
    col *= mix(1.0, 0.7 + 0.6 * p1FbmRot(q * k + uSeed, 4), near * 0.8) * mix(1.0, 0.75 + 0.5 * p1FbmRot(q * (k / 30.0) + uSeed.zxy, 4), mid * 0.6);
    // 丘は少し暗く（斜面の陰影の平均）
    if (!onSphere) col *= 0.8;
    if (uBand == 4) col = vec3(infrared(max(T, 0.25 * uTss)));
    col = bandMix(col, gains);
  } else {
    vec3 tv = vec3(1.0);
    col = vec3(0.0);
    ${
      atmo
        ? `vec2 top = at_sphere(ro, rd, AT_TOP);
    vec3 ins = at_scatter(ro, rd, 0.0, max(top.y, 0.0), uSunDir, uAtmoSteps, 2, tv);
    col = ins * SUN_E * AT_PI * starColor();`
        : ''
    }
    vec3 scat = col;
    // 恒星の円盤（周縁のぼかしは 1 画素）
    float a = acos(clamp(dot(rd, uSunDir), -1.0, 1.0));
    float disc = 1.0 - smoothstep(uSunRadius - uPixelAngle, uSunRadius + uPixelAngle, a);
    col += disc * min(SUN_E / max(uSunRadius * uSunRadius, 1e-8), SUN_DISC_MAX) * starColor() * tv;
    // 星空の見え方は空の明るさへの目の順応で決める：昼の空（表示の輝度 ~0.1 以上）では見えず、薄明で現れる [APPROXIMATION]。
    // 背景のキューブマップの明るさは演出の単位なので、恒星の円盤と同じ物理の比（約 10⁻¹¹）にはしない
    float skyY = dot(scat, vec3(0.2126, 0.7152, 0.0722));
    float adapt = 1.0 / (1.0 + skyY * skyY / (STAR_ADAPT_Y * STAR_ADAPT_Y));
    col = uBand == 4 ? vec3(0.0) : bandMix(col, vec4(0.2, 1.1, 0.02, 0.0));
    // 星空・ほかの天体（帯域の扱いはキューブマップの側）
    col += max(p1Sky(normalize(vDir), uPixelAngle, uPixelAngle, 1.0, uBand, vec4(0.0)) * uSkyGain, vec3(0.0)) * tv * adapt;
    ${regime === 'temperate' || regime === 'icy' ? SURFACE_CLOUDS : ''}
  }
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0);
}
`;
}
