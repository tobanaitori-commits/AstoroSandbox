/**
 * 通過可能ワームホール（Ellis / Morris–Thorne 型の "Dneg" 計量）と、ワームホール・タイムマシン（SPEC §11 Phase 5）。
 *
 * 単位系：
 *   - 空間形状：喉の半径 ρ = 1（長さはすべて ρ 単位）、c = 1。
 *   - タイムマシン：年・光年（c = 1 ly/yr）。
 */
import { describe, expect, it } from 'vitest';
import {
  LUT_QUAD_INTERVALS,
  WORMHOLE_LUT_HALF,
  buildWormholeLut,
  criticalPsi,
  ellipticK,
  lutIndexToPsi,
  psiToLutPosition,
  traceWormholeRayRK4,
  wormholeDeflection,
  wormholeHamiltonian,
  wormholeRadius,
  wormholeRadiusCurvature,
  wormholeRadiusSlope,
  wormholeStress,
  wormholeStressSI,
  wormholeNecMinimumSI,
  wormholeTurningPoint,
  type WormholeGeometry,
} from '../src/physics/wormhole';
import {
  chronologyHorizonYears,
  lightArrivalAtMouthB,
  loopTimeGain,
  lorentzFactor,
  mouthBEventAtProperTime,
  mouthBPosition,
  mouthBProperTime,
  mouthClockLag,
  timeMachineForms,
  totalClockLag,
  type TimeMachineParams,
} from '../src/physics/wormholeTimeMachine';

const ELLIS: WormholeGeometry = { shape: 'ellis', a: 0, M: 0 };
const DNEG: WormholeGeometry = { shape: 'dneg', a: 1, M: 0.3 };
const DNEG_SHORT: WormholeGeometry = { shape: 'dneg', a: 0, M: 0.5 };

/** 遠方カメラ（|ℓ| = s）から衝突係数 b の光線を出す角度 ψ（喉方向から測る） */
function psiForImpact(s: number, b: number, g: WormholeGeometry): number {
  return Math.asin(b / wormholeRadius(s, g));
}

describe('wormhole geometry r(ℓ)', () => {
  it('Ellis: r = √(ρ² + ℓ²)', () => {
    expect(wormholeRadius(0, ELLIS)).toBeCloseTo(1, 12);
    expect(wormholeRadius(3, ELLIS)).toBeCloseTo(Math.sqrt(10), 12);
    expect(wormholeRadius(-3, ELLIS)).toBeCloseTo(Math.sqrt(10), 12);
  });

  it('Dneg: cylinder r = ρ for |ℓ| ≤ a, continuous with zero slope at |ℓ| = a, asymptotic slope → 1', () => {
    expect(wormholeRadius(0, DNEG)).toBe(1);
    expect(wormholeRadius(0.7, DNEG)).toBe(1);
    expect(wormholeRadius(1 + 1e-9, DNEG)).toBeCloseTo(1, 8);
    expect(wormholeRadiusSlope(1 + 1e-9, DNEG)).toBeCloseTo(0, 6);
    expect(wormholeRadiusSlope(1e6, DNEG)).toBeGreaterThan(0.999);
    expect(wormholeRadius(-5, DNEG)).toBe(wormholeRadius(5, DNEG));
    expect(wormholeRadiusSlope(-5, DNEG)).toBe(-wormholeRadiusSlope(5, DNEG));
  });

  it('Dneg: M → 0 gives the cone r = ρ + |ℓ| − a', () => {
    const cone: WormholeGeometry = { shape: 'dneg', a: 0.5, M: 1e-6 };
    expect(wormholeRadius(4.5, cone)).toBeCloseTo(1 + 4, 4);
  });

  it('slope dr/dℓ matches a finite difference', () => {
    for (const g of [ELLIS, DNEG, DNEG_SHORT]) {
      for (const l of [-7, -1.4, 0.3, 1.6, 12]) {
        const h = 1e-5;
        const fd = (wormholeRadius(l + h, g) - wormholeRadius(l - h, g)) / (2 * h);
        expect(wormholeRadiusSlope(l, g)).toBeCloseTo(fd, 6);
      }
    }
  });

  it('turning point solves r(s_t) = b (none for b ≤ ρ)', () => {
    expect(wormholeTurningPoint(0.8, ELLIS)).toBeNull();
    expect(wormholeTurningPoint(2, ELLIS)).toBeCloseTo(Math.sqrt(3), 10);
    const st = wormholeTurningPoint(1.7, DNEG)!;
    expect(wormholeRadius(st, DNEG)).toBeCloseTo(1.7, 10);
  });
});

