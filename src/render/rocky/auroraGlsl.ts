/**
 * オーロラの描画（ADR 0047）。式は src/physics/aurora.ts と同じ（オーバル・高さの分布・磁気地方時）。
 * 形（カーテン）：オーバルの中に、広く淡い拡散オーロラと 3 本の細い弧（厚さ σ 約 6 km、地磁気の緯線に沿う）。
 * 弧は経度（磁気地方時の角）に沿ってノイズで曲がり・明るさがまだらになり、時間で流れる。弧の中の縦の筋（磁力線に沿う光線）[ILLUSTRATIVE の形]。
 * 明るさの換算：緑 1 kR を天の川くらい（国際明るさ階級 IBC I）＝ 21.5 mag/″² の夜空の表示の値 0.08 × 全天の係数 0.4（夜光と同じ換算）[APPROXIMATION]。
 * 色の明るさの重み（緑 1・赤 0.3・青 0.1）はカメラの写り [ILLUSTRATIVE]（目は暗い所で赤・青をほとんど感じない）。
 */
import {
  AURORA_BOTTOM_KM,
  AURORA_TOP_KM,
  BLUE_RATIO,
  MAG_POLE,
  PEAK_KR_DECADE,
  PEAK_KR_K0,
  PROFILE_BLUE,
  PROFILE_GREEN,
  PROFILE_RED,
  RED_RATIO,
  STORM_RED_RATIO,
  type EmissionProfile,
} from '../../physics/aurora';

const f = (x: number) => x.toFixed(8);
const prof = (name: string, p: EmissionProfile) => /* glsl */ `
float au_${name}(float h) {
  float s = h < ${f(p.peakKm)} ? ${f(p.sigmaLowKm)} : ${f(p.sigmaHighKm)};
  float x = (h - ${f(p.peakKm)}) / s;
  return exp(-x * x) * ${f(1 / ((Math.sqrt(Math.PI) / 2) * (p.sigmaLowKm + p.sigmaHighKm)))};
}`;

/** 1 kR の表示の放射輝度（夜光と同じ換算） */
export const AURORA_PER_KR = 0.08 * 0.4;
/** 色（明るさの重みで割った RGB。Rec.709 の輝度が緑 1・赤 0.3・青 0.1） */
const lum = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const col = (c: [number, number, number], y: number) => `vec3(${c.map((v) => f((v * y) / lum(c))).join(', ')})`;
/** 弧の厚さ（ガウスの σ）[km] */
export const ARC_SIGMA_KM = 10;

/** 地表に立つ視線の標本の数（緑の層 85〜180 km・その上 180〜450 km、ずらして TAA で平均）・宇宙から見るとき */
export const AURORA_STEPS_LOW = 16;
export const AURORA_STEPS_HIGH = 8;
export const AURORA_SPLIT_KM = 180;
export const AURORA_STEPS_SPACE = 12;

/** 宇宙から見るときの表示の倍率（地表の uSkyGain 0.6 × 暗順応 4 と同じ目） */
export const AURORA_SPACE_GAIN = 2.4;

