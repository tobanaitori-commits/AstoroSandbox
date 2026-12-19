import type { Float64Vec3 } from '../../core/floatingOrigin';
import {
  SCINT_AIRMASS_EXPONENT,
  SCINT_CHROMA_X,
  SCINT_FREQ_MAX,
  SCINT_FREQ_MIN,
  SCINT_SIGMA_SAT,
  SCINT_SIGMA_ZENITH,
  SCINT_TERMS,
  SCINT_TERM_AMPLITUDE,
} from '../../physics/scintillation';
import { GLSL_SKY_CATALOG, MW_IMAGE_MAX } from './skyCatalogGpu';
import { GALACTIC_FROM_EQUATORIAL, MW_IMAGE_ROTATION } from '../../physics/starCatalog';
import { SKY_TUNE_CONTRAST_MAX, SKY_TUNE_CONTRAST_REF } from './skyTune';
import { MW_LIFT_A, MW_TINT_HIGH, MW_TINT_LOW } from './nightLook';
import { BLACKBODY_LUT_TMAX } from '../../physics/blackbody';

/** GLSL の float リテラル（整数値にも小数点を付ける） */
function f(x: number): string {
  return Number.isInteger(x) ? x.toFixed(1) : String(x);
}

/**
 * 高精細な全天スカイフィールド（GLSL ES 3.00）。[APPROXIMATION / ILLUSTRATIVE]
 *   - 星：実在の星表（HYG v4.1、ADR 0028、skyCatalogGpu.ts）を読み込んだらそれを使う。読み込み前・失敗時は
 *     球面セルハッシュによる手続き生成（実在の星表ではない）。
 *     微光星 4 層（S = 60, 140, 320, 700）と天の川（ダストレーン・バルジ・散光星雲）は
 *     `SkyCubemap`（512 px/面 HDR キューブマップ）に事前ベイクして 1 フェッチで参照し、
 *     明るい星 2 層（S = 11, 26）は毎フレーム高解像度・光線フットプリント付きで評価する。
 * 物理として扱っている部分 [ESTABLISHED]：
 *   - 観測者の周波数比 g（重力青方偏移＋ドップラー＋光行差）による色温度シフト T → gT・輝度変換。
 *   - 点光源の立体角 1/g² 補正と重力レンズのフットプリント拡大。
 * 地表視点の星の瞬き [ILLUSTRATIVE]：明るい星 2 層だけに、星ごとの時間変動係数を掛ける
 *   （モデル・出典・単位は src/physics/scintillation.ts。GLSL はその TS 実装と同じ式・同じ定数）。
 *   微光星はベイク済みで静止のまま（肉眼で微光星の瞬きはほとんど分からない）。
 *
 * 依存：GLSL_P1_COMMON（uNoise, uBlackbody, p1* 関数）。
 */

/** 止まった星の X 線の明るさ（可視の基準に対する比、星のコロナ程度）[ILLUSTRATIVE]、ADR 0090 */
export const STAR_XRAY_FRAC = 1e-3;

