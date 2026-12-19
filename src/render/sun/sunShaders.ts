/**
 * 太陽シーンの GLSL ES 3.00（THREE.GLSL3）。
 *
 * 座標系・単位系：長さは R_sun = 695,700 km。太陽中心は uSunCenter（俯瞰・断面は原点、光球視点は (0, −1, 0)）。
 * 温度は K。出力は HDR リニア（uEncodeLdr > 0.5 のときだけ c/(1+c) に符号化, HdrPostPipeline の LDR 代替パス）。
 * 可視光以外の帯域は無彩色の強度を出力し、色は HdrPostPipeline の偽色ランプが付ける。
 *
 * 出典・区分：
 *   - 周縁減光：src/physics/solarModel.ts の係数をそのまま埋め込む（CPU と同じ式）
 *   - 色と帯域ごとの温度コントラスト：黒体放射（Planck）[APPROXIMATION]
 *   - 粒状斑（3D セル）・黒点・彩層模様・コロナ・スピキュール：形と明るさは演出 [ILLUSTRATIVE]
 *   - プロミネンス：磁力線ループを半楕円の管で近似した光学的に薄いボリューム [APPROXIMATION / ILLUSTRATIVE]
 *   - 内部断面：標準太陽モデルの LUT（BS05(OP) / Model S の丸めた代表値, solarModel.ts）。色分けは演出
 */
import {
  CORE_BOUNDARY,
  LIMB_DARKENING_COEFFS,
  RADIATIVE_CONVECTIVE_BOUNDARY,
  SOLAR_EFFECTIVE_TEMP_K,
  SOLAR_INTERIOR_LUT_SIZE,
  SOLAR_MODEL_TABLE,
  type SolarBand,
} from '../../physics/solarModel';
import { GLSL_P1_COMMON } from '../raytracer/glslPhase1Common';
import { GLSL_SKYFIELD } from '../raytracer/skyfield';
import { SPOT_COUNT } from './sunLayout';
import { LOOP_COOLING } from '../../physics/solarFlare';

const f = (v: number) => v.toFixed(8);

const limbVec = (band: SolarBand) => `vec2(${f(LIMB_DARKENING_COEFFS[band].a)}, ${f(LIMB_DARKENING_COEFFS[band].b)})`;

/** 断面に引く等温線 [K] → LUT の規格化値 */
const ISOTHERMS = [1.0e7, 5.0e6, 2.0e6, 1.0e6, 3.0e5, 5.0e4].map(
  (T) => Math.log(T / SOLAR_EFFECTIVE_TEMP_K) / Math.log(SOLAR_MODEL_TABLE[0].tempK / SOLAR_EFFECTIVE_TEMP_K),
);

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
uniform float uTime;
uniform float uEncodeLdr;
layout(location = 0) out highp vec4 fragColor;