describe('stress–energy required by the Einstein equations (exotic matter)', () => {
  it('Ellis: T = (1/8π) diag(−1, −1, 1, 1)/r⁴ ⇒ the null energy condition ρ + p_ℓ ≥ 0 is violated everywhere', () => {
    for (const l of [0, 0.7, 3]) {
      const r = wormholeRadius(l, ELLIS);
      const st = wormholeStress(l, ELLIS);
      expect(st.energyDensity).toBeCloseTo(-1 / r ** 4, 12);
      expect(st.radialPressure).toBeCloseTo(-1 / r ** 4, 12);
      expect(st.tangentialPressure).toBeCloseTo(1 / r ** 4, 12);
      expect(st.energyDensity + st.radialPressure).toBeLessThan(0);
    }
    expect(wormholeRadiusCurvature(0, ELLIS)).toBeCloseTo(1, 12);
  });

  it('Dneg: inside the cylinder ρ + p_ℓ = 0; the flaring region (r″ > 0) violates it', () => {
    const cyl = wormholeStress(0.5, DNEG);
    expect(cyl.energyDensity + cyl.radialPressure).toBeCloseTo(0, 12);
    const flare = wormholeStress(1.3, DNEG);
    expect(wormholeRadiusCurvature(1.3, DNEG)).toBeGreaterThan(0);
    expect(flare.energyDensity + flare.radialPressure).toBeLessThan(0);
  });

  it('the strongest violation: Ellis at the throat, Dneg just outside the cylinder edge', () => {
    const e = wormholeNecMinimumSI(ELLIS, 1000);
    expect(e.ell).toBe(0);
    expect(e.valueJm3 / (2 * -4.815e36)).toBeCloseTo(1, 2);
    const d = wormholeNecMinimumSI(DNEG, 1000);
    expect(d.ell).toBeCloseTo(DNEG.a, 6);
    expect(d.valueJm3).toBeLessThan(0);
  });

  it('SI scale: c⁴/(8πG ρ²) ≈ 4.8 × 10³⁶ J/m³ for a 1 km throat', () => {
    const si = wormholeStressSI(0, ELLIS, 1000);
    expect(si.energyDensityJm3 / -4.815e36).toBeCloseTo(1, 2);
    expect(si.radialPressurePa).toBeCloseTo(si.energyDensityJm3, -30);
  });
});

describe('complete elliptic integral K(k)', () => {
  it('reference values', () => {
    expect(ellipticK(0)).toBeCloseTo(Math.PI / 2, 14);
    expect(ellipticK(Math.SQRT1_2)).toBeCloseTo(1.8540746773013719, 12);
    expect(ellipticK(0.9)).toBeCloseTo(2.2805491384227703, 12);
  });
});

