/**
 * オーロラの描画（ADR 0047・0077）。式は src/physics/aurora.ts・auroraPrecip.ts と同じ（オーバル・磁気地方時・磁力線・サブストーム・発光の表）。
 * 発光：降り込む電子の特性エネルギー E₀ ごとの 4 本（緑 557.7・赤 630.0・青 427.8・ピンク N₂ 第 1 正帯）の高さの分布の表
 *   （auroraPrecip.buildEmissionTable、Fang et al. 2010 の電離 + 簡単な光化学）を、構造ごとの E₀ で引く。
 *   1 点に重なる構造はエネルギーの流束で重みを付けた ln E₀ の平均で 1 回だけ引く [APPROXIMATION]。
 * 形：拡散オーロラ・3 本の弧（ひだ・曲がり・まだら・磁力線に沿う光線）・脈動オーロラの斑点 [ILLUSTRATIVE の形]。
 *   構造は基準の高さ 110 km の足元の座標で決め、双極子の磁力線に沿って上下に伸ばす（カーテンが傾き、真下から見上げると磁気天頂に集まる）。
 * 動き：光線は弧に沿って流れ、サブストーム（aurora.substormState、uniform で渡す）で明るさ・広がり・ひだの深さ・流れの速さが変わる。
 * 明るさの換算：緑 1 kR を天の川くらい（国際明るさ階級 IBC I）＝ 21.5 mag/″² の夜空の表示の値 0.08 × 全天の係数 0.4（夜光と同じ換算）[APPROXIMATION]。
 * 色の明るさの重み（緑 1・赤 0.3・ピンク 0.1・青 0.1）はカメラの写り [ILLUSTRATIVE]（目は暗い所で赤・青をほとんど感じない。N₂ 第 1 正帯の大半は 650〜690 nm より長く、写りが弱い）。
 */
import * as THREE from 'three';
import {
  AURORA_BOTTOM_KM,
  AURORA_TOP_KM,
  E0_ARCS_KEV,
  E0_DIFFUSE_KEV,
  E0_NOON_FACTOR,
  E0_PULSATING_KEV,
  FOOTPRINT_REF_KM,
  MAG_POLE,
  PEAK_KR_DECADE,
  PEAK_KR_K0,
  PROFILE_RED,
  STORM_RED_RATIO,
  SUBSTORM_CENTER_MLT,
  type EmissionProfile,
  type SubstormState,
} from '../../physics/aurora';
import { TABLE_E_MAX_KEV, TABLE_E_MIN_KEV, TABLE_E_N, TABLE_H_MAX_KM, TABLE_H_MIN_KM, TABLE_H_N, buildEmissionTable } from '../../physics/auroraPrecip';

const f = (x: number) => x.toFixed(8);
const prof = (name: string, p: EmissionProfile) => /* glsl */ `
float au_${name}(float h) {
  float s = h < ${f(p.peakKm)} ? ${f(p.sigmaLowKm)} : ${f(p.sigmaHighKm)};
  float x = (h - ${f(p.peakKm)}) / s;
  return exp(-x * x) * ${f(1 / ((Math.sqrt(Math.PI) / 2) * (p.sigmaLowKm + p.sigmaHighKm)))};
}`;

/** 1 kR の表示の放射輝度（夜光と同じ換算） */
export const AURORA_PER_KR = 0.08 * 0.4;
/** 色（明るさの重みで割った RGB。Rec.709 の輝度が緑 1・赤 0.3・ピンク 0.1・青 0.1） */
const lum = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const col = (c: [number, number, number], y: number) => `vec3(${c.map((v) => f((v * y) / lum(c))).join(', ')})`;
/** 弧の厚さ（ガウスの σ）[km] */
export const ARC_SIGMA_KM = 10;
/** ひだの深さ [km]：静かなとき・激しいとき */
export const FOLD_QUIET_KM = 12;
export const FOLD_ACTIVE_KM = 60;
/** 光線が弧に沿って流れる角速度 [rad/s]（オーバルの半径約 2500 km で 3 km/s、激しいと 3 倍）[ILLUSTRATIVE] */
export const RAY_FLOW_RAD_S = 0.0012;
/** 脈動オーロラの斑点：オーバル 1 周の格子の数（約 80 km）、東へ流れる速さ [格子/s]、周期 [s] */
export const PULSE_CELLS = 200;
export const PULSE_DRIFT = 0.004;
export const PULSE_PERIOD_MIN_S = 3;
export const PULSE_PERIOD_MAX_S = 15;

