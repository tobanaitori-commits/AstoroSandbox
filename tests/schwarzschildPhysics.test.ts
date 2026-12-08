import { describe, expect, it } from 'vitest';
import {
  CRITICAL_IMPACT_PARAMETER,
  DISK_PROFILE_PEAK_RADIUS,
  ISCO_RADIUS,
  PHOTON_SPHERE_RADIUS,
  aberrateSourceDirection,
  aberrationCos,
  accelerationToSI,
  boostFourVector,
  boostedTetrad,
  circularOrbitAngularVelocity,
  circularOrbitClockRate,
  circularOrbitLocalSpeed,
  circularOrbitTetrad,
  dopplerFactor,
  frameComponents,
  frequencyRatio,
  lorentzFactor,
  maxHorizonToSingularityProperTime,
  maxInteriorProperTimeSeconds,
  metricDot,
  novikovThorneProfile,
  PAGE_THORNE_PEAK_RADIUS,
  dropFromRestProperTime,
  dropFromRestRadius,
  exactDeflectionAngle,
  pageThorneFluxFactor,
  pageThorneTemperatureK,
  pageThorneTemperatureRatio,
  periapsisFromImpactParameter,
  shadowAngularRadiusRad,
  staticSourceRedshift,
  tidalTensorInBoostedStaticFrame,
  transverseTidalAccelerationPerLength,
  weakFieldDeflection,
  pgMetric,
  photonMomentumFromLocalDirection,
  planckNu,
  radialTidalAccelerationPerLength,
  raindropTetrad,
  rainHorizonToSingularityProperTime,
  rainProperTimeBetween,
  riverVelocity,
  schwarzschildRadiusKm,
  shakuraSunyaevTemperatureK,
  staticClockRate,
  staticProperAcceleration,
  staticTetrad,
  type Tetrad,
  type Vec4,
} from '../src/physics/schwarzschild';
import { covectorFromDirection, integratePgNullGeodesic } from '../src/physics/pgGeodesic';
import { emissionAngleFromImpactParameter, integratePhotonOrbit } from '../src/physics/schwarzschildPhoton';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import {
  advanceFreeFallFromRest,
  betaReferenceFrame,
  clampedHoverBlueshift,
  createFreeFallFromRest,
  freeFallCoordinateTimeAtEta,
  freeFallEtaAtRadius,
  freeFallFromRestEnergy,
  freeFallFromRestFourVelocityT,
  freeFallFromRestRelativeSpeed,
  freeFallFromRestTetrad,
  freeFallSchwarzschildClockRate,
  lowerIndex,
  relativeSpeedToRaindrop,
  relativeSpeedToStatic,
} from '../src/physics/schwarzschild';
import { initialRayFromTetrad, pgConstraint, pgEnergy, pgRayDerivatives } from '../src/physics/pgGeodesic';

/** R_s = 1, c = 1（SPEC §7, §10.1） */

function expectOrthonormal(x: Float64Vec3, t: Tetrad, tol = 1e-10): void {
  const basis: Vec4[] = [t.u, t.e[0], t.e[1], t.e[2]];
  const eta = [-1, 1, 1, 1];
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      const expected = a === b ? eta[a] : 0;
      expect(metricDot(x, basis[a], basis[b])).toBeCloseTo(expected, -Math.log10(tol));
    }
  }
}

describe('SPEC §10.1 Schwarzschild (R_s = 1, c = 1)', () => {
  it('photon sphere radius r_ph = 1.5', () => {
    expect(PHOTON_SPHERE_RADIUS).toBe(1.5);
  });

  it('ISCO r_isco = 3', () => {
    expect(ISCO_RADIUS).toBe(3);
  });

  it('critical impact parameter b_crit = 3√3/2 ≈ 2.598076', () => {
    expect(CRITICAL_IMPACT_PARAMETER).toBeCloseTo(3 * Math.sqrt(3) / 2, 12);
    expect(CRITICAL_IMPACT_PARAMETER).toBeCloseTo(2.598076, 6);
  });

  it('static observer clock rate dτ/dt = √(1 − 1/r)', () => {
    expect(staticClockRate(4)).toBeCloseTo(Math.sqrt(0.75), 12);
    expect(staticClockRate(100)).toBeCloseTo(Math.sqrt(0.99), 12);
    expect(staticClockRate(1)).toBe(0);
    // 地平面の内側では静止観測者は存在しない（定義域外）
    expect(Number.isNaN(staticClockRate(0.5))).toBe(true);
  });

  it('circular orbit clock rate dτ/dt = √(1 − 1.5/r)', () => {
    expect(circularOrbitClockRate(6)).toBeCloseTo(Math.sqrt(0.75), 12);
    expect(circularOrbitClockRate(3)).toBeCloseTo(Math.sqrt(0.5), 12);
    // 光子球の内側には円軌道（時間的）が存在しない
    expect(Number.isNaN(circularOrbitClockRate(1.2))).toBe(true);
  });

  it('local circular-orbit speed measured by static observer: β(3) = 0.5', () => {
    expect(circularOrbitLocalSpeed(3)).toBeCloseTo(0.5, 12);
    expect(circularOrbitLocalSpeed(6)).toBeCloseTo(Math.sqrt(1 / 10), 12);
    // 光子球で β → 1
    expect(circularOrbitLocalSpeed(1.5)).toBeCloseTo(1, 12);
  });

  it('raindrop proper time horizon → singularity τ = 2/3', () => {
    expect(rainHorizonToSingularityProperTime()).toBeCloseTo(2 / 3, 12);
    // 一般区間の式 τ = (2/3)(r₁^{3/2} − r₂^{3/2})（dr/dτ = −√(1/r) の積分）でも一致すること
    expect(rainProperTimeBetween(1, 0)).toBeCloseTo(2 / 3, 12);
    expect(rainProperTimeBetween(4, 1)).toBeCloseTo((2 / 3) * 7, 12);
  });

  it('maximal proper time horizon → singularity τ = π/2', () => {
    expect(maxHorizonToSingularityProperTime()).toBeCloseTo(Math.PI / 2, 12);
    expect(maxHorizonToSingularityProperTime()).toBeGreaterThan(rainHorizonToSingularityProperTime());
  });

  it('static proper acceleration a = 1 / (2 r² √(1 − 1/r))', () => {
    for (const r of [1.5, 2, 3, 10, 26]) {
      expect(staticProperAcceleration(r)).toBeCloseTo(1 / (2 * r * r * Math.sqrt(1 - 1 / r)), 12);
    }
    // 遠方ではニュートンの GM/r² = 1/(2r²) に一致
    expect(staticProperAcceleration(1e6) * 2 * 1e12).toBeCloseTo(1, 5);
    expect(Number.isNaN(staticProperAcceleration(0.9))).toBe(true);
  });

  it('radial tidal acceleration per unit length 2M/r³ = 1/r³', () => {
    expect(radialTidalAccelerationPerLength(2)).toBeCloseTo(1 / 8, 12);
  });

  it('circular orbit angular velocity Ω = √(M/r³)', () => {
    expect(circularOrbitAngularVelocity(8)).toBeCloseTo(Math.sqrt(0.5 / 512), 12);
  });
});

