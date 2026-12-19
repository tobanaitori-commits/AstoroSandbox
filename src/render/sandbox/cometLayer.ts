import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import { AU_KM } from '../../physics/cometImpact';
import { ARCSEC2_PER_SR, DUST_HG_G, ION_SCALE_KM, displayFromSurfaceFlux, hgRelative, surfaceFluxPerArcsec2, type CometModel } from '../../physics/cometTail';
import { AU } from '../../world/units';
import { SHEET_H, SHEET_W, buildCometSheet, type CometSheet } from './cometSheet';

/**
 * sandbox の彗星の描画（ADR 0032）。
 *
 * コマ：画面に向いた四角。ガス（C₂ のスワン帯の緑）は 1/ρ の円い広がり、塵は恒星の側が放物線で切られた広がり
 *       （噴水モデルの包絡面：恒星へ向けて放出された塵が放射圧で押し戻される面）[APPROXIMATION の形]。
 *       中心の 1 画素は 1/ρ の画素平均で、HDR で明るい（擬似核、ブルームで光る）。
 * 尾  ：画面全体の 1 パスで、カメラからの実際の光線（au、遠方の対数圧縮を受けない）に沿ってレイマーチする。
 *       塵の尾 = cometSheet の面の表（3 次元シンダインを補間）× z 方向のガウス（区間ごとに厳密に積分）。
 *       イオン尾 = 光行差の軸のまわりのガウスの断面、線密度 F e^(−s/L)/L。筋（磁力線に沿った束）・外へ流れる結び目・
 *       横の波は演出 [ILLUSTRATIVE]、明るさの平均は保つ。
 * 明るさ：柱密度 [光度 / km²] を深宇宙天体と同じ換算で表示の値に（cometTail.displayFromSurfaceFlux）、全天の背景と同じ係数 SKY_GAIN。
 * 塵は散乱角でヘニー・グリーンスタイン（g = 0.6、90° で 1）の前方散乱。
 * 色（輝度 1 に規格化）：塵 = 恒星の黒体色をわずかに赤く（古い塵ほど黄色い）、イオン尾 = CO⁺ の 420 nm 付近の青、
 * コマのガス = C₂ の緑（どれも観測の色）[ESTABLISHED の色・ILLUSTRATIVE の混ぜ方]。
 */

export interface CometRenderInput {
  /** 核の位置（ワールド、R☉） */
  pos: Float64Vec3;
  /** 照らす恒星の位置（ワールド）と有効温度 */
  starPos: Float64Vec3;
  starTeffK: number;
  /** 核の速度（恒星に対して、向きだけ使う） */
  vel: Float64Vec3;
  model: CometModel;
  /** 世界の時刻 [s]（イオン尾の筋が外へ流れる） */
  timeSec: number;
}

export const MAX_COMETS = 4;
/** sandboxScene の全天背景の係数 uSkyGain と同じ */
const SKY_GAIN = 0.4;
/**
 * コマの中（ADR 0037）の明るさの換算。空の表示（星・天の川）は夜の尺度（22 mag/″² ≈ 0.02）で、昼の地面（albedo·E·SUN_E）とは
 * 別の露出。核の近くのコマは数 mag/″² と昼の空ほど明るいので、昼の尺度に直す：キューブマップの 1 ≈ DAY_CUBE_MU mag/″²
 * （満月の面輝度 3.4 mag/″² ↔ 月の地表 0.39、uSkyGain 0.6 で割る）[APPROXIMATION]
 */
