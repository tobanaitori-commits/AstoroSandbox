/**
 * 宇宙天気の鎖（ADR 0048）：太陽フレア → CME の伝播 → 地球の太陽風 → 磁気嵐（Dst）→ Kp → オーロラ（ADR 0047）。three.js 非依存。
 * 単位：距離 [km]、速さ [km/s]、時間 [s]（名前に H があれば時間 [h]）、磁場 [nT]、電場 [mV/m]、密度 [cm⁻³]。
 *
 * - フレア：GOES の 1〜8 Å の X 線の極大の流束 [W/m²] の等級（A 1e-8・B 1e-7・C 1e-6・M 1e-5・X 1e-4 × 数）。
 *   電波の途絶の NOAA の R の段階（R1 M1・R2 M5・R3 X1・R4 X10・R5 X20）[ESTABLISHED]。X 線は光の速さで届く。
 * - CME：抵抗のモデル（drag-based model、Vršnak et al. 2013, Sol. Phys. 285, 295）dv/dt = −γ (v − w)|v − w|。
 *   解析解 v(t) = w + (v₀ − w)/(1 + γ|v₀ − w| t)、r(t) = r₀ + w t ± ln(1 + γ|v₀ − w| t)/γ。既定 γ = 0.2 × 10⁻⁷ km⁻¹、w = 400 km/s、r₀ = 20 R☉ [APPROXIMATION]。
 *   当たるか：CME の向きと地球の向きの角度 < 半角幅（円錐のモデル）[APPROXIMATION]。
 * - 地球での太陽風：衝撃波の後のシース 10 h（速さ = 到着の速さ、密度 20、南向きの磁場 = 雲の半分）、磁気雲 20 h（南向きの磁場 Bs·sin(π s)、
 *   速さは到着の速さから (到着 + w)/2 へ）、その後は静かな太陽風（w、密度 5、南向き 0）[ILLUSTRATIVE の形]。
 * - Dst：Burton et al. (1975, JGR 80, 4204) d(Dst*)/dt = F(E) − Dst* ÷ τ、F = d (Ey − 0.5)（Ey > 0.5 mV/m）、d = −1.5 × 10⁻³ nT/(s·mV/m)、
 *   τ = 7.7 h（Ey > 4 mV/m の主相では 3 h、Feldstein 1992 の修正）、Dst = Dst* + b √P − c（b = 0.20 nT/√(eV/cm³)、c = 20 nT）[ESTABLISHED の形]。
 * - Kp：Ey の 3 時間平均の当てはめ Kp = 1.5 + 2.6 ln(1 + Ey)（9 で頭打ち）。静穏（Ey 0）で 1.5、Ey 5（V 500・Bs 10）で G2、
 *   2024 年 5 月（Ey 約 30）で 9 になるように合わせた [APPROXIMATION]。磁気嵐の NOAA の G の段階（G1 Kp 5 … G5 Kp 9）。
 */
export const SOLAR_RADIUS_KM = 695700;
export const AU_KM = 149597870.7;
export const C_KM_S = 299792.458;

export const DBM_DEFAULT = { gammaPerKm: 0.2e-7, wKmS: 400, r0Km: 20 * SOLAR_RADIUS_KM } as const;

export interface DbmParams {
  v0KmS: number;
  gammaPerKm?: number;
  wKmS?: number;
  r0Km?: number;
}

/** 抵抗のモデルの解析解：打ち出しから t [s] 後の距離 [km]・速さ [km/s] */
export function dbmState(p: DbmParams, tS: number): { rKm: number; vKmS: number } {
  const g = p.gammaPerKm ?? DBM_DEFAULT.gammaPerKm;
  const w = p.wKmS ?? DBM_DEFAULT.wKmS;
  const r0 = p.r0Km ?? DBM_DEFAULT.r0Km;
  const dv = p.v0KmS - w;
  if (Math.abs(dv) < 1e-9) return { rKm: r0 + w * tS, vKmS: w };
  const s = Math.sign(dv);
  const k = 1 + g * Math.abs(dv) * tS;
  return { rKm: r0 + w * tS + (s * Math.log(k)) / g, vKmS: w + dv / k };
}

