import { describe, expect, it } from 'vitest';
import type { EngineTelemetry } from '../src/core/types';
import { kerrZamoTetrad } from '../src/physics/kerr';
import {
  createClockWorldline,
  distantClockSeenBy,
  seenDistantFromInfinity,
} from '../src/physics/schwarzschildClocks';
import { bodySurfaceClockRate } from '../src/world/bodyClock';
import { AU, C, EARTH_MASS, EARTH_RADIUS, KM, schwarzschildRadius } from '../src/world/units';
import { World } from '../src/world/world';
import {
  chronographHandAngles,
  extractDualWatchData,
  formatLagPerSecond,
  isDialTooFast,
  pickAutoDialUnit,
  shouldAutoShowWatch,
  suggestedLog10RateForDial,
} from '../src/ui/dualWatchModel';

const makeTel = (
  state: Record<string, number | string | boolean>,
  time?: Partial<NonNullable<EngineTelemetry['experiment']['time']>>,
): EngineTelemetry => ({
  fps: 60,
  frameTimeMs: 16,
  cpuTimeMs: 4,
  renderScale: 1,
  drawingBufferWidth: 1280,
  drawingBufferHeight: 720,
  quality: 'high',
  physicsHz: 60,
  publishHz: 60,
  reactHz: 12,
  experimentId: 'sandbox',
  dynamicResolution: false,
  contextLost: false,
  error: null,
  captureSupported: true,
  pathPreviewing: false,
  experiment: {
    values: {},
    badges: [],
    state,
    time: time
      ? {
          paused: false,
          mode: 'auto',
          log10Rate: 0,
          reference: 'distant',
          references: ['distant'],
          referenceSecondsPerRealSecond: 1,
          limited: false,
          referenceClockRate: 1,
          cameraClockKey: 'test',
          rewind: false,
          snapshots: [],
          rewound: false,
          ...time,
        }
      : undefined,
  },
});

describe('seenDistantFromInfinity（無限遠の時計の見え方）', () => {
  it('静止観測者 r = 2：elapsedDistant === T、freqRatio === 1 / √(1 − 1/2)', () => {
    const rate = Math.sqrt(1 - 1 / 2);
    const v = seenDistantFromInfinity(12.5, 2, 2, 1 / rate, 0);
    expect(v.elapsedDistant).toBeCloseTo(12.5, 12);
    expect(v.freqRatio).toBeCloseTo(1 / rate, 12);
  });

  it('円軌道観測者 r = 6：elapsedDistant === T、freqRatio === 1 / √(1 − 1.5/6)', () => {
    const rate = Math.sqrt(1 - 1.5 / 6);
    const v = seenDistantFromInfinity(7.25, 6, 6, 1 / rate, 0);
    expect(v.elapsedDistant).toBeCloseTo(7.25, 12);
    expect(v.freqRatio).toBeCloseTo(1 / rate, 12);
  });

  it('雨滴観測者の地平面 r = 1：u^T = 1, u^r = −1 → freqRatio === 0.5', () => {
    const v = seenDistantFromInfinity(3, 1, 5, 1, -1);
    expect(v.freqRatio).toBeCloseTo(0.5, 12);
  });

  it('静止解放落下 r₀ = 5 の地平面 r = 1：freqRatio === 1 / (2√(1 − 1/5))、かつ r_d = 10⁶ の distantClockSeenBy と一致', () => {
    const wl = createClockWorldline({ kind: 'dropFromRest', radius: 5 }, 0.12);
    const Th = wl.horizonT!;
    const ev = wl.at(Th);
    const inf = seenDistantFromInfinity(Th, ev.r, 5, ev.uT, ev.uR);
    expect(inf.freqRatio).toBeCloseTo(1 / (2 * Math.sqrt(1 - 1 / 5)), 8);

    const rd = 1e6;
    const far0 = distantClockSeenBy(wl.at(0), 0, rd);
    const farH = distantClockSeenBy(ev, Th, rd);
    expect(inf.freqRatio).toBeCloseTo(farH.freqRatio, 5);
    expect(inf.elapsedDistant).toBeCloseTo(farH.tauDistant - far0.tauDistant, 3);
  });

  it('世界線に沿った数値微分 d(elapsedDistant)/dτ が freqRatio と一致する（r = 2.5, 1.0, 0.5）', () => {
    const wl = createClockWorldline({ kind: 'dropFromRest', radius: 5 }, 0.12);
    const dT = 1e-6;
    for (const targetR of [2.5, 1.0, 0.5]) {
      // 対象半径に近い座標時 T を二分探索
      let lo = 0;
      let hi = wl.endT;
      for (let i = 0; i < 60; i++) {
        const mid = 0.5 * (lo + hi);
        if (wl.at(mid).r > targetR) lo = mid;
        else hi = mid;
      }
      const T = 0.5 * (lo + hi);
      const a = wl.at(T - dT);
      const b = wl.at(T + dT);
      const m = wl.at(T);
      const va = seenDistantFromInfinity(T - dT, a.r, 5, a.uT, a.uR);
      const vb = seenDistantFromInfinity(T + dT, b.r, 5, b.uT, b.uR);
      const vm = seenDistantFromInfinity(T, m.r, 5, m.uT, m.uR);
      const deriv = (vb.elapsedDistant - va.elapsedDistant) / (b.tau - a.tau);
      expect(deriv).toBeCloseTo(vm.freqRatio, 5);
    }
  });
});