export const DAY_CUBE_MU = 2.95;
/** 淡いコマ（夜の尺度で見える分）の上限：夜光の約 10 倍で頭打ちにする [ILLUSTRATIVE] */
const INSIDE_NIGHT_CAP = 0.2;
/** 夜の尺度の表示の値 → 昼の尺度（面輝度 s [0 等級/″²] の夜の値 displayFromSurfaceFlux(s)·SKY_GAIN を s·10^(0.4·DAY_CUBE_MU) に） */
/** コマの中から見た柱の明るさ（外の 1/ρ の式の ρ = R の値で 1）：(R / r0) θ / (π sin θ)、θ は外向きからの角度（シェーダーと同じ） */
export function insideComaCore(comaR: number, r0: number, theta: number): number {
  const s = Math.sin(theta);
  return (comaR / r0) * (s < 1e-12 ? 1 / Math.PI : theta / (Math.PI * s));
}
export const DAY_PER_NIGHT = 10 ** (0.4 * DAY_CUBE_MU) / (displayFromSurfaceFlux(1) * SKY_GAIN);
/** イオン尾の筋の外へ流れる速さ [km/s]（観測される尾の構造の動き、数十〜数百 km/s）[APPROXIMATION] */
const ION_FLOW_KMS = 150;
/** イオン尾の幅の広がり：σ(s) = √(σ₀² + (k s)²)（cometTail と同じ） */
const ION_SPREAD = 0.03;

const LUM = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const unitLum = (r: number, g: number, b: number) => {
  const c = new THREE.Color(r, g, b);
  return c.multiplyScalar(1 / Math.max(LUM(c), 1e-9));
};
const ION_COLOR = unitLum(0.22, 0.42, 1.0);
const GAS_COLOR = unitLum(0.45, 1.0, 0.55);

/** 柱密度 1 光度/AU² を表示の値に（SKY_GAIN 込み） */
const DISPLAY_PER_FLUX_AU2 = displayFromSurfaceFlux(1 / ARCSEC2_PER_SR) * SKY_GAIN;

// ───────────────────────────── 尾（ボリューム） ─────────────────────────────

export const tailVertex = /* glsl */ `
out vec3 vDir;
void main() {
  vec2 p = position.xy;
  // 画面の点 p（NDC）の視線の向き（ビュー座標 z = −1）。TAA のずらし（P[2][0], P[2][1]）も入れる
  vec3 dv = vec3((p.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (p.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
  vDir = transpose(mat3(viewMatrix)) * dv;
  // いちばん奥（深度 1）：手前の天体には隠される
  gl_Position = vec4(p, 1.0, 1.0);
}
`;