export const GLSL_SKYFIELD_CORE = /* glsl */ `
// 帯域の光子温度 hν/k [K]
uniform float uBandTheta;

float p1StarTemperature(float h) {
  // 主に K/M 型（橙〜赤）、次いで G/F（黄白）、少数の A/B（青白）
  if (h < 0.52) return mix(2900.0, 4800.0, h / 0.52);
  if (h < 0.86) return mix(4800.0, 7400.0, (h - 0.52) / 0.34);
  return mix(7400.0, 26000.0, pow((h - 0.86) / 0.14, 1.6));
}

// 動く観測者の星空（ADR 0102 追記）：使う側が 1 にすると、可視の色温度の移しを黒体の表の上限（${BLACKBODY_LUT_TMAX} K）より上まで
// レイリー・ジーンズ（可視の明るさ ∝ T）で延ばし、天の川（背景）の明るさを g³ の近似ではなく 5500 K の黒体の比 B(gT)/B(T) で移す。
// 光速に近い宇宙船の前方は g が数十〜数万になり、どちらの近似も外れるため。0 のとき（BH の場面など）は今までどおり
float gSkyBoost = 0.0;
vec3 p1BlackbodyRgbX(float T) {
  if (T <= ${f(BLACKBODY_LUT_TMAX)}) return p1BlackbodyFull(T).rgb;
  return p1BlackbodyFull(${f(BLACKBODY_LUT_TMAX)}).rgb * (T / ${f(BLACKBODY_LUT_TMAX)});
}

// 星の放射（可視：rgb、帯域：スカラー）。flux は静止系での相対フラックス。
vec3 p1StarEmission(float T, float g, int band) {
  float Tobs = g * T;
  if (band == 0 && gSkyBoost > 0.5) return p1BlackbodyRgbX(Tobs) / max(p1BlackbodyFull(T).a, 1e-6) / (g * g);
  if (band == 0) {
    vec4 bb = p1BlackbodyFull(Tobs);
    vec4 bb0 = p1BlackbodyFull(T);
    return bb.rgb / max(bb0.a, 1e-6) / (g * g);
  }
  if (band == 1) return vec3(0.15 * p1PlanckRatio(uBandTheta, Tobs, 10000.0) / (g * g));
  // X 線（1 keV = 1.16 × 10⁷ K）：光球の黒体はほぼ 0。1 万 K の星を基準にすると 1 万 K より熱い星が e³⁰ 倍まで明るくなり、
  // 宇宙から見た空が白い塊で飽和した（ユーザーの指摘 2026-12-19、ADR 0090）。星ごとに自分の静止系の明るさで割り
  // （ブラックホールのそばで青方偏移したときだけ桁違いに明るくなる、の意図は保つ）、止まった星はコロナの X 線ほどの小さな定数
  // （L_X / L_bol ≈ 10⁻⁷〜10⁻³、Güdel 2004, A&ARv 12, 71）[ILLUSTRATIVE]
  if (band == 3) return vec3(${STAR_XRAY_FRAC.toExponential(1)} * min(p1PlanckRatio(uBandTheta, Tobs, T), 1e6) / (g * g));
  return vec3(p1PlanckRatio(uBandTheta, Tobs, 10000.0) / (g * g));
}

// ── 大気シンチレーション（src/physics/scintillation.ts と同じ式）──
// 相対エアマス（Kasten & Young 1989）。e：見かけの高度 [rad]
float p1Airmass(float e) {
  e = max(e, 0.0);
  return 1.0 / (sin(e) + 0.50572 * pow(degrees(e) + 6.07995, -1.6364));
}
// シンチレーション指数 σ_I(X)（Young 1967 の X^1.75 則＋小口径の飽和）
float p1ScintIndex(float X) {
  return ${f(SCINT_SIGMA_SAT)} * tanh(${f(SCINT_SIGMA_ZENITH)} * pow(max(X, 1.0), ${f(SCINT_AIRMASS_EXPONENT)}) / ${f(SCINT_SIGMA_SAT)});
}
// 色間の相関 ρ(X)
float p1ScintChroma(float X) {
  float u = (max(X, 1.0) - 1.0) / ${f(SCINT_CHROMA_X)};
  return exp(-u * u);
}
// 平均 0・分散 1 の時間ノイズ（周波数・位相は key のハッシュで星ごとに決める）。t [s]
float p1ScintNoise(vec3 key, float t) {
  float n = 0.0;
  for (int k = 0; k < ${SCINT_TERMS}; k++) {
    float h = p1Hash13(key + float(k) * 3.71);
    float fr = mix(${f(SCINT_FREQ_MIN)}, ${f(SCINT_FREQ_MAX)}, h);
    float ph = fract(h * 91.7) * 6.2831853;
    n += sin(6.2831853 * fr * t + ph);
  }
  return n * ${f(SCINT_TERM_AMPLITUDE)};
}
// ln⟨exp(a·n)⟩ = N · ln I₀(a·√(2/N))（級数は x⁸ まで）
float p1ScintLogNorm(float a) {
  float x = a * ${f(SCINT_TERM_AMPLITUDE)};
  float y = x * x;
  return ${f(SCINT_TERMS)} * log(1.0 + y / 4.0 + y * y / 64.0 + y * y * y / 2304.0 + y * y * y * y / 147456.0);
}
// 瞬き係数（RGB、時間平均 1）。sc = (s：対数標準偏差, ρ：色相関, t [s], 未使用)
vec3 p1ScintFactor(vec3 key, vec4 sc) {
  float a0 = sc.x * sc.y;
  float a1 = sc.x * sqrt(max(1.0 - sc.y * sc.y, 0.0));
  vec3 lnF = vec3(a0 * p1ScintNoise(key + 101.3, sc.z) - p1ScintLogNorm(a0));
  if (a1 > 1e-4) {
    vec3 nc = vec3(p1ScintNoise(key + 211.7, sc.z), p1ScintNoise(key + 307.9, sc.z), p1ScintNoise(key + 401.1, sc.z));
    lnF += a1 * nc - p1ScintLogNorm(a1);
  }
  return exp(lnF);
}

// 1 層分の星。S：セル密度（1/rad）、prob：セルに星がある確率、peakMax：最大ピーク輝度（HDR）、
// scint：瞬き（sc.x = 0 で無効。p1ScintFactor を参照）
vec3 p1StarLayer(vec3 dir, float S, float prob, float peakMax, float seed, float sigmaRad, float sigmaRef, float g, int band, vec4 scint) {
  float sig = sigmaRad * S;
  float resolved = 1.0 - smoothstep(0.11, 0.17, sig);
  vec3 acc = vec3(0.0);
  if (resolved > 0.0) {
    vec3 p = dir * S;
    vec3 base = floor(p - 0.5);
    float fluxNorm = (sigmaRef * sigmaRef) / (sigmaRad * sigmaRad);
    for (int i = 0; i < 8; i++) {
      vec3 cell = base + vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1));
      float h = p1Hash13(cell + seed);
      if (h < 1.0 - prob) continue;
      vec3 j = vec3(p1Hash13(cell + seed + 1.37), p1Hash13(cell + seed + 2.71), p1Hash13(cell + seed + 5.13));
      vec3 sd = normalize(cell + j);
      vec3 sc = floor(sd * S);
      if (any(notEqual(sc, cell))) continue;
      float ang = length(dir - sd) * S;
      float w = exp(-0.5 * ang * ang / (sig * sig));
      if (w < 1e-4) continue;
      float hb = p1Hash13(cell + seed + 7.77);
      float peak = peakMax * hb * hb * hb * hb;
      float T = p1StarTemperature(p1Hash13(cell + seed + 9.91));
      vec3 em = p1StarEmission(T, g, band);
      if (scint.x > 0.0) em *= p1ScintFactor(cell + seed, scint);
      acc += w * peak * fluxNorm * em;
    }
  }
  float meanPeak = peakMax * 0.2;
  float diffuse = prob * meanPeak * 6.2831853 * pow(sigmaRef * S, 2.0) * 0.55;
  return acc * resolved + (1.0 - resolved) * diffuse * p1StarEmission(5200.0, g, band);
}
`;

