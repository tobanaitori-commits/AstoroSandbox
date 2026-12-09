/**
 * 彗星の尾・SL9 潮汐分裂・チェリャビンスク大気突入の物理検証（Phase 3 / Milestone 3A, SPEC §11・§15 ルール 2）。
 */
import { describe, expect, it } from 'vitest';
import {
  AU_KM,
  CHELYABINSK,
  JUPITER,
  KT_TNT_J,
  SL9,
  SUN_MU_AU3_DAY2,
  atmosphereDensity,
  cometActivity,
  cometStateAtDistance,
  dustSyndyneOffset,
  fluidRocheLimit,
  ionTailDirection,
  parabolicState,
  recommendedImpactTimeScale,
  sampleEntry,
  simulateEntry,
  sl9BreakupTimeSec,
  sl9FragmentPosition,
  sl9ParentState,
  sl9Breaks,
  tidalStressPa,
} from '../src/physics/cometImpact';

type V3 = readonly [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): [number, number, number] => [a[0] / len(a), a[1] / len(a), a[2] / len(a)];
/** 速度の太陽方向に垂直な成分（公転の進行方向） */
const transverse = (r: V3, v: V3) => {
  const rh = unit(r);
  const vr = dot(v, rh);
  return unit([v[0] - vr * rh[0], v[1] - vr * rh[1], v[2] - vr * rh[2]]);
};

describe('comet tails (radiation pressure β = F_rad / F_grav)', () => {
  const distances = [0.5, 1, 2];

  it('parabolic comet state: distance and vis-viva speed v² = 2μ/r', () => {
    for (const r of distances) {
      const s = cometStateAtDistance(r);
      expect(len(s.position)).toBeCloseTo(r, 10);
      expect(dot(s.velocity, s.velocity)).toBeCloseTo((2 * SUN_MU_AU3_DAY2) / r, 12);
    }
  });

  it('ion tail points exactly anti-sunward (+r̂)', () => {
    for (const r of distances) {
      const s = cometStateAtDistance(r);
      expect(dot(ionTailDirection(s.position), unit(s.position))).toBeCloseTo(1, 12);
    }
  });

  it('dust syndynes lie anti-sunward and trail behind the orbital motion', () => {
    for (const r of distances) {
      const s = cometStateAtDistance(r);
      const rh = unit(s.position);
      const th = transverse(s.position, s.velocity);
      for (const beta of [0.05, 0.3, 0.8]) {
        for (const tau of [2, 10, 20]) {
          const d = dustSyndyneOffset(s, beta, tau);
          expect(dot(d, rh), `r=${r} β=${beta} τ=${tau}`).toBeGreaterThan(0);
          expect(dot(d, th), `r=${r} β=${beta} τ=${tau}`).toBeLessThan(0);
        }
      }
    }
  });

  it('β = 0 grains stay with the nucleus; short-time offset → ½ β μ τ² / r²', () => {
    const s = cometStateAtDistance(1);
    expect(len(dustSyndyneOffset(s, 0, 20))).toBeLessThan(1e-9);
    const tau = 0.1;
    expect(len(dustSyndyneOffset(s, 0.4, tau)) / (0.5 * 0.4 * SUN_MU_AU3_DAY2 * tau * tau)).toBeCloseTo(1, 2);
  });

  it('the syndyne curves: the angle from anti-solar grows with grain age', () => {
    const s = cometStateAtDistance(1);
    const angle = (tau: number) => Math.acos(dot(unit(dustSyndyneOffset(s, 0.5, tau)), unit(s.position)));
    expect(angle(20)).toBeGreaterThan(angle(5));
  });

  it('activity ∝ r⁻²', () => {
    expect(cometActivity(1)).toBeCloseTo(1, 12);
    expect(cometActivity(0.5)).toBeCloseTo(4, 12);
    expect(cometActivity(2)).toBeCloseTo(0.25, 12);
  });
});