export function tailFragment(header: string): string {
  return /* glsl */ `
${header}
uniform vec3 uHead;     // 核 − カメラ [AU]（ワールドの向き）
uniform vec3 uEx;
uniform vec3 uEy;
uniform vec3 uEz;
uniform sampler2D uSheet;
uniform vec4 uRange;    // (xMin, xMax, yMin, yMax) [AU]
uniform float uZMax;
uniform float uSigmaMax; // 表の R の倍率（半精度に収めるため 0〜1 に規格化してある）
uniform float uDustK;   // 柱密度 [光度/AU²] → 表示
uniform vec3 uDustColor;
uniform float uG;
uniform int uDustOn;
uniform vec3 uIonDir;
uniform float uIonL;    // e^(−s/L) の L [AU]
uniform float uIonS0;   // 核の近くの σ [AU]
uniform float uIonK;    // F × 表示の係数
uniform float uIonPhase;
uniform float uComaR;   // コマの半径 [AU]（尾の始まりを消す）
uniform int uSteps;
uniform float uFrame;
// コマ：ρ = R のときの 1/x の係数（表示の値。ガスと塵）、1 画素の角度、恒星の向き（ワールド）、塵の包絡面の頂点（R の単位）
uniform float uAmpGas;
uniform float uAmpDust;
uniform vec3 uGasColor;
uniform float uPixelAngle;
uniform vec3 uSunDirW;
uniform float uApex;
in vec3 vDir;

vec2 boxHit(vec3 ro, vec3 rd, vec3 lo, vec3 hi) {
  vec3 inv = 1.0 / mix(vec3(1e-12), rd, step(vec3(1e-12), abs(rd)));
  vec3 t0 = (lo - ro) * inv;
  vec3 t1 = (hi - ro) * inv;
  vec3 tn = min(t0, t1);
  vec3 tf = max(t0, t1);
  return vec2(max(max(tn.x, tn.y), max(tn.z, 0.0)), min(min(tf.x, tf.y), tf.z));
}
// Φ(x)（Abramowitz & Stegun 26.2.17、誤差 < 7.5e-8）
float gaussCdf(float x) {
  float t = 1.0 / (1.0 + 0.2316419 * abs(x));
  float d = 0.3989423 * exp(-0.5 * x * x);
  float p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0.0 ? 1.0 - p : p;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float h3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / 0.9375;
}

// 区間 [lo, hi] の端での薄め：原点（核）から幅の 30% より遠い端だけ、幅の 15% で 0 へ
float edgeFade(float x, float lo, float hi) {
  float w = 0.15 * (hi - lo);
  float f = 1.0;
  if (hi > 2.0 * w) f *= smoothstep(0.0, w, hi - x);
  if (-lo > 2.0 * w) f *= smoothstep(0.0, w, x - lo);
  return f;
}

void main() {
  vec3 rdW = normalize(vDir);
  // 標本のずらし：画素ごと（interleaved gradient noise）をフレームごとに黄金比で回す（TAA が平均する）
  float jit = fract(ign(gl_FragCoord.xy) + 0.61803399 * mod(uFrame, 64.0));
  vec3 col = vec3(0.0);

  // ── 塵の尾 ──
  if (uDustOn == 1) {
    mat3 toL = transpose(mat3(uEx, uEy, uEz));
    vec3 ro = toL * (-uHead);
    vec3 rd = toL * rdW;
    vec2 hit = boxHit(ro, rd, vec3(uRange.x, uRange.z, -uZMax), vec3(uRange.y, uRange.w, uZMax));
    if (hit.y > hit.x) {
      float dt = (hit.y - hit.x) / float(uSteps);
      float sum = 0.0;
      float tw = 0.0;
      for (int i = 0; i < 160; i++) {
        if (i >= uSteps) break;
        float t0 = hit.x + float(i) * dt;
        vec3 qm = ro + rd * (t0 + jit * dt);
        vec2 uv = vec2((qm.x - uRange.x) / (uRange.y - uRange.x), (qm.y - uRange.z) / (uRange.w - uRange.z));
        vec4 m = texture(uSheet, uv);
        if (m.r <= 0.0) continue;
        // 塵の面の表の端（核から遠い側）で切れないよう、端の 15% で薄める。核に近い端は薄めない
        // （尾の先がぷつんと切れて見えた。ユーザーの指摘 2026-12-12）[ILLUSTRATIVE]
        m.r *= edgeFade(qm.x, uRange.x, uRange.y) * edgeFade(qm.y, uRange.z, uRange.w);
        float h = max(m.b * uZMax, 1e-12);
        float z0 = ro.z + rd.z * t0 - m.g * uZMax;
        float dz = rd.z * dt;
        // 区間の中で z 方向のガウスを厳密に積分（薄い層を標本の間で落とさない）
        float seg = abs(dz) > 1e-3 * h
          ? (gaussCdf((z0 + dz) / h) - gaussCdf(z0 / h)) * dt / dz
          : 0.3989423 * exp(-0.5 * (z0 * z0) / (h * h)) / h * dt;
        sum += m.r * seg;
        tw += m.r * seg * m.a;
      }
      if (sum > 0.0) {
        float mu = dot(uEx, -rdW);
        float gg = uG * uG;
        float phase = pow((1.0 + gg) / (1.0 + gg - 2.0 * uG * mu), 1.5);
        float tau = tw / sum;
        vec3 tint = mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.86, 0.66), tau);
        col += uDustColor * tint * (uDustK * uSigmaMax * sum * phase);
      }
    }
  }

  // ── イオン尾 ──
  if (uIonK > 0.0) {
    vec3 a = uIonDir;
    vec3 e1 = normalize(cross(a, abs(a.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 e2 = cross(a, e1);
    mat3 toL = transpose(mat3(a, e1, e2));
    vec3 ro = toL * (-uHead);
    vec3 rd = toL * rdW;
    float sEnd = 4.0 * uIonL;
    float wEnd = 3.2 * sqrt(uIonS0 * uIonS0 + ${ION_SPREAD.toFixed(3)} * ${ION_SPREAD.toFixed(3)} * sEnd * sEnd);
    vec2 hit = boxHit(ro, rd, vec3(-uComaR, -wEnd, -wEnd), vec3(sEnd, wEnd, wEnd));
    if (hit.y > hit.x) {
      // 光線が軸にいちばん近づく所 t* のまわり（その所の断面の ±4.5σ）だけを行進する。箱は尾の先の太さで決まるので、
      // 箱全体を行進すると核の近くの細い断面が標本の間に落ちて、尾がギザギザに見えた
      float ryz = dot(rd.yz, rd.yz);
      if (ryz > 1e-8) {
        float ts = -dot(ro.yz, rd.yz) / ryz;
        float ss = clamp(ro.x + ts * rd.x, 0.0, sEnd);
        float sg = sqrt(uIonS0 * uIonS0 + ${ION_SPREAD.toFixed(3)} * ${ION_SPREAD.toFixed(3)} * ss * ss);
        float hw = 4.5 * sg * 1.8 / sqrt(ryz);
        hit = vec2(max(hit.x, ts - hw), min(hit.y, ts + hw));
      }
    }
    if (hit.y > hit.x) {
      float dt = (hit.y - hit.x) / float(uSteps);
      float v = 0.0;
      for (int i = 0; i < 160; i++) {
        if (i >= uSteps) break;
        vec3 q = ro + rd * (hit.x + (float(i) + jit) * dt);
        float s = q.x;
        if (s < 0.0) continue;
        float u = s / uIonL;
        float sig = sqrt(uIonS0 * uIonS0 + ${ION_SPREAD.toFixed(3)} * ${ION_SPREAD.toFixed(3)} * s * s);
        // 太陽風の揺らぎで束が横に波打つ（外へ流れる）[ILLUSTRATIVE]
        float ph = 2.2 * u - uIonPhase;
        vec2 lat = q.yz - sig * 0.8 * min(u, 1.0) * vec2(sin(ph), 0.5 * sin(1.7 * ph + 1.3));
        float r2 = dot(lat, lat) / (sig * sig);
        if (r2 > 10.0) continue;
        // 筋：断面の角度・半径の雑音を尾に沿って引き伸ばす（磁力線に沿った束）。平均は約 1
        float fil = fbm(vec3(lat / sig * 1.4 + 0.37, 0.6 * u - 0.15 * uIonPhase));
        float rays = smoothstep(0.3, 0.85, fil);
        // 外へ流れる結び目（プラズマの塊、切断現象のような濃淡）
        float knots = 0.8 + 0.4 * vnoise(vec3(3.0 * u - uIonPhase, 0.0, 7.0));
        float m = (0.55 + 0.9 * rays) * knots;
        float start = smoothstep(0.0, 2.0 * uComaR, s);
        // 行進の箱の先（4 L）で切れないよう、2.5 L から先を薄める（exp(−u) だけでは u = 4 で 2% 残り、明るい彗星では段になる）
        start *= 1.0 - smoothstep(2.5 * uIonL, sEnd, s);
        v += exp(-u) / uIonL * exp(-0.5 * r2) / (6.2831853 * sig * sig) * m * start;
      }
      col += vec3(${ION_COLOR.r.toFixed(5)}, ${ION_COLOR.g.toFixed(5)}, ${ION_COLOR.b.toFixed(5)}) * (uIonK * v * dt);
    }
  }

  // ── コマ（光線と核の距離 ρ から。ガスは円い 1/ρ、塵は恒星の側を放物線で切る）──
  float tc = dot(uHead, rdW);
  float r0 = length(uHead);
  // コマの中（核の近く、ADR 0037）：外から見る 1/ρ は「線全体」の柱密度。カメラが核から r0 の所にいると、
  // n = K / r² の柱密度は外向きから θ の向きで K θ / (r0 sin θ)（外向き θ = 0 で K / r0）。外の式 π K / ρ と同じ規格化で
  // core = (R / r0) θ / (π sin θ)。遠くでは θ → π − ρ / r0 で R / ρ に戻る [APPROXIMATION：コマの端の exp(−x²) は外向きでは 1]
  bool inside = r0 < 0.05 * uComaR;
  if (tc > 0.0 || inside) {
    vec3 q = rdW * max(tc, 0.0) - uHead;
    float x = length(q) / uComaR;
    if (x < 3.0) {
      // 中心は 1 画素の平均（1/ρ の画素の中の平均 ≈ 2/ρ_px）。擬似核として HDR で明るい
      float pxFrac = uPixelAngle * max(tc, 0.0) / uComaR;
      float core = 1.0 / max(x, 0.5 * pxFrac);
      if (inside) {
        float th = acos(clamp(-dot(rdW, uHead) / max(r0, 1e-30), -1.0, 1.0));
        // 核の向き（θ → π）の発散は 1 画素で切る。外向き（θ → 0）は θ / sin θ → 1
        float sn = th > 1.5708 ? max(sin(th), uPixelAngle) : max(sin(th), 1e-6);
        core = (uComaR / max(r0, 1e-30)) * max(th, 1e-6) / (3.14159265 * sn);
      }
      float fall = exp(-x * x);
      vec3 sp = uSunDirW - rdW * dot(uSunDirW, rdW);
      float l = length(sp);
      float u = l > 1e-4 ? dot(q, sp / l) / uComaR : 0.0;
      float v = sqrt(max(x * x - u * u, 0.0));
      float a = uApex / max(l, 0.15);
      float para = smoothstep(0.25 * a, -0.15 * a, u - (a - v * v / (4.0 * a)));
      // 包絡面の内側の淡い殻（噴出の時間の縞）[ILLUSTRATIVE]
      float shells = 1.0 + 0.12 * sin(18.0 * x / max(a, 0.2) - 1.3) * smoothstep(0.0, 0.5, x);
      vec3 coma = (uGasColor * uAmpGas + uDustColor * (uAmpDust * mix(0.25, 1.6, para) * shells)) * core * fall;
      if (inside) {
        // 昼の尺度の実際の明るさ + 夜の尺度で頭打ちにした淡い光（DAY_CUBE_MU・INSIDE_NIGHT_CAP）
        float lc = dot(coma, vec3(0.2126, 0.7152, 0.0722));
        coma = coma * (${DAY_PER_NIGHT.toExponential(6)} + 1.0 / (1.0 + lc / ${INSIDE_NIGHT_CAP.toFixed(4)}));
      }
      col += coma;
    }
  }
  // 半精度の描画先（上限 65504）があふれて無限大になると、TAA・ブルームで画面全体が NaN（真っ黒）に広がる。
  // 画素が小さい（画面の解像度・望遠鏡）ほどコマの中心の 1/ρ が大きいので、表示の上限で切る。NaN も捨てる
  if (any(isnan(col)) || col.r + col.g + col.b <= 0.0) discard;
  col = min(col, vec3(4000.0));
  fragColor = sbOutput(col, 1.0);
}
`;
}