describe('null geodesics through the wormhole', () => {
  it('Ellis, camera at infinity: through-going sweep 2bK(b), reflected sweep 2K(1/b)', () => {
    const s = 1e6;
    for (const b of [0.3, 0.7, 0.95]) {
      const r = wormholeDeflection(s, psiForImpact(s, b, ELLIS), ELLIS);
      expect(r.crosses).toBe(true);
      expect(r.phi).toBeCloseTo(2 * b * ellipticK(b), 4);
    }
    for (const b of [1.05, 1.5, 4]) {
      const r = wormholeDeflection(s, psiForImpact(s, b, ELLIS), ELLIS);
      expect(r.crosses).toBe(false);
      expect(r.phi).toBeCloseTo(2 * ellipticK(1 / b), 4);
    }
  });

  it('Ellis weak-field deflection ≈ π/(4b²) (ρ = 1)', () => {
    const s = 1e6;
    const b = 25;
    const r = wormholeDeflection(s, psiForImpact(s, b, ELLIS), ELLIS);
    // 有限距離のカメラ側で取りこぼす平坦な掃引 asin(b/r_cam) を足して「無限遠から無限遠」にそろえる
    const full = r.phi + Math.asin(b / wormholeRadius(s, ELLIS));
    expect((full - Math.PI) / (Math.PI / (4 * b * b))).toBeCloseTo(1, 2);
  });

  it('quadrature agrees with RK4 integration of the geodesic equations', () => {
    const cases: [number, number, WormholeGeometry][] = [
      [6, 0.05, ELLIS],
      [6, 0.15, ELLIS],
      [6, 0.4, ELLIS],
      [6, 1.2, ELLIS],
      [6, 2.6, ELLIS],
      [2, 0.6, ELLIS],
      [0, 0.8, ELLIS],
      [0, 2.2, ELLIS],
      [5, 0.12, DNEG],
      [5, 0.35, DNEG],
      [0.5, 1.1, DNEG],
      [0.5, 2.4, DNEG],
      [8, 0.1, DNEG_SHORT],
      [8, 0.3, DNEG_SHORT],
    ];
    for (const [s, psi, g] of cases) {
      const q = wormholeDeflection(s, psi, g);
      const ode = traceWormholeRayRK4(s, psi, g);
      expect(ode.crosses).toBe(q.crosses);
      expect(Math.abs(ode.phi - q.phi)).toBeLessThan(2e-3);
    }
  });

  it('RK4 keeps the null condition p_ℓ² + b²/r² = 1', () => {
    const ode = traceWormholeRayRK4(4, 0.3, ELLIS);
    expect(Math.abs(ode.maxNullError)).toBeLessThan(1e-6);
    expect(wormholeHamiltonian([0, 0, 0.6], 0.8, ELLIS)).toBeCloseTo(1, 12);
  });

  it('critical angle ψ_c = asin(ρ / r_cam): inside crosses, outside reflects, sweep grows toward ψ_c', () => {
    const s = 5;
    const pc = criticalPsi(s, ELLIS);
    expect(pc).toBeCloseTo(Math.asin(1 / Math.sqrt(26)), 12);
    expect(criticalPsi(0, ELLIS)).toBeCloseTo(Math.PI / 2, 12);
    expect(criticalPsi(0.5, DNEG)).toBeCloseTo(Math.PI / 2, 12);
    const inside = [0.5, 0.9, 0.99].map((f) => wormholeDeflection(s, f * pc, ELLIS));
    const outside = [1.5, 1.1, 1.01].map((f) => wormholeDeflection(s, f * pc, ELLIS));
    for (const r of inside) expect(r.crosses).toBe(true);
    for (const r of outside) expect(r.crosses).toBe(false);
    expect(inside[1].phi).toBeGreaterThan(inside[0].phi);
    expect(inside[2].phi).toBeGreaterThan(inside[1].phi);
    expect(outside[1].phi).toBeGreaterThan(outside[0].phi);
    expect(outside[2].phi).toBeGreaterThan(outside[1].phi);
  });

  it('outward rays (ψ > π/2) stay on this side with a sweep close to the flat value π − ψ; Dneg lensing grows with M', () => {
    const r = wormholeDeflection(3, 2.5, ELLIS);
    expect(r.crosses).toBe(false);
    expect(r.phi).toBeGreaterThan(0);
    expect(r.phi).toBeLessThan(Math.PI - 2.5 + 0.2);
    const s = 1e5;
    const b = 6;
    const weak = wormholeDeflection(s, psiForImpact(s, b, { shape: 'dneg', a: 0, M: 0.1 }), { shape: 'dneg', a: 0, M: 0.1 });
    const strong = wormholeDeflection(s, psiForImpact(s, b, { shape: 'dneg', a: 0, M: 0.8 }), { shape: 'dneg', a: 0, M: 0.8 });
    expect(strong.phi).toBeGreaterThan(weak.phi);
  });
});

