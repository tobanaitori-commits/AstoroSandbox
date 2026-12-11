/**
 * sandbox の GLSL ES 3.00（THREE.GLSL3）。ADR 0016 §2.7。
 *
 * 座標系：カメラが原点の浮動原点。遠くの天体は sandboxScene.ts で距離を対数的に縮め、同じ割合で半径も縮める（見かけの角度は保つ）。
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 *
 * 出典・区分：
 *   - 光る天体の色：有効温度の黒体色（blackbodyLinearRgb）[ESTABLISHED]。周縁減光 I(μ) = 1 − u(1 − μ)、u = 0.6（線形則）[APPROXIMATION]。
 *   - 惑星の明るさ：恒星ごとの L/d² の和（ランバート反射）。表示は平方根で圧縮 [ILLUSTRATIVE]。
 *   - BH：地平面の黒い球。背景の空の曲がりは nbody-lab の弱場レンズの重ね合わせ [APPROXIMATION]。
 *   - 時計・選択・軌跡・置く面の格子：表示の印 [ILLUSTRATIVE]。
 */

export const MAX_LIGHTS = 4;

const OUTPUT = /* glsl */ `
uniform float uEncodeLdr;
uniform int uBand;
layout(location = 0) out highp vec4 fragColor;
vec4 sbOutput(vec3 c, float a) {
  c = max(c, vec3(0.0));
  if (uBand != 0) c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}
`;

/** 各フラグメントシェーダーの頭（精度・出力 sbOutput）。cometLayer でも使う */
export const HEADER = /* glsl */ `
precision highp float;
precision highp int;
${OUTPUT}
`;

export const bodyVertex = /* glsl */ `
out vec3 vNormal;
out vec3 vView;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** uKind：0 = 光る天体、1 = 惑星（照らされる）、2 = BH の地平面 */
export const bodyFragment = /* glsl */ `
${HEADER}
uniform int uKind;
uniform vec3 uColor;
uniform vec3 uLightDir[${MAX_LIGHTS}];
uniform vec3 uLightColor[${MAX_LIGHTS}];
in vec3 vNormal;
in vec3 vView;
void main() {
  vec3 n = normalize(vNormal);
  float mu = clamp(dot(n, normalize(vView)), 0.0, 1.0);
  vec3 c;
  if (uKind == 0) {
    c = uColor * (1.0 - 0.6 * (1.0 - mu));
  } else if (uKind == 1) {
    vec3 lit = vec3(0.015);
    for (int k = 0; k < ${MAX_LIGHTS}; k++) lit += uLightColor[k] * max(dot(n, uLightDir[k]), 0.0);
    c = uColor * lit;
  } else {
    c = vec3(0.0);
  }
  fragColor = sbOutput(c, 1.0);
}
`;

/** 画面に向いた四角（中心 uCenter、画面上の半径 uSize はワールドの長さ） */
export const billboardVertex = /* glsl */ `
uniform vec3 uCenter;
uniform float uSize;
out vec2 vUv;
void main() {
  vUv = position.xy * 2.0;
  vec4 mv = viewMatrix * vec4(uCenter, 1.0);
  mv.xy += vUv * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

/** 光る天体のまわりの淡い光（小さく見えるときの目印）。uIntensity = 0 で消える */
export const glowFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
uniform float uIntensity;
in vec2 vUv;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  float edge = (1.0 - r2) * (1.0 - r2);
  float glow = exp(-r2 * 10.0) * 0.6 + 0.04 / (r2 * 14.0 + 0.1);
  fragColor = sbOutput(uColor * uIntensity * glow * edge, 1.0);
}
`;

/** 潮汐破壊の破片の点（ADR 0044 §4）。aHeat は BH に近いほど 1（戻ってきて熱くなった破片）[ILLUSTRATIVE] */
export const debrisVertex = /* glsl */ `
in float aHeat;
uniform float uSize;
out float vHeat;
void main() {
  vHeat = aHeat;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * (1.0 + aHeat);
}
`;

export const debrisFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uIntensity;
in float vHeat;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 >= 1.0) discard;
  float a = (1.0 - r2) * (1.0 - r2);
  fragColor = sbOutput(mix(uColor, uHot, vHeat) * uIntensity * (1.0 + 4.0 * vHeat) * a, 1.0);
}
`;

/** 輪の印（選んだ天体・時計・BH の位置）。uInner は内側の半径の割合 */
export const ringFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
uniform float uInner;
uniform float uFill;
in vec2 vUv;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float w = fwidth(r);
  float ring = smoothstep(uInner - w, uInner, r) * (1.0 - smoothstep(1.0 - w, 1.0, r));
  float a = max(ring, uFill * (1.0 - smoothstep(uInner - w, uInner, r)));
  if (a <= 0.01) discard;
  fragColor = sbOutput(uColor * a, a);
}
`;

/** ◆ のハンドル（選んだ天体をつかむ所、ADR 0017 §2.2）：縁取りと薄い塗り */
export const handleFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
in vec2 vUv;
void main() {
  float d = abs(vUv.x) + abs(vUv.y);
  if (d >= 1.0) discard;
  float w = fwidth(d);
  float edge = smoothstep(0.72 - w, 0.72, d) * (1.0 - smoothstep(1.0 - w, 1.0, d));
  float a = max(edge, 0.18);
  fragColor = sbOutput(uColor * a, a);
}
`;

export const lineVertex = /* glsl */ `
in float aFade;
out float vFade;
void main() {
  vFade = aFade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const lineFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
in float vFade;
void main() {
  fragColor = sbOutput(uColor * vFade, vFade);
}
`;