/** rotY・p1FbmRot・uTime・uSpin・uSunDir・uSeed の後に置く */
export const GLSL_AURORA = /* glsl */ `
uniform float uAuroraKp;
// 惑星の半径 [km]（オーロラの高さの尺度）
uniform float uAuroraRkm;
const vec3 AU_POLE = vec3(${MAG_POLE.map(f).join(', ')});
const vec3 AU_GREEN = ${col([0.3, 1.0, 0.45], 1.0)};
const vec3 AU_RED = ${col([1.0, 0.08, 0.1], 0.3)};
const vec3 AU_BLUE = ${col([0.45, 0.2, 1.0], 0.1)};
${prof('green', PROFILE_GREEN)}
${prof('red', PROFILE_RED)}
${prof('blue', PROFILE_BLUE)}
vec2 au_sphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return vec2(1e9, -1e9);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}
// 体固定の点 u（単位）と太陽 sunB から、磁気地方時の角 phi [rad]（正午 0）と地磁気緯度の絶対値 [deg]
vec2 au_magCoords(vec3 u, vec3 sunB) {
  vec3 m = AU_POLE;
  vec3 sp = normalize(sunB - m * dot(sunB, m) + 1e-6);
  vec3 pp = normalize(u - m * dot(u, m) + 1e-6);
  float phi = atan(dot(cross(sp, pp), m), dot(sp, pp));
  return vec2(phi, abs(asin(clamp(dot(u, m), -1.0, 1.0))) * 57.2957795);
}
// 高さ h [km]・体固定の向き u の体積発光 [表示の単位 / km]
vec3 au_volume(vec3 u, float h, vec3 sunB, float kp) {
  vec2 mc = au_magCoords(u, sunB);
  float w = 0.5 * (1.0 + cos(mc.x + 3.14159265));
  float eq = 75.0 - kp + (66.0 - 2.0 * kp - (75.0 - kp)) * w;
  float width = 2.5 + 0.3 * kp + (5.0 + 0.8 * kp - (2.5 + 0.3 * kp)) * w;
  float x = (mc.y - eq) / width;
  if (x < -0.8 || x > 1.5) return vec3(0.0);
  // 磁気地方時の円の上のノイズの位置（0 時で切れ目がない）
  float t = uTime * 0.004;
  vec2 cs = vec2(cos(mc.x), sin(mc.x));
  // 拡散オーロラ（赤道側寄りに広い）
  float diffuse = 0.3 * exp(-((x - 0.35) / 0.5) * ((x - 0.35) / 0.5)) * (0.6 + 0.8 * p1FbmRot(vec3(cs * 2.0, t * 0.5) + uSeed, 1));
  // 弧：3 本。曲がり（経度の低周波）・明るさのまだら・縦の筋
  float arcW = ${f(ARC_SIGMA_KM)} / (width * 111.2);
  float arcs = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float bend = (p1FbmRot(vec3(cs * 4.0, fi * 3.7 + t), 2) - 0.5) * 0.9 + (p1FbmRot(vec3(cs * 18.0, fi * 5.1 + t * 3.0), 1) - 0.5) * 0.25;
    float xi = 0.18 + 0.3 * fi + bend;
    float lit = smoothstep(0.4, 0.62, p1FbmRot(vec3(cs * 3.0, fi * 9.3 + t * 0.7) + uSeed.zxy, 1));
    float rays = 0.45 + 1.1 * p1FbmRot(vec3(cs * 220.0, fi * 2.3 + t * 8.0), 1);
    float d = (x - xi) / arcW;
    arcs += lit * rays * exp(-d * d) * (fi == 0.0 ? 0.6 : 0.42);
  }
  // 真夜中ほど明るい（サブストーム）、昼の側は淡い
  float I = ${f(PEAK_KR_K0)} * pow(10.0, kp / ${f(PEAK_KR_DECADE)}) * (0.35 + 0.65 * w);
  float g = I * (diffuse + arcs);
  // 嵐の赤道側の広い赤い光
  float stormRed = I * ${f(STORM_RED_RATIO)} * smoothstep(4.5, 8.0, kp) * exp(-((x + 0.15) / 0.35) * ((x + 0.15) / 0.35));
  vec3 e = AU_GREEN * g * au_green(h) + AU_RED * (${f(RED_RATIO)} * g + stormRed) * au_red(h) + AU_BLUE * ${f(BLUE_RATIO)} * g * au_blue(h);
  return e * ${f(AURORA_PER_KR)};
}
// 視線 ro + t rd（惑星の座標、半径 1）の [tA, tB] の間を N 点で積分した放射輝度（表示の単位）。jit は 0〜1 のずらし。
// space = 1 なら昼の側の発光は数えない（宇宙から見る惑星の面は昼の尺度なので、10⁻⁶ ほどのオーロラは見えない。街の明かりと同じ）
vec3 au_integrate(vec3 ro, vec3 rd, float tA, float tB, int N, float jit, float space) {
  vec3 sunB = rotY(uSunDir, -uSpin);
  float kp = uAuroraKp;
  float dt = (tB - tA) / float(N);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= N) break;
    vec3 p = ro + rd * (tA + (float(i) + jit) * dt);
    float r = length(p);
    float h = (r - 1.0) * uAuroraRkm;
    if (h < ${f(AURORA_BOTTOM_KM)} || h > ${f(AURORA_TOP_KM)}) continue;
    vec3 ub = rotY(p / r, -uSpin);
    float night = space > 0.5 ? 1.0 - smoothstep(-0.1, 0.03, dot(ub, sunB)) : 1.0;
    if (night > 0.0) acc += au_volume(ub, h, sunB, kp) * night;
  }
  return acc * dt * uAuroraRkm;
}
// 発光の殻 [R + 85 km, R + 450 km] と視線の交わり（tMax まで）。交わらなければ x > y
vec2 au_shellSpan(vec3 ro, vec3 rd, float tMax) {
  vec2 top = au_sphere(ro, rd, 1.0 + ${f(AURORA_TOP_KM)} / uAuroraRkm);
  if (top.x > top.y) return top;
  vec2 bot = au_sphere(ro, rd, 1.0 + ${f(AURORA_BOTTOM_KM)} / uAuroraRkm);
  float a = max(top.x, 0.0);
  // 殻の内側（地表）から見上げるときは下の球を出た所から
  if (bot.x < 0.0 && bot.y > 0.0) a = max(a, bot.y);
  return vec2(a, min(top.y, tMax));
}
// 地表（殻の内側）から見上げる視線：緑の層と上の層を分けて積分（薄い弧を細かく拾う）
vec3 au_groundIntegrate(vec3 ro, vec3 rd, float jit) {
  float t1 = au_sphere(ro, rd, 1.0 + ${f(AURORA_BOTTOM_KM)} / uAuroraRkm).y;
  float t2 = au_sphere(ro, rd, 1.0 + ${f(AURORA_SPLIT_KM)} / uAuroraRkm).y;
  float t3 = au_sphere(ro, rd, 1.0 + ${f(AURORA_TOP_KM)} / uAuroraRkm).y;
  if (t1 <= 0.0) return vec3(0.0);
  return au_integrate(ro, rd, t1, t2, ${AURORA_STEPS_LOW}, jit, 0.0) + au_integrate(ro, rd, t2, t3, ${AURORA_STEPS_HIGH}, jit, 0.0);
}
`;
