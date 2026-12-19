/**
 * 月食の影の中の光を、惑星の大気で屈折して影に入る太陽の光から計算する（ADR 0086）。
 *
 * 単位：角度は rad、長さは惑星の半径 R = 1（高さは m で受けて R で割る）。色は大気の表と同じ代表波長 (680, 550, 440) nm。
 * 座標：影の軸（恒星と反対向き）に垂直な面。影の中の点 P は惑星の中心から距離 D、軸からの離れ ρ。P から見た惑星の見かけの半径 β = R/D、
 * 恒星の中心と惑星の中心の離角 sep = ρ/D（小角）、恒星の見かけの半径 α。
 *
 * 式（光線を P から逆にたどる。放射輝度は光線に沿って保存される [ESTABLISHED]）：
 *   惑星の面を衝突径数 b で通る光線は、中心向きに δ(b) 曲がる。P に届く向き d_out = (ρ − b)/D、恒星から来た向き d_in = d_out + δ b̂。
 *   |d_in| < α なら恒星の円盤の点（周縁減光 I(μ) = 1 − u(1 − μ)）から来た光で、大気の透過率 T を掛けて届く。照度は
 *     E/E☉ = ∫∫ T I(|d_in|/α) d²b / D²  ÷  π α² (1 − u/3)
 *   b = |b|、方位 φ：|d_in|² = sep² + q² + 2 sep q cos φ、q = δ − (b/R) β。
 * 屈折：指数の大気（密度のスケールハイト H）をかすめる光線の曲がり δ = ν(r₀) √(2π r₀ / H)（ν = n − 1、r₀ は光線のいちばん低い所）
 *   [ESTABLISHED：薄い大気の漸近式。掩蔽の解析で使う]。衝突径数 b = n(r₀) r₀（Bouguer の不変量）[ESTABLISHED]。
 *   地表の ν₀ = 2.78×10⁻⁴（550 nm・15 °C・1013.25 hPa、Ciddor 1996）を、大気の表のレイリー散乱の強さの比で他の惑星に延ばす [APPROXIMATION]。
 *   気温の分布（スケールハイトの変化）と分散（色ごとの曲がりの違い、約 1.5%）は無視 [APPROXIMATION]。
 * 透過率：r₀ を通る直線の弦の光学的厚さ（レイリー・ミー・オゾン、大気の表と同じ係数、src/physics/atmosphereLuts.ts）と、
 *   成層圏のエアロゾル（20 km を中心の層、灰色）。曲がりによる道のりの伸びは無視 [APPROXIMATION]。
 *   雲：雲頂より低い光線を割合 cloudCover で遮る [ILLUSTRATIVE：地球の縁の平均の目安]。
 * 大気の上端より外の光は、半径 1 + top の円盤に隠されない割合（limbDarkenedVisibility）で足す。
 */
import { EARTH_ATMOSPHERE, type AtmosphereParams, type Rgb } from './atmosphereScattering';
import { SUN_LIMB_DARKENING_U, limbDarkenedVisibility } from './eclipse';

/** 地表の屈折率 − 1（550 nm、15 °C、1013.25 hPa、Ciddor 1996, Appl. Opt. 35, 1566）[ESTABLISHED] */
export const REFRACTIVITY_SEA_LEVEL = 2.78e-4;
/** 成層圏のエアロゾルの層の中心の高さ [m] と幅（ガウスの σ）[m]（Junge 層）[APPROXIMATION] */
export const STRAT_AEROSOL_CENTER_M = 20_000;
export const STRAT_AEROSOL_WIDTH_M = 5_000;
/**
 * 既定の成層圏のエアロゾルの鉛直の光学的厚さ（大きな噴火のない年の背景、約 0.005）[APPROXIMATION]。
 * ピナトゥボ（1991）の後は約 0.1〜0.15 で、1992 年の月食は非常に暗かった（Danjon L ≈ 0〜1）
 */
