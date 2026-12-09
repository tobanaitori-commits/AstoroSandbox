/**
 * 超新星の物理（SN 1987A・Ia 型）。SPEC §11 Milestone 4A。
 *
 * 単位系：時間は秒（引数名に Days とあるものは日）、光度は W、質量は M☉、距離は ly または kpc。
 * 時刻の原点：SN 1987A は「最初のニュートリノ事象」、Ia 型は「熱核暴走の開始」、光エコーは「直接の閃光の到達」。
 * 座標系（星周リング）：星が原点。観測者は +z の無限遠。リングの法線は (0, sin i, cos i)。
 *   方位角 φ はリング面内で観測者に最も近い点から測る。
 *
 * 出典：
 *   - ニュートリノ：Hirata et al. (1987) PRL 58, 1490（Kamiokande II）/ Bionta et al. (1987) PRL 58, 1494（IMB）/
 *     Alexeyev et al. (1987) JETP Lett. 45, 589（Baksan）
 *   - 親星・距離・リング：Sanduleak −69° 202；Panagia et al. (1991) ApJ 380, L23（リングの点灯時刻と距離）
 *   - 放射性崩壊の加熱率：Nadyozhin (1994) ApJS 92, 527
 *   - 白色矮星の質量–半径関係：Nauenberg (1972) ApJ 175, 417
 *   - Ia 型の概要：Arnett (1982) ApJ 253, 785（ピーク光度 ≈ その時の放射性加熱率）
 */
import { lightEchoRingDelay } from '../core/retardedTime';

export const LIGHT_SPEED = 299792458;
export const DAY_S = 86400;
export const YEAR_S = 365.25 * DAY_S;
export const LIGHT_YEAR_M = LIGHT_SPEED * YEAR_S;
const LY_PER_KPC = 3261.5638;

// ───────────────────────────── SN 1987A [OBSERVED] ─────────────────────────────

export const SN1987A = {
  /** 親星 Sanduleak −69° 202（青色超巨星） */
  massSolar: 18,
  radiusSolar: 45,
  teffK: 16000,
  luminosityW: 4e31,
  distanceKpc: 51.4,
  distanceLy: 51.4 * LY_PER_KPC,
  ringRadiusLy: 0.65,
  ringInclinationDeg: 43,
  /** 外側の 2 つのリングの半径と、軸方向のずれ（形を簡略化した値 [APPROXIMATION]） */
  outerRingRadiusLy: 1.6,
  outerRingOffsetLy: 1.3,
  niMassSolar: 0.075,
} as const;

/** Kamiokande II の 11 事象（背景とされた 1 事象は除く）。時刻は最初の事象から [s]、エネルギーは電子の値 [MeV] */
export const KAMIOKANDE_II_EVENTS: readonly { timeS: number; energyMeV: number }[] = [
  { timeS: 0.0, energyMeV: 20.0 },
  { timeS: 0.107, energyMeV: 13.5 },
  { timeS: 0.303, energyMeV: 7.5 },
  { timeS: 0.324, energyMeV: 9.2 },
  { timeS: 0.507, energyMeV: 12.8 },
  { timeS: 1.541, energyMeV: 35.4 },
  { timeS: 1.728, energyMeV: 21.0 },
  { timeS: 1.915, energyMeV: 19.8 },
  { timeS: 9.219, energyMeV: 8.6 },
  { timeS: 10.433, energyMeV: 13.0 },
  { timeS: 12.439, energyMeV: 8.9 },
];

/** 各検出器の事象数（参照値） */
export const NEUTRINO_REFERENCE_COUNTS = { kamiokandeII: 11, imb: 8, baksan: 5 } as const;

/** 衝撃波が星の表面に達するまで（観測から 2〜3 時間。ここでは 2.5 時間を採用 [APPROXIMATION]） */
export const SHOCK_BREAKOUT_S = 2.5 * 3600;
/** 増光した姿が最初に写真に記録されたのは、ニュートリノの約 3 時間後 [OBSERVED] */
export const FIRST_OPTICAL_DETECTION_S = 3 * 3600;

/** 時刻 t [s] までに検出された事象数と、直近の事象のエネルギー */
export function neutrinoDetections(tSec: number): { count: number; latestEnergyMeV: number | null } {
  let count = 0;
  while (count < KAMIOKANDE_II_EVENTS.length && KAMIOKANDE_II_EVENTS[count].timeS <= tSec) count++;
  return { count, latestEnergyMeV: count > 0 ? KAMIOKANDE_II_EVENTS[count - 1].energyMeV : null };
}

// ───────────────────────────── 放射性崩壊 [ESTABLISHED] ─────────────────────────────

/** 平均寿命 [日]（半減期 6.08 日・77.2 日） */
export const TAU_NI_DAYS = 8.77;
export const TAU_CO_DAYS = 111.4;
/** Nadyozhin (1994)：⁵⁶Ni 1 M☉ あたりの加熱率の係数 [W]（6.45×10⁴³, 1.45×10⁴³ erg/s） */
const NI_HEAT_W = 6.45e36;
const CO_HEAT_W = 1.45e36;

