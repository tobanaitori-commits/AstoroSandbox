import * as THREE from 'three';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD } from './skyfield';
import { skyCatalogUniforms } from './skyCatalogGpu';

/**
 * 中性子星・パルサーのフルスクリーン・レイトレーサー（Milestone 2C, GLSL ES 3.00）。
 *
 * ── 座標系・単位系 ──────────────────────────────────────────────────────────────
 * Painlevé–Gullstrand デカルト座標、星の中心が原点、自転軸 +y。R_s = 1, c = 1。星の半径 uStarRadius = R/R_s（> 1.5）。
 * 光線の逆追跡は bhPhase1Raytracer.ts と同じ (E_∞, q) 形式（CPU 参照実装 src/physics/pgGeodesic.ts）。
 * r ≤ 12 は RK4、r > 12 は RK2。表面は r が R を跨いだ区間を 2 分法で詰める。
 * 曲げ角は tests/compactPhysics.test.ts で厳密積分 ψ(α)（src/physics/neutronStar.ts）と照合する。
 *
 * ── 物理 [ESTABLISHED] ────────────────────────────────────────────────────────
 *   出典：Hamilton & Lisle, Am. J. Phys. 76, 519 (2008)（PG 計量）、Pechenick et al., ApJ 274, 846 (1983)（表面の像）
 *   - 表面の像（裏側が見える）、重力赤方偏移 √(1 − 1/R)、自転のドップラー δ = √(1 − β²)/(1 − β·n)。
 * ── 近似 [APPROXIMATION] ──────────────────────────────────────────────────────
 *   - 時空は球対称（自転による引きずり・扁平を無視）。自転に対する光の到達時間差は無視。
 *   - 磁軸は src/physics/neutronStar.ts の灯台モデルと同じ m(φ) = (sin χ sin φ, cos χ, sin χ cos φ)。
 * ── 演出 [ILLUSTRATIVE] ───────────────────────────────────────────────────────
 *   - 地殻の模様、表示温度（実際の表面は約 10⁶ K）、周縁減光の形、ビームの光る体積と、正面を向いた瞬間のまぶしさ。
 */

