/**
 * comet-showcase（地球・彗星・木星・大気突入）の GLSL ES 3.00（THREE.GLSL3）。
 *
 * 座標系・単位系（視点ごと）：
 *   earth_comet   ：地球中心が原点、地球半径 = 1、自転軸 +y
 *   surface_comet ：観測者が原点、+y が天頂（距離は天球上の見え方だけを決める任意単位）
 *   sl9           ：木星中心が原点、木星半径 = 1、自転軸 +y
 *   chelyabinsk   ：爆発地点の真下の地表が原点、単位長 10 km、地球中心 (0, −637.1, 0)
 * 経度 φ は x = sin φ, z = cos φ。uTime は表示時間 [s]。
 * 出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 * 可視光以外の帯域は無彩色の強度を出力し、色は HdrPostPipeline の偽色ランプが付ける。
 *
 * 出典・区分（物理の式は src/physics/cometImpact.ts）：
 *   - 彗星の尾の形：CPU で計算したシンダイン格子から塵の柱密度の表を作り、ボリュームでレイマーチ [APPROXIMATION]。
 *     塵の明るさはヘニー・グリーンスタインの前方散乱、イオン尾は光行差の軸。筋・ストリエの時刻・揺らぎは演出 [ILLUSTRATIVE]
 *   - 地球の大陸・雲・夜景・大気の厚み、木星の模様、地上の風景、爆発の発光：演出 [ILLUSTRATIVE]
 *   - 帯域ごとの明るさの割合：傾向を表す演出 [ILLUSTRATIVE]
 */
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { EARTH_ATMOSPHERE } from '../../physics/atmosphereScattering';
import { atmosphereGlsl } from '../atmosphere/atmosphereGlsl';

/** 地球の大気（実際の厚さ・係数、ADR 0027 V3） */
const EARTH_ATMO = atmosphereGlsl(EARTH_ATMOSPHERE);

export const SL9_COUNT = 21;

const OUTPUT = /* glsl */ `
uniform float uEncodeLdr;
uniform int uBand;
layout(location = 0) out highp vec4 fragColor;

// gains：(Hα, 紫外線, X 線, 赤外線) での輝度の割合
vec4 cometOutput(vec3 c, vec4 gains, float a) {
  c = max(c, vec3(0.0));
  if (uBand != 0) {
    float g = uBand == 1 ? gains.x : uBand == 2 ? gains.y : uBand == 3 ? gains.z : gains.w;
    c = vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)) * g);
  }
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}
`;

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
${OUTPUT}
vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
`;

const PLAIN_HEADER = /* glsl */ `
precision highp float;
precision highp int;
${OUTPUT}
`;

export const meshVertex = /* glsl */ `
out vec3 vObj;
out vec3 vWorld;
void main() {
  vObj = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/** カメラに追従する天球（半径は固定、深度テストなしで描く） */
export const domeVertex = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
}
`;

/** カメラを向く四角形（PlaneGeometry(1, 1)）。vUv ∈ [−1, 1]² */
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

/** 中心の核と広がる光（彗星のコマ・火球・閃光） */
export const glowFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uColor;
uniform float uIntensity;
uniform float uCore;
uniform vec4 uGains;
in vec2 vUv;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  float edge = (1.0 - r2) * (1.0 - r2);
  float glow = exp(-r2 * 9.0) * 0.5 + 0.06 / (r2 * 12.0 + 0.12);
  float core = uCore * exp(-r2 * 160.0);
  fragColor = cometOutput(uColor * uIntensity * (glow + core) * edge, uGains, 1.0);
}
`;

// ───────────────────────────── 彗星の尾 ─────────────────────────────

