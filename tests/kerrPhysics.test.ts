/**
 * カー時空の物理・測地線テスト（SPEC §10.2, Milestone 2A）。
 *
 * 単位系：G = c = M = 1（長さ r_g = GM/c², R_s = 2）、無次元スピン χ = a/M（ADR 0006）。
 * 座標系：Kerr–Schild デカルト (t, x, y, z)、スピン軸 +y（右手系の巡回置換 (X,Y,Z) → (z,x,y)）。
 * Phase 1（R_s = 1）との照合では r_M = 2 r_{R_s} の換算を使う。
 */
import { describe, expect, it } from 'vitest';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import {
  KERR_SPIN_MAX,
  axialKillingVector,
  boyerLindquistTheta,
  circularOrbitAngularMomentum,
  circularOrbitClockRate,
  circularOrbitEnergy,
  circularOrbitOmega,
  ergosphereRadius,
  frameDraggingOmega,
  gravitationalRadiusKm,
  gravitationalTimeSeconds,
  horizonRadius,
  innerHorizonRadius,
  iscoRadius,
  jetFourVelocity,
  jetPowerScale,
  jetSheathRadius,
  kerrAxisymmetricTetrad,
  kerrDiskGasVelocity,
  kerrPageThorneCoefficients,
  rotateAboutSpinAxis,
  kerrCircularOrbitTetrad,
  kerrInverseMetric,
  kerrMetric,
  kerrMetricDot,
  kerrPageThorneFlux,
  kerrPageThorneFluxPeak,
  kerrPageThorneTemperatureK,
  kerrSchildNullCovector,
  kerrSchildRadius,
  kerrZamoTetrad,
  lenseThirringPrecessionRate,
  photonOrbitImpactParameter,
  photonOrbitRadius,
  radiativeEfficiency,
  zamoLapse,
  type KerrTetrad,
  type Vec4,
} from '../src/physics/kerr';
import {
  integrateKerrNullGeodesic,
  kerrConstantsOfMotion,
  kerrNullCovector,
  kerrNullCovectorFromVelocity,
  kerrPhotonFromTetrad,
  kerrRayDerivatives,
} from '../src/physics/kerrGeodesic';
import { covectorFromDirection, integratePgNullGeodesic, pgRayDerivatives } from '../src/physics/pgGeodesic';
import {
  CRITICAL_IMPACT_PARAMETER,
  circularOrbitClockRate as schwarzschildCircularClock,
  pageThorneFluxFactor,
  schwarzschildRadiusKm,
  geometricTimeUnitSeconds,
} from '../src/physics/schwarzschild';

const DEG = Math.PI / 180;

/** Kerr–Schild 半径 r・BL 極角 θ・方位 φ からデカルト位置（スピン軸 +y、赤道面 x–z） */
function ksPosition(r: number, theta: number, phi: number, chi: number): Float64Vec3 {
  const rho = Math.sqrt(r * r + chi * chi) * Math.sin(theta);
  return [rho * Math.cos(phi), r * Math.cos(theta), rho * Math.sin(phi)];
}

function relErr(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);
}

// ─────────────────────────── 1. 地平面・エルゴ球 ───────────────────────────

describe('Kerr horizons and ergosphere (M = 1)', () => {
  it('outer horizon r+ = 1 + √(1 − χ²): χ = 0 → 2M = 1 R_s, χ = 0.998 → ≈ 1.0632 M', () => {
    expect(horizonRadius(0)).toBeCloseTo(2, 14);
    expect(horizonRadius(0) / 2).toBeCloseTo(1, 14); // R_s 単位
    expect(horizonRadius(0.998)).toBeCloseTo(1 + Math.sqrt(1 - 0.998 ** 2), 14);
    expect(horizonRadius(0.998)).toBeCloseTo(1.0632, 4);
    expect(horizonRadius(1)).toBeCloseTo(1, 14);
  });

  it('inner horizon r− = 1 − √(1 − χ²) and r+ r− = χ², r+ + r− = 2', () => {
    for (const chi of [0, 0.3, 0.7, 0.998]) {
      expect(innerHorizonRadius(chi)).toBeCloseTo(1 - Math.sqrt(1 - chi * chi), 14);
      expect(horizonRadius(chi) * innerHorizonRadius(chi)).toBeCloseTo(chi * chi, 12);
      expect(horizonRadius(chi) + innerHorizonRadius(chi)).toBeCloseTo(2, 12);
    }
  });

  it('ergosphere r_erg(θ) = 1 + √(1 − χ² cos²θ): 2M at the equator, touches r+ at the poles', () => {
    for (const chi of [0, 0.5, 0.998]) {
      expect(ergosphereRadius(chi, Math.PI / 2)).toBeCloseTo(2, 14);
      expect(ergosphereRadius(chi, 0)).toBeCloseTo(horizonRadius(chi), 14);
      expect(ergosphereRadius(chi, 40 * DEG)).toBeCloseTo(1 + Math.sqrt(1 - chi * chi * Math.cos(40 * DEG) ** 2), 14);
    }
  });

  it('spin limit is the Thorne (1974) value 0.998', () => {
    expect(KERR_SPIN_MAX).toBe(0.998);
  });
});

