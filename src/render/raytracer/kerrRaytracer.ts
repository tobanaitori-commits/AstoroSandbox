import * as THREE from 'three';
import { JET_SHAPE_EXPONENT } from '../../physics/kerr';
import { KERR_P_BLOWUP_FACTOR } from '../../physics/kerrGeodesic';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD } from './skyfield';
import { skyCatalogUniforms } from './skyCatalogGpu';

/**
 * カー時空のフルスクリーン・レイトレーサー（Milestone 2A）。
 *
 * 単位系：G = c = M = 1（長さ r_g = GM/c², 時間 r_g/c。ADR 0006）。
 * 座標系：Kerr–Schild デカルト (t, x, y, z)、スピン軸 +y。式と出典は src/physics/kerr.ts / kerrGeodesic.ts の冒頭。
 *
 * ── 物理 [ESTABLISHED]（CPU 参照実装と同一式）───────────────────────────────
 * - kerrDeriv = kerrRayDerivatives（過去向き共変運動量 P = −p のハミルトン方程式）。捕獲半径・|P| の発散判定も CPU と同じ。
 * - 観測者：CPU で作ったテトラッドを下付き添字にして渡し、p_μ = u_μ − d^i e_iμ（E_obs = 1）、E = −p_t、P = −p_i。
 *   E ≤ 0 の方向は無限遠から来ないので暗黒（CPU の steps = 0 と同じ）。
 * - 円盤の流束：kerrPageThorneFlux（Page & Thorne 1974, 係数は kerrPageThorneCoefficients）、内縁 = ISCO。
 * - 周波数比 g = 1/(P_μ u_emit^μ)。傾きのない円盤では順行円軌道の厳密な重力＋ドップラーシフト。
 * - 積分：r ≤ 20 は RK4、r > 20 は RK2（中点法）。
 *
 * ── 近似 [APPROXIMATION] ──────────────────────────────────────────────────
 * - 傾いた円盤は同じ Ω で法線 n̂ まわりに回るとし、剛体的に歳差させる（光の到達時間を考慮して遅延時刻の n̂ を使う）。
 * - 円盤の輻射輸送は源関数＝観測系の黒体（Phase 1 と同じ簡易モデル）。
 * - ジェット：生成機構は解かず、強度 ∝ χ²、速さ β の外向き流（jetEmitEnergy = jetFourVelocity）、明るさ ∝ g⁴。光学的に薄い。
 *
 * ── 演出 [ILLUSTRATIVE] ───────────────────────────────────────────────────
 * - 円盤の乱流・可視の表示温度、観測者のすぐ近くのガスを透かす処理。
 * - ジェットの放物面の鞘の形・太さ・節（ノット）・色温度。
 */