describe('chronographHandAngles（クロノグラフ針角度）', () => {
  it('ns：250 ns → mainDeg = 90°', () => {
    const a = chronographHandAngles(250e-9, 'ns');
    expect(a.mainDeg).toBeCloseTo(90, 9);
    expect(a.hourDeg).toBeNull();
  });

  it('us：500 μs → mainDeg = 180°、fine(ns) も正規化される', () => {
    const a = chronographHandAngles(500.25e-6, 'us');
    expect(a.mainDeg).toBeCloseTo(180.09, 6);
    expect(a.fineDeg).toBeCloseTo(90, 5);
  });

  it('ms：1.25 s → mainDeg = 90°、coarseDeg = 7.5°', () => {
    const a = chronographHandAngles(1.25, 'ms');
    expect(a.mainDeg).toBeCloseTo(90, 9);
    expect(a.coarseDeg).toBeCloseTo(7.5, 9);
  });

  it('s：3 時 00 分 15 秒 → mainDeg = 90°, coarseDeg = 1.5°, hourDeg = 90.125°', () => {
    const a = chronographHandAngles(3 * 3600 + 15, 's');
    expect(a.mainDeg).toBeCloseTo(90, 9);
    expect(a.coarseDeg).toBeCloseTo(1.5, 9);
    expect(a.hourDeg).toBeCloseTo(90 + (15 / 43200) * 360, 9);
  });

  it('負の時刻・非有限値の扱い', () => {
    const neg = chronographHandAngles(-250e-9, 'ns');
    expect(neg.mainDeg).toBeCloseTo(270, 9);
    const nan = chronographHandAngles(Number.NaN, 's');
    expect(nan).toEqual({ mainDeg: 0, coarseDeg: 0, hourDeg: null, fineDeg: 0 });
  });
});

