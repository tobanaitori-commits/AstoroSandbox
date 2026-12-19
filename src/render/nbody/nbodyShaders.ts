/**
 * nbody-lab の GLSL ES 3.00（THREE.GLSL3）。
 * ビルボードのグローと線は comet-showcase のシェーダー（billboardVertex / glowFragment / lineVertex / lineFragment）を使う。
 *
 * 座標系・単位系：BH・重心が原点、軌道面は xz、+y が軌道面の法線。長さの単位はシーンごと
 * （binary_bh：GM/c²、precession：軌道長半径、tde：潮汐半径、three_body：G = 1 の長さ）。
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 *
 * 出典・区分：
 *   - 複数の BH の重力レンズ：弱場の曲がり角 4GM/(c²b) = 2R_s/b を BH ごとに足し合わせる [APPROXIMATION]。
 *     有限距離の観測者から無限遠までの積分は (R_s/b)(1 + cos θ)（θ は光線と BH 方向の角）。
 *   - 影の半径 b_c = (3√3/2) R_s（単独のシュワルツシルト BH の値を各 BH に適用）[APPROXIMATION]
 *   - 影の縁の光、重力波の波面、破片の色、ジェット：演出 [ILLUSTRATIVE]
 */
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';

export const MAX_LENSES = 3;
export const WAVE_UNIFORMS = 128;

const OUTPUT = /* glsl */ `
uniform float uEncodeLdr;
uniform int uBand;
layout(location = 0) out highp vec4 fragColor;

// gain：可視光以外の帯域での輝度の割合（演出）
vec4 nbOutput(vec3 c, float gain, float a) {
  c = max(c, vec3(0.0));
  if (uBand != 0) c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * gain);
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}
`;

const PLAIN_HEADER = /* glsl */ `
precision highp float;
precision highp int;
${OUTPUT}
`;