/** ⁵⁶Ni → ⁵⁶Co → ⁵⁶Fe の崩壊で解放される加熱率 [W]（ガンマ線がすべて吸収される場合） */
export function radioactiveLuminosityW(tDays: number, niMassSolar: number): number {
  const t = Math.max(tDays, 0);
  return niMassSolar * (NI_HEAT_W * Math.exp(-t / TAU_NI_DAYS) + CO_HEAT_W * Math.exp(-t / TAU_CO_DAYS));
}

/** 加熱の主役がどちらの崩壊か（約 14 日で入れ替わる） */
export function dominantDecay(tDays: number): 'ni' | 'co' {
  return NI_HEAT_W * Math.exp(-tDays / TAU_NI_DAYS) > CO_HEAT_W * Math.exp(-tDays / TAU_CO_DAYS) ? 'ni' : 'co';
}

// ───────────────────────────── SN 1987A の光度曲線 [APPROXIMATION] ─────────────────────────────

/** ここからは放射性崩壊の尾 [日] */
export const SN1987A_TAIL_START_DAYS = 125;

/** ブレイクアウトからの日数と全放射光度 [W]（観測の傾向を丸めた代表点。ln L を直線でつなぐ） */
const SN1987A_CURVE: readonly (readonly [number, number])[] = [
  [0, 1e37],
  [0.01, 6e35],
  [0.1, 8e34],
  [1, 4e34],
  [7, 2.5e34],
  [20, 3.2e34],
  [40, 5e34],
  [60, 6.5e34],
  [85, 8.5e34],
  [100, 7e34],
  [SN1987A_TAIL_START_DAYS, radioactiveLuminosityW(SN1987A_TAIL_START_DAYS, SN1987A.niMassSolar)],
];

/** 全放射光度 [W]。t は最初のニュートリノから [s]。衝撃波が表面に出るまでは親星の明るさのまま */
export function sn1987aLuminosityW(tSec: number): number {
  if (tSec < SHOCK_BREAKOUT_S) return SN1987A.luminosityW;
  const d = (tSec - SHOCK_BREAKOUT_S) / DAY_S;
  if (d >= SN1987A_TAIL_START_DAYS) return radioactiveLuminosityW(d, SN1987A.niMassSolar);
  let k = 0;
  while (k < SN1987A_CURVE.length - 2 && d >= SN1987A_CURVE[k + 1][0]) k++;
  const [d0, l0] = SN1987A_CURVE[k];
  const [d1, l1] = SN1987A_CURVE[k + 1];
  return l0 * Math.pow(l1 / l0, (d - d0) / (d1 - d0));
}

// ───────────────────────────── 星周リングの遅延点灯 ─────────────────────────────

/**
 * 半径 radiusLy・軸方向のずれ axialOffsetLy のリングの方位角 φ の点が、直接の閃光より遅れて光る時間 [s]。
 * 閃光（紫外線）で電離したガスがすぐ光り始めるとする [APPROXIMATION]。
 */
export function ringPointDelaySec(radiusLy: number, axialOffsetLy: number, azimuthRad: number, inclinationRad: number): number {
  const r = Math.hypot(radiusLy, axialOffsetLy);
  if (r === 0) return 0;
  const cosTheta =
    (radiusLy * Math.cos(azimuthRad) * Math.sin(inclinationRad) + axialOffsetLy * Math.cos(inclinationRad)) / r;
  return lightEchoRingDelay(r * LIGHT_YEAR_M, cosTheta, LIGHT_SPEED);
}

/** 内側の赤道リングの遅延の最小・最大 [s] */
export function innerRingDelayRangeSec(): { min: number; max: number } {
  const i = (SN1987A.ringInclinationDeg * Math.PI) / 180;
  return {
    min: ringPointDelaySec(SN1987A.ringRadiusLy, 0, 0, i),
    max: ringPointDelaySec(SN1987A.ringRadiusLy, 0, Math.PI, i),
  };
}

/** 閃光から tSinceFlash [s] 後に光って見えている内側リングの割合（0〜1） */
export function innerRingLitFraction(tSinceFlashSec: number): number {
  const i = (SN1987A.ringInclinationDeg * Math.PI) / 180;
  const x = (1 - (tSinceFlashSec * LIGHT_SPEED) / (SN1987A.ringRadiusLy * LIGHT_YEAR_M)) / Math.sin(i);
  if (x >= 1) return 0;
  if (x <= -1) return 1;
  return Math.acos(x) / Math.PI;
}

// ───────────────────────────── Ia 型 [ESTABLISHED] ─────────────────────────────

export const TYPE_IA = {
  /** 中心で炭素の熱核暴走が始まる質量（限界より少し下） */
  ignitionMassSolar: 1.38,
  chandrasekharMassSolar: 1.44,
  niMassSolar: 0.6,
  energyJ: 1.5e44,
  /** 爆発から極大まで [日]（代表値） */
  peakDays: 18,
  /** 星全体が吹き飛び、中性子星も BH も残らない */
  remnantMassSolar: 0,
  /** 表示を始めるときの白色矮星の質量（代表値） */
  startMassSolar: 1.0,
} as const;