/** 地表に立つ視線の標本の数（緑の層 85〜180 km・その上 180〜450 km、ずらして TAA で平均）・宇宙から見るとき */
export const AURORA_STEPS_LOW = 16;
export const AURORA_STEPS_HIGH = 8;
export const AURORA_SPLIT_KM = 180;
export const AURORA_STEPS_SPACE = 20;

/** 宇宙から見るときの表示の倍率（地表の uSkyGain 0.6 × 暗順応 4 と同じ目） */
export const AURORA_SPACE_GAIN = 2.4;

/** 地表に立つ視点で、観測者が発光の層の下端より上にいるとき（高度は 300 km まで、ADR 0091 追記）の 2 区間それぞれの標本の数 */
export const AURORA_STEPS_ABOVE = 16;

type V3 = readonly [number, number, number];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function sphere(ro: V3, rd: V3, r: number): [number, number] {
  const b = dot3(ro, rd);
  const d = b * b - (dot3(ro, ro) - r * r);
  if (d < 0) return [1e9, -1e9];
  const q = Math.sqrt(d);
  return [-b - q, -b + q];
}
/**
 * 地表に立つ視点（rockySurfaceFragment）のオーロラの積分区間 a・b（GLSL の au_viewSegments と同じ式。区間が空なら [0] ≥ [1]）。
 * 座標は惑星の中心が原点・半径 1、rd は単位ベクトル、tMax は地面までの距離（空なら大きな値）、rB・rS・rT は発光の層の下端・
 * 緑の層と上の層の境・上端の半径。
 * - 層の下端より下（地上）：下端の球を出た所から境まで・境から上端まで（細かく拾う緑の層と粗い上の層）。地面に当たる視線は地面まで。
 * - 層の下端より上（高く上がったとき）：宇宙から見るとき（au_shellSpan）と同じ層の区間を半分ずつ。今までの見上げる積分は
 *   下端の球の遠い側の出口から始めたので、地球の縁のすぐ上の向こう側の発光だけが残り、オーロラが地球に張り付いて見えた
 */
export function auroraViewSegments(
  ro: V3,
  rd: V3,
  tMax: number,
  rB: number,
  rS: number,
  rT: number,
): { a: [number, number]; b: [number, number] } {
  if (Math.sqrt(dot3(ro, ro)) < rB) {
    const t1 = sphere(ro, rd, rB)[1];
    const t2 = sphere(ro, rd, rS)[1];
    const t3 = sphere(ro, rd, rT)[1];
    if (t1 <= 0) return { a: [1, 0], b: [1, 0] };
    return { a: [t1, Math.min(t2, tMax)], b: [t2, Math.min(t3, tMax)] };
  }
  const top = sphere(ro, rd, rT);
  if (top[0] > top[1] || top[1] <= 0) return { a: [1, 0], b: [1, 0] };
  const bot = sphere(ro, rd, rB);
  const a = Math.max(top[0], 0);
  let b = Math.min(top[1], tMax);
  if (bot[0] > 0 && tMax < bot[1]) b = Math.min(b, bot[0]);
  const m = 0.5 * (a + b);
  return { a: [a, m], b: [m, b] };
}