describe('SL9 tidal breakup', () => {
  const rJ = JUPITER.radiusKm * 1000;
  const stressAt = (rRj: number) => tidalStressPa(rRj * rJ, JUPITER.massKg, SL9.densityKgM3, SL9.nucleusRadiusM);

  it('Jupiter mean density is consistent with M and R', () => {
    expect(JUPITER.massKg / ((4 / 3) * Math.PI * rJ ** 3)).toBeCloseTo(JUPITER.densityKgM3, -1);
  });

  it('fluid Roche limit r = 2.44 R_J (ρ_J/ρ_c)^(1/3) ≈ 3.38 R_J', () => {
    const r = fluidRocheLimit(1, JUPITER.densityKgM3, SL9.densityKgM3);
    expect(r).toBeCloseTo(3.38, 2);
    expect(SL9.perijoveRj).toBeLessThan(r);
  });

  it('tidal stress σ = G M ρ R² / r³ ≈ 61 Pa at perijove and < 1 Pa at 6 R_J', () => {
    expect(stressAt(SL9.perijoveRj)).toBeGreaterThan(55);
    expect(stressAt(SL9.perijoveRj)).toBeLessThan(67);
    expect(stressAt(6)).toBeLessThan(1);
    expect(stressAt(1.35) / stressAt(2.7)).toBeCloseTo(8, 10);
  });

  it('the default (rubble-pile) strength breaks at 1.35 R_J but not on a 6 R_J flyby', () => {
    expect(stressAt(SL9.perijoveRj)).toBeGreaterThan(SL9.tensileStrengthPa);
    expect(sl9Breaks(SL9.tensileStrengthPa, SL9.perijoveRj)).toBe(true);
    expect(sl9Breaks(SL9.tensileStrengthPa, 6)).toBe(false);
  });

  it('a 500 Pa nucleus of this size would survive (σ_max ≈ 61 Pa)', () => {
    expect(sl9Breaks(500, SL9.perijoveRj)).toBe(false);
    expect(sl9BreakupTimeSec(500)).toBeNull();
  });

  it('Barker parabola: perijove at t = 0, symmetric, energy zero', () => {
    const mu = 1.2667e17;
    const q = SL9.perijoveRj * rJ;
    expect(parabolicState(0, q, mu).r).toBeCloseTo(q, 0);
    const a = parabolicState(-5000, q, mu);
    const b = parabolicState(5000, q, mu);
    expect(a.r).toBeCloseTo(b.r, 0);
    expect(a.y).toBeCloseTo(-b.y, 0);
    const h = 1;
    const p0 = parabolicState(3000 - h, q, mu);
    const p1 = parabolicState(3000 + h, q, mu);
    const v2 = ((p1.x - p0.x) ** 2 + (p1.y - p0.y) ** 2) / (4 * h * h);
    expect(v2 / ((2 * mu) / parabolicState(3000, q, mu).r)).toBeCloseTo(1, 5);
  });

  it('breakup happens inbound, where the stress first exceeds the strength', () => {
    const t = sl9BreakupTimeSec(SL9.tensileStrengthPa)!;
    expect(t).toBeLessThan(0);
    expect(stressAt(sl9ParentState(t).r)).toBeCloseTo(SL9.tensileStrengthPa, 3);
  });

  it('21 fragments (A–W without I and O)', () => {
    expect(SL9.fragmentLabels).toHaveLength(21);
    expect(SL9.fragmentLabels[0]).toBe('A');
    expect(SL9.fragmentLabels[20]).toBe('W');
    expect(SL9.fragmentLabels).not.toContain('I');
    expect(SL9.fragmentLabels).not.toContain('O');
  });

  it('fragments coincide with the parent until breakup, then string out monotonically along the track', () => {
    const S = SL9.tensileStrengthPa;
    const tb = sl9BreakupTimeSec(S)!;
    for (let i = 0; i < 21; i++) {
      const p = sl9FragmentPosition(i, tb - 100, S);
      expect(p.x).toBeCloseTo(sl9ParentState(tb - 100).x, 10);
      expect(p.y).toBeCloseTo(sl9ParentState(tb - 100).y, 10);
    }
    let prevSpan = 0;
    for (const dt of [600, 3600, 7200, 14400]) {
      const pts = Array.from({ length: 21 }, (_, i) => sl9FragmentPosition(i, tb + dt, S));
      // A が先頭：軌道上の時刻（≒ 弧長）は A → W で単調に減る
      for (let i = 1; i < 21; i++) expect(pts[i].orbitTimeSec).toBeLessThan(pts[i - 1].orbitTimeSec);
      const span = Math.hypot(pts[0].x - pts[20].x, pts[0].y - pts[20].y);
      expect(span).toBeGreaterThan(prevSpan);
      prevSpan = span;
    }
  });

  it('fragment positions are continuous in time (including the breakup instant)', () => {
    const S = SL9.tensileStrengthPa;
    const tb = sl9BreakupTimeSec(S)!;
    for (const t of [tb - 0.5, tb, 0, 5000]) {
      for (const i of [0, 10, 20]) {
        const a = sl9FragmentPosition(i, t, S);
        const b = sl9FragmentPosition(i, t + 1, S);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-3);
      }
    }
  });
});