export const STRAT_AOD_BACKGROUND = 0.005;
/** 既定の雲頂の高さ [m] と、地球の縁で雲頂より低い光線が雲に遮られる割合 [ILLUSTRATIVE] */
export const UMBRA_CLOUD_TOP_M = 10_000;
export const UMBRA_CLOUD_COVER = 0.5;

export interface UmbraAtmosphereOptions {
  /** 成層圏のエアロゾルの鉛直の光学的厚さ（既定 STRAT_AOD_BACKGROUND） */
  stratAod?: number;
  /** 雲頂の高さ [m]（既定 UMBRA_CLOUD_TOP_M） */
  cloudTopM?: number;
  /** 雲頂より低い光線が遮られる割合 0..1（既定 UMBRA_CLOUD_COVER） */
  cloudCover?: number;
}

/** 大気をかすめる光線の束（いちばん低い所の高さごと） */
export interface GrazingRays {
  /** 大気の上端の半径（R = 1） */
  top: number;
  /** 衝突径数 b/R */
  b: Float64Array;
  /** 重み (b/R) d(b/R)（面積の要素 / 2π / R²） */
  w: Float64Array;
  /** 曲がり δ [rad] */
  delta: Float64Array;
  /** 透過率 RGB（3 個ずつ） */
  t: Float64Array;
}

/** 光線のいちばん低い所の高さ [m] の刻み：低い所ほど細かく（密度・透過率は 8 km で e 倍） */
function heightSteps(topM: number): { h: number; dh: number }[] {
  const out: { h: number; dh: number }[] = [];
  let h = 0;
  while (h < topM) {
    const dh = Math.min(h < 60_000 ? 500 : 4_000, topM - h);
    out.push({ h: h + dh / 2, dh });
    h += dh;
  }
  return out;
}

