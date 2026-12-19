import type { EngineTelemetry, TelemetryValue } from '../core/types';

/**
 * デュアル懐中時計（クロノグラフ）の純粋な計算モデル。three.js・React 非依存。
 *
 * 単位系：入力時刻・速度は SI 秒（s, s/実秒）。角度は 12 時の向きから時計回り [deg]。
 */

export type DialUnit = 'ns' | 'us' | 'ms' | 's' | 'min' | 'h' | 'd';
export type DialScaleChoice = 'auto' | 's' | 'ms' | 'us' | 'ns';
export const DIAL_SCALE_CHOICES: readonly DialScaleChoice[] = ['auto', 's', 'ms', 'us', 'ns'];

export interface DialSpec {
  /** メイン針 1 周あたりの秒数 [s] */
  revSec: number;
  /** 'metric' は 10 等分（0..900）、'clock' は 12 等分 */
  mode: 'metric' | 'clock';
  majorCount: number;
  minorPerMajor: number;
  labels: readonly string[];
  /** 6 時位置のサブダイヤルの単位名 */
  fineUnit: string;
  /** サブダイヤル 1 周あたりの秒数 [s] */
  fineRevSec: number;
  /** 補助の遅い針（分・秒など）の単位名 */
  coarseUnit: string;
  /** 補助の遅い針 1 周あたりの秒数 [s] */
  coarseRevSec: number;
  /** 時針 1 周あたりの秒数 [s]（'s' のときのみ） */
  hourRevSec?: number;
}

const YEAR_S = 365.25 * 86400;