// ─────────────────────────── 2. ISCO（Bardeen–Press–Teukolsky 1972） ───────────────────────────

describe('Kerr ISCO (Bardeen, Press & Teukolsky 1972)', () => {
  it('χ = 0 → 6M (= 3 R_s, Phase 1 ISCO)', () => {
    expect(iscoRadius(0, true)).toBeCloseTo(6, 12);
    expect(iscoRadius(0, false)).toBeCloseTo(6, 12);
    expect(iscoRadius(0) / 2).toBeCloseTo(3, 12);
  });

  it('χ = 0.998 prograde ≈ 1.237 M (= 0.6185 R_s), retrograde ≈ 8.994 M', () => {
    expect(iscoRadius(0.998, true)).toBeCloseTo(1.237, 3);
    expect(iscoRadius(0.998, true) / 2).toBeCloseTo(0.6185, 3);
    expect(iscoRadius(0.998, false)).toBeCloseTo(8.994, 3);
  });

  it('extremal limits: χ → 1 prograde → M, retrograde → 9M', () => {
    expect(iscoRadius(1, true)).toBeCloseTo(1, 9);
    expect(iscoRadius(1, false)).toBeCloseTo(9, 9);
  });

  it('the ISCO is the minimum of the circular-orbit energy (dE/dr = 0)', () => {
    for (const chi of [0, 0.5, 0.9, 0.998]) {
      const r = iscoRadius(chi);
      const h = 1e-5 * r;
      const dE = (circularOrbitEnergy(r + h, chi) - circularOrbitEnergy(r - h, chi)) / (2 * h);
      expect(Math.abs(dE)).toBeLessThan(1e-6);
      expect(circularOrbitEnergy(r * 1.2, chi)).toBeGreaterThan(circularOrbitEnergy(r, chi));
    }
  });

  it('radiative efficiency η = 1 − E_isco: 1 − √(8/9) ≈ 5.7% (χ = 0), ≈ 32% (χ = 0.998)', () => {
    expect(radiativeEfficiency(0)).toBeCloseTo(1 - Math.sqrt(8 / 9), 12);
    expect(radiativeEfficiency(0.998)).toBeGreaterThan(0.3);
    expect(radiativeEfficiency(0.998)).toBeLessThan(0.33);
  });

  it('equatorial photon orbits: χ = 0 → 3M with b = 3√3 M; χ = 1 → M (b = 2M) and 4M (b = −7M)', () => {
    expect(photonOrbitRadius(0, true)).toBeCloseTo(3, 12);
    expect(photonOrbitImpactParameter(0, true)).toBeCloseTo(3 * Math.sqrt(3), 12);
    expect(photonOrbitImpactParameter(0, false)).toBeCloseTo(-3 * Math.sqrt(3), 12);
    expect(photonOrbitRadius(1, true)).toBeCloseTo(1, 9);
    expect(photonOrbitRadius(1, false)).toBeCloseTo(4, 9);
    expect(photonOrbitImpactParameter(1, true)).toBeCloseTo(2, 6);
    expect(photonOrbitImpactParameter(1, false)).toBeCloseTo(-7, 9);
  });
});

// ─────────────────────────── 3. 円軌道の角速度・時計 ───────────────────────────