// ───────────────────────────── 層 ─────────────────────────────

interface TailUniforms {
  uHead: { value: THREE.Vector3 };
  uEx: { value: THREE.Vector3 };
  uEy: { value: THREE.Vector3 };
  uEz: { value: THREE.Vector3 };
  uSheet: { value: THREE.DataTexture | null };
  uRange: { value: THREE.Vector4 };
  uZMax: { value: number };
  uSigmaMax: { value: number };
  uDustK: { value: number };
  uDustColor: { value: THREE.Color };
  uG: { value: number };
  uDustOn: { value: number };
  uIonDir: { value: THREE.Vector3 };
  uIonL: { value: number };
  uIonS0: { value: number };
  uIonK: { value: number };
  uIonPhase: { value: number };
  uComaR: { value: number };
  uSteps: { value: number };
  uFrame: { value: number };
  uAmpGas: { value: number };
  uAmpDust: { value: number };
  uGasColor: { value: THREE.Color };
  uPixelAngle: { value: number };
  uSunDirW: { value: THREE.Vector3 };
  uApex: { value: number };
}

interface CometSlot {
  tail: THREE.Mesh;
  tailU: TailUniforms;
  /** 表を作った元の模型（同じなら作り直さない） */
  sheetFor: CometModel | null;
}