export const particleGlowFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uColor;
uniform float uIntensity;
uniform vec4 uGains;
in vec2 vUv;
in float vGlow;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  fragColor = cometOutput(uColor * uIntensity * vGlow * (1.0 - r2) * (1.0 - r2), uGains, 1.0);
}
`;

/**
 * 尾のボリューム（ADR 0027 V2・V4）。尾を囲む箱（BoxGeometry(1,1,1) を modelMatrix で配置、BackSide）の裏面から、
 * カメラ → 箱の光線をレイマーチして、光学的に薄い発光・散乱を足す（加算合成）。板ポリゴン・粒は使わない（SPEC §9.4）。
 */
export const tailBoxVertex = /* glsl */ `
out vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const TAIL_COMMON = /* glsl */ `
uniform vec3 uHead;
uniform int uSteps;
in vec3 vWorld;
// 局所座標の箱 [lo, hi] と光線 ro + t rd（局所の単位）の交差。t は局所の長さ
vec2 boxHit(vec3 ro, vec3 rd, vec3 lo, vec3 hi) {
  vec3 inv = 1.0 / mix(vec3(1e-8), rd, step(vec3(1e-8), abs(rd)));
  vec3 t0 = (lo - ro) * inv;
  vec3 t1 = (hi - ro) * inv;
  vec3 tn = min(t0, t1);
  vec3 tf = max(t0, t1);
  return vec2(max(max(tn.x, tn.y), max(tn.z, 0.0)), min(min(tf.x, tf.y), tf.z));
}
// 標準正規分布の累積分布関数 Φ(x)（Abramowitz & Stegun 26.2.17、誤差 < 7.5e-8）
float gaussCdf(float x) {
  float t = 1.0 / (1.0 + 0.2316419 * abs(x));
  float d = 0.3989423 * exp(-0.5 * x * x);
  float p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0.0 ? 1.0 - p : p;
}
`;

/**
 * 塵の尾：軌道面の柱密度の表（シンダイン格子から CPU で作る、buildDustDensityMap）× 面に垂直なガウス分布
 * （厚さは放出からの時間とともに増える：放出速度の広がり）。明るさ ∝ 柱密度 × ヘニー・グリーンスタインの位相関数
 * （前方散乱。散乱角 90° を 1 に規格化）[APPROXIMATION]。太陽光の色をわずかに赤くした散乱光。
 */
export const dustVolumeFragment = /* glsl */ `
${HEADER}
${TAIL_COMMON}
uniform vec3 uAnti;
uniform vec3 uForward;
uniform float uDustLength;
uniform sampler2D uDustMap;
uniform vec4 uMapRange; // (xMin, xMax, yMin, yMax)
uniform vec2 uThick;    // 厚さ h = (x + y·τ) [尾の長さ]
uniform float uG;
uniform float uIntensity;
void main() {
  vec3 n = cross(uAnti, uForward);
  mat3 toL = transpose(mat3(uAnti, uForward, n));
  vec3 ro = toL * (cameraPosition - uHead) / uDustLength;
  vec3 rdW = normalize(vWorld - cameraPosition);
  vec3 rd = toL * rdW;
  float zMax = 3.0 * (uThick.x + uThick.y);
  vec2 hit = boxHit(ro, rd, vec3(uMapRange.x, uMapRange.z, -zMax), vec3(uMapRange.y, uMapRange.w, zMax));
  if (hit.y <= hit.x) discard;
  float dt = (hit.y - hit.x) / float(uSteps);
  float j = p1Ign(gl_FragCoord.xy + 5.588238 * mod(uTime * 30.0, 64.0));
  float col = 0.0;
  float tauW = 0.0;
  for (int i = 0; i < 128; i++) {
    if (i >= uSteps) break;
    // 1 区間 [t0, t0 + dt]：面内の柱密度は区間の中ほど（ジッタ）で、面に垂直なガウス分布は区間で厳密に積分する
    // （塵の層は標本の間隔より薄いことがあるので、点の標本では抜け落ちる）
    float t0 = hit.x + float(i) * dt;
    vec3 qm = ro + rd * (t0 + j * dt);
    vec2 uv = vec2((qm.x - uMapRange.x) / (uMapRange.y - uMapRange.x), (qm.y - uMapRange.z) / (uMapRange.w - uMapRange.z));
    vec2 m = texture(uDustMap, uv).rg;
    if (m.x <= 0.0) continue;
    float h = uThick.x + uThick.y * m.y;
    float z0 = ro.z + rd.z * t0;
    float dz = rd.z * dt;
    float seg = abs(dz) > 1e-3 * h
      ? (gaussCdf((z0 + dz) / h) - gaussCdf(z0 / h)) * dt / dz
      : 0.3989423 * exp(-0.5 * (z0 * z0) / (h * h)) / h * dt;
    col += m.x * seg;
    tauW += m.x * seg * m.y;
  }
  float tauMean = col > 0.0 ? tauW / col : 0.0;
  // 散乱角：太陽光は +uAnti へ進み、カメラへ向かうのは −rd
  float mu = dot(uAnti, -rdW);
  float gg = uG * uG;
  // 散乱角 90° を 1 にした位相関数（前方 ≈ 40 倍、後方 ≈ 0.4 倍：g = 0.65）
  float phase = pow((1.0 + gg) / (1.0 + gg - 2.0 * uG * mu), 1.5);
  // 古い（遠い）塵ほど大きな粒が多く、わずかに黄色い
  vec3 tint = mix(vec3(1.0, 0.94, 0.82), vec3(1.0, 0.82, 0.58), tauMean);
  fragColor = cometOutput(tint * uIntensity * col * phase, vec4(0.5, 0.3, 0.02, 0.9), 1.0);
}
`;