describe('Kerr prograde circular orbits', () => {
  it('Ω = 1/(r^{3/2} + χ) reduces to Kepler √(M/r³) for χ = 0', () => {
    expect(circularOrbitOmega(10, 0)).toBeCloseTo(10 ** -1.5, 14);
    expect(circularOrbitOmega(4, 0.5)).toBeCloseTo(1 / (8 + 0.5), 14);
    expect(circularOrbitOmega(4, 0.5, false)).toBeCloseTo(-1 / (8 - 0.5), 14);
  });

  it('dτ/dt = √(r(r² − 3r + 2χ√r))/(r^{3/2} + χ) equals √(1 − 3/r) for χ = 0 (Phase 1: √(1 − 1.5/r_Rs))', () => {
    for (const r of [6, 8, 12, 40]) {
      expect(circularOrbitClockRate(r, 0)).toBeCloseTo(Math.sqrt(1 - 3 / r), 13);
      expect(circularOrbitClockRate(r, 0)).toBeCloseTo(schwarzschildCircularClock(r / 2), 13);
    }
  });

  it('χ = 0.998 at r = 1.25 M: dτ/dt < 0.35, far below the Schwarzschild ISCO value 0.707', () => {
    const rate = circularOrbitClockRate(1.25, 0.998);
    const expected = Math.sqrt(1.25 * (1.25 ** 2 - 3 * 1.25 + 2 * 0.998 * Math.sqrt(1.25))) / (1.25 ** 1.5 + 0.998);
    expect(rate).toBeCloseTo(expected, 13);
    expect(rate).toBeLessThan(0.35);
    expect(circularOrbitClockRate(6, 0)).toBeCloseTo(Math.SQRT1_2, 12);
    expect(rate).toBeLessThan(0.5 * Math.SQRT1_2);
  });

  it('energy and angular momentum (BPT 1972 eq. 2.12–2.13) satisfy E − ΩL = dτ/dt (u_μ u^μ = −1)', () => {
    for (const [r, chi] of [
      [8, 0],
      [3, 0.5],
      [1.3, 0.998],
    ] as const) {
      const E = circularOrbitEnergy(r, chi);
      const L = circularOrbitAngularMomentum(r, chi);
      const W = circularOrbitOmega(r, chi);
      // u^t (E − Ω L) = −u_μ u^μ = 1  ⇒  E − ΩL = 1/u^t = dτ/dt
      expect(E - W * L).toBeCloseTo(circularOrbitClockRate(r, chi), 12);
    }
  });

  it('the circular-orbit tetrad built from the KS metric has u^t = 1/(dτ/dt) and is orthonormal', () => {
    for (const [r, chi] of [
      [8, 0],
      [3, 0.7],
      [1.3, 0.998],
    ] as const) {
      const x = ksPosition(r, Math.PI / 2, 0.4, chi);
      const t = kerrCircularOrbitTetrad(x, chi);
      expect(relErr(t.u[0], 1 / circularOrbitClockRate(r, chi))).toBeLessThan(1e-12);
      expectOrthonormal(t, x, chi);
    }
  });
});

// ─────────────────────────── 4. ZAMO・フレームドラッギング ───────────────────────────

describe('ZAMO frame dragging (Bardeen et al. 1972)', () => {
  it('ω = 2χr / ((r² + χ²)² − χ²Δ sin²θ) matches −g(ξ_t, ξ_φ)/g(ξ_φ, ξ_φ) from the KS metric and is > 0 (right-handed about +y)', () => {
    const chi = 0.9;
    for (const [r, th] of [
      [3, Math.PI / 2],
      [1.6, 1.2],
      [6, 0.6],
      [20, 2.1],
    ] as const) {
      const x = ksPosition(r, th, 1.1, chi);
      const xt: Vec4 = [1, 0, 0, 0];
      const xp = axialKillingVector(x);
      const wMetric = -kerrMetricDot(x, chi, xt, xp) / kerrMetricDot(x, chi, xp, xp);
      expect(relErr(wMetric, frameDraggingOmega(r, th, chi))).toBeLessThan(1e-11);
      expect(wMetric).toBeGreaterThan(0);
    }
  });

  it('the frame-dragging angular velocity approaches the horizon value Ω_H = χ/(2r+) and falls off ∝ 2χ/r³', () => {
    const chi = 0.998;
    const rp = horizonRadius(chi);
    expect(frameDraggingOmega(rp, Math.PI / 2, chi)).toBeCloseTo(chi / (2 * rp), 10);
    expect(relErr(frameDraggingOmega(1e3, Math.PI / 2, chi), (2 * chi) / 1e9)).toBeLessThan(1e-5);
    expect(lenseThirringPrecessionRate(10, chi)).toBeCloseTo((2 * chi) / 1000, 14);
  });

  it('ZAMO clock dτ/dt = α = √(ΣΔ/A) and the ZAMO tetrad is orthonormal (inside the ergosphere too)', () => {
    for (const chi of [0, 0.6, 0.998]) {
      for (const [r, th] of [
        [12, Math.PI / 2],
        [1.5, Math.PI / 2], // χ = 0.998 ではエルゴ球（r_erg = 2）の内側
        [2.4, 0.5],
      ] as const) {
        if (r <= horizonRadius(chi) * 1.01) continue;
        const x = ksPosition(r, th, -0.7, chi);
        const t = kerrZamoTetrad(x, chi);
        expect(relErr(1 / t.u[0], zamoLapse(r, th, chi))).toBeLessThan(1e-11);
        // u ∝ ξ_t + ω ξ_φ
        const xp = axialKillingVector(x);
        for (let i = 1; i < 4; i++) expect(t.u[i]).toBeCloseTo(t.u[0] * frameDraggingOmega(r, th, chi) * xp[i], 12);
        expectOrthonormal(t, x, chi);
      }
    }
    // シュワルツシルト極限：ZAMO = 静止観測者 √(1 − 2/r)
    expect(zamoLapse(10, 1, 0)).toBeCloseTo(Math.sqrt(1 - 2 / 10), 14);
  });
});

