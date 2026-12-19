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

import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_PLANET_MAPS } from '../rocky/planetMapTexture';
import { GLSL_EARTH } from '../rocky/earthTexture';
import { GLSL_MOON } from '../rocky/moonTexture';
import { RING_TAU } from '../compact/compactShaders';
import { GLSL_ICE_GIANT } from '../compact/iceGiantGlsl';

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
// uShape：半径の比（x・y = 自転軸・z）。法線は楕円体の勾配 p / s²（modelMatrix の拡大縮小 r·s を打ち消す）
uniform vec3 uShape;
// ロッシュ・ローブの形（ADR 0076、あふれた恒星）：x = 1 で使う、y = μ = M_d/(M_d+M_a)、z = L1 の x（重心が原点）、w = あふれる側の中心から L1 まで。
// 長さの単位は連星の間隔 a（メッシュの拡大縮小が a）。uRocheX：受け取る側 → あふれる側、uRocheZ：公転の角運動量（どちらもワールドの単位ベクトル）
uniform vec4 uRoche;
uniform vec3 uRocheX;
uniform vec3 uRocheZ;
out vec3 vNormal;
out vec3 vView;
out vec3 vObj;
float sbRochePhi(vec3 p, float mu) {
  float ra = length(p - vec3(-mu, 0.0, 0.0));
  float rd = length(p - vec3(1.0 - mu, 0.0, 0.0));
  return -(1.0 - mu) / ra - mu / rd - 0.5 * dot(p.xy, p.xy);
}
void main() {
  vec3 objPos = position;
  vec3 objNormal = position / (uShape * uShape);
  if (uRoche.x > 0.5) {
    // 中心からの向き n で、Φ が L1 の Φ になる距離を二分法で（rocheLobe.ts の lobeRadiusToward と同じ手順）
    float mu = uRoche.y;
    vec3 ey = cross(uRocheZ, uRocheX);
    vec3 n = normalize(position);
    vec3 nr = vec3(dot(n, uRocheX), dot(n, ey), dot(n, uRocheZ));
    vec3 c = vec3(1.0 - mu, 0.0, 0.0);
    float phiL = sbRochePhi(vec3(uRoche.z, 0.0, 0.0), mu);
    float lo = 0.0;
    float hi = uRoche.w;
    if (sbRochePhi(c + hi * nr, mu) > phiL) {
      for (int i = 0; i < 24; i++) {
        float m = 0.5 * (lo + hi);
        if (sbRochePhi(c + m * nr, mu) < phiL) lo = m; else hi = m;
      }
    } else lo = hi;
    float sR = 0.5 * (lo + hi);
    vec3 P = c + sR * nr;
    vec3 A = P - vec3(-mu, 0.0, 0.0);
    vec3 D = P - c;
    vec3 g = (1.0 - mu) * A / pow(dot(A, A), 1.5) + mu * D / pow(dot(D, D), 1.5) - vec3(P.xy, 0.0);
    vec3 gw = g.x * uRocheX + g.y * ey + g.z * uRocheZ;
    objPos = n * sR;
    objNormal = length(gw) > 1e-6 ? gw : n;
  }
  vec4 wp = modelMatrix * vec4(objPos, 1.0);
  vObj = objPos;
  vNormal = normalize(mat3(modelMatrix) * objNormal);
  vView = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * uKind：0 = 光る天体、1 = 惑星（照らされる）、2 = BH の地平面。
 * 惑星の模様（ADR 0063、bodyLooks.ts の BODY_LOOK）：体固定の向き q = vObj（+y が北極、経度 0 が +z、東が +x。メッシュの回転が傾きと自転）。
 * 材料は地上の空・近接描画と同じ（火星・木星の地図、土星の縞、氷惑星の模様、地球と月の画像、衛星の見た目のつまみ）。
 * 明るさの表示は今までと同じ平方根の圧縮（照らす光の L/d² の平方根、上限 4）[ILLUSTRATIVE]。
 * アルベドは uAlbGain 倍（暗い天体も模様が見えるように、平均の輝度 0.6 に (0.6/p)^0.6 で寄せる）[ILLUSTRATIVE]
 */
export const bodyFragment = /* glsl */ `
${HEADER}
${GLSL_P1_COMMON}
${GLSL_PLANET_MAPS}
${GLSL_EARTH}
${GLSL_MOON}
${RING_TAU}
${GLSL_ICE_GIANT}
uniform int uKind;
uniform float uTime;
uniform vec3 uColor;
uniform vec4 uStarParams;
uniform vec3 uLightDir[${MAX_LIGHTS}];
uniform vec3 uLightColor[${MAX_LIGHTS}];
uniform int uLookMode;
uniform float uAlbGain;
uniform vec3 uSeed;
uniform vec3 uLookBright;
uniform vec3 uLookDark;
uniform vec4 uLookP;
uniform vec4 uLookQ;
uniform vec3 uLookLine;
uniform vec3 uLookCap;
// 目立つ 1 か所の模様：xyz 体固定の向き、w 半径の cos（0 でなし）
uniform vec4 uSpot;
uniform vec3 uSpotColor;
// 環の影（土星等）：1 で環がある。uToBody はワールドの向き → 体固定
uniform float uRingOn;
uniform vec4 uRingParams;
uniform mat3 uToBody;
uniform float uCubePass;
uniform vec3 uShape;
in vec3 vNormal;
in vec3 vView;
in vec3 vObj;

// 衛星・準惑星・小惑星の地表（rockyShaders の lookAlbedo と同じ並べ方。クレーターの起伏の代わりに明るさのむら）
vec3 sbLookAlbedo(vec3 q) {
  if (uLookQ.w > 0.5) {
    return mix(uLookBright, uLookDark, smoothstep(0.1, 0.7, q.y)) * (0.98 + 0.04 * p1FbmRot(vec3(q.x, q.y * 8.0, q.z) * 1.5 + uSeed, 3));
  }
  float thr = 0.62 - 0.24 * uLookP.x;
  float darkM = uLookP.x > 0.0 ? smoothstep(thr - 0.03, thr + 0.03, p1FbmRot(q * 0.6 + uSeed, 5)) : 0.0;
  vec3 a = mix(uLookBright, uLookDark, darkM) * (0.9 + 0.2 * p1FbmRot(q * 3.0 + uSeed, 3));
  if (uLookP.y > 0.0) {
    // クレーター：丸い暗い底と明るい縁（大きさの違う 2 つの尺度）[ILLUSTRATIVE]
    float c1 = p1FbmRot(q * 5.0 + uSeed.zxy, 3);
    float c2 = p1FbmRot(q * 11.0 + uSeed.yzx, 2);
    a *= 1.0 - uLookP.y * (0.22 * smoothstep(0.58, 0.66, c1) + 0.12 * smoothstep(0.6, 0.68, c2) - 0.1 * smoothstep(0.52, 0.56, c1) * (1.0 - smoothstep(0.56, 0.6, c1)));
  }
  if (uLookP.w > 0.0) {
    float l1 = 1.0 - abs(2.0 * p1FbmRot(q * 2.2 + uSeed.yzx, 4) - 1.0);
    float l2 = 1.0 - abs(2.0 * p1FbmRot(q * 5.0 + uSeed.zxy, 3) - 1.0);
    float line = max(smoothstep(0.955, 0.985, l1), 0.6 * smoothstep(0.965, 0.99, l2));
    a = mix(a, uLookLine, uLookP.w * line);
  }
  if (uLookQ.x > 0.0) {
    float v = p1FbmRot(q * 4.0 + uSeed.zyx, 4);
    a = mix(a, uLookDark * 1.2, uLookQ.x * 0.6 * smoothstep(0.64, 0.68, v));
    a = mix(a, vec3(0.05, 0.035, 0.025), uLookQ.x * smoothstep(0.7, 0.73, v));
  }
  if (uLookQ.y > 0.0) {
    float k = smoothstep(-0.15, 0.25, q.x + 0.15 * (p1FbmRot(q * 3.0 + uSeed, 3) - 0.5));
    a = mix(a, uLookDark, uLookQ.y * k * (1.0 - smoothstep(0.75, 0.9, abs(q.y))));
  }
  if (uLookQ.z != 0.0) {
    float edge = 0.72 + 0.08 * (p1FbmRot(q * 2.0 + uSeed, 3) - 0.5);
    float north = smoothstep(edge, edge + 0.05, q.y);
    float south = smoothstep(edge, edge + 0.05, -q.y);
    float cap = uLookQ.z > 1.5 ? max(north, south) : uLookQ.z > 0.0 ? north : south;
    a = mix(a, uLookCap, cap);
  }
  a += uLookBright * 0.5 * uLookP.z * smoothstep(0.7, 0.75, p1FbmRot(q * 7.0 + uSeed.yxz, 3));
  return a;
}

vec3 sbAlbedo(vec3 q) {
  vec3 a = uColor;
  if (uLookMode == 2) { if (uPlanetMapsOn.x > 0.5) a = pmMars(q, -1.0); }
  else if (uLookMode == 3) { if (uPlanetMapsOn.y > 0.5) a = pmJupiter(q, -1.0); }
  else if (uLookMode == 4) a = pmSaturn(q.y) * (0.97 + 0.06 * p1Noise(vec3(q.y * 180.0, 0.3, 0.7)));
  else if (uLookMode == 5) a = iceGiantAlbedo(q, 3.0);
  else if (uLookMode == 6) a = iceGiantAlbedo(q, 4.0);
  else if (uLookMode == 7) {
    // 地球：Blue Marble と雲の模様＋宇宙から見た大気込みの海の青（近接描画と違い大気パスがないためここで補う）[ILLUSTRATIVE]
    if (uEarthOn > 0.5) {
      vec4 es = earthSample(q);
      vec3 landCol = es.rgb * 1.05 + vec3(0.015, 0.035, 0.075);
      vec3 oceanCol = vec3(0.032, 0.11, 0.28);
      a = mix(landCol, oceanCol, es.a);
    }
    vec3 wq = q + 0.35 * (vec3(p1FbmRot(q * 1.1 + 7.3, 3), p1FbmRot(q * 1.1 + 2.9, 3), p1FbmRot(q * 1.1 + 5.1, 3)) - 0.5);
    float cl = smoothstep(0.50, 0.69, p1FbmRot(vec3(wq.x, wq.y * 1.8, wq.z) * 1.2 + vec3(3.1, 1.7, 0.4), 5));
    a = mix(a, vec3(0.82, 0.85, 0.90), cl);
  } else if (uLookMode == 8) {
    if (uMoonOn > 0.5) a = vec3(moonSample(q, -1.0).x) * vec3(1.03, 1.0, 0.95);
  } else if (uLookMode == 9) a = sbLookAlbedo(q);
  else if (uLookMode == 10) {
    // 厚い雲の球（金星型）：淡い黄白色に、赤道に沿う Y 字の筋（紫外線で見える模様を可視光でごく淡く）[ILLUSTRATIVE]
    float f = p1FbmRot(vec3(q.x * 2.0, q.y * 6.0, q.z * 2.0) + uSeed, 4);
    a = uColor * (0.93 + 0.12 * f);
  } else if (uLookMode == 11) {
    float f = p1FbmRot(vec3(q.x * 2.5, q.y * 10.0, q.z * 2.5) + uSeed, 4);
    a = uColor * (0.82 + 0.18 * sin(q.y * 16.0 + 3.0 * f) + 0.08 * f);
  }
  if (uSpot.w > 0.0) {
    float d = dot(q, uSpot.xyz) + 0.04 * (p1FbmRot(q * 3.0 + uSeed.zxy, 3) - 0.5);
    a = mix(a, uSpotColor, smoothstep(uSpot.w - 0.01, uSpot.w + 0.01, d));
  }
  return a;
}

void main() {
  vec3 n = normalize(vNormal);
  float mu = clamp(dot(n, normalize(vView)), 0.0, 1.0);
  vec3 c;
  if (uKind == 0) {
    vec3 q = normalize(vObj);
    float T0 = max(uStarParams.x, 300.0);
    float cellScale = max(uStarParams.y, 0.5);
    float contrast = uStarParams.z;
    float intensity = uStarParams.w;
    float u1 = mix(0.45, 0.72, clamp((5500.0 - T0) / 2800.0, 0.0, 1.0));
    float limb = max(1.0 - u1 * (1.0 - mu) - 0.18 * (1.0 - mu) * (1.0 - mu), 0.12);
    vec3 drift = vec3(0.0, uTime * 0.08, uTime * 0.05);
    float cells = p1FbmRot(q * cellScale + drift, 4);
    float big = p1FbmRot(q * cellScale * 0.42 + vec3(1.7, 0.4, 2.3) - drift * 0.6, 3);
    float pattern = 1.0 + contrast * ((cells - 0.5) * 1.45 + (big - 0.5) * 0.85);
    float T = T0 * clamp(1.0 + 0.14 * (pattern - 1.0), 0.72, 1.32);
    c = p1BlackbodyChroma(T) * intensity * limb * max(pattern, 0.18);
  } else if (uKind == 1) {
    vec3 q = normalize(vObj);
    vec3 a = sbAlbedo(q) * uAlbGain;
    vec3 lit = vec3(0.015);
    for (int k = 0; k < ${MAX_LIGHTS}; k++) {
      float l = max(dot(n, uLightDir[k]), 0.0);
      // 環の影（いちばん明るい光だけ）：環の面 y = 0 まで光の向きに進んだ所の光学的厚さ
      if (k == 0 && uRingOn > 0.5 && l > 0.0) {
        vec3 S = uToBody * uLightDir[0];
        vec3 p = vObj * uShape;
        if (abs(S.y) > 1e-3) {
          float sR = -p.y / S.y;
          if (sR > 0.0) l *= exp(-ringTauScaled(length(p.xz + sR * S.xz), -0.02, uRingParams) / abs(S.y));
        }
      }
      lit += uLightColor[k] * l;
    }
    c = a * lit;
    if (uLookMode == 7) {
      float limb = pow(1.0 - mu, 2.5);
      vec3 atmoLit = vec3(0.0);
      for (int k = 0; k < ${MAX_LIGHTS}; k++) {
        float mu0 = dot(n, uLightDir[k]);
        atmoLit += uLightColor[k] * smoothstep(-0.18, 0.35, mu0);
      }
      c += vec3(0.14, 0.36, 0.85) * (0.06 + 0.38 * limb) * atmoLit;
    }
  } else {
    c = vec3(0.0);
  }
  fragColor = sbOutput(c, uCubePass > 0.5 ? 0.0 : 1.0);
}
`;

/** 惑星の環の面（y = 0、半径は赤道半径の単位）の頂点。vObj は uRingParams で伸縮した環の面の座標 */
export const planetRingVertex = /* glsl */ `
uniform vec4 uRingParams;
out vec3 vObj;
out vec3 vView;
void main() {
  float rLen = max(length(position.xz), 1e-5);
  float u = clamp((rLen - 0.5) * 2.0, 0.0, 1.0);
  float r = mix(max(1.0, uRingParams.x - 0.02), uRingParams.y + 0.02, u);
  vec3 pos = vec3(position.x * (r / rLen), position.y, position.z * (r / rLen));
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vObj = pos;
  vView = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * 惑星の環（ADR 0063 + 一般化パラメータ）：光学的厚さは ringTauScaled。不透明度 1 − exp(−τ/|μ|)。
 */
export const planetRingFragment = /* glsl */ `
${HEADER}
${GLSL_P1_COMMON}
${RING_TAU}
uniform vec3 uLightDir0;
uniform vec3 uLightColor0;
uniform mat3 uToBody;
uniform float uOblate;
uniform float uAlbGain;
uniform vec4 uRingParams;
in vec3 vObj;
in vec3 vView;
float sbPlanetShadow(vec3 p, vec3 l, float b) {
  vec3 o = vec3(p.x, p.y / b, p.z);
  vec3 d = vec3(l.x, l.y / b, l.z);
  float A = dot(d, d);
  float B = dot(o, d);
  float disc = B * B - A * (dot(o, o) - 1.0);
  if (disc <= 0.0 || B > 0.0) return 1.0;
  return 1.0 - smoothstep(0.0, 0.012 * A, disc);
}
void main() {
  float r = length(vObj.xz);
  float tau = ringTauScaled(r, fwidth(r), uRingParams);
  if (tau <= 0.0) discard;
  vec3 d = normalize(uToBody * vView);
  vec3 S = normalize(uToBody * uLightDir0);
  float mu = max(abs(d.y), 0.02);
  float mu0 = max(abs(S.y), 0.02);
  float alpha = clamp(1.0 - exp(-tau / max(mu, 0.08)), 0.0, 0.97);
  bool litSide = d.y * S.y > 0.0;
  float k = litSide ? (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0))) * mu0 / (mu + mu0) : tau * exp(-tau / mu) * 0.6;
  // 環の種類ごとの粒の反射率と塵の前方散乱（ADR 0095）：土星型の同じ向きの値との比を掛ける（土星型は 1）
  float cosTh = dot(d, S);
  float rel = ringKindOf(uRingParams) == 0 ? 1.0 : ringAlbedoPhase(tau, cosTh, uRingParams) / ringAlbedoPhase(tau, cosTh, vec4(uRingParams.xyz, ringIceOf(uRingParams)));
  vec3 tint = ringTint(r, uRingParams);
  vec3 c = tint * 1.6 * k * rel * uAlbGain * sbPlanetShadow(vObj, S, uOblate) * uLightColor0 + tint * 0.01 * ringAmbientScale(uRingParams);
  fragColor = sbOutput(c, alpha);
}
`;

/**
 * 探査機・人工衛星の絵（ADR 0063、bodyLooks.ts の PROBE_SHAPE）：画面に向けた小さな図。本物の形の特徴（アンテナ・パネル・鏡）を
 * 描き分ける [ILLUSTRATIVE]。uLight は照らす光の明るさ（表示の尺度）
 */
export const probeFragment = /* glsl */ `
${HEADER}
uniform int uProbeShape;
uniform vec3 uLight;
in vec2 vUv;
vec3 gCol;
float gA;
void paint(float d, vec3 col) {
  float w = max(fwidth(d), 1e-4);
  float a = clamp(0.5 - d / w, 0.0, 1.0);
  gCol = mix(gCol, col, a);
  gA = max(gA, a);
}
float sdBox(vec2 p, vec2 c, vec2 h) {
  vec2 q = abs(p - c) - h;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
float sdCircle(vec2 p, vec2 c, float r) { return length(p - c) - r; }
float sdSeg(vec2 p, vec2 a, vec2 b, float w) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - w;
}
float sdHex(vec2 p, vec2 c, float r) {
  vec2 q = abs(p - c);
  return max(q.x * 0.866025 + q.y * 0.5, q.y) - r;
}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
const vec3 PANEL = vec3(0.07, 0.11, 0.32);
const vec3 GOLD = vec3(0.85, 0.58, 0.16);
const vec3 WHITE = vec3(0.86, 0.86, 0.82);
const vec3 SILVER = vec3(0.6, 0.6, 0.63);
void panel(vec2 p, vec2 c, vec2 h) {
  float d = sdBox(p, c, h);
  vec2 g = fract((p - c) / max(h, vec2(1e-3)) * 2.5);
  float grid = step(0.12, g.x) * step(0.12, g.y);
  paint(d, PANEL * (0.65 + 0.5 * grid));
}
void main() {
  vec2 p = vUv;
  gCol = vec3(0.0);
  gA = 0.0;
  if (uProbeShape == 0) {
    // 大きなアンテナ・本体・磁力計と原子力電池の腕
    paint(sdSeg(p, vec2(0.15, -0.3), vec2(0.95, -0.62), 0.025), SILVER);
    paint(sdSeg(p, vec2(-0.15, -0.3), vec2(-0.75, -0.55), 0.04), SILVER * 0.8);
    paint(sdBox(p, vec2(0.0, -0.3), vec2(0.2, 0.12)), GOLD);
    paint(sdCircle(p, vec2(0.0, 0.18), 0.48), WHITE);
    paint(sdCircle(p, vec2(0.0, 0.18), 0.08), SILVER);
  } else if (uProbeShape == 2) {
    for (int i = 0; i < 3; i++) {
      vec2 q = rot(p, -float(i) * 2.0943951 - 1.5708);
      panel(q, vec2(0.55, 0.0), vec2(0.4, 0.11));
    }
    paint(sdCircle(p, vec2(0.0), 0.17), GOLD);
    paint(sdCircle(p, vec2(0.0), 0.08), WHITE);
  } else if (uProbeShape == 3) {
    paint(sdBox(p, vec2(0.0), vec2(0.92, 0.035)), SILVER);
    for (int i = 0; i < 4; i++) {
      float x = (float(i) < 2.0 ? -1.0 : 1.0) * (0.5 + 0.25 * mod(float(i), 2.0));
      panel(p, vec2(x, 0.0), vec2(0.09, 0.42));
    }
    paint(sdBox(p, vec2(0.0, 0.0), vec2(0.07, 0.32)), WHITE);
    paint(sdBox(p, vec2(0.0, 0.12), vec2(0.2, 0.06)), WHITE);
  } else if (uProbeShape == 4) {
    panel(p, vec2(-0.42, 0.05), vec2(0.17, 0.3));
    panel(p, vec2(0.42, 0.05), vec2(0.17, 0.3));
    paint(sdBox(p, vec2(0.0, 0.0), vec2(0.16, 0.5)), SILVER);
    paint(sdBox(p, vec2(0.0, 0.47), vec2(0.15, 0.04)), SILVER * 0.6);
  } else if (uProbeShape == 5) {
    float diamond = abs(p.x) / 0.95 + abs(p.y + 0.2) / 0.4 - 1.0;
    paint(diamond * 0.4, vec3(0.62, 0.52, 0.68));
    paint(sdHex(p, vec2(0.0, 0.25), 0.34), GOLD * 1.1);
    paint(sdHex(p, vec2(0.0, 0.25), 0.05), vec3(0.2));
  } else if (uProbeShape == 6) {
    paint(sdBox(p, vec2(0.0, -0.05), vec2(0.13, 0.28)), GOLD);
    panel(p, vec2(-0.28, -0.15), vec2(0.12, 0.06));
    panel(p, vec2(0.28, -0.15), vec2(0.12, 0.06));
    paint(sdBox(p, vec2(0.0, 0.36), vec2(0.42, 0.06)) - 0.03, WHITE);
  } else if (uProbeShape == 7) {
    panel(p, vec2(-0.68, 0.22), vec2(0.26, 0.12));
    panel(p, vec2(0.68, 0.22), vec2(0.26, 0.12));
    paint(sdBox(p, vec2(0.0, 0.22), vec2(0.42, 0.08)), WHITE);
    paint(sdBox(p, vec2(0.0, -0.15), vec2(0.09, 0.32)), WHITE);
  } else if (uProbeShape == 8) {
    panel(p, vec2(0.62, 0.0), vec2(0.38, 0.13));
    paint(sdBox(p, vec2(0.0), vec2(0.21, 0.21)), GOLD);
    paint(sdCircle(p, vec2(-0.32, 0.3), 0.16), WHITE);
  } else {
    // 箱と 2 枚のパネル
    panel(p, vec2(-0.6, 0.0), vec2(0.38, 0.13));
    panel(p, vec2(0.6, 0.0), vec2(0.38, 0.13));
    paint(sdBox(p, vec2(0.0), vec2(0.19, 0.19)), GOLD);
    paint(sdCircle(p, vec2(0.0, 0.26), 0.1), WHITE);
  }
  if (gA <= 0.01) discard;
  fragColor = sbOutput(gCol * uLight, gA);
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

/**
 * 質量移動のガス（ADR 0076）：ワールドの大きさ aSize（描画の長さ）のぼかした点。画面で 2 画素より小さいときは 2 画素にして面積の比で暗くする
 * （遠くでも硬い点に見えないように）。色は粒子ごと（温度の色）[ILLUSTRATIVE]
 */
export const gasVertex = /* glsl */ `
in vec3 aColor;
in float aSize;
in float aWeight;
uniform float uPixelAngle;
out vec3 vColor;
out float vAtten;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float px = aSize / (max(-mv.z, 1e-9) * uPixelAngle);
  float ps = clamp(px, 2.0, 128.0);
  vAtten = min(1.0, (px / ps) * (px / ps)) * aWeight;
  vColor = aColor;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = ps;
}
`;

export const gasFragment = /* glsl */ `
${HEADER}
uniform float uIntensity;
in vec3 vColor;
in float vAtten;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 >= 1.0) discard;
  float a = exp(-4.0 * r2) - exp(-4.0);
  fragColor = sbOutput(vColor * uIntensity * vAtten * a, 1.0);
}
`;

/**
 * 質量移動の降着円盤（ADR 0076 追記 3）：軌道面の平らな面。メッシュの局所座標は回る座標系（x：受け取る側 → あふれる側、z：角運動量）で、
 * 長さの単位は連星の間隔 a。vP は受け取る側が原点の位置 [a]
 */
export const transferDiskVertex = /* glsl */ `
uniform float uExtent;
out vec2 vP;
void main() {
  vP = position.xy * uExtent;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 0.0, 1.0);
}
`;

/**
 * 色の温度は薄い円盤の T ∝ r^(−3/4)（Shakura & Sunyaev 1973）。外縁の温度 uTOut は目安。明るさは T^1.5 で圧縮 [ILLUSTRATIVE]。
 * 模様は差動回転：(r, θ − (ω(r) − 1) τ) の雑音（回る座標系の角から、ケプラーの角速度 ω = √((1−μ)/r³) と軸の回転 1 の差だけずらす）。
 * ずれが溜まって縞が細かくなりすぎないよう、半周期ずらした 2 つの模様を三角の重みで混ぜる（flow map の手法）。
 * ホットスポット：流れが外縁に当たる向き uHotspot に明るい所と、回る向きへ伸びる尾
 */
export const transferDiskFragment = /* glsl */ `
${HEADER}
${GLSL_P1_COMMON}
uniform float uRIn;
uniform float uROut;
uniform float uMu;
uniform float uTau;
uniform float uFill;
uniform float uHotspot;
uniform float uTOut;
uniform float uHotT;
uniform float uBright;
in vec2 vP;
float sbDiskPattern(float r, float th, float tau) {
  float w = sqrt((1.0 - uMu) / (r * r * r)) - 1.0;
  float a = th - w * tau;
  vec3 q = vec3(cos(a) * r * 3.0, sin(a) * r * 3.0, r * 7.0);
  return p1FbmRot(q, 4);
}
void main() {
  float r = length(vP);
  float soft = 0.06 * uROut;
  if (r > uROut + soft || r < uRIn * 0.7) discard;
  float edge = smoothstep(uROut + soft, uROut - soft, r) * smoothstep(uRIn * 0.7, uRIn * 1.3, r);
  float th = atan(vP.y, vP.x);
  // 2 つの位相の模様（周期 2π）
  float L = 6.2831853;
  float t1 = mod(uTau, L);
  float t2 = mod(uTau + 0.5 * L, L);
  float m = abs(t1 / L * 2.0 - 1.0);
  float pat = mix(sbDiskPattern(r, th, t1), sbDiskPattern(r, th, t2), 1.0 - m);
  float T = uTOut * pow(max(r, 1e-4) / uROut, -0.75);
  float I = uBright * pow(T / uTOut, 1.5);
  I *= 0.55 + 0.9 * pat;
  vec3 c = p1BlackbodyChroma(min(T, 60000.0)) * I;
  // ホットスポット（外縁の近く、回る向き = +θ に伸びる尾）
  float dth = th - uHotspot;
  dth = atan(sin(dth), cos(dth));
  float tail = dth > 0.0 ? exp(-dth / 0.6) : exp(dth / 0.08);
  float hs = tail * exp(-pow((r - uROut * 0.97) / (0.08 * uROut), 2.0));
  c += p1BlackbodyChroma(uHotT) * hs * uBright * 2.5;
  fragColor = sbOutput(c * edge * uFill, 1.0);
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

/** 恒星進化の外層放出（AGB スーパーウィンドの塵・惑星状星雲のフィラメント）[ILLUSTRATIVE] */
export const evoEjectaVertex = /* glsl */ `
uniform float uTime;
uniform float uMode;
uniform float uSeed;
out vec3 vDir;
out vec3 vNormal;
out vec3 vView;
void main() {
  vec3 n = normalize(position);
  float disp;
  if (uMode < 0.5) {
    // 非球形の不規則な塵・ガスの塊（完全な球殻にしない）
    disp = 1.0
      + 0.22 * sin(n.x * 3.1 + uSeed) * cos(n.y * 2.7 - uSeed * 0.7)
      + 0.16 * sin(n.z * 4.3 + uTime * 0.16 + uSeed * 1.9)
      + 0.10 * cos((n.x - n.z) * 5.2 - uTime * 0.11);
  } else {
    // 惑星状星雲：赤道リング＋ゆるやかな双極ローブ
    float eq = exp(-pow(n.y / 0.42, 2.0));
    float polar = smoothstep(0.35, 0.95, abs(n.y));
    disp = 0.88 + 0.14 * eq + 0.26 * polar + 0.08 * sin(n.x * 4.0 + uSeed) * cos(n.z * 3.7 - uSeed);
  }
  vec4 wp = modelMatrix * vec4(n * disp, 1.0);
  vDir = n;
  vNormal = normalize(mat3(modelMatrix) * n);
  vView = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const evoEjectaFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uEncodeLdr;
uniform int uBand;
uniform float uCubePass;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uTime;
uniform float uMode;
uniform float uSeed;
layout(location = 0) out highp vec4 fragColor;
in vec3 vDir;
in vec3 vNormal;
in vec3 vView;

void main() {
  vec3 n = normalize(vNormal);
  float mu = abs(dot(n, normalize(vView)));
  float mu2 = mu * mu;
  vec3 q = normalize(vDir);
  float edgeFade = 1.0;
  float density = 0.0;
  if (uMode < 0.5) {
    vec3 sp = q * 2.4 + vec3(uSeed, uTime * 0.05, -uSeed * 0.6);
    float coarse = p1FbmRot(sp, 3);
    float fine = p1FbmRot(sp * 2.3 + vec3(coarse * 1.4, uTime * 0.08, 2.1), 3);
    float clump = smoothstep(0.36, 0.78, 0.65 * coarse + 0.35 * fine);
    density = clump * (0.35 + 0.65 * pow(coarse, 1.3));
    edgeFade = uCubePass > 0.5 ? smoothstep(0.02, 0.35, mu) : smoothstep(0.08 + 0.36 * coarse, 0.92, mu2);
  } else {
    vec3 np = q * 2.8 + vec3(uSeed * 0.7, uTime * 0.03, uSeed);
    float warp = p1FbmRot(np * 0.8, 3);
    float f1 = 1.0 - abs(2.0 * p1FbmRot(np + warp * 1.3, 4) - 1.0);
    float f2 = p1FbmRot(np * 2.1 - warp * 0.9, 3);
    float fil = smoothstep(0.26, 0.85, pow(clamp(f1, 0.0, 1.0), 1.55) * 0.75 + f2 * 0.45);
    float torus = 0.52 + 0.68 * exp(-pow(q.y / 0.45, 2.0));
    density = fil * torus;
    edgeFade = uCubePass > 0.5 ? smoothstep(0.02, 0.35, mu) : smoothstep(0.06 + 0.34 * warp, 0.88, mu2) * (0.55 + 0.45 * (1.0 - mu2));
  }
  vec3 c = max(uColor * uIntensity * edgeFade * density, vec3(0.0));
  if (uCubePass > 0.5) c *= 0.78;
  if (uBand != 0) c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;