/**
 * イオン尾：光行差を入れた軸（ionTailDirectionAberrated）のまわりの、細い筋（ストリーマー）の束。
 * CO⁺ の蛍光（青、等方的な発光）[ESTABLISHED の色]。筋の形・太陽風の揺らぎ（アルヴェーン波のような横の波）は演出 [ILLUSTRATIVE]。
 */
export const ionVolumeFragment = /* glsl */ `
${HEADER}
${TAIL_COMMON}
uniform vec3 uAxis;
uniform float uLength;
uniform float uWidth;
uniform float uIntensity;
float ionWidth(float u) { return uWidth * (0.25 + 1.4 * max(u, 0.0)); }
void main() {
  vec3 e1 = normalize(cross(uAxis, abs(uAxis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 e2 = cross(uAxis, e1);
  mat3 toL = transpose(mat3(uAxis, e1, e2));
  vec3 ro = toL * (cameraPosition - uHead);
  vec3 rd = toL * normalize(vWorld - cameraPosition);
  float wMax = 2.2 * ionWidth(1.0);
  vec2 hit = boxHit(ro, rd, vec3(-0.05 * uLength, -wMax, -wMax), vec3(uLength, wMax, wMax));
  if (hit.y <= hit.x) discard;
  float dt = (hit.y - hit.x) / float(uSteps);
  float j = p1Ign(gl_FragCoord.xy + 5.588238 * mod(uTime * 30.0, 64.0));
  float v = 0.0;
  for (int i = 0; i < 128; i++) {
    if (i >= uSteps) break;
    vec3 q = ro + rd * (hit.x + (float(i) + j) * dt);
    float u = q.x / uLength;
    if (u < -0.03 || u > 1.0) continue;
    float w = ionWidth(u);
    // 太陽風の揺らぎで筋の束が横に波打つ（外へ流れる）[ILLUSTRATIVE]
    float ph = 7.0 * u - 0.12 * uTime;
    vec2 lat = q.yz - uWidth * 0.5 * u * vec2(sin(ph), 0.6 * sin(1.7 * ph + 1.3));
    float r = length(lat) / w;
    if (r > 2.2) continue;
    float along = smoothstep(-0.03, 0.02, u) * pow(max(1.0 - u, 0.0), 1.4);
    float fil = p1Fbm(vec3(lat / w * 1.6 + 0.37, u * 0.9 - 0.02 * uTime), 3);
    float rays = pow(max(fil - 0.42, 0.0) * 3.0, 1.6);
    v += along * (0.22 * exp(-r * r * 2.5) + 1.8 * rays * exp(-r * r * 0.8)) / w;
  }
  v *= dt * uWidth;
  fragColor = cometOutput(vec3(0.33, 0.6, 1.0) * uIntensity * v, vec4(0.2, 1.1, 0.04, 0.15), 1.0);
}
`;

// ───────────────────────────── 地球（軌道から） ─────────────────────────────