// ─────────────────────────── 5. Page & Thorne (1974) 完全版 ───────────────────────────

describe('Kerr Page & Thorne (1974) flux', () => {
  it('F(r_ISCO) = 0 exactly and F = 0 inside the ISCO', () => {
    for (const chi of [0, 0.5, 0.9, 0.998]) {
      const r = iscoRadius(chi);
      expect(kerrPageThorneFlux(r, chi)).toBe(0);
      expect(kerrPageThorneFlux(0.9 * r, chi)).toBe(0);
      expect(kerrPageThorneFlux(1.05 * r, chi)).toBeGreaterThan(0);
    }
  });

  it('χ = 0 agrees with the Phase 1 closed form: 8 · F_Kerr(r_M, 0) = pageThorneFluxFactor(r_M / 2)', () => {
    for (const r of [6.5, 7, 9.55, 15, 40, 300]) {
      expect(relErr(8 * kerrPageThorneFlux(r, 0), pageThorneFluxFactor(r / 2))).toBeLessThan(1e-9);
    }
  });

  it('matches direct quadrature of the Page–Thorne integral (eq. 11b) with BPT circular orbits', () => {
    for (const chi of [0.5, 0.998]) {
      for (const r of [1.6, 2.5, 5, 12]) {
        if (r <= iscoRadius(chi)) continue;
        expect(relErr(kerrPageThorneFlux(r, chi), pageThorneQuadrature(r, chi))).toBeLessThan(2e-6);
      }
    }
  });

  it('χ = 0.998: the peak flux is orders of magnitude higher and much closer in than for χ = 0', () => {
    const p0 = kerrPageThorneFluxPeak(0);
    const p1 = kerrPageThorneFluxPeak(0.998);
    expect(p0.radius).toBeCloseTo(2 * 4.7755, 2); // Phase 1：r ≈ 4.7755 R_s = 9.55 M
    expect(p1.radius).toBeLessThan(2);
    expect(p1.radius).toBeGreaterThan(iscoRadius(0.998));
    expect(p1.flux / p0.flux).toBeGreaterThan(10);
    // 同じ質量・同じ L/L_Edd でもピーク温度は高い（効率 η が大きいぶん Ṁ が小さくても）
    const t0 = kerrPageThorneTemperatureK(p0.radius, 0, 1e8, 0.1);
    const t1 = kerrPageThorneTemperatureK(p1.radius, 0.998, 1e8, 0.1);
    expect(t1 / t0).toBeGreaterThan(1.5);
  });
});

/** Page & Thorne (1974) 式 (11b) を直接数値積分した F/(3Ṁ/8πM²) = (2/3) f / r（e^{ν+ψ+μ} = r） */
function pageThorneQuadrature(r: number, chi: number): number {
  const E = (s: number) => circularOrbitEnergy(s, chi);
  const L = (s: number) => circularOrbitAngularMomentum(s, chi);
  const W = (s: number) => circularOrbitOmega(s, chi);
  const dL = (s: number) => (L(s * (1 + 1e-6)) - L(s * (1 - 1e-6))) / (2e-6 * s);
  const r0 = iscoRadius(chi);
  // 下端の √ 特異性（L_{,r} ∝ (r − r0)）は無いので 32 区間 × 20 点ガウス・ルジャンドルで十分
  const gx = [
    0.0765265211334973, 0.2277858511416451, 0.3737060887154195, 0.5108670019508271, 0.636053680726515, 0.7463319064601508,
    0.8391169718222188, 0.9122344282513259, 0.9639719272779138, 0.9931285991850949,
  ];
  const gw = [
    0.1527533871307258, 0.1491729864726037, 0.142096109318382, 0.1316886384491766, 0.1181945319615184, 0.1019301198172404,
    0.0832767415767048, 0.0626720483341091, 0.0406014298003869, 0.0176140071391521,
  ];
  const n = 64;
  const h = (r - r0) / n;
  let I = 0;
  for (let p = 0; p < n; p++) {
    const mid = r0 + (p + 0.5) * h;
    for (let i = 0; i < gx.length; i++) {
      for (const s of [mid - 0.5 * h * gx[i], mid + 0.5 * h * gx[i]]) I += gw[i] * (E(s) - W(s) * L(s)) * dL(s);
    }
  }
  I *= 0.5 * h;
  const dW = -1.5 * Math.sqrt(r) / (r ** 1.5 + chi) ** 2;
  const f = (-dW / (E(r) - W(r) * L(r)) ** 2) * I;
  return ((2 / 3) * f) / r;
}