describe('SPEC §10.3 physical unit conversion', () => {
  it('R_s of 10 M☉ ≈ 29.5 km', () => {
    const rs = schwarzschildRadiusKm(10);
    expect(rs).toBeGreaterThan(29.4);
    expect(rs).toBeLessThan(29.6);
  });

  it('max horizon → singularity proper time of 10 M☉ ≈ 1.5 × 10⁻⁴ s', () => {
    const t = maxInteriorProperTimeSeconds(10);
    expect(t).toBeGreaterThan(1.45e-4);
    expect(t).toBeLessThan(1.6e-4);
  });

  it('same for Sgr A* (4 × 10⁶ M☉) ≈ 1 minute', () => {
    const t = maxInteriorProperTimeSeconds(4e6);
    expect(t).toBeGreaterThan(55);
    expect(t).toBeLessThan(65);
  });

  it('geometric acceleration → SI: Earth-like hover check (a_SI = a · c² / R_s)', () => {
    // 遠方の極限 a = 1/(2r²) → GM/r_SI²
    const m = 10;
    const r = 1e4; // [R_s]
    const rsM = schwarzschildRadiusKm(m) * 1000;
    const newton = (1.32712440018e20 * m) / (r * rsM) ** 2;
    expect(accelerationToSI(staticProperAcceleration(r), m) / newton).toBeCloseTo(1, 3);
  });
});

describe('SPEC §10.5 special-relativistic aberration & Doppler', () => {
  // 方向の定義：θ は観測者（または光源）の速度ベクトルと「光子の伝播方向」のなす角。
  it('boosted photon direction matches cos θ′ = (cos θ − β)/(1 − β cos θ)', () => {
    for (const beta of [0.1, 0.5, 0.9]) {
      for (const theta of [0.1, 0.7, 1.5, 2.4, 3.0]) {
        const k: Vec4 = [1, Math.cos(theta), Math.sin(theta), 0];
        const kp = boostFourVector(k, [beta, 0, 0]);
        // null ベクトルが保たれる
        expect(-kp[0] * kp[0] + kp[1] * kp[1] + kp[2] * kp[2] + kp[3] * kp[3]).toBeCloseTo(0, 12);
        expect(kp[1] / kp[0]).toBeCloseTo(aberrationCos(Math.cos(theta), beta), 12);
        // 周波数比 ν′/ν = γ(1 − β cos θ)
        expect(kp[0]).toBeCloseTo(lorentzFactor(beta) * (1 - beta * Math.cos(theta)), 12);
      }
    }
  });

  it('Doppler factor g = 1/(γ(1 − β cos θ)) for a moving emitter (θ: emitter velocity vs. photon direction in observer frame)', () => {
    for (const beta of [0.2, 0.6, 0.95]) {
      for (const theta of [0, 0.5, Math.PI / 2, 2.5, Math.PI]) {
        // 観測者系で光子は方向 n に進む（k = (1, n)）。光源は +x 方向に速度 β。
        const kObs: Vec4 = [1, Math.cos(theta), Math.sin(theta), 0];
        const kEmit = boostFourVector(kObs, [beta, 0, 0]); // 光源の静止系へ
        const g = kObs[0] / kEmit[0];
        expect(g).toBeCloseTo(dopplerFactor(beta, Math.cos(theta)), 12);
      }
    }
    // 接近（θ = 0）で青方偏移 √((1+β)/(1−β))
    expect(dopplerFactor(0.6, 1)).toBeCloseTo(2, 12);
    expect(dopplerFactor(0.6, -1)).toBeCloseTo(0.5, 12);
  });

  it('apparent source direction concentrates forward: cos θ′_src = (cos θ_src + β)/(1 + β cos θ_src)', () => {
    const beta = 0.4;
    for (const th of [0.2, 1.0, 2.2]) {
      const d: Float64Vec3 = [Math.cos(th), Math.sin(th), 0];
      const dp = aberrateSourceDirection(d, [beta, 0, 0]);
      expect(Math.hypot(...dp)).toBeCloseTo(1, 12);
      expect(dp[0]).toBeCloseTo((Math.cos(th) + beta) / (1 + beta * Math.cos(th)), 12);
      expect(dp[2]).toBeCloseTo(0, 12);
    }
  });

  it('I_ν/ν³ invariance: g³ B_ν(ν/g; T) = B_ν(ν; gT) and bolometric I ∝ g⁴', () => {
    const T = 7000;
    for (const g of [0.5, 0.8, 1.3, 2]) {
      for (const nu of [1e14, 5e14, 1e15]) {
        const lhs = g ** 3 * planckNu(nu / g, T);
        const rhs = planckNu(nu, g * T);
        expect(lhs / rhs).toBeCloseTo(1, 10);
      }
      // 数値積分で ∫B_ν dν ∝ T⁴（シュテファン＝ボルツマン）→ 輝度は g⁴ 倍
      const integrate = (temp: number) => {
        let s = 0;
        const n = 4000;
        const numax = 60 * 2.08366e10 * temp; // hν/kT ≈ 60 まで
        const dnu = numax / n;
        for (let i = 1; i < n; i++) s += planckNu(i * dnu, temp) * dnu;
        return s;
      };
      expect(integrate(g * T) / integrate(T)).toBeCloseTo(g ** 4, 3);
      // 光子数（∫B_ν/ν dν）は g³ でスケール
      const photons = (temp: number) => {
        let s = 0;
        const n = 4000;
        const numax = 60 * 2.08366e10 * temp;
        const dnu = numax / n;
        for (let i = 1; i < n; i++) s += (planckNu(i * dnu, temp) / (i * dnu)) * dnu;
        return s;
      };
      expect(photons(g * T) / photons(T)).toBeCloseTo(g ** 3, 3);
    }
  });
});