export class CometLayer {
  readonly group = new THREE.Group();
  private readonly slots: CometSlot[] = [];

  constructor(
    make: (vs: string, fs: string, u: Record<string, THREE.IUniform>, extra?: THREE.ShaderMaterialParameters) => THREE.ShaderMaterial,
    header: string,
    geometries: THREE.BufferGeometry[],
  ) {
    // 画面全体を覆う 1 つの三角形（NDC）
    const full = new THREE.BufferGeometry();
    full.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geometries.push(full);
    for (let i = 0; i < MAX_COMETS; i++) {
      const tailU: TailUniforms = {
        uHead: { value: new THREE.Vector3() },
        uEx: { value: new THREE.Vector3(1, 0, 0) },
        uEy: { value: new THREE.Vector3(0, 1, 0) },
        uEz: { value: new THREE.Vector3(0, 0, 1) },
        uSheet: { value: null },
        uRange: { value: new THREE.Vector4(0, 1, 0, 1) },
        uZMax: { value: 0 },
        uSigmaMax: { value: 0 },
        uDustK: { value: DISPLAY_PER_FLUX_AU2 },
        uDustColor: { value: new THREE.Color(1, 1, 1) },
        uG: { value: DUST_HG_G },
        uDustOn: { value: 0 },
        uIonDir: { value: new THREE.Vector3(1, 0, 0) },
        uIonL: { value: 0.1 },
        uIonS0: { value: 1e-4 },
        uIonK: { value: 0 },
        uIonPhase: { value: 0 },
        uComaR: { value: 1e-4 },
        uSteps: { value: 64 },
        uFrame: { value: 0 },
        uAmpGas: { value: 0 },
        uAmpDust: { value: 0 },
        uGasColor: { value: GAS_COLOR.clone() },
        uPixelAngle: { value: 1e-3 },
        uSunDirW: { value: new THREE.Vector3(1, 0, 0) },
        uApex: { value: 0.9 },
      };
      const tail = new THREE.Mesh(full, make(tailVertex, tailFragment(header), tailU as unknown as Record<string, THREE.IUniform>));
      tail.frustumCulled = false;
      tail.renderOrder = 2;
      this.group.add(tail);
      this.slots.push({ tail, tailU, sheetFor: null });
    }
  }