describe('dial scale helpers & telemetry extractors', () => {
  it('pickAutoDialUnit は速度（一時停止時は span）から適切な単位を選ぶ', () => {
    expect(pickAutoDialUnit(1e-6)).toBe('ns');
    expect(pickAutoDialUnit(5e-4)).toBe('us');
    expect(pickAutoDialUnit(0.5)).toBe('ms');
    expect(pickAutoDialUnit(10)).toBe('s');
    expect(pickAutoDialUnit(1000)).toBe('min');
    expect(pickAutoDialUnit(86400)).toBe('h');
    expect(pickAutoDialUnit(1e7)).toBe('d');
    expect(pickAutoDialUnit(0, 2e-6)).toBe('ns');
    expect(pickAutoDialUnit(0, 5e-3)).toBe('us');
    expect(pickAutoDialUnit(0, 2)).toBe('ms');
    expect(pickAutoDialUnit(0, 50)).toBe('s');
  });

  it('isDialTooFast & suggestedLog10RateForDial', () => {
    expect(isDialTooFast('ns', 1e-5)).toBe(true);
    expect(isDialTooFast('ns', 1e-6)).toBe(false);
    expect(suggestedLog10RateForDial('ns')).toBe(-7);
    expect(suggestedLog10RateForDial('us')).toBe(-4);
    expect(suggestedLog10RateForDial('ms')).toBe(-1);
    expect(suggestedLog10RateForDial('s')).toBe(0);
  });

  it('formatLagPerSecond（弱重力場の 1 秒あたりの遅れ）', () => {
    expect(formatLagPerSecond(0)).toBeNull();
    expect(formatLagPerSecond(-0.1)).toBeNull();
    const earth = formatLagPerSecond(-6.96e-10)!;
    expect(earth.unit).toBe('ps');
    expect(earth.value).toBeCloseTo(-696, 6);
    const sun = formatLagPerSecond(-2.12e-6)!;
    expect(sun.unit).toBe('us');
    expect(sun.value).toBeCloseTo(-2.12, 6);
  });

  it('extractDualWatchData & shouldAutoShowWatch', () => {
    const tel = makeTel(
      {
        observerMode: 'fall',
        watchCoordS: 10,
        watchLocalTauS: 9.2,
        watchLagS: -0.8,
        watchRate: 0.75,
        watchRateMinus1: -0.25,
        watchSeenDistantS: 8.5,
        watchSeenDistantRate: 0.6,
        watchMode: 'fall',
        watchInsideHorizon: false,
        watchRadiusRs: 2.2,
        watchStrong: true,
        watchScaleS: 10,
      },
      { referenceSecondsPerRealSecond: 0.002 },
    );
    const d = extractDualWatchData(tel)!;
    expect(d.coordS).toBe(10);
    expect(d.localTauS).toBe(9.2);
    expect(d.lagS).toBe(-0.8);
    expect(d.seenDistantS).toBe(8.5);
    expect(d.seenDistantRate).toBe(0.6);
    expect(d.simRateS).toBe(0.002);
    expect(shouldAutoShowWatch('sandbox', tel)).toBe(true);
    expect(shouldAutoShowWatch('sandbox', makeTel({ observerMode: 'free', clocksCount: 0 }))).toBe(false);
    expect(shouldAutoShowWatch('sandbox', makeTel({ observerMode: 'free', clocksCount: 2 }))).toBe(true);
    expect(shouldAutoShowWatch('bh-showcase', makeTel({ view: 'infall' }))).toBe(true);
    expect(shouldAutoShowWatch('bh-showcase', makeTel({ view: 'overview' }))).toBe(false);
    expect(shouldAutoShowWatch('kerr-bh', makeTel({ view: 'prograde' }))).toBe(true);
    expect(shouldAutoShowWatch('kerr-bh', makeTel({ view: 'zamo' }))).toBe(false);
  });
});