describe('Painlevé–Gullstrand river-model tetrads (Hamilton & Lisle 2008)', () => {
  const points: Float64Vec3[] = [
    [4, 0, 0],
    [0, 2.5, 1.2],
    [-10, 3, -7],
    [26, 1, 0.5],
    [0.6, 0.3, 0.2], // 地平面の内側でも雨滴系は正則
  ];

  it('river velocity v = −√(1/r) r̂', () => {
    const v = riverVelocity([4, 0, 0]);
    expect(v[0]).toBeCloseTo(-0.5, 12);
    expect(v[1]).toBeCloseTo(0, 15);
  });

  it('PG metric reduces to Minkowski far away and is regular at the horizon', () => {
    const g = pgMetric([1, 0, 0]);
    expect(g[0][0]).toBeCloseTo(0, 12); // g_TT = −1 + v² = 0 at r = 1（地平面）
    for (const row of g) for (const c of row) expect(Number.isFinite(c)).toBe(true);
    const far = pgMetric([1e8, 0, 0]);
    expect(far[0][0]).toBeCloseTo(-1, 6);
  });

  it('raindrop tetrad is orthonormal (η_ab) everywhere including r < 1', () => {
    for (const x of points) expectOrthonormal(x, raindropTetrad(x));
  });

  it('static tetrad (r > 1) is orthonormal, at rest in PG coordinates, and dτ/dT = √(1 − 1/r)', () => {
    for (const x of points.filter((p) => Math.hypot(...p) > 1)) {
      const t = staticTetrad(x);
      expectOrthonormal(x, t);
      expect(Math.hypot(t.u[1], t.u[2], t.u[3])).toBeLessThan(1e-12);
      const r = Math.hypot(...x);
      expect(1 / t.u[0]).toBeCloseTo(staticClockRate(r), 12);
    }
  });

  it('circular-orbit tetrad (r > 1.5): u·u = −1, dτ/dT = √(1 − 1.5/r), dφ/dT = Ω', () => {
    const normal: Float64Vec3 = [0, 1, 0];
    for (const r of [3, 6, 26]) {
      const x: Float64Vec3 = [r, 0, 0];
      const t = circularOrbitTetrad(x, normal);
      expectOrthonormal(x, t);
      expect(metricDot(x, t.u, t.u)).toBeCloseTo(-1, 12);
      expect(1 / t.u[0]).toBeCloseTo(circularOrbitClockRate(r), 12);
      // 速度方向 n × x = (0,1,0) × (r,0,0) = (0,0,−r)
      expect(t.u[3] / t.u[0]).toBeCloseTo(-r * circularOrbitAngularVelocity(r), 12);
    }
  });

  it('arbitrary boost of a tetrad keeps orthonormality', () => {
    const x: Float64Vec3 = [5, -2, 3];
    const base = staticTetrad(x);
    const t = boostedTetrad(base, [0.3, -0.5, 0.6]);
    expectOrthonormal(x, t, 1e-9);
  });

  it('gravitational blueshift of light from infinity seen by a static observer = 1/√(1 − 1/r), any direction', () => {
    for (const r of [1.2, 3, 10]) {
      const x: Float64Vec3 = [r, 0, 0];
      const t = staticTetrad(x);
      for (const dir of [
        [1, 0, 0],
        [0, 1, 0],
        [-0.6, 0, 0.8],
      ] as Float64Vec3[]) {
        const k = photonMomentumFromLocalDirection(x, t, dir);
        expect(metricDot(x, k, k)).toBeCloseTo(0, 12);
        const kLow = pgMetric(x).map((row) => row.reduce((s, gij, j) => s + gij * k[j], 0));
        const eInf = -kLow[0];
        expect(1 / eInf).toBeCloseTo(1 / staticClockRate(r), 10);
      }
    }
  });

  it('orbiting vs. static observer at the same event: SR aberration & Doppler with local β', () => {
    const r = 10;
    const x: Float64Vec3 = [r, 0, 0];
    const st = staticTetrad(x);
    const orb = circularOrbitTetrad(x, [0, 1, 0]); // 速度方向 −z
    const beta = circularOrbitLocalSpeed(r);
    for (const theta of [0.3, 1.2, 2.6]) {
      // 静止系で「光子の伝播方向」が −z から θ（光源方向は逆向き）
      const prop: Float64Vec3 = [Math.sin(theta), 0, -Math.cos(theta)];
      const toSource: Float64Vec3 = [-prop[0], -prop[1], -prop[2]];
      const k = photonMomentumFromLocalDirection(x, st, toSource);
      const cs = frameComponents(x, st, k); // 静止系の成分
      const co = frameComponents(x, orb, k); // 円軌道観測者系の成分
      expect(cs[0]).toBeCloseTo(1, 12);
      // 伝播方向と速度（−z）のなす角
      const cosS = -cs[3] / cs[0];
      const cosO = -co[3] / co[0];
      expect(cosS).toBeCloseTo(Math.cos(theta), 12);
      expect(cosO).toBeCloseTo(aberrationCos(cosS, beta), 10);
      expect(co[0] / cs[0]).toBeCloseTo(lorentzFactor(beta) * (1 - beta * cosS), 10);
      // 4 元速度の内積による周波数比 g = (k·u_obs)/(k·u_emit)
      expect(frequencyRatio(x, k, st.u, orb.u)).toBeCloseTo(co[0] / cs[0], 10);
    }
  });
});

describe('PG null geodesic integrator (GPU reference implementation)', () => {
  it('preserves the null constraint and separates capture / escape at b_crit', () => {
    const ro = 30;
    const make = (b: number) => {
      // 静止観測者 (r = 30) が BH 方向から角 α の方向を見る。sin α = (b/r)√(1 − 1/r)（MTW §25.6）
      const x: Float64Vec3 = [ro, 0, 0];
      const alpha = emissionAngleFromImpactParameter(ro, b);
      const dir: Float64Vec3 = [-Math.cos(alpha), Math.sin(alpha), 0];
      return integratePgNullGeodesic(x, null, { stepScale: 0.01, tetrad: staticTetrad(x), localDirection: dir });
    };
    const inner = make(CRITICAL_IMPACT_PARAMETER * 0.97);
    const outer = make(CRITICAL_IMPACT_PARAMETER * 1.03);
    expect(inner.fate).toBe('captured');
    expect(outer.fate).toBe('escaped');
    expect(Math.abs(outer.maxConstraintError)).toBeLessThan(1e-5);
  });

  it('agrees with the Binet-equation integrator for the swept angle (static observer at r = 10)', () => {
    const ro = 10;
    for (const alpha of [0.2, 0.6, 1.2, 2.0]) {
      const binet = integratePhotonOrbit(ro, alpha, { dPhi: 2e-4 });
      // 静止観測者が BH 方向から角 α の方向を見る（光線の逆追跡方向）
      const x: Float64Vec3 = [ro, 0, 0];
      const t = staticTetrad(x);
      const dir: Float64Vec3 = [-Math.cos(alpha), Math.sin(alpha), 0];
      const pg = integratePgNullGeodesic(x, null, { stepScale: 0.004, tetrad: t, localDirection: dir, escapeRadius: 2e4 });
      expect(pg.fate).toBe(binet.fate);
      if (binet.fate === 'escaped') {
        expect(pg.rMin).toBeCloseTo(binet.rMin, 3);
        // 漸近方向の方位角（無限遠までの残りの曲がりは r = 2e4 で ~1e-4 rad）
        expect(Math.abs(pg.sweptAngle - binet.deltaPhi)).toBeLessThan(2e-3);
      }
    }
  });

  it('weak-field deflection ≈ 2 R_s / b for large b', () => {
    const b = 400;
    const res = integratePgNullGeodesic([-4e4, b, 0], [1, 0, 0], { stepScale: 0.003, escapeRadius: 5e4 });
    expect(res.fate).toBe('escaped');
    const d = res.finalDirection;
    const deflection = Math.atan2(-d[1], d[0]);
    expect(deflection / (2 / b)).toBeCloseTo(1, 1);
  });
});

describe('Accretion disk temperature profile (Novikov–Thorne / Shakura–Sunyaev shape)', () => {
  it('T ∝ r^(−3/4)(1 − √(3/r))^(1/4) vanishes at ISCO and peaks at r = 49/12', () => {
    expect(novikovThorneProfile(3)).toBe(0);
    expect(DISK_PROFILE_PEAK_RADIUS).toBeCloseTo(49 / 12, 12);
    const p = novikovThorneProfile(DISK_PROFILE_PEAK_RADIUS);
    expect(novikovThorneProfile(DISK_PROFILE_PEAK_RADIUS - 0.05)).toBeLessThan(p);
    expect(novikovThorneProfile(DISK_PROFILE_PEAK_RADIUS + 0.05)).toBeLessThan(p);
  });

  it('peak physical temperature (Newtonian SS shape) scales as M^(−1/4) and is ~10⁶–10⁷ K for 10 M☉ at 0.1 L_Edd', () => {
    const t10 = shakuraSunyaevTemperatureK(DISK_PROFILE_PEAK_RADIUS, 10, 0.1);
    expect(t10).toBeGreaterThan(2e6);
    expect(t10).toBeLessThan(2e7);
    const t1e8 = shakuraSunyaevTemperatureK(DISK_PROFILE_PEAK_RADIUS, 1e8, 0.1);
    expect(t10 / t1e8).toBeCloseTo(1e7 ** 0.25, 6);
  });
});

// ─────────────────────────── SPEC v3.1 §10.1 追加項目 ───────────────────────────