  private frame = 0;

  update(comets: readonly CometRenderInput[], camPos: Float64Vec3, pixelAngle: number): void {
    this.frame = (this.frame + 1) % 4096;
    this.slots.forEach((slot, i) => {
      const c = comets[i];
      slot.tail.visible = !!c;
      if (!c) return;
      const m = c.model;
      const [br, bg, bb] = blackbodyLinearRgb(c.starTeffK);
      const dustColor = unitLum(br, bg * 0.97, bb * 0.88);

      // ── コマ ──
      const phase = hgRelative(scatterCos(c.starPos, c.pos, camPos));
      const Rkm = m.comaRadiusKm;
      // ρ = R での 1/x の係数：F / (π^1.5 R²) [光度/km²] を表示の値に
      const unit = displayFromSurfaceFlux(surfaceFluxPerArcsec2(m.headFlux1Au / (Math.PI ** 1.5 * Rkm * Rkm))) * SKY_GAIN;
      const sun = new THREE.Vector3(c.starPos[0] - c.pos[0], c.starPos[1] - c.pos[1], c.starPos[2] - c.pos[2]).normalize();

      // ── 尾 ──
      const U = slot.tailU;
      U.uHead.value.set((c.pos[0] - camPos[0]) / AU, (c.pos[1] - camPos[1]) / AU, (c.pos[2] - camPos[2]) / AU);
      if (slot.sheetFor !== m) {
        slot.sheetFor = m;
        const radial = [c.pos[0] - c.starPos[0], c.pos[1] - c.starPos[1], c.pos[2] - c.starPos[2]];
        this.setSheet(slot, buildCometSheet(m, radial, c.vel));
      }
      U.uDustColor.value.copy(dustColor);
      // イオン尾：光度の和（cometTail の点の和）、長さ、太さ
      const Fi = m.ion.points.reduce((a, p) => a + p.flux, 0);
      U.uIonDir.value.set(m.ion.dir[0], m.ion.dir[1], m.ion.dir[2]);
      U.uIonL.value = ION_SCALE_KM / AU_KM;
      U.uIonS0.value = (m.ion.points[0]?.sigmaKm ?? 0.3 * Rkm) / AU_KM;
      U.uIonK.value = Fi * DISPLAY_PER_FLUX_AU2;
      U.uComaR.value = Rkm / AU_KM;
      U.uIonPhase.value = (ION_FLOW_KMS * c.timeSec) / ION_SCALE_KM;
      // 歩数：画素が大きい（キューブマップ）ときは少なく
      U.uSteps.value = pixelAngle > 2e-3 ? 48 : 72;
      U.uFrame.value = this.frame;
      U.uAmpGas.value = unit * (1 - m.dust);
      U.uAmpDust.value = unit * m.dust * phase;
      U.uPixelAngle.value = pixelAngle;
      U.uSunDirW.value.copy(sun);
      // 包絡面の頂点：コマの半径の 0.9 倍（放出速度² / (2 × 放射圧の加速度) の目安）[ILLUSTRATIVE]
      U.uApex.value = 0.9;
    });
  }