let tableTex: THREE.DataTexture | null = null;
/** 発光の表のテクスチャ（最初に使うときに作る。半精度・線形補間） */
export function auroraTableTexture(): THREE.DataTexture {
  if (tableTex) return tableTex;
  const t = buildEmissionTable();
  const h = new Uint16Array(t.length);
  for (let i = 0; i < t.length; i++) h[i] = THREE.DataUtils.toHalfFloat(t[i]);
  const tex = new THREE.DataTexture(h, TABLE_E_N, TABLE_H_N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  tableTex = tex;
  return tex;
}

export const auroraUniforms = {
  uAuroraTable: { value: null as THREE.Texture | null },
  /** サブストーム：明るさの倍率 − 1・東西の半幅 [h]・極側への広がり [deg]・激しさ */
  uAuroraSub: { value: new THREE.Vector4(0, 1, 0, 0.15) },
  /** 脈動の強さ・成長相の赤道側へのずれ [deg] */
  uAuroraSub2: { value: new THREE.Vector2(0, 0) },
  /** 磁気北極の体固定ベクトル・発光パレット (0=地球, 1=H₂/He, 2=CO₂, 3=氷惑星, 4=イオ)・高度倍率・発生形態・中心ズレ・衛星フットプリント */
  uAuroraPole: { value: new THREE.Vector3(MAG_POLE[0], MAG_POLE[1], MAG_POLE[2]) },
  uAuroraPalette: { value: 0 },
  uAuroraHScale: { value: 1 },
  uAuroraMode: { value: 0 },
  uAuroraOffset: { value: new THREE.Vector3(0, 0, 0) },
  uAuroraSpot: { value: new THREE.Vector4(0, 0, 1, 0) },
};

/** uniform にサブストームの状態を書く（表は最初のときに作る） */
export function setAuroraState(s: SubstormState): void {
  if (!auroraUniforms.uAuroraTable.value) auroraUniforms.uAuroraTable.value = auroraTableTexture();
  auroraUniforms.uAuroraSub.value.set(s.boost - 1, s.halfWidthH, s.polewardDeg, s.activity);
  auroraUniforms.uAuroraSub2.value.set(s.pulsation, s.eqShiftDeg);
}

/** rotY・p1FbmRot・uTime・uSpin・uSunDir・uSeed の後に置く */
export const GLSL_AURORA = /* glsl */ `
uniform float uAuroraKp;
// 惑星の半径 [km]（オーロラの高さの尺度）
uniform float uAuroraRkm;
uniform sampler2D uAuroraTable;
uniform vec4 uAuroraSub;
uniform vec2 uAuroraSub2;
uniform vec3 uAuroraPole;
uniform float uAuroraPalette;
uniform float uAuroraHScale;
uniform float uAuroraMode;
uniform vec3 uAuroraOffset;
uniform vec4 uAuroraSpot;
const vec3 AU_GREEN = ${col([0.3, 1.0, 0.45], 1.0)};
const vec3 AU_RED = ${col([1.0, 0.08, 0.1], 0.3)};
const vec3 AU_BLUE = ${col([0.45, 0.2, 1.0], 0.1)};
const vec3 AU_PINK = ${col([1.0, 0.05, 0.12], 0.1)};
// 水素主体（木星・土星）：Hα/H₂ のピンク〜赤紫と電気的バイオレット
const vec3 AU_H_PRI = ${col([0.96, 0.25, 0.72], 1.0)};
const vec3 AU_H_UP = ${col([0.85, 0.1, 0.35], 0.35)};
const vec3 AU_H_LO = ${col([0.42, 0.28, 1.0], 0.22)};
const vec3 AU_H_PK = ${col([1.0, 0.14, 0.62], 0.25)};
// CO₂・薄大気（火星・金星）：酸素 557.7 nm の淡い緑と赤
const vec3 AU_C_PRI = ${col([0.38, 0.92, 0.45], 0.75)};
const vec3 AU_C_UP = ${col([1.0, 0.15, 0.18], 0.45)};
const vec3 AU_C_LO = ${col([0.45, 0.32, 0.95], 0.15)};
const vec3 AU_C_PK = ${col([0.92, 0.22, 0.48], 0.15)};
// 氷惑星（天王星・海王星）：淡いピンク・H₂ とシアン緑成分
const vec3 AU_ICE_PRI = ${col([0.92, 0.36, 0.78], 0.9)};
const vec3 AU_ICE_UP = ${col([0.34, 0.95, 0.84], 0.42)};
const vec3 AU_ICE_LO = ${col([0.48, 0.56, 1.0], 0.25)};
const vec3 AU_ICE_PK = ${col([1.0, 0.26, 0.68], 0.24)};
// イオ（火山ガス）：ナトリウム黄・硫黄青白・酸素赤
const vec3 AU_IO_PRI = ${col([1.0, 0.86, 0.18], 1.0)};
const vec3 AU_IO_UP = ${col([1.0, 0.22, 0.16], 0.55)};
const vec3 AU_IO_LO = ${col([0.52, 0.84, 1.0], 0.48)};
const vec3 AU_IO_PK = ${col([1.0, 0.62, 0.18], 0.35)};
${prof('red', PROFILE_RED)}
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
  vec3 m = normalize(uAuroraPole);
  vec3 us = uAuroraMode > 0.5 && uAuroraMode < 1.5 ? normalize(u - uAuroraOffset) : u;
  vec3 sp = normalize(sunB - m * dot(sunB, m) + 1e-6);
  vec3 pp = normalize(us - m * dot(us, m) + 1e-6);
  float phi = atan(dot(cross(sp, pp), m), dot(sp, pp));
  return vec2(phi, abs(asin(clamp(dot(us, m), -1.0, 1.0))) * 57.2957795);
}
// 発光の表（特性エネルギー E₀ [keV]・高さ h [km]）→ 緑・赤・青・ピンク [kR/km、1 erg cm⁻² s⁻¹]
vec4 au_table(float e0, float h) {
  float ue = log(clamp(e0, ${f(TABLE_E_MIN_KEV)}, ${f(TABLE_E_MAX_KEV)}) / ${f(TABLE_E_MIN_KEV)}) / ${f(Math.log(TABLE_E_MAX_KEV / TABLE_E_MIN_KEV))};
  float vh = (h - ${f(TABLE_H_MIN_KM)}) / ${f(TABLE_H_MAX_KM - TABLE_H_MIN_KM)};
  vec2 uv = vec2((ue * ${f(TABLE_E_N - 1)} + 0.5) / ${f(TABLE_E_N)}, (clamp(vh, 0.0, 1.0) * ${f(TABLE_H_N - 1)} + 0.5) / ${f(TABLE_H_N)});
  return max(texture(uAuroraTable, uv), vec4(0.0));
}
float au_hash(vec2 c) {
  return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
}
vec3 au_paletteColor(vec4 em, float stormRed) {
  vec3 cPri = uAuroraPalette < 0.5 ? AU_GREEN : uAuroraPalette < 1.5 ? AU_H_PRI : uAuroraPalette < 2.5 ? AU_C_PRI : uAuroraPalette < 3.5 ? AU_ICE_PRI : AU_IO_PRI;
  vec3 cUp  = uAuroraPalette < 0.5 ? AU_RED   : uAuroraPalette < 1.5 ? AU_H_UP  : uAuroraPalette < 2.5 ? AU_C_UP  : uAuroraPalette < 3.5 ? AU_ICE_UP  : AU_IO_UP;
  vec3 cLo  = uAuroraPalette < 0.5 ? AU_BLUE  : uAuroraPalette < 1.5 ? AU_H_LO  : uAuroraPalette < 2.5 ? AU_C_LO  : uAuroraPalette < 3.5 ? AU_ICE_LO  : AU_IO_LO;
  vec3 cPk  = uAuroraPalette < 0.5 ? AU_PINK  : uAuroraPalette < 1.5 ? AU_H_PK  : uAuroraPalette < 2.5 ? AU_C_PK  : uAuroraPalette < 3.5 ? AU_ICE_PK  : AU_IO_PK;
  return (cPri * em.r + cUp * (em.g + stormRed) + cLo * em.b + cPk * em.a) * ${f(AURORA_PER_KR)};
}
// 高さ h [km]・体固定の向き u の体積発光 [表示の単位 / km]
// 色の合成（au_paletteColor）は最後の 1 か所で（FXC は呼ぶ場所ごとに複製する。2026-12-19）
vec3 au_volume(vec3 u, float h, vec3 sunB, float kp) {
  float t = uTime * 0.004;
  vec4 emOut = vec4(0.0);
  float redOut = 0.0;
  // ── 形態 3：夜側拡散オーロラ・外気圏（金星・エウロパ・イオ） ──
  if (uAuroraMode > 2.5) {
    float I = ${f(PEAK_KR_K0)} * pow(10.0, kp / ${f(PEAK_KR_DECADE)});
    vec4 em = au_table(1.8, h);
    if (uAuroraPalette > 3.5) {
      // イオ：赤道プラズマトーラス交互作用＋火山性のナトリウム黄／硫黄青白スポット（上端へなだらかに減衰）
      float eqBand = 0.35 + 0.65 * exp(-u.y * u.y * 4.5);
      float swirl = 0.55 + 0.9 * p1FbmRot(u * 3.4 + uSeed + vec3(0.0, t, 0.0), 2);
      float sep = smoothstep(0.32, 0.72, p1FbmRot(u * 2.2 + uSeed.zxy, 2));
      float fade = smoothstep(450.0, 210.0, h);
      float q = eqBand * swirl * fade * 0.24;
      vec3 ioCol = mix(AU_IO_PRI * (em.r + 0.4 * em.a), AU_IO_LO * (em.r * 0.85 + em.b * 0.6), sep) + AU_IO_UP * em.g * 0.6;
      return ioCol * (I * q * ${f(AURORA_PER_KR)});
    }
    float nightW = (uBand == 2 ? 0.52 : 0.08) + 0.92 * smoothstep(0.18, -0.32, dot(u, sunB));
    float patchN = 0.45 + 0.85 * p1FbmRot(u * 2.6 + uSeed + vec3(t * 0.6, 0.0, 0.0), 2);
    float qDiff = nightW * patchN * 0.35;
    emOut = em * (I * qDiff);
  } else if (uAuroraMode > 1.5) {
    // ── 形態 2：地殻の残留磁気パッチ（火星） ──
    float southBias = 0.22 + 0.78 * smoothstep(0.28, -0.55, u.y);
    float pockets = smoothstep(0.45, 0.74, p1FbmRot(u * 4.2 + uSeed, 3));
    float streaks = 0.5 + 0.8 * p1FbmRot(vec3(u.x * 6.0, u.y * 3.0, t * 1.4) + uSeed.yzx, 2);
    float protonGlow = 0.16 * exp(-pow((h - 140.0) / 55.0, 2.0)) * (uBand == 2 ? 1.8 : 0.35);
    float I = ${f(PEAK_KR_K0)} * pow(10.0, kp / ${f(PEAK_KR_DECADE)});
    emOut = au_table(3.0, h) * (I * (southBias * pockets * streaks * 0.85 + protonGlow));
  } else {
  // ── 形態 0・1：双極子オーバル / オフセット双極子（地球・木星・土星・天王星・海王星・ガニメデ） ──
  vec2 mc = au_magCoords(u, sunB);
  float w = 0.5 * (1.0 + cos(mc.x + 3.14159265));
  float hScale = max(uAuroraHScale, 1.0);
  // 磁力線に沿って基準の高さの足元へ（cos²λ₀ = cos²λ (R + h₀)/(R + h)）
  float c0 = min(1.0, cos(radians(mc.y)) * sqrt((uAuroraRkm + ${f(FOOTPRINT_REF_KM)} * hScale) / (uAuroraRkm + h * hScale)));
  float lat0 = degrees(acos(c0));
  // サブストームの明るくなる領域（磁気地方時 ${SUBSTORM_CENTER_MLT} 時のまわり）
  float mlt = 12.0 + mc.x * 3.81971863;
  float dm = mod(mlt - ${f(SUBSTORM_CENTER_MLT)} + 12.0, 24.0) - 12.0;
  float bulge = exp(-(dm / uAuroraSub.y) * (dm / uAuroraSub.y));
  float act = mix(0.15, uAuroraSub.w, bulge);
  float eq = 75.0 - kp + (66.0 - 2.0 * kp - (75.0 - kp)) * w + uAuroraSub2.y * w;
  float width = 2.5 + 0.3 * kp + (5.0 + 0.8 * kp - (2.5 + 0.3 * kp)) * w + uAuroraSub.z * bulge;
  float x = (lat0 - eq) / width;
  vec2 cs = vec2(cos(mc.x), sin(mc.x));
  float eDay = mix(${f(E0_NOON_FACTOR)}, 1.0, w);
  float qSum = 0.0;
  float qLn = 0.0;
  if (x >= -0.8 && x <= 1.5) {
    // 拡散オーロラ（赤道側寄りに広い）
    float qD = 0.3 * exp(-((x - 0.35) / 0.5) * ((x - 0.35) / 0.5)) * (0.6 + 0.8 * p1FbmRot(vec3(cs * 2.0, t * 0.5) + uSeed, 1));
    qSum = qD;
    qLn = qD * log(${f(E0_DIFFUSE_KEV)} * eDay);
    // 弧：3 本。曲がり・ひだ・縦の筋
    float kmToX = 1.0 / (width * 111.2);
    float arcW = ${f(ARC_SIGMA_KM)} * kmToX;
    float foldA = (${f(FOLD_QUIET_KM)} + ${f(FOLD_ACTIVE_KM - FOLD_QUIET_KM)} * act) * kmToX;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float bend = (p1FbmRot(vec3(cs * 4.0, fi * 3.7 + t), 2) - 0.5) * 0.9;
      float fold = (p1FbmRot(vec3(cs * 45.0, fi * 5.1 + t * (2.0 + 10.0 * act)), 2) - 0.5) * 2.0 * foldA;
      float xi = 0.18 + 0.3 * fi + bend + fold;
      float d = (x - xi) / arcW;
      if (d * d > 9.0) continue;
      float lit = smoothstep(0.4, 0.62, p1FbmRot(vec3(cs * 3.0, fi * 9.3 + t * 0.7) + uSeed.zxy, 1));
      float flow = ${f(RAY_FLOW_RAD_S)} * (1.0 + 2.0 * act) * (mod(fi, 2.0) < 0.5 ? 1.0 : -0.7) * uTime;
      vec2 csF = vec2(cos(mc.x - flow), sin(mc.x - flow));
      float rays = 0.45 + 1.1 * p1FbmRot(vec3(csF * 220.0, fi * 2.3 + t * 2.0), 1);
      float q = lit * rays * exp(-d * d) * (fi == 0.0 ? 0.6 : 0.42);
      float e = (fi == 0.0 ? ${f(E0_ARCS_KEV[0])} : fi == 1.0 ? ${f(E0_ARCS_KEV[1])} : ${f(E0_ARCS_KEV[2])}) * (1.0 + 0.8 * act * bulge) * eDay;
      qSum += q;
      qLn += q * log(e);
    }
    // 脈動オーロラ
    float pm = uAuroraSub2.x * smoothstep(0.0, 1.5, mlt) * (1.0 - smoothstep(6.0, 8.0, mlt));
    if (pm > 0.0 && x > -0.3 && x < 0.8) {
      vec2 g = vec2((mc.x * 0.15915494 + 0.5) * ${f(PULSE_CELLS)} + uTime * ${f(PULSE_DRIFT)}, x * width * 111.2 / 80.0);
      vec2 cell = floor(g);
      vec2 key = vec2(mod(cell.x, ${f(PULSE_CELLS)}), cell.y);
      float h1 = au_hash(key);
      float h2 = au_hash(key + 17.31);
      float period = ${f(PULSE_PERIOD_MIN_S)} + ${f(PULSE_PERIOD_MAX_S - PULSE_PERIOD_MIN_S)} * h2;
      float ph = fract(uTime / period + h1 * 7.0);
      float on = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.4, 0.55, ph));
      float blob = smoothstep(0.48, 0.2, length(fract(g) - 0.5 + 0.2 * (p1FbmRot(vec3(g * 0.7, t), 1) - 0.5)));
      float qP = 0.5 * pm * on * blob * step(0.3, h1);
      qSum += qP;
      qLn += qP * log(${f(E0_PULSATING_KEV)});
    }
  }
  // イオの磁気フットプリント（木星オーバル内側・L = 5.9 の磁気緯度 ≈ 65.7° に明るい点＋ウェイク）
  float spotQ = 0.0;
  if (uAuroraSpot.w > 0.0) {
    vec3 m = normalize(uAuroraPole);
    vec3 sp = normalize(sunB - m * dot(sunB, m) + 1e-6);
    vec3 ioDir = rotY(normalize(uAuroraSpot.xyz), -uSpin);
    vec3 ioP = normalize(ioDir - m * dot(ioDir, m) + 1e-6);
    float ioPhi = atan(dot(cross(sp, ioP), m), dot(sp, ioP));
    float dPhi = mod(mc.x - ioPhi + 3.14159265, 6.2831853) - 3.14159265;
    float dLat = lat0 - 65.7;
    float core = exp(-(dLat * dLat) / 6.5 - (dPhi * dPhi) / 0.015);
    float wake = smoothstep(-0.04, 0.02, -dPhi) * smoothstep(0.55, 0.02, -dPhi) * exp(-(dLat * dLat) / 9.0) * 0.45;
    spotQ = (core + wake) * uAuroraSpot.w * 2.2;
  }
  if (qSum <= 0.0 && spotQ <= 0.0) return vec3(0.0);
  // オフセット双極子（天王星・海王星）では磁場強度の左右差と弧の切れ目を出す
  float asym = uAuroraMode > 0.5
    ? clamp(1.0 / pow(max(length(u - uAuroraOffset), 0.45), 1.25), 0.45, 2.2) * (0.4 + 0.85 * smoothstep(0.28, 0.72, p1FbmRot(vec3(cs, 0.5) * 3.0 + uSeed, 2)))
    : 1.0;
  float I = ${f(PEAK_KR_K0)} * pow(10.0, kp / ${f(PEAK_KR_DECADE)}) * (0.35 + 0.65 * w) * (1.0 + uAuroraSub.x * bulge) * asym;
  float eMean = qSum > 0.0 ? exp(qLn / qSum) : 8.0;
  vec4 em = (qSum > 0.0 ? au_table(eMean, h) * (I * qSum) : vec4(0.0)) + au_table(8.0, h) * (I * spotQ);
  float stormRed = (x >= -0.8 && x <= 1.5) ? I * ${f(STORM_RED_RATIO)} * smoothstep(4.5, 8.0, kp) * exp(-((x + 0.15) / 0.35) * ((x + 0.15) / 0.35)) * au_red(h) : 0.0;
  emOut = em;
  redOut = stormRed;
  }
  return au_paletteColor(emOut, redOut);
}
// 視線 ro + t rd（惑星の座標、半径 1）の [tA, tB] の間を N 点で積分した放射輝度（表示の単位）。jit は 0〜1 のずらし。
// space = 1 かつ可視光のときだけ昼側を切る。紫外線（uBand == 2）は昼側でもオーロラが見える
vec3 au_integrate(vec3 ro, vec3 rd, float tA, float tB, int N, float jit, float space) {
  vec3 sunB = rotY(uSunDir, -uSpin);
  float kp = uAuroraKp;
  float hScale = max(uAuroraHScale, 1.0);
  float dt = (tB - tA) / float(N);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= N) break;
    vec3 p = ro + rd * (tA + (float(i) + jit) * dt);
    float r = length(p);
    float h = (r - 1.0) * uAuroraRkm / hScale;
    if (h < ${f(AURORA_BOTTOM_KM)} || h > ${f(AURORA_TOP_KM)}) continue;
    vec3 ub = rotY(p / r, -uSpin);
    float night = (space > 0.5 && uBand != 2) ? 1.0 - smoothstep(-0.16, 0.08, dot(ub, sunB)) : 1.0;
    if (night > 0.0) acc += au_volume(ub, h, sunB, kp) * night;
  }
  return acc * dt * (uAuroraRkm / hScale);
}
// 発光の殻 [R + 85 km * hScale, R + 450 km * hScale] と視線の交わり（tMax まで）。交わらなければ x > y
vec2 au_shellSpan(vec3 ro, vec3 rd, float tMax) {
  float hScale = max(uAuroraHScale, 1.0);
  vec2 top = au_sphere(ro, rd, 1.0 + (${f(AURORA_TOP_KM)} * hScale) / uAuroraRkm);
  if (top.x > top.y) return top;
  vec2 bot = au_sphere(ro, rd, 1.0 + (${f(AURORA_BOTTOM_KM)} * hScale) / uAuroraRkm);
  float a = max(top.x, 0.0);
  // 殻の内側（地表）から見上げるときは下の球を出た所から
  if (bot.x < 0.0 && bot.y > 0.0) a = max(a, bot.y);
  // 宇宙から地表に当たる視線（tMax < bot.y）では下端 bot.x で止め、無発光帯の無駄なステップと縞を防ぐ
  float b = min(top.y, tMax);
  if (bot.x > 0.0 && tMax < bot.y) b = min(b, bot.x);
  return vec2(a, b);
}
float au_ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
// 地表に立つ視点の視線（auroraViewSegments と同じ式）：層の下端より下なら緑の層と上の層を分けて（薄い弧を細かく拾う）、
// 上なら層の区間を半分ずつ。tMax は地面までの距離（空は大きな値）。
// 2 つの区間を 1 本のループで歩く：FXC は呼ぶ場所ごとに au_volume（全形態の枝）を複製するので、呼ぶ場所を 1 つにする
// （地表の空のコンパイルが重くなった分の切り分け 2026-12-19。2 回 au_integrate を呼ぶのと同じ標本・同じ重み）
vec3 au_groundIntegrate(vec3 ro, vec3 rd, float jit, float tMax) {
  float hScale = max(uAuroraHScale, 1.0);
  float rB = 1.0 + (${f(AURORA_BOTTOM_KM)} * hScale) / uAuroraRkm;
  vec2 sa;
  vec2 sb;
  int na;
  int nb;
  if (length(ro) < rB) {
    float t1 = au_sphere(ro, rd, rB).y;
    float t2 = au_sphere(ro, rd, 1.0 + (${f(AURORA_SPLIT_KM)} * hScale) / uAuroraRkm).y;
    float t3 = au_sphere(ro, rd, 1.0 + (${f(AURORA_TOP_KM)} * hScale) / uAuroraRkm).y;
    if (t1 <= 0.0) return vec3(0.0);
    sa = vec2(t1, min(t2, tMax));
    sb = vec2(t2, min(t3, tMax));
    na = ${AURORA_STEPS_LOW};
    nb = ${AURORA_STEPS_HIGH};
  } else {
    vec2 sp = au_shellSpan(ro, rd, tMax);
    if (sp.x >= sp.y) return vec3(0.0);
    float m = 0.5 * (sp.x + sp.y);
    sa = vec2(sp.x, m);
    sb = vec2(m, sp.y);
    na = ${AURORA_STEPS_ABOVE};
    nb = ${AURORA_STEPS_ABOVE};
  }
  // 空の区間は歩数 0（2 回呼ぶ版の if (s.x < s.y) と同じ）
  if (!(sa.x < sa.y)) na = 0;
  if (!(sb.x < sb.y)) nb = 0;
  vec3 sunB = rotY(uSunDir, -uSpin);
  float kp = uAuroraKp;
  float dtA = (sa.y - sa.x) / float(max(na, 1));
  float dtB = (sb.y - sb.x) / float(max(nb, 1));
  int n = na + nb;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= n) break;
    bool inA = i < na;
    float dt = inA ? dtA : dtB;
    float t = inA ? sa.x + (float(i) + jit) * dtA : sb.x + (float(i - na) + jit) * dtB;
    vec3 p = ro + rd * t;
    float r = length(p);
    float h = (r - 1.0) * uAuroraRkm / hScale;
    if (h < ${f(AURORA_BOTTOM_KM)} || h > ${f(AURORA_TOP_KM)}) continue;
    acc += au_volume(rotY(p / r, -uSpin), h, sunB, kp) * dt;
  }
  return acc * (uAuroraRkm / hScale);
}
`;