describe('SPEC §10.1 Page & Thorne (1974) flux, Schwarzschild limit (R_s = 1)', () => {
  it('vanishes at the ISCO (r = 3) and inside it', () => {
    expect(pageThorneFluxFactor(3)).toBe(0);
    for (const r of [0.5, 1, 1.5, 2, 2.999]) expect(pageThorneFluxFactor(r)).toBe(0);
    expect(pageThorneTemperatureRatio(3)).toBe(0);
  });

  it('is smooth, positive and single-peaked outside the ISCO', () => {
    let prev = 0;
    let rising = true;
    let turns = 0;
    for (let i = 1; i <= 4000; i++) {
      const r = 3 + i * 0.01;
      const f = pageThorneFluxFactor(r);
      expect(Number.isFinite(f)).toBe(true);
      expect(f).toBeGreaterThan(0);
      if (rising && f < prev) {
        rising = false;
        turns++;
      } else if (!rising && f > prev) {
        turns++;
      }
      prev = f;
    }
    expect(turns).toBe(1); // 単峰
    const p = PAGE_THORNE_PEAK_RADIUS;
    expect(p).toBeGreaterThan(3);
    expect(p).toBeLessThan(8);
    const fp = pageThorneFluxFactor(p);
    expect(pageThorneFluxFactor(p - 0.02)).toBeLessThan(fp);
    expect(pageThorneFluxFactor(p + 0.02)).toBeLessThan(fp);
    expect(pageThorneTemperatureRatio(p)).toBeCloseTo(1, 10);
    // 相対論的円盤（ゼロトルク境界がより強い）のピークはニュートン形の 49/12 より外側
    expect(p).toBeGreaterThan(DISK_PROFILE_PEAK_RADIUS);
  });

  it('reduces to the Newtonian Shakura–Sunyaev flux F ∝ r⁻³ far away', () => {
    // 正規化：F(r)·r³ → 1（= 3GMṀ/(8πR³) を基準とした無次元量）。補正は O(r^(−1/2))。
    expect(pageThorneFluxFactor(1e6) * 1e18).toBeCloseTo(1, 2);
    // 内縁境界項込みの SS 解 r⁻³(1 − √(3/r)) との相対誤差は r^(−1/2) で減少し、r = 10⁵ で < 1%
    const ss = (r: number) => r ** -3 * (1 - Math.sqrt(3 / r));
    const rel = (r: number) => Math.abs(pageThorneFluxFactor(r) / ss(r) - 1);
    expect(rel(1e5)).toBeLessThan(0.01);
    expect(rel(1e3)).toBeLessThan(0.05);
    expect(rel(1e5)).toBeLessThan(rel(1e4));
    expect(rel(1e4)).toBeLessThan(rel(1e3));
    // 局所的な冪指数 d ln F / d ln r → −3
    const slope = (r: number) => (Math.log(pageThorneFluxFactor(r * 1.001)) - Math.log(pageThorneFluxFactor(r))) / Math.log(1.001);
    expect(Math.abs(slope(1e5) + 3)).toBeLessThan(0.01);
  });

  it('matches a direct numerical quadrature of Page & Thorne eq. (11b)', () => {
    // f = −Ω_,r /(E − ΩL)² ∫ (E − ΩL) L_,r dr  を M = 1 単位で台形則積分（独立な検算）
    const M = 0.5;
    const omega = (r: number) => Math.sqrt(M / r ** 3);
    const E = (r: number) => (1 - (2 * M) / r) / Math.sqrt(1 - (3 * M) / r);
    const L = (r: number) => Math.sqrt(M * r) / Math.sqrt(1 - (3 * M) / r);
    const fluxNumeric = (r: number) => {
      const n = 20000;
      let s = 0;
      const h = (r - 3) / n;
      for (let i = 0; i <= n; i++) {
        const ri = 3 + i * h;
        const dL = (L(ri + 1e-6) - L(ri - 1e-6)) / 2e-6;
        const w = i === 0 || i === n ? 0.5 : 1;
        s += w * (E(ri) - omega(ri) * L(ri)) * dL * h;
      }
      const dOmega = (omega(r + 1e-6) - omega(r - 1e-6)) / 2e-6;
      const f = (-dOmega / (E(r) - omega(r) * L(r)) ** 2) * s;
      // F = Ṁ f /(4π r)。ニュートン基準 3MṀ/(8π r³) で割る → F/F_N = 2 r² f /(3M)
      return ((2 * r * r * f) / (3 * M)) * r ** -3;
    };
    for (const r of [3.5, 5, 8.5, 20]) {
      expect(pageThorneFluxFactor(r) / fluxNumeric(r)).toBeCloseTo(1, 5);
    }
  });

  it('physical temperature: σT⁴ = 3GMṀ/(8πR³)·Q(r), T ∝ M^(−1/4), ~10⁷ K for 10 M☉', () => {
    const t10 = pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, 10, 0.1);
    expect(t10).toBeGreaterThan(2e6);
    expect(t10).toBeLessThan(2e7);
    expect(t10 / pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, 1e8, 0.1)).toBeCloseTo(1e7 ** 0.25, 6);
    expect(pageThorneTemperatureK(3, 10, 0.1)).toBe(0);
    // 温度比は物理温度の比と同一式
    const r = 6.2;
    expect(pageThorneTemperatureRatio(r)).toBeCloseTo(
      pageThorneTemperatureK(r, 1e8, 0.1) / pageThorneTemperatureK(PAGE_THORNE_PEAK_RADIUS, 1e8, 0.1),
      12,
    );
  });
});

describe('SPEC §10.1 Synge shadow, gravitational redshift, tidal acceleration', () => {
  it('Synge shadow angular radius sin α = (3√3/2)√(1 − 1/r)/r', () => {
    for (const r of [2, 3, 10, 26, 1000]) {
      expect(Math.sin(shadowAngularRadiusRad(r))).toBeCloseTo(((3 * Math.sqrt(3)) / 2) * Math.sqrt(1 - 1 / r) / r, 12);
    }
    expect(shadowAngularRadiusRad(1.5)).toBeCloseTo(Math.PI / 2, 10); // 光子球で半天球
    expect(shadowAngularRadiusRad(1.2)).toBeGreaterThan(Math.PI / 2); // 光子球の内側では影が半天球を超える
    expect(shadowAngularRadiusRad(1e6) * 1e6).toBeCloseTo(CRITICAL_IMPACT_PARAMETER, 4);
  });

  it('shadow edge agrees with the PG ray tracer (static observer at r = 10)', () => {
    const ro = 10;
    const x: Float64Vec3 = [ro, 0, 0];
    const alpha = shadowAngularRadiusRad(ro);
    const shoot = (a: number) =>
      integratePgNullGeodesic(x, null, { stepScale: 0.01, tetrad: staticTetrad(x), localDirection: [-Math.cos(a), Math.sin(a), 0] }).fate;
    expect(shoot(alpha * 0.995)).toBe('captured');
    expect(shoot(alpha * 1.005)).toBe('escaped');
  });

  it('gravitational redshift of a static source seen at infinity: g = √(1 − 1/r)', () => {
    for (const r of [1.1, 2, 3, 10, 100]) {
      expect(staticSourceRedshift(r)).toBeCloseTo(Math.sqrt(1 - 1 / r), 14);
      // PG 計量による独立な検算：静止光源の局所エネルギー 1 の光子 → E_∞ = −k_T
      const x: Float64Vec3 = [0, r, 0];
      const k = photonMomentumFromLocalDirection(x, staticTetrad(x), [0, -1, 0]);
      const kLow = pgMetric(x).map((row) => row.reduce((s, gij, j) => s + gij * k[j], 0));
      expect(-kLow[0]).toBeCloseTo(staticSourceRedshift(r), 12);
    }
    expect(staticSourceRedshift(1)).toBe(0);
    expect(Number.isNaN(staticSourceRedshift(0.5))).toBe(true);
  });

  it('tidal acceleration per unit length: radial 1/r³, transverse −1/(2r³)', () => {
    for (const r of [1.5, 3, 10]) {
      expect(radialTidalAccelerationPerLength(r)).toBeCloseTo(1 / r ** 3, 14);
      expect(transverseTidalAccelerationPerLength(r)).toBeCloseTo(-1 / (2 * r ** 3), 14);
      const T = tidalTensorInBoostedStaticFrame(r, [0, 0, 0]);
      expect(T[0][0]).toBeCloseTo(1 / r ** 3, 12);
      expect(T[1][1]).toBeCloseTo(-1 / (2 * r ** 3), 12);
      expect(T[2][2]).toBeCloseTo(-1 / (2 * r ** 3), 12);
      // 真空：トレースレス
      expect(T[0][0] + T[1][1] + T[2][2]).toBeCloseTo(0, 12);
    }
  });

  it('tidal tensor is invariant under radial boosts (free-fallers, raindrops)', () => {
    for (const r of [1.2, 3, 10]) {
      for (const beta of [-0.9, -Math.sqrt(1 / r), 0.3, 0.8]) {
        const T = tidalTensorInBoostedStaticFrame(r, [beta, 0, 0]);
        expect(T[0][0]).toBeCloseTo(1 / r ** 3, 10);
        expect(T[1][1]).toBeCloseTo(-1 / (2 * r ** 3), 10);
        expect(T[2][2]).toBeCloseTo(-1 / (2 * r ** 3), 10);
        expect(T[0][1]).toBeCloseTo(0, 10);
        expect(T[1][2]).toBeCloseTo(0, 10);
      }
    }
    // 対照：横方向のブーストでは不変ではない（磁気成分が混ざる）
    const Tt = tidalTensorInBoostedStaticFrame(3, [0, 0.6, 0]);
    expect(Math.abs(Tt[0][0] - 1 / 27)).toBeGreaterThan(1e-3);
  });
});