describe('Chelyabinsk entry (2013-02-15)', () => {
  const traj = simulateEntry();

  it('exponential atmosphere ρ₀ = 1.225 kg/m³, H = 7.6 km', () => {
    expect(atmosphereDensity(0)).toBeCloseTo(1.225, 10);
    expect(atmosphereDensity(7600)).toBeCloseTo(1.225 / Math.E, 10);
  });

  it('initial kinetic energy is 350–600 kt TNT', () => {
    const m = (CHELYABINSK.densityKgM3 * Math.PI * CHELYABINSK.diameterM ** 3) / 6;
    const kt = (0.5 * m * (CHELYABINSK.speedKmS * 1000) ** 2) / KT_TNT_J;
    expect(traj.initialEnergyKt).toBeCloseTo(kt, 6);
    expect(traj.initialEnergyKt).toBeGreaterThan(350);
    expect(traj.initialEnergyKt).toBeLessThan(600);
  });

  it('energy deposition peaks at 22–36 km (observed 29.7 km)', () => {
    expect(traj.peakAltitudeKm).toBeGreaterThan(22);
    expect(traj.peakAltitudeKm).toBeLessThan(36);
  });

  it('fragmentation starts where ρv² first reaches the strength, above the burst', () => {
    const f = traj.fragmentation!;
    expect(f.ramPressurePa).toBeGreaterThanOrEqual(CHELYABINSK.tensileStrengthPa);
    expect(f.altitudeKm).toBeGreaterThan(traj.peakAltitudeKm);
    for (const s of traj.samples) {
      if (s.t >= f.t) break;
      expect(s.ramPressurePa).toBeLessThan(CHELYABINSK.tensileStrengthPa);
    }
  });

  it('most of the energy goes into the atmosphere; all quantities stay finite and monotonic', () => {
    expect(traj.depositedKt).toBeGreaterThan(0.8 * traj.initialEnergyKt);
    expect(traj.depositedKt).toBeLessThanOrEqual(traj.initialEnergyKt * 1.02);
    let prev = traj.samples[0];
    for (const s of traj.samples) {
      for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
      expect(s.massKg).toBeLessThanOrEqual(prev.massKg);
      expect(s.energyDepositedKt).toBeGreaterThanOrEqual(prev.energyDepositedKt);
      prev = s;
    }
  });

  it('a very strong body does not fragment and penetrates deeper', () => {
    // 無傷の天体が受ける動圧は最大でも百数十 MPa なので、それを超える強度を与える
    const strong = simulateEntry({ tensileStrengthPa: 5e8 });
    expect(strong.fragmentation).toBeNull();
    expect(strong.peakAltitudeKm).toBeLessThan(traj.peakAltitudeKm);
  });

  it('extreme slider values stay finite', () => {
    for (const entryAngleDeg of [5, 80]) {
      for (const tensileStrengthPa of [2e5, 5e7]) {
        const t = simulateEntry({ entryAngleDeg, tensileStrengthPa });
        expect(t.samples.length).toBeGreaterThan(10);
        expect(Number.isFinite(t.peakAltitudeKm)).toBe(true);
        for (const v of Object.values(t.samples[t.samples.length - 1])) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('sampleEntry extrapolates the approach, interpolates, and holds the end', () => {
    const before = sampleEntry(traj, -10);
    expect(before.altitudeKm).toBeGreaterThan(150);
    expect(before.energyDepositedKt).toBe(0);
    expect(sampleEntry(traj, 0).altitudeKm).toBeCloseTo(100, 6);
    const end = traj.samples[traj.samples.length - 1];
    expect(sampleEntry(traj, 1e4).altitudeKm).toBeCloseTo(end.altitudeKm, 10);
  });
});

describe('recommendedImpactTimeScale', () => {
  const ch = (altitudeKm: number) => recommendedImpactTimeScale('chelyabinsk', { altitudeKm });

  it('Chelyabinsk: accelerated approach, real time from 80 to 15 km', () => {
    expect(ch(200)).toBeGreaterThan(ch(50));
    expect(ch(90)).toBeGreaterThan(1);
    for (const h of [80, 60, 30, 15]) expect(ch(h)).toBeCloseTo(1, 10);
  });

  it('is positive and continuous', () => {
    let prev = ch(0);
    for (let h = 0.1; h <= 300; h += 0.1) {
      const s = ch(h);
      expect(s).toBeGreaterThan(0);
      expect(Math.abs(Math.log(s / prev))).toBeLessThan(0.05);
      prev = s;
    }
  });

  it('SL9: hours per second far away, minutes per second at perijove', () => {
    const at = (timeSec: number) => recommendedImpactTimeScale('sl9', { act: 'passage', timeSec });
    expect(at(-4 * 3600)).toBeGreaterThan(at(0));
    expect(at(0)).toBeGreaterThanOrEqual(60);
    expect(recommendedImpactTimeScale('sl9', { act: 'impact', timeSec: 3600 })).toBeGreaterThan(at(-4 * 3600));
  });

  it('1 AU constant', () => {
    expect(AU_KM).toBeCloseTo(149597870.7, 1);
  });
});