const GAL = GALACTIC_FROM_EQUATORIAL;
/**
 * 天の川の画像の共通の部分（焼き込みと実時間の両方。uMwTex の宣言はそれぞれの側）。
 * 画像の 1 画素の角度は 2π / 幅。キューブマップの 1 画素（512 px/面、0.003068 rad）に合う詳細度は log2(0.003068 × 幅 / 2π)
 */
const GLSL_MW_COMMON = /* glsl */ `
// 画像の線形の値を表示の単位へ（手続きの天の川のバルジ ~0.3・円盤 ~0.08 に合わせた）[ILLUSTRATIVE]
const float MW_IMAGE_GAIN = 0.55 * ${MW_IMAGE_MAX.toFixed(4)};
// 本当の銀河座標 → 画像の銀河座標（starCatalog.ts の MW_IMAGE_ROTATION、ADR 0074。GLSL の mat3 は列ごと）
const mat3 MW_IMAGE_ROT = mat3(${[0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => MW_IMAGE_ROTATION[i].toFixed(7)).join(', ')});
// 銀河座標の単位ベクトル → 画像のテクスチャ座標（starCatalog.ts の milkyWayImageUv と同じ式）
vec2 p1MwImageUv(vec3 gc) {
  vec3 q = MW_IMAGE_ROT * gc;
  float b = asin(clamp(q.z, -1.0, 1.0));
  float l = atan(q.y, q.x);
  return vec2(0.5 - l / (2.0 * P1_PI), 0.5 + b / P1_PI);
}
float p1MwCubeLod() {
  return log2(0.00306796 * float(textureSize(uMwTex, 0).x) / 6.2831853);
}
`;