describe('SPEC §10.1 radial drop from rest (cycloid)', () => {
  it('r(η) = r₀(1 + cos η)/2, τ(η) = (r₀^(3/2)/2)(η + sin η); r₀ = 1, η = π → τ = π/2, r = 0', () => {
    expect(dropFromRestRadius(1, Math.PI)).toBeCloseTo(0, 14);
    expect(dropFromRestProperTime(1, Math.PI)).toBeCloseTo(Math.PI / 2, 14);
    expect(dropFromRestProperTime(1, Math.PI)).toBeCloseTo(maxHorizonToSingularityProperTime(), 14);
    expect(dropFromRestRadius(7, 0)).toBe(7);
    expect(dropFromRestProperTime(7, 0)).toBe(0);
  });

  it('satisfies the radial geodesic equation d²r/dτ² = −M/r² = −1/(2r²) (RK4 cross-check)', () => {
    for (const r0 of [1, 4, 25]) {
      // RK4 で (r, dr/dτ) を τ について積分し、サイクロイドの τ(η) で比較
      let r = r0;
      let v = 0;
      let tau = 0;
      const etaEnd = 2.6;
      const tauEnd = dropFromRestProperTime(r0, etaEnd);
      const n = 20000;
      const h = tauEnd / n;
      const acc = (rr: number) => -1 / (2 * rr * rr);
      for (let i = 0; i < n; i++) {
        const k1r = v;
        const k1v = acc(r);
        const k2r = v + 0.5 * h * k1v;
        const k2v = acc(r + 0.5 * h * k1r);
        const k3r = v + 0.5 * h * k2v;
        const k3v = acc(r + 0.5 * h * k2r);
        const k4r = v + h * k3v;
        const k4v = acc(r + h * k3r);
        r += (h / 6) * (k1r + 2 * k2r + 2 * k3r + k4r);
        v += (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
        tau += h;
      }
      expect(tau).toBeCloseTo(tauEnd, 10);
      expect(r / dropFromRestRadius(r0, etaEnd)).toBeCloseTo(1, 6);
      // 第一積分 (dr/dτ)² = 1/r − 1/r₀
      expect(v * v).toBeCloseTo(1 / r - 1 / r0, 6);
    }
  });
});

describe('SPEC §10.1 light bending angle', () => {
  it('periapsis from impact parameter: b² = P³/(P − 1); P(b_crit) = 1.5', () => {
    expect(periapsisFromImpactParameter(CRITICAL_IMPACT_PARAMETER)).toBeCloseTo(1.5, 6);
    for (const b of [2.7, 3.5, 10, 1000]) {
      const P = periapsisFromImpactParameter(b);
      expect((P ** 3 / (P - 1)) / (b * b)).toBeCloseTo(1, 12);
    }
  });

  it('weak field: exact elliptic-integral deflection ≈ 2/b + 15π/(16b²)', () => {
    for (const b of [200, 1000]) {
      const approx = weakFieldDeflection(b);
      expect(approx).toBeCloseTo(2 / b + (15 * Math.PI) / (16 * b * b), 15);
      // 次の項 (16/3)/b³ 程度の差に収まる（2 次の項 ~15π/(16b²) よりも十分小さい）
      expect(Math.abs(exactDeflectionAngle(b) - approx)).toBeLessThan(8 / b ** 3);
      expect(Math.abs(exactDeflectionAngle(b) - 2 / b)).toBeGreaterThan((15 * Math.PI) / (16 * b * b) * 0.9);
    }
  });

  it('strong field (b = 2.7, 3.5): exact elliptic integral matches the Binet and PG integrators', () => {
    for (const b of [2.7, 3.5]) {
      const exact = exactDeflectionAngle(b);
      expect(exact).toBeGreaterThan(0.8);
      // (1) PG 測地線：遠方から +x 方向に入射し、位置ベクトルが掃いた角 = π + Δφ（端の補正 ~b/X）
      // 保存量 L = |x × q| = b（E = 1）となるよう、PG の川の速度による q の伸縮 Q を考慮して入射オフセット y を決める
      const X = 2e4;
      let y = b;
      for (let i = 0; i < 6; i++) y = b / covectorFromDirection([-X, y, 0], [1, 0, 0])[0];
      const pg = integratePgNullGeodesic([-X, y, 0], [1, 0, 0], { stepScale: 0.002, escapeRadius: 2.5e4 });
      expect(pg.fate).toBe('escaped');
      expect(pg.rMin).toBeCloseTo(periapsisFromImpactParameter(b), 3);
      expect(Math.abs(pg.sweptAngle - Math.PI - exact)).toBeLessThan(1e-3);
      // (2) Binet 方程式：遠方の静止観測者（r = 2e4）から射出、Δφ_total = π + Δφ
      const ro = 2e4;
      const binet = integratePhotonOrbit(ro, emissionAngleFromImpactParameter(ro, b), { dPhi: 2e-4 });
      expect(binet.fate).toBe('escaped');
      expect(Math.abs(binet.deltaPhi - Math.PI - exact)).toBeLessThan(1e-3);
    }
  });
});

describe('SPEC §10.1 PG geodesic conserved quantities (CPU reference)', () => {
  it('null condition |k·k|, energy E and angular momentum L = |x × q| conserved to < 1e-6', () => {
    const x: Float64Vec3 = [30, 0, 0];
    for (const alphaDeg of [5, 9.5, 20, 60]) {
      const a = (alphaDeg * Math.PI) / 180;
      const res = integratePgNullGeodesic(x, null, {
        stepScale: 0.005,
        tetrad: staticTetrad(x),
        localDirection: [-Math.cos(a), Math.sin(a) * 0.8, Math.sin(a) * 0.6],
      });
      expect(res.maxConstraintError).toBeLessThan(1e-6);
      expect(res.maxEnergyError).toBeLessThan(1e-6);
      expect(res.maxAngularMomentumError).toBeLessThan(1e-6);
    }
  });
});

// ═══════════════════════════ Milestone 1B：地平面貫通・自由落下・ホバリング比較 ═══════════════════════════

/** 結果オブジェクトの数値フィールドに NaN が無いこと */
function expectNoNaN(obj: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') expect(Number.isNaN(v), k).toBe(false);
    if (Array.isArray(v)) for (const c of v) expect(Number.isNaN(c as number), k).toBe(false);
  }
}