const vertexShader = /* glsl */ `
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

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
uniform vec3 uObsPos;
uniform vec4 uObsU;
uniform vec4 uObsEx;
uniform vec4 uObsEy;
uniform vec4 uObsEz;
uniform int uMaxSteps;
uniform float uStepScale;
uniform float uEscapeRadius;
uniform int uBand;
uniform float uEncodeLdr;
uniform float uStarRadius;     // R / R_s
uniform float uPhase;          // 自転位相 [rad]
uniform float uMagTilt;        // 磁軸の傾き [rad]
uniform float uBeamHalfAngle;  // ビームの半値半幅 [rad]
uniform float uBeamLength;     // ビームを描く半径 [R_s]
uniform float uBeamFlux;       // 観測者が受けるフラックス [0, 1]（音と同じ値）
uniform float uBetaEq;         // 赤道の自転速度（静止観測者が測る β）
uniform float uShowGrid;

const int MAX_STEPS_CAP = 700;
const float T_DISPLAY_CRUST = 9000.0;
const float T_DISPLAY_SPOT = 28000.0;
const float T_PHYS_CRUST = 6.0e5;
const float T_PHYS_SPOT = 1.6e6;
const float T_PHYS_REF = 1.0e6;

// src/physics/pgGeodesic.ts pgRayDerivatives と同一
void pgDeriv(vec3 x, vec3 q, float eInf, out vec3 dx, out vec3 dq) {
  float r2 = dot(x, x);
  float r = sqrt(r2);
  float rm32 = 1.0 / (r * sqrt(r));
  vec3 v = -rm32 * x;
  float a = eInf + dot(v, q);
  dx = q - v * a;
  dq = -a * rm32 * (q - (1.5 * dot(x, q) / r2) * x);
}

void rk4(vec3 x, vec3 q, float eInf, float h, vec3 k1x, vec3 k1q, out vec3 xn, out vec3 qn) {
  vec3 k2x; vec3 k2q;
  pgDeriv(x + 0.5 * h * k1x, q + 0.5 * h * k1q, eInf, k2x, k2q);
  vec3 k3x; vec3 k3q;
  pgDeriv(x + 0.5 * h * k2x, q + 0.5 * h * k2q, eInf, k3x, k3q);
  vec3 k4x; vec3 k4q;
  pgDeriv(x + h * k3x, q + h * k3q, eInf, k4x, k4q);
  xn = x + h / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
  qn = q + h / 6.0 * (k1q + 2.0 * k2q + 2.0 * k3q + k4q);
}

// +y まわりの回転（φ = 0 の +z が (sin φ, 0, cos φ) へ移る）
vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

float gridLine(float angle, float period, float width) {
  float d = abs(fract(angle / period + 0.5) - 0.5) * period;
  return 1.0 - smoothstep(0.5 * width, 1.5 * width, d);
}

vec3 shadeSurface(vec3 hitPos, vec3 n, vec3 q, float eInf) {
  float lapse = sqrt(1.0 - 1.0 / uStarRadius);
  // 表面の静止系で見た光子の向き：接線成分は −q_t·lapse/E_∞（sin α = b·lapse/R）
  vec3 nT = -(q - dot(q, n) * n) * lapse / eInf;
  float mu = sqrt(max(1.0 - dot(nT, nT), 0.0));
  vec3 kLocal = mu * n + nT;
  vec3 beta = uBetaEq * cross(vec3(0.0, 1.0, 0.0), n);
  float doppler = sqrt(max(1.0 - dot(beta, beta), 1e-4)) / max(1.0 - dot(beta, kLocal), 1e-3);
  float g = lapse / eInf * doppler;

  vec3 body = rotY(n, -uPhase);
  vec3 mBody = vec3(0.0, cos(uMagTilt), sin(uMagTilt));
  bool onSurface = length(uObsPos) < uStarRadius * 1.15;
  float plates = p1FbmRot(body * 1.9 + vec3(2.7, 0.4, 5.1), 5);
  float cracks = 1.0 - abs(2.0 * p1FbmRot(body * 4.3 + vec3(8.1, 3.3, 1.2), 4) - 1.0);
  if (onSurface) {
    float fine = p1FbmRot(body * 28.0 + vec3(1.1, 4.7, 2.9), 4);
    float ridge = 1.0 - abs(2.0 * p1FbmRot(body * 110.0 + vec3(3.3, 0.8, 6.2), 3) - 1.0);
    plates = mix(plates, fine, 0.45);
    cracks = max(cracks, ridge * 0.72);
  }
  float cm = clamp(dot(body, mBody), -1.0, 1.0);
  // 磁極から放射状に伸びる筋（磁化した地殻の演出）
  vec3 e1 = normalize(cross(mBody, vec3(1.0, 0.0, 0.0)));
  vec3 e2 = cross(mBody, e1);
  float az = atan(dot(body, e2), dot(body, e1) + 1e-7);
  float streak = p1Noise(vec3(az / P1_TWO_PI * 7.0, acos(abs(cm)) * 0.35, 0.37));
  float pattern = 0.62 + 0.9 * (plates - 0.5) + 0.35 * smoothstep(0.86, 0.98, cracks) + 0.5 * (streak - 0.5);

  float spotAngle = acos(min(abs(cm), 1.0)) * (1.0 + 0.5 * (p1Fbm(body * 3.1, 3) - 0.5));
  float spot = 1.0 - smoothstep(0.14, 0.27, spotAngle);
  float limb = 0.4 + 0.6 * mu;

  vec3 col;
  if (uBand == 0) {
    float T = mix(T_DISPLAY_CRUST * (0.9 + 0.2 * pattern), T_DISPLAY_SPOT, spot);
    col = p1Blackbody(g * T) / max(p1BlackbodyFull(T_DISPLAY_CRUST).a, 1e-6) * mix(0.55 * pattern, 0.7, spot) * limb;
  } else {
    float T = mix(T_PHYS_CRUST * (0.92 + 0.16 * pattern), T_PHYS_SPOT, spot);
    float I = p1PlanckRatio(uBandTheta, g * T, T_PHYS_REF);
    if (uBand != 3) I *= 0.75 * pattern;
    col = vec3(min(I, 20.0) * 0.6 * limb);
  }

  if (uShowGrid > 0.5) {
    // 1 ピクセルが覆う表面の角度（偏導関数は分岐内で使えないため解析的に見積もる）
    float width = uPixelAngle * length(hitPos - uObsPos) / (uStarRadius * max(mu, 0.15));
    float lat = asin(clamp(body.y, -1.0, 1.0));
    float lon = atan(body.x, body.z + 1e-7);
    float cl = max(cos(lat), 0.05);
    float stepA = P1_PI / 6.0;
    float lines = max(gridLine(lat, stepA, width), gridLine(lon, stepA, width / cl) * step(0.06, cl));
    float equator = 1.0 - smoothstep(width, 2.5 * width, abs(lat));
    float prime = (1.0 - smoothstep(width / cl, 2.5 * width / cl, abs(lon))) * step(0.06, cl);
    // 重力がなければ見えない領域（表面上では反対側の半球、宇宙からは円錐の外側）を橙色にする
    bool farSide = onSurface ? (dot(n, normalize(uObsPos)) < 0.0) : (dot(n, uObsPos) < uStarRadius);
    if (farSide) col = mix(col, col * vec3(1.6, 0.65, 0.2) + vec3(0.12, 0.04, 0.0), 0.7);
    vec3 lineCol = uBand == 0 ? vec3(0.1, 0.9, 1.0) : vec3(0.7);
    col = mix(col, lineCol, 0.75 * lines);
    col = mix(col, uBand == 0 ? vec3(1.0, 0.55, 0.08) : vec3(1.0), equator);
    col = mix(col, uBand == 0 ? vec3(0.25, 1.0, 0.3) : vec3(1.0), prime);
  }
  return col;
}

float beamDensity(vec3 p, vec3 m) {
  float r = length(p);
  if (r <= uStarRadius || r >= uBeamLength) return 0.0;
  float ang = acos(min(abs(dot(p, m)) / r, 1.0));
  float x = ang / uBeamHalfAngle;
  float cone = exp(-0.693147 * x * x);
  if (cone < 0.004) return 0.0;
  float radial = pow(uStarRadius / r, 1.4) * smoothstep(uStarRadius, uStarRadius * 1.25, r) * (1.0 - smoothstep(0.55 * uBeamLength, uBeamLength, r));
  float flow = 0.7 + 0.6 * p1Noise(vec3(r * 0.09 - uPhase * 0.8, ang * 1.7, 0.21));
  return cone * radial * flow;
}

void main() {
  vec2 ndc = vNdc + uJitterNdc;
  vec3 d = normalize(uCamForward + ndc.x * uTanHalfFov * uAspect * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  float ign = p1Ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));

  // 光子の 4 元運動量 k = u − d^i e_i（E_obs = 1）→ 添字を下げる
  vec4 k = uObsU - d.x * uObsEx - d.y * uObsEy - d.z * uObsEz;
  vec3 x = uObsPos;
  float r0 = length(x);
  vec3 v0 = -x / (r0 * sqrt(r0));
  float eInf = max((1.0 - dot(v0, v0)) * k.x + dot(v0, k.yzw), 1e-4);
  vec3 q = v0 * k.x - k.yzw;
  float gObs = 1.0 / eInf;

  vec3 m = vec3(sin(uMagTilt) * sin(uPhase), cos(uMagTilt), sin(uMagTilt) * cos(uPhase));
  float beam = 0.0;
  bool hit = false;
  vec3 hitPos = x;
  vec3 hitN = vec3(0.0, 0.0, 1.0);
  vec3 hitQ = q;

  for (int i = 0; i < MAX_STEPS_CAP; i++) {
    if (i >= uMaxSteps) break;
    float r = length(x);
    vec3 k1x; vec3 k1q;
    pgDeriv(x, q, eInf, k1x, k1q);
    if (r > uEscapeRadius && dot(x, k1x) > 0.0) break;
    float nearSurf = max((r - uStarRadius) * 0.55, 0.04);
    float nearPh = abs(r - 1.5) * 0.45 + 0.08;
    float baseStep = min(max(r - 0.6, 0.15), min(nearSurf, nearPh));
    float stepLen = uStepScale * baseStep * (1.0 + 0.012 * r);
    float h = stepLen / max(length(k1x), 1e-6);

    vec3 xn; vec3 qn;
    if (r <= 12.0) {
      rk4(x, q, eInf, h, k1x, k1q, xn, qn);
    } else {
      vec3 k2x; vec3 k2q;
      pgDeriv(x + 0.5 * h * k1x, q + 0.5 * h * k1q, eInf, k2x, k2q);
      xn = x + h * k2x;
      qn = q + h * k2q;
    }

    if (length(xn) <= uStarRadius) {
      float lo = 0.0;
      float hi = 1.0;
      vec3 xm = xn;
      vec3 qm = qn;
      for (int j = 0; j < 8; j++) {
        float mid = 0.5 * (lo + hi);
        rk4(x, q, eInf, h * mid, k1x, k1q, xm, qm);
        if (length(xm) > uStarRadius) lo = mid; else hi = mid;
      }
      rk4(x, q, eInf, h * hi, k1x, k1q, xm, qm);
      hit = true;
      hitPos = xm;
      hitN = normalize(xm);
      hitQ = qm;
      beam += beamDensity(mix(x, xm, ign), m) * length(xm - x);
      break;
    }

    float fr = fract(ign + float(i) * 0.618034);
    beam += beamDensity(mix(x, xn, fr), m) * length(xn - x);
    x = xn;
    q = qn;
  }

  vec3 dxF; vec3 dqF;
  pgDeriv(x, q, eInf, dxF, dqF);
  vec3 skyDir = normalize(dxF);
  float fp = clamp(max(length(dFdx(skyDir)), length(dFdy(skyDir))), uPixelAngle * 0.2, 0.06);

  float bImpact = length(cross(x, q)) / max(eInf, 1e-6);
  if (!hit && uStarRadius < 1.52 && length(x) < 1.55 && (dot(x, dxF) <= 0.1 || bImpact > 2.59807621)) {
    hit = true;
    hitPos = x;
    hitN = normalize(x);
    hitQ = q;
  }

  vec3 col;
  if (hit) {
    col = shadeSurface(hitPos, hitN, hitQ, eInf);
  } else {
    col = 0.7 * p1Sky(skyDir, fp, uPixelAngle, gObs, uBand, vec4(0.0));
  }

  vec3 beamCol = uBand == 0 ? vec3(0.28, 0.5, 1.0) : vec3(0.55);
  col += beamCol * beam / uStarRadius * 0.55;

  // ビームがこちらを向いた瞬間のまぶしさ（遠方からの観測時のみ、音量と同じ uBeamFlux）
  if (r0 >= uStarRadius * 1.15) {
    float angC = acos(clamp(dot(d, -uObsPos / r0), -1.0, 1.0));
    float angR = uStarRadius / sqrt(1.0 - 1.0 / uStarRadius) / r0;
    float gx = angC / (1.7 * angR);
    col += beamCol * uBeamFlux * 0.3 * exp(-gx * gx);
  }

  // 表面視点のとき、平坦な空間での水平線（0°）の基準線を薄く描く（すり鉢状のせり上がりと比較できる）
  if (uShowGrid > 0.5 && r0 < uStarRadius * 1.15) {
    float hAngle = abs(dot(d, normalize(uObsPos)));
    float hLine = 1.0 - smoothstep(0.6 * uPixelAngle, 1.8 * uPixelAngle, hAngle);
    vec3 hCol = uBand == 0 ? vec3(0.15, 0.85, 1.0) : vec3(0.8);
    col = mix(col, hCol, 0.55 * hLine);
  }

  col = max(col, vec3(0.0));
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0);
}
`;