/** 事前ベイク用 GLSL（天の川＋ダストレーン＋微光星 4 層をキューブマップへ書き出す） */
export const GLSL_SKYFIELD_BAKE = /* glsl */ `
${GLSL_SKYFIELD_CORE}
uniform float uStarOn;
// 天の川の画像（skyCatalogGpu.ts の MW_IMAGE_*、読み込めたら uMwOn = 1）
uniform sampler2D uMwTex;
uniform float uMwOn;
${GLSL_MW_COMMON}

vec3 p1MilkyWayImage(vec3 gc) {
  vec2 uv = p1MwImageUv(gc);
  // キューブマップの 1 画素（0.18°）に合う詳細度で引く（4096 px の画像で 1。経度の継ぎ目で微分が飛ばないように固定）
  vec3 c = textureLod(uMwTex, uv, p1MwCubeLod()).rgb;
  return pow(c, vec3(2.2)) * MW_IMAGE_GAIN;
}

vec4 p1BakeSkyPixel(vec3 dir, int band, mat3 galactic) {
  vec3 gc = galactic * dir;
  float b = asin(clamp(gc.z, -1.0, 1.0));
  float l = atan(gc.y, gc.x);
  float diskProf = exp(-0.5 * b * b / (0.105 * 0.105)) * (0.32 + 0.68 * exp(-0.5 * l * l / (1.25 * 1.25)));
  float wide = exp(-0.5 * b * b / (0.28 * 0.28)) * (0.4 + 0.6 * exp(-0.5 * l * l / 1.8));
  float bulge = exp(-0.5 * (l * l / (0.28 * 0.28) + b * b / (0.19 * 0.19)));

  float clouds = p1FbmRot(dir * 1.7 + vec3(3.1, 0.2, 1.7), 5);
  float grain = p1FbmRot(dir * 9.0 + vec3(1.3, 4.1, 0.7), 4);
  float mott = mix(0.35, 1.6, smoothstep(0.3, 0.72, clouds)) * mix(0.75, 1.25, grain);

  float dn1 = p1FbmRot(dir * 2.6 + vec3(7.3, 1.1, 2.9), 5);
  float dn2 = p1FbmRot(dir * 6.5 + vec3(1.9, 8.4, 3.3), 5);
  float dn3 = p1FbmRot(dir * 15.0 + vec3(5.5, 2.2, 9.1), 4);
  float laneB = b - 0.022 * sin(l * 2.7 + 0.6) - 0.05 * (dn1 - 0.5);
  float lane = exp(-0.5 * laneB * laneB / (0.038 * 0.038));
  float dust = lane * (0.55 + 1.3 * smoothstep(0.38, 0.66, dn1));
  dust += exp(-0.5 * b * b / (0.12 * 0.12)) * smoothstep(0.52, 0.72, dn2) * 0.9;
  dust += exp(-0.5 * b * b / (0.09 * 0.09)) * smoothstep(0.56, 0.74, dn3) * 0.6 * (0.5 + dn2);
  dust = max(dust, 0.0);
  vec3 extinction = exp(-dust * vec3(1.55, 2.0, 2.7));

  vec3 diskCol = vec3(0.80, 0.82, 0.92);
  vec3 bulgeCol = vec3(1.0, 0.78, 0.52);
  vec3 em = diskCol * (diskProf * mott * 0.085 + wide * 0.012) + bulgeCol * bulge * mott * 0.32;

  float nebA = p1FbmRot(dir * 4.4 + vec3(11.0, 3.0, 5.0), 5);
  float nebB = p1FbmRot(dir * 5.3 + vec3(2.0, 13.0, 7.0), 5);
  float nebMask = exp(-0.5 * b * b / (0.085 * 0.085));
  float hii = smoothstep(0.6, 0.8, nebA) * nebMask;
  float oiii = smoothstep(0.66, 0.84, nebB) * nebMask;

  // キューブマップ 1 ピクセルの角幅（512 px/面 基準）
  float cubePix = 0.00306796;
  float sigmaCube = cubePix * 0.62;
  float plane = exp(-0.5 * b * b / (0.16 * 0.16));
  vec3 faintStars = vec3(0.0);
  faintStars += p1StarLayer(dir, 60.0, 0.26 * (0.6 + 0.9 * plane), 3.0, 31.0, sigmaCube, sigmaCube, 1.0, band, vec4(0.0));
  faintStars += p1StarLayer(dir, 140.0, 0.22 * (0.45 + 1.3 * plane), 1.6, 47.0, sigmaCube, sigmaCube, 1.0, band, vec4(0.0));
  faintStars += p1StarLayer(dir, 320.0, 0.18 * (0.35 + 1.8 * plane), 0.8, 59.0, sigmaCube, sigmaCube, 1.0, band, vec4(0.0));
  faintStars += p1StarLayer(dir, 700.0, 0.16 * (0.25 + 2.4 * plane), 0.42, 73.0, sigmaCube, sigmaCube, 1.0, band, vec4(0.0));
  // 実在の星表を読み込んだら、暗い星は SkyCubemap が星表の点で描き込む（ADR 0028）
  faintStars *= 1.0 - uStarOn;

  float extScalar = dot(extinction, vec3(0.3333));
  vec3 mw;
  if (band == 0) {
    vec3 neb = vec3(1.0, 0.25, 0.48) * hii * 0.05 + vec3(0.25, 0.85, 0.95) * oiii * 0.025;
    mw = (em + neb + faintStars) * extinction;
    // 実写の天の川（星を除いた ESO のパノラマ）。塵の減光・星雲は画像に写っている
    if (uMwOn > 0.5) mw = p1MilkyWayImage(gc) + faintStars * extinction;
  } else {
    float lum = dot(em, vec3(0.2126, 0.7152, 0.0722));
    if (band == 1) mw = vec3((lum * 0.25 + hii * 0.35) * extScalar);
    else if (band == 2) mw = vec3(lum * 0.12 * pow(extScalar, 2.0));
    else if (band == 3) mw = vec3(bulge * 0.02 + 0.002);
    else mw = vec3(lum * 0.6 * sqrt(extScalar) + dust * diskProf * 0.06 + dust * 0.01);
    mw += faintStars * extScalar;
  }
  return vec4(mw, max(extScalar, 0.05));
}
`;