// ─────────────────────────── 5b. GPU が使う補助式の CPU 参照 ───────────────────────────

describe('GPU helper formulas (CPU reference)', () => {
  it('the precomputed Page–Thorne coefficients reproduce kerrPageThorneFlux', () => {
    for (const chi of [0, 0.5, 0.95, 0.998]) {
      const c = kerrPageThorneCoefficients(chi);
      for (const r of [iscoRadius(chi) * 1.3, 8, 17]) {
        if (r <= iscoRadius(chi)) continue;
        const x = Math.sqrt(r);
        let B = x - c.x0 - 1.5 * chi * Math.log(x / c.x0);
        for (let i = 0; i < 3; i++) B -= c.coeff[i] * Math.log((x - c.roots[i]) / (c.x0 - c.roots[i]));
        expect(relErr(B / (x ** 4 * (x ** 3 - 3 * x + 2 * chi)), kerrPageThorneFlux(r, chi))).toBeLessThan(1e-10);
      }
    }
  });

  it('untilted disk gas moves exactly on the prograde circular orbit; tilted gas stays normalized', () => {
    const chi = 0.998;
    const x = ksPosition(1.4, Math.PI / 2, 2.2, chi);
    const gas = kerrDiskGasVelocity(x, chi, [0, 1, 0])!;
    const orbit = kerrCircularOrbitTetrad(x, chi).u;
    for (let i = 0; i < 4; i++) expect(gas[i]).toBeCloseTo(orbit[i], 10);
    const t = 15 * DEG;
    const n: Float64Vec3 = [Math.sin(t), Math.cos(t), 0];
    const y: Float64Vec3 = [0, 0, 6];
    const u = kerrDiskGasVelocity(y, 0.95, n)!;
    expect(kerrMetricDot(y, 0.95, u, u)).toBeCloseTo(-1, 12);
  });

  it('the axisymmetric tetrad is orthonormal, keeps x/y/z labels far away and co-rotates with the observer', () => {
    const chi = 0.998;
    for (const phi of [0, 1.3, -2.4]) {
      const x = ksPosition(1.3, Math.PI / 2, phi, chi);
      const t = kerrAxisymmetricTetrad(x, chi, kerrCircularOrbitTetrad(x, chi).u);
      expectOrthonormal(t, x, chi);
    }
    const far: Float64Vec3 = [3000, 2000, -1000];
    const tf = kerrAxisymmetricTetrad(far, chi, kerrZamoTetrad(far, chi).u);
    for (let i = 0; i < 3; i++) expect(tf.e[i][i + 1]).toBeCloseTo(1, 2);
    // 軸対称：位置を +y 周りに回すと、観測者から見た基底も同じだけ回る
    const x0: Float64Vec3 = [2, 0.5, 0];
    const a = 0.9;
    const x1 = rotateAboutSpinAxis(x0, a);
    const t0 = kerrAxisymmetricTetrad(x0, chi, kerrZamoTetrad(x0, chi).u);
    const t1 = kerrAxisymmetricTetrad(x1, chi, kerrZamoTetrad(x1, chi).u);
    const d: Float64Vec3 = [0.6, 0.48, 0.64];
    const E = (pos: Float64Vec3, tet: KerrTetrad, dir: Float64Vec3) => kerrPhotonFromTetrad(chi, pos, tet, dir).E;
    expect(E(x1, t1, rotateAboutSpinAxis(d, a))).toBeCloseTo(E(x0, t0, d), 10);
  });
});

// ─────────────────────────── 6. Kerr–Schild 計量 ───────────────────────────

function expectOrthonormal(t: KerrTetrad, x: Float64Vec3, chi: number): void {
  const basis = [t.u, ...t.e];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const expected = i === j ? (i === 0 ? -1 : 1) : 0;
      expect(Math.abs(kerrMetricDot(x, chi, basis[i], basis[j]) - expected), `g(e${i}, e${j})`).toBeLessThan(1e-11);
    }
  }
}

