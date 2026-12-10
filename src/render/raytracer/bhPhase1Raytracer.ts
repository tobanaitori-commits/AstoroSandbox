import * as THREE from 'three';
import { PAGE_THORNE_PEAK_FLUX } from '../../physics/schwarzschild';
import { GLSL_P1_COMMON } from './glslPhase1Common';
import { GLSL_SKYFIELD } from './skyfield';
import { EARTH_ATMOSPHERE } from '../../physics/atmosphereScattering';
import { ATMOSPHERE_STEPS, atmosphereGlsl } from '../atmosphere/atmosphereGlsl';
import { atmosphereUniforms } from '../atmosphere/atmosphereTextures';
import { skyCatalogUniforms } from './skyCatalogGpu';

/**
 * Phase 1 フルスクリーン・レイトレーサー（Painlevé–Gullstrand 座標, Milestone 1A）。
 *
 * ── 物理 [ESTABLISHED] ────────────────────────────────────────────────────────
 * 座標系：PG デカルト (T, x, y, z)、BH 中心が原点、単位 R_s = 1, c = 1。
 *   ds² = −dT² + |dx − v dT|²,  v = −r^{−3/2} x（Hamilton & Lisle, Am. J. Phys. 76, 519 (2008)）
 * 光線：ハミルトン方程式 H = ½ g^μν p_μ p_ν = 0 を逆向きに RK4 積分（式の導出と CPU 参照実装は
 *   src/physics/pgGeodesic.ts、テストは tests/schwarzschildPhysics.test.ts）。Milestone 1B から非規格化 (E_∞, q) 形式：
 *     a = E_∞ + v·q,  dx/dλ = q − a v,  dq/dλ = −a r^{−3/2} [q − 1.5 (x·q) x / r²],  dT/dλ = −a
 *   q = −k_spatial（E_∞ で割らない）。E_∞ = 1 で 1A の式と同一、地平面内側の E_∞ ≤ 0 の方向でもゼロ除算がない。
 *   地平面 r = 1 で正則なので、地平面の内側の観測者（自由落下）も同じ積分器で描く（uInsideMode で捕獲判定を切替）。
 *   r_obs > 1 ではシュワルツシルト座標の測地線と同じ光線経路になる（座標変換は T の再定義のみ）。
 * 観測者：CPU（src/physics/schwarzschild.ts）で作ったテトラッド（u, e_x, e_y, e_z）を uniform で受け取り、
 *   観測者系の方向 d から k = u − d^i e_i（E_obs = 1）を作る → 光行差・ドップラー・重力シフトがすべて厳密に入る。
 *   E_∞ = −k_T、g_obs = 1/E_∞（無限遠の静止光源に対する周波数比）。E_∞ ≤ 0 の光線は無限遠から来ないので暗黒。
 * 放射体との周波数比：g = (k·u_obs)/(k·u_emit) = 1 / (u_e^T (E_∞ + Ω q·(n × x)))（円運動の放射体）。
 * 画面分割（1B）：renderViewport で sceneTarget の左右半分に別の観測者を描き、ポストプロセス（TAA・ブルーム）は 1 回だけ通す。
 * 光の到達時間：dT/dλ を積分し、円盤の乱流パターン・惑星の位置を遅延時刻 T_now − ΔT で評価する。
 *
 * 円盤の温度の動径分布：Page & Thorne (1974) のシュワルツシルト閉形式 T ∝ F_PT(r)^{1/4}（p1PageThorneFlux、CPU 版と同一式）。
 *
 * ── 近似 [APPROXIMATION] ──────────────────────────────────────────────────────
 * - 降着円盤のガスの 4 元速度はケプラー円運動（r < r_isco は円運動のまま近似）。
 *   輻射輸送は「源関数＝観測系の黒体 B_ν(ν; gT)」と座標長での光学的厚みによる簡易モデル。
 *   帯域モードの物理温度は Page & Thorne（0.1 L_Edd、色補正なし）。
 * - 反射光のドップラーは g³ の明るさ補正のみ。地表観測者の空は地球の大気の単散乱＋多重散乱の表（Hillaire 2020、
 *   ADR 0027 §8）で、円盤の光を BH の見かけの方向の点光源とみなす（円盤の広がりは無視）。地面を照らす光の赤化は
 *   大気の路程（Kasten & Young 1989）。
 *
 * ── 演出 [ILLUSTRATIVE] ───────────────────────────────────────────────────────
 * - 円盤の密度・乱流・フィラメント・ホットスポット（FBM）と、それによる温度の揺らぎ。可視の表示温度（T_peak = 9000 K）。
 * - 惑星の大きさ（誇張）・地表・雲・夜景、地表視点の山並みシルエット（2.5D スカイライン）と夜景の灯り。
 */

