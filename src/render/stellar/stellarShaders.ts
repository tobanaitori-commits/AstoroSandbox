/**
 * stellar-evolution の GLSL ES 3.00（THREE.GLSL3）。
 * 天球・殻（惑星状星雲・超新星の衝撃波）は supernova-lab の skyVertex / skyFragment / surfaceVertex / shellFragment、
 * 中心の光（コロナ・閃光・中性子星）は comet-showcase の billboardVertex / glowFragment を使う。
 *
 * 座標系・単位系：星が原点、公転面は xz 面（+y が北）、長さは AU。温度は K。
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 *
 * 出典・区分：
 *   - 星の色：黒体の色度（有効温度）[APPROXIMATION]。周縁減光は太陽の一次近似の係数を流用 [APPROXIMATION]
 *   - 可視光以外の帯域の明るさ：その帯域の光子エネルギーでのプランク比 B_ν(T)/B_ν(T☉) を圧縮したもの [ILLUSTRATIVE]
 *   - 対流セルの大きさ（巨星ほど少数の巨大なセル, Schwarzschild 1975）、明るさの圧縮、惑星の昼夜：演出 [ILLUSTRATIVE]
 */
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';

const OUTPUT = /* glsl */ `
uniform float uEncodeLdr;
uniform int uBand;
uniform float uBandTheta;
layout(location = 0) out highp vec4 fragColor;

vec4 stOutput(vec3 c) {
  c = max(c, vec3(0.0));
  if (uBand != 0) c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, 1.0);
}

// 観測波長での明るさの係数（可視光では 1）。T☉ に対するプランク比を圧縮（表示用）
float stBandGain(float T) {
  if (uBand == 0) return 1.0;
  float r = p1PlanckRatio(uBandTheta, T, 5772.0);
  return clamp(pow(r, 0.3), 0.02, 12.0);
}
`;

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
${OUTPUT}
`;

/** 星の表面。uCellScale：対流セルの細かさ（巨星ほど小さい値 = 大きなセル）、uSpin：自転の位相 */
export const starFragment = /* glsl */ `
${HEADER}
uniform float uTempK;
uniform float uIntensity;
uniform float uCellScale;
uniform float uContrast;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  float mu = clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  float limb = 1.0 - 0.6 * (1.0 - mu);
  vec3 q = normalize(vObj);
  float cells = p1Fbm(q * uCellScale + vec3(0.0, uTime * 0.02, 0.0), 5);
  float big = p1FbmRot(q * uCellScale * 0.35 + vec3(1.7, 0.4, uTime * 0.01), 3);
  float pattern = 1.0 + uContrast * ((cells - 0.5) * 1.4 + (big - 0.5) * 0.8);
  // 暗い部分ほど温度が低い（色も赤くする）
  float T = uTempK * (1.0 + 0.06 * (pattern - 1.0));
  vec3 c = p1BlackbodyChroma(T) * uIntensity * limb * max(pattern, 0.1) * stBandGain(T);
  fragColor = stOutput(c);
}
`;

/** 惑星：星の方向（原点）から照らす。uLight：明るさ、uStarColor：星の色 */
export const planetVertex = /* glsl */ `
out vec3 vObj;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vObj = position;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const planetFragment = /* glsl */ `
${HEADER}
uniform vec3 uAlbedo;
uniform vec3 uStarColor;
uniform float uLight;
uniform float uBands;
uniform float uGlowHeat;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 l = normalize(-vWorld);
  float lambert = max(dot(n, l), 0.0);
  vec3 q = normalize(vObj);
  float tex = p1Fbm(q * 3.1 + 0.37, 4);
  // ガス惑星は縞、岩石惑星はまだら
  float pattern = uBands > 0.5 ? 0.75 + 0.5 * sin(q.y * 18.0 + tex * 3.0) * 0.5 : 0.7 + 0.6 * tex;
  vec3 c = uAlbedo * pattern * uStarColor * uLight * (lambert + 0.015);
  // 星に近づき熱せられた夜側のほのかな赤熱（表示用）
  c += vec3(1.0, 0.35, 0.1) * uGlowHeat * (0.4 + 0.6 * tex);
  fragColor = stOutput(c);
}
`;

/** 公転軌道の線（LineLoop）。uColor・uIntensity */
export const orbitVertex = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

export const orbitFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform float uEncodeLdr;
uniform vec3 uColor;
uniform float uIntensity;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec3 c = uColor * uIntensity;
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

/** 惑星の位置を示す細い輪（billboardVertex と組み合わせる。どのスケールでも見つけられるように） */
export const markerFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform float uEncodeLdr;
uniform vec3 uColor;
uniform float uIntensity;
in vec2 vUv;
layout(location = 0) out highp vec4 fragColor;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float x = (r - 0.7) / 0.07;
  vec3 c = uColor * uIntensity * exp(-x * x);
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

/** BH の残骸：中心は暗く、光子リングの位置に細い光の輪（billboardVertex と組み合わせる）[ILLUSTRATIVE] */
export const blackHoleFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform float uEncodeLdr;
uniform float uIntensity;
in vec2 vUv;
layout(location = 0) out highp vec4 fragColor;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float x = (r - 0.35) / 0.035;
  float halo = exp(-x * x) + 0.25 * exp(-max(r - 0.35, 0.0) * 9.0) * step(0.35, r);
  vec3 c = vec3(1.0, 0.78, 0.55) * uIntensity * halo;
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;