/** 大気をかすめる光線の曲がりと透過率（惑星の大気ごとに 1 回） */
export function grazingRays(a: AtmosphereParams, opts: UmbraAtmosphereOptions = {}): GrazingRays {
  const R = a.planetRadiusM;
  const H = a.rayleighScaleHeightM;
  const topR = 1 + a.topM / R;
  const nu0 = REFRACTIVITY_SEA_LEVEL * (a.rayleighScatteringPerM[1] / EARTH_ATMOSPHERE.rayleighScatteringPerM[1]);
  const aod = opts.stratAod ?? STRAT_AOD_BACKGROUND;
  const cloudTop = opts.cloudTopM ?? UMBRA_CLOUD_TOP_M;
  const cloudCover = opts.cloudCover ?? UMBRA_CLOUD_COVER;
  const bma = a.mieAbsorptionPerM ?? [0, 0, 0];
  const strat = (z: number) =>
    (aod / (STRAT_AEROSOL_WIDTH_M * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * ((z - STRAT_AEROSOL_CENTER_M) / STRAT_AEROSOL_WIDTH_M) ** 2);
  const steps = heightSteps(a.topM);
  const n = steps.length;
  const out: GrazingRays = { top: topR, b: new Float64Array(n), w: new Float64Array(n), delta: new Float64Array(n), t: new Float64Array(n * 3) };
  const S = 240;
  steps.forEach(({ h, dh }, k) => {
    const r0 = R + h;
    const nu = nu0 * Math.exp(-h / H);
    out.delta[k] = nu * Math.sqrt((2 * Math.PI * r0) / H);
    const b = ((1 + nu) * r0) / R;
    // d(b/R)/dh = (1 + ν − r₀ ν / H) / R：低い所では屈折で光の束が縦に縮む（沈む太陽が平たく見えるのと同じ）。超屈折（負）は 0 で切る
    const db = (Math.max(0, 1 + nu - (r0 * nu) / H) * dh) / R;
    out.b[k] = b;
    out.w[k] = b * db;
    // 弦の光学的厚さ：s = L u²（低い所の近くを細かく）
    const L = Math.sqrt(Math.max(0, (topR * R) ** 2 - r0 * r0));
    const tau = [0, 0, 0];
    for (let i = 0; i < S; i++) {
      const u = (i + 0.5) / S;
      const s = L * u * u;
      const ds = 2 * L * u * (1 / S);
      const z = Math.sqrt(r0 * r0 + s * s) - R;
      const dR = Math.exp(-z / a.rayleighScaleHeightM);
      const dM = Math.exp(-z / a.mieScaleHeightM);
      const dO = Math.max(0, 1 - Math.abs(z - a.ozoneCenterM) / a.ozoneHalfWidthM);
      const st = strat(z);
      for (let c = 0; c < 3; c++) {
        const ext = a.rayleighScatteringPerM[c] * dR + (a.mieExtinctionPerM + bma[c]) * dM + a.ozoneAbsorptionPerM[c] * dO + st;
        tau[c] += 2 * ext * ds;
      }
    }
    const cloud = h < cloudTop ? 1 - cloudCover : 1;
    for (let c = 0; c < 3; c++) out.t[k * 3 + c] = Math.exp(-tau[c]) * cloud;
  });
  return out;
}

const PHI_N = 24;
const COS_PHI = Array.from({ length: PHI_N }, (_, i) => Math.cos((Math.PI * (i + 0.5)) / PHI_N));

/**
 * 影の中の点の照度（恒星をじかに見たときに対する比、RGB）：大気の上端より外の光（白）＋ 屈折して届く光。
 * alpha：恒星の見かけの半径、beta：惑星の見かけの半径（固体の面）、sep：恒星の中心と惑星の中心の離角 [rad]
 */
export function umbraLight(rays: GrazingRays, alpha: number, beta: number, sep: number, u = SUN_LIMB_DARKENING_U): Rgb {
  const white = limbDarkenedVisibility(alpha, beta * rays.top, sep, u);
  const norm = (beta * beta) / (Math.PI * alpha * alpha * (1 - u / 3));
  const a2 = alpha * alpha;
  const out: Rgb = [white, white, white];
  const n = rays.b.length;
  for (let k = 0; k < n; k++) {
    const q = rays.delta[k] - rays.b[k] * beta;
    const aq = Math.abs(q);
    if (Math.abs(aq - sep) >= alpha) continue;
    // 方位の積分 ∫₀^{2π} I dφ = 2 ∫₀^π（対称）
    let acc = 0;
    const base = sep * sep + q * q;
    const cross = 2 * sep * q;
    for (let i = 0; i < PHI_N; i++) {
      const x2 = base + cross * COS_PHI[i];
      if (x2 < a2) acc += 1 - u * (1 - Math.sqrt(1 - x2 / a2));
    }
    if (acc === 0) continue;
    const f = norm * rays.w[k] * acc * ((2 * Math.PI) / PHI_N);
    out[0] += f * rays.t[k * 3];
    out[1] += f * rays.t[k * 3 + 1];
    out[2] += f * rays.t[k * 3 + 2];
  }
  return out;
}

/** 表の大きさ：列は sep/(β(1 + top) + α) の 0..1、行は β/α の対数で UMBRA_LUT_Y0..Y1 */
export const UMBRA_LUT_W = 128;
export const UMBRA_LUT_H = 32;
export const UMBRA_LUT_Y0 = 1.5;
export const UMBRA_LUT_Y1 = 10;

/** 影の表（RGB、行 j・列 i が (j W + i) 3 個ずつ）。表の外（β/α がこの範囲の外）は呼ぶ側で幾何の式に戻す */
export function buildUmbraLut(rays: GrazingRays, alpha: number): Float32Array {
  const out = new Float32Array(UMBRA_LUT_W * UMBRA_LUT_H * 3);
  for (let j = 0; j < UMBRA_LUT_H; j++) {
    const beta = alpha * UMBRA_LUT_Y0 * (UMBRA_LUT_Y1 / UMBRA_LUT_Y0) ** (j / (UMBRA_LUT_H - 1));
    const span = beta * rays.top + alpha;
    for (let i = 0; i < UMBRA_LUT_W; i++) {
      const L = umbraLight(rays, alpha, beta, (i / (UMBRA_LUT_W - 1)) * span);
      out.set(L, (j * UMBRA_LUT_W + i) * 3);
    }
  }
  return out;
}