export class NeutronStarRaytracer {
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
      uSkyCube: { value: null },
      // 実在の星表（ADR 0028）
      ...skyCatalogUniforms,
      uSkyCubeLdr: n(0),
      uBandTheta: n(1),
      uJitterNdc: { value: new THREE.Vector2() },
      uFrame: n(0),
      uCamRight: v3(1, 0, 0),
      uCamUp: v3(0, 1, 0),
      uCamForward: v3(0, 0, -1),
      uTanHalfFov: n(Math.tan((20 * Math.PI) / 180)),
      uAspect: n(1),
      uPixelAngle: n(0.001),
      uObsPos: v3(0, 0, 16),
      uObsU: v4(),
      uObsEx: v4(),
      uObsEy: v4(),
      uObsEz: v4(),
      uMaxSteps: n(300),
      uStepScale: n(0.05),
      uEscapeRadius: n(80),
      uBand: n(0),
      uEncodeLdr: n(0),
      uStarRadius: n(2.9),
      uPhase: n(0),
      uMagTilt: n(0),
      uBeamHalfAngle: n(0.2),
      uBeamLength: n(25),
      uBeamFlux: n(0),
      uBetaEq: n(0),
      uShowGrid: n(0),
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

  /** 撮影モード：全面の NDC 写像のまま、横帯（scissor）だけを描く（Windows の TDR 対策） */
  renderRegion(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, y: number, height: number): void {
    target.scissor.set(0, y, target.width, height);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    target.scissor.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
