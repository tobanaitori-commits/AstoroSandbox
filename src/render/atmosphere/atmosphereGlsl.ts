/**
 * 惑星の大気の散乱の GLSL（ADR 0027 V3）。式と係数は src/physics/atmosphereScattering.ts と同じ。
 *
 * 長さの単位は惑星の半径 = 1、惑星の中心が原点。RGB は代表波長 (680, 550, 440) nm。太陽の放射照度は呼ぶ側で掛ける。
 * 第 2 段（Hillaire 2020）：視線に沿って標本をとり、各標本で
 *   単散乱 = 太陽への透過率（表 uAtTrans）× 位相 × 散乱係数、多重散乱 = Ψ_ms（表 uAtMs）× 散乱係数
 * を足す [APPROXIMATION]。地表の拡散光は天空照度の表 uAtIrr。表は src/physics/atmosphereLuts.ts（CPU で前計算）、
 * テクスチャは atmosphereTextures.ts の atmosphereUniforms(a) を material の uniforms に入れる。
 */
import * as THREE from 'three';
import { IRR_LUT_W, MS_LUT_SIZE, TRANS_LUT_H, TRANS_LUT_W } from '../../physics/atmosphereLuts';
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import type { QualityPreset } from '../../core/types';
import { ECLIPSE_MAX_OCCLUDERS } from '../../physics/eclipse';
import { ECL_LUT_D, ECL_LUT_K, ECL_LUT_KG, ECL_LUT_KW, ECL_LUT_U1, ECL_S0 } from '../../physics/eclipseLut';
import { UMBRA_LUT_H, UMBRA_LUT_W } from '../../physics/umbraLight';

/** 視線に沿った標本の数（品質ごと。撮影は offline） */
export const ATMOSPHERE_STEPS: Record<QualityPreset | 'offline', number> = { low: 8, medium: 12, high: 16, ultra: 24, offline: 32 };

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : x.toPrecision(8));
const v3 = (a: readonly number[], s: number) => `vec3(${a.map((x) => f(x * s)).join(', ')})`;

/**
 * 天空照度の表のテクスチャ uAtIrr の大きさ：1 行目が天空照度（IRR_LUT_W 個）、2 行目から下が日食の見え方の表
 * （ECL_LUT_K 行 × ECL_LUT_D 列、ADR 0053）、その下が月食の影の表（UMBRA_LUT_H 行 × UMBRA_LUT_W 列の RGB、ADR 0086）
 */
export const AT_IRR_TEX_W = Math.max(IRR_LUT_W, ECL_LUT_D, UMBRA_LUT_W);
/** 月食の影の表（src/physics/umbraLight.ts、ADR 0086）の始まりの行（日食の表の下） */
export const AT_IRR_UMBRA_ROW = 1 + ECL_LUT_K;
export const AT_IRR_TEX_H = AT_IRR_UMBRA_ROW + UMBRA_LUT_H;

/** 日食の遮蔽天体の最大数（ADR 0029） */
export const MAX_OCCLUDERS = ECLIPSE_MAX_OCCLUDERS;

/**
 * 日食の遮蔽（ADR 0029）：点 p から見た恒星の円盤のうち、遮蔽天体（uOcc[i].xyz 中心・.w 半径、惑星の半径の単位）に
 * 隠されずに見えている明るさの割合。周縁減光を入れた src/physics/eclipse.ts の limbDarkenedVisibility（小角の平面近似）を
 * 表（src/physics/eclipseLut.ts、ADR 0053）から引く。表は天空照度の表 uAtIrr の 2 行目から下に入れてある（テクスチャの上限 16 のため）。
 * 恒星の向きは uOccSunD（恒星までの距離）があれば点 p から見た向きに直す（視差）。見かけの半径は uAtSunRadius。
 */