describe('Cartesian Kerr–Schild metric (spin axis +y)', () => {
  it('the KS radius inverts the position helper (oblate spheroidal r)', () => {
    for (const chi of [0, 0.5, 0.998]) {
      for (const [r, th, ph] of [
        [2.5, 0.3, 0.2],
        [1.06, 1.4, 2.5],
        [30, 2.0, -1.0],
      ] as const) {
        expect(kerrSchildRadius(ksPosition(r, th, ph, chi), chi)).toBeCloseTo(r, 12);
        expect(Math.cos(boyerLindquistTheta(ksPosition(r, th, ph, chi), chi))).toBeCloseTo(Math.cos(th), 12);
      }
    }
  });

  it('g_μα g^αν = δ_μ^ν inside and outside the horizon (r = 2.5, 1.06) for several χ', () => {
    for (const chi of [0, 0.3, 0.9, 0.998]) {
      for (const [r, th, ph] of [
        [2.5, 0.7, 0.3],
        [1.06, 1.3, -2.0],
        [1.06, 0.2, 1.0],
      ] as const) {
        const x = ksPosition(r, th, ph, chi);
        const g = kerrMetric(x, chi);
        const gi = kerrInverseMetric(x, chi);
        for (let m = 0; m < 4; m++) {
          for (let n = 0; n < 4; n++) {
            let s = 0;
            for (let a = 0; a < 4; a++) s += g[m][a] * gi[a][n];
            expect(Math.abs(s - (m === n ? 1 : 0))).toBeLessThan(1e-12);
          }
        }
      }
    }
  });

  it('l_μ is null for both η and g: η^μν l_μ l_ν = g^μν l_μ l_ν = 0', () => {
    for (const chi of [0, 0.7, 0.998]) {
      const x = ksPosition(1.8, 1.0, 0.6, chi);
      const l = kerrSchildNullCovector(x, chi);
      const eta = -l[0] * l[0] + l[1] * l[1] + l[2] * l[2] + l[3] * l[3];
      expect(Math.abs(eta)).toBeLessThan(1e-14);
      const gi = kerrInverseMetric(x, chi);
      let s = 0;
      for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) s += gi[m][n] * l[m] * l[n];
      expect(Math.abs(s)).toBeLessThan(1e-13);
    }
  });

  it('χ = 0 reduces to ingoing Eddington–Finkelstein: g_tt = −(1 − 2/r), g_ti = (2/r) x_i/r', () => {
    const x: Float64Vec3 = [3, 4, 12]; // r = 13
    const g = kerrMetric(x, 0);
    expect(g[0][0]).toBeCloseTo(-(1 - 2 / 13), 14);
    expect(g[0][1]).toBeCloseTo((2 / 13) * (3 / 13), 14);
    expect(g[0][2]).toBeCloseTo((2 / 13) * (4 / 13), 14);
  });
});

// ─────────────────────────── 7. 測地線（CPU 参照実装） ───────────────────────────

/** 赤道面の遠方（z = D）から −z 方向へ逆追跡する光線の初期条件（x0 < 0 が順行 L > 0 側＝画面左） */
function equatorialRay(chi: number, x0: number, D = 1000) {
  const pos: Float64Vec3 = [x0, 0, D];
  return { pos, P: kerrNullCovector(chi, pos, [0, 0, -1]) };
}

/** 赤道面内の臨界 L/E（影の境界）を x0 の二分法で求める。side = −1：順行（左）、+1：逆行（右） */
function criticalImpact(chi: number, side: -1 | 1): number {
  let lo = 0.5; // 捕獲
  let hi = 12; // 脱出
  let bAtHi = 0;
  // 26 回で区間幅 11.5/2²⁶ ≈ 2×10⁻⁷（臨界近傍の光線は光子軌道を何周もするので 1 本数十 ms かかる）
  for (let i = 0; i < 26; i++) {
    const mid = 0.5 * (lo + hi);
    const { pos, P } = equatorialRay(chi, side * mid);
    const res = integrateKerrNullGeodesic(chi, pos, P, { stepScale: 0.01, escapeRadius: 1200 });
    if (res.fate === 'escaped') {
      hi = mid;
      bAtHi = res.Lz / res.E;
    } else {
      lo = mid;
    }
  }
  return bAtHi;
}