describe('lookup table for the shader', () => {
  it('index ↔ ψ mapping is consistent and clusters at ψ_c', () => {
    const pc = 0.4;
    const n = WORMHOLE_LUT_HALF;
    for (const i of [0, 1, 17, n - 1, n, n + 3, 2 * n - 1]) {
      const psi = lutIndexToPsi(i, n, pc);
      expect(psiToLutPosition(psi, n, pc)).toBeCloseTo(i, 6);
    }
    expect(lutIndexToPsi(n - 1, n, pc)).toBeLessThan(pc);
    expect(lutIndexToPsi(n, n, pc)).toBeGreaterThan(pc);
    // ψ_c の両側は最も細かい刻み
    const dNear = lutIndexToPsi(n, n, pc) - lutIndexToPsi(n - 1, n, pc);
    const dFar = lutIndexToPsi(1, n, pc) - lutIndexToPsi(0, n, pc);
    expect(dNear).toBeLessThan(dFar / 50);
  });

  it('table entries equal the quadrature at each texel ψ, crossing flag only in the inner half', () => {
    const s = 7;
    const n = 64;
    const lut = buildWormholeLut(s, DNEG, n);
    expect(lut.psiCrit).toBeCloseTo(criticalPsi(s, DNEG), 12);
    expect(lut.data.length).toBe(2 * n * 4);
    for (const i of [0, 20, n - 1, n, n + 30, 2 * n - 1]) {
      const psi = lutIndexToPsi(i, n, lut.psiCrit);
      const ref = wormholeDeflection(s, psi, DNEG, LUT_QUAD_INTERVALS);
      expect(lut.data[4 * i]).toBeCloseTo(ref.phi, 4);
      // 少ない区間数（LUT 用）でも参照値（既定の区間数）との差は 10⁻³ rad 未満
      expect(Math.abs(ref.phi - wormholeDeflection(s, psi, DNEG).phi)).toBeLessThan(1e-3);
      expect(lut.data[4 * i + 1]).toBe(i < n ? 1 : 0);
    }
  });
});

describe('wormhole time machine (Morris–Thorne–Yurtsever 1988)', () => {
  const P: TimeMachineParams = { beta: 0.8, tripYears: 10, separationLy: 1 };

  it('special-relativistic clock lag Δτ = T(1 − 1/γ)', () => {
    expect(lorentzFactor(0.8)).toBeCloseTo(5 / 3, 12);
    expect(totalClockLag(P)).toBeCloseTo(4, 12);
    expect(mouthClockLag(P, -1)).toBe(0);
    expect(mouthClockLag(P, 5)).toBeCloseTo(2, 12);
    expect(mouthClockLag(P, 10)).toBeCloseTo(4, 12);
    expect(mouthClockLag(P, 30)).toBeCloseTo(4, 12);
    expect(mouthBProperTime(P, 7)).toBeCloseTo(7 * 0.6, 12);
  });

  it('mouth B goes out and back at speed β', () => {
    expect(mouthBPosition(P, 0)).toBe(1);
    expect(mouthBPosition(P, 5)).toBeCloseTo(5, 12);
    expect(mouthBPosition(P, 7.5)).toBeCloseTo(3, 12);
    expect(mouthBPosition(P, 12)).toBe(1);
  });

  it('light from mouth A reaches mouth B (analytic on each leg)', () => {
    expect(lightArrivalAtMouthB(P, -3)).toBeCloseTo(-2, 12);
    expect(lightArrivalAtMouthB(P, 0)).toBeCloseTo(1 / 0.2, 12);
    expect(lightArrivalAtMouthB(P, 4.5)).toBeCloseTo((4.5 + 1 + 8) / 1.8, 12);
    expect(lightArrivalAtMouthB(P, 20)).toBeCloseTo(21, 12);
  });

  it('chronology horizon at t = (D + βT)/(γ(1 + β) − 1) on the return leg', () => {
    const tH = chronologyHorizonYears(P)!;
    expect(tH).toBeCloseTo(4.5, 6);
    expect(loopTimeGain(P, tH)).toBeCloseTo(0, 6);
    expect(loopTimeGain(P, tH - 0.5)).toBeLessThan(0);
    expect(loopTimeGain(P, tH + 0.5)).toBeGreaterThan(0);
    expect(loopTimeGain(P, 50)).toBeCloseTo(totalClockLag(P) - P.separationLy, 12);
    expect(timeMachineForms(P)).toBe(true);
  });

  it('no time machine when the lag never exceeds the light travel time', () => {
    const slow: TimeMachineParams = { beta: 0.5, tripYears: 2, separationLy: 1 };
    expect(totalClockLag(slow)).toBeLessThan(1);
    expect(timeMachineForms(slow)).toBe(false);
    expect(chronologyHorizonYears(slow)).toBeNull();
  });

  it('through-the-throat identification: B event with proper time τ', () => {
    for (const tau of [-2, 0, 1.5, 3, 5.9, 8]) {
      const e = mouthBEventAtProperTime(P, tau);
      expect(mouthBProperTime(P, e.t)).toBeCloseTo(tau, 10);
      expect(e.x).toBeCloseTo(mouthBPosition(P, e.t), 12);
    }
  });
});