const vertexShader = /* glsl */ `
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** 地表視点の空（地球の大気、ADR 0027 §8） */
const SURFACE_ATMO = atmosphereGlsl(EARTH_ATMOSPHERE);

const fragmentShader = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${SURFACE_ATMO}
${GLSL_SKYFIELD}

in vec2 vNdc;
layout(location = 0) out highp vec4 fragColor;

// カメラ（観測者系の軸を、静止系の x,y,z ラベルで表した方向）
uniform vec2 uJitterNdc;
uniform float uFrame;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uPixelAngle;
// 観測者（PG デカルト座標、BH 中心）
uniform vec3 uObsPos;
uniform vec4 uObsU;
uniform vec4 uObsEx;
uniform vec4 uObsEy;
uniform vec4 uObsEz;
uniform float uTime;
uniform float uRealTime;
// 積分
uniform int uMaxSteps;
uniform float uStepScale;
uniform float uEscapeRadius;
// 表示
uniform int uBand;
uniform float uShowGrid;
uniform float uEncodeLdr;
// 降着円盤
uniform float uDiskEnabled;
uniform float uDiskInner;
uniform float uDiskOuter;
uniform float uDiskFluxPeak;
uniform float uDiskTempDisplay;
uniform float uDiskTempPhys;
uniform float uDiskTempRef;
uniform float uDiskOpacity;
uniform float uDiskEmission;
uniform float uDiskH0;
uniform float uDiskH1;
uniform float uVolumeStep;
uniform float uShearPeriod;
uniform int uMaxVolumeSamples;
uniform int uFbmOctaves;
// 惑星（俯瞰モード）
uniform float uPlanetEnabled;
uniform float uPlanetRadius;
uniform float uPlanetOrbitRadius;
uniform float uPlanetOmega;
uniform float uPlanetPhase;
uniform vec3 uPlanetE1;
uniform vec3 uPlanetE2;
uniform vec3 uPlanetN;
uniform vec3 uDiskLight;
// 地表視点
uniform float uSurfaceMode;
uniform float uHorizonDip;
uniform vec3 uLocalUp;
uniform vec3 uLocalNorth;
uniform vec3 uLocalEast;
uniform vec3 uBhDirLocal;
uniform int uAtmoSteps;
uniform vec3 uAtmoTau;
uniform vec3 uDiskLightAtmo;

// 観測者が地平面の内側・近傍にいるとき 1（Milestone 1B）。捕獲判定を r < 0.08 ＋ |q| の発散に切り替える。
uniform float uInsideMode;

// ── 時計のビーコン（Phase 6 / Milestone 6A、ADR 0013 §1.4）──
// 種類：-1 = 描かない（カメラが乗っている時計など）、0 = 静止、1 = 静止落下（表）、2 = 雨滴、3 = 円軌道
// 年齢 a = T_emit − T_release。位置と 4 元速度は放射時刻で参照する（光の到達時間差）。
const int MAX_PROBES = 4;
uniform int uProbeCount;
uniform int uProbeKind[MAX_PROBES];
uniform vec3 uProbeE1[MAX_PROBES];      // 動径方向（円軌道：軌道面の第 1 軸）
uniform vec3 uProbeE2[MAX_PROBES];      // 円軌道：軌道面の第 2 軸（法線 = E1 × E2）
uniform float uProbeR0[MAX_PROBES];     // 半径（静止落下は解放半径、雨滴は解放時の半径）
uniform float uProbeAge[MAX_PROBES];    // 現在の T − T_release
uniform float uProbeEndAge[MAX_PROBES]; // 停止半径に達する年齢（以降は描かない）
uniform float uProbeLutSpan[MAX_PROBES];// 静止落下の表の年齢刻み
uniform sampler2D uProbeLut;            // RGBA32F：(r, τ, u^T, u^r)、幅 PROBE_LUT_WIDTH、時計 1 個あたり PROBE_LUT_ROWS 行
uniform float uProbeRadius;             // 表示半径（誇張 [ILLUSTRATIVE]）
uniform float uProbeTemp;               // 放射体の黒体温度 [K]
uniform float uProbeEmission;
uniform float uProbeTick;               // 文字盤の目盛 1 つの固有時間（秒針 60 目盛で 1 周、ADR 0026）

const int MAX_STEPS_CAP = 800;

// PG ハミルトン方程式の右辺：非規格化 (E_∞, q) 形式（src/physics/pgGeodesic.ts pgRayDerivatives と同一）
//   a = E_∞ + v·q,  dx = q − a v,  dq = −a r^{−3/2} (q − 1.5 (x·q) x / r²)
// E_∞ = 1 で 1A の規格化形式と同一。E_∞ ≤ 0（地平面内側の一部の方向）でもゼロ除算がない。
void pgDeriv(vec3 x, vec3 q, float eInf, out vec3 dx, out vec3 dq, out float a) {
  float r2 = dot(x, x);
  float r = sqrt(r2);
  float rm32 = 1.0 / (r * sqrt(r));
  vec3 v = -rm32 * x;
  a = eInf + dot(v, q);
  dx = q - v * a;
  dq = -a * rm32 * (q - (1.5 * dot(x, q) / r2) * x);
}

float segSphere(vec3 a, vec3 b, vec3 c, float R) {
  vec3 d = b - a;
  float L = length(d);
  if (L <= 0.0) return -1.0;
  vec3 dn = d / L;
  vec3 oc = a - c;
  float bq = dot(oc, dn);
  float cq = dot(oc, oc) - R * R;
  float disc = bq * bq - cq;
  if (disc < 0.0) return -1.0;
  float t = -bq - sqrt(disc);
  if (t < 0.0 || t > L) return -1.0;
  return t / L;
}

// ───────── 時計のビーコン ─────────
const int PROBE_LUT_WIDTH = 2048;
const int PROBE_LUT_ROWS = 4;

// 静止落下の表から年齢 a の状態 (r, τ, u^T, u^r) を線形補間
vec4 probeLut(int i, float a) {
  float f = clamp(a / uProbeLutSpan[i], 0.0, float(PROBE_LUT_WIDTH * PROBE_LUT_ROWS - 2));
  int k = int(floor(f));
  float w = f - float(k);
  int base = i * PROBE_LUT_ROWS;
  vec4 s0 = texelFetch(uProbeLut, ivec2(k % PROBE_LUT_WIDTH, base + k / PROBE_LUT_WIDTH), 0);
  vec4 s1 = texelFetch(uProbeLut, ivec2((k + 1) % PROBE_LUT_WIDTH, base + (k + 1) / PROBE_LUT_WIDTH), 0);
  return mix(s0, s1, w);
}

// 放射時刻（年齢 a）の時計の中心 c、固有時間 tau、放射体の −k·u（非規格化：観測者の E_obs = 1）。存在しなければ false。
// 動径の時計：−k·u = E_∞ u^T + u^r (q·r̂)（k_i = −q_i）。円軌道：u^T (E_∞ + Ω q·(n × x))（円盤と同じ形）。
bool probeState(int i, float a, vec3 q, float eInf, out vec3 c, out float tau, out float eEmit) {
  int kind = uProbeKind[i];
  float R0 = uProbeR0[i];
  if (kind < 0 || a > uProbeEndAge[i]) return false;
  if (kind == 3) {
    float Om = sqrt(0.5 / (R0 * R0 * R0));
    float ph = Om * a;
    c = R0 * (cos(ph) * uProbeE1[i] + sin(ph) * uProbeE2[i]);
    vec3 n = cross(uProbeE1[i], uProbeE2[i]);
    float ut = 1.0 / sqrt(1.0 - 1.5 / R0);
    tau = a / ut;
    eEmit = ut * (eInf + Om * dot(q, cross(n, c)));
    return true;
  }
  vec3 rh = uProbeE1[i];
  float r;
  float ut;
  float ur;
  if (kind == 0 || (kind == 1 && a <= 0.0)) {
    r = R0;
    ut = 1.0 / sqrt(1.0 - 1.0 / R0);
    ur = 0.0;
    tau = a / ut;
  } else if (kind == 2) {
    r = pow(max(R0 * sqrt(R0) - 1.5 * a, 1e-6), 2.0 / 3.0);
    ut = 1.0;
    ur = -sqrt(1.0 / r);
    tau = a;
  } else {
    vec4 st = probeLut(i, a);
    r = st.x;
    tau = st.y;
    ut = st.z;
    ur = st.w;
  }
  c = r * rh;
  eEmit = eInf * ut + ur * dot(q, rh);
  return true;
}

// ───────── 懐中時計の文字盤（ADR 0026）─────────
// ビーコンは光線の局所方向に正対する円板（インポスター）に懐中時計を描く [ILLUSTRATIVE]。uv は表示半径 = 1 の文字盤座標
// （+y = 天頂 +y を視線に垂直な面へ射影した向き、+x = 右）。針は放射時の固有時間 τ_emit を指す（src/ui/pocketWatch.ts と同じ規則）。
// 色と明るさは黒体 B_ν(ν; gT) の赤方偏移をそのまま掛ける（文字盤の模様は放射率の分布として扱う）。
vec2 probeDialUV(vec3 p, vec3 dn) {
  vec3 up = vec3(0.0, 1.0, 0.0) - dn.y * dn;
  if (dot(up, up) < 0.04) up = vec3(1.0, 0.0, 0.0) - dn.x * dn;
  up = normalize(up);
  vec3 right = cross(dn, up);
  return vec2(dot(p, right), dot(p, up)) / uProbeRadius;
}

bool probeWatchShape(vec2 uv) {
  if (dot(uv, uv) <= 0.86 * 0.86) return true;
  return abs(uv.x) < 0.11 && uv.y > 0.0 && uv.y < 0.99; // 竜頭
}

float probeSeg(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
  return length(p - a - ab * t);
}

float probeHand(vec2 uv, float ang, float len, float tail, float w, float aa) {
  vec2 dir = vec2(sin(ang), cos(ang));
  float t = clamp(dot(uv, dir), -tail, len);
  float ww = max(w * (1.0 - 0.55 * max(t, 0.0) / len), 0.6 * aa);
  return 1.0 - smoothstep(ww, ww + aa, length(uv - dir * t));
}

// ローマ数字（懐中時計の慣習で 4 は IIII）。1 文字 4 枠：0 なし、1 = I、2 = V、3 = X
const int ROMAN[48] = int[48](
  1,0,0,0, 1,1,0,0, 1,1,1,0, 1,1,1,1, 2,0,0,0, 2,1,0,0,
  2,1,1,0, 2,1,1,1, 1,3,0,0, 3,0,0,0, 3,1,0,0, 3,1,1,0);

float probeGlyph(vec2 p, int g, float x0) {
  if (g == 1) return probeSeg(p, vec2(x0, -0.5), vec2(x0, 0.5));
  if (g == 2) return min(probeSeg(p, vec2(x0 - 0.38, 0.5), vec2(x0, -0.5)), probeSeg(p, vec2(x0 + 0.38, 0.5), vec2(x0, -0.5)));
  return min(probeSeg(p, vec2(x0 - 0.38, 0.5), vec2(x0 + 0.38, -0.5)), probeSeg(p, vec2(x0 + 0.38, 0.5), vec2(x0 - 0.38, -0.5)));
}

float probeNumerals(vec2 uv, float ang, float aa) {
  int k = int(floor(ang / 6.2831853 * 12.0 + 0.5)) % 12;
  if (k < 0) k += 12;
  float th = float(k) * 0.5235988;
  vec2 ry = vec2(sin(th), cos(th));
  vec2 tx = vec2(cos(th), -sin(th));
  const float H = 0.1;
  vec2 q = uv - 0.47 * ry;
  vec2 p = vec2(dot(q, tx), dot(q, ry)) / H;
  if (abs(p.y) > 0.8 || abs(p.x) > 1.4) return 0.0;
  int n = (k == 0 ? 12 : k) - 1;
  float wsum = 0.0;
  for (int j = 0; j < 4; j++) {
    int g = ROMAN[n * 4 + j];
    if (g > 0) wsum += (g == 1 ? 0.3 : 0.76) + (j > 0 ? 0.12 : 0.0);
  }
  float x = -0.5 * wsum;
  float d = 1e3;
  for (int j = 0; j < 4; j++) {
    int g = ROMAN[n * 4 + j];
    if (g == 0) break;
    float gw = g == 1 ? 0.3 : 0.76;
    if (j > 0) x += 0.12;
    d = min(d, probeGlyph(p, g, x + 0.5 * gw));
    x += gw;
  }
  float a = aa / H;
  return 1.0 - smoothstep(0.08, 0.08 + a, d);
}

// 文字盤の放射率（1 = 白いエナメル）。aa は画素の大きさ（文字盤座標）で、遠いと目盛・数字を省く（詳細度）
vec3 probeDial(vec2 uv, float tau, float aa) {
  vec3 gold = vec3(1.0, 0.74, 0.32);
  vec3 enamel = vec3(0.97, 0.95, 0.89);
  vec3 ink = vec3(0.06, 0.055, 0.05);
  vec3 blued = vec3(0.08, 0.12, 0.30);
  float rho = length(uv);
  if (rho > 0.86) {
    float knurl = 1.0 - 0.3 * step(0.5, fract(uv.x * 28.0)) * (1.0 - smoothstep(0.02, 0.05, aa));
    return gold * 0.75 * knurl;
  }
  float ang = atan(uv.x, uv.y);
  if (ang < 0.0) ang += 6.2831853;
  float rim = smoothstep(0.72 - aa, 0.72 + aa, rho);
  float bevel = 0.6 + 0.4 * cos((rho - 0.79) / 0.07 * 1.5707963) + 0.15 * uv.y;
  vec3 c = mix(enamel, gold * bevel, rim);
  float detail = 1.0 - smoothstep(0.03, 0.09, aa);
  if (detail > 0.0) {
    float dm = abs(fract(ang / 6.2831853 * 60.0 + 0.5) - 0.5) * 0.1047198 * rho;
    float dh = abs(fract(ang / 6.2831853 * 12.0 + 0.5) - 0.5) * 0.5235988 * rho;
    float minor = (1.0 - smoothstep(0.005, 0.005 + aa, dm)) * step(0.65, rho) * step(rho, 0.70);
    float major = (1.0 - smoothstep(0.016, 0.016 + aa, dh)) * step(0.58, rho) * step(rho, 0.70);
    c = mix(c, ink, max(minor, major) * detail * (1.0 - rim));
    float numDetail = 1.0 - smoothstep(0.012, 0.03, aa);
    if (numDetail > 0.0) c = mix(c, ink, probeNumerals(uv, ang, aa) * numDetail * (1.0 - rim));
  } else {
    // 遠景：12 時の印だけ
    c = mix(c, ink, (1.0 - smoothstep(0.05, 0.05 + aa, length(uv - vec2(0.0, 0.62)))) * (1.0 - rim));
  }
  float s = tau / max(uProbeTick, 1e-6);
  float hh = probeHand(uv, 6.2831853 * fract(s / 43200.0), 0.36, 0.06, 0.045, aa);
  float hm = probeHand(uv, 6.2831853 * fract(s / 3600.0), 0.56, 0.08, 0.032, aa);
  float hs = probeHand(uv, 6.2831853 * fract(s / 60.0), 0.64, 0.16, 0.012, aa);
  c = mix(c, blued, max(hh, hm));
  c = mix(c, vec3(0.75, 0.08, 0.05), hs);
  c = mix(c, gold, 1.0 - smoothstep(0.035, 0.035 + aa, rho));
  if (uBand != 0) c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
  return c;
}

// ───────── 降着円盤 ─────────
float diskHalfThickness(float r) { return uDiskH0 + uDiskH1 * r; }

// Page & Thorne (1974) 放射流束のシュワルツシルト閉形式（R_s = 1、ニュートン基準 3GMṀ/(8πR_s³) で無次元化）。
// src/physics/schwarzschild.ts pageThorneFluxFactor と同一式：x = √(2r), x₀ = √6,
//   F = r⁻³ · x B / (x² − 3),  B = x − x₀ − (√3/2) ln[(x − √3)(x₀ + √3) / ((x + √3)(x₀ − √3))]。r ≤ 3 で 0。
float p1PageThorneFlux(float r) {
  if (r <= 3.0) return 0.0;
  const float S3 = 1.7320508;
  const float X0 = 2.4494897;
  float x = sqrt(2.0 * r);
  float B = x - X0 - 0.8660254 * log(((x - S3) * (X0 + S3)) / ((x + S3) * (X0 - S3)));
  return max(x * B / (x * x - 3.0), 0.0) / (r * r * r);
}

float diskTurbulence(float lr, float phiC, float yh, float seed) {
  // 対数螺旋座標：(ln r, φ + k ln r)。方位方向は周期 1 のテクスチャで 2π 周期を保証。
  vec3 p = vec3(lr * 1.35 + seed * 0.731, (phiC + 1.15 * lr) / P1_TWO_PI + seed * 0.377, yh * 0.11 + seed * 0.193);
  return p1Fbm(p, uFbmOctaves);
}

void diskSample(vec3 ps, vec3 q, float tRet, float L, float eInf, inout vec3 col, inout float trans) {
  float r = length(ps);
  float H = diskHalfThickness(r);
  float y = ps.y;
  float vert = exp(-0.5 * y * y / (H * H));
  float inner = smoothstep(uDiskInner - 0.45, uDiskInner + 0.55, r);
  float outer = 1.0 - smoothstep(uDiskOuter * 0.78, uDiskOuter, r);
  float base = vert * inner * outer;
  if (base < 5e-3) return;

  // ケプラー差動回転 Ω = √(M/r³)（座標時 T に対して厳密）。流れは +y まわり：φ(T) = φ₀ − ΩT。
  float rr = max(r, 1.6);
  float Om = sqrt(0.5 / (rr * rr * rr));
  float phi = atan(ps.z, ps.x);
  // 剪断が無限に巻き込まないよう、周期 P の 2 層クロスフェード（フローマップ法）[APPROXIMATION]
  float cyc = tRet / uShearPeriod;
  float f1 = fract(cyc);
  float f2 = fract(cyc + 0.5);
  float w1 = 1.0 - abs(2.0 * f1 - 1.0);
  float lr = log(r);
  float yh = y / H;
  float n1 = diskTurbulence(lr, phi + Om * f1 * uShearPeriod, yh, floor(cyc));
  float n2 = diskTurbulence(lr, phi + Om * f2 * uShearPeriod, yh, floor(cyc + 0.5) + 17.0);
  float turb = mix(n2, n1, w1);
  float c = smoothstep(0.28, 0.74, turb);
  float hot = smoothstep(0.66, 0.86, turb);

  float density = uDiskOpacity * base * (0.12 + 1.7 * c * c);
  float dtau = density * L;
  float att = exp(-dtau);

  // 温度プロファイル T/T_peak = (F_PT(r)/F_peak)^{1/4}（Page & Thorne 1974 閉形式 [ESTABLISHED]）。
  // 乱流による ±の揺らぎ（0.82 + 0.3c + 0.25hot）は演出 [ILLUSTRATIVE]。
  float tShape = pow(p1PageThorneFlux(r) / uDiskFluxPeak, 0.25) * (0.82 + 0.3 * c + 0.25 * hot);

  // 周波数比 g = E_obs / E_emit = 1 / (−k·u_e) = 1 / (u^T (E_∞ + Ω q·(ŷ × x)))、u^T = 1/√(1 − 1.5/r)
  // （非規格化 q なので E_∞ で割らない。E_∞ = 1 では 1A の g_obs / (u^T(1 + …)) と同一）
  float ut = 1.0 / sqrt(max(1.0 - 1.5 / rr, 1e-3));
  float eEmit = ut * (eInf + Om * dot(q, vec3(ps.z, 0.0, -ps.x)));
  float g = 1.0 / max(eEmit, 1e-6);

  if (uBand == 0) {
    // 観測系の源関数 = 黒体 B_ν(ν; gT)（I_ν/ν³ 不変量による厳密な変換）
    vec3 S = p1Blackbody(g * uDiskTempDisplay * tShape) * uDiskEmission;
    col += trans * S * (1.0 - att);
  } else if (uBand == 1) {
    // Hα 線（656.3 nm）：再結合放射 ∝ ρ²、線強度 ∝ g⁴、狭帯域フィルター（σ = 2%）が λ0/g を選別 [APPROXIMATION]
    float dl = 1.0 / g - 1.0;
    float filt = exp(-0.5 * dl * dl / (0.02 * 0.02));
    float j = density * density / (uDiskOpacity * uDiskOpacity) * filt * g * g * g * g;
    col += trans * vec3(j * L * 1.6);
  } else {
    // 熱放射の単色輝度 B_ν(ν_band; gT_phys) / B_ν(ν_band; T_ref)
    float S = p1PlanckRatio(uBandTheta, g * uDiskTempPhys * tShape, uDiskTempRef);
    col += trans * vec3(S * (1.0 - att));
  }
  trans *= att;
}

// ───────── 惑星（俯瞰モード） ─────────
vec3 planetShade(vec3 hit, vec3 c, vec3 rayDir, vec3 q, float eInf, float tRet) {
  vec3 n = normalize(hit - c);
  vec3 rp = normalize(c);
  vec3 tp = cross(uPlanetN, rp);
  // 潮汐固定の天体座標系（BH 方向が常に同じ）
  vec3 local = vec3(dot(n, rp), dot(n, tp), dot(n, uPlanetN));
  vec3 L = -rp;
  float ndl = dot(n, L);
  float cont = p1FbmRot(local * 1.1 + vec3(4.0, 1.0, 2.0), 6);
  float land = smoothstep(0.5, 0.535, cont);
  float relief = p1FbmRot(local * 4.0 + 3.0, 4);
  float clouds = smoothstep(0.5, 0.72, p1FbmRot(local * 1.9 + vec3(9.0, tRet * 0.0015, 2.0), 6));
  vec3 ocean = vec3(0.012, 0.035, 0.075);
  vec3 ground = mix(vec3(0.14, 0.12, 0.085), vec3(0.07, 0.10, 0.055), smoothstep(0.4, 0.6, relief));
  vec3 albedo = mix(ocean, ground, land);
  albedo = mix(albedo, vec3(0.78, 0.8, 0.82), clouds * 0.9);
  float lit = max(ndl, 0.0);
  vec3 viewDir = -rayDir;
  vec3 hv = normalize(L + viewDir);
  float spec = pow(max(dot(n, hv), 0.0), 80.0) * (1.0 - land) * (1.0 - clouds) * lit * 2.5;
  vec3 light = (uBand == 0) ? uDiskLight : vec3(dot(uDiskLight, vec3(0.2126, 0.7152, 0.0722)) * 0.3);
  vec3 colr = albedo * light * lit + light * spec;
  // 夜側の灯り（演出）
  float night = smoothstep(0.05, -0.2, ndl);
  float city = land * (1.0 - clouds) * smoothstep(0.6, 0.72, p1FbmRot(local * 7.0 + 2.0, 3)) * night;
  if (uBand == 0) colr += vec3(1.0, 0.6, 0.28) * city * 0.35;
  // 大気のリム（レイリー散乱の演出）
  float mu = max(dot(n, viewDir), 0.0);
  float rim = pow(1.0 - mu, 4.0) * smoothstep(-0.35, 0.35, ndl);
  colr += (uBand == 0 ? vec3(0.22, 0.48, 1.0) : vec3(0.2)) * rim * dot(light, vec3(0.33)) * 0.9;
  // 惑星表面の運動による周波数比（剛体的に BH まわりを Ω_p で回転）。反射光の明るさを g³ で補正 [APPROXIMATION]
  float R = max(length(c), 1.6);
  float ut = 1.0 / sqrt(max(1.0 - 1.5 / R, 1e-3));
  float g = 1.0 / max(ut * (eInf + uPlanetOmega * dot(q, cross(uPlanetN, hit))), 1e-6);
  return colr * g * g * g;
}

// ───────── 地表視点 ─────────
float skyline(float az) {
  vec3 p = vec3(cos(az), sin(az), 0.0) * 1.3;
  float m = p1FbmRot(p + vec3(0.3, 0.7, 0.1), 5);
  float ridge = 1.0 - abs(2.0 * p1FbmRot(p * 2.3 + vec3(1.7, 0.2, 0.9), 4) - 1.0);
  return 0.006 + 0.055 * smoothstep(0.38, 0.82, m) + 0.012 * ridge * ridge;
}

vec3 groundShade(float elevA, float az, float sky, float ign) {
  float below = sky - elevA;
  float azBh = atan(dot(uBhDirLocal, uLocalEast), dot(uBhDirLocal, uLocalNorth));
  float facing = 0.5 + 0.5 * cos(az - azBh);
  vec3 light = uDiskLightAtmo;
  vec3 g = vec3(0.010, 0.0095, 0.0085) * light * (0.25 + 1.2 * facing * facing);
  // 遠景のかすみ（大気遠近法）
  float haze = exp(-below * 22.0);
  g = mix(g, light * vec3(0.05, 0.06, 0.09) * (0.4 + facing), haze * 0.55);
  // 稜線のリムライト（BH 側）
  float rim = exp(-below / 0.0016) * pow(facing, 3.0);
  g += light * rim * 0.12;
  // 遠方の夜景の灯り（演出）
  vec2 cg = vec2(az * 520.0, log(max(below, 1e-4)) * 70.0);
  vec2 cell = floor(cg);
  float h = p1Hash13(vec3(cell, 3.0));
  if (h > 0.955 && below > 0.0025 && below < 0.16) {
    vec2 ctr = vec2(p1Hash13(vec3(cell, 5.0)), p1Hash13(vec3(cell, 7.0))) * 0.6 + 0.2;
    float dd = length(fract(cg) - ctr);
    float lamp = exp(-dd * dd / 0.012) * (0.4 + 2.0 * pow(p1Hash13(vec3(cell, 9.0)), 4.0));
    g += vec3(1.0, 0.62, 0.3) * lamp * (1.0 - smoothstep(0.03, 0.16, below)) * 0.7;
  }
  if (uBand != 0) g = vec3(dot(g, vec3(0.2126, 0.7152, 0.0722)));
  return g;
}

void main() {
  vec2 ndc = vNdc + uJitterNdc;
  vec3 d = normalize(uCamForward + ndc.x * uTanHalfFov * uAspect * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  float ign = p1Ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));

  // 地表視点：観測者系（惑星と共動）での地形の遮蔽
  bool isGround = false;
  float elevA = 0.0;
  float az = 0.0;
  float sky = -10.0;
  if (uSurfaceMode > 0.5) {
    elevA = asin(clamp(dot(d, uLocalUp), -1.0, 1.0));
    az = atan(dot(d, uLocalEast), dot(d, uLocalNorth));
    sky = skyline(az) - uHorizonDip;
    isGround = elevA < sky;
  }

  // 光子の 4 元運動量 k = u − d^i e_i（E_obs = 1）→ 添字を下げる。地平面内側では E_∞ ≤ 0 があり得るので割らない（1B）。
  vec4 k = uObsU - d.x * uObsEx - d.y * uObsEy - d.z * uObsEz;
  vec3 x = uObsPos;
  float r0 = length(x);
  vec3 v0 = -x / (r0 * sqrt(r0));
  float kTlow = (-1.0 + dot(v0, v0)) * k.x - dot(v0, k.yzw);
  vec3 kSlow = -v0 * k.x + k.yzw;
  float eInf = -kTlow;
  vec3 q = -kSlow;
  // 無限遠の静止光源（星）に対する周波数比。E_∞ ≤ 0 の光線は無限遠から来ない（steps = 0 → 暗黒）。
  float gObs = 1.0 / max(eInf, 1e-6);
  float qBlowup = 625.0 * max(eInf * eInf, 1.0);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  int fate = 0; // 0: 飛行中, 1: 捕獲, 2: 脱出, 3: 不透明（惑星・円盤）
  float tBack = 0.0;
  int volSamples = 0;
  int steps = (isGround || eInf <= 0.0) ? 0 : uMaxSteps;
  // 懐中時計の文字盤（当たった光線だけ、ループの後で模様を付ける：画素の大きさを微分で取るため）
  bool pHit = false;
  vec2 pUV = vec2(0.0);
  float pTau = 0.0;
  vec3 pE = vec3(0.0);

  for (int i = 0; i < MAX_STEPS_CAP; i++) {
    if (i >= steps) break;
    float r = length(x);
    if (uInsideMode < 0.5) {
      // 外部の観測者：1A の高速判定（地平面の手前 r < 1.03、または |q| の発散 = 過去地平面への漸近）
      if (r < 1.03 || dot(q, q) > qBlowup) { fate = 1; break; }
    } else {
      // 内部・地平面通過中の観測者：r = 1 で止めずに積分（PG は r = 1 で正則）。逆追跡の光線は内部で必ず r が増えるので
      // r < 0.08 は数値的な保険。暗黒になるのは過去地平面へ漸近する光線（|q| の発散）だけ。
      if (r < 0.08 || dot(q, q) > qBlowup) { fate = 1; break; }
    }
    vec3 k1x; vec3 k1q; float a1;
    pgDeriv(x, q, eInf, k1x, k1q, a1);
    if (r > uEscapeRadius && dot(x, k1x) > 0.0) { fate = 2; break; }

    float horizonDist;
    if (uInsideMode < 0.5) {
      horizonDist = r < 2.2 ? min(max(r - 1.0, 0.008) * 0.4, max(r - 0.6, 0.15)) : max(r - 0.6, 0.15);
    } else {
      // 地平面通過から内部まで滑らかな刻み（r = 1 で縮めない）
      horizonDist = r < 1.5 ? max(r * 0.14, 0.008) : max(r - 0.6, 0.15);
    }
    float stepLen = uStepScale * horizonDist * (1.0 + 0.012 * r);
    if (r > uDiskOuter + 2.5) {
      stepLen *= 1.0 + 0.05 * (r - (uDiskOuter + 2.5));
      if (uPlanetEnabled > 0.5 && abs(r - uPlanetOrbitRadius) < uPlanetRadius + 3.0) {
        stepLen = min(stepLen, uPlanetRadius * 1.4);
      }
    }
    bool inSlab = false;
    if (uDiskEnabled > 0.5 && r > uDiskInner - 1.2 && r < uDiskOuter + 3.0 && volSamples < uMaxVolumeSamples) {
      float H = diskHalfThickness(r);
      float dy = abs(x.y) - 3.2 * H;
      if (dy > 0.0) {
        stepLen = min(stepLen, max(dy, uVolumeStep * H));
      } else {
        stepLen = min(stepLen, uVolumeStep * H);
        inSlab = true;
      }
    }
    float h = stepLen / max(length(k1x), 1e-6);

    vec3 xn;
    vec3 qn;
    float dT;
    if (r <= 12.0) {
      // 強重力場（光子球・ISCO・地平面近傍）は RK4 で厳密に追う
      vec3 k2x; vec3 k2q; float a2;
      pgDeriv(x + 0.5 * h * k1x, q + 0.5 * h * k1q, eInf, k2x, k2q, a2);
      vec3 k3x; vec3 k3q; float a3;
      pgDeriv(x + 0.5 * h * k2x, q + 0.5 * h * k2q, eInf, k3x, k3q, a3);
      vec3 k4x; vec3 k4q; float a4;
      pgDeriv(x + h * k3x, q + h * k3q, eInf, k4x, k4q, a4);
      xn = x + h / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
      qn = q + h / 6.0 * (k1q + 2.0 * k2q + 2.0 * k3q + k4q);
      dT = h / 6.0 * (a1 + 2.0 * a2 + 2.0 * a3 + a4);
    } else {
      // 遠方領域は RK2（中点法）で計算量を半減
      vec3 k2x; vec3 k2q; float a2;
      pgDeriv(x + 0.5 * h * k1x, q + 0.5 * h * k1q, eInf, k2x, k2q, a2);
      xn = x + h * k2x;
      qn = q + h * k2q;
      dT = h * a2;
    }

    // 惑星（遅延時刻での位置）
    if (uPlanetEnabled > 0.5 && abs(r - uPlanetOrbitRadius) < uPlanetRadius + 1.3 * stepLen + 0.5) {
      float ph = uPlanetPhase - uPlanetOmega * (tBack + 0.5 * dT);
      vec3 c = uPlanetOrbitRadius * (cos(ph) * uPlanetE1 + sin(ph) * uPlanetE2);
      float t = segSphere(x, xn, c, uPlanetRadius);
      if (t >= 0.0) {
        vec3 hit = mix(x, xn, t);
        col += trans * planetShade(hit, c, normalize(xn - x), q, eInf, uTime - tBack - t * dT);
        trans = 0.0;
        fate = 3;
        break;
      }
    }

    // 時計のビーコン（放射時刻での位置）。黒体 B_ν(ν; gT) で周波数比 g を厳密に反映（I_ν/ν³ 不変）
    if (uProbeCount > 0) {
      bool hitProbe = false;
      for (int pi = 0; pi < MAX_PROBES; pi++) {
        if (pi >= uProbeCount) break;
        float rMax = (uProbeKind[pi] == 2) ? 1e9 : uProbeR0[pi];
        if (r > rMax + uProbeRadius + 1.5 * stepLen + 0.5) continue;
        float a = uProbeAge[pi] - (tBack + 0.5 * dT);
        vec3 c; float tau; float eEmit;
        if (!probeState(pi, a, q, eInf, c, tau, eEmit)) continue;
        float t = segSphere(x, xn, c, uProbeRadius);
        if (t < 0.0) continue;
        vec2 uv = probeDialUV(mix(x, xn, t) - c, normalize(xn - x));
        if (!probeWatchShape(uv)) continue;
        float g = 1.0 / max(eEmit, 1e-6);
        vec3 e;
        if (uBand == 0) e = p1Blackbody(g * uProbeTemp) * uProbeEmission;
        else e = vec3(p1PlanckRatio(uBandTheta, g * uProbeTemp, uProbeTemp));
        pHit = true;
        pUV = uv;
        pTau = tau;
        pE = trans * e;
        trans = 0.0;
        fate = 3;
        hitProbe = true;
        break;
      }
      if (hitProbe) break;
    }

    // ボリューム円盤：ステップ内の位置を IGN＋黄金比でジッタ（層状バンディングの除去）
    if (inSlab) {
      float fr = fract(ign + float(i) * 0.618034);
      vec3 ps = mix(x, xn, fr);
      vec3 qs = mix(q, qn, fr);
      diskSample(ps, qs, uTime - tBack - fr * dT, length(xn - x), eInf, col, trans);
      volSamples++;
      if (trans < 0.015) { fate = 3; break; }
    }

    x = xn;
    q = qn;
    tBack += dT;
  }

  // 最終方向（脱出方向）と、レンズ込みのピクセルフットプリント（光線微分）
  vec3 dxF; vec3 dqF; float aF;
  pgDeriv(x, q, eInf, dxF, dqF, aF);
  vec3 skyDir = normalize(dxF);
  float fp = max(length(dFdx(skyDir)), length(dFdy(skyDir)));
  fp = clamp(fp, uPixelAngle * 0.2, 0.06);

  if (fate == 0) fate = (dot(x, dxF) > 0.0 && steps > 0) ? 2 : (steps > 0 ? 1 : 0);

  // 文字盤：隣の画素との uv の差が画素の大きさ（レンズ込み）。縁の画素は隣が外れて大きくなる → 粗い描き方になるだけ
  vec2 pfw = fwidth(pUV);
  if (pHit) col += pE * probeDial(pUV, pTau, clamp(max(pfw.x, pfw.y), 2e-3, 0.5));

  if (!isGround && fate == 2) {
    vec4 scint = vec4(0.0);
    if (uSurfaceMode > 0.5 && uBand == 0) {
      float X = p1Airmass(elevA);
      float sI = p1ScintIndex(X);
      scint = vec4(sqrt(log(1.0 + sI * sI)), p1ScintChroma(X), uRealTime, 0.0);
    }
    vec3 s = p1Sky(skyDir, fp, uPixelAngle, gObs, uBand, scint);
    if (uShowGrid > 0.5 && uBand == 0) s += p1Grid(skyDir, fp);
    col += trans * s;
  }

  if (uSurfaceMode > 0.5) {
    if (isGround) {
      col = groundShade(elevA, az, sky, ign);
    } else if (uBand == 0) {
      // 大気：観測者（海抜 0、惑星の半径 = 1 の局所座標 (東, 上, 北)）から上端までの単散乱 + 多重散乱（表）。
      // 光源は BH の見かけの方向の円盤の光（大気の上端での色 uDiskLight）。星の光は透過率で減る [APPROXIMATION]
      vec3 dl = vec3(dot(d, uLocalEast), max(dot(d, uLocalUp), 0.002), dot(d, uLocalNorth));
      dl = normalize(dl);
      vec3 sl = normalize(vec3(dot(uBhDirLocal, uLocalEast), dot(uBhDirLocal, uLocalUp), dot(uBhDirLocal, uLocalNorth)));
      vec3 ro = vec3(0.0, 1.0 + 1e-6, 0.0);
      vec3 T;
      vec3 ins = at_scatter(ro, dl, 0.0, at_sphere(ro, dl, AT_TOP).y, sl, uAtmoSteps, 2, T);
      // 表示の明るさの単位は以前の解析近似と同程度（放射輝度 / 放射照度 × 光の色）
      col = col * T + ins * uDiskLight;
    }
  }

  col = max(col, vec3(0.0));
  if (uEncodeLdr > 0.5) col = col / (1.0 + col);
  fragColor = vec4(col, 1.0);
}
`;