/** リアルタイム参照用 GLSL（事前ベイク済み uSkyCube ＋ 明るい星 2 層＋任意グリッド） */
export const GLSL_SKYFIELD = /* glsl */ `
${GLSL_SKYFIELD_CORE}

uniform samplerCube uSkyCube;
uniform float uSkyCubeLdr;
${GLSL_SKY_CATALOG}
// 天の川の画像を画面の解像度で（ADR 0069）：キューブマップ（0.18°/画素）に焼いた天の川は、細い暗黒帯の筋がぼやける。
// 画素がキューブの画素より細かいとき、画像をその画素の詳細度で引いた値と、キューブの詳細度で引いた値の差（細部）を足す。
// キューブにはそのまま天の川が焼いてあるので、水面の映り込みや引いて見たときは今までどおり。差はキューブの詳細度に近づくと 0 に
uniform sampler2D uMwTex;
uniform float uMwOn;
${GLSL_MW_COMMON}
// 赤道座標 → 銀河座標（J2000、starCatalog.ts の GALACTIC_FROM_EQUATORIAL。GLSL の mat3 は列ごと）
const mat3 P1_GAL_FROM_EQ = mat3(${[GAL[0], GAL[3], GAL[6], GAL[1], GAL[4], GAL[7], GAL[2], GAL[5], GAL[8]].map((x) => x.toFixed(9)).join(', ')});
vec3 p1MilkyWayDetail(vec3 dir, float fp) {
  float W = float(textureSize(uMwTex, 0).x);
  float lodHi = log2(max(fp, 1e-9) * W / 6.2831853);
  // キューブの画素の詳細度（キューブの双線形の補間のぼけの分 0.5 を足す）
  float lodLo = p1MwCubeLod() + 0.5;
  float k = 1.0 - smoothstep(lodLo - 0.8, lodLo, lodHi);
  if (k <= 0.0) return vec3(0.0);
  vec2 uv = p1MwImageUv(P1_GAL_FROM_EQ * (uSkyEq * dir));
  vec3 hi = pow(textureLod(uMwTex, uv, max(lodHi, 0.0)).rgb, vec3(2.2));
  vec3 lo = pow(textureLod(uMwTex, uv, lodLo).rgb, vec3(2.2));
  return (hi - lo) * MW_IMAGE_GAIN * k;
}

vec3 p1Grid(vec3 d, float pixelAngle) {
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float lon = atan(d.z, d.x);
  float stepA = P1_PI / 12.0;
  float dLat = abs(fract(lat / stepA + 0.5) - 0.5) * stepA;
  float dLon = abs(fract(lon / stepA + 0.5) - 0.5) * stepA * cos(lat);
  float w = pixelAngle * 1.2;
  float line = max(1.0 - smoothstep(0.0, w, dLat), 1.0 - smoothstep(0.0, w, dLon));
  float equator = 1.0 - smoothstep(0.0, w * 1.5, abs(lat));
  return vec3(0.10, 0.35, 0.45) * line * 0.25 + vec3(0.5, 0.25, 0.08) * equator * 0.35;
}

/**
 * 全天の放射輝度。
 *   dir: 光源方向（BH 静止系）, footprint: このピクセルが覆う脱出方向の角幅 [rad]（レンズ込み）,
 *   pixelAngle: レンズなしのピクセル角幅 [rad], g: 観測者の周波数比 E_obs/E_∞,
 *   scint: 明るい星の瞬き（p1ScintFactor の引数。x = 0 で無効）
 */
vec3 p1Sky(vec3 dir, float footprint, float pixelAngle, float g, int band, vec4 scint) {
  vec4 baked = texture(uSkyCube, dir);
  if (uSkyCubeLdr > 0.5) {
    baked.rgb = baked.rgb / max(1.0 - baked.rgb, vec3(1e-3));
  }
  vec3 bg = baked.rgb;
  // ExactView の前景天体マスク（baked.a == 0 の不透明天体上では星空・天の川詳細・DSO の重ね描きを遮蔽する）
  float skyMask = smoothstep(0.005, 0.04, baked.a);
  // 深宇宙天体の画像（ESO など、毎フレーム画面の解像度で。キューブマップの 0.18° では塊になる）。先に引いて、その区画の覆い gDsoCover を得る
  vec3 dso = band == 0 ? p1DsoPatches(dir, max(footprint, pixelAngle)) * skyMask : vec3(0.0);
  float cover = max(band == 0 ? gDsoCover : 0.0, 1.0 - skyMask);
  // 天の川と焼いた暗い星の見え方の調整（skyTune.ts の milkyWayTuneFactor と同じ式）と夜空の演出（ADR 0066、nightLook.ts と同じ式）[ILLUSTRATIVE]：
  //   濃さ exp2(z)・コントラスト (L / ref)^w（上限あり）・細部（周り 1.5° の 4 点の平均との輝度の比を k 乗、0.25〜4 倍）・彩度。
  // 星雲の画像（p1DsoPatches）には掛けない。
  // 天の川の画像には、星雲の画像のある天体（カリフォルニア星雲・すばるなど）も写っている。そこに画素ごとのコントラスト・細部を掛けると、
  // 明るく小さな写りほど何十倍にもなり、ぼけた塊に見えた（ユーザーの指摘 2026-12-13）。星雲の画像の区画の中（縁で滑らかに）では
  // コントラストを周りの平均の明るさで決め、細部と彩度は掛けない。天体の明るさは「星雲の発光」で決まる
  bool tune = uSkyTune.z != 0.0 || uSkyTune.w > 0.0;
  bool detail = band == 0 && uNightSky.z > 0.0;
  if (tune || detail) {
    float Lr = dot(bg, vec3(0.2126, 0.7152, 0.0722));
    float Lm = Lr;
    if (detail || cover > 0.0) {
      vec3 t1 = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
      vec3 t2 = cross(dir, t1);
      const float OFF = 0.026;
      vec3 m4 = texture(uSkyCube, dir + t1 * OFF).rgb + texture(uSkyCube, dir - t1 * OFF).rgb
        + texture(uSkyCube, dir + t2 * OFF).rgb + texture(uSkyCube, dir - t2 * OFF).rgb;
      if (uSkyCubeLdr > 0.5) m4 = 4.0 * (0.25 * m4) / max(1.0 - 0.25 * m4, vec3(1e-3));
      Lm = dot(m4 * 0.25, vec3(0.2126, 0.7152, 0.0722));
    }
    float gOut = 1.0;
    float gIn = 1.0;
    if (tune) {
      float w = uSkyTune.w;
      float kcOut = w > 0.0 ? min(pow(max(Lr, 1e-8) / ${SKY_TUNE_CONTRAST_REF.toFixed(4)}, w), ${SKY_TUNE_CONTRAST_MAX.toFixed(1)}) : 1.0;
      float kcIn = w > 0.0 ? min(pow(max(min(Lr, Lm), 1e-8) / ${SKY_TUNE_CONTRAST_REF.toFixed(4)}, w), ${SKY_TUNE_CONTRAST_MAX.toFixed(1)}) : 1.0;
      gOut = exp2(uSkyTune.z) * kcOut;
      gIn = exp2(uSkyTune.z) * kcIn;
    }
    if (detail) gOut *= clamp(pow(max(Lr, 1e-9) / max(Lm, 1e-9), uNightSky.z), 0.25, 4.0);
    bg *= mix(gOut, gIn, cover);
  }
  if (band == 0 && uNightSky.y != 0.0) {
    float Ls = dot(bg, vec3(0.2126, 0.7152, 0.0722));
    bg = max(vec3(Ls) + (bg - vec3(Ls)) * (1.0 + uNightSky.y * (1.0 - cover)), vec3(0.0));
  }
  // 天の川の仕上げ（ADR 0070、nightLook.ts の mwLiftFactor・mwWarmTint と同じ式）[ILLUSTRATIVE]：淡い光の持ち上げ（1 + s A / (L + A) 倍）と、
  // 色調（淡い所は茶色・明るい所はクリーム色、輝度は保つ）。星雲の画像の区画の中は掛けない
  if (band == 0 && (uMwGrade.x > 0.0 || uMwGrade.y > 0.0)) {
    const float MW_A = ${MW_LIFT_A.toFixed(4)};
    float L = dot(bg, vec3(0.2126, 0.7152, 0.0722));
    vec3 gr = bg;
    if (uMwGrade.x > 0.0) gr *= 1.0 + uMwGrade.x * MW_A / (max(L, 0.0) + MW_A);
    if (uMwGrade.y > 0.0) {
      float x = clamp((L - 0.3 * MW_A) / (2.7 * MW_A), 0.0, 1.0);
      vec3 c = mix(vec3(${MW_TINT_LOW.map((v) => v.toFixed(3)).join(', ')}), vec3(${MW_TINT_HIGH.map((v) => v.toFixed(3)).join(', ')}), x * x * (3.0 - 2.0 * x));
      c /= dot(c, vec3(0.2126, 0.7152, 0.0722));
      float wf = smoothstep(0.01 * MW_A, 0.1 * MW_A, L);
      vec3 m = max(1.0 + (c - 1.0) * uMwGrade.y * wf, vec3(0.0));
      gr *= m / max(dot(m, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    }
    bg = mix(gr, bg, cover);
  }
  // 天の川の細部を画面の解像度で（ADR 0069）。調整のあとに、濃さ（exp2 z）だけを掛けて足す：コントラスト・細部の強調まで掛けると、
  // 画像の JPEG のむらや星を除いた跡が粒になって目立った
  // 星雲の画像の覆いの中は足さない（天の川の画像の同じ天体の写りの輪郭が、写真のまわりに出た。ADR 0072 追記 2）
  if (band == 0 && uMwOn > 0.5 && cover < 1.0) bg = max(bg + p1MilkyWayDetail(dir, max(footprint, pixelAngle)) * exp2(uSkyTune.z) * (1.0 - cover), vec3(0.0));
  // 星雲の発光（ADR 0067）：明るい星雲を足し込みで持ち上げる（1 + k 倍）[ILLUSTRATIVE]
  bg += dso * (1.0 + uNightSky2.x);
  if (gSkyBoost > 0.5) {
    // 比輝度は I_ν/ν³ が不変なので、黒体の背景は温度が g 倍の同じ希釈の黒体（I′_ν(ν) = g³ I_ν(ν/g) = κ B_ν(ν; gT)）
    if (band == 0) bg *= p1BlackbodyRgbX(5500.0 * g) / max(p1BlackbodyFull(5500.0).rgb, vec3(1e-6));
    else bg *= p1PlanckRatio(uBandTheta, 5500.0 * g, 5500.0);
  } else if (band == 0) {
    vec3 shift = p1BlackbodyChroma(5500.0 * g) / max(p1BlackbodyChroma(5500.0), vec3(1e-4)) * (g * g * g);
    bg *= shift;
  } else {
    bg *= 1.0 / max(g * g, 1e-4);
  }

  float sigmaRef = pixelAngle * 0.62;
  float sigma = max(sigmaRef, footprint * 0.62);
  // 実在の星表（ADR 0028）：減光は星の等級に入っているので天の川の塵（baked.a）は掛けない
  // 読み込みの間は星空を隠す（uSkyHold、skyCatalogGpu.ts）
  float show = 1.0 - uSkyHold;
  if (uStarOn > 0.5) {
    // 望遠鏡のときの暗い星（Tycho-2 と統計で補う星、ADR 0091）は p1CatalogStars の中で足す（地表の空と同じ）
    vec3 stars = p1CatalogStars(dir, sigma, sigmaRef, g, band, scint);
    return (bg + stars * skyMask) * show;
  }
  vec3 brightStars = vec3(0.0);
  if (uStarPoints > 0.5) {
    brightStars += p1StarLayer(dir, 11.0, 0.30, 15.0, 0.0, sigma, sigmaRef, g, band, scint);
    brightStars += p1StarLayer(dir, 26.0, 0.30, 6.0, 17.0, sigma, sigmaRef, g, band, scint);
  }
  return (bg + brightStars * baked.a * skyMask) * show;
}
`;

/**
 * 銀河座標系への回転行列（行 = 銀河座標の基底を BH 静止系で表したもの）。
 * 既定の俯瞰カメラ（+z 側から BH を見る）で天の川が画面を斜め約 35° に横切り、バルジが BH の脇に来るよう選んだ演出値。
 */
export function galacticRotationRowMajor(): number[] {
  const tilt = (35 * Math.PI) / 180;
  const a: Float64Vec3 = [Math.cos(tilt), Math.sin(tilt), 0];
  const b: Float64Vec3 = [0, 0, -1];
  const n: Float64Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const c0 = (18 * Math.PI) / 180;
  const c: Float64Vec3 = [Math.cos(c0) * b[0] + Math.sin(c0) * a[0], Math.cos(c0) * b[1] + Math.sin(c0) * a[1], Math.cos(c0) * b[2] + Math.sin(c0) * a[2]];
  const y: Float64Vec3 = [n[1] * c[2] - n[2] * c[1], n[2] * c[0] - n[0] * c[2], n[0] * c[1] - n[1] * c[0]];
  return [c[0], c[1], c[2], y[0], y[1], y[2], n[0], n[1], n[2]];
}
