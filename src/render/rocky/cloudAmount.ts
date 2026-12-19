/**
 * 地表から見上げる雲・外から見る雲の量（ADR 0027 追記：雲の量のスライダーとザラザラの解消）。
 * GLSL（rockyShaders.ts の cloudCover・surfaceClouds）と同じ式。テストのために TypeScript にも置く。
 */

/** スライダーの中立の値：気候で決まる雲の量のまま */
export const CLOUD_AMOUNT_CLIMATE = 0.5;
/** スライダーの初期値：観測地のまわりはほぼ快晴（気候の雲の 4%）。星空・天体を見るのが主な使い方なので（ユーザーの要望 2026-12-12） */
export const CLOUD_AMOUNT_DEFAULT = 0.02;

/**
 * 気候の雲の量 c（0〜1）を、スライダーの値 a（0〜1）で動かす [ILLUSTRATIVE の操作]。
 * a < 0.5：c · 2a（0 で快晴）、a > 0.5：c + (1 − c)(2a − 1)（1 で全天の雲）
 */
export function cloudCoverWithAmount(c: number, a: number): number {
  const x = Math.max(0, Math.min(1, a));
  return x < 0.5 ? c * 2 * x : c + (1 - c) * (2 * x - 1);
}

/**
 * 雲の縁のぼかしの幅（形の値の単位、ADR 0065）。雲の量 c はしきい値 1 − c だけを動かす：d = clamp((x − (1 − c)) / CLOUD_EDGE, 0, 1)。
 * 以前は幅も c だったので、雲が少ないほど縁で急に濃くなり、縁のくっきりした粘土の塊に見えた（ユーザーの指摘 2026-12-12）
 */
export const CLOUD_EDGE = 0.35;
export function cloudDensityRamp(x: number, c: number): number {
  return Math.min(1, Math.max(0, (x - (1 - c)) / CLOUD_EDGE));
}

/** 雲の層のレイマーチの歩数：層の中の道のり [km] を約 0.35 km ごとに（16〜64） */
export function cloudMarchSteps(pathKm: number): number {
  return Math.max(16, Math.min(64, Math.round(pathKm / 0.35)));
}

/** 画素ごとの標本のずらし（Jimenez 2014、"Next Generation Post Processing in Call of Duty: Advanced Warfare"）。白色雑音より粒がそろう */
export function interleavedGradientNoise(x: number, y: number): number {
  const f = (v: number) => v - Math.floor(v);
  return f(52.9829189 * f(0.06711056 * x + 0.00583715 * y));
}

/**
 * スライダーが効く範囲（観測地からの中心角 [rad]）：0.15 rad（約 950 km）まで全部、0.3 rad（約 1,900 km）より外は効かない。
 * 天気（高気圧・低気圧）の大きさは 1,000〜2,000 km なので、宇宙から見ればほかの所には気候どおりの雲がある [APPROXIMATION]
 */
export const LOCAL_WEATHER_INNER = 0.15;
export const LOCAL_WEATHER_OUTER = 0.3;
export function localWeatherWeight(angle: number): number {
  const t = Math.min(1, Math.max(0, (angle - LOCAL_WEATHER_INNER) / (LOCAL_WEATHER_OUTER - LOCAL_WEATHER_INNER)));
  return 1 - t * t * (3 - 2 * t);
}

/** 地表に立つ観測地（緯度 latDeg・経度 lonDeg、東が正）の体固定の向き（rockyShaders の q = rotY(n, −spin) の座標。closeRouting.rockyStandPose と同じ点） */
export function standSiteBody(latDeg: number, lonDeg = 0): [number, number, number] {
  const p = (latDeg * Math.PI) / 180;
  const l = (lonDeg * Math.PI) / 180;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
}