  private setSheet(slot: CometSlot, sheet: CometSheet | null): void {
    const U = slot.tailU;
    const prev = U.uSheet.value;
    if (!sheet) {
      U.uDustOn.value = 0;
      U.uSheet.value = null;
      prev?.dispose();
      return;
    }
    let maxS = 0;
    for (let i = 0; i < SHEET_W * SHEET_H; i++) maxS = Math.max(maxS, sheet.data[4 * i]);
    const half = new Uint16Array(SHEET_W * SHEET_H * 4);
    for (let i = 0; i < SHEET_W * SHEET_H; i++) {
      half[4 * i] = THREE.DataUtils.toHalfFloat(maxS > 0 ? sheet.data[4 * i] / maxS : 0);
      half[4 * i + 1] = THREE.DataUtils.toHalfFloat(sheet.data[4 * i + 1] / Math.max(sheet.zMax, 1e-12));
      half[4 * i + 2] = THREE.DataUtils.toHalfFloat(sheet.data[4 * i + 2] / Math.max(sheet.zMax, 1e-12));
      half[4 * i + 3] = THREE.DataUtils.toHalfFloat(sheet.data[4 * i + 3]);
    }
    const tex = new THREE.DataTexture(half, SHEET_W, SHEET_H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    U.uSheet.value = tex;
    prev?.dispose();
    U.uRange.value.set(sheet.xMin, sheet.xMax, sheet.yMin, sheet.yMax);
    U.uZMax.value = sheet.zMax;
    U.uSigmaMax.value = maxS;
    U.uEx.value.set(...sheet.ex);
    U.uEy.value.set(...sheet.ey);
    U.uEz.value.set(...sheet.ez);
    U.uDustOn.value = 1;
  }

  dispose(): void {
    for (const s of this.slots) s.tailU.uSheet.value?.dispose();
  }
}

/** 散乱角の余弦：恒星 → 点（入射）と 点 → カメラ（散乱）の内積。1 で前方散乱 */
function scatterCos(star: readonly number[], p: readonly number[], cam: readonly number[]): number {
  const i = [p[0] - star[0], p[1] - star[1], p[2] - star[2]];
  const o = [cam[0] - p[0], cam[1] - p[1], cam[2] - p[2]];
  const li = Math.hypot(...i) || 1;
  const lo = Math.hypot(...o) || 1;
  return (i[0] * o[0] + i[1] * o[1] + i[2] * o[2]) / (li * lo);
}
