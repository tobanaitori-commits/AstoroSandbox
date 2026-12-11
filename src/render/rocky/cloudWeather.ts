/**
 * 外から見た地球型・凍結の惑星の雲の形（ADR 0027 V4 追記、2026-12-11）。three.js 非依存。
 * GLSL（rockyShaders.ts の cloudFields）と同じ式。テストのために TypeScript にも置く。座標は体固定の単位ベクトル（y が自転軸の北）。
 *
 * - 帯状の風のずれ：経度を緯度 φ の関数 ZONAL_SHEAR·sin(6φ) だけ回す（貿易風・偏西風の帯で模様が東西に引き伸ばされる）[ILLUSTRATIVE]
 * - 温帯低気圧：経度 40° ごとの区画に 1 つ（25% は無し）、緯度 ±(50 ± 8)°。中心のまわりで座標をねじって渦巻きの腕を作る。
 *   北半球で反時計回り・南半球で時計回り（上から見て、コリオリの力による低気圧の向き）[ESTABLISHED の向き、配置と大きさは ILLUSTRATIVE]
 * - 雲頂の擬似法線：雲の高さ h の画面の微分 (∂h/∂x, ∂h/∂y) と法線の微分 (∂n/∂x, ∂n/∂y) から、接平面の勾配を 2×2 の連立で解く
 */
export type V3 = [number, number, number];

export const ZONAL_SHEAR = 0.35;
export const CYCLONE_CELL_RAD = (40 * Math.PI) / 180;
export const CYCLONE_LAT_RAD = (50 * Math.PI) / 180;
export const CYCLONE_LAT_JITTER_RAD = (8 * Math.PI) / 180;
export const CYCLONE_RADIUS_RAD = (11 * Math.PI) / 180;
/** 中心でのねじれの角 [rad]（強さ 1 のとき） */
export const CYCLONE_TWIST = 2.4;
/** 低気圧のない区画の割合 */
export const CYCLONE_EMPTY = 0.25;

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** GLSL の fract(sin(x)·43758.5453) と同じ形の擬似乱数（float32 との差は無視できる範囲の配置のずれ） */
export function hash1(x: number): number {
  const s = Math.sin(x) * 43758.5453;
  return s - Math.floor(s);
}

/** 経度 lon = atan2(x, z)（rockyShaders の q と同じ向き）・緯度 */
export function lonLat(p: V3): { lon: number; lat: number } {
  return { lon: Math.atan2(p[0], p[2]), lat: Math.asin(Math.max(-1, Math.min(1, p[1]))) };
}
export function fromLonLat(lon: number, lat: number): V3 {
  return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
}

/** 帯状のずれ：自転軸のまわりに回す角 [rad] */
export function zonalShearAngle(lat: number): number {
  return ZONAL_SHEAR * Math.sin(6 * lat);
}

/** 区画 k（経度）・半球 hemi（±1）の低気圧。strength 0 なら無し。seed は uSeed.x */
export function cycloneCenter(k: number, hemi: number, seed: number): { center: V3; strength: number; radius: number } {
  const h0 = hash1(k * 12.9898 + hemi * 78.233 + seed * 3.17);
  const h1 = hash1(k * 39.3468 + hemi * 11.135 + seed * 1.91);
  const h2 = hash1(k * 73.156 + hemi * 52.235 + seed * 2.53);
  const lat = hemi * (CYCLONE_LAT_RAD + CYCLONE_LAT_JITTER_RAD * (2 * h1 - 1));
  const lon = (k + 0.5 + 0.6 * (h2 - 0.5)) * CYCLONE_CELL_RAD;
  const strength = h0 < CYCLONE_EMPTY ? 0 : 0.55 + 0.45 * ((h0 - CYCLONE_EMPTY) / (1 - CYCLONE_EMPTY));
  return { center: fromLonLat(lon, lat), strength, radius: CYCLONE_RADIUS_RAD * (0.8 + 0.4 * h2) };
}

/** 軸 c（単位）のまわりに右ねじで角 a 回す（Rodrigues） */
export function rotateAbout(p: V3, c: V3, a: number): V3 {
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cp = cross(c, p);
  const d = dot(c, p) * (1 - ca);
  return [p[0] * ca + cp[0] * sa + c[0] * d, p[1] * ca + cp[1] * sa + c[1] * d, p[2] * ca + cp[2] * sa + c[2] * d];
}

/**
 * 模様を読む位置を低気圧のまわりでねじる（後ろ向きの移流：中心ほど大きく回った模様を読む）。core は中心の近さ（雲を増やす）。
 * 低気圧の風は北半球で上から見て反時計回り（外向きの軸 c のまわりに正）なので、読む位置は逆向き −hemi·θ に回す
 */
