import { describe, expect, it } from 'vitest';
import {
  CRITICAL_IMPACT_PARAMETER,
  PHOTON_SPHERE_RADIUS,
  circularOrbitAngularVelocity,
  emissionAngleFromImpactParameter,
  impactParameterFromEmissionAngle,
  integratePhotonOrbit,
} from '../src/physics/schwarzschildPhoton';
import { buildLensLut, solveImageAngle } from '../src/physics/lensMap';

// 単位系：R_s = 1, c = 1（SPEC §7）。M = 1/2。

describe('Schwarzschild photon constants (SPEC §10.1)', () => {
  it('photon sphere r = 1.5, critical impact parameter b = 3√3/2', () => {
    expect(PHOTON_SPHERE_RADIUS).toBe(1.5);
    expect(CRITICAL_IMPACT_PARAMETER).toBeCloseTo((3 * Math.sqrt(3)) / 2, 14);
    expect(CRITICAL_IMPACT_PARAMETER).toBeCloseTo(2.598, 3);
  });

  it('emission angle ↔ impact parameter round-trip (static observer)', () => {
    for (const r of [3, 10, 100]) {
      for (const a of [0.1, 0.5, 1.2]) {
        const b = impactParameterFromEmissionAngle(r, a);
        expect(emissionAngleFromImpactParameter(r, b)).toBeCloseTo(a, 10);
      }
    }
  });

  it('circular geodesic coordinate angular velocity Ω = √(M/r³) with M = 1/2', () => {
    expect(circularOrbitAngularVelocity(8)).toBeCloseTo(Math.sqrt(0.5 / 512), 14);
  });
});

describe('integratePhotonOrbit (Binet equation u″ + u = 3Mu²)', () => {
  const ro = 1e4;
  it('captures rays just inside the critical impact parameter and lets rays just outside escape', () => {
    const inside = integratePhotonOrbit(ro, emissionAngleFromImpactParameter(ro, CRITICAL_IMPACT_PARAMETER * 0.99));
    const outside = integratePhotonOrbit(ro, emissionAngleFromImpactParameter(ro, CRITICAL_IMPACT_PARAMETER * 1.01));
    expect(inside.fate).toBe('captured');
    expect(outside.fate).toBe('escaped');
    // 臨界付近をかすめた光線は光子球 r = 1.5 の近くまで近づく
    expect(outside.rMin).toBeGreaterThan(1.5);
    expect(outside.rMin).toBeLessThan(1.7);
  });

  it('weak-field deflection matches 2R_s/b + (15π/16)(R_s/b)² (observer & source at ~infinity)', () => {
    for (const b of [50, 200]) {
      const res = integratePhotonOrbit(1e7, emissionAngleFromImpactParameter(1e7, b));
      expect(res.fate).toBe('escaped');
      const deflection = res.deltaPhi - Math.PI;
      const expected = 2 / b + ((15 * Math.PI) / 16) / (b * b);
      expect(Math.abs(deflection - expected) / expected).toBeLessThan(0.01);
    }
  });

  it('outward-pointing rays escape without capture', () => {
    const res = integratePhotonOrbit(20, Math.PI * 0.9);
    expect(res.fate).toBe('escaped');
  });
});

describe('lens LUT (Mode C vertex displacement)', () => {
  it('weak-lens Einstein ring radius θ_E = √(2 R_s D_ls / (D_l D_s))', () => {
    const ro = 1000;
    const rs = 1000;
    const lut = buildLensLut(ro);
    // 光源がほぼ BH の真後ろ（ψ → π）
    const alpha = solveImageAngle(lut, rs, Math.PI - 1e-4);
    const thetaE = Math.sqrt((2 * rs) / (ro * (ro + rs)));
    expect(alpha).not.toBeNull();
    expect(Math.abs(alpha! - thetaE) / thetaE).toBeLessThan(0.05);
  });

  it('images are pushed away from the BH relative to straight-line geometry, but only slightly in weak field', () => {
    const ro = 50;
    const rs = 40;
    const psi = Math.PI / 3;
    const lut = buildLensLut(ro);
    const alpha = solveImageAngle(lut, rs, psi)!;
    // 平坦空間の幾何：観測者から見た BH 方向と光源方向のなす角
    const sx = -rs * Math.cos(psi) + ro; // 観測者→光源ベクトルの BH 方向成分
    const sy = rs * Math.sin(psi);
    const alphaGeo = Math.atan2(sy, sx);
    expect(alpha).toBeGreaterThan(alphaGeo);
    expect(alpha - alphaGeo).toBeLessThan(0.1);
  });

  it('LUT agrees with direct integration for a strong-field case within interpolation error', () => {
    const ro = 15;
    const lut = buildLensLut(ro);
    // 光源を r = 15 の BH 反対側近傍に置く：強いレンズ
    const psi = Math.PI * 0.8;
    const rs = 15;
    const alpha = solveImageAngle(lut, rs, psi)!;
    // その角度で直接積分し、φ = ψ での半径が rs に近いことを確認
    const res = integratePhotonOrbit(ro, alpha, { samplePhi: psi });
    expect(res.rAtSample).toBeDefined();
    expect(Math.abs(res.rAtSample! - rs) / rs).toBeLessThan(0.03);
  });
});