vec4 sunOutput(vec3 c, float a) {
  c = max(c, vec3(0.0));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  return vec4(c, a);
}
`;

/** 3D セルノイズ（粒状斑・対流セル）。戻り値 (F1, F2, セル乱数)。母点は時間とともに揺れる */
const CELLS = /* glsl */ `
vec3 sunCells(vec3 p, float t) {
  vec3 ip = floor(p);
  vec3 fp = p - ip;
  float f1 = 8.0;
  float f2 = 8.0;
  float id = 0.0;
  for (int k = -1; k <= 1; k++) {
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec3 g = vec3(float(i), float(j), float(k));
        vec3 c = ip + g;
        vec3 h = vec3(p1Hash13(c + 0.11), p1Hash13(c + 7.31), p1Hash13(c + 13.7));
        vec3 o = 0.5 + 0.35 * sin(t * (0.6 + 0.8 * h.zxy) + 6.2831853 * h);
        vec3 d = g + o - fp;
        float dd = dot(d, d);
        if (dd < f1) {
          f2 = f1;
          f1 = dd;
          id = h.x;
        } else if (dd < f2) {
          f2 = dd;
        }
      }
    }
  }
  return vec3(sqrt(f1), sqrt(f2), id);
}
`;

export const surfaceVertex = /* glsl */ `
out vec3 vObj;
out vec3 vWorld;
void main() {
  vObj = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/** フレア（ADR 0049）の uniform。向きは光球の法線 n と同じ座標系（自転しない） */
const FLARE_UNIFORMS = /* glsl */ `
uniform float uFlareOn;
uniform vec3 uFlareSite;   // 中性線の中点（中心からの単位ベクトル）
uniform vec3 uFlareAxis;   // 中性線の向き（接線）
uniform vec4 uFlareGeom;   // x：リボンの間隔の半分 s、y：長さの半分 L、z：リボンの幅、w：リボンの向かい合うずれ [rad]
uniform vec4 uFlareLight;  // x：リボンの明るさ、y：衝撃相（0〜1）、z：白色光の核のコントラスト × 衝撃相
`;

/**
 * 二本のリボン：中性線の両側に s 離れた帯。外側（進む側）の縁が鋭く、内側へ尾を引く。
 * 端は中性線の側へ曲がる J 字形、両側は中性線に沿って逆向きにずれる（シア）。核は進む縁の小さな点 [ILLUSTRATIVE の形]。
 * 戻り値 x：リボン、y：衝撃相の核、z：通り過ぎた後（ループの足元）
 */
const FLARE_RIBBONS = /* glsl */ `
vec4 flareRibbons(vec3 n) {
  if (uFlareOn < 0.5) return vec4(0.0);
  if (dot(n, uFlareSite) < 0.97) return vec4(0.0);
  vec3 across = cross(uFlareSite, uFlareAxis);
  float u = dot(n, uFlareAxis);
  float w = dot(n, across);
  float s = uFlareGeom.x;
  float L = uFlareGeom.y;
  float wid = uFlareGeom.z;
  float side = w >= 0.0 ? 1.0 : -1.0;
  float uu = (u - side * uFlareGeom.w) / L;
  // 縁の揺らぎ（時間で変わらない、場所に固定）と J 字のかぎ
  float wig = (p1Fbm(vec3(u * 70.0 / L, side * 3.1, 1.7), 3) - 0.5) * 0.35 * s + (p1Noise(vec3(u * 260.0 / L, side, 4.2)) - 0.5) * 1.2 * wid;
  float hook = smoothstep(0.62, 1.05, side * uu);
  float wc = s * (1.0 + 0.12 * uu * uu) * (1.0 - 0.75 * hook) + wig;
  float d = side * w - wc;
  float prof = d > 0.0 ? exp(-(d * d) / (wid * wid)) : exp(d / (2.6 * wid));
  float env = 1.0 - smoothstep(0.82, 1.12, abs(uu));
  float knots = 0.45 + 1.1 * p1Fbm(vec3(u * 160.0 / L, w * 160.0 / L, side * 2.3), 3);
  float ribbon = prof * env * knots;
  float kern = exp(-(d * d) / (0.36 * wid * wid)) * env * smoothstep(0.6, 0.78, p1Noise(vec3(u * 420.0 / L, side * 5.0, 9.3 + floor(uTime * 0.25))));
  float swept = (1.0 - smoothstep(0.85 * wc, wc, side * w)) * env;
  return vec4(ribbon, kern, swept, 0.0);
}
`;

/** 光球（球全体と、光球視点の曲面パッチで共用） */
export const photosphereFragment = /* glsl */ `
${HEADER}
${CELLS}
uniform int uBand;
uniform float uBandTheta;
uniform vec3 uSunCenter;
uniform float uCellScale;    // 1 R_sun あたりの粒状斑セル数（実寸より大きい誇張）
uniform float uFeatureScale; // 彩層・活動領域の模様の細かさ
uniform float uRotation;     // 模様の自転角 [rad]
uniform vec4 uSpots[${SPOT_COUNT}];
uniform float uSpotStrength;
uniform float uCut;          // 1：第 1 象限を切り欠く（内部断面）
uniform mat3 uSiteRot;       // 光球に立つ視点：足元の座標系 → 日面の向き（模様・黒点を太陽の表面に固定する、ADR 0083）。ほかは単位行列
uniform float uHoleLocal;    // 光球に立つ視点のコロナホールの強さ（ADR 0083）。負なら球の極から決める（俯瞰・断面）
uniform float uGranBoost;    // 粒状斑の温度の幅：0 前の弱い幅（俯瞰）、1 観測どおり（光球に立つ視点）
uniform float uStarTeffK;    // 恒星の有効温度 [K]（全進化段階・全質量対応）
uniform float uStarGranScale;// 対流セルの細かさの倍率（巨星ほど小さく大きなセル）
uniform float uStarContrast; // 対流コントラストの倍率
${FLARE_UNIFORMS}
uniform vec4 uFlareSpots[2]; // フレアの活動領域の δ 型の黒点の対（n の座標系）
in vec3 vObj;
in vec3 vWorld;

// 黒点 1 つ分：本影・半影（繊維状）と活動領域の重み
void sunSpot(vec3 q, vec4 spot, float warp, inout float umbra, inout float penumbra, inout float active_, inout float fibril) {
  vec3 s = spot.xyz;
  float rad = max(spot.w, 1e-4);
  float d = length(q - s) / rad;
  if (d > 6.0) return;
  active_ = max(active_, 1.0 - smoothstep(1.0, 6.0, d));
  float dw = d * warp;
  if (dw < 1.15) {
    vec3 e1 = normalize(cross(s, vec3(0.0, 0.0, 1.0) + vec3(0.001, 0.002, 0.0)));
    vec3 e2 = cross(s, e1);
    float phi = atan(dot(q, e2), dot(q, e1) + 1e-7);
    fibril = p1Noise(vec3(phi / P1_TWO_PI * 5.0, dw * 0.3, rad * 37.0));
    penumbra = max(penumbra, 1.0 - smoothstep(0.88, 1.08, dw));
    umbra = max(umbra, 1.0 - smoothstep(0.38, 0.52, dw));
  }
}

${FLARE_RIBBONS}

float sunLimb(float mu, int band) {
  float m = 1.0 - clamp(mu, 0.0, 1.0);
  vec2 k = ${limbVec('visible')};
  if (band == 1) k = ${limbVec('h-alpha')};
  else if (band == 2) k = ${limbVec('uv')};
  else if (band == 3) k = ${limbVec('xray')};
  else if (band == 4) k = ${limbVec('ir')};
  return 1.0 - k.x * m - k.y * m * m;
}

void main() {
  if (uCut > 0.5 && all(greaterThan(vObj, vec3(0.0)))) discard;
  vec3 n = normalize(vWorld - uSunCenter);
  vec3 view = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(n, view), 0.0, 1.0);
  float cr = cos(uRotation);
  float sr = sin(uRotation);
  vec3 q = uSiteRot * vec3(cr * n.x - sr * n.z, n.y, sr * n.x + cr * n.z);

  // 黒点：本影・半影（繊維状）と、周囲の活動領域の重み
  float umbra = 0.0;
  float penumbra = 0.0;
  float active_ = 0.0;
  float fibril = 0.5;
  float warp = 1.0 + 0.45 * (p1Fbm(q * 9.0 * uFeatureScale, 3) - 0.5);
  for (int i = 0; i < ${SPOT_COUNT}; i++) sunSpot(q, uSpots[i], warp, umbra, penumbra, active_, fibril);
  umbra *= uSpotStrength;
  penumbra *= uSpotStrength;
  active_ *= uSpotStrength;
  // フレアの活動領域（ADR 0049）：黒点の表示を切っても出す（フレアの足場）。場所は自転しない n の座標系
  if (uFlareOn > 0.5) {
    float wf = 1.0 + 0.45 * (p1Fbm(n * 9.0 * uFeatureScale, 3) - 0.5);
    sunSpot(n, uFlareSpots[0], wf, umbra, penumbra, active_, fibril);
    sunSpot(n, uFlareSpots[1], wf, umbra, penumbra, active_, fibril);
  }
  vec4 fr = flareRibbons(n);

  // 粒状斑：明るい上昇流のセルと暗い下降流のレーン。1 ピクセル未満になる所は平均値へ
  vec3 cp = q * uCellScale * max(uStarGranScale, 0.08);
  float aa = smoothstep(0.35, 1.1, length(fwidth(cp)));
  vec3 cell = sunCells(cp, uTime * 0.9);
  // 温度の幅は観測に合わせる：粒の中心 ≈ 6100 K、間の暗い筋 ≈ 5300 K（可視の連続光でコントラスト ≈ 15〜20 %、
  // DKIST・SST の像）。以前の −300/+150 K では敷石のような薄い網目になり、熱く見えなかった（ユーザーの指摘 2026-12-12）
  // 俯瞰（セルを実寸より大きく誇張した球）は前の弱い幅のまま（強くすると敷石の球に見えた）。uGranBoost：光球に立つ視点だけ 1
  float lane0 = smoothstep(0.0, 0.22, cell.y - cell.x);
  float gran0 = -300.0 * (1.0 - lane0) + 150.0 * lane0 * (1.0 - smoothstep(0.1, 0.9, cell.x)) + 130.0 * (cell.z - 0.5);
  float lane = smoothstep(0.0, 0.32, cell.y - cell.x);
  float dome = 1.0 - smoothstep(0.0, 0.85, cell.x);
  float gran1 = -480.0 * (1.0 - lane) + 330.0 * lane * dome - 60.0 + 160.0 * (cell.z - 0.5);
  float gran = mix(gran0, gran1, uGranBoost);
  lane = mix(lane0, lane, uGranBoost);
  gran = mix(gran, 0.0, aa);
  float mottle = p1Fbm(q * 3.0 * uFeatureScale + vec3(0.0, uTime * 0.004, 0.0), 4) - 0.5;
  float tRef = max(uStarTeffK, 1200.0);
  float tRatio = tRef / ${f(SOLAR_EFFECTIVE_TEMP_K)};
  float T = tRef + (gran + 120.0 * mottle) * tRatio * uStarContrast;
  T = mix(T, tRef * (0.866 + 0.11 * (fibril - 0.5)), penumbra);
  T = mix(T, tRef * 0.675, umbra);
  T = max(T, 1200.0);

  float limb = sunLimb(mu, uBand);
  vec3 col;
  if (uBand == 0) {
    // 周縁ほど高い（低温の）層が見えるので、色温度もわずかに下げる
    col = p1BlackbodyChroma(T * (0.9 + 0.1 * mu)) * p1PlanckRatio(uBandTheta, T, tRef) * limb;
    // 白色光フレアの核：衝撃相だけ、青白い連続光
    col += vec3(0.92, 0.96, 1.08) * uFlareLight.z * (fr.y + 0.3 * fr.x);
  } else if (uBand == 4) {
    col = vec3(0.85 * p1PlanckRatio(uBandTheta, T, tRef) * limb);
    col += vec3(0.6 * uFlareLight.z * fr.y);
  } else if (uBand == 1) {
    // Hα：彩層の細い繊維、明るいプラージュ、暗いフィラメント
    vec3 sp = q * uFeatureScale;
    float flow = p1Fbm(sp * 4.0, 3);
    float thread = p1Fbm(sp * vec3(14.0, 42.0, 14.0) + flow * 1.6 + vec3(0.0, uTime * 0.01, 0.0), 3);
    float plage = active_ * smoothstep(0.42, 0.68, p1Fbm(sp * 17.0, 3));
    float ridge = 1.0 - abs(2.0 * p1Fbm(sp * 2.3 + vec3(4.2, 1.3, 7.7), 4) - 1.0);
    float filament = smoothstep(0.93, 0.985, ridge) * smoothstep(0.46, 0.6, p1Fbm(sp * 1.4 + 9.1, 3));
    float I = 0.48 + 0.75 * (thread - 0.5) + 0.1 * (lane - 0.5) * (1.0 - aa) + 1.1 * plage;
    I *= 1.0 - 0.72 * filament;
    I *= 1.0 - 0.8 * umbra - 0.35 * penumbra;
    // 二本のリボン（Hα の中心で静かな彩層の数倍）と衝撃相の明るい核
    I += uFlareLight.x * fr.x + 2.5 * uFlareLight.y * fr.y;
    col = vec3(max(I, 0.02) * limb);
  } else if (uBand == 2) {
    // 紫外線：超粒状斑のネットワークと、活動領域の明るいループ
    vec3 net = sunCells(q * 11.0 * uFeatureScale, uTime * 0.15);
    float network = 1.0 - smoothstep(0.0, 0.25, net.y - net.x);
    float loops = 1.0 - abs(2.0 * p1Fbm(q * 21.0 * uFeatureScale + vec3(uTime * 0.012), 4) - 1.0);
    float I = 0.16 + 0.22 * network + 3.2 * active_ * active_ * pow(clamp(loops, 0.0, 1.0), 5.0) + 0.4 * active_;
    I *= 1.0 - 0.6 * umbra;
    // 紫外線のリボンと、リボンが通り過ぎた後のループの足元の明るさ
    I += 1.6 * uFlareLight.x * (fr.x + 0.3 * fr.z) + 3.0 * uFlareLight.y * fr.y;
    col = vec3(I * limb);
  } else {
    // X 線：光学的に薄い高温コロナ。活動領域が明るく、コロナホール（極など）は暗い。周縁は明るくなる
    // 光球に立つ視点は足元が +y なので q.y で極を判定できない。立つ緯度の重み uHoleLocal を使い、縁を少しまだらにする
    float hole = uHoleLocal < 0.0
      ? max(smoothstep(0.72, 0.92, abs(q.y) + 0.3 * mottle), smoothstep(0.6, 0.7, p1Fbm(q * 0.9 + 3.3, 3)))
      : uHoleLocal * smoothstep(0.15, 0.45, 0.5 + mottle + 0.5 * uHoleLocal);
    hole *= 1.0 - active_;
    float haze = p1Fbm(q * 6.0 * uFeatureScale + vec3(uTime * 0.01), 4);
    float knots = smoothstep(0.48, 0.72, p1Fbm(q * 19.0 * uFeatureScale - vec3(uTime * 0.02), 4));
    float I = mix(0.05 + 0.18 * haze, 0.012, hole) + active_ * active_ * (0.5 + 4.0 * knots);
    // 硬 X 線の足元の源（衝撃相）
    I += 1.5 * uFlareLight.y * fr.y + 0.25 * uFlareLight.x * fr.x;
    col = vec3(I / sqrt(max(mu, 0.12)));
  }
  fragColor = sunOutput(col, 1.0);
}
`;

/** コロナ：視線の太陽中心への最接近距離 b と方向から決める加算合成のハロー [ILLUSTRATIVE] */
export const coronaFragment = /* glsl */ `
${HEADER}
uniform int uBand;
in vec3 vObj;
in vec3 vWorld;
void main() {
  vec3 rd = normalize(vWorld - cameraPosition);
  float t = max(-dot(cameraPosition, rd), 0.0);
  vec3 p = cameraPosition + t * rd;
  float b = length(p);
  if (b < 0.985 || b > 7.0) discard;
  vec3 dir = p / b;
  float r = max(b, 1.0);
  float stream = smoothstep(0.44, 0.7, p1Fbm(dir * 0.6 + vec3(0.0, 0.0, uTime * 0.0015), 4));
  float rays = p1Fbm(dir * 2.6 + vec3(uTime * 0.003, 0.0, 0.0), 3);
  float equator = 0.45 + 0.55 * (1.0 - dir.y * dir.y);
  float I = (0.75 * pow(r, -7.0) + 0.1 * pow(r, -3.0)) * (0.55 + 0.9 * rays);
  I += 0.28 * stream * equator * pow(r, -2.6) * (0.5 + rays);
  I *= smoothstep(0.985, 1.004, b) * (1.0 - smoothstep(3.5, 7.0, b));
  vec3 col;
  if (uBand == 0) col = vec3(0.82, 0.88, 1.0) * I * 0.55;
  else if (uBand == 1) col = vec3(I * 0.2);
  else if (uBand == 2) col = vec3(I * 0.75);
  else if (uBand == 3) col = vec3(I * 1.1);
  else col = vec3(I * 0.15);
  fragColor = sunOutput(col, 1.0);
}
`;

/** 全天背景（SkyCubemap ＋ 明るい星 2 層） */
export const skyVertex = /* glsl */ `
out vec3 vDir;
void main() {
  // vDir は天球の向き（キューブマップの座標系）。メッシュの回転だけ表示の向きに掛ける（sandbox の近接描画で
  // 自転軸の傾いた惑星の座標系へ移すとき、ADR 0027 V4。ふつうは単位行列）
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(mat3(modelMatrix) * position + cameraPosition, 1.0);
}
`;

export const skyFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
${GLSL_P1_COMMON}
${GLSL_SKYFIELD}
uniform int uBand;
uniform float uEncodeLdr;
uniform float uPixelAngle;
uniform float uSkyGain;
in vec3 vDir;
layout(location = 0) out highp vec4 fragColor;
void main() {
  vec3 c = max(p1Sky(normalize(vDir), uPixelAngle, uPixelAngle, 1.0, uBand, vec4(0.0)) * uSkyGain, vec3(0.0));
  if (uEncodeLdr > 0.5) c = c / (1.0 + c);
  fragColor = vec4(c, 1.0);
}
`;

/** プロミネンス：アーチを囲む箱の中をレイマーチング */
export const prominenceFragment = /* glsl */ `
${HEADER}
uniform int uBand;
uniform float uFrame;
uniform vec3 uSunCenter;
uniform vec3 uOrigin;
uniform mat3 uToLocal;   // ワールド → アーチ座標（x：足元を結ぶ向き、y：鉛直）
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uHalfSpan;
uniform float uHeight;
uniform float uWidth;
uniform float uSeed;
uniform float uGain;     // 立つ緯度による強さ（ADR 0083）。0 なら描かない
uniform int uSteps;
in vec3 vObj;
in vec3 vWorld;

void main() {
  if (uGain <= 0.001) discard;
  vec3 wr = normalize(vWorld - cameraPosition);
  vec3 ro = uToLocal * (cameraPosition - uOrigin);
  vec3 rd = uToLocal * wr;
  vec3 safeRd = mix(rd, vec3(1e-6), vec3(lessThan(abs(rd), vec3(1e-6))));
  vec3 t0 = (uBoxMin - ro) / safeRd;
  vec3 t1 = (uBoxMax - ro) / safeRd;
  vec3 tlo = min(t0, t1);
  vec3 thi = max(t0, t1);
  float tn = max(max(tlo.x, tlo.y), max(tlo.z, 0.0));
  float tf = min(thi.x, min(thi.y, thi.z));
  // 太陽面より向こう側は隠れる
  vec3 oc = cameraPosition - uSunCenter;
  float bq = dot(oc, wr);
  float disc = bq * bq - (dot(oc, oc) - 1.0);
  if (disc > 0.0) {
    float th = -bq - sqrt(disc);
    if (th > 0.0) tf = min(tf, th);
  }
  if (tf <= tn) discard;

  float dt = (tf - tn) / float(uSteps);
  float t = tn + dt * p1Ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));
  float acc = 0.0;
  for (int i = 0; i < 128; i++) {
    if (i >= uSteps) break;
    vec3 q = ro + rd * t;
    t += dt;
    vec2 e = vec2(q.x / uHalfSpan, q.y / uHeight);
    float rho = max(length(e), 1e-3);
    // 楕円までの距離の 1 次近似 (ρ − 1)/|∇ρ|
    float grad = length(vec2(q.x / (uHalfSpan * uHalfSpan), q.y / (uHeight * uHeight))) / rho;
    float dp = (rho - 1.0) / max(grad, 1e-3);
    float d2 = (dp * dp + q.z * q.z) / (uWidth * uWidth);
    if (d2 > 5.0) continue;
    float theta = atan(e.y, e.x + 1e-6);
    // 磁力線に沿って流れる細い筋
    vec3 u = vec3(theta * 0.35 - uTime * 0.045, dp / uWidth * 0.17 + uSeed, q.z / uWidth * 0.17 + 0.1 * theta);
    float strand = smoothstep(0.44, 0.68, p1Fbm(u, 3));
    acc += exp(-1.3 * d2) * (0.08 + 1.9 * strand) * smoothstep(-0.002, 0.004, q.y) * dt;
  }
  float I = acc / uWidth * uGain;
  vec3 col;
  if (uBand == 0) col = vec3(1.0, 0.22, 0.3) * I * 0.16;
  else if (uBand == 1) col = vec3(I * 0.85);
  else if (uBand == 2) col = vec3(I * 1.2);
  // 軟 X 線：プロミネンスは 1 万 K の冷たいガスなので光らない（周りのコロナより暗い空洞に見える。加算合成なので 0 に近い値）
  else if (uBand == 3) col = vec3(I * 0.015);
  else col = vec3(I * 0.06);
  fragColor = sunOutput(col, 1.0);
}
`;

/**
 * ポストフレアループのアーケード（ADR 0049）：箱の中をレイマーチング。座標は x：中性線に沿う、y：鉛直、z：中性線を横切る。
 * 半径 ρ のループはリボンがそこにあった時刻にできたもの（外ほど新しい入れ子）。年齢で X 線 → 紫外線 → Hα と冷える
 * （solarFlare.ts の loopBandWeights と同じ式）。Hα では足元へ落ちるコロナの雨。X 線では衝撃相のループの上の源（Masuda 1994）。
 */
export const flareArcadeFragment = /* glsl */ `
${HEADER}
uniform int uBand;
uniform float uFrame;
uniform vec3 uSunCenter;
uniform vec3 uOrigin;
uniform mat3 uToLocal;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform int uSteps;
uniform vec4 uArc;       // x：s₀、y：V τ [rad]、z：τ [s]、w：始まりからの時間 [s]
uniform vec4 uArcShape;  // x：長さの半分 L、y：ずれ（シア）、z：今のループの半径 s、w：明るさ
uniform float uArcImp;   // 衝撃相（0〜1）
uniform vec2 uArcForm;   // ループのでき方の重み：極大の時刻・減衰の時間 [s]（solarFlare.loopFormationWeight）
in vec3 vObj;
// ループの管の半径・並ぶ間隔 [R_sun]（約 800 km・2,800 km）と 1 区画の本数 [ILLUSTRATIVE]
const float LOOP_W = 0.00115;
const float LOOP_DX = 0.004;
const int LOOP_N = 4;
in vec3 vWorld;