/**
 * 緯度 φ [rad] ごとの雲の多さの片寄り（雲の模様のしきい値に足す）。熱帯収束帯（北緯約 6°）・中緯度の嵐の通り道（約 55°）で多く、
 * 亜熱帯の高気圧の帯（約 22°）で少ない。帯状平均の雲量（ISCCP、Rossow & Schiffer 1999, BAMS 80, 2261。MODIS も同じ形）の形を写した値 [APPROXIMATION]。
 * 観測の雲量は赤道で約 65%、亜熱帯で約 50%、緯度 55〜60° で約 80% と差は緩やか。前は ±0.12（雲になるしきい値の幅 0.13 とほぼ同じ）で、
 * 亜熱帯の雲がほぼ消え、赤道と高緯度にだけ雲がまとまっていた（ユーザーの指摘 2026-12-20、ADR 0106）
 */
export function cloudLatitudeBias(lat: number): number {
  const d = (180 / Math.PI) * lat;
  const g = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
  return 0.05 * g(d, 6, 8) - 0.045 * g(Math.abs(d), 22, 9) + 0.08 * g(Math.abs(d), 57, 16);
}

/**
 * 入道雲（積乱雲）の雲頂の高さ [km]：中緯度の夏の対流圏界面（約 11 km、熱帯は 15 km 以上）。かなとこ雲はここで横に広がる [APPROXIMATION]
 */
export const CB_TOP_KM = 11;

/**
 * 入道雲の塔の置き方（ADR 0065 追記 2）：22 km 四方の区画に最大 1 本、出る確率は CB_TOWER_PROB × 対流の強さ [ILLUSTRATIVE の目安]。
 * 以前は 0.4 で、見通せる半径約 100 km に 20 本以上立ち、ほぼ全部がかなとこまで育っていた（ユーザーの指摘 2026-12-19）。
 * 夏の午後の雷雨の日でも、地平まで見渡して育った積乱雲は数本、多くは雄大積雲どまり
 */
export const CB_CELL_KM = 22;
export const CB_TOWER_PROB = 0.12;
/**
 * 区画の塔の強さ（0〜1）：対流の強さ conv × (0.3 + 0.7 u²)（u：区画ごとの一様乱数）。u² で弱い塔に片寄らせ、
 * かなとこ（強さ 0.65 から）まで育つのは conv = 1 でも塔の約 3 割
 */
export function cbTowerStrength(conv: number, u: number): number {
  return conv * (0.3 + 0.7 * u * u);
}
/** 強さから雲頂 [km]・かなとこの強さ（GLSL の clTower と同じ式） */
export const CB_ANVIL_FROM = 0.65;

/**
 * 観測地（体固定の向き site）の地方時 [h]（0〜24）。sun：体固定の太陽の向き。太陽が子午線の西にあれば午後。
 * 東は cross(自転軸 Y, site)（standSiteBody と同じ向き）
 */
export function localSolarHour(sun: readonly number[], site: readonly number[]): number {
  const ex = site[2], ez = -site[0]; // cross((0,1,0), site) の x・z
  const el = Math.hypot(ex, ez) || 1;
  const mx = site[0], mz = site[2];
  const ml = Math.hypot(mx, mz) || 1;
  const east = (sun[0] * ex + sun[2] * ez) / el;
  const mer = (sun[0] * mx + sun[2] * mz) / ml;
  const h = 12 + (Math.atan2(-east, mer) * 12) / Math.PI;
  return ((h % 24) + 24) % 24;
}

/**
 * 入道雲の出やすさ（0〜1）[ILLUSTRATIVE の目安]。
 * 季節と緯度：南中の太陽の高さ cos(φ − δ) が大きいほど地面が温まる（0.75〜0.97 で 0→1。赤道は一年中、中緯度は夏、冬は出ない）。
 * 時刻：地面の加熱から遅れて午後 3 時ごろに最も多い（Dai 2001, J. Climate 14, 1112：陸の雷雨の日変化は 15〜18 時に極大）。夜は 1 割。
 * sun・site：体固定の向き（自転軸 = Y）
 */