export const earthFragment = /* glsl */ `
${HEADER}
${EARTH_ATMO}
uniform vec3 uSunDir;
uniform float uSpin;
uniform int uAtmoSteps;
// 太陽の放射照度（表示の単位。今までの昼の明るさに合わせた値）
const float SUN_E = 1.8;
float earthCloud(vec3 n) {
  vec3 cq = rotY(n, -(uSpin * 1.04 + 0.002 * uTime));
  float warp = p1FbmRot(cq * 0.9 + vec3(0.2, 0.4, 0.6), 4) - 0.5;
  float c = p1FbmRot(vec3(cq.x, cq.y * 1.9, cq.z) * 0.55 + warp * 0.45, 6);
  return smoothstep(0.49, 0.68, c + 0.05 * sin(9.0 * n.y));
}
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vObj);
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(n, V), 0.0, 1.0);
  float mu0 = dot(n, uSunDir);
  vec3 q = rotY(n, -uSpin);

  float h = p1FbmRot(q * 0.23 + vec3(0.31, 0.77, 0.12), 6) + 0.12 * (p1FbmRot(q * 1.7, 4) - 0.5);
  float elev = h - 0.52;
  float land = smoothstep(-0.003, 0.003, elev);
  float lat = abs(n.y);
  float moist = p1FbmRot(q * 0.7 + vec3(0.5, 0.1, 0.9), 4);
  vec3 ground = mix(vec3(0.20, 0.14, 0.07), vec3(0.035, 0.09, 0.03), smoothstep(0.42, 0.56, moist));
  ground = mix(ground, vec3(0.32, 0.23, 0.11), smoothstep(0.18, 0.34, lat) * (1.0 - smoothstep(0.42, 0.58, lat)) * (1.0 - smoothstep(0.46, 0.56, moist)));
  ground = mix(ground, vec3(0.13, 0.10, 0.08), smoothstep(0.05, 0.14, elev));
  vec3 ocean = mix(vec3(0.012, 0.075, 0.13), vec3(0.004, 0.018, 0.065), smoothstep(0.0, 0.07, -elev));
  vec3 albedo = mix(ocean, ground, land);
  float ice = smoothstep(0.86, 0.91, lat + 0.25 * (p1FbmRot(q * 1.3, 4) - 0.5));
  albedo = mix(albedo, vec3(0.75, 0.80, 0.86), ice);

  float cloud = earthCloud(n);

  // 地表に届く太陽光：大気の透過率（夕方の赤さ・昼夜の境はここから出る）[V3]
  vec3 sunAtGround = at_sunTransmittance(n * 1.00002, uSunDir);
  float diffuse = max(mu0, 0.0);
  vec3 sunColor = sunAtGround;
  // 地表の照度 = 直射 + 空からの散乱光（天空照度の表：単散乱 + 多重散乱、Hillaire 2020）[V3 第 2 段]
  vec3 illum = sunAtGround * diffuse + at_skyIrradiance(mu0);
  // 雲の影：地表から太陽へ向かう光線が雲の層（約 10 km）を通る点の雲の量 [APPROXIMATION]
  float shadow = mu0 > 0.0 ? earthCloud(normalize(n + uSunDir * (0.0016 / max(mu0, 0.08)))) : 0.0;
  vec3 col = albedo * illum * SUN_E * (1.0 - 0.75 * shadow * (1.0 - cloud));
  // 海面の鏡面反射（サン・グリント）：Cox & Munk (1954) の波の傾きの分布（風速 7 m/s：σ² = 0.003 + 0.00512 U）[APPROXIMATION]
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(n, H), 1e-4);
  float s2 = 0.003 + 0.00512 * 7.0;
  float tan2 = (1.0 - nh * nh) / (nh * nh);
  float slope = exp(-tan2 / s2) / (3.14159265 * s2 * nh * nh * nh * nh);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float glint = slope * fres / (4.0 * max(mu, 0.05)) * max(mu0, 0.0);
  col += sunColor * SUN_E * glint * (1.0 - land) * (1.0 - ice);
  col = mix(col, vec3(0.77) * illum * SUN_E + 0.002, cloud * 0.92);
  // 視線の大気：透過で地表が少し暗く青みがかり、散乱が足される（大気遠近法）[V3]
  vec2 at = at_sphere(cameraPosition, -V, AT_TOP);
  float tSurf = length(vWorld - cameraPosition);
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, -V, max(at.x, 0.0), tSurf, uSunDir, uAtmoSteps, 1, tv);
  // 地表の放射輝度は albedo·E·SUN_E（1/π を SUN_E に含めた単位）なので、空の放射輝度 L は π·SUN_E を掛ける
  col = col * tv + ins * SUN_E * AT_PI;

  // 夜の街の明かり：沿岸と人口の集まる場所（演出）
  float night = 1.0 - smoothstep(-0.12, 0.06, mu0);
  float coast = exp(-max(elev, 0.0) * 45.0);
  float region = smoothstep(0.50, 0.68, p1FbmRot(q * 1.5 + vec3(0.7, 0.2, 0.4), 3));
  float dots = smoothstep(0.56, 0.80, p1Noise(q * 17.0)) + 0.6 * smoothstep(0.60, 0.82, p1Noise(q * 43.0 + 0.37));
  float web = smoothstep(0.9, 1.0, 1.0 - abs(2.0 * p1Noise(q * 9.0 + 0.11) - 1.0)) * 0.25;
  float lights = land * (1.0 - ice) * (0.2 + 1.2 * coast) * region * (dots + web);
  col += vec3(1.0, 0.66, 0.26) * lights * night * (1.0 - 0.85 * cloud) * 1.5;

  if (uBand == 4) {
    // 赤外線：地表と海の熱放射。冷たい雲は暗い（演出）
    float warm = 0.45 - 0.28 * lat * lat + 0.08 * land * diffuse;
    col = vec3(warm * (1.0 - 0.65 * cloud) * (0.55 + 0.45 * mu));
  }
  fragColor = cometOutput(col, vec4(0.5, 0.55, 0.0, 1.0), 1.0);
}
`;