vec3 arcBands(float age) {
  float xr = exp(-max(age, 0.0) / ${f(LOOP_COOLING.xrayTauS)});
  float a = (age - ${f(LOOP_COOLING.uvPeakS)}) / ${f(LOOP_COOLING.uvWidthS)};
  float b = (age - ${f(LOOP_COOLING.haPeakS)}) / ${f(LOOP_COOLING.haWidthS)};
  float uv = exp(-a * a);
  float ha = exp(-b * b);
  return vec3(xr, uv, ha);
}

void main() {
  vec3 wr = normalize(vWorld - cameraPosition);
  vec3 ro = uToLocal * (cameraPosition - uOrigin);
  vec3 rd = uToLocal * wr;
  vec3 safeRd = mix(rd, vec3(1e-6), vec3(lessThan(abs(rd), vec3(1e-6))));
  vec3 t0 = (uBoxMin - ro) / safeRd;
  vec3 t1 = (uBoxMax - ro) / safeRd;
  vec3 tlo = min(t0, t1);
  vec3 thi = max(t0, t1);
  float tn = max(max(tlo.x, tlo.y), max(tlo.z, 0.0));
  float tf = min(thi.x, min(thi.y, thi.z));
  vec3 oc = cameraPosition - uSunCenter;
  float bq = dot(oc, wr);
  float disc = bq * bq - (dot(oc, oc) - 1.0);
  if (disc > 0.0) {
    float th = -bq - sqrt(disc);
    if (th > 0.0) tf = min(tf, th);
  }
  if (tf <= tn) discard;

  float s0 = uArc.x;
  float vt = uArc.y;
  float tau = uArc.z;
  float tNow = uArc.w;
  float L = uArcShape.x;
  float sNow = uArcShape.z;
  // 中性線を軸とする円柱（半径 = 今のループ + 光球の曲がりの余裕）の中だけを進む
  float Rc = sNow + 3.0 * LOOP_W + 0.5 * uBoxMax.x * uBoxMax.x;
  float ca = rd.y * rd.y + rd.z * rd.z;
  float cb = ro.y * rd.y + ro.z * rd.z;
  float cc = ro.y * ro.y + ro.z * ro.z - Rc * Rc;
  float cd = cb * cb - ca * cc;
  if (cd <= 0.0 || ca < 1e-12) discard;
  cd = sqrt(cd);
  tn = max(tn, (-cb - cd) / ca);
  tf = min(tf, (-cb + cd) / ca);
  if (tf <= tn) discard;
  float dt = (tf - tn) / float(uSteps);
  float t = tn + dt * p1Ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));
  vec3 acc = vec3(0.0); // X 線・紫外線・Hα
  float top = 0.0;
  for (int i = 0; i < 160; i++) {
    if (i >= uSteps) break;
    vec3 q = ro + rd * t;
    t += dt;
    // 光球の曲がり（足元の高さ）を引いた鉛直の高さ
    float y = q.y + 0.5 * (q.x * q.x + q.z * q.z);
    if (y < 0.0) continue;
    float rho = length(vec2(y, q.z));
    if (rho > sNow + 3.0 * LOOP_W || rho < s0 * 0.5) continue;
    float f = clamp((rho - s0) / vt, 0.0, 0.999);
    // 初めのループほど中性線に沿って強くずれる（強いシアから弱いシアへ）。ずれはその半径のループのもの
    float xs = q.x - uArcShape.y * (1.0 - f) * q.z / max(rho, 1e-5);
    float env = 1.0 - smoothstep(0.5, 1.08, abs(xs) / L);
    if (env <= 0.0) continue;
    float theta = atan(y + 1e-7, q.z);
    float arc = abs(theta - 1.5707963);
    // 1 本ずつのループ：x の区画ごとに LOOP_N 本、できた時刻は始まりから今までに一様（年齢が冷え方を決める）
    float c0 = floor(xs / LOOP_DX - 0.5);
    for (int ci = 0; ci < 2; ci++) {
      float cell = c0 + float(ci);
      for (int j = 0; j < LOOP_N; j++) {
        vec3 h = vec3(p1Hash13(vec3(cell, float(j), 1.3)), p1Hash13(vec3(cell, float(j), 7.9)), p1Hash13(vec3(cell, float(j), 4.1)));
        float tk = h.x * tNow;
        float rk = s0 + vt * (1.0 - exp(-tk / tau));
        float xk = (cell + h.y) * LOOP_DX;
        float dr = (rho - rk) / LOOP_W;
        float dx = (xs - xk) / LOOP_W;
        float d2 = dr * dr + dx * dx;
        if (d2 > 6.0) continue;
        // できた時刻のエネルギーの解放の速さで重みづけ（フレアが弱まるとループもできにくくなる）
        float wk = tk <= uArcForm.x ? 1.0 : exp(-(tk - uArcForm.x) / max(uArcForm.y, 1.0));
        float dens = exp(-d2) * (0.4 + 1.2 * h.z) * env * wk;
        vec3 bw = arcBands(tNow - tk);
        // Hα：足元へ落ちるコロナの雨の塊
        float rain = smoothstep(0.45, 0.8, p1Noise(vec3(arc * 7.0 - uTime * 0.08, cell * 1.7 + float(j) * 3.1, 2.2)));
        acc += dens * vec3(bw.x, bw.y, bw.z * (0.3 + 1.8 * rain)) * dt;
      }
    }
    // ループの上の硬 X 線源（衝撃相）
    float dtop = length(vec2(y - sNow * 1.08, q.z)) / max(0.18 * sNow, 1e-4);
    top += exp(-dtop * dtop) * env * dt;
  }
  acc *= uArcShape.w / LOOP_W;
  top *= uArcShape.w * uArcImp / max(sNow, 1e-4);
  vec3 col;
  if (uBand == 0) col = vec3(1.0, 0.22, 0.3) * acc.z * 0.16;
  else if (uBand == 1) col = vec3(acc.z * 0.9);
  else if (uBand == 2) col = vec3(acc.y * 1.3 + acc.x * 0.25);
  else if (uBand == 3) col = vec3(acc.x * 0.45 + top * 2.0);
  else col = vec3(acc.z * 0.06);
  fragColor = sunOutput(col, 1.0);
}
`;

/** スピキュール：InstancedMesh の帯を頂点シェーダーで伸縮（JS の毎フレーム更新なし） */
export const spiculeVertex = /* glsl */ `
in vec3 aBase;
in vec3 aDir;
in vec4 aShape; // 高さ, 半幅, 位相, 寿命 [s]
uniform float uTime;
uniform float uSpiculeHeight; // 立つ緯度による高さの倍率（コロナホールで長い、ADR 0083）
// 立つ地点を動かすと足元の束が流れる（ADR 0083）：接平面の東・北（足元の座標系）と、地点の東・北への移動 [rad]。
// 束は一辺 uSpicTile の正方形の繰り返しに置き、移動の分ずらして折り返す（折り返す縁は地平線の外）
uniform vec3 uSpicEast;
uniform vec3 uSpicNorth;
uniform vec2 uSpicShift;
uniform float uSpicTile;
out float vAlong;
out float vSide;
out float vGrow;
void main() {
  float life = fract(uTime / aShape.w + aShape.z);
  float grow = max(sin(3.14159265 * life), 0.0);
  float s = position.y;
  // 足元の点（太陽中心からの単位ベクトル n0 − (0,1,0)）を接平面の座標へ移し、ずらして折り返し、球面へ戻す
  vec3 n0 = aBase + vec3(0.0, 1.0, 0.0);
  vec2 t = vec2(dot(n0, uSpicEast), dot(n0, uSpicNorth)) / max(n0.y, 1e-3) - uSpicShift;
  t = mod(t + 0.5 * uSpicTile, uSpicTile) - 0.5 * uSpicTile;
  vec3 n1 = normalize(vec3(0.0, 1.0, 0.0) + t.x * uSpicEast + t.y * uSpicNorth);
  vec3 base = n1 - vec3(0.0, 1.0, 0.0);
  vec3 axis = normalize(normalize(aDir) - n0 + n1);
  vec3 bend = normalize(cross(axis, vec3(0.37, 0.0, 0.93)));
  float hgt = aShape.x * uSpiculeHeight;
  vec3 p = base + axis * (hgt * grow * s) + bend * (0.22 * hgt * s * s * sin(uTime * 0.8 + aShape.z * 40.0));
  vec3 side = cross(axis, normalize(cameraPosition - p));
  float len = length(side);
  side = len > 1e-5 ? side / len : bend;
  p += side * (position.x * aShape.y * (1.0 - 0.75 * s));
  vAlong = s;
  vSide = position.x;
  vGrow = grow;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
}
`;

export const spiculeFragment = /* glsl */ `
${HEADER}
uniform int uBand;
in float vAlong;
in float vSide;
in float vGrow;
void main() {
  float I = clamp(1.0 - abs(vSide), 0.0, 1.0) * (1.0 - 0.65 * vAlong) * smoothstep(0.0, 0.25, vGrow);
  vec3 col;
  if (uBand == 0) col = vec3(1.0, 0.45, 0.4) * I * 0.07;
  else if (uBand == 1) col = vec3(I * 0.3);
  else if (uBand == 2) col = vec3(I * 0.16);
  else if (uBand == 3) col = vec3(0.0);
  else col = vec3(I * 0.03);
  fragColor = sunOutput(col, 1.0);
}
`;

/** 内部の切欠き面：標準太陽モデルの LUT で温度・密度を参照 */
export const cutFaceFragment = /* glsl */ `
${HEADER}
${CELLS}
uniform highp sampler2D uSolarLut;
uniform float uProbe;
uniform float uFaceShade;
in vec3 vObj;
in vec3 vWorld;