describe('bodySurfaceClockRate & World.clockRateMinus1（天体指定の時計）', () => {
  it('孤立した地球の表面：桁落ちせずに ≈ −6.96e−10', () => {
    const res = bodySurfaceClockRate({ class: 'planet' }, EARTH_MASS, EARTH_RADIUS, 0);
    expect(res.mode).toBe('bodySurface');
    expect(res.rateMinus1).toBeCloseTo(-6.96e-10, 11);
    expect(Number.isNaN(res.radiusRs)).toBe(true);
    expect(Number.isNaN(res.seenDistantRate)).toBe(true);
  });

  it('太陽を回る地球の表面（外部の 1PN 寄与 −1.48e−8 を合成）', () => {
    const res = bodySurfaceClockRate({ class: 'planet' }, EARTH_MASS, EARTH_RADIUS, -1.48e-8);
    expect(res.rateMinus1).toBeCloseTo(-1.5496e-8, 12);
    expect(res.rate).toBeCloseTo(1 - 1.5496e-8, 12);
  });

  it('太陽の表面：≈ −2.12e−6', () => {
    const res = bodySurfaceClockRate({ class: 'star' }, 1, 1, 0);
    expect(res.mode).toBe('bodySurface');
    expect(res.rateMinus1).toBeCloseTo(-2.12e-6, 7);
  });

  it('中性子星（1.4 M☉, 12 km）：√(1 − R_s/R) と seenDistantRate = 1/rate に一致', () => {
    const m = 1.4;
    const r = 12 * KM;
    const expected = Math.sqrt(1 - schwarzschildRadius(m) / r);
    const res = bodySurfaceClockRate({ class: 'neutron_star' }, m, r, 0);
    expect(res.mode).toBe('bodySurface');
    expect(res.rate).toBeCloseTo(expected, 12);
    expect(res.seenDistantRate).toBeCloseTo(1 / expected, 12);
    expect(res.radiusRs).toBeCloseTo(r / schwarzschildRadius(m), 12);
  });

  it('シュワルツシルト BH（r = 2 R_s）：rate = √0.5、seenDistantRate = √2', () => {
    const res = bodySurfaceClockRate({ class: 'black_hole', spin: 0 }, 10, schwarzschildRadius(10), 0, 2);
    expect(res.mode).toBe('bodyBh');
    expect(res.rate).toBeCloseTo(Math.SQRT1_2, 12);
    expect(res.seenDistantRate).toBeCloseTo(Math.SQRT2, 12);
    expect(res.radiusRs).toBe(2);
  });

  it('カー BH（χ = 0.998, r = 1.5 R_s）：ZAMO の 1 / u^0 と一致', () => {
    const chi = 0.998;
    const expected = 1 / kerrZamoTetrad([3, 0, 0], chi).u[0];
    const res = bodySurfaceClockRate({ class: 'black_hole', spin: chi }, 10, schwarzschildRadius(10), 0, 1.5);
    expect(res.mode).toBe('bodyBh');
    expect(res.rate).toBeCloseTo(expected, 12);
    expect(Number.isNaN(res.seenDistantRate)).toBe(true);
  });

  it('探査機（質量 0）：外部寄与のみがそのまま反映される', () => {
    const res = bodySurfaceClockRate({ class: 'probe' }, 0, 0, -1e-7);
    expect(res.mode).toBe('bodyProbe');
    expect(res.rateMinus1).toBe(-1e-7);
    expect(res.rate).toBeCloseTo(1 - 1e-7, 12);
  });

  it('World.clockRateMinus1 が桁落ちなしで 1PN の遅れを返す（太陽＋地球 1 AU 円軌道）', () => {
    const w = new World();
    w.load({
      format: 'astrosandbox-scene',
      version: 1,
      gravity: { onePN: true },
      bodies: [
        {
          spec: { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9 },
          position: [0, 0, 0],
          velocity: [0, 0, 0],
        },
        {
          spec: {
            id: 2,
            name: 'Earth',
            class: 'planet',
            mass: EARTH_MASS,
            radius: EARTH_RADIUS,
            flattening: 0,
            rotationHours: 24,
            ring: 0,
            obliquityDeg: 23.4,
            spinPhaseDeg: 0,
            poleLonDeg: 90,
          },
          position: [AU, 0, 0],
          velocity: [0, 0, Math.sqrt(1 / AU)],
        },
      ],
    });
    // 1 AU の太陽の重力 −GM/(c²·AU) と円軌道の速度 −v²/(2c²) = −1.5 GM/(c²·AU) ≈ −1.48e−8
    const expected = -1.5 / (AU * C * C);
    expect(w.clockRateMinus1(2)).toBeCloseTo(expected, 12);
    expect(w.clockRate(2)).toBeCloseTo(1 + expected, 12);
    expect(Number.isNaN(w.clockRateMinus1(999))).toBe(true);
  });

  it('extractDualWatchData parses independent right watch target and defaults right to infinity when absent', () => {
    const baseTel = makeTel({
      watchCoordS: 10,
      watchLocalTauS: 9.8,
      watchLagS: -0.2,
      watchRate: 0.98,
      watchMode: 'bodySurface',
      watchTargetKind: 'body',
      watchTargetId: 1,
    });
    const base = extractDualWatchData(baseTel)!;
    expect(base.targetKind).toBe('body');
    expect(base.right.targetKind).toBe('infinity');
    expect(base.right.rate).toBe(1);
    expect(base.right.lagS).toBe(0);

    const dualTel = makeTel({
      watchCoordS: 100,
      watchLocalTauS: 99.9,
      watchLagS: -0.1,
      watchRate: 0.999,
      watchMode: 'bodySurface',
      watchTargetKind: 'body',
      watchTargetId: 3,
      watchRTauS: 75,
      watchRLagS: -25,
      watchRRate: 0.75,
      watchRMode: 'bodyBh',
      watchRTargetKind: 'body',
      watchRTargetId: 1,
      watchRTargetIsBh: true,
      watchRTargetRadiusRs: 2.286,
      watchRTargetMinRs: 1.01,
    });
    const dual = extractDualWatchData(dualTel)!;
    expect(dual.targetKind).toBe('body');
    expect(dual.targetId).toBe(3);
    expect(dual.right.targetKind).toBe('body');
    expect(dual.right.targetId).toBe(1);
    expect(dual.right.targetIsBh).toBe(true);
    expect(dual.right.rate).toBe(0.75);
    expect(dual.right.tauS).toBe(75);
    expect(dual.right.lagS).toBe(-25);
  });
});