describe('Kerr null geodesics (Kerr–Schild Hamiltonian, RK4)', () => {
  it('conserves the null condition, E, L_z and Carter K/Q to < 1e-6 (escaping, inclined and captured rays)', () => {
    for (const chi of [0.5, 0.998]) {
      const obs = ksPosition(30, 70 * DEG, 0.3, chi);
      const tetrad = kerrZamoTetrad(obs, chi);
      // 観測者系の方向：BH 方向（−位置）のまわりに少しずらした光線（影の縁を通る強く曲がる光線を含む）
      const toBh = obs.map((v) => -v / Math.hypot(...obs)) as Float64Vec3;
      const perpA: Float64Vec3 = [0, 1, 0];
      const dirs: Float64Vec3[] = [];
      for (const [a, b] of [
        [0.2, 0.0],
        [0.18, 0.05],
        [-0.19, 0.03],
        [0.02, 0.21],
        [0.1, -0.2],
        [0.03, 0.01], // 捕獲される光線
      ] as const) {
        const cross: Float64Vec3 = [
          toBh[1] * perpA[2] - toBh[2] * perpA[1],
          toBh[2] * perpA[0] - toBh[0] * perpA[2],
          toBh[0] * perpA[1] - toBh[1] * perpA[0],
        ];
        const d: Float64Vec3 = [toBh[0] + a * cross[0] + b * perpA[0], toBh[1] + a * cross[1] + b * perpA[1], toBh[2] + a * cross[2] + b * perpA[2]];
        const l = Math.hypot(...d);
        dirs.push([d[0] / l, d[1] / l, d[2] / l]);
      }
      // 観測者系の方向ベクトル（e_x, e_y, e_z ラベル）へ：ZAMO の e_i はほぼ座標軸なので、ここでは座標方向をそのまま使う
      for (const dir of dirs) {
        const res = integrateKerrNullGeodesic(chi, obs, null, { tetrad, localDirection: dir, stepScale: 0.01 });
        expect(res.steps).toBeGreaterThan(10);
        expect(res.maxConstraintError, `null χ=${chi}`).toBeLessThan(1e-6);
        expect(res.maxEnergyError, `E χ=${chi}`).toBeLessThan(1e-6);
        expect(res.maxLzError, `Lz χ=${chi}`).toBeLessThan(1e-6);
        expect(res.maxCarterKError, `K χ=${chi}`).toBeLessThan(1e-6);
        if (Math.abs(res.Q) > 0.5) expect(res.maxCarterQError, `Q χ=${chi}`).toBeLessThan(1e-6);
      }
    }
  });

  it('constants of motion: E = P_t, L = p(ξ_φ), Q ≥ 0 for real rays; equatorial rays have Q = 0', () => {
    const chi = 0.9;
    const { pos, P } = equatorialRay(chi, -4, 200);
    const c = kerrConstantsOfMotion(chi, pos, P, 1);
    expect(c.E).toBe(1);
    // L = p_x z − p_z x、p = −P。P = λ(0, 0, −1) なので L = −λ x0 = 4λ（内向き KS では λ ≈ 1 + 4/r ≠ 1）
    expect(c.Lz).toBeCloseTo(4 * -P[2], 12);
    expect(c.Lz).toBeGreaterThan(0); // x0 < 0（画面左）は順行
    expect(Math.abs(c.Q)).toBeLessThan(1e-12);
    expect(c.K).toBeCloseTo((c.Lz - chi * c.E) ** 2, 12);
  });

  it('χ = 0 reproduces the Phase 1 PG geodesic (same spatial path, swept angle and deflection)', () => {
    for (const [b, el] of [
      [3.2, 0.0],
      [4.5, 0.3],
      [8, 0.1],
    ] as const) {
      // Phase 1：R_s 単位。KS：M 単位で座標を 2 倍
      const xRs: Float64Vec3 = [b, 0.4, 60];
      const dir: Float64Vec3 = [0, Math.sin(el) * 0.02, -1];
      const pg = integratePgNullGeodesic(xRs, dir, { stepScale: 0.005, escapeRadius: 200 });
      // 共変運動量の方向は座標系ごとに速度方向とずれるので、PG 光線の初期「速度」方向 dx/dλ = q − a v を一致させる
      const v0 = pgRayDerivatives(xRs, covectorFromDirection(xRs, dir)).dx;
      const xM: Float64Vec3 = [2 * xRs[0], 2 * xRs[1], 2 * xRs[2]];
      const P0 = kerrNullCovectorFromVelocity(0, xM, v0);
      const ks = integrateKerrNullGeodesic(0, xM, P0, { stepScale: 0.005, escapeRadius: 400 });
      const d0 = kerrRayDerivatives(0, xM, P0, 1).dx;
      expect(Math.abs(d0[0] * v0[1] - d0[1] * v0[0]) + Math.abs(d0[1] * v0[2] - d0[2] * v0[1])).toBeLessThan(1e-12);
      expect(ks.fate).toBe(pg.fate);
      expect(ks.fate).toBe('escaped');
      expect(Math.abs(ks.sweptAngle - pg.sweptAngle)).toBeLessThan(2e-4);
      const dot = ks.finalDirection.reduce((s, v, i) => s + v * pg.finalDirection[i], 0);
      expect(Math.acos(Math.min(1, dot))).toBeLessThan(2e-4);
      expect(ks.rMin / 2).toBeCloseTo(pg.rMin, 3);
    }
  });

  it('χ = 0: the shadow boundary is b_c = 3√3 M ≈ 5.19615 M (= Phase 1 b_c × 2), symmetric', () => {
    const left = criticalImpact(0, -1);
    const right = criticalImpact(0, 1);
    expect(left).toBeCloseTo(3 * Math.sqrt(3), 3);
    expect(right).toBeCloseTo(-3 * Math.sqrt(3), 3);
    expect(left / 2).toBeCloseTo(CRITICAL_IMPACT_PARAMETER, 3);
  }, 30_000);

  it('χ = 0.998 (edge-on): D-shaped asymmetric shadow — prograde (left) edge much closer than retrograde', () => {
    const chi = 0.998;
    const bPro = criticalImpact(chi, -1); // L > 0
    const bRetro = criticalImpact(chi, 1); // L < 0
    expect(bPro).toBeGreaterThan(0);
    expect(bRetro).toBeLessThan(0);
    // 解析値：赤道面の順行・逆行光子円軌道の L/E（Bardeen 1973; Teo 2003）
    expect(relErr(bPro, photonOrbitImpactParameter(chi, true))).toBeLessThan(5e-3);
    expect(relErr(bRetro, photonOrbitImpactParameter(chi, false))).toBeLessThan(2e-3);
    expect(bPro).toBeCloseTo(2.11, 1);
    expect(bRetro).toBeCloseTo(-7.0, 1);
    // 非対称：順行側の影半径は逆行側の 1/3 未満、シュワルツシルト 3√3 より小さく、逆行側は大きい
    expect(bPro / -bRetro).toBeLessThan(1 / 3);
    expect(bPro).toBeLessThan(3 * Math.sqrt(3));
    expect(-bRetro).toBeGreaterThan(3 * Math.sqrt(3));
  }, 30_000);

  it('photons from a ZAMO far away see the sky unshifted (g_obs ≈ 1)', () => {
    const x = ksPosition(5000, 1.0, 0.2, 0.9);
    const t = kerrZamoTetrad(x, 0.9);
    const ph = kerrPhotonFromTetrad(0.9, x, t, [0, 0, 1]);
    expect(Math.abs(ph.gObs - 1)).toBeLessThan(5e-4);
  });
});

