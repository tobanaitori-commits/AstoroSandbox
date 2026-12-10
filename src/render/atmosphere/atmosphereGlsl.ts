/**
 * 惑星の大気の単散乱の GLSL（ADR 0027 V3）。式と係数は src/physics/atmosphereScattering.ts と同じ。
 *
 * 長さの単位は惑星の半径 = 1（lengthUnitM で m を換算）、惑星の中心が原点。RGB は代表波長 (680, 550, 440) nm。
 * 視線に沿って標本をとり、各標本で太陽への透過率（短い行進）を掛ける単散乱 [APPROXIMATION]（多重散乱は省く：
 * 昼の空と縁はやや暗く出る）。太陽の放射照度は呼ぶ側で掛ける。
 */
import type { AtmosphereParams } from '../../physics/atmosphereScattering';
import type { QualityPreset } from '../../core/types';

/** 視線に沿った標本の数（品質ごと。撮影は offline） */
export const ATMOSPHERE_STEPS: Record<QualityPreset | 'offline', number> = { low: 8, medium: 12, high: 16, ultra: 24, offline: 32 };

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : x.toPrecision(8));
const v3 = (a: readonly number[], s: number) => `vec3(${a.map((x) => f(x * s)).join(', ')})`;

/** prefix 付きの関数群（at_scatter / at_sunTransmittance など）を返す */
export function atmosphereGlsl(a: AtmosphereParams): string {
  const R = a.planetRadiusM;
  return /* glsl */ `
const float AT_TOP = ${f(1 + a.topM / R)};
const vec3 AT_BR = ${v3(a.rayleighScatteringPerM, R)};
const float AT_HR = ${f(a.rayleighScaleHeightM / R)};
const float AT_BM_S = ${f(a.mieScatteringPerM * R)};
const float AT_BM_E = ${f(a.mieExtinctionPerM * R)};
const float AT_HM = ${f(a.mieScaleHeightM / R)};
const float AT_G = ${f(a.mieG)};
const vec3 AT_BO = ${v3(a.ozoneAbsorptionPerM, R)};
const float AT_OC = ${f(a.ozoneCenterM / R)};
const float AT_OW = ${f(a.ozoneHalfWidthM / R)};
const vec3 AT_BMA = ${v3(a.mieAbsorptionPerM ?? [0, 0, 0], R)};

// 原点中心・半径 rad の球と光線の交点 (t0, t1)。当たらなければ t0 > t1
vec2 at_sphere(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - rad * rad;
  float d = b * b - c;
  if (d < 0.0) return vec2(1.0, -1.0);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
}

// 高さ h での (レイリー, ミー, オゾン) の相対密度
vec3 at_density(float h) {
  return vec3(exp(-h / AT_HR), exp(-h / AT_HM), max(0.0, 1.0 - abs(h - AT_OC) / AT_OW));
}

vec3 at_extinction(vec3 d) {
  return AT_BR * d.x + (vec3(AT_BM_E) + AT_BMA) * d.y + AT_BO * d.z;
}

// 点 p から太陽への透過率（惑星に遮られれば 0）
vec3 at_sunTransmittance(vec3 p, vec3 sunDir) {
  vec2 g = at_sphere(p, sunDir, 1.0);
  // 前方で惑星に入る（地表の点からの内向きも含む：t0 ≈ 0）なら影
  if (g.x < g.y && g.y > 1e-4 && g.x > -1e-4) return vec3(0.0);
  float tTop = at_sphere(p, sunDir, AT_TOP).y;
  if (tTop <= 0.0) return vec3(1.0);
  const int N = 6;
  float dt = tTop / float(N);
  vec3 od = vec3(0.0);
  for (int i = 0; i < N; i++) {
    float h = length(p + sunDir * ((float(i) + 0.5) * dt)) - 1.0;
    od += at_extinction(at_density(max(h, 0.0))) * dt;
  }
  return exp(-od);
}

float at_rayleighPhase(float mu) { return 0.0596831 * (1.0 + mu * mu); }
float at_miePhase(float mu) {
  float g2 = AT_G * AT_G;
  return 0.1193662 * (1.0 - g2) * (1.0 + mu * mu) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * AT_G * mu, 1.5));
}

// 光線 ro + t rd の [tA, tB] での単散乱の明るさ（太陽の放射照度 1）と透過率。
// toSurface = true のときは地面側（区間の終わり）に標本を寄せる（ミーの層が薄いため）
vec3 at_scatter(vec3 ro, vec3 rd, float tA, float tB, vec3 sunDir, int n, bool toSurface, out vec3 trans) {
  trans = vec3(1.0);
  if (tB <= tA) return vec3(0.0);
  float mu = dot(rd, sunDir);
  float pR = at_rayleighPhase(mu);
  float pM = at_miePhase(mu);
  vec3 sum = vec3(0.0);
  vec3 od = vec3(0.0);
  float tPrev = tA;
  for (int i = 0; i < 64; i++) {
    if (i >= n) break;
    float u = (float(i) + 1.0) / float(n);
    float w = toSurface ? 1.0 - (1.0 - u) * (1.0 - u) : u;
    float t = mix(tA, tB, w);
    float dt = t - tPrev;
    float tm = 0.5 * (t + tPrev);
    tPrev = t;
    vec3 p = ro + rd * tm;
    float h = max(length(p) - 1.0, 0.0);
    vec3 d = at_density(h);
    vec3 ext = at_extinction(d) * dt;
    vec3 tView = exp(-(od + 0.5 * ext));
    vec3 tSun = at_sunTransmittance(p, sunDir);
    sum += tView * tSun * (AT_BR * d.x * pR + vec3(AT_BM_S * d.y * pM)) * dt;
    od += ext;
  }
  trans = exp(-od);
  return sum;
}
`;
}
