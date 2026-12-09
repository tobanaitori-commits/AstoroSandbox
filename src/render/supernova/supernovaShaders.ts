/**
 * supernova-lab の GLSL ES 3.00（THREE.GLSL3）。
 * 中心のグロー（閃光・残骸点）は comet-showcase の billboardVertex / glowFragment を使う。
 *
 * 座標系・単位系（シーンごと）：観測者（地球）は +z の無限遠。
 *   sn1987a    ：星が原点、単位長 = 赤道リングの半径（0.65 ly）
 *   type_ia    ：白色矮星が (−1, 0, 0)、伴星が +x 側（表示単位）
 *   light_echo ：星が原点、単位長 1 ly、時間は年（c = 1）
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 *
 * 出典・区分（物理の式は src/core/retardedTime.ts と src/physics/supernova.ts）：
 *   - リングとダスト層の点灯：Δt = (r/c)(1 − cos θ) を画素ごとに評価（lightEchoRingDelay と同じ式）[ESTABLISHED]
 *   - 点灯後の減光、ダストの散乱（単散乱・1/r²）：簡略化 [APPROXIMATION]
 *   - 星・イジェクタ・衝撃波・ニュートリノの球殻・降着流の見た目と大きさ：演出 [ILLUSTRATIVE]
 */
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';

/** ニュートリノの球殻の数（11 事象＋バースト全体） */
export const NEUTRINO_SHELLS = 12;

const OUTPUT = /* glsl */ `
uniform float uEncodeLdr;
uniform int uBand;
layout(location = 0) out highp vec4 fragColor;

// gains：(Hα, 紫外線, X 線, 赤外線) での輝度の割合（演出）
vec4 snOutput(vec3 c, vec4 gains) {
  c = max(c, vec3(0.0));
  if (uBand != 0) {
    float g = uBand == 1 ? gains.x : uBand == 2 ? gains.y : uBand == 3 ? gains.z : gains.w;
    c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * g);
  }
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, 1.0);
}
`;

const PLAIN_HEADER = /* glsl */ `
precision highp float;
precision highp int;
${OUTPUT}
`;

const NOISE_HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
${OUTPUT}
`;

/** カメラに追従する天球（深度テストなし） */
export const skyVertex = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
}
`;

export const skyFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD}
${OUTPUT}
uniform float uPixelAngle;
uniform float uSkyGain;
in vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = max(p1Sky(d, uPixelAngle, uPixelAngle, 1.0, uBand, vec4(0.0)), vec3(0.0)) * uSkyGain;
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

