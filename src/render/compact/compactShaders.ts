/**
 * 白色矮星・褐色矮星・ガス惑星とリングの GLSL ES 3.00（THREE.GLSL3）。
 *
 * 座標系・単位系：長さは天体の（赤道）半径 = 1。天体中心が原点、自転軸 +y、環は y = 0 面。
 * 経度 φ は x = sin φ, z = cos φ。uTime は表示時間 [s]。温度は K。
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 * 可視光以外の帯域は無彩色の強度を出力し、色は HdrPostPipeline の偽色ランプが付ける。
 *
 * 出典・区分：
 *   - 黒体の色と帯域ごとの輝度比：Planck の法則 [ESTABLISHED / APPROXIMATION]（単一温度の黒体とみなす）
 *   - 白色矮星の周縁減光：2 次則の代表的な係数 [APPROXIMATION]。表面の模様は演出 [ILLUSTRATIVE]
 *   - 褐色矮星の雲・渦・雲の裂け目、可視光の露出圧縮：演出 [ILLUSTRATIVE]
 *   - ガス惑星の帯・渦・大気の縁の色：演出 [ILLUSTRATIVE]
 *   - 環の区分と光学的厚さ：土星型は src/physics/compactCatalog.ts RING_SEGMENTS、木星・天王星・海王星型は src/physics/ringSystems.ts（ADR 0095）[OBSERVED の代表値]。土星型の微細構造は演出
 *   - 環の透過と影：一様な薄い層の exp(−τ/|cos|)（多重散乱を無視）[APPROXIMATION]
 *   - 環の明るさ：薄い層の単散乱の I/F（反射・拡散透過）、氷の粒の後方散乱と塵の前方散乱（src/physics/ringScattering.ts）[APPROXIMATION]
 *   - 環の粒子：円ケプラー軌道 φ(t) = φ₀ + Ω₁ a^(−3/2) t [ESTABLISHED]。大きさは誇張 [ILLUSTRATIVE]
 */
import { RING_SEGMENTS } from '../../physics/compactCatalog';
import { RING_AID, ringBands, ringExtent, ringParticles } from '../../physics/ringSystems';
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_PLANET_MAPS } from '../rocky/planetMapTexture';
import { GLSL_ICE_GIANT } from './iceGiantGlsl';

const f = (v: number) => v.toFixed(8);

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
uniform float uEncodeLdr;
uniform int uBand;
uniform float uBandTheta;
layout(location = 0) out highp vec4 fragColor;

vec4 compactOutput(vec3 c, float a) {
  c = max(c, vec3(0.0));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}

