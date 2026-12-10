/**
 * 小惑星の大気突入を地表から見る（大火球・空中爆発、ADR 0039）。three.js 非依存。
 *
 * 軌跡と単位時間あたりのエネルギー解放は src/physics/cometImpact.ts の simulateEntry（抵抗・アブレーション・パンケーキ破砕）。
 * 光の強さ P = τ · dE/dt、発光効率 τ = 0.12 E^0.115（E は全エネルギー [kt]、Brown et al. 2002, Nature 420, 294 の経験式）[APPROXIMATION]。
 * 見かけの等級は放射照度 P / (4π d²) を太陽（1361 W/m²・−26.74 等）と比べる（光のスペクトルの違いは無視）[APPROXIMATION]。
 *
 * 座標：観測者の地点の東・北・上（km）。火球の地表の点（いちばん明るくなる所の真下）は観測者から方位 azimuthDeg・距離 distanceKm、
 * 火球は方位 headingDeg の向きへ飛ぶ。高さは地表の曲率で下がる分（x² + y²）/(2R) を引く。
 */
import { KT_TNT_J, simulateEntry, type EntryParams, type EntrySample, type EntryTrajectory } from './cometImpact';

export const SUN_IRRADIANCE_W_M2 = 1361;
export const SUN_MAG = -26.74;

/** 火球の場面（シーンの impact）：時刻 t0S [s] に高さ 100 km へ入る */
export interface ImpactScenario {
  /** 立つ天体（この天体の地表の観測者から見る） */
  body: number;
  t0S: number;
  azimuthDeg: number;
  distanceKm: number;
  headingDeg: number;
  diameterM: number;
  speedKmS: number;
  entryAngleDeg: number;
  densityKgM3: number;
  strengthPa: number;
}

/** 発光効率（Brown et al. 2002）：τ = 0.12 E^0.115、E [kt] */
export function luminousEfficiency(energyKt: number): number {
  return Math.min(0.5, 0.12 * Math.max(energyKt, 1e-6) ** 0.115);
}

/** 光の強さ P [W] の点の、距離 dKm から見た等級 */
export function fireballMagnitude(powerW: number, dKm: number): number {
  const d = dKm * 1000;
  const E = powerW / (4 * Math.PI * d * d);
  return SUN_MAG - 2.5 * Math.log10(Math.max(E, 1e-30) / SUN_IRRADIANCE_W_M2);
}

export interface FireballPoint {
  /** 観測者の地点の東・北・上 [km] */
  pos: [number, number, number];
  /** 光の強さ [W] */
  powerW: number;
  sample: EntrySample;
}

export class Fireball {
  readonly trajectory: EntryTrajectory;
  readonly tau: number;
  private readonly peakDownrange: number;

  constructor(
    readonly scenario: ImpactScenario,
    readonly planetRadiusKm: number,
  ) {
    const p: Partial<EntryParams> = {
      diameterM: scenario.diameterM,
      speedKmS: scenario.speedKmS,
      entryAngleDeg: scenario.entryAngleDeg,
      densityKgM3: scenario.densityKgM3,
      tensileStrengthPa: scenario.strengthPa,
    };
    this.trajectory = simulateEntry(p);
    this.tau = luminousEfficiency(this.trajectory.initialEnergyKt);
    const peak = this.trajectory.samples.reduce((a, b) => (b.powerKtS > a.powerKtS ? b : a), this.trajectory.samples[0]);
    this.peakDownrange = peak.downrangeKm;
  }

  /** 突入からの時刻 t [s] の点（積分の前後は null） */
  at(t: number): FireballPoint | null {
    const s = this.trajectory.samples;
    if (s.length < 2 || t < s[0].t || t > s[s.length - 1].t) return null;
    let lo = 0;
    let hi = s.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (s[m].t <= t) lo = m;
      else hi = m;
    }
    const a = s[lo];
    const b = s[hi];
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    const mix = (x: number, y: number) => x + (y - x) * f;
    const sample: EntrySample = {
      ...a,
      t,
      altitudeKm: mix(a.altitudeKm, b.altitudeKm),
      downrangeKm: mix(a.downrangeKm, b.downrangeKm),
      powerKtS: mix(a.powerKtS, b.powerKtS),
      speedKmS: mix(a.speedKmS, b.speedKmS),
    };
    return { pos: this.localPos(sample.downrangeKm, sample.altitudeKm), powerW: this.tau * sample.powerKtS * KT_TNT_J, sample };
  }

  /** 進行距離 downrange [km]・高さ [km] → 観測者の地点の東・北・上 [km] */
  localPos(downrangeKm: number, altitudeKm: number): [number, number, number] {
    const az = (this.scenario.azimuthDeg * Math.PI) / 180;
    const hd = (this.scenario.headingDeg * Math.PI) / 180;
    const gx = this.scenario.distanceKm * Math.sin(az);
    const gy = this.scenario.distanceKm * Math.cos(az);
    const s = downrangeKm - this.peakDownrange;
    const x = gx + s * Math.sin(hd);
    const y = gy + s * Math.cos(hd);
    return [x, y, altitudeKm - (x * x + y * y) / (2 * this.planetRadiusKm)];
  }

  /** 終わり（積分の最後）の時刻 [s] */
  get endTime(): number {
    const s = this.trajectory.samples;
    return s[s.length - 1].t;
  }
}