float sunLine(float x, float x0, float w) {
  return 1.0 - smoothstep(0.5 * w, 1.5 * w, abs(x - x0));
}

void main() {
  float r = length(vWorld);
  float rc = clamp(r, 0.0, 1.0);
  float px = max(fwidth(r), 1e-5);
  vec4 s = texture(uSolarLut, vec2((rc * ${f(SOLAR_INTERIOR_LUT_SIZE - 1)} + 0.5) / ${f(SOLAR_INTERIOR_LUT_SIZE)}, 0.5));
  float temp = s.r; // ln T の規格化値
  float rho = s.g;  // ln ρ の規格化値

  vec3 col;
  if (r < ${f(CORE_BOUNDARY)}) {
    col = mix(vec3(1.0, 0.97, 0.82), vec3(1.0, 0.74, 0.3), smoothstep(0.0, ${f(CORE_BOUNDARY)}, r));
  } else if (r < ${f(RADIATIVE_CONVECTIVE_BOUNDARY)}) {
    col = mix(vec3(0.95, 0.52, 0.12), vec3(0.62, 0.19, 0.05), smoothstep(${f(CORE_BOUNDARY)}, ${f(RADIATIVE_CONVECTIVE_BOUNDARY)}, r));
  } else {
    // 対流層：外向きに流れるセル模様
    vec3 outward = vWorld / max(r, 1e-4);
    vec3 cell = sunCells(vWorld * 13.0 - outward * (uTime * 0.35), uTime * 0.5);
    float up = 1.0 - smoothstep(0.05, 0.85, cell.x);
    float lane = smoothstep(0.0, 0.2, cell.y - cell.x);
    col = vec3(0.5, 0.1, 0.035) * (0.55 + 0.75 * up) * mix(0.55, 1.0, lane);
    col = mix(col, p1BlackbodyChroma(${f(SOLAR_EFFECTIVE_TEMP_K)}) * 0.75, smoothstep(0.985, 1.0, r));
  }
  col *= 0.35 + 0.5 * temp + 0.15 * rho;

  // 等温線
  float tw = max(fwidth(temp), 1e-5);
  float iso = 0.0;
${ISOTHERMS.map((v) => `  iso = max(iso, sunLine(temp, ${f(v)}, tw));`).join('\n')}
  col = mix(col, vec3(1.0, 0.92, 0.75), 0.28 * iso);

  // 中心核の外縁（破線）とタコクライン（放射層と対流層の境界）
  float dash = step(0.5, fract(atan(vWorld.y + vWorld.z, vWorld.x + vWorld.z + 1e-6) * 18.0));
  col = mix(col, vec3(1.0, 1.0, 0.92), 0.55 * dash * sunLine(r, ${f(CORE_BOUNDARY)}, px));
  col = mix(col, vec3(0.75, 0.85, 1.0), sunLine(r, ${f(RADIATIVE_CONVECTIVE_BOUNDARY)}, 1.4 * px));

  col *= uFaceShade;
  // 深さプローブ
  col = mix(col, vec3(0.2, 1.5, 1.9), sunLine(r, uProbe, 1.7 * px));
  fragColor = sunOutput(col, 1.0);
}
`;

/** 光子の軌跡（歩幅は大幅な誇張 [ILLUSTRATIVE]） */
export const walkVertex = /* glsl */ `
in float aIndex;
uniform float uHead;
out float vAge;
void main() {
  vAge = uHead - aIndex;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

export const walkFragment = /* glsl */ `
${HEADER}
in float vAge;
void main() {
  float recent = exp(-max(vAge, 0.0) / 45.0);
  vec3 col = mix(vec3(0.18, 0.4, 0.75), vec3(0.9, 1.7, 2.0), recent);
  fragColor = sunOutput(col, 0.45 + 0.55 * recent);
}
`;

export const markerFragment = /* glsl */ `
${HEADER}
in vec3 vObj;
in vec3 vWorld;
void main() {
  fragColor = sunOutput(vec3(2.6, 4.2, 5.0) * (0.9 + 0.1 * sin(uTime * 9.0)), 1.0);
}
`;