// +y まわりの回転（経度が a だけ増える）
vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
`;

/** 帯状ジェットの差動回転を有限に保つ 2 位相ブレンド（uTime のみで決まるので撮影で再現できる） */
const FLOW = /* glsl */ `
const float FLOW_PERIOD = 40.0;
// x：位相 0 の経過時間、y：位相 1 の経過時間、z：位相 1 の重み
vec3 flowPhases() {
  float a = fract(uTime / FLOW_PERIOD);
  float b = fract(uTime / FLOW_PERIOD + 0.5);
  return vec3((a - 0.5) * FLOW_PERIOD, (b - 0.5) * FLOW_PERIOD, abs(2.0 * a - 1.0));
}
`;

/** 木星・天王星・海王星型の環の帯（ADR 0095）：(内縁, 外縁, 垂直に見た不透明度 1 − e^(−τ))。種類ごとに続けて並べる */
const RING_KIND_BANDS = ([2, 3, 4] as const).map((k) => ringBands(k));
const RING_BAND_OFFSETS = RING_KIND_BANDS.map((_, i) => RING_KIND_BANDS.slice(0, i).reduce((n, b) => n + b.length, 0));
const RING_BAND_ALL = RING_KIND_BANDS.flat();
const RING_BAND_MAXN = Math.max(...RING_KIND_BANDS.map((b) => b.length));
/** GLSL の浮動小数（10⁻⁸ の τ も桁を落とさない指数表記） */
const fe = (v: number) => v.toExponential(7);
const ringKindGlsl = (fn: (k: 1 | 2 | 3 | 4) => number) => `kind == 1 ? ${fe(fn(2))} : kind == 2 ? ${fe(fn(3))} : kind == 3 ? ${fe(fn(4))} : ${fe(fn(1))}`;

export const RING_TAU = /* glsl */ `
float ringTauBase(float r) {
  if (r < ${f(RING_SEGMENTS[0].inner)}) return 0.0;
${RING_SEGMENTS.map((s) => `  if (r < ${f(s.outer)}) return ${f(s.tau)};`).join('\n')}
  return 0.0;
}
// detail：微細構造の強さ（遠方ではエイリアスを避けて 0 に近づける）
float ringTau(float r, float detail) {
  float fine = p1Noise(vec3(r * 3.7, 0.13, 0.71)) - 0.5;
  float finer = p1Noise(vec3(r * 17.3, 0.57, 0.29)) - 0.5;
  return ringTauBase(r) * clamp(1.0 + detail * (1.1 * fine + 0.9 * finer), 0.15, 2.0);
}
// 環の 4 つの値 rp = (内径比, 外径比, 光学的厚さ倍率, 氷の割合 + 2 × 種類)。種類は 0 土星型・1 木星型・2 天王星型・3 海王星型（ADR 0095、src/physics/ringSystems.ts）
// 「見やすく」の補助（+ 8、withRingAid）が入っていれば、細い環を画素の 1.5 倍まで太らせ、淡い塵の環を濃くする [ILLUSTRATIVE]
int ringKindOf(vec4 rp) { return int(floor(mod(rp.w, 8.0) * 0.5)); }
float ringIceOf(vec4 rp) { float w = mod(rp.w, 8.0); return clamp(w - 2.0 * floor(w * 0.5), 0.0, 1.0); }
bool ringAidOf(vec4 rp) { return rp.w >= 8.0; }
const vec3 RING_BANDS[${RING_BAND_ALL.length}] = vec3[](
${RING_BAND_ALL.map((b) => `  vec3(${fe(b.inner)}, ${fe(b.outer)}, ${fe(1 - Math.exp(-b.tau))})`).join(',\n')}
);
// 木星・天王星・海王星型：画素の幅 dr で平均した光学的厚さ τ_eff = −ln(1 − Σ 重なりの割合 × (1 − e^(−τ)))（ringSystems.ts の ringTauFiltered と同じ式）。
// 画素より細い環も光の量（等価幅）を保つ
float ringTauBands(int kind, float r, float dr, bool aid) {
  int off = kind == 1 ? ${RING_BAND_OFFSETS[0]} : kind == 2 ? ${RING_BAND_OFFSETS[1]} : ${RING_BAND_OFFSETS[2]};
  int n = kind == 1 ? ${RING_KIND_BANDS[0].length} : kind == 2 ? ${RING_KIND_BANDS[1].length} : ${RING_KIND_BANDS[2].length};
  float gain = kind == 1 ? ${fe(RING_AID.gain[2])} : kind == 2 ? ${fe(RING_AID.gain[3])} : ${fe(RING_AID.gain[4])};
  float h = max(dr, 1e-6) * 0.5;
  float o = 0.0;
  // break のあるループは D3D のコンパイラが展開しない（ADR 0051 §8）
  for (int i = 0; i < ${RING_BAND_MAXN}; i++) {
    if (i >= n) break;
    vec3 b = RING_BANDS[off + i];
    float bo = b.z;
    if (aid) {
      // 見やすく：幅を画素の ${RING_AID.minWidthPx} 倍以上に、τ < ${RING_AID.thinTau} の淡い帯は gain 倍（上限 ${RING_AID.maxTau}）
      float c = 0.5 * (b.x + b.y);
      float hw = max(0.5 * (b.y - b.x), ${f(RING_AID.minWidthPx * 0.5)} * dr);
      b.xy = vec2(c - hw, c + hw);
      if (bo < ${f(RING_AID.thinTau)}) bo = min(bo * gain, ${f(RING_AID.maxTau)});
    }
    o += max(0.0, min(b.y, r + h) - max(b.x, r - h)) / (2.0 * h) * bo;
  }
  // 見やすくで太らせた細い環が遠くで重なっても、塗りつぶしの円環にしない（不透明度の上限 ${RING_AID.maxCover}）
  if (aid) o = min(o, ${f(RING_AID.maxCover)});
  // 淡い環（τ ~ 10⁻⁸〜10⁻⁵）は −ln(1 − o) が float の桁落ちで崩れるので o のまま（τ ≈ o）
  return o < 1e-3 ? o : -log(max(1.0 - min(o, 0.999999), 1e-6));
}
// 環の光学的厚さ。dr は画素が環の面で覆う半径の幅（赤道半径の単位）。影など画素によらない所は負の値（−0.02 前後）で、
// その大きさで平均し、見やすくの補助を掛けない（細い環を太らせた影が惑星に落ちないように）。
// 土星型は RING_SEGMENTS の分布と微細構造（dr が大きいほど弱める）、ほかは種類ごとの帯を内径〜外径に伸び縮みさせる
float ringTauScaled(float r, float drIn, vec4 rp) {
  float dr = abs(drIn);
  bool aid = drIn > 0.0 && ringAidOf(rp);
  float rIn = rp.x;
  float rOut = max(rp.y, rIn + 0.08);
  int kind = ringKindOf(rp);
  if (rp.z <= 0.0 || r < rIn - dr || r > rOut + dr) return 0.0;
  float u = (r - rIn) / (rOut - rIn);
  if (kind == 0) {
    if (r < rIn || r > rOut) return 0.0;
    float rRef = mix(${f(RING_SEGMENTS[0].inner)}, ${f(RING_SEGMENTS[RING_SEGMENTS.length - 1].outer)}, u);
    return ringTau(rRef, 1.0 - smoothstep(0.004, 0.02, dr)) * rp.z;
  }
  float kIn = ${ringKindGlsl((k) => ringExtent(k as 2 | 3 | 4).inner)};
  float kOut = ${ringKindGlsl((k) => ringExtent(k as 2 | 3 | 4).outer)};
  float sc = (kOut - kIn) / (rOut - rIn);
  return ringTauBands(kind, mix(kIn, kOut, u), dr * sc, aid) * rp.z;
}
vec3 ringTint(float r, vec4 rp) {
  float rIn = rp.x;
  float rOut = max(rp.y, rIn + 0.08);
  float u = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
  int kind = ringKindOf(rp);
  float ice = ringIceOf(rp);
  // 木星型は赤みの塵、天王星型は無彩色の暗い粒、海王星型は少し赤い（明るさは粒の反射率 ringAlbedoPhase の側）[APPROXIMATION]
  if (kind != 0) {
    vec3 c = kind == 1 ? vec3(0.90, 0.72, 0.55) : kind == 2 ? vec3(0.80, 0.80, 0.80) : vec3(0.85, 0.76, 0.66);
    return mix(c, vec3(0.92, 0.88, 0.82), ice);
  }
  float rRef = mix(${f(RING_SEGMENTS[0].inner)}, ${f(RING_SEGMENTS[RING_SEGMENTS.length - 1].outer)}, u);
  float t = p1Noise(vec3(r * 2.3, 0.77, 0.33));
  vec3 icy = mix(vec3(0.55, 0.46, 0.38), vec3(0.92, 0.84, 0.70), smoothstep(1.45, 1.65, rRef));
  icy = mix(icy, vec3(0.74, 0.73, 0.70), smoothstep(1.98, 2.05, rRef));
  vec3 rocky = mix(vec3(0.32, 0.29, 0.27), vec3(0.50, 0.45, 0.40), smoothstep(0.2, 0.7, u));
  return mix(rocky, icy, ice) * (0.8 + 0.4 * t);
}
// ヘニー・グリーンスタインの位相関数（全立体角の平均が 1）
float ringHG(float c, float g) { return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5); }
// ϖP（大きな粒の後方散乱と塵の前方散乱の 2 種、ringScattering.ts・ringSystems.ts の ringParticles）。cosTh は散乱角の余弦（光線の向き・太陽の向きの内積、前方散乱で +1）
float ringAlbedoPhase(float tau, float cosTh, vec4 rp) {
  int kind = ringKindOf(rp);
  float bigA = ${ringKindGlsl((k) => ringParticles(k).bigAlbedo)};
  float dustA = ${ringKindGlsl((k) => ringParticles(k).dustAlbedo)};
  float thin = ${ringKindGlsl((k) => ringParticles(k).dustThinTau)};
  float fd = tau < thin ? ${ringKindGlsl((k) => ringParticles(k).dustThin)} : ${ringKindGlsl((k) => ringParticles(k).dustThick)};
  return (1.0 - fd) * bigA * ringHG(cosTh, ${f(ringParticles(1).bigG)}) + fd * dustA * ringHG(cosTh, ${f(ringParticles(1).dustG)});
}
// 惑星の照り返し（表示の下限）の倍率：大きな粒の反射率の土星型との比（暗い環で下限だけが目立たないように）
float ringAmbientScale(vec4 rp) {
  int kind = ringKindOf(rp);
  return (${ringKindGlsl((k) => ringParticles(k).bigAlbedo)}) / ${f(ringParticles(1).bigAlbedo)};
}
// 薄い層の単散乱の I/F（ringScattering.ts の ringIF と同じ式）：照らされた面は反射、裏面は拡散透過
float ringIF(float tau, float mu, float mu0, bool litSide, float wP) {
  if (litSide) return wP * mu0 / (4.0 * (mu + mu0)) * (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0)));
  if (abs(mu - mu0) < 1e-4) return wP * mu0 * tau / (4.0 * mu * mu) * exp(-tau / mu);
  return wP * mu0 / (4.0 * (mu - mu0)) * (exp(-tau / mu) - exp(-tau / mu0));
}
`;

/** 扁平楕円体（赤道半径 1、極半径 b）が p から太陽方向 l を遮るか。0：影、1：日向 */
const PLANET_SHADOW = /* glsl */ `
float planetShadow(vec3 p, vec3 l, float b) {
  vec3 o = vec3(p.x, p.y / b, p.z);
  vec3 d = vec3(l.x, l.y / b, l.z);
  float A = dot(d, d);
  float B = dot(o, d);
  float disc = B * B - A * (dot(o, o) - 1.0);
  if (disc <= 0.0 || B > 0.0) return 1.0;
  return 1.0 - smoothstep(0.0, 0.012 * A, disc);
}
`;

export const bodyVertex = /* glsl */ `
out vec3 vObj;
out vec3 vWorld;
void main() {
  vObj = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const whiteDwarfFragment = /* glsl */ `
${HEADER}
uniform float uTempK;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vObj);
  float mu = clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  float limb = 1.0 - 0.3 * (1.0 - mu) - 0.1 * (1.0 - mu) * (1.0 - mu);
  vec3 p = rotY(n, -0.05 * uTime);
  // 星震と対流の模様（温度の揺らぎ ±2%、演出）
  float cells = p1FbmRot(p * 5.0 + vec3(0.011, 0.017, 0.007) * uTime, 4) - 0.5;
  float seis = sin(9.0 * p.y + 1.7 * uTime) * sin(7.0 * atan(p.x, p.z + 1e-7) - 1.1 * uTime) * (1.0 - p.y * p.y);
  float dT = 0.05 * cells + 0.006 * seis;
  float T = uTempK * (1.0 + dT);

  vec3 col = vec3(0.0);
  if (uBand == 0) {
    col = p1BlackbodyChroma(T) * (1.0 + 3.0 * dT) * 0.85 * limb;
  } else if (uBand != 3) {
    col = vec3(p1PlanckRatio(uBandTheta, T, uTempK) * 0.8 * limb);
  }
  fragColor = compactOutput(col, 1.0);
}
`;

export const brownDwarfFragment = /* glsl */ `
${HEADER}
${FLOW}
uniform float uTempK;
in vec3 vObj;
in vec3 vWorld;

// c を中心に、距離に応じて c 軸まわりにねじる（渦嵐）
vec3 vortex(vec3 p, vec3 c, float size, float strength) {
  float d = acos(clamp(dot(p, c), -1.0, 1.0)) / size;
  if (d > 2.5) return p;
  float a = strength * exp(-d * d);
  return p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1.0 - cos(a));
}

// 雲の裂け目の深さ [0,1]
float cloudHoles(vec3 n, float tau) {
  float lat = asin(clamp(n.y, -1.0, 1.0));
  vec3 p = rotY(n, -(0.16 * uTime + 0.045 * cos(7.0 * lat) * tau));
  p = vortex(p, normalize(vec3(0.35, -0.38, 0.86)), 0.26, 3.2 + 0.12 * tau);
  p = vortex(p, normalize(vec3(-0.82, 0.45, -0.35)), 0.18, -2.8 - 0.12 * tau);
  float warp = p1FbmRot(p * 1.6 + vec3(4.2, 1.1, 0.3), 4) - 0.5;
  float y = p.y + 0.16 * warp;
  float belts = p1Noise(vec3(y * 1.35, 0.27, 0.61)) - 0.5;
  float fine = p1Fbm(vec3(p.x * 1.4, y * 4.5, p.z * 1.4), 5) - 0.5;
  return smoothstep(-0.08, 0.34, 1.1 * belts + 1.5 * fine);
}

void main() {
  vec3 n = normalize(vObj);
  float mu = clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  vec3 ph = flowPhases();
  float hole = mix(cloudHoles(n, ph.x), cloudHoles(n, ph.y), ph.z);
  float T = uTempK * mix(0.76, 1.27, hole);
  float limb = 0.45 + 0.55 * mu;

  vec3 col = vec3(0.0);
  if (uBand == 0) {
    float ratio = p1BlackbodyFull(T).a / max(p1BlackbodyFull(uTempK).a, 1e-12);
    col = p1BlackbodyChroma(T) * pow(max(ratio, 1e-6), 0.3) * 0.17 * limb;
  } else if (uBand == 4) {
    col = vec3(p1PlanckRatio(uBandTheta, T, uTempK) * 0.4 * limb);
  } else if (uBand != 3) {
    col = vec3(pow(max(p1PlanckRatio(uBandTheta, T, uTempK), 1e-6), 0.3) * 0.08 * limb);
  }
  fragColor = compactOutput(col, 1.0);
}
`;

export const gasGiantFragment = /* glsl */ `
${HEADER}
${FLOW}
${RING_TAU}
${GLSL_PLANET_MAPS}
${GLSL_ICE_GIANT}
uniform float uOblate;     // 極半径 / 赤道半径
uniform float uSpinRate;   // 表示上の自転角速度 [rad/s]
uniform float uMapMode;    // 0：作った模様、1：木星の画像、2：土星の縞（ADR 0050）、3 天王星・4 海王星・5 ほかの氷惑星（ADR 0058）
uniform vec3 uSunDir;
uniform vec4 uRingParams;
uniform float uAuroraKp;
uniform vec3 uAuroraPole;
uniform float uAuroraPalette;
uniform float uAuroraMode;
uniform vec3 uAuroraOffset;
uniform vec4 uAuroraSpot;
in vec3 vObj;
in vec3 vWorld;

// 高気圧の渦。sense = +1：外から見て反時計回り。戻り値は渦の内側の度合い
float spot(inout float lat, inout float lon, float lat0, float lon0, vec2 radii, float sense, float tau) {
  float dl = mod(lon - lon0 + P1_PI, P1_TWO_PI) - P1_PI;
  vec2 q = vec2(dl * cos(lat0), lat - lat0) / radii;
  float d2 = dot(q, q);
  if (d2 > 6.0) return 0.0;
  float a = -sense * (2.6 + 0.22 * tau) * exp(-0.9 * d2);
  q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
  lat = lat0 + q.y * radii.y;
  lon = lon0 + q.x * radii.x / cos(lat0);
  return exp(-d2 * d2 * 1.4);
}

// x：帯の明暗 [0,1]、y：大渦、z：小渦
vec3 atmosphere(vec3 n, float tau) {
  float lat = asin(clamp(n.y, -1.0, 1.0));
  // 自転する系の経度
  float lon = atan(n.x, n.z + 1e-7) - uSpinRate * uTime;
  // 渦は帯のジェットに流されない
  float s1 = spot(lat, lon, -0.39, 0.5, vec2(0.23, 0.12), 1.0, tau);
  float s2 = spot(lat, lon, 0.62, 3.2, vec2(0.12, 0.07), -1.0, tau);
  lon -= 0.03 * cos(13.0 * lat) * tau * (1.0 - max(s1, s2));
  vec3 p = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  float warp = p1FbmRot(p * 2.3 + vec3(1.7, 5.2, 0.4), 4) - 0.5;
  float turb = p1Fbm(vec3(p.x * 2.5, p.y * 9.0, p.z * 2.5), 5) - 0.5;
  float y = lat + 0.07 * warp + 0.05 * turb;
  float z = 0.5 + 0.26 * sin(17.0 * y) + 1.1 * (p1Noise(vec3(y * 1.9, 0.41, 0.17)) - 0.5) + 0.35 * turb;
  return vec3(clamp(z, 0.0, 1.0), s1, s2);
}

vec3 evalGasAurora(vec3 n, float mu, float mu0, bool isUv) {
  if (uAuroraKp <= 0.0) return vec3(0.0);
  float saAu = -uSpinRate * uTime;
  vec3 cAu = normalize(vec3(n.x, n.y * uOblate, n.z));
  vec3 qAu = vec3(cAu.x * cos(saAu) + cAu.z * sin(saAu), cAu.y, -cAu.x * sin(saAu) + cAu.z * cos(saAu));
  vec3 sunAu = vec3(uSunDir.x * cos(saAu) + uSunDir.z * sin(saAu), uSunDir.y, -uSunDir.x * sin(saAu) + uSunDir.z * cos(saAu));
  vec3 mAu = normalize(uAuroraPole);
  vec3 palCol = uAuroraPalette < 0.5 ? vec3(0.22, 0.95, 0.42)
    : uAuroraPalette < 1.5 ? vec3(0.95, 0.22, 0.72)
    : uAuroraPalette < 2.5 ? vec3(0.35, 0.88, 0.45)
    : uAuroraPalette < 3.5 ? mix(vec3(0.92, 0.34, 0.76), vec3(0.34, 0.95, 0.84), 0.35)
    : vec3(1.0, 0.84, 0.22);
  float rimAu = 0.4 + 1.2 * pow(1.0 - mu, 1.3);
  float dusk = isUv ? (0.75 + 0.25 * smoothstep(0.4, -0.3, mu0)) : (0.25 + 0.75 * smoothstep(0.25, -0.15, mu0));
  if (uAuroraMode > 2.5) {
    float nGl = 0.45 + 0.85 * p1FbmRot(qAu * 2.8 + vec3(uTime * 0.01), 2);
    float nw = isUv ? 0.55 + 0.45 * smoothstep(0.3, -0.3, dot(qAu, sunAu)) : smoothstep(0.18, -0.32, dot(qAu, sunAu));
    return palCol * (nw * nGl * rimAu * (0.08 + 0.05 * uAuroraKp));
  }
  if (uAuroraMode > 1.5) {
    float sb = 0.22 + 0.78 * smoothstep(0.28, -0.55, qAu.y);
    float pk = smoothstep(0.45, 0.74, p1FbmRot(qAu * 4.2, 3));
    return palCol * (sb * pk * dusk * rimAu * (0.14 + 0.08 * uAuroraKp));
  }
  vec3 qShift = (uAuroraMode > 0.5 && uAuroraMode < 1.5) ? normalize(qAu - uAuroraOffset) : qAu;
  vec3 spAu = normalize(sunAu - mAu * dot(sunAu, mAu) + 1e-6);
  vec3 ppAu = normalize(qShift - mAu * dot(qShift, mAu) + 1e-6);
  float phiAu = atan(dot(cross(spAu, ppAu), mAu), dot(spAu, ppAu));
  float latDeg = degrees(asin(clamp(abs(dot(qShift, mAu)), 0.0, 1.0)));
  float wM = 0.5 * (1.0 - cos(phiAu));
  float eqAu = (74.0 - 1.3 * uAuroraKp) * (1.0 - wM) + (68.0 - 1.8 * uAuroraKp) * wM;
  float widthAu = 3.8 + 0.45 * uAuroraKp;
  float xAu = (latDeg - eqAu) / widthAu;
  vec2 csAu = vec2(cos(phiAu), sin(phiAu));
  float oval = 0.0;
  if (xAu > -1.2 && xAu < 1.8) {
    float rays = 0.45 + 0.9 * p1FbmRot(vec3(csAu * 10.0, uTime * 0.015), 2);
    float asym = uAuroraMode > 0.5
      ? clamp(1.0 / pow(max(length(qAu - uAuroraOffset), 0.45), 1.25), 0.45, 2.2) * (0.45 + 0.85 * smoothstep(0.28, 0.72, p1FbmRot(vec3(csAu, 0.5) * 3.0, 2)))
      : 1.0;
    oval = exp(-xAu * xAu * 1.4) * rays * asym;
  }
  float spot = 0.0;
  if (uAuroraSpot.w > 0.0) {
    vec3 ioDir = normalize(uAuroraSpot.xyz);
    vec3 ioQ = vec3(ioDir.x * cos(saAu) + ioDir.z * sin(saAu), ioDir.y, -ioDir.x * sin(saAu) + ioDir.z * cos(saAu));
    vec3 ioP = normalize(ioQ - mAu * dot(ioQ, mAu) + 1e-6);
    float ioPhi = atan(dot(cross(spAu, ioP), mAu), dot(spAu, ioP));
    float dPhi = mod(phiAu - ioPhi + P1_PI, P1_TWO_PI) - P1_PI;
    float dLat = latDeg - 65.7;
    float core = exp(-(dLat * dLat) / 7.5 - (dPhi * dPhi) / 0.02);
    float wake = smoothstep(-0.04, 0.02, -dPhi) * smoothstep(0.55, 0.02, -dPhi) * exp(-(dLat * dLat) / 10.0) * 0.45;
    spot = (core + wake) * uAuroraSpot.w * 2.0;
  }
  return palCol * ((oval + spot) * dusk * rimAu * (0.12 + 0.07 * uAuroraKp));
}

void main() {
  vec3 n = normalize(vObj);
  vec3 N = normalize(vec3(vObj.x, vObj.y / uOblate, vObj.z));
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float mu0 = dot(N, uSunDir);

  vec3 ph = flowPhases();
  vec3 a = mix(atmosphere(n, ph.x), atmosphere(n, ph.y), ph.z);
  vec3 albedo = mix(vec3(0.52, 0.36, 0.21), vec3(0.93, 0.83, 0.60), a.x);
  albedo = mix(albedo, vec3(0.78, 0.66, 0.46), 0.35 * smoothstep(0.7, 1.0, a.x));
  albedo = mix(albedo, vec3(0.34, 0.38, 0.42), smoothstep(0.78, 0.97, abs(n.y)));
  albedo = mix(albedo, vec3(0.74, 0.32, 0.17), a.y);
  albedo = mix(albedo, vec3(0.97, 0.94, 0.84), a.z);
  if (uMapMode > 2.5) {
    // 天王星・海王星・ほかの氷惑星（ADR 0058）：淡い水色〜青。茶色の縞と赤い渦（木星の作った模様）は使わない
    float sa = -uSpinRate * uTime;
    vec3 c = normalize(vec3(n.x, n.y * uOblate, n.z));
    vec3 q = vec3(c.x * cos(sa) + c.z * sin(sa), c.y, -c.x * sin(sa) + c.z * cos(sa));
    albedo = iceGiantAlbedo(q, uMapMode);
  } else if (uMapMode > 1.5) {
    // 土星（ADR 0050）：Cassini の写真（PIA06193）から取った緯度の縞（惑星面の緯度）
    albedo = pmSaturn(N.y) * (0.97 + 0.06 * p1Noise(vec3(N.y * 180.0, 0.3, 0.7)));
  } else if (uMapMode > 0.5 && uPlanetMapsOn.y > 0.5) {
    // 木星（ADR 0050）：Cassini の全球の地図（PIA07782、惑星中心の緯度）を自転の系で
    float sa = -uSpinRate * uTime;
    vec3 c = normalize(vec3(n.x, n.y * uOblate, n.z));
    vec3 q = vec3(c.x * cos(sa) + c.z * sin(sa), c.y, -c.x * sin(sa) + c.z * cos(sa));
    albedo = pmJupiter(q, -1.0);
  }

  // 環の影：太陽方向の直線が y = 0 面と交わる半径
  float ringLight = 1.0;
  if (abs(uSunDir.y) > 1e-3) {
    float s = -vWorld.y / uSunDir.y;
    if (s > 0.0) ringLight = exp(-ringTauScaled(length(vWorld.xz + s * uSunDir.xz), -0.012, uRingParams) / abs(uSunDir.y));
  }
  float day = smoothstep(-0.04, 0.12, mu0) * (0.18 + 0.82 * max(mu0, 0.0));
  float limb = 0.55 + 0.45 * mu;
  float light = day * limb * ringLight;

  vec3 col = vec3(0.0);
  if (uBand == 0) {
    col = albedo * (1.15 * light + 0.006);
    float rim = pow(1.0 - mu, 3.0) * smoothstep(-0.15, 0.4, mu0);
    col += vec3(0.20, 0.38, 0.75) * rim * 0.55;
    col += evalGasAurora(n, mu, mu0, false);
  } else if (uBand == 4) {
    // 赤外線：雲の薄い暗帯ほど深部の熱が漏れる（演出）。夜側も光る
    col = vec3((0.08 + 0.42 * (1.0 - a.x) + 0.3 * a.y) * (0.5 + 0.5 * mu) + 0.18 * light);
  } else if (uBand != 3) {
    float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    float haze = uBand == 2 ? 1.0 - 0.6 * smoothstep(0.7, 0.97, abs(n.y)) : 1.0;
    col = vec3(lum * light * haze);
    if (uBand == 2) {
      vec3 auUv = evalGasAurora(n, mu, mu0, true);
      float uvScale = uAuroraPalette < 0.5 ? 2.2 : uAuroraPalette < 3.5 ? 3.4 : 2.0;
      col += vec3(dot(auUv, vec3(0.2126, 0.7152, 0.0722)) * uvScale);
    }
  }
  fragColor = compactOutput(col, 1.0);
}
`;

export const ringVertex = /* glsl */ `
uniform vec4 uRingParams;
out vec3 vObj;
out vec3 vWorld;
void main() {
  float rLen = max(length(position.xz), 1e-5);
  float u = clamp((rLen - 0.5) * 2.0, 0.0, 1.0);
  float r = mix(uRingParams.x, max(uRingParams.y, uRingParams.x + 0.08), u);
  vec3 p = vec3(position.x / rLen * r, position.y, position.z / rLen * r);
  vObj = p;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const ringFragment = /* glsl */ `
${HEADER}
${RING_TAU}
${PLANET_SHADOW}
uniform float uOblate;
uniform vec3 uSunDir;
uniform vec4 uRingParams;
in vec3 vObj;
in vec3 vWorld;
void main() {
  float r = length(vWorld.xz);
  float tau = ringTauScaled(r, fwidth(r), uRingParams);
  if (tau <= 0.0) discard;
  vec3 V = normalize(cameraPosition - vWorld);
  float alpha = clamp(1.0 - exp(-tau / max(abs(V.y), 0.08)), 0.0, 0.97);
  bool litSide = V.y * uSunDir.y > 0.0;
  // 薄い層の単散乱の I/F（src/physics/ringScattering.ts と同じ式、ADR 0027 V4）：照らされた面は反射、裏面は拡散透過。
  // 粒子は大きな粒（後方散乱）と細かい塵（前方散乱）の 2 種。反射率と塵の割合は環の種類ごと（ADR 0095）[APPROXIMATION]
  float mu = max(abs(V.y), 0.02);
  float mu0 = max(abs(uSunDir.y), 0.02);
  float cosTh = -dot(V, uSunDir);
  float IF = ringIF(tau, mu, mu0, litSide, ringAlbedoPhase(tau, cosTh, uRingParams));
  // 表示の明るさの係数（順光の B 環が以前と同じ明るさになる値）[ILLUSTRATIVE]
  float light = 11.0 * IF * planetShadow(vWorld, uSunDir, uOblate) + 0.012 * ringAmbientScale(uRingParams);

  vec3 col = vec3(0.0);
  if (uBand == 0) {
    col = ringTint(r, uRingParams) * light;
  } else if (uBand != 3) {
    col = vec3((uBand == 4 ? 0.35 : 0.55) * light);
  }
  fragColor = compactOutput(col, alpha);
}
`;

export const particleVertex = /* glsl */ `
${PLANET_SHADOW}
in vec4 aOrbit;          // (軌道半径 [R_p], 初期位相, 高さ, 大きさ)
uniform float uTime;
uniform float uOmega1;   // r = 1 R_p のケプラー角速度（表示時間あたり）[rad/s]
uniform float uOblate;
uniform vec3 uSunDir;
uniform vec4 uRingParams;
out float vLight;
void main() {
  float u = clamp((aOrbit.x - ${f(RING_SEGMENTS[0].inner)}) / ${f(RING_SEGMENTS[RING_SEGMENTS.length - 1].outer - RING_SEGMENTS[0].inner)}, 0.0, 1.0);
  float a = mix(uRingParams.x, max(uRingParams.y, uRingParams.x + 0.08), u);
  float phi = aOrbit.y + uOmega1 * pow(a, -1.5) * uTime;
  vec3 center = vec3(a * sin(phi), aOrbit.z, a * cos(phi));
  vec3 p = center + position * aOrbit.w;
  float diffuse = 0.3 + 0.7 * abs(dot(normalize(position), uSunDir));
  vLight = diffuse * planetShadow(center, uSunDir, uOblate) + 0.015;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const particleFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform float uEncodeLdr;
uniform int uBand;
in float vLight;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec3 c = uBand == 0 ? vec3(0.95, 0.91, 0.84) * vLight : vec3(uBand == 3 ? 0.0 : 0.6 * vLight);
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

/** 地球の大きさの比較用ワイヤー球 [ILLUSTRATIVE] */
export const wireVertex = /* glsl */ `
in float aAccent;
out float vAccent;
void main() {
  vAccent = aAccent;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const wireFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform float uEncodeLdr;
uniform int uBand;
in float vAccent;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec3 c = uBand == 0 ? mix(vec3(0.10, 0.45, 0.35), vec3(0.55, 1.0, 0.55), vAccent) : vec3(mix(0.2, 0.6, vAccent));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;