export interface BhPhase1Uniforms {
  [uniform: string]: THREE.IUniform;
}

/** レイトレーサー本体（フルスクリーン 1 パス）。HDR レンダーターゲットに描く。 */
export class BhPhase1Raytracer {
  readonly uniforms: BhPhase1Uniforms;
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
      uObsU: v4(),
      uObsEx: v4(),
      uObsEy: v4(),
      uObsEz: v4(),
      uTime: n(0),
      uRealTime: n(0),
      uInsideMode: n(0),
      uMaxSteps: n(400),
      uStepScale: n(0.05),
      uEscapeRadius: n(400),
      uBand: n(0),
      uBandTheta: n(1),
      uShowGrid: n(0),
      uEncodeLdr: n(0),
      uSkyCube: { value: null },
      // 実在の星表（ADR 0028）
      ...skyCatalogUniforms,
      uSkyCubeLdr: n(0),
      uDiskEnabled: n(1),
      uDiskInner: n(3),
      uDiskOuter: n(8.5),
      uDiskFluxPeak: n(PAGE_THORNE_PEAK_FLUX),
      uDiskTempDisplay: n(9000),
      uDiskTempPhys: n(1e7),
      uDiskTempRef: n(1.5e7),
      uDiskOpacity: n(3.5),
      uDiskEmission: n(0.8),
      uDiskH0: n(0.05),
      uDiskH1: n(0.045),
      uVolumeStep: n(0.55),
      uShearPeriod: n(40),
      uMaxVolumeSamples: n(96),
      uFbmOctaves: n(4),
      uPlanetEnabled: n(1),
      uPlanetRadius: n(0.28),
      uPlanetOrbitRadius: n(10),
      uPlanetOmega: n(0),
      uPlanetPhase: n(0),
      uPlanetE1: v3(1, 0, 0),
      uPlanetE2: v3(0, 0, -1),
      uPlanetN: v3(0, 1, 0),
      uDiskLight: v3(1, 1, 1),
      uSurfaceMode: n(0),
      uHorizonDip: n(0.03),
      uLocalUp: v3(0, 1, 0),
      uLocalNorth: v3(0, 0, -1),
      uLocalEast: v3(1, 0, 0),
      uBhDirLocal: v3(0, 0, -1),
      uAtmoTau: v3(0.03, 0.07, 0.17),
      uDiskLightAtmo: v3(1, 1, 1),
      uAtmoSteps: n(ATMOSPHERE_STEPS.medium),
      // 円盤の光は広がった光源：地平線に沈むときのぼかしの幅を約 15° とする [APPROXIMATION]
      uAtSunRadius: n(0.26),
      ...atmosphereUniforms(EARTH_ATMOSPHERE),
      uProbeCount: n(0),
      uProbeKind: { value: [-1, -1, -1, -1] },
      uProbeE1: { value: [0, 1, 2, 3].map(() => new THREE.Vector3(1, 0, 0)) },
      uProbeE2: { value: [0, 1, 2, 3].map(() => new THREE.Vector3(0, 1, 0)) },
      uProbeR0: { value: [2, 2, 2, 2] },
      uProbeAge: { value: [0, 0, 0, 0] },
      uProbeEndAge: { value: [0, 0, 0, 0] },
      uProbeLutSpan: { value: [1, 1, 1, 1] },
      uProbeLut: { value: null },
      uProbeRadius: n(0.12),
      uProbeTemp: n(8000),
      uProbeEmission: n(3),
      uProbeTick: n(2),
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
   * レンダーターゲットの一部（ピクセル矩形）だけに描く（画面分割, Milestone 1B）。
   * 注意：three.js はレンダーターゲットへの描画時、renderer.setViewport / setScissor（既定フレームバッファ用で
   * pixelRatio が掛かる）ではなく target.viewport / target.scissor / target.scissorTest を setRenderTarget 時に適用する。
   * そのためターゲット側に（実ピクセル単位で）設定してから描き、描画後は全面・シザー無効に戻す
   * （ポストプロセスの他のパスや次フレームの全面描画を壊さない）。
   * 呼び出し前に、その半分の観測者の uniform（uObsPos, uObsU/Ex/Ey/Ez, uAspect, uInsideMode 等）を設定しておくこと。
   */
  renderViewport(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, x: number, y: number, width: number, height: number): void {
    this.renderRegion(renderer, target, { x, y, width, height }, { x, y, width, height });
  }

  /**
   * 撮影モード（1C）：viewport（NDC の写像を決める矩形）は変えずに、scissor の矩形（横帯ストリップ）だけを描く。
   * 1 回のドローコールの GPU 時間を分割して Windows の TDR（既定 2 秒）を避けるため。scissor は導関数
   * （dFdx/dFdy：光線微分のフットプリント）の計算に影響しないので、帯の境目に継ぎ目は出ない。
   */
  renderRegion(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
    viewport: { x: number; y: number; width: number; height: number },
    scissor: { x: number; y: number; width: number; height: number },
  ): void {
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