export const DIAL_SPECS: Record<DialUnit, DialSpec> = {
  ns: {
    revSec: 1e-6,
    mode: 'metric',
    majorCount: 10,
    minorPerMajor: 5,
    labels: ['0', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
    fineUnit: 'ps',
    fineRevSec: 1e-9,
    coarseUnit: 'μs',
    coarseRevSec: 1e-3,
  },
  us: {
    revSec: 1e-3,
    mode: 'metric',
    majorCount: 10,
    minorPerMajor: 5,
    labels: ['0', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
    fineUnit: 'ns',
    fineRevSec: 1e-6,
    coarseUnit: 'ms',
    coarseRevSec: 1,
  },
  ms: {
    revSec: 1,
    mode: 'metric',
    majorCount: 10,
    minorPerMajor: 5,
    labels: ['0', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
    fineUnit: 'μs',
    fineRevSec: 1e-3,
    coarseUnit: 's',
    coarseRevSec: 60,
  },
  s: {
    revSec: 60,
    mode: 'clock',
    majorCount: 12,
    minorPerMajor: 5,
    labels: ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
    fineUnit: 'ms',
    fineRevSec: 1,
    coarseUnit: 'min',
    coarseRevSec: 3600,
    hourRevSec: 43200,
  },
  min: {
    revSec: 3600,
    mode: 'clock',
    majorCount: 12,
    minorPerMajor: 5,
    labels: ['60', '5', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'],
    fineUnit: 's',
    fineRevSec: 60,
    coarseUnit: 'h',
    coarseRevSec: 43200,
  },
  h: {
    revSec: 86400,
    mode: 'clock',
    majorCount: 12,
    minorPerMajor: 2,
    labels: ['0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22'],
    fineUnit: 'min',
    fineRevSec: 3600,
    coarseUnit: 'd',
    coarseRevSec: 30 * 86400,
  },
  d: {
    revSec: YEAR_S,
    mode: 'clock',
    majorCount: 12,
    minorPerMajor: 5,
    labels: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
    fineUnit: 'h',
    fineRevSec: 86400,
    coarseUnit: 'yr',
    coarseRevSec: 12 * YEAR_S,
  },
};

export interface ChronographAngles {
  mainDeg: number;
  coarseDeg: number;
  hourDeg: number | null;
  fineDeg: number;
}

const posMod = (x: number): number => {
  const m = x % 1;
  return m < 0 ? m + 1 : m;
};

/** 経過秒 sec に対するクロノグラフの針の角度 [deg]（[0, 360)） */
export function chronographHandAngles(sec: number, unit: DialUnit): ChronographAngles {
  if (!Number.isFinite(sec)) {
    return { mainDeg: 0, coarseDeg: 0, hourDeg: null, fineDeg: 0 };
  }
  const spec = DIAL_SPECS[unit];
  return {
    mainDeg: 360 * posMod(sec / spec.revSec),
    coarseDeg: 360 * posMod(sec / spec.coarseRevSec),
    hourDeg: spec.hourRevSec ? 360 * posMod(sec / spec.hourRevSec) : null,
    fineDeg: 360 * posMod(sec / spec.fineRevSec),
  };
}

/** 1 実秒あたりのシミュレーション秒数（一時停止中は fallbackSpanSec）から視認しやすい目盛単位を選ぶ */
export function pickAutoDialUnit(rateSecPerRealSec: number, fallbackSpanSec = 0): DialUnit {
  if (Number.isFinite(rateSecPerRealSec) && rateSecPerRealSec > 0) {
    if (rateSecPerRealSec <= 2e-6) return 'ns';
    if (rateSecPerRealSec <= 2e-3) return 'us';
    if (rateSecPerRealSec <= 2) return 'ms';
    if (rateSecPerRealSec <= 120) return 's';
    if (rateSecPerRealSec <= 7200) return 'min';
    if (rateSecPerRealSec <= 172800) return 'h';
    return 'd';
  }
  const span = Math.abs(fallbackSpanSec);
  if (span > 0) {
    if (span < 1e-5) return 'ns';
    if (span < 1e-2) return 'us';
    if (span < 10) return 'ms';
  }
  return 's';
}

/** 1 実秒あたり 4 回転を超える場合は目で追いにくいため true */
export function isDialTooFast(unit: DialUnit, rateSecPerRealSec: number): boolean {
  if (!Number.isFinite(rateSecPerRealSec)) return false;
  return Math.abs(rateSecPerRealSec) / DIAL_SPECS[unit].revSec > 4;
}

const SUGGESTED_LOG10: Record<DialUnit, number> = {
  ns: -7,
  us: -4,
  ms: -1,
  s: 0,
  min: 2,
  h: 4,
  d: 6,
};

/** 選んだ目盛単位の針が 10 秒前後の心地よい速さで回る推奨 log10(s/実秒) */
export function suggestedLog10RateForDial(unit: DialUnit): number {
  return SUGGESTED_LOG10[unit];
}

export type LagRateUnit = 's' | 'ms' | 'us' | 'ns' | 'ps' | 'fs';

const LAG_UNITS: readonly { unit: LagRateUnit; sec: number }[] = [
  { unit: 's', sec: 1 },
  { unit: 'ms', sec: 1e-3 },
  { unit: 'us', sec: 1e-6 },
  { unit: 'ns', sec: 1e-9 },
  { unit: 'ps', sec: 1e-12 },
  { unit: 'fs', sec: 1e-15 },
];

/** 弱重力場（0 < |dτ/dT − 1| < 10⁻²）向けの 1 秒あたりの遅れ */
export function formatLagPerSecond(rateMinus1: number): { value: number; unit: LagRateUnit } | null {
  if (!Number.isFinite(rateMinus1)) return null;
  const a = Math.abs(rateMinus1);
  if (!(a > 0 && a < 1e-2)) return null;
  for (const u of LAG_UNITS) {
    if (a >= u.sec) return { value: rateMinus1 / u.sec, unit: u.unit };
  }
  const last = LAG_UNITS[LAG_UNITS.length - 1];
  return { value: rateMinus1 / last.sec, unit: last.unit };
}

export type WatchTargetKind = 'infinity' | 'camera' | 'body' | 'clock';

export interface WatchSlotData {
  tauS: number;
  lagS: number;
  rate: number;
  rateMinus1: number;
  seenDistantS: number;
  seenDistantRate: number;
  mode: string;
  insideHorizon: boolean;
  radiusRs: number;
  targetKind: WatchTargetKind;
  targetId: number;
  targetIsBh: boolean;
  targetRadiusRs: number;
  targetMinRs: number;
}

export interface DualWatchData {
  coordS: number;
  localTauS: number;
  lagS: number;
  rate: number;
  rateMinus1: number;
  seenDistantS: number;
  seenDistantRate: number;
  mode: string;
  insideHorizon: boolean;
  radiusRs: number;
  strong: boolean;
  scaleS: number;
  simRateS: number;
  canChangeRate: boolean;
  targetKind: WatchTargetKind;
  targetId: number;
  targetIsBh: boolean;
  targetRadiusRs: number;
  targetMinRs: number;
  right: WatchSlotData;
}

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);
const parseKind = (raw: TelemetryValue | undefined, fallback: WatchTargetKind): WatchTargetKind =>
  raw === 'infinity' || raw === 'camera' || raw === 'body' || raw === 'clock' ? raw : fallback;

/** テレメトリからデュアル懐中時計の表示データを取り出す */
export function extractDualWatchData(tel: EngineTelemetry): DualWatchData | null {
  const s = tel.experiment.state;
  if (!s) return null;
  const coordS = num(s.watchCoordS);
  const localTauS = num(s.watchLocalTauS);
  if (!Number.isFinite(coordS) || !Number.isFinite(localTauS)) return null;
  const rate = num(s.watchRate);
  const rateMinus1 = num(s.watchRateMinus1);
  const lagS = num(s.watchLagS);
  const scaleS = num(s.watchScaleS);
  const simRateS = tel.experiment.time?.referenceSecondsPerRealSecond ?? Number.NaN;
  const targetKind = parseKind(s.watchTargetKind, 'camera');
  const rawId = num(s.watchTargetId);
  const rawRadius = num(s.watchTargetRadiusRs);
  const rawMin = num(s.watchTargetMinRs);

  const rKind = parseKind(s.watchRTargetKind, 'infinity');
  const hasRight = typeof s.watchRTargetKind === 'string';
  const rTauS = hasRight && Number.isFinite(num(s.watchRTauS)) ? num(s.watchRTauS) : coordS;
  const rLagS = hasRight && Number.isFinite(num(s.watchRLagS)) ? num(s.watchRLagS) : 0;
  const rRate = hasRight ? num(s.watchRRate) : 1;
  const rRateMinus1 = hasRight ? num(s.watchRRateMinus1) : 0;
  const rId = num(s.watchRTargetId);
  const rRadius = num(s.watchRTargetRadiusRs);
  const rMin = num(s.watchRTargetMinRs);

  return {
    coordS,
    localTauS,
    lagS: Number.isFinite(lagS) ? lagS : localTauS - coordS,
    rate,
    rateMinus1: Number.isFinite(rateMinus1) ? rateMinus1 : Number.isFinite(rate) ? rate - 1 : Number.NaN,
    seenDistantS: num(s.watchSeenDistantS),
    seenDistantRate: num(s.watchSeenDistantRate),
    mode: typeof s.watchMode === 'string' ? s.watchMode : 'static',
    insideHorizon: s.watchInsideHorizon === true,
    radiusRs: num(s.watchRadiusRs),
    strong: s.watchStrong === true,
    scaleS: Number.isFinite(scaleS) ? scaleS : Math.abs(coordS),
    simRateS: Number.isFinite(simRateS) ? simRateS : Number.NaN,
    canChangeRate: tel.experiment.time?.rateControl !== false && tel.experiment.time !== undefined,
    targetKind,
    targetId: Number.isFinite(rawId) ? rawId : -1,
    targetIsBh: s.watchTargetIsBh === true,
    targetRadiusRs: Number.isFinite(rawRadius) ? rawRadius : 0,
    targetMinRs: Number.isFinite(rawMin) && rawMin > 0 ? rawMin : 1.01,
    right: {
      tauS: rTauS,
      lagS: Number.isFinite(rLagS) ? rLagS : rTauS - coordS,
      rate: Number.isFinite(rRate) ? rRate : hasRight ? rRate : 1,
      rateMinus1: Number.isFinite(rRateMinus1) ? rRateMinus1 : Number.isFinite(rRate) ? rRate - 1 : 0,
      seenDistantS: num(s.watchSeenDistantS),
      seenDistantRate: num(s.watchSeenDistantRate),
      mode: hasRight && typeof s.watchRMode === 'string' ? s.watchRMode : 'infinity',
      insideHorizon: hasRight ? s.watchRInsideHorizon === true : false,
      radiusRs: hasRight ? num(s.watchRRadiusRs) : Number.NaN,
      targetKind: rKind,
      targetId: Number.isFinite(rId) ? rId : -1,
      targetIsBh: s.watchRTargetIsBh === true,
      targetRadiusRs: Number.isFinite(rRadius) ? rRadius : 0,
      targetMinRs: Number.isFinite(rMin) && rMin > 0 ? rMin : 1.01,
    },
  };
}

/** 強い相対論的時間遅れが主役のシーンで懐中時計を自動で開くか */
export function shouldAutoShowWatch(activeId: string, tel: EngineTelemetry): boolean {
  const s = tel.experiment.state;
  if (!s) return false;
  if (activeId === 'sandbox') {
    const mode = typeof s.observerMode === 'string' ? s.observerMode : 'free';
    const clocksCount = Number(s.clocksCount) || 0;
    return mode !== 'free' || clocksCount > 0;
  }
  if (activeId === 'bh-showcase') {
    const v = s.view;
    return v === 'infall' || v === 'split' || v === 'clocks' || v === 'surface';
  }
  if (activeId === 'kerr-bh') {
    const v = s.view ?? s.mode;
    return v === 'prograde';
  }
  return false;
}