describe('1B: unnormalised (E_∞, q) PG Hamiltonian', () => {
  it('reduces exactly to the E = 1 form when eInf = 1 and is homogeneous in (E_∞, q)', () => {
    const x: Float64Vec3 = [3.2, -1.1, 0.7];
    const q: Float64Vec3 = [0.3, 0.8, -0.2];
    const d1 = pgRayDerivatives(x, q);
    const d1b = pgRayDerivatives(x, q, 1);
    expect(d1b.dx).toEqual(d1.dx);
    expect(d1b.dq).toEqual(d1.dq);
    expect(d1b.a).toBe(d1.a);
    // (E, q) → (sE, sq)：dx → s dx、dq → s² dq（λ の再定義だけで同じ光線）
    const s = 0.37;
    const ds = pgRayDerivatives(x, [s * q[0], s * q[1], s * q[2]], s);
    for (let i = 0; i < 3; i++) {
      expect(ds.dx[i]).toBeCloseTo(s * d1.dx[i], 14);
      expect(ds.dq[i]).toBeCloseTo(s * s * d1.dq[i], 14);
    }
    // E_∞ ≤ 0 でも右辺は有限
    for (const e of [0, -0.4]) {
      const d = pgRayDerivatives([0.5, 0.1, 0], [0.2, 0.3, 0], e);
      expectNoNaN(d as unknown as Record<string, unknown>);
    }
  });

  it('initialRayFromTetrad returns the unnormalised covector q = −k_spatial, E_∞ = −k_T, and the null constraint holds', () => {
    for (const r of [0.25, 0.5, 1, 3]) {
      const x: Float64Vec3 = [r, 0, 0];
      const t = raindropTetrad(x);
      for (const th of [0, 1.2, 2.5, Math.PI]) {
        const dir: Float64Vec3 = [Math.cos(th), Math.sin(th), 0];
        const init = initialRayFromTetrad(x, t, dir);
        const kl = lowerIndex(x, photonMomentumFromLocalDirection(x, t, dir));
        expect(init.eInf).toBeCloseTo(-kl[0], 14);
        expect(init.q[0]).toBeCloseTo(-kl[1], 14);
        // 雨滴系では E_∞ = 1 + √(1/r) cos θ（cos θ：光源方向と外向き動径のなす角）
        expect(init.eInf).toBeCloseTo(1 + Math.cos(th) / Math.sqrt(r), 12);
        expect(Math.abs(pgConstraint(x, init.q, init.eInf))).toBeLessThan(1e-12);
        expect(pgEnergy(x, init.q)).toBeCloseTo(init.eInf, 12);
        expect(Number.isNaN(init.gObs)).toBe(false);
      }
    }
  });
});

describe('1B: horizon-penetrating PG geodesics (observer inside r = 1)', () => {
  it('outward-looking rays from r_obs = 0.8, 0.5, 0.25 cross r = 1 outward and escape; |k·k|, E, L errors < 1e-6', () => {
    for (const rObs of [0.8, 0.5, 0.25]) {
      const x: Float64Vec3 = [rObs * 0.6, rObs * 0.8, 0];
      const rHat: Float64Vec3 = [0.6, 0.8, 0];
      const side: Float64Vec3 = [-0.8, 0.6, 0];
      for (const th of [0, 0.5, 1.0, Math.PI / 2]) {
        const dir: Float64Vec3 = [
          Math.cos(th) * rHat[0] + Math.sin(th) * side[0],
          Math.cos(th) * rHat[1] + Math.sin(th) * side[1],
          Math.sin(th) * 0,
        ];
        const t = raindropTetrad(x);
        const init = initialRayFromTetrad(x, t, dir);
        expect(init.eInf).toBeGreaterThan(0);
        const res = integratePgNullGeodesic(x, null, { stepScale: 0.004, tetrad: t, localDirection: dir });
        expect(res.fate).toBe('escaped');
        expect(res.maxConstraintError).toBeLessThan(1e-6);
        expect(res.maxEnergyError).toBeLessThan(1e-6);
        expect(res.maxAngularMomentumError).toBeLessThan(1e-6);
        expect(res.gObs).toBeCloseTo(1 / init.eInf, 12);
        expectNoNaN(res as unknown as Record<string, unknown>);
      }
    }
  });

  it('critical (E_∞ = 0) and E_∞ < 0 directions are captured safely without NaN or division by zero', () => {
    for (const rObs of [0.8, 0.5, 0.25]) {
      const x: Float64Vec3 = [rObs, 0, 0];
      const t = raindropTetrad(x);
      // cos θ = −√r で E_∞ = 0（臨界角）、それより内向きで E_∞ < 0
      const c = -Math.sqrt(rObs);
      const dirs: Float64Vec3[] = [
        [c, Math.sqrt(1 - c * c), 0],
        [-1, 0, 0],
        [-0.98, 0.15, Math.sqrt(1 - 0.98 * 0.98 - 0.15 * 0.15)],
      ];
      for (const dir of dirs) {
        const res = integratePgNullGeodesic(x, null, { stepScale: 0.01, tetrad: t, localDirection: dir });
        expect(res.fate).toBe('captured');
        expectNoNaN(res as unknown as Record<string, unknown>);
      }
    }
  });

  it('E_∞ > 0 but b = L/E_∞ > b_crit from inside: asymptotes to the past horizon → captured (dark), no NaN', () => {
    const rObs = 0.8;
    const x: Float64Vec3 = [rObs, 0, 0];
    const t = raindropTetrad(x);
    const c = -0.85; // E = 1 − 0.85/√0.8 ≈ 0.05、L = r sin θ ≈ 0.42 → b ≈ 8 > b_crit
    const dir: Float64Vec3 = [c, Math.sqrt(1 - c * c), 0];
    const init = initialRayFromTetrad(x, t, dir);
    expect(init.eInf).toBeGreaterThan(0);
    const res = integratePgNullGeodesic(x, null, { stepScale: 0.01, tetrad: t, localDirection: dir });
    expect(res.fate).toBe('captured');
    expectNoNaN(res as unknown as Record<string, unknown>);
  });

  it('gObs and the escape direction change continuously across r_obs = 1.10 … 0.90 (no jump at r = 1)', () => {
    const radii = [1.1, 1.05, 1.0, 0.95, 0.9];
    const observers: { name: string; tetrad: (x: Float64Vec3) => Tetrad }[] = [
      { name: 'raindrop', tetrad: (x) => raindropTetrad(x) },
      { name: 'drop from rest r0 = 3', tetrad: (x) => freeFallFromRestTetrad(x, 3) },
    ];
    for (const obs of observers) {
      for (const th of [0.3, 1.0, 1.6]) {
        const dir: Float64Vec3 = [Math.cos(th), Math.sin(th), 0];
        const g: number[] = [];
        const d: Float64Vec3[] = [];
        for (const r of radii) {
          const x: Float64Vec3 = [r, 0, 0];
          const res = integratePgNullGeodesic(x, null, { stepScale: 0.004, tetrad: obs.tetrad(x), localDirection: dir, escapeRadius: 400 });
          expect(res.fate, `${obs.name} θ=${th} r=${r}`).toBe('escaped');
          g.push(res.gObs);
          d.push(res.finalDirection);
        }
        const dg = g.slice(1).map((v, i) => Math.abs(v - g[i]));
        const dd = d.slice(1).map((v, i) => Math.hypot(v[0] - d[i][0], v[1] - d[i][1], v[2] - d[i][2]));
        // 中央の 2 区間（1.05→1.00→0.95）が外側の区間（1.10→1.05, 0.95→0.90）に比べて突出しない
        const outerG = Math.max(dg[0], dg[3]);
        const outerD = Math.max(dd[0], dd[3]);
        expect(Math.max(dg[1], dg[2]), `${obs.name} gObs θ=${th}`).toBeLessThan(3 * outerG + 1e-9);
        expect(Math.max(dd[1], dd[2]), `${obs.name} dir θ=${th}`).toBeLessThan(3 * outerD + 1e-6);
        expect(Math.max(...dd)).toBeLessThan(0.2);
      }
    }
  });
});