/**
 * 地球の縁の大気（ADR 0027 V3）：惑星に当たらない光線の、大気の中の弦に沿った単散乱。実際の厚さ（100 km）と係数で描く。
 * 惑星に当たる光線は earthFragment が大気遠近法として描くので、ここでは何も足さない。
 */
export const atmosphereFragment = /* glsl */ `
${PLAIN_HEADER}
${EARTH_ATMO}
uniform vec3 uSunDir;
uniform int uAtmoSteps;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  vec2 top = at_sphere(cameraPosition, d, AT_TOP);
  vec2 ground = at_sphere(cameraPosition, d, 1.0);
  if (top.x > top.y || top.y <= 0.0 || (ground.x < ground.y && ground.y > 0.0)) discard;
  vec3 tv;
  vec3 ins = at_scatter(cameraPosition, d, max(top.x, 0.0), top.y, uSunDir, uAtmoSteps, 0, tv);
  // 単散乱 + 多重散乱（表）。単位は地表と同じ π·SUN_E
  fragColor = cometOutput(ins * 1.8 * AT_PI, vec4(0.2, 1.1, 0.02, 0.35), 1.0);
}
`;

// ───────────────────────────── 地表から ─────────────────────────────

/**
 * 地表から見上げる空（ADR 0027 V3 第 2 段）：観測者（海抜 0、地球の半径 = 1 の単位で (0, 1, 0)）から大気の上端までの
 * 単散乱 + 多重散乱（表）。太陽が地平線の下 15.7° なので、空は地平線の太陽の側にわずかな薄明が残るだけになる。
 * 高さ約 90 km の大気光（緑の帯）の明るさは演出 [ILLUSTRATIVE]。
 */
export const airglowFragment = /* glsl */ `
${PLAIN_HEADER}
${EARTH_ATMO}
uniform vec3 uSunDir;
uniform int uAtmoSteps;
in vec3 vDir;
const float SUN_E = 1.8;
void main() {
  vec3 d = normalize(vDir);
  float el = asin(clamp(d.y, -1.0, 1.0));
  // 地平線の下は地面（horizonFragment が隠す）。地平線のすぐ下まで空を描いて継ぎ目を出さない
  vec3 dd = normalize(vec3(d.x, max(d.y, 0.002), d.z));
  vec3 ro = vec3(0.0, 1.0 + 1e-6, 0.0);
  vec2 top = at_sphere(ro, dd, AT_TOP);
  vec3 tv;
  vec3 col = at_scatter(ro, dd, 0.0, top.y, uSunDir, uAtmoSteps, 2, tv) * SUN_E * AT_PI;
  float g = (el - 0.17) / 0.055;
  col += vec3(0.006, 0.022, 0.011) * exp(-g * g);
  fragColor = cometOutput(col, vec4(0.2, 0.5, 0.0, 0.8), 1.0);
}
`;