/** 降着を見せる表示上の長さ [s]。実際の降着は百万年以上かかる [ILLUSTRATIVE] */
export const IA_ACCRETION_DISPLAY_S = 6;

/** 白色矮星の質量 [M☉]。t < 0 は降着中（表示時間）、t ≥ 0 は爆発して何も残らない */
export function typeIaWhiteDwarfMassSolar(tSec: number): number {
  if (tSec >= 0) return TYPE_IA.remnantMassSolar;
  const f = Math.min(1, Math.max(0, 1 + tSec / IA_ACCRETION_DISPLAY_S));
  return TYPE_IA.startMassSolar + f * (TYPE_IA.ignitionMassSolar - TYPE_IA.startMassSolar);
}

/** Nauenberg (1972)：R ≈ 0.0112 R☉ √((M_Ch/M)^(2/3) − (M/M_Ch)^(2/3)) */
export function whiteDwarfRadiusSolar(massSolar: number): number {
  const x = massSolar / TYPE_IA.chandrasekharMassSolar;
  if (!(x > 0) || x >= 1) return 0;
  return 0.0112 * Math.sqrt(Math.pow(x, -2 / 3) - Math.pow(x, 2 / 3));
}

/** ガンマ線が漏れ始める目安の時間 [日]（代表値） */
const IA_TRAPPING_DAYS = 40;
const iaTrapping = (d: number) => -Math.expm1(-((IA_TRAPPING_DAYS / d) ** 2));

/**
 * Ia 型の全放射光度 [W] [APPROXIMATION]。
 * 極大までは滑らかに立ち上がり、極大の値はその時の放射性加熱率（Arnett の法則）。
 * 以後は加熱率に、ガンマ線の漏れを表す係数を掛ける。極大は約 10³⁶ W（= 10⁴³ erg/s）。
 */
export function typeIaLuminosityW(tSec: number): number {
  const d = tSec / DAY_S;
  if (!(d > 0)) return 0;
  const tp = TYPE_IA.peakDays;
  if (d <= tp) {
    const x = d / tp;
    return radioactiveLuminosityW(tp, TYPE_IA.niMassSolar) * x * x * Math.exp(2 * (1 - x));
  }
  return (radioactiveLuminosityW(d, TYPE_IA.niMassSolar) * iaTrapping(d)) / iaTrapping(tp);
}

// ───────────────────────────── 自動時間スケール ─────────────────────────────

export type SupernovaViewId = 'sn1987a' | 'type_ia' | 'light_echo';

export interface SupernovaPhase {
  id: string;
  /** この段階が始まる時刻 [s] */
  start: number;
  /** 画面の 1 秒あたりに進む時間 [s] */
  scale: number;
}

export const SUPERNOVA_PHASES: Record<SupernovaViewId, readonly SupernovaPhase[]> = {
  sn1987a: [
    { id: 'progenitor', start: -Infinity, scale: 1 },
    { id: 'neutrino', start: 0, scale: 1 },
    { id: 'shock', start: 15, scale: 1800 },
    { id: 'breakout', start: SHOCK_BREAKOUT_S, scale: 1800 },
    { id: 'expansion', start: SHOCK_BREAKOUT_S + 3 * 3600, scale: 2 * DAY_S },
    { id: 'ring', start: 20 * DAY_S, scale: 20 * DAY_S },
    { id: 'tail', start: 450 * DAY_S, scale: 60 * DAY_S },
  ],
  type_ia: [
    { id: 'accretion', start: -Infinity, scale: 1 },
    { id: 'detonation', start: 0, scale: 1 },
    { id: 'debris', start: 3, scale: 600 },
    { id: 'heating', start: 3600, scale: 0.25 * DAY_S },
    { id: 'peak', start: DAY_S, scale: 4 * DAY_S },
    { id: 'decline', start: 60 * DAY_S, scale: 20 * DAY_S },
  ],
  light_echo: [
    { id: 'waiting', start: -Infinity, scale: 30 * DAY_S },
    { id: 'firstEcho', start: 0, scale: 15 * DAY_S },
    { id: 'spreading', start: 90 * DAY_S, scale: 120 * DAY_S },
  ],
};

export function supernovaPhaseIndex(view: SupernovaViewId, tSec: number): number {
  const phases = SUPERNOVA_PHASES[view];
  let k = 0;
  while (k < phases.length - 1 && tSec >= phases[k + 1].start) k++;
  return k;
}

/** 段階に応じた再生の時間倍率（画面の 1 秒あたりの秒数） */
export function recommendedSupernovaTimeScale(view: SupernovaViewId, tSec: number): number {
  return SUPERNOVA_PHASES[view][supernovaPhaseIndex(view, tSec)].scale;
}