const vertexShader = /* glsl */ `
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const f = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const fragmentShader = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD}

in vec2 vNdc;
layout(location = 0) out highp vec4 fragColor;

uniform vec2 uJitterNdc;
uniform float uFrame;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uPixelAngle;
// 観測者（位置と、添字を下げたテトラッド：vec4(x=t, y=x, z=y, w=z)）
uniform vec3 uObsPos;
uniform vec4 uObsLU;
uniform vec4 uObsLEx;
uniform vec4 uObsLEy;
uniform vec4 uObsLEz;
uniform float uTime;
// 時空
uniform float uChi;
uniform float uHorizon;
uniform float uCaptureRadius;
// 積分
uniform int uMaxSteps;
uniform float uStepScale;
uniform float uEscapeRadius;
// 表示
uniform int uBand;
uniform float uEncodeLdr;
// 円盤・歳差
uniform float uDiskEnabled;
uniform float uDiskInner;
uniform float uDiskOuter;
uniform float uPtX0;
uniform vec3 uPtRoots;
uniform vec3 uPtCoeff;
uniform float uDiskFluxPeak;
uniform float uDiskTempDisplay;
uniform float uDiskTempPhys;
uniform float uDiskTempRef;
uniform float uDiskOpacity;
uniform float uDiskEmission;
uniform float uVolumeStep;
uniform float uShearPeriod;
uniform int uMaxVolumeSamples;
uniform int uFbmOctaves;
uniform float uTilt;
uniform float uPrecAngle;
uniform float uPrecRate;
// ジェット
uniform float uJetStrength;
uniform float uJetBeta;
uniform float uJetLength;
uniform float uJetStep;
uniform int uMaxJetSamples;

const int MAX_STEPS_CAP = 900;
const float RK4_RADIUS = 20.0;

float ksRadius(vec3 x) {
  float a2 = uChi * uChi;
  float b = dot(x, x) - a2;
  float c = 4.0 * a2 * x.y * x.y;
  float s = sqrt(b * b + c);
  float r2 = b >= 0.0 ? 0.5 * (b + s) : c / (2.0 * (s - b));
  return sqrt(max(r2, 1e-6));
}

// H と空間成分 l_i
void ksField(vec3 x, float r, out float H, out vec3 l) {
  float a = uChi;
  float r2 = r * r;
  float S = r2 + a * a;
  H = r2 * r / (r2 * r2 + a * a * x.y * x.y);
  l = vec3((r * x.x - a * x.z) / S, x.y / r, (r * x.z + a * x.x) / S);
}

// src/physics/kerrGeodesic.ts kerrRayDerivatives と同一式
void kerrDeriv(vec3 x, vec3 P, float E, out vec3 dx, out vec3 dP, out float dt) {
  float a = uChi;
  float a2 = a * a;
  float r = ksRadius(x);
  float r2 = r * r;
  float S = r2 + a2;
  float D = r2 * r2 + a2 * x.y * x.y;
  float H = r2 * r / D;
  vec3 l = vec3((r * x.x - a * x.z) / S, x.y / r, (r * x.z + a * x.x) / S);
  float sig = -E + dot(l, P);
  float k = 2.0 * H * sig;
  vec3 dr = vec3(H * x.x, H * x.y * S / r2, H * x.z);
  float dHdr = r2 * (3.0 * a2 * x.y * x.y - r2 * r2) / (D * D);
  float dHy = -2.0 * a2 * r2 * r * x.y / (D * D);
  float A = (x.x * P.x + x.z * P.z) / S - 2.0 * r * (l.x * P.x + l.z * P.z) / S - x.y * P.y / r2;
  vec3 B = vec3((r * P.x + a * P.z) / S, P.y / r, (r * P.z - a * P.x) / S);
  dx = P - k * l;
  vec3 dH = dHdr * dr + vec3(0.0, dHy, 0.0);
  dP = sig * sig * dH + k * (dr * A + B);
  dt = -E + k;
}

// 円盤の法線（スピン軸から uTilt 傾き、+y まわりに右ねじで歳差）。tBack：光が出てから観測されるまでの座標時
vec3 diskNormal(float tBack) {
  float psi = uPrecAngle - uPrecRate * tBack; // 過去の歳差角
  float s = sin(uTilt);
  return vec3(s * cos(psi), cos(uTilt), -s * sin(psi));
}

// ───────── 降着円盤 ─────────
float diskHalfThickness(float r) { return 0.04 + 0.05 * r; }

// src/physics/kerr.ts kerrPageThorneFlux と同一式
float kerrPageThorneFlux(float r) {
  if (r <= uDiskInner) return 0.0;
  float x = sqrt(r);
  float B = x - uPtX0 - 1.5 * uChi * log(x / uPtX0) - dot(uPtCoeff, log((vec3(x) - uPtRoots) / (vec3(uPtX0) - uPtRoots)));
  return max(B, 0.0) / (x * x * x * x * (x * x * x - 3.0 * x + 2.0 * uChi));
}

// 放射体のエネルギー P_μ u^μ（src/physics/kerr.ts kerrDiskGasVelocity と同一式）。時間的でなければ −1
float diskEmitEnergy(vec3 x, float r, vec3 n, vec3 P, float E) {
  float H;
  vec3 l;
  ksField(x, r, H, l);
  float om = 1.0 / (r * sqrt(r) + uChi);
  vec3 V = om * cross(n, x);
  float lv = 1.0 + dot(l, V);
  float D = 1.0 - dot(V, V) - 2.0 * H * lv * lv;
  if (D <= 1e-4) return -1.0;
  return (E + dot(P, V)) / sqrt(D);
}

float diskTurbulence(float lr, float phiC, float yh, float seed) {
  vec3 p = vec3(lr * 1.35 + seed * 0.731, (phiC + 1.15 * lr) / P1_TWO_PI + seed * 0.377, yh * 0.11 + seed * 0.193);
  return p1Fbm(p, uFbmOctaves);
}

void diskSample(vec3 ps, vec3 P, float E, vec3 n, float tRet, float L, inout vec3 col, inout float trans) {
  float r = ksRadius(ps);
  float H = diskHalfThickness(r);
  float y = dot(ps, n);
  float vert = exp(-0.5 * y * y / (H * H));
  float inner = smoothstep(uDiskInner, uDiskInner * 1.12, r);
  float outer = 1.0 - smoothstep(uDiskOuter * 0.75, uDiskOuter, r);
  float clearView = smoothstep(H, 5.0 * H, distance(ps, uObsPos));
  float base = vert * inner * outer * clearView;
  if (base < 5e-3) return;

  float eEmit = diskEmitEnergy(ps, r, n, P, E);
  if (eEmit <= 0.0) return;
  float g = 1.0 / max(eEmit, 1e-6);

  // 円盤面内の方位角（n = +y で atan(z, x)）
  vec3 e1 = normalize(vec3(1.0, 0.0, 0.0) - n.x * n);
  vec3 e2 = cross(e1, n);
  float phi = atan(dot(ps, e2), dot(ps, e1));
  // 差動回転 Ω = 1/(r^{3/2} + χ)。剪断は周期 P の 2 層クロスフェード [APPROXIMATION]
  float om = 1.0 / (r * sqrt(r) + uChi);
  float cyc = tRet / uShearPeriod;
  float f1 = fract(cyc);
  float f2 = fract(cyc + 0.5);
  float w1 = 1.0 - abs(2.0 * f1 - 1.0);
  float lr = log(r);
  float n1 = diskTurbulence(lr, phi + om * f1 * uShearPeriod, y / H, floor(cyc));
  float n2 = diskTurbulence(lr, phi + om * f2 * uShearPeriod, y / H, floor(cyc + 0.5) + 17.0);
  float turb = mix(n2, n1, w1);
  float c = smoothstep(0.28, 0.74, turb);
  float hot = smoothstep(0.66, 0.86, turb);

  float gas = base * (0.12 + 1.7 * c * c);
  // 鉛直方向の光学的厚みが半径によらず同程度になるよう H で割る（内側の薄い部分が透けないように）[ILLUSTRATIVE]
  float density = uDiskOpacity * gas / H;
  float att = exp(-density * L);
  float tShape = pow(kerrPageThorneFlux(r) / uDiskFluxPeak, 0.25) * (0.82 + 0.3 * c + 0.25 * hot);

  if (uBand == 0) {
    col += trans * p1Blackbody(g * uDiskTempDisplay * tShape) * uDiskEmission * (1.0 - att);
  } else if (uBand == 1) {
    float dl = 1.0 / g - 1.0;
    float filt = exp(-0.5 * dl * dl / (0.02 * 0.02));
    float j = gas * gas * filt * g * g * g * g;
    col += trans * vec3(j * L * 1.6);
  } else {
    col += trans * vec3(p1PlanckRatio(uBandTheta, g * uDiskTempPhys * tShape, uDiskTempRef) * (1.0 - att));
  }
  trans *= att;
}

// ───────── 相対論的ジェット ─────────
float jetRadius(float h) { return uHorizon * pow(1.0 + h / uHorizon, ${f(JET_SHAPE_EXPONENT)}); }

// 放射体のエネルギー P_μ u^μ（src/physics/kerr.ts jetFourVelocity と同一式）
float jetEmitEnergy(vec3 x, float r, vec3 dir, vec3 P, float E) {
  float H;
  vec3 l;
  ksField(x, r, H, l);
  float alpha = 1.0 / sqrt(1.0 + 2.0 * H);
  float ld = dot(l, dir);
  float s = 1.0 / sqrt(1.0 + 2.0 * H * ld * ld);
  float G = 1.0 / sqrt(1.0 - uJetBeta * uJetBeta);
  float ut = G * alpha * (1.0 + 2.0 * H);
  vec3 us = G * (-2.0 * H * alpha * l + uJetBeta * s * dir);
  return E * ut + dot(P, us);
}

void jetSample(vec3 ps, vec3 P, float E, vec3 n, float tRet, float L, inout vec3 col, float trans) {
  float hs = dot(ps, n);
  float h = abs(hs);
  float base = 1.3 * uHorizon;
  if (h < base || h > uJetLength) return;
  vec3 radial = ps - hs * n;
  float rho = length(radial);
  float rj = jetRadius(h);
  if (rho > 1.8 * rj) return;
  float q = (rho / rj - 1.0) / 0.28;
  float sheath = exp(-q * q) + 0.25 * exp(-rho * rho / (0.2 * rj * rj));
  float axial = smoothstep(base, 2.2 * base, h) * pow(1.0 + h / uHorizon, -1.2) * (1.0 - smoothstep(0.55 * uJetLength, uJetLength, h));

  // 流線に沿う外向きの方向（鞘の接線）
  float slope = ${f(JET_SHAPE_EXPONENT)} * pow(1.0 + h / uHorizon, ${f(JET_SHAPE_EXPONENT - 1)}) * rho / rj;
  float side = sign(hs);
  vec3 dir = normalize(side * n + slope * radial / max(rho, 1e-4));
  float eEmit = jetEmitEnergy(ps, ksRadius(ps), dir, P, E);
  if (eEmit <= 0.0) return;
  float g = 1.0 / max(eEmit, 1e-6);
  float g4 = min(g * g * g * g, 400.0);

  vec3 e1 = normalize(vec3(1.0, 0.0, 0.0) - n.x * n);
  float phi = atan(dot(radial, cross(e1, n)), dot(radial, e1));
  float knotN = p1Fbm(vec3((h - uJetBeta * tRet) * 0.09, phi / P1_TWO_PI, side * 0.37), 3);
  float knot = 0.4 + 1.8 * smoothstep(0.38, 0.68, knotN);

  float j = uJetStrength * sheath * axial * knot * g4 * L;
  if (uBand == 0) col += trans * p1BlackbodyChroma(14000.0 * g) * j;
  else col += trans * vec3(0.5 * j);
}

void main() {
  vec2 ndc = vNdc + uJitterNdc;
  vec3 d = normalize(uCamForward + ndc.x * uTanHalfFov * uAspect * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  float ign = p1Ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));

  vec4 p = uObsLU - d.x * uObsLEx - d.y * uObsLEy - d.z * uObsLEz;
  float E = -p.x;
  vec3 P = -p.yzw;
  vec3 x = uObsPos;
  float gObs = 1.0 / max(E, 1e-6);
  float blow = ${f(KERR_P_BLOWUP_FACTOR)} * max(E * E, 1.0);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  int fate = 0; // 0: 飛行中, 1: 捕獲, 2: 脱出, 3: 不透明
  float tBack = 0.0;
  int volSamples = 0;
  int jetSamples = 0;
  int steps = E <= 0.0 ? 0 : uMaxSteps;
  float farRadius = max(uDiskOuter, uJetStrength > 0.0 ? uJetLength : 0.0) + 3.0;

  for (int i = 0; i < MAX_STEPS_CAP; i++) {
    if (i >= steps) break;
    float r = ksRadius(x);
    if (r < uCaptureRadius || dot(P, P) > blow) { fate = 1; break; }
    vec3 k1x; vec3 k1P; float k1t;
    kerrDeriv(x, P, E, k1x, k1P, k1t);
    if (r > uEscapeRadius && dot(x, k1x) > 0.0) { fate = 2; break; }

    float stepLen = uStepScale * max(r - 0.6 * uHorizon, 0.12);
    if (r < uHorizon + 1.2) stepLen = min(stepLen, max(0.3 * (r - uHorizon), 0.004));
    // 遠方は刻みを広げる（円盤・ジェットの領域を飛び越えないよう 0.4 r を上限にする）
    if (r > farRadius) stepLen = min(stepLen * (1.0 + 0.04 * (r - farRadius)), 0.4 * r);

    vec3 n = diskNormal(tBack);
    bool inSlab = false;
    if (uDiskEnabled > 0.5 && r > uDiskInner - 0.1 && r < uDiskOuter + 3.0 && volSamples < uMaxVolumeSamples) {
      float H = diskHalfThickness(r);
      float dy = abs(dot(x, n)) - 3.0 * H;
      if (dy > 0.0) {
        stepLen = min(stepLen, max(dy, uVolumeStep * H));
      } else {
        stepLen = min(stepLen, uVolumeStep * H);
        inSlab = true;
      }
    }
    bool inJet = false;
    if (uJetStrength > 0.0 && jetSamples < uMaxJetSamples) {
      float hs = dot(x, n);
      float h = abs(hs);
      if (h < uJetLength + 2.0) {
        float rj = jetRadius(h);
        float rho = length(x - hs * n);
        stepLen = min(stepLen, max(rho - 1.8 * rj, uJetStep * rj));
        inJet = rho < 2.0 * rj && h > uHorizon;
      }
    }
    float h = stepLen / max(length(k1x), 1e-6);

    vec3 xn;
    vec3 Pn;
    float dt;
    vec3 k2x; vec3 k2P; float k2t;
    kerrDeriv(x + 0.5 * h * k1x, P + 0.5 * h * k1P, E, k2x, k2P, k2t);
    if (r <= RK4_RADIUS) {
      vec3 k3x; vec3 k3P; float k3t;
      kerrDeriv(x + 0.5 * h * k2x, P + 0.5 * h * k2P, E, k3x, k3P, k3t);
      vec3 k4x; vec3 k4P; float k4t;
      kerrDeriv(x + h * k3x, P + h * k3P, E, k4x, k4P, k4t);
      xn = x + h / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
      Pn = P + h / 6.0 * (k1P + 2.0 * k2P + 2.0 * k3P + k4P);
      dt = -h / 6.0 * (k1t + 2.0 * k2t + 2.0 * k3t + k4t);
    } else {
      xn = x + h * k2x;
      Pn = P + h * k2P;
      dt = -h * k2t;
    }

    if (inSlab || inJet) {
      float fr = fract(ign + float(i) * 0.618034);
      vec3 ps = mix(x, xn, fr);
      vec3 Ps = mix(P, Pn, fr);
      float tRet = uTime - tBack - fr * dt;
      float len = length(xn - x);
      if (inJet) {
        jetSample(ps, Ps, E, n, tRet, len, col, trans);
        jetSamples++;
      }
      if (inSlab) {
        diskSample(ps, Ps, E, n, tRet, len, col, trans);
        volSamples++;
        if (trans < 0.015) { fate = 3; break; }
      }
    }

    x = xn;
    P = Pn;
    tBack += dt;
  }

  vec3 dxF; vec3 dPF; float dtF;
  kerrDeriv(x, P, E, dxF, dPF, dtF);
  vec3 skyDir = normalize(dxF);
  float fp = clamp(max(length(dFdx(skyDir)), length(dFdy(skyDir))), uPixelAngle * 0.2, 0.06);
  if (fate == 0 && steps > 0) fate = (dot(x, dxF) > 0.0 && ksRadius(x) > 6.0) ? 2 : 1;

  if (fate == 2) col += trans * p1Sky(skyDir, fp, uPixelAngle, gObs, uBand, vec4(0.0));

  col = max(col, vec3(0.0));
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0);
}
`;