export const surfaceVertex = /* glsl */ `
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

/** 星の表面（親星・白色矮星・赤色巨星）。uHeat は uHeatDir 側が衝撃で熱せられる度合い */
export const starFragment = /* glsl */ `
${NOISE_HEADER}
uniform float uTempK;
uniform float uIntensity;
uniform float uMottle;
uniform vec3 uHeatDir;
uniform float uHeat;
uniform vec4 uGains;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  float mu = clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  float limb = 1.0 - 0.55 * (1.0 - mu);
  float cells = p1Fbm(normalize(vObj) * 0.9 + vec3(0.0, uTime * 0.01, 0.0), 5);
  float hot = uHeat * smoothstep(-0.1, 1.0, dot(n, uHeatDir));
  vec3 c = p1BlackbodyChroma(uTempK) * uIntensity * limb * (1.0 + uMottle * (cells - 0.5));
  c += p1BlackbodyChroma(11000.0) * hot * (1.2 + 2.0 * (cells - 0.5));
  fragColor = snOutput(c, uGains);
}
`;

/** FBM の模様をもつ衝撃波の殻（縁ほど明るい） */
export const shellFragment = /* glsl */ `
${NOISE_HEADER}
uniform vec3 uColor;
uniform float uIntensity;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  float mu = clamp(abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld))), 0.0, 1.0);
  float rim = pow(1.0 - mu, 2.0) * smoothstep(0.0, 0.25, mu);
  vec3 q = normalize(vObj);
  float a = p1FbmRot(q * 2.3 + vec3(0.0, 0.0, uTime * 0.02), 5);
  float filament = pow(clamp(1.0 - abs(a - 0.5) * 6.0, 0.0, 1.0), 2.0);
  fragColor = snOutput(uColor * uIntensity * (rim * (0.5 + a) + 0.16 * filament), vec4(0.9, 0.9, 1.1, 0.8));
}
`;

/** 塊状のイジェクタ（InstancedMesh の四角形）。aDir：向き × 相対速度（0〜1） */
export const ejectaVertex = /* glsl */ `
uniform vec3 uCenter;
uniform float uRadius;
uniform float uClump;
in vec3 aDir;
in float aSeed;
out vec2 vUv;
out float vSeed;
void main() {
  vUv = position.xy * 2.0;
  vSeed = aSeed;
  vec4 mv = viewMatrix * vec4(uCenter + aDir * uRadius, 1.0);
  mv.xy += vUv * uClump * uRadius * (0.4 + 1.2 * aSeed);
  gl_Position = projectionMatrix * mv;
}
`;

export const ejectaFragment = /* glsl */ `
${NOISE_HEADER}
uniform float uTempK;
uniform float uIntensity;
in vec2 vUv;
in float vSeed;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  float heat = 0.7 + 0.6 * fract(vSeed * 7.31);
  vec3 c = p1BlackbodyChroma(clamp(uTempK * heat, 1500.0, 30000.0)) * uIntensity * (0.5 + vSeed);
  fragColor = snOutput(c * (1.0 - r2) * (1.0 - r2), vec4(1.0, 0.8, 0.7, 0.9));
}
`;

/**
 * ニュートリノの球殻（billboardVertex と組み合わせる）。uShells[i] = (半径, 明るさ)。
 * 薄い球殻を視線方向に積分した形 ∝ 厚さ × R / √(R² − b²)。ニュートリノ自体は見えない [ILLUSTRATIVE]。
 */
export const neutrinoFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec2 uShells[${NEUTRINO_SHELLS}];
uniform float uSize;
in vec2 vUv;
void main() {
  float b = length(vUv) * uSize;
  float v = 0.0;
  for (int i = 0; i < ${NEUTRINO_SHELLS}; i++) {
    float R = uShells[i].x;
    float w = uShells[i].y;
    if (w <= 0.0 || R <= 0.0) continue;
    float thick = 0.012 + 0.01 * R;
    float chord = thick * R / sqrt(max(R * R - b * b, thick * R));
    float inside = 1.0 - smoothstep(R - thick, R + thick, b);
    v += w * chord * inside * 2.2;
  }
  v *= 1.0 - smoothstep(0.85, 1.0, length(vUv));
  fragColor = snOutput(vec3(0.15, 0.85, 1.0) * v, vec4(0.5, 0.5, 0.5, 0.5));
}
`;

/** 星周リング：画素ごとの遅延 Δt = (r/c)(1 − cos θ) を過ぎた所から光る */
export const ringFragment = /* glsl */ `
${NOISE_HEADER}
uniform float uFlashDays;     // 衝撃波が表面に出てからの日数
uniform float uUnitDays;      // 単位長を光が進む日数
uniform float uIntensity;
uniform vec3 uColor;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  float delay = (length(vWorld) - vWorld.z) * uUnitDays;
  float s = uFlashDays - delay;
  float clump = p1Fbm(vWorld * 1.7 + vec3(0.31, 0.77, 0.13), 5);
  float lit = 0.0;
  if (s > 0.0) lit = smoothstep(0.0, 15.0, s) * (0.3 + 0.7 * exp(-s / 450.0)) + 0.8 * exp(-s / 25.0) * smoothstep(0.0, 4.0, s);
  // 光る前のガスの位置は薄く示す（実際には見えない）
  vec3 c = uColor * uIntensity * lit * (0.35 + 1.6 * clump * clump) + vec3(0.010, 0.012, 0.018);
  fragColor = snOutput(c, vec4(1.4, 1.2, 0.6, 0.7));
}
`;