export function convectionStrength(sun: readonly number[], site: readonly number[]): number {
  const sl = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const tl = Math.hypot(site[0], site[1], site[2]) || 1;
  const dec = Math.asin(Math.max(-1, Math.min(1, sun[1] / sl)));
  const lat = Math.asin(Math.max(-1, Math.min(1, site[1] / tl)));
  const t = Math.max(0, Math.min(1, (Math.cos(lat - dec) - 0.75) / 0.22));
  const season = t * t * (3 - 2 * t);
  let dh = localSolarHour(sun, site) - 15;
  dh -= 24 * Math.round(dh / 24);
  const diurnal = 0.1 + 0.9 * Math.exp(-((dh / 2.5) ** 2));
  return season * diurnal;
}

/** シーン座標の太陽の向き sunDir と自転角 spin から（体固定 = rotY(sunDir, −spin)、rockyShaders の q と同じ）の入道雲の出やすさ */
export function convectionForBody(sunDir: readonly number[], spin: number, site: readonly number[]): number {
  const c = Math.cos(-spin), s = Math.sin(-spin);
  const q = [c * sunDir[0] + s * sunDir[2], sunDir[1], -s * sunDir[0] + c * sunDir[2]];
  return convectionStrength(q, site);
}

/** 地表に立つ観測地の緯度 [deg]（closeRouting.ROCKY_STAND_LAT_DEG と同じ値。テストで確かめる） */
export const CLOUD_SITE_LAT_DEG = 35;
const f = (x: number) => x.toFixed(8);

/** GLSL：上の式と同じ。STAND_SITE は観測地の体固定の向き */
export const GLSL_CLOUD_AMOUNT = /* glsl */ `
uniform float uCloudAmount;
// 入道雲の出やすさ（0〜1、convectionStrength。地球型だけ、ほかは 0）と雲頂 [km]（ADR 0065 追記）
uniform float uConvect;
// 天気の選択（ADR 0094、weather.ts）：層状の雲の覆い方・光学的厚さ、雨の消散係数 [1/km]・筋の濃さ、雷雨、雨の筋の時計 [s]（実時間）
uniform float uOvercast;
uniform float uOvercastTau;
uniform float uRainBeta;
uniform float uRainStreak;
uniform float uStorm;
uniform float uRainClock;
const float CB_TOP = ${CB_TOP_KM.toFixed(1)};
const float CB_CELL = ${CB_CELL_KM.toFixed(1)};
const float CB_TOWER_PROB = ${CB_TOWER_PROB.toFixed(3)};
const float CB_ANVIL_FROM = ${CB_ANVIL_FROM.toFixed(3)};
// 観測地の体固定の向き（ADR 0033 で地点を選べるように一様変数に。既定は北緯 35°・経度 0）
uniform vec3 uStandSite;
#define STAND_SITE uStandSite
float cloudAmountCover(float c) {
  float a = clamp(uCloudAmount, 0.0, 1.0);
  return a < 0.5 ? c * 2.0 * a : c + (1.0 - c) * (2.0 * a - 1.0);
}
// q：体固定の向き。観測地のまわりだけスライダーを効かせる
float cloudAmountLocal(float c, vec3 q) {
  float ang = acos(clamp(dot(q, STAND_SITE), -1.0, 1.0));
  float t = clamp((ang - ${f(LOCAL_WEATHER_INNER)}) / (${f(LOCAL_WEATHER_OUTER)} - ${f(LOCAL_WEATHER_INNER)}), 0.0, 1.0);
  return mix(cloudAmountCover(c), c, t * t * (3.0 - 2.0 * t));
}
float cloudLatitudeBias(float lat) {
  float d = 57.29578 * lat;
  float ad = abs(d);
  return 0.05 * exp(-pow((d - 6.0) / 8.0, 2.0)) - 0.045 * exp(-pow((ad - 22.0) / 9.0, 2.0)) + 0.08 * exp(-pow((ad - 57.0) / 16.0, 2.0));
}
int cloudMarchSteps(float pathKm) {
  return clamp(int(floor(pathKm / 0.35 + 0.5)), 16, 64);
}
float interleavedGradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;