export function cycloneTwist(p: V3, seed: number): { p: V3; core: number } {
  const { lon, lat } = lonLat(p);
  const hemi = lat >= 0 ? 1 : -1;
  const k0 = Math.floor(lon / CYCLONE_CELL_RAD);
  let best = 0;
  let bestC: V3 = [0, 1, 0];
  let bestS = 0;
  for (let i = -1; i <= 1; i++) {
    const cy = cycloneCenter(k0 + i, hemi, seed);
    if (cy.strength <= 0) continue;
    const d = Math.acos(Math.max(-1, Math.min(1, dot(p, cy.center))));
    const w = cy.strength * Math.exp(-((d / cy.radius) ** 2));
    if (w > best) {
      best = w;
      bestC = cy.center;
      bestS = w;
    }
  }
  if (best <= 0) return { p, core: 0 };
  return { p: rotateAbout(p, bestC, -hemi * CYCLONE_TWIST * bestS), core: bestS };
}

/**
 * 接平面の勾配：h の画面の微分 dhx, dhy と法線の微分 dnx, dny から ∇h（dnx・dny の張る面の中）を解く。
 * 退化（dnx ∥ dny）なら 0
 */
export function tangentGradient(dnx: V3, dny: V3, dhx: number, dhy: number): V3 {
  const a11 = dot(dnx, dnx);
  const a12 = dot(dnx, dny);
  const a22 = dot(dny, dny);
  const det = a11 * a22 - a12 * a12;
  if (!(det > 1e-6 * a11 * a22) || det <= 0) return [0, 0, 0];
  const cx = (a22 * dhx - a12 * dhy) / det;
  const cy = (a11 * dhy - a12 * dhx) / det;
  return [cx * dnx[0] + cy * dny[0], cx * dnx[1] + cy * dny[1], cx * dnx[2] + cy * dny[2]];
}

const g = (x: number) => x.toFixed(8);

/** GLSL：上の式と同じ（hash は uSeed.x を seed に） */
export const GLSL_CLOUD_WEATHER = /* glsl */ `
float cwHash(float x) { return fract(sin(x) * 43758.5453); }
vec3 cwRotAbout(vec3 p, vec3 c, float a) {
  float ca = cos(a), sa = sin(a);
  return p * ca + cross(c, p) * sa + c * (dot(c, p) * (1.0 - ca));
}
float cwZonalShear(float lat) { return ${g(ZONAL_SHEAR)} * sin(6.0 * lat); }
// 温帯低気圧のねじれ。core に中心の近さ
vec3 cwCycloneTwist(vec3 p, float seed, out float core) {
  core = 0.0;
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float hemi = lat >= 0.0 ? 1.0 : -1.0;
  float lon = atan(p.x, p.z);
  float k0 = floor(lon / ${g(CYCLONE_CELL_RAD)});
  float best = 0.0;
  vec3 bestC = vec3(0.0, 1.0, 0.0);
  for (int i = -1; i <= 1; i++) {
    float k = k0 + float(i);
    float h0 = cwHash(k * 12.9898 + hemi * 78.233 + seed * 3.17);
    float h1 = cwHash(k * 39.3468 + hemi * 11.135 + seed * 1.91);
    float h2 = cwHash(k * 73.156 + hemi * 52.235 + seed * 2.53);
    if (h0 < ${g(CYCLONE_EMPTY)}) continue;
    float s = 0.55 + 0.45 * ((h0 - ${g(CYCLONE_EMPTY)}) / ${g(1 - CYCLONE_EMPTY)});
    float clat = hemi * (${g(CYCLONE_LAT_RAD)} + ${g(CYCLONE_LAT_JITTER_RAD)} * (2.0 * h1 - 1.0));
    float clon = (k + 0.5 + 0.6 * (h2 - 0.5)) * ${g(CYCLONE_CELL_RAD)};
    vec3 c = vec3(cos(clat) * sin(clon), sin(clat), cos(clat) * cos(clon));
    float d = acos(clamp(dot(p, c), -1.0, 1.0));
    float r = ${g(CYCLONE_RADIUS_RAD)} * (0.8 + 0.4 * h2);
    float w = s * exp(-(d / r) * (d / r));
    if (w > best) { best = w; bestC = c; }
  }
  core = best;
  return best > 0.0 ? cwRotAbout(p, bestC, -hemi * ${g(CYCLONE_TWIST)} * best) : p;
}
vec3 cwTangentGradient(vec3 dnx, vec3 dny, float dhx, float dhy) {
  float a11 = dot(dnx, dnx), a12 = dot(dnx, dny), a22 = dot(dny, dny);
  float det = a11 * a22 - a12 * a12;
  if (!(det > 1e-6 * a11 * a22) || det <= 0.0) return vec3(0.0);
  return ((a22 * dhx - a12 * dhy) * dnx + (a11 * dhy - a12 * dhx) * dny) / det;
}
`;
