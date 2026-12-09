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
 *   - 彗星の尾の形：CPU で計算したシンダイン格子を補間 [APPROXIMATION]。明るさ・太さ・粒は演出 [ILLUSTRATIVE]
 *   - 地球の大陸・雲・夜景・大気の厚み、木星の模様、地上の風景、爆発の発光：演出 [ILLUSTRATIVE]
 *   - 帯域ごとの明るさの割合：傾向を表す演出 [ILLUSTRATIVE]
 */
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { SYNDYNE_BETAS, SYNDYNE_TAUS } from './cometLayout';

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

const SYNDYNE = /* glsl */ `
uniform vec2 uSyn[${SYNDYNE_BETAS * SYNDYNE_TAUS}];
uniform vec3 uHead;
uniform vec3 uAnti;      // 反太陽方向
uniform vec3 uForward;   // 公転の進行方向（uAnti に直交）
uniform float uDustLength;
vec2 syndyne(float bf, float tf) {
  float b = clamp(bf, 0.0, 1.0) * ${(SYNDYNE_BETAS - 1).toFixed(1)};
  float t = clamp(tf, 0.0, 1.0) * ${(SYNDYNE_TAUS - 1).toFixed(1)};
  int b0 = int(min(floor(b), ${(SYNDYNE_BETAS - 2).toFixed(1)}));
  int t0 = int(min(floor(t), ${(SYNDYNE_TAUS - 2).toFixed(1)}));
  float fb = b - float(b0);
  float ft = t - float(t0);
  int i = b0 * ${SYNDYNE_TAUS} + t0;
  int j = i + ${SYNDYNE_TAUS};
  vec2 p = mix(mix(uSyn[i], uSyn[i + 1], ft), mix(uSyn[j], uSyn[j + 1], ft), fb);
  // 扇の外側は端の β の差を延長する
  int last = ${(SYNDYNE_BETAS - 1) * SYNDYNE_TAUS};
  vec2 spread = mix(uSyn[last + t0], uSyn[last + t0 + 1], ft) - mix(uSyn[t0], uSyn[t0 + 1], ft);
  return p + spread * (bf - clamp(bf, 0.0, 1.0));
}
vec3 dustPoint(float bf, float tf) {
  vec2 p = syndyne(bf, tf);
  return uHead + (uAnti * p.x + uForward * p.y) * uDustLength;
}
`;

export const dustRibbonVertex = /* glsl */ `
${SYNDYNE}
out vec2 vTail;  // (β の位置, 放出からの時間)
void main() {
  vTail = vec2((position.x + 0.5) * 1.5 - 0.25, position.y + 0.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(dustPoint(vTail.x, vTail.y), 1.0);
}
`;

export const dustRibbonFragment = /* glsl */ `
${HEADER}
uniform float uIntensity;
in vec2 vTail;
void main() {
  float x = (vTail.x - 0.5) / 0.75;
  float across = max(1.0 - x * x, 0.0);
  float along = exp(-2.2 * vTail.y) * smoothstep(0.0, 0.03, vTail.y) * (1.0 - smoothstep(0.75, 1.0, vTail.y));
  // シンクロン状の筋（演出）
  float streak = 0.65 + 0.7 * p1Fbm(vec3(vTail.x * 1.7 + 0.2 * vTail.y, vTail.y * 0.55 - 0.004 * uTime, 0.31), 4);
  vec3 col = mix(vec3(1.0, 0.93, 0.78), vec3(1.0, 0.78, 0.48), vTail.y);
  fragColor = cometOutput(col * uIntensity * across * across * along * streak, vec4(0.5, 0.3, 0.02, 0.9), 1.0);
}
`;

export const dustParticleVertex = /* glsl */ `
${SYNDYNE}
uniform float uTime;
uniform float uSize;
in vec4 aSeed;
out vec2 vUv;
out float vGlow;
void main() {
  float tf = fract(pow(aSeed.x, 1.6) + 0.006 * uTime);
  vec3 p = dustPoint(aSeed.y, tf);
  // 放出速度による厚み（演出）
  float a = 6.2831853 * aSeed.z;
  float c = 2.0 * aSeed.w - 1.0;
  float s = sqrt(max(1.0 - c * c, 0.0));
  p += vec3(s * cos(a), c, s * sin(a)) * uDustLength * 0.06 * tf;
  vUv = position.xy * 2.0;
  vGlow = exp(-2.6 * tf) * smoothstep(0.0, 0.04, tf) * (1.0 - smoothstep(0.85, 1.0, tf)) * (0.3 + aSeed.w);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += vUv * uSize * (0.5 + aSeed.z);
  gl_Position = projectionMatrix * mv;
}
`;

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

export const ionRibbonVertex = /* glsl */ `
uniform vec3 uHead;
uniform vec3 uAnti;
uniform float uLength;
uniform float uWidth;
out vec2 vTail;  // (横方向 −1〜1, 先端へ 0〜1)
void main() {
  vTail = vec2(position.x * 2.0, position.y + 0.5);
  vec3 center = uHead + uAnti * vTail.y * uLength;
  vec3 side = cross(uAnti, cameraPosition - center);
  side /= max(length(side), 1e-5);
  vec3 p = center + side * vTail.x * uWidth * (0.25 + 1.4 * vTail.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const ionRibbonFragment = /* glsl */ `