export const horizonFragment = /* glsl */ `
${HEADER}
in vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float el = asin(clamp(d.y, -1.0, 1.0));
  vec2 h = d.xz / max(length(d.xz), 1e-5);
  // 方位角の継ぎ目が出ないように円周上のノイズを使う
  float ridge = 0.015 + 0.17 * max(p1Fbm(vec3(h * 0.22, 0.37), 5) - 0.42, 0.0) + 0.018 * max(p1Noise(vec3(h * 6.0, 0.11)) - 0.5, 0.0);
  float w = max(fwidth(el), 1e-5);
  float alpha = 1.0 - smoothstep(ridge - w, ridge + w, el);
  if (alpha <= 0.0) discard;
  vec3 col = vec3(0.0016, 0.0022, 0.0038) * (0.4 + p1Noise(vec3(h * 3.0, el * 3.0)));
  // 遠くの村の明かり
  float low = smoothstep(-0.06, -0.015, el) * (1.0 - smoothstep(0.0, 0.015, el));
  float lamp = smoothstep(0.80, 0.92, p1Noise(vec3(h * 23.0, el * 41.0))) * smoothstep(0.52, 0.66, p1Noise(vec3(h * 1.3, 0.8)));
  col += vec3(1.0, 0.62, 0.22) * lamp * low * 0.8;
  fragColor = cometOutput(col, vec4(0.5, 0.4, 0.0, 1.5), alpha);
}
`;

// ───────────────────────────── 木星と SL9 ─────────────────────────────

export const jupiterFragment = /* glsl */ `
${HEADER}
uniform vec3 uSunDir;
uniform float uSpin;
uniform vec4 uScars[${SL9_COUNT}]; // (自転する系の向き, 濃さ)
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vObj);
  vec3 q = rotY(n, -uSpin);
  float lat = asin(clamp(q.y, -1.0, 1.0));
  float lon = atan(q.x, q.z + 1e-7);

  // 大赤斑風の渦
  float dl = mod(lon - 1.0 + P1_PI, P1_TWO_PI) - P1_PI;
  vec2 s = vec2(dl * 0.92, lat + 0.39) / vec2(0.2, 0.11);
  float d2 = dot(s, s);
  float spot = exp(-d2 * d2);
  float swirl = 3.0 * exp(-d2);
  vec3 sq = rotY(q, swirl * 0.07 * sign(dl + 1e-6) * (1.0 - spot));

  float warp = p1FbmRot(sq * 0.55 + vec3(0.17, 0.52, 0.04), 4) - 0.5;
  float turb = p1Fbm(vec3(sq.x * 0.6, sq.y * 2.2, sq.z * 0.6), 5) - 0.5;
  float y = lat + 0.09 * warp + 0.05 * turb + 0.02 * sin(swirl * 3.0);
  float band = 0.5 + 0.3 * sin(15.0 * y) + 0.9 * (p1Noise(vec3(y * 0.6, 0.4, 0.2)) - 0.5) + 0.5 * turb;
  vec3 albedo = mix(vec3(0.38, 0.22, 0.12), vec3(0.85, 0.76, 0.60), clamp(band, 0.0, 1.0));
  albedo = mix(albedo, vec3(0.30, 0.28, 0.27), smoothstep(0.72, 0.95, abs(q.y)));
  albedo = mix(albedo, vec3(0.68, 0.24, 0.11), spot);

  // 衝突痕（暗い斑点と周りの弧）
  float scar = 0.0;
  for (int i = 0; i < ${SL9_COUNT}; i++) {
    if (uScars[i].w <= 0.0) continue;
    float a = length(q - uScars[i].xyz) / (0.055 + 0.04 * turb);
    float ring = (a - 1.8) / 0.3;
    scar = max(scar, uScars[i].w * (exp(-a * a * a * a) + 0.45 * exp(-ring * ring)));
  }
  albedo = mix(albedo, vec3(0.045, 0.03, 0.022), clamp(scar, 0.0, 0.92));

  vec3 N = normalize(vec3(vWorld.x, vWorld.y * 1.14, vWorld.z));
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float mu0 = dot(N, uSunDir);
  float light = smoothstep(-0.05, 0.15, mu0) * (0.15 + 0.85 * max(mu0, 0.0)) * (0.5 + 0.5 * mu);
  vec3 col = albedo * (1.1 * light + 0.004);
  if (uBand == 4) col = vec3((0.06 + 0.35 * (1.0 - clamp(band, 0.0, 1.0)) + 0.5 * scar) * (0.5 + 0.5 * mu) + 0.15 * light);
  fragColor = cometOutput(col, vec4(0.7, 0.6, 0.0, 1.0), 1.0);
}
`;