describe('1B: tetrad of an observer dropped from rest at r₀ (cycloid)', () => {
  const uT = (r: number, r0: number) =>
    (1 + 1 / r - 1 / r0) / (Math.sqrt(1 - 1 / r0) + Math.sqrt((1 / r) * (1 / r - 1 / r0)));

  it('closed form u^T (regular at r = 1) and v_rel relative to the raindrop', () => {
    for (const r0 of [1.05, 2.2, 5, 15]) {
      for (const r of [r0, (r0 + 1) / 2, 1, 0.5, 0.12]) {
        expect(freeFallFromRestFourVelocityT(r, r0)).toBeCloseTo(uT(r, r0), 12);
        const ut = uT(r, r0);
        const vrel = (Math.sqrt(1 / r) * ut - Math.sqrt(Math.max(0, 1 / r - 1 / r0))) / ut;
        expect(freeFallFromRestRelativeSpeed(r, r0)).toBeCloseTo(vrel, 12);
      }
      // r = r₀ で静止：雨滴系に対して外向きに √(1/r₀)
      expect(freeFallFromRestRelativeSpeed(r0, r0)).toBeCloseTo(Math.sqrt(1 / r0), 12);
    }
    // r₀ → ∞ で雨滴（u^T = 1、相対速度 0）
    expect(freeFallFromRestFourVelocityT(0.7, Infinity)).toBeCloseTo(1, 14);
    expect(freeFallFromRestRelativeSpeed(0.7, Infinity)).toBeCloseTo(0, 14);
  });

  it('is orthonormal (u·u = −1, e_i·e_j = δ_ij) at r = r₀, r = 1, r = 0.5 and r₀ → ∞, with no NaN', () => {
    for (const r0 of [1.05, 2.2, 5, 15, Infinity]) {
      for (const r of [Number.isFinite(r0) ? r0 : 7, 1, 0.5]) {
        const x: Float64Vec3 = [r * 0.48, r * 0.6, r * 0.64];
        const t = freeFallFromRestTetrad(x, r0);
        for (const v of [t.u, ...t.e]) for (const c of v) expect(Number.isNaN(c)).toBe(false);
        expectOrthonormal(x, t, 1e-10);
        expect(metricDot(x, t.u, t.u)).toBeCloseTo(-1, 12);
        // 保存エネルギー u_T = −√(1 − 1/r₀)（静止落下の比エネルギー）
        expect(-lowerIndex(x, t.u)[0]).toBeCloseTo(freeFallFromRestEnergy(r0), 12);
        // 動径速度 u^r = −√(1/r − 1/r₀)
        const ur = (t.u[1] * x[0] + t.u[2] * x[1] + t.u[3] * x[2]) / r;
        expect(ur).toBeCloseTo(-Math.sqrt(Math.max(0, 1 / r - (Number.isFinite(r0) ? 1 / r0 : 0))), 12);
        expect(t.u[0]).toBeCloseTo(freeFallFromRestFourVelocityT(r, r0), 12);
      }
    }
  });

  it('coincides with the static tetrad at r = r₀ and with the raindrop tetrad for r₀ → ∞', () => {
    for (const r0 of [1.05, 2.2, 6]) {
      const x: Float64Vec3 = [0, r0, 0];
      const a = freeFallFromRestTetrad(x, r0);
      const b = staticTetrad(x);
      for (let m = 0; m < 4; m++) {
        expect(a.u[m]).toBeCloseTo(b.u[m], 10);
        for (let i = 0; i < 3; i++) expect(a.e[i][m]).toBeCloseTo(b.e[i][m], 10);
      }
    }
    const x: Float64Vec3 = [0.3, 0.2, -0.4];
    const a = freeFallFromRestTetrad(x, Infinity);
    const b = raindropTetrad(x);
    for (let m = 0; m < 4; m++) {
      expect(a.u[m]).toBeCloseTo(b.u[m], 14);
      for (let i = 0; i < 3; i++) expect(a.e[i][m]).toBeCloseTo(b.e[i][m], 14);
    }
  });

  it('PG time vs Schwarzschild time: dT/dτ = dt/dτ + √(1/r)/(1 − 1/r) dr/dτ (r > 1)', () => {
    for (const r0 of [2.2, 5]) {
      for (const r of [r0 * 0.9, 1.6, 1.2]) {
        const e = Math.sqrt(1 - 1 / r0);
        const dtdtau = e / (1 - 1 / r);
        const drdtau = -Math.sqrt(1 / r - 1 / r0);
        expect(freeFallFromRestFourVelocityT(r, r0)).toBeCloseTo(dtdtau + (Math.sqrt(1 / r) / (1 - 1 / r)) * drdtau, 10);
        // 静的時計（t）に対する落下者の時計の進み dτ/dt = (1 − 1/r)/ẽ
        expect(freeFallSchwarzschildClockRate(r, r0)).toBeCloseTo(1 / dtdtau, 12);
      }
    }
    expect(Number.isNaN(freeFallSchwarzschildClockRate(0.8, 3))).toBe(true);
  });
});

