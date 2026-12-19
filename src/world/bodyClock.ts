/**
 * サンドボックスの任意の天体に懐中時計を置いたときの時計の進み（three.js 非依存）。
 *
 * 単位系：太陽単位（M☉, R☉, R_s = 2GM/c²）、カーは Kerr–Schild 座標 r_g = R_s / 2（M = 1）。
 * 出典：
 *   - 静的時空の固有時間の進み dτ/dt = √(1 − R_s/r)：MTW §25.5
 *   - カー時空（χ > 0）赤道面の ZAMO 観測者：Bardeen, Press & Teukolsky, ApJ 178, 347 (1972)
 *   - 外部の天体の重力・公転運動は 1PN の弱場近似（extRateMinus1）として積で合成する [APPROXIMATION]。
 */
import { horizonRadius, kerrZamoTetrad } from '../physics/kerr';
import { KERR_UNCOMPUTED_BELOW } from '../render/sandbox/exactRouting';
import type { BodySpec } from './bodies';
import { schwarzschildRadius } from './units';

export const DEFAULT_BH_WATCH_RADIUS_RS = 2;
export const BH_WATCH_RADIUS_PRESETS = [1.05, 1.5, 3, 10] as const;

export interface BodyClockResult {
  /** dτ/dT */
  rate: number;
  /** dτ/dT − 1（弱重力場でも桁落ちしない） */
  rateMinus1: number;
  /** 対象からの距離 [R_s]（BH・中性子星のみ有限、他は NaN） */
  radiusRs: number;
  /** 指定可能な最小半径 [R_s] */
  minRadiusRs: number;
  /** 光で見える遠方時計の進み比（非回転 BH・中性子星の静止時計 = 1/rate、他は NaN） */
  seenDistantRate: number;
  mode: 'bodyBh' | 'bodySurface' | 'bodyProbe';
}

/** ブラックホールの懐中時計で指定できる最小半径 [R_s] */
export function bhMinWatchRadiusRs(spin: number): number {
  return spin > 0 ? (KERR_UNCOMPUTED_BELOW * horizonRadius(spin)) / 2 : 1.01;
}

/**
 * 天体の地表（BH は指定半径 r_s の静止／ZAMO、探査機は軌道上）に置いた懐中時計の進み。
 * extRateMinus1 は World.clockRateMinus1(id)（他天体の重力ポテンシャル −U/c² と公転速度 −v²/(2c²)）。
 */
export function bodySurfaceClockRate(
  spec: Pick<BodySpec, 'class'> & { spin?: number },
  mass: number,
  radius: number,
  extRateMinus1: number,
  bhRadiusRs = DEFAULT_BH_WATCH_RADIUS_RS,
): BodyClockResult {
  const ext = Number.isFinite(extRateMinus1) ? extRateMinus1 : 0;

  if (spec.class === 'black_hole') {
    const chi = spec.spin ?? 0;
    const minRadiusRs = bhMinWatchRadiusRs(chi);
    const r = Math.max(minRadiusRs, Number.isFinite(bhRadiusRs) ? bhRadiusRs : DEFAULT_BH_WATCH_RADIUS_RS);
    let selfRate: number;
    let selfRateMinus1: number;
    let seenDistantRate = Number.NaN;
    if (chi > 0) {
      selfRate = 1 / kerrZamoTetrad([2 * r, 0, 0], chi).u[0];
      selfRateMinus1 = selfRate - 1;
    } else {
      selfRate = Math.sqrt(1 - 1 / r);
      selfRateMinus1 = -1 / (r * (1 + selfRate));
      seenDistantRate = selfRate > 0 ? 1 / selfRate : Number.NaN;
    }
    const rateMinus1 = selfRateMinus1 + ext + selfRateMinus1 * ext;
    return {
      rate: 1 + rateMinus1,
      rateMinus1,
      radiusRs: r,
      minRadiusRs,
      seenDistantRate,
      mode: 'bodyBh',
    };
  }

  if (spec.class === 'probe') {
    return {
      rate: 1 + ext,
      rateMinus1: ext,
      radiusRs: Number.NaN,
      minRadiusRs: 0,
      seenDistantRate: Number.NaN,
      mode: 'bodyProbe',
    };
  }

  const rs = schwarzschildRadius(mass);
  const u = radius > 0 ? Math.min(0.999999, Math.max(0, rs / radius)) : 0;
  const selfRate = Math.sqrt(1 - u);
  const selfRateMinus1 = -u / (1 + selfRate);
  const rateMinus1 = selfRateMinus1 + ext + selfRateMinus1 * ext;
  const rate = 1 + rateMinus1;
  const isNs = spec.class === 'neutron_star';
  return {
    rate,
    rateMinus1,
    radiusRs: isNs && rs > 0 ? radius / rs : Number.NaN,
    minRadiusRs: 0,
    seenDistantRate: isNs && rate > 0 ? 1 / rate : Number.NaN,
    mode: 'bodySurface',
  };
}