/** 光エコーのダスト層（視線に垂直な薄い平面）。時間は年、長さは ly */
export const sheetFragment = /* glsl */ `
${NOISE_HEADER}
uniform float uTimeYr;
uniform float uPulseYr;
uniform float uRefDistance;
uniform float uHalfSize;
in vec3 vObj;
in vec3 vWorld;
in vec3 vNormal;
void main() {
  float rho = length(vWorld.xy);
  float r = max(sqrt(rho * rho + vWorld.z * vWorld.z), 1e-4);
  float s = uTimeYr - (r - vWorld.z);
  float pulse = smoothstep(-0.03, 0.03, s) * exp(-max(s, 0.0) / uPulseYr);
  float warp = p1Fbm(vec3(vWorld.xy * 0.045, vWorld.z * 0.11), 4);
  float dust = p1Fbm(vec3(vWorld.xy * 0.085 + warp * 0.5, vWorld.z * 0.17 + 0.3), 6);
  dust = smoothstep(0.34, 0.72, dust);
  float falloff = min(uRefDistance * uRefDistance / (r * r), 1.0);
  float edge = 1.0 - smoothstep(0.7, 1.0, max(abs(vWorld.x), abs(vWorld.y)) / uHalfSize);
  vec3 echo = vec3(0.55, 0.72, 1.0) * pulse * (0.15 + 1.9 * dust) * (0.25 + 1.5 * falloff);
  vec3 faint = vec3(0.012, 0.009, 0.007) * dust;
  fragColor = snOutput((echo + faint) * edge, vec4(0.8, 0.9, 0.4, 0.9));
}
`;

/** 光エコー実験室の小天体。aPos：位置、aLight：明るさ */
export const bodyVertex = /* glsl */ `
uniform float uSize;
in vec3 aPos;
in float aLight;
out vec2 vUv;
out float vLight;
void main() {
  vUv = position.xy * 2.0;
  vLight = aLight;
  vec4 mv = viewMatrix * vec4(aPos, 1.0);
  mv.xy += vUv * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

/** uGhost = 1：いまの実際の位置（観測者にはまだ見えない）を細い輪で示す */
export const bodyFragment = /* glsl */ `
${PLAIN_HEADER}
uniform float uGhost;
in vec2 vUv;
in float vLight;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float x = (r - 0.55) / 0.08;
  vec3 ghost = vec3(0.16, 0.18, 0.24) * exp(-x * x);
  vec3 body = (vec3(0.10, 0.10, 0.12) + vec3(1.0, 0.82, 0.5) * 2.4 * vLight) * exp(-r * r * 6.0);
  fragColor = snOutput(mix(body, ghost, uGhost), vec4(0.8));
}
`;

/**
 * Ia 型のガスの粒（InstancedMesh）。uStripMode = 0：伴星から白色矮星へ落ちる降着流と円盤、
 * 1：爆風が伴星からはぎ取るガス。aDir：[−1, 1]³ の乱数、aSeed：[0, 1)
 */
export const gasVertex = /* glsl */ `
uniform float uTime;
uniform float uStripMode;
uniform float uStrip;
uniform vec3 uDonor;
uniform vec3 uAccretor;
uniform float uSize;
in vec3 aDir;
in float aSeed;
out vec2 vUv;
out float vHeat;
void main() {
  vUv = position.xy * 2.0;
  vec3 p;
  float size = uSize;
  if (uStripMode < 0.5) {
    float s = fract(aSeed + uTime * 0.14);
    float reach = distance(uDonor, uAccretor) - 0.85;
    // 前半の粒は流れ、残りは円盤
    bool disk = aDir.x > 0.2;
    float radius = disk ? 0.28 + 0.4 * aSeed : mix(reach, 0.45, pow(s, 0.7));
    float angle = disk ? aSeed * 6.2831853 * 13.0 + uTime * 1.1 / (radius * sqrt(radius)) : 4.2 * s * s;
    float spread = disk ? 0.04 : 0.05 + 0.10 * s;
    p = uAccretor + vec3(cos(angle) * radius, 0.0, sin(angle) * radius) + vec3(aDir.y, aDir.z * 0.5, aDir.y * aDir.z) * spread;
    vHeat = disk ? 1.0 : s;
  } else {
    vec3 out1 = normalize(vec3(1.0, 0.75 * aDir.y, 0.75 * aDir.z));
    p = uDonor + out1 * (0.8 + uStrip * 5.0 * (0.15 + aSeed)) + 0.25 * aDir * uStrip;
    size *= 1.0 + 2.5 * uStrip;
    vHeat = 1.0 - aSeed;
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += vUv * size;
  gl_Position = projectionMatrix * mv;
}
`;

export const gasFragment = /* glsl */ `
${PLAIN_HEADER}
uniform float uIntensity;
in vec2 vUv;
in float vHeat;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  vec3 c = mix(vec3(1.0, 0.34, 0.12), vec3(0.8, 0.88, 1.0), clamp(vHeat, 0.0, 1.0));
  fragColor = snOutput(c * uIntensity * (1.0 - r2) * (1.0 - r2), vec4(1.2, 0.9, 0.8, 0.9));
}
`;