/** カメラに追従する天球（深度テストなし）。投影行列を通すので TAA ジッタと setViewOffset がそのまま効く */
export const lensSkyVertex = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
}
`;

export const lensSkyFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD}
${OUTPUT}
uniform float uPixelAngle;
uniform float uSkyGain;
uniform vec4 uBh[${MAX_LENSES}];   // (位置, R_s)。R_s = 0 は未使用
uniform float uRimGain;
// 動く観測者（ADR 0102 追記）：xyz = 速度の向き（単位）、w = β。uObsBoost2 = (γ, 1 − β)（β が 1 に近いと桁落ちするので CPU の倍精度で）。
// β = 0（書かない実験は 0）なら何もしない
uniform vec4 uObsBoost;
uniform vec2 uObsBoost2;
in vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  // 光行差の逆（見かけの向き → 星の静止系の向き）とドップラー因子 D = 1/(γ(1 − β cos θ′))。relativisticTrip.ts の restDirectionAndDoppler と同じ式
  float gObs = 1.0;
  if (uObsBoost.w > 0.0) {
    vec3 nv = uObsBoost.xyz;
    float cp = dot(d, nv);
    float omc = max(1.0 - cp, 0.0);
    float denom = uObsBoost2.y + uObsBoost.w * omc;
    float c0 = clamp((uObsBoost2.y - omc) / denom, -1.0, 1.0);
    vec3 perp = d - nv * cp;
    float pl = length(perp);
    d = pl > 1e-7 ? nv * c0 + perp / pl * sqrt(max(1.0 - c0 * c0, 0.0)) : nv * sign(c0);
    gObs = 1.0 / (uObsBoost2.x * denom);
    gSkyBoost = 1.0;
  }
  vec3 bend = vec3(0.0);
  float visible = 1.0;
  float rim = 0.0;
  for (int k = 0; k < ${MAX_LENSES}; k++) {
    float rs = uBh[k].w;
    if (rs <= 0.0) continue;
    vec3 rel = uBh[k].xyz - cameraPosition;
    float dist = max(length(rel), 1e-4);
    float along = dot(rel, d);
    vec3 toBh = rel - d * along;          // 光線から BH へ向かう垂線
    float b = max(length(toBh), 1e-5);
    float alpha = min(rs / b * (1.0 + along / dist), 2.5);
    bend += toBh / b * alpha;
    float bc = 2.5980762 * rs;
    float edge = max(fwidth(b), 1e-5);
    if (along > 0.0) {
      visible *= smoothstep(bc - edge, bc + edge, b);
      float x = (b - 1.04 * bc) / max(0.05 * bc, edge);
      rim += exp(-x * x) + 0.18 * exp(-max(b - bc, 0.0) / (0.35 * bc));
    }
  }
  float angle = length(bend);
  vec3 n = angle > 1e-7 ? bend / angle : vec3(0.0);
  angle = min(angle, 3.0);
  vec3 dOut = normalize(d * cos(angle) + n * sin(angle));
  float fpRaw = 0.7 * length(fwidth(dOut));
  float footprint = clamp(fpRaw, uPixelAngle, 0.02);
  // 動く観測者：画素は星の静止系で D 倍の角度を覆う（前方は広い範囲が 1 画素に集まる）。画素の角度も D 倍で渡すと、
  // 点の星の明るさは p1StarEmission の 1/D² と帯域の黒体の比だけになる（F′ = F_band(DT)/F_band(T) / D²）
  float pixRest = uPixelAngle * gObs;
  // （後方は D < 1 で画素が狭くなるので、下限を画面の画素ではなく星の静止系の画素にする）
  if (gObs != 1.0) footprint = clamp(max(fpRaw, pixRest), 1e-7, 0.5);
  vec3 c = max(p1Sky(dOut, footprint, gObs != 1.0 ? pixRest : uPixelAngle, gObs, uBand, vec4(0.0)), vec3(0.0)) * uSkyGain;
  vec3 rimColor = uBand == 0 ? vec3(1.0, 0.72, 0.42) : vec3(0.7);
  c = (c + rimColor * rim * uRimGain) * visible;
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

/** 点列の軌跡（古い順に並ぶ。新しいほど明るい） */
export const trailVertex = /* glsl */ `
uniform float uCount;
out float vFade;
void main() {
  vFade = float(gl_VertexID) / max(uCount - 1.0, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const trailFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uColor;
uniform float uIntensity;
in float vFade;
void main() {
  fragColor = nbOutput(uColor * uIntensity * (0.04 + 0.96 * vFade * vFade), 0.8, 1.0);
}
`;

/** BH の位置を示す色の輪（billboardVertex と組み合わせる） */
export const markerFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uColor;
uniform float uIntensity;
in vec2 vUv;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float x = (r - 0.62) / 0.07;
  float v = exp(-x * x) + 0.12 * (1.0 - smoothstep(0.62, 1.0, r)) * smoothstep(0.4, 0.62, r);
  fragColor = nbOutput(uColor * uIntensity * v, 0.7, 1.0);
}
`;

/** 重力波（四重極の波面）を格子の上下で示す。uWave[i] は i 個前の [A cos 2φ, A sin 2φ] */
export const waveVertex = /* glsl */ `
uniform vec2 uWave[${WAVE_UNIFORMS}];
uniform float uWaveFraction;
uniform float uSampleDt;
uniform float uWaveSpeed;
uniform float uHeight;
out vec2 vPlane;
out float vStrain;
void main() {
  vec2 p = position.xy;
  float r = length(p);
  // 格子の中心 (0, 0) の頂点では atan が未定義（NaN になり得る）
  float theta = r > 0.0 ? atan(p.y, p.x) : 0.0;
  float f = r / (uWaveSpeed * uSampleDt) - uWaveFraction;
  float h = 0.0;
  if (f < ${(WAVE_UNIFORMS - 1).toFixed(1)}) {
    float g = max(f, 0.0);
    int i = int(min(floor(g), ${(WAVE_UNIFORMS - 2).toFixed(1)}));
    vec2 w = mix(uWave[i], uWave[i + 1], g - float(i));
    h = w.x * cos(2.0 * theta) + w.y * sin(2.0 * theta);
  }
  h *= smoothstep(6.0, 14.0, r) / (1.0 + r / 20.0);
  vStrain = h;
  vPlane = p;
  // 軌道面は xz（物理の y = −z）
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, h * uHeight - 4.0, -p.y, 1.0);
}
`;

export const waveFragment = /* glsl */ `
${PLAIN_HEADER}
uniform float uRadius;
in vec2 vPlane;
in float vStrain;
void main() {
  vec2 g = vPlane / 3.0;
  vec2 d = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-5));
  float line = 1.0 - min(min(d.x, d.y), 1.0);
  float fade = (1.0 - smoothstep(0.55 * uRadius, uRadius, length(vPlane))) * smoothstep(6.0, 14.0, length(vPlane));
  float s = min(abs(vStrain) * 2.5, 1.0);
  vec3 color = mix(vec3(0.15, 0.35, 0.75), vec3(0.45, 0.9, 1.0), s);
  fragColor = nbOutput(color * (line * (0.035 + 0.5 * s) + 0.03 * s) * fade, 0.5, 1.0);
}
`;

/** TDE の破片（InstancedMesh の四角形）。aPos：位置、aInfo：(温度 K, 明るさ) */
export const debrisVertex = /* glsl */ `
uniform float uSize;
in vec3 aPos;
in vec2 aInfo;
out vec2 vUv;
out vec2 vInfo;
void main() {
  vUv = position.xy * 2.0;
  vInfo = aInfo;
  vec4 mv = viewMatrix * vec4(aPos, 1.0);
  mv.xy += vUv * uSize * step(1e-4, aInfo.y);
  gl_Position = projectionMatrix * mv;
}
`;

export const debrisFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${OUTPUT}
uniform float uIntensity;
in vec2 vUv;
in vec2 vInfo;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0 || vInfo.y <= 0.0) discard;
  float heat = clamp(vInfo.x / 9000.0, 0.3, 2.5);
  vec3 c = p1BlackbodyChroma(max(vInfo.x, 1000.0)) * heat * vInfo.y * uIntensity;
  fragColor = nbOutput(c * (1.0 - r2) * (1.0 - r2), 0.8, 1.0);
}
`;

/** 軸に沿ってカメラを向くリボン（PlaneGeometry(1, 1, 1, n)） */
export const jetVertex = /* glsl */ `
uniform vec3 uAxis;
uniform float uLength;
uniform float uWidth;
out vec2 vJet;   // (横方向 −1〜1, 根元から 0〜1)
void main() {
  vJet = vec2(position.x * 2.0, position.y + 0.5);
  vec3 center = uAxis * vJet.y * uLength;
  vec3 side = cross(uAxis, cameraPosition - center);
  side /= max(length(side), 1e-5);
  vec3 p = center + side * vJet.x * uWidth * (0.2 + 1.5 * vJet.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const jetFragment = /* glsl */ `
${PLAIN_HEADER}
uniform float uIntensity;
uniform float uTime;
in vec2 vJet;
void main() {
  float across = exp(-vJet.x * vJet.x * 6.0) * (1.0 - vJet.x * vJet.x);
  float along = smoothstep(0.0, 0.04, vJet.y) * (1.0 - vJet.y) * (1.0 - vJet.y);
  float knots = 0.75 + 0.25 * sin(vJet.y * 38.0 - uTime * 7.0);
  fragColor = nbOutput(vec3(0.45, 0.62, 1.0) * uIntensity * across * along * knots, 1.2, 1.0);
}
`;