${HEADER}
uniform float uIntensity;
in vec2 vTail;
void main() {
  float across = max(1.0 - vTail.x * vTail.x, 0.0);
  float rays = p1Fbm(vec3(vTail.x * 1.9, vTail.y * 0.35 - 0.025 * uTime, 0.73), 4);
  float knots = p1Noise(vec3(0.2, vTail.y * 1.8 - 0.09 * uTime, 0.5));
  float along = smoothstep(0.0, 0.02, vTail.y) * pow(max(1.0 - vTail.y, 0.0), 1.4);
  float v = across * across * across * along * (0.25 + 2.4 * max(rays - 0.35, 0.0) + 0.5 * knots);
  v += exp(-vTail.x * vTail.x * 60.0) * along * 0.35;
  fragColor = cometOutput(vec3(0.36, 0.62, 1.0) * uIntensity * v, vec4(0.2, 1.1, 0.04, 0.15), 1.0);
}
`;

/** イオン尾の中を流れる筋（直線の反太陽方向） */
export const ionParticleVertex = /* glsl */ `
uniform vec3 uHead;
uniform vec3 uAnti;
uniform float uLength;
uniform float uWidth;
uniform float uTime;
uniform float uSize;
in vec4 aSeed;
out vec2 vUv;
out float vGlow;
void main() {
  float u = fract(aSeed.x + 0.045 * uTime * (0.7 + 0.6 * aSeed.w));
  vec3 e1 = normalize(cross(uAnti, vec3(0.31, 0.87, 0.38)));
  vec3 e2 = cross(uAnti, e1);
  float a = 6.2831853 * aSeed.y;
  vec3 p = uHead + uAnti * u * uLength + (e1 * cos(a) + e2 * sin(a)) * aSeed.z * uWidth * (0.15 + u);
  vUv = position.xy * 2.0;
  vGlow = smoothstep(0.0, 0.05, u) * (1.0 - u);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += vUv * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

// ───────────────────────────── 地球（軌道から） ─────────────────────────────

export const earthFragment = /* glsl */ `
${HEADER}
uniform vec3 uSunDir;
uniform float uSpin;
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

  vec3 cq = rotY(n, -(uSpin * 1.04 + 0.002 * uTime));
  float warp = p1FbmRot(cq * 0.9 + vec3(0.2, 0.4, 0.6), 4) - 0.5;
  float cloud = p1FbmRot(vec3(cq.x, cq.y * 1.9, cq.z) * 0.55 + warp * 0.45, 6);
  cloud = smoothstep(0.49, 0.68, cloud + 0.05 * sin(9.0 * n.y));

  float day = smoothstep(-0.08, 0.2, mu0);
  float diffuse = max(mu0, 0.0) * day;
  vec3 sunColor = mix(vec3(1.0, 0.45, 0.2), vec3(1.0, 0.97, 0.93), smoothstep(0.0, 0.35, mu0));
  vec3 col = albedo * sunColor * diffuse * 1.5;
  // 海面の鏡面反射
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(n, H), 0.0);
  col += sunColor * (1.6 * pow(nh, 180.0) + 0.09 * pow(nh, 18.0)) * (1.0 - land) * (1.0 - ice) * day;
  col = mix(col, sunColor * (diffuse * 1.15 + 0.002), cloud * 0.92);
  // 昼側の大気による青いかすみ
  col = mix(col, vec3(0.16, 0.36, 0.85) * (0.15 + diffuse), 0.65 * pow(1.0 - mu, 2.5) * day);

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

/** 地球の縁の青い大気（レイリー散乱の見え方を解析的に近似。厚みは誇張）[ILLUSTRATIVE] */
export const atmosphereFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uSunDir;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  float tca = -dot(cameraPosition, d);
  vec3 closest = cameraPosition + d * tca;
  float b = length(closest);
  float amount;
  vec3 N;
  if (b > 1.0) {
    amount = 0.96 * exp(-(b - 1.0) / 0.009);
    N = closest / b;
  } else {
    float cosv = sqrt(max(1.0 - b * b, 0.0));
    amount = 0.12 / max(cosv, 0.125);
    N = normalize(cameraPosition + d * (tca - cosv));
  }
  float mu0 = dot(N, uSunDir);
  float lit = smoothstep(-0.18, 0.3, mu0);
  vec3 tint = mix(vec3(1.0, 0.32, 0.08), vec3(0.20, 0.48, 1.0), smoothstep(-0.04, 0.28, mu0));
  fragColor = cometOutput(tint * amount * lit * 0.9, vec4(0.2, 1.1, 0.02, 0.35), 1.0);
}
`;

// ───────────────────────────── 地表から ─────────────────────────────

export const airglowFragment = /* glsl */ `
${PLAIN_HEADER}
uniform vec3 uSunDir;
in vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float el = asin(clamp(d.y, -1.0, 1.0));
  vec2 h = d.xz / max(length(d.xz), 1e-5);
  vec2 s = uSunDir.xz / max(length(uSunDir.xz), 1e-5);
  float toward = pow(clamp(0.5 + 0.5 * dot(h, s), 0.0, 1.0), 4.0);
  float up = max(el, 0.0);
  vec3 col = vec3(0.20, 0.085, 0.035) * exp(-up / 0.07) * toward;
  col += vec3(0.012, 0.028, 0.070) * exp(-up / 0.28) * (0.35 + toward);
  // 高度約 90 km の大気光（地平線の少し上の淡い緑の帯）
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