/** 距離 dKm に届く時刻 [s]（二分法）。届かなければ Infinity */
export function dbmArrivalS(p: DbmParams, dKm: number): number {
  if (dbmState(p, 0).rKm >= dKm) return 0;
  let hi = 3600;
  while (dbmState(p, hi).rKm < dKm) {
    hi *= 2;
    if (hi > 1e9) return Infinity;
  }
  let lo = 0;
  for (let i = 0; i < 80; i++) {
    const m = 0.5 * (lo + hi);
    if (dbmState(p, m).rKm < dKm) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}

const CLASS_FLUX: Record<string, number> = { A: 1e-8, B: 1e-7, C: 1e-6, M: 1e-5, X: 1e-4 };
/** フレアの等級（"X2.5" など）→ X 線の極大の流束 [W/m²]。読めなければ NaN */
export function flareFlux(cls: string): number {
  const m = /^([ABCMX])(\d+(?:\.\d+)?)$/.exec(cls.trim().toUpperCase());
  return m ? CLASS_FLUX[m[1]] * Number(m[2]) : Number.NaN;
}
/** 流束 → 等級の文字列（"M5.0"） */
export function flareClass(flux: number): string {
  const ks = ['X', 'M', 'C', 'B', 'A'];
  for (const k of ks) if (flux >= CLASS_FLUX[k] * 0.9999) return `${k}${(flux / CLASS_FLUX[k]).toFixed(1)}`;
  return `A${(flux / CLASS_FLUX.A).toFixed(1)}`;
}
/** 電波の途絶の R の段階（0 は無し） */
export function radioBlackoutScale(flux: number): number {
  return flux >= 2e-3 ? 5 : flux >= 1e-3 ? 4 : flux >= 1e-4 ? 3 : flux >= 5e-5 ? 2 : flux >= 1e-5 ? 1 : 0;
}
/** 磁気嵐の G の段階（0 は無し） */
export function stormScale(kp: number): number {
  return kp >= 9 ? 5 : kp >= 8 ? 4 : kp >= 7 ? 3 : kp >= 6 ? 2 : kp >= 5 ? 1 : 0;
}

export const SHEATH_H = 10;
export const CLOUD_H = 20;
export const AMBIENT_DENSITY = 5;
export const SHEATH_DENSITY = 20;

export interface SolarWind {
  vKmS: number;
  densityCm3: number;
  /** 南向きの磁場の大きさ [nT]（北向きは 0） */
  bsNt: number;
  phase: 'ambient' | 'sheath' | 'cloud';
}

/** 衝撃波の到着から tH [h] 後の地球の太陽風（負なら到着の前） */
export function solarWindAt(tH: number, arrivalKmS: number, cloudBsNt: number, wKmS: number = DBM_DEFAULT.wKmS): SolarWind {
  if (tH < 0 || tH >= SHEATH_H + CLOUD_H) return { vKmS: wKmS, densityCm3: AMBIENT_DENSITY, bsNt: 0, phase: 'ambient' };
  if (tH < SHEATH_H) return { vKmS: arrivalKmS, densityCm3: SHEATH_DENSITY, bsNt: 0.5 * cloudBsNt, phase: 'sheath' };
  const s = (tH - SHEATH_H) / CLOUD_H;
  return { vKmS: arrivalKmS + (0.5 * (arrivalKmS + wKmS) - arrivalKmS) * s, densityCm3: AMBIENT_DENSITY, bsNt: cloudBsNt * Math.sin(Math.PI * s), phase: 'cloud' };
}

/** 朝夕の向きの電場 Ey = V·Bs [mV/m]（V [km/s]、Bs [nT]） */
export function dawnDuskEy(w: SolarWind): number {
  return (w.vKmS * w.bsNt) / 1000;
}

/** 動圧 [eV/cm³]（陽子の質量密度 × 速さ²） */
export function dynamicPressureEvCm3(w: SolarWind): number {
  const pPa = w.densityCm3 * 1e6 * 1.67262192e-27 * (w.vKmS * 1000) ** 2;
  return pPa / 1.602176634e-13;
}

export const BURTON = { dNtPerSmVm: -1.5e-3, threshold: 0.5, tauH: 7.7, tauMainH: 3, mainEy: 4, b: 0.2, c: 20 } as const;

/** Burton の式の 1 歩（Dst* [nT]、Ey [mV/m]、dt [s]）。指数で積分（τ の間は Ey 一定） */
export function burtonStep(dstStar: number, ey: number, dtS: number): number {
  const F = ey > BURTON.threshold ? BURTON.dNtPerSmVm * (ey - BURTON.threshold) : 0;
  const tau = (ey > BURTON.mainEy ? BURTON.tauMainH : BURTON.tauH) * 3600;
  const eq = F * tau;
  return eq + (dstStar - eq) * Math.exp(-dtS / tau);
}

/** 圧力の補正をした Dst [nT] */
export function dstFromStar(dstStar: number, w: SolarWind): number {
  return dstStar + BURTON.b * Math.sqrt(dynamicPressureEvCm3(w)) - BURTON.c;
}

/** Ey の 3 時間平均から Kp */
export function kpFromEy(ey3h: number): number {
  return Math.min(9, 1.5 + 2.6 * Math.log(1 + Math.max(0, ey3h)));
}

export interface CmeSpec {
  /** 打ち出しの時刻（シミュレーションの時刻 [s]） */
  t0S: number;
  /** フレアの X 線の極大の流束 [W/m²] */
  flareFlux: number;
  v0KmS: number;
  /** 磁気雲の南向きの磁場の最大 [nT] */
  bsNt: number;
  /** 半角幅 [deg] */
  halfWidthDeg: number;
  /** 太陽と地球を結ぶ線からの向きのずれ [deg] */
  offsetDeg: number;
}
export const CME_RANGES = {
  flareFlux: { min: 1e-6, max: 3e-3, default: 1e-4 },
  v0KmS: { min: 300, max: 3500, default: 1200 },
  bsNt: { min: 0, max: 60, default: 20 },
  halfWidthDeg: { min: 10, max: 90, default: 45 },
  offsetDeg: { min: -90, max: 90, default: 0 },
} as const;

/** 時系列の刻み [s]・到着の後に追う長さ [s] */
export const TIMELINE_STEP_S = 300;
export const TIMELINE_AFTER_S = 5 * 86400;

export interface StormTimeline {
  hits: boolean;
  /** 打ち出しから衝撃波の到着まで [s]（当たらなければ Infinity） */
  arrivalS: number;
  arrivalKmS: number;
  /** 到着から TIMELINE_STEP_S ごとの Dst・Kp */
  dst: Float64Array;
  kp: Float64Array;
  minDst: number;
  maxKp: number;
}

/** CME の打ち出しから、地球（太陽からの距離 dKm）での磁気嵐の時系列 */
export function stormTimeline(c: CmeSpec, dKm: number): StormTimeline {
  const hits = Math.abs(c.offsetDeg) < c.halfWidthDeg;
  const p: DbmParams = { v0KmS: c.v0KmS };
  const arrivalS = hits ? dbmArrivalS(p, dKm) : Infinity;
  const n = Math.ceil(TIMELINE_AFTER_S / TIMELINE_STEP_S) + 1;
  const dst = new Float64Array(n);
  const kp = new Float64Array(n);
  if (!Number.isFinite(arrivalS)) return { hits, arrivalS, arrivalKmS: 0, dst, kp, minDst: 0, maxKp: 0 };
  const arrivalKmS = dbmState(p, arrivalS).vKmS;
  // Ey の 3 時間の移動平均
  const win = Math.round((3 * 3600) / TIMELINE_STEP_S);
  const eys: number[] = [];
  let sum = 0;
  let star = 0;
  let minDst = Infinity;
  let maxKp = 0;
  for (let i = 0; i < n; i++) {
    const w = solarWindAt((i * TIMELINE_STEP_S) / 3600, arrivalKmS, c.bsNt);
    const ey = dawnDuskEy(w);
    if (i > 0) star = burtonStep(star, ey, TIMELINE_STEP_S);
    eys.push(ey);
    sum += ey;
    if (eys.length > win) sum -= eys[eys.length - 1 - win];
    dst[i] = dstFromStar(star, w);
    kp[i] = kpFromEy(sum / Math.min(eys.length, win));
    minDst = Math.min(minDst, dst[i]);
    maxKp = Math.max(maxKp, kp[i]);
  }
  return { hits, arrivalS, arrivalKmS, dst, kp, minDst, maxKp };
}

export type StormPhase = 'before' | 'transit' | 'sheath' | 'cloud' | 'recovery' | 'over' | 'miss';
/** 打ち出しから tS [s] 後の様子 */
export function stormAt(c: CmeSpec, tl: StormTimeline, tS: number): { phase: StormPhase; dst: number | null; kp: number | null; cmeKm: number; cmeKmS: number } {
  const st = dbmState({ v0KmS: c.v0KmS }, Math.max(tS, 0));
  if (tS < 0) return { phase: 'before', dst: null, kp: null, cmeKm: 0, cmeKmS: 0 };
  if (!tl.hits) return { phase: 'miss', dst: null, kp: null, cmeKm: st.rKm, cmeKmS: st.vKmS };
  if (tS < tl.arrivalS) return { phase: 'transit', dst: null, kp: null, cmeKm: st.rKm, cmeKmS: st.vKmS };
  const a = tS - tl.arrivalS;
  const i = Math.floor(a / TIMELINE_STEP_S);
  if (i >= tl.dst.length - 1) return { phase: 'over', dst: null, kp: null, cmeKm: st.rKm, cmeKmS: st.vKmS };
  const f = a / TIMELINE_STEP_S - i;
  const h = a / 3600;
  const phase: StormPhase = h < SHEATH_H ? 'sheath' : h < SHEATH_H + CLOUD_H ? 'cloud' : 'recovery';
  return { phase, dst: tl.dst[i] + (tl.dst[i + 1] - tl.dst[i]) * f, kp: tl.kp[i] + (tl.kp[i + 1] - tl.kp[i]) * f, cmeKm: st.rKm, cmeKmS: st.vKmS };
}