function eclipseGlsl(declareLut: boolean): string {
  return /* glsl */ `
${declareLut ? 'uniform highp sampler2D uAtIrr;' : ''}
uniform vec4 uOcc[${MAX_OCCLUDERS}];
uniform int uOccN;
// 恒星までの距離（惑星の半径の単位）。0 なら無限遠。点 p から見た恒星の向きを直す（視差は地球で最大 8.8″、ADR 0029 追記 2026-12-16）
uniform float uOccSunD;
float ecl_overlap(float a, float b, float d) {
  if (d >= a + b) return 0.0;
  if (d <= b - a) return 1.0;
  if (d <= a - b) return (b * b) / (a * a);
  float a2 = a * a, b2 = b * b;
  float ca = clamp((d * d + a2 - b2) / (2.0 * d * a), -1.0, 1.0);
  float cb = clamp((d * d + b2 - a2) / (2.0 * d * b), -1.0, 1.0);
  float k = sqrt(max(0.0, (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)));
  return clamp((a2 * acos(ca) + b2 * acos(cb) - 0.5 * k) / (3.14159265 * a2), 0.0, 1.0);
}
// 周縁減光（u = 0.6）を入れた見えている明るさの割合（src/physics/eclipse.ts の limbDarkenedVisibility）。
// 表 src/physics/eclipseLut.ts を双線形補間で引く（ADR 0053。ガウス求積の式は FXC のコンパイルを何分も重くしていた）
float ecl_visLD(float a, float b, float d) {
  if (d >= a + b) return 1.0;
  if (d <= b - a) return 0.0;
  float k = b / a;
  float D = d / a;
  float c = abs(1.0 - k);
  float u = k < 1.0 && D <= c ? ${f(ECL_LUT_U1)} * D / c
      : ${f(ECL_LUT_U1)} + ${f(1 - ECL_LUT_U1)} * acos(clamp(1.0 - 2.0 * (D - c) / (1.0 + k - c), -1.0, 1.0)) / 3.14159265;
  float s = clamp((0.5 + atan((k - 1.0) / ${f(ECL_LUT_KW)}) / 3.14159265 - ${f(ECL_S0)}) / ${f(1 - ECL_S0)}, 0.0, 1.0);
  vec2 v = textureLod(uAtIrr, vec2((0.5 + u * ${f(ECL_LUT_D - 1)}) / ${f(AT_IRR_TEX_W)}, (1.5 + s * ${f(ECL_LUT_K - 1)}) / ${f(AT_IRR_TEX_H)}), 0.0).rg;
  return k < ${f(ECL_LUT_KG)} ? clamp(1.0 - v.y * k * k, 0.0, 1.0) : v.x;
}
float at_eclipse(vec3 p, vec3 sunDir0, float sunRadius) {
  float vis = 1.0;
  vec3 sunDir = uOccSunD > 0.0 ? normalize(sunDir0 * uOccSunD - p) : sunDir0;
  for (int i = 0; i < ${MAX_OCCLUDERS}; i++) {
    if (i >= uOccN) break;
    vec3 d = uOcc[i].xyz - p;
    float along = dot(d, sunDir);
    if (along <= 0.0) continue;
    float l = length(d);
    // 小さい角は級数で（D3D11 の asin は小角で約 6e-5 rad = 12″ ずれ、皆既の 30 秒前の三日月を消していた。ADR 0029 追記 2026-12-16）
    float sb = min(1.0, uOcc[i].w / l);
    float beta = sb < 0.1 ? sb * (1.0 + sb * sb * (0.16666667 + sb * sb * 0.075)) : asin(sb);
    // 離角は atan2 で（acos は 1 の近くで float の精度が足りない）
    float theta = atan(length(cross(d, sunDir)), along);
    vis *= ecl_visLD(sunRadius, beta, theta);
  }
  return vis;
}
`;
}

/** 大気のない区分の日食の遮蔽（表 uAtIrr を自分で宣言する。テクスチャは atmosphereTextures の eclipseOnlyUniforms） */
export const GLSL_ECLIPSE = eclipseGlsl(true);

export interface AtmosphereParamUniforms {
  uAtP0: THREE.IUniform<THREE.Vector4>;
  uAtP1: THREE.IUniform<THREE.Vector4>;
  uAtP2: THREE.IUniform<THREE.Vector4>;
  uAtBr: THREE.IUniform<THREE.Vector3>;
  uAtBo: THREE.IUniform<THREE.Vector3>;
  uAtBma: THREE.IUniform<THREE.Vector3>;
}

export function setAtmosphereParamUniforms(u: AtmosphereParamUniforms, a: AtmosphereParams): void {
  const R = a.planetRadiusM;
  const top = 1 + a.topM / R;
  u.uAtP0.value.set(top, a.rayleighScaleHeightM / R, a.mieScaleHeightM / R, a.mieG);
  u.uAtP1.value.set(a.mieScatteringPerM * R, a.mieExtinctionPerM * R, a.ozoneCenterM / R, a.ozoneHalfWidthM / R);
  u.uAtP2.value.set(Math.sqrt(top * top - 1), 0, 0, 0);
  u.uAtBr.value.set(a.rayleighScatteringPerM[0] * R, a.rayleighScatteringPerM[1] * R, a.rayleighScatteringPerM[2] * R);
  u.uAtBo.value.set(a.ozoneAbsorptionPerM[0] * R, a.ozoneAbsorptionPerM[1] * R, a.ozoneAbsorptionPerM[2] * R);
  const bma = a.mieAbsorptionPerM ?? [0, 0, 0];
  u.uAtBma.value.set(bma[0] * R, bma[1] * R, bma[2] * R);
}

export function createAtmosphereParamUniforms(a: AtmosphereParams): AtmosphereParamUniforms {
  const u: AtmosphereParamUniforms = {
    uAtP0: { value: new THREE.Vector4() },
    uAtP1: { value: new THREE.Vector4() },
    uAtP2: { value: new THREE.Vector4() },
    uAtBr: { value: new THREE.Vector3() },
    uAtBo: { value: new THREE.Vector3() },
    uAtBma: { value: new THREE.Vector3() },
  };
  setAtmosphereParamUniforms(u, a);
  return u;
}