// ─────────────────────────── 8. ジェットの 4 元速度・物理単位 ───────────────────────────

describe('jet four-velocity and physical units', () => {
  it('jet four-velocity is normalized and gives the special-relativistic Doppler factor far away', () => {
    const chi = 0.95;
    const beta = 0.9;
    // 近傍（強重力場）でも 4 元速度は正規化されている
    for (const x of [
      [0.3, 3, 0.1],
      [1, -8, 2],
    ] as Float64Vec3[]) {
      const u = jetFourVelocity(x, chi, [0, Math.sign(x[1]), 0], beta);
      expect(kerrMetricDot(x, chi, u, u)).toBeCloseTo(-1, 12);
    }
    // 遠方：+y 方向（ジェットの進行方向）へ進む光子。逆追跡の P は −y 向き（null 条件を満たすよう kerrNullCovector で作る）
    const E = 1;
    const emit = (x: Float64Vec3, dir: Float64Vec3) => {
      const u = jetFourVelocity(x, chi, dir, beta);
      const P = kerrNullCovector(chi, x, [0, -1, 0], E);
      return 1 / (E * u[0] + P[0] * u[1] + P[1] * u[2] + P[2] * u[3]); // g = 1/(−p·u) = 1/(P_μ u^μ)
    };
    expect(emit([0, 1e6, 0], [0, 1, 0])).toBeCloseTo(Math.sqrt((1 + beta) / (1 - beta)), 3);
    // 逆向き（奥へ向かうジェット）は減光
    expect(emit([0, -1e6, 0], [0, -1, 0])).toBeCloseTo(Math.sqrt((1 - beta) / (1 + beta)), 3);
  });

  it('jet power scales as χ² (Blandford–Znajek) and the sheath is a paraboloid from r+', () => {
    expect(jetPowerScale(0)).toBe(0);
    expect(jetPowerScale(0.5)).toBeCloseTo(0.25, 14);
    const rp = horizonRadius(0.95);
    expect(jetSheathRadius(0, 0.95)).toBeCloseTo(rp, 14);
    expect(jetSheathRadius(3 * rp, 0.95)).toBeCloseTo(2 * rp, 12); // p = 1/2
  });

  it('r_g = GM/c² = R_s/2 and GM/c³ = (R_s/c)/2 (10 M☉: r+ = R_s ≈ 29.5 km for χ = 0)', () => {
    expect(gravitationalRadiusKm(10)).toBeCloseTo(schwarzschildRadiusKm(10) / 2, 10);
    expect(gravitationalTimeSeconds(4e6)).toBeCloseTo(geometricTimeUnitSeconds(4e6) / 2, 10);
    expect(horizonRadius(0) * gravitationalRadiusKm(10)).toBeCloseTo(29.5, 1);
    expect(iscoRadius(0.998) * gravitationalRadiusKm(10)).toBeCloseTo(18.27, 1);
  });
});