type Rect = { x: number; y: number; width: number; height: number };

/** レイトレーサー本体（フルスクリーン 1 パス）。HDR レンダーターゲットに描く。 */
export class KerrRaytracer {
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(noise: THREE.Data3DTexture, blackbody: THREE.DataTexture) {
    const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
    const v4 = () => ({ value: new THREE.Vector4() });
    const n = (value: number) => ({ value });
    this.uniforms = {
      uNoise: { value: noise },
      uBlackbody: { value: blackbody },
      uJitterNdc: { value: new THREE.Vector2() },
      uFrame: n(0),
      uCamRight: v3(1, 0, 0),
      uCamUp: v3(0, 1, 0),
      uCamForward: v3(0, 0, -1),
      uTanHalfFov: n(Math.tan((25 * Math.PI) / 180)),
      uAspect: n(1),
      uPixelAngle: n(0.001),
      uObsPos: v3(0, 0, 30),
      uObsLU: v4(),
      uObsLEx: v4(),
      uObsLEy: v4(),
      uObsLEz: v4(),
      uTime: n(0),
      uChi: n(0),
      uHorizon: n(2),
      uCaptureRadius: n(2.5),
      uMaxSteps: n(300),
      uStepScale: n(0.08),
      uEscapeRadius: n(120),
      uBand: n(0),
      uBandTheta: n(1),
      uEncodeLdr: n(0),
      uSkyCube: { value: null },
      // 実在の星表（ADR 0028）
      ...skyCatalogUniforms,
      uSkyCubeLdr: n(0),
      uDiskEnabled: n(1),
      uDiskInner: n(6),
      uDiskOuter: n(17),
      uPtX0: n(Math.sqrt(6)),
      uPtRoots: v3(),
      uPtCoeff: v3(),
      uDiskFluxPeak: n(1),
      uDiskTempDisplay: n(10000),
      uDiskTempPhys: n(1e5),
      uDiskTempRef: n(1.4e5),
      uDiskOpacity: n(1),
      uDiskEmission: n(0.8),
      uVolumeStep: n(0.75),
      uShearPeriod: n(40),
      uMaxVolumeSamples: n(40),
      uFbmOctaves: n(3),
      uTilt: n(0),
      uPrecAngle: n(0),
      uPrecRate: n(0),
      uJetStrength: n(0),
      uJetBeta: n(0.9),
      uJetLength: n(40),
      uJetStep: n(0.45),
      uMaxJetSamples: n(40),
    };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /**
   * 撮影モード（1C と同じ構造）：viewport は変えずに scissor の矩形（横帯）だけを描き、1 ドローの GPU 時間を分割する。
   */
  renderRegion(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, viewport: Rect, scissor: Rect): void {
    target.viewport.set(viewport.x, viewport.y, viewport.width, viewport.height);
    target.scissor.set(scissor.x, scissor.y, scissor.width, scissor.height);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    target.viewport.set(0, 0, target.width, target.height);
    target.scissor.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