/** prefix 付きの関数群（at_scatter / at_sunTransmittance など）を返す。eclipse なら日食の遮蔽（GLSL_ECLIPSE）を光に掛け、dynamic なら係数を uniform 化する */
export function atmosphereGlsl(a: AtmosphereParams, opts: { eclipse?: boolean; dynamic?: boolean } = {}): string {
  const R = a.planetRadiusM;
  const ecl = opts.eclipse === true;
  const header = opts.dynamic
    ? /* glsl */ `
uniform vec4 uAtP0;
uniform vec4 uAtP1;
uniform vec4 uAtP2;
uniform vec3 uAtBr;
uniform vec3 uAtBo;
uniform vec3 uAtBma;
#define AT_TOP uAtP0.x
#define AT_HR uAtP0.y
#define AT_HM uAtP0.z
#define AT_G uAtP0.w
#define AT_BM_S uAtP1.x
#define AT_BM_E uAtP1.y
#define AT_OC uAtP1.z
#define AT_OW uAtP1.w
#define AT_H uAtP2.x
#define AT_BR uAtBr
#define AT_BO uAtBo
#define AT_BMA uAtBma`
    : /* glsl */ `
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
const float AT_H = ${f(Math.sqrt((1 + a.topM / R) ** 2 - 1))};`;
  return /* glsl */ `
${header}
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
${ecl ? eclipseGlsl(false) : ''}
// 日食で見えている円盤の割合（遮蔽天体がなければ 1）
float at_eclipseVis(vec3 p, vec3 sunDir) {
  ${ecl ? 'return uOccN > 0 ? at_eclipse(p, sunDir, uAtSunRadius > 0.0 ? uAtSunRadius : 0.00465) : 1.0;' : 'return 1.0;'}
}
// 空の光（多重散乱・天空照度）の日食での弱まり。本影の中でも周りの日の当たる大気から回り込む光があるので下限を置く [ILLUSTRATIVE]
float at_skyVis(vec3 p, vec3 sunDir) {
  ${ecl ? 'return uOccN > 0 ? max(at_eclipseVis(p, sunDir), 0.003) : 1.0;' : 'return 1.0;'}
}

// 半径 r の点から、天頂角の余弦 μ の向きの太陽の円盤のうち地平線より上に出ている割合（線形の近似）[APPROXIMATION]
float at_sunVisible(float r, float mu) {
  float a = uAtSunRadius > 0.0 ? uAtSunRadius : 0.00465;
  float muH = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  float delta = asin(clamp(mu, -1.0, 1.0)) - asin(muH);
  return clamp(0.5 + 0.5 * delta / a, 0.0, 1.0);
}

// 点 p から太陽への透過率（惑星に遮られた円盤の部分を除く）。eclVis は日食で見えている円盤の割合（at_eclipseVis）
vec3 at_sunTransmittanceE(vec3 p, vec3 sunDir, float eclVis) {
  float r = max(length(p), 1.0);
  float mu = dot(p, sunDir) / length(p);
  float vis = at_sunVisible(r, mu) * eclVis;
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
vec3 at_sunTransmittance(vec3 p, vec3 sunDir) {
  return at_sunTransmittanceE(p, sunDir, at_eclipseVis(p, sunDir));
}

// 多重散乱 Ψ_ms（高さの比 (r − 1)/(上端 − 1)・太陽の天頂角の余弦）
vec3 at_ms(float r, float muS) {
  vec2 x = clamp(vec2(0.5 * muS + 0.5, (r - 1.0) / (AT_TOP - 1.0)), 0.0, 1.0);
  return texture(uAtMs, (0.5 + x * ${f(MS_LUT_SIZE - 1)}) / ${f(MS_LUT_SIZE)}).rgb;
}

// 地表の水平面が受ける空の光（太陽の放射照度 1）
vec3 at_skyIrradiance(float muS) {
  float x = clamp(0.5 * muS + 0.5, 0.0, 1.0);
  return texture(uAtIrr, vec2((0.5 + x * ${f(IRR_LUT_W - 1)}) / ${f(AT_IRR_TEX_W)}, 0.5 / ${f(AT_IRR_TEX_H)})).rgb;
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
    // 日食の見え方は標本ごとに 1 回だけ（FXC は呼ぶ場所ごとに遮蔽天体のループを複製する。湖面のプログラムの切り分け 2026-12-19）
    float eclVis = at_eclipseVis(p, sunDir);
    vec3 tSun = at_sunTransmittanceE(p, sunDir, eclVis);
    vec3 scat = AT_BR * d.x + vec3(AT_BM_S * d.y);
    // 多重散乱は標本の点の日食の見え方で弱める（at_skyVis と同じ：遮蔽天体がなければ eclVis = 1）
    float msVis = max(eclVis, 0.003);
    sum += tView * (tSun * (AT_BR * d.x * pR + vec3(AT_BM_S * d.y * pM)) + at_ms(r, dot(p, sunDir) / r) * scat * msVis) * dt;
    od += ext;
  }
  trans = exp(-od);
  return sum;
}
`;
}