/** 21 砕片の光点と、その周りの小さなダストのコマ（aSeed.w = 0 の粒は核そのもの） */
export const fragmentVertex = /* glsl */ `
uniform vec4 uFrag[${SL9_COUNT}]; // (位置 [R_J], 明るさ)
uniform vec3 uSunDir;
uniform float uSize;
in float aIndex;
in vec4 aSeed;
out vec2 vUv;
out float vGlow;
void main() {
  vec4 f = uFrag[int(aIndex + 0.5)];
  float a = 6.2831853 * aSeed.x;
  float c = 2.0 * aSeed.y - 1.0;
  float s = sqrt(max(1.0 - c * c, 0.0));
  float core = step(aSeed.w, 0.0);
  float away = aSeed.z * aSeed.z;
  vec3 p = f.xyz + (1.0 - core) * (vec3(s * cos(a), c, s * sin(a)) * 0.035 * aSeed.z - uSunDir * 0.16 * away);
  vUv = position.xy * 2.0;
  vGlow = f.w * mix(0.10 * (1.0 - away), 2.5, core);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += vUv * uSize * mix(0.45 + aSeed.w, 2.2, core);
  gl_Position = projectionMatrix * mv;
}
`;

export const lineVertex = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const lineFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uColor;
void main() {
  fragColor = cometOutput(uColor, vec4(1.0), 1.0);
}
`;

// ───────────────────────────── 大気突入 ─────────────────────────────

export const winterGroundFragment = /* glsl */ `
${HEADER}
uniform vec3 uSunDir;
uniform vec3 uFlashPos;
uniform float uFlash;
uniform float uShockRadius;
uniform float uShockStrength;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 n = normalize(vWorld - vec3(0.0, -637.1, 0.0));
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(n, V), 0.0, 1.0);
  vec2 g = vWorld.xz;

  // 冬の南ウラル：雪原、森、凍った湖と川（実在の地形ではない）
  float terrain = p1Fbm(vec3(g * 0.021, 0.13), 6);
  float forest = smoothstep(0.47, 0.57, p1Fbm(vec3(g * 0.067 + 0.4, 0.57), 5));
  vec3 albedo = mix(vec3(0.62, 0.66, 0.74), vec3(0.09, 0.11, 0.12), forest * 0.85);
  albedo *= 0.75 + 0.6 * terrain;
  float river = 1.0 - smoothstep(0.0, 0.035, abs(p1Fbm(vec3(g * 0.014 + 0.8, 0.9), 4) - 0.5));
  albedo = mix(albedo, vec3(0.10, 0.14, 0.2), river * 0.7);

  vec2 drift = g + vec2(0.012, 0.004) * uTime;
  float cloud = p1Fbm(vec3(drift * 0.011 + p1Fbm(vec3(drift * 0.03, 0.2), 4) * 0.25, 0.71), 6);
  cloud = smoothstep(0.50, 0.68, cloud);

  // 低い朝の太陽
  float sun = max(dot(n, uSunDir), 0.0);
  vec3 light = vec3(1.0, 0.72, 0.52) * sun * 0.9 + vec3(0.055, 0.08, 0.14);
  vec3 col = mix(albedo, vec3(0.85, 0.87, 0.92), cloud * 0.9) * light * 0.55;

  // 火球の照り返しと、雲を走る輪（演出）
  vec3 toFlash = uFlashPos - vWorld;
  float d2 = dot(toFlash, toFlash);
  float facing = max(dot(n, toFlash) / sqrt(max(d2, 1e-4)), 0.0);
  col += mix(albedo, vec3(0.9), cloud) * vec3(1.0, 0.82, 0.58) * uFlash * facing * 14.0 / (d2 + 9.0);
  float ring = (length(g) - uShockRadius) / 0.35;
  col += vec3(0.75, 0.85, 1.0) * uShockStrength * exp(-ring * ring) * (0.25 + 0.75 * cloud);

  // 地平線に向かう大気のかすみ
  col = mix(col, vec3(0.12, 0.19, 0.33), pow(1.0 - mu, 3.0) * 0.85);
  if (uBand == 4) col = vec3(0.12 + 0.1 * forest) * (1.0 - 0.5 * cloud) + col * uFlash * 4.0;
  fragColor = cometOutput(col, vec4(0.6, 0.5, 0.02, 1.0), 1.0);
}
`;

/** 湾曲した大気の縁（視線と地球中心の距離から。厚みは誇張）[ILLUSTRATIVE] */
export const limbFragment = /* glsl */ `
${PLAIN_HEADER}
in vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 o = cameraPosition - vec3(0.0, -637.1, 0.0);
  if (dot(o, d) > 0.0) discard;
  float b = length(cross(o, d));
  float h = b - 637.1;
  if (h < 0.0) discard;
  vec3 col = vec3(0.16, 0.36, 0.85) * exp(-h / 2.2) + vec3(0.30, 0.20, 0.14) * exp(-h / 0.6);
  fragColor = cometOutput(col * 0.75, vec4(0.2, 1.0, 0.0, 0.5), 1.0);
}
`;

export const trailVertex = /* glsl */ `
uniform float uTime;
in vec3 aTangent;
in vec3 aInfo;   // (横方向 ±1, 通過時刻 [s], エネルギー解放率 0〜1)
out vec3 vInfo;
void main() {
  vec3 side = cross(aTangent, cameraPosition - position);
  side /= max(length(side), 1e-5);
  float age = max(uTime - aInfo.y, 0.0);
  float width = 0.025 + 0.16 * sqrt(aInfo.z) + 0.025 * sqrt(age);
  vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + side * aInfo.x * width, 1.0);
}
`;

export const trailFragment = /* glsl */ `
${HEADER}
in vec3 vInfo;
void main() {
  float age = uTime - vInfo.y;
  if (age < 0.0) discard;
  float across = max(1.0 - vInfo.x * vInfo.x, 0.0);
  float power = clamp(vInfo.z, 0.0, 1.0);
  float puff = p1Fbm(vec3(vInfo.x * 0.25, vInfo.y * 0.45, 0.2 + 0.006 * age), 4);
  // 高温のプラズマはすぐに冷え、残煙が残る
  vec3 plasma = mix(vec3(1.0, 0.35, 0.08), vec3(1.0, 0.88, 0.68), exp(-age * 2.0)) * (0.4 + 7.0 * power) * exp(-age / 0.9);
  vec3 smoke = vec3(0.30, 0.27, 0.26) * smoothstep(0.0, 1.5, age) * exp(-age / 60.0) * (0.15 + 0.85 * sqrt(power)) * (0.3 + 1.6 * puff * puff);
  float onset = smoothstep(0.00001, 0.0008, power);
  fragColor = cometOutput((plasma + smoke) * across * across * onset, vec4(0.8, 0.6, 0.05, 1.1), 1.0);
}
`;

export const debrisVertex = /* glsl */ `
uniform float uTime;
uniform float uSize;
in vec4 aBirth;  // (放出位置, 放出時刻 [s])
in vec4 aSeed;
out vec2 vUv;
out float vGlow;
void main() {
  float age = uTime - aBirth.w;
  float alive = step(0.0, age);
  age = max(age, 0.0);
  float a = 6.2831853 * aSeed.x;
  float c = 2.0 * aSeed.y - 1.0;
  float s = sqrt(max(1.0 - c * c, 0.0));
  vec3 p = aBirth.xyz + vec3(s * cos(a), c, s * sin(a)) * (0.5 * aSeed.z) * (1.0 - exp(-age * 1.5));
  p.y -= 0.01 * age * aSeed.w;
  vUv = position.xy * 2.0;
  vGlow = alive * exp(-age / (0.5 + 1.5 * aSeed.w));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += vUv * uSize * (0.4 + aSeed.w) * alive;
  gl_Position = projectionMatrix * mv;
}
`;