describe('1B: hover vs free-fall proper time (split-screen acceptance, SPEC §10.1 cycloid)', () => {
  /** 決定的な疑似乱数（LCG） */
  function lcg(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  /** 独立な参照：dT/dη = u^T(r(η)) · dτ/dη を複合シンプソン則で積分（実装の RK4 とは別手法） */
  function referenceT(r0: number, eta: number, n = 4000): number {
    const f = (e: number) => {
      const r = 0.5 * r0 * (1 + Math.cos(e));
      const ut = (1 + 1 / r - 1 / r0) / (Math.sqrt(1 - 1 / r0) + Math.sqrt((1 / r) * Math.max(0, 1 / r - 1 / r0)));
      return ut * 0.5 * r0 ** 1.5 * (1 + Math.cos(e));
    };
    const h = eta / n;
    let s = f(0) + f(eta);
    for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(i * h);
    return (s * h) / 3;
  }
  function referenceEta(r0: number, T: number, etaMax: number): number {
    let a = 0;
    let b = etaMax;
    for (let i = 0; i < 60; i++) {
      const m = 0.5 * (a + b);
      if (referenceT(r0, m) < T) a = m;
      else b = m;
    }
    return 0.5 * (a + b);
  }

  it('exterior: PG time from MTW eq. (31.10) closed form agrees with the Simpson reference', () => {
    const r0 = 5;
    for (const eta of [0.5, 1.2, 1.8]) {
      const r = dropFromRestRadius(r0, eta);
      expect(r).toBeGreaterThan(1);
      const s = Math.sqrt(r0 - 1);
      const tan = Math.tan(eta / 2);
      const tSch = Math.log(Math.abs((s + tan) / (s - tan))) + s * (eta + (r0 / 2) * (eta + Math.sin(eta)));
      const pg = (rr: number) => 2 * Math.sqrt(rr) + Math.log(Math.abs((Math.sqrt(rr) - 1) / (Math.sqrt(rr) + 1)));
      const T = tSch + pg(r) - pg(r0);
      expect(referenceT(r0, eta) / T).toBeCloseTo(1, 9);
      expect(freeFallCoordinateTimeAtEta(r0, eta) / T).toBeCloseTo(1, 9);
    }
  });

  it('random coordinate-time steps reproduce τ_hover = √(1 − 1/r₀)ΔT and the cycloid τ_fall (rel. err < 1e-5), through the horizon', () => {
    for (const r0 of [1.05, 2.2, 5, 15]) {
      const etaStop = freeFallEtaAtRadius(r0, 0.12);
      const Tstop = freeFallCoordinateTimeAtEta(r0, etaStop);
      const Th = freeFallCoordinateTimeAtEta(r0, freeFallEtaAtRadius(r0, 1));
      // 外部 2 点・地平面の内側 2 点（地平面→r = 0.12 の区間の 50% と 98%）
      const targets = [0.3 * Th, 0.9 * Th, Th + 0.5 * (Tstop - Th), Th + 0.98 * (Tstop - Th)];
      for (const [k, Ttarget] of targets.entries()) {
        const frac = k >= 2 ? 0.98 : 0;
        const rnd = lcg(Math.round(r0 * 1000 + k * 100));
        let st = createFreeFallFromRest(r0);
        let tauHover = 0;
        let crossed = false;
        while (st.T < Ttarget - 1e-15) {
          const dT = Math.min(Ttarget - st.T, (0.002 + 0.05 * rnd()) * r0 ** 1.5);
          st = advanceFreeFallFromRest(st, dT);
          tauHover += staticClockRate(r0) * dT;
          if (st.r <= 1) crossed = true;
          expect(Number.isNaN(st.r) || Number.isNaN(st.tau) || Number.isNaN(st.eta)).toBe(false);
        }
        expect(st.T).toBeCloseTo(Ttarget, 12);
        const etaRef = referenceEta(r0, Ttarget, etaStop * 1.01);
        const tauRef = dropFromRestProperTime(r0, etaRef);
        const rRef = dropFromRestRadius(r0, etaRef);
        expect(Math.abs(st.tau / tauRef - 1)).toBeLessThan(1e-5);
        expect(Math.abs(st.r / rRef - 1)).toBeLessThan(1e-5);
        expect(Math.abs(tauHover / (Math.sqrt(1 - 1 / r0) * Ttarget) - 1)).toBeLessThan(1e-12);
        // 分割比較の固有時間差 Δτ = τ_hover − τ_fall（受け入れ基準：相対誤差 < 1e-3）
        const dTauRef = Math.sqrt(1 - 1 / r0) * Ttarget - tauRef;
        expect(Math.abs((tauHover - st.tau) - dTauRef)).toBeLessThan(1e-3 * Math.max(Math.abs(dTauRef), 1e-3 * tauRef));
        if (frac === 0.98) expect(crossed).toBe(true);
      }
    }
  });

  it('r₀ = 1 limit: horizon → singularity proper time π/2; state stops at the requested radius', () => {
    expect(dropFromRestProperTime(1, freeFallEtaAtRadius(1, 0))).toBeCloseTo(Math.PI / 2, 12);
    const r0 = 2.2;
    let st = createFreeFallFromRest(r0);
    const Tstop = freeFallCoordinateTimeAtEta(r0, freeFallEtaAtRadius(r0, 0.12));
    for (let i = 0; i < 2000 && st.r > 0.12; i++) st = advanceFreeFallFromRest(st, Tstop / 500, 0.12);
    expect(st.r).toBeCloseTo(0.12, 9);
    expect(st.tau).toBeCloseTo(dropFromRestProperTime(r0, freeFallEtaAtRadius(r0, 0.12)), 9);
    // 停止後に進めても特異点へ行かない
    const st2 = advanceFreeFallFromRest(st, 10, 0.12);
    expect(st2.r).toBeCloseTo(0.12, 12);
  });
});

describe('1B: hovering blueshift clamp and reference frame for β (SPEC §3, §5.2)', () => {
  it('blueshift 1/√(1 − 1/r) is clamped at the display limit with a divergence flag', () => {
    const a = clampedHoverBlueshift(2);
    expect(a.value).toBeCloseTo(Math.SQRT2, 12);
    expect(a.diverged).toBe(false);
    expect(a.defined).toBe(true);
    const b = clampedHoverBlueshift(1 + 1e-7);
    expect(b.value).toBe(1000);
    expect(b.diverged).toBe(true);
    for (const r of [1, 0.5, 0]) {
      const c = clampedHoverBlueshift(r);
      expect(c.value).toBe(1000);
      expect(c.diverged).toBe(true);
      expect(c.defined).toBe(false);
    }
    expect(clampedHoverBlueshift(1.0001, 50).value).toBe(50);
    expect(clampedHoverBlueshift(1.05).value).toBeCloseTo(1 / Math.sqrt(1 - 1 / 1.05), 12);
  });

  it('β reference switches from the static frame to the raindrop frame at r ≤ 1', () => {
    expect(betaReferenceFrame(3)).toBe('static');
    expect(betaReferenceFrame(1.0001)).toBe('static');
    expect(betaReferenceFrame(1)).toBe('raindrop');
    expect(betaReferenceFrame(0.3)).toBe('raindrop');
  });

  it('relative speeds: static vs raindrop = √(1/r); free-faller vs static → 1 at the horizon; vs raindrop finite inside', () => {
    for (const r of [1.2, 3, 10]) {
      const x: Float64Vec3 = [0, 0, r];
      expect(relativeSpeedToRaindrop(staticTetrad(x), x)).toBeCloseTo(Math.sqrt(1 / r), 12);
      expect(relativeSpeedToRaindrop(raindropTetrad(x), x)).toBeCloseTo(0, 14);
      expect(relativeSpeedToStatic(raindropTetrad(x), x)).toBeCloseTo(Math.sqrt(1 / r), 12);
      // 静止落下者が静止観測者に対して持つ速さ β = u^r̂/u^t̂ = |u^r|/ẽ = √((1/r − 1/r₀)/(1 − 1/r₀))（r₀ = 15）
      const t = freeFallFromRestTetrad(x, 15);
      expect(relativeSpeedToStatic(t, x)).toBeCloseTo(Math.sqrt((1 / r - 1 / 15) / (1 - 1 / 15)), 10);
    }
    expect(Number.isNaN(relativeSpeedToStatic(raindropTetrad([0.5, 0, 0]), [0.5, 0, 0]))).toBe(true);
    for (const r of [1, 0.5, 0.15]) {
      const x: Float64Vec3 = [r, 0, 0];
      const b = relativeSpeedToRaindrop(freeFallFromRestTetrad(x, 2.2), x);
      expect(b).toBeCloseTo(Math.abs(freeFallFromRestRelativeSpeed(r, 2.2)), 10);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(1);
    }
  });
});
