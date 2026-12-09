/**
 * Milestone 3B：N 体積分器・ポストニュートン補正・TDE・重力波チャープ音の検証（SPEC §10.4, §10.5, §12）。
 * 理論値との照合。実装より先に書いたテスト。
 */
import { describe, expect, it } from 'vitest';
import { GwChirpAudio, gwChirpAudioParams } from '../src/audio/gwChirpAudio';
import {
  DormandPrince45Integrator,
  NewtonianGravity,
  Yoshida4Integrator,
  angularMomentum,
  cloneState,
  createState,
  keplerOrbitState,
  keplerPeriod,
  separation,
  totalEnergy,
  type NBodyIntegrator,
  type NBodyState,
} from '../src/physics/nbodyIntegrators';
import {
  FIGURE_EIGHT,
  MERCURY,
  PostNewtonianGravity,
  arcsecPerCentury,
  circularBinaryState,
  figureEightState,
  gwFrequency,
  measurePeriapsisAdvance,
  petersDaDt,
  petersSeparation,
  precessionPerOrbit,
} from '../src/physics/postNewtonian';
import {
  boundFraction,
  energySpread,
  fallbackRate,
  fallbackTimeSec,
  generateDebris,
  hillsMassSolar,
  horizonRadiusM,
  keplerFromPeriapsis,
  tdeOutcome,
  tidalRadiusM,
  TDE_DEBRIS_COUNT,
} from '../src/physics/tde';

const dp = (force = new NewtonianGravity(1)) => new DormandPrince45Integrator(force, { rtol: 1e-12, atol: 1e-14 });

/** +x 軸（近点方向）へ戻る時刻を線形補間で測る */
function measurePeriod(state: NBodyState, integrator: NBodyIntegrator, chunk: number): number {
  const rel = () => ({ x: state.x[1] - state.x[0], y: state.y[1] - state.y[0], vx: state.vx[1] - state.vx[0], vy: state.vy[1] - state.vy[0] });
  let prev = rel();
  let prevT = state.time;
  for (let i = 0; i < 100000; i++) {
    integrator.advance(state, chunk);
    const cur = rel();
    if (prev.y < 0 && cur.y >= 0 && cur.x > 0) {
      // y(t) の 3 次エルミート補間の根（Newton 法）
      const h = state.time - prevT;
      let s = -prev.y / (cur.y - prev.y);
      for (let k = 0; k < 8; k++) {
        const s2 = s * s;
        const s3 = s2 * s;
        const y = (2 * s3 - 3 * s2 + 1) * prev.y + (s3 - 2 * s2 + s) * h * prev.vy + (-2 * s3 + 3 * s2) * cur.y + (s3 - s2) * h * cur.vy;
        const dy = (6 * s2 - 6 * s) * prev.y + (3 * s2 - 4 * s + 1) * h * prev.vy + (-6 * s2 + 6 * s) * cur.y + (3 * s2 - 2 * s) * h * cur.vy;
        s -= y / dy;
      }
      return prevT + s * h;
    }
    prev = cur;
    prevT = state.time;
  }
  throw new Error('no period found');
}

function conservationErrors(state: NBodyState, integrator: NBodyIntegrator, duration: number, samples: number) {
  const e0 = totalEnergy(state, 1);
  const l0 = angularMomentum(state)[2];
  let maxE = 0;
  let maxL = 0;
  for (let i = 0; i < samples; i++) {
    integrator.advance(state, duration / samples);
    maxE = Math.max(maxE, Math.abs((totalEnergy(state, 1) - e0) / e0));
    maxL = Math.max(maxL, Math.abs((angularMomentum(state)[2] - l0) / l0));
  }
  return { maxE, maxL };
}

describe('N-body SoA state (SPEC §8.1)', () => {
  it('stores the state in Float64Array', () => {
    const s = createState([{ mass: 1, position: [0, 0, 0], velocity: [0, 0, 0] }]);
    expect(s.count).toBe(1);
    expect(s.time).toBe(0);
    for (const a of [s.mass, s.x, s.y, s.z, s.vx, s.vy, s.vz]) expect(a).toBeInstanceOf(Float64Array);
    const c = cloneState(s);
    c.x[0] = 5;
    expect(s.x[0]).toBe(0);
  });
});

describe('integrator separation (SPEC §12)', () => {
  it('the symplectic integrator refuses dissipative or velocity-dependent forces', () => {
    const pn = new PostNewtonianGravity({ G: 1, c: 100, onePN: true, radiationReaction: false });
    const rr = new PostNewtonianGravity({ G: 1, c: 100, onePN: false, radiationReaction: true });
    expect(() => new Yoshida4Integrator(pn, 0.01)).toThrow();
    expect(() => new Yoshida4Integrator(rr, 0.01)).toThrow();
    expect(rr.dissipative).toBe(true);
    expect(pn.velocityDependent).toBe(true);
    expect(new NewtonianGravity(1).velocityDependent).toBe(false);
    // 両補正を切った PN モデルは保存系
    const off = new PostNewtonianGravity({ G: 1, c: 100, onePN: false, radiationReaction: false });
    expect(() => new Yoshida4Integrator(off, 0.01)).not.toThrow();
  });

  it('the fixed-step integrator only takes whole steps and carries the remainder', () => {
    const s = keplerOrbitState({ G: 1, m1: 1, m2: 1e-3, a: 1, e: 0 });
    const y = new Yoshida4Integrator(new NewtonianGravity(1), 0.01);
    expect(y.advance(s, 0.015).steps).toBe(1);
    expect(s.time).toBeCloseTo(0.01, 12);
    expect(y.advance(s, 0.005).steps).toBe(1);
    expect(s.time).toBeCloseTo(0.02, 12);
  });

  it('the adaptive integrator lands exactly on the requested time', () => {
    const s = keplerOrbitState({ G: 1, m1: 1, m2: 1e-3, a: 1, e: 0.5 });
    const r = dp().advance(s, 1.2345);
    expect(r.reached).toBe(true);
    expect(s.time).toBeCloseTo(1.2345, 12);
  });

  it('the adaptive integrator shrinks its step during a close encounter', () => {
    const s = keplerOrbitState({ G: 1, m1: 1, m2: 1e-3, a: 1, e: 0.95 });
    const r = dp().advance(s, keplerPeriod(1.001, 1));
    expect(r.minStep).toBeLessThan(0.1 * r.maxStep);
  });
});

describe('Kepler two-body (SPEC §10.4)', () => {
  const params = { G: 1, m1: 1, m2: 0.5, a: 1.3 };
  const T = keplerPeriod(params.G * (params.m1 + params.m2), params.a);

  it('T = 2π√(a³/μ)', () => {
    expect(T).toBeCloseTo(2 * Math.PI * Math.sqrt(1.3 ** 3 / 1.5), 12);
  });

  for (const e of [0, 0.5]) {
    it(`measured period matches within 1e-7 (e = ${e}, both integrators)`, () => {
      for (const integrator of [dp(), new Yoshida4Integrator(new NewtonianGravity(1), T / 4000)]) {
        const s = keplerOrbitState({ ...params, e });
        const measured = measurePeriod(s, integrator, T / 400);
        expect(Math.abs(measured / T - 1)).toBeLessThan(1e-7);
      }
    });
  }

  it('Yoshida 4: over 25 orbits |ΔE/E| < 1e-7 and |ΔL/L| < 1e-10', () => {
    const s = keplerOrbitState({ ...params, e: 0.5 });
    const { maxE, maxL } = conservationErrors(s, new Yoshida4Integrator(new NewtonianGravity(1), T / 2000), 25 * T, 500);
    expect(maxE).toBeLessThan(1e-7);
    expect(maxL).toBeLessThan(1e-10);
  });

  it('Dormand–Prince 4(5): over 25 orbits |ΔE/E|, |ΔL/L| < 1e-7', () => {
    const s = keplerOrbitState({ ...params, e: 0.5 });
    const { maxE, maxL } = conservationErrors(s, dp(), 25 * T, 500);
    expect(maxE).toBeLessThan(1e-7);
    expect(maxL).toBeLessThan(1e-7);
  });

  it('Yoshida 4 converges at fourth order', () => {
    const error = (n: number) => {
      const s = keplerOrbitState({ ...params, e: 0.5 });
      const x0 = s.x[1] - s.x[0];
      const y = new Yoshida4Integrator(new NewtonianGravity(1), T / n);
      for (let i = 0; i < n; i++) y.step(s);
      return Math.hypot(s.x[1] - s.x[0] - x0, s.y[1] - s.y[0]);
    };
    const order = Math.log2(error(400) / error(800));
    expect(order).toBeGreaterThan(3.6);
    expect(order).toBeLessThan(4.6);
  });
});

describe('figure-eight three-body orbit (Chenciner & Montgomery 2000)', () => {
  const T = FIGURE_EIGHT.period;

  for (const kind of ['yoshida4', 'dopri45'] as const) {
    it(`stays periodic for 5 periods and conserves E and L (${kind})`, () => {
      const s = figureEightState();
      const start = cloneState(s);
      const e0 = totalEnergy(s, 1);
      const integrator = kind === 'yoshida4' ? new Yoshida4Integrator(new NewtonianGravity(1), T / 2000) : dp();
      for (let i = 0; i < 5 * 2000; i++) integrator.advance(s, T / 2000);
      for (let i = 0; i < 3; i++) {
        expect(Math.hypot(s.x[i] - start.x[i], s.y[i] - start.y[i])).toBeLessThan(1e-4);
      }
      expect(Math.abs((totalEnergy(s, 1) - e0) / e0)).toBeLessThan(1e-7);
      // 全角運動量はゼロ解なので絶対値で評価する
      expect(Math.abs(angularMomentum(s)[2])).toBeLessThan(1e-9);
    });
  }
});

describe('1PN perihelion advance (SPEC §10.4)', () => {
  const dPhi = precessionPerOrbit(MERCURY.mu, MERCURY.a, MERCURY.e, MERCURY.c);
  const period = keplerPeriod(MERCURY.mu, MERCURY.a);
  const mercury = () =>
    keplerOrbitState({ G: 1, m1: MERCURY.mu, m2: MERCURY.mu * MERCURY.massRatio, a: MERCURY.a, e: MERCURY.e, startAt: 'apoapsis' });
  const integrate = (onePN: boolean) =>
    new DormandPrince45Integrator(new PostNewtonianGravity({ G: 1, c: MERCURY.c, onePN, radiationReaction: false }), {
      rtol: 1e-13,
      atol: 1e-16,
    });

  it('analytic value: 5.019e-7 rad/orbit, 42.98″/century', () => {
    expect(Math.abs(dPhi / 5.019e-7 - 1)).toBeLessThan(1e-3);
    expect(arcsecPerCentury(dPhi, period)).toBeCloseTo(42.98, 1);
  });

  it('numerical integration with 1PN matches the analytic advance within 2 %', () => {
    const r = measurePeriapsisAdvance(mercury(), integrate(true), 12);
    expect(Math.abs(r.perOrbit / dPhi - 1)).toBeLessThan(0.02);
  });

  it('with 1PN off the ellipse does not precess', () => {
    const r = measurePeriapsisAdvance(mercury(), integrate(false), 12);
    expect(Math.abs(r.perOrbit)).toBeLessThan(1e-9);
  });

  it('strong field: a large rosette advance close to 6πGM/(a(1−e²)c²)', () => {
    const force = new PostNewtonianGravity({ G: 1, c: 10, onePN: true, radiationReaction: false });
    const s = keplerOrbitState({ G: 1, m1: 1, m2: 1e-7, a: 1, e: 0.5, startAt: 'apoapsis' });
    const r = measurePeriapsisAdvance(s, new DormandPrince45Integrator(force, { rtol: 1e-11, atol: 1e-13 }), 6);
    const expected = precessionPerOrbit(1, 1, 0.5, 10);
    expect(expected).toBeGreaterThan(0.2);
    expect(Math.abs(r.perOrbit / expected - 1)).toBeLessThan(0.15);
  });
});

describe('2.5PN gravitational-wave inspiral (Peters 1964)', () => {
  const G = 1;
  const c = 1;

  it('Peters da/dt = −(64/5) G³ m₁m₂(m₁+m₂)/(c⁵a³)', () => {
    expect(petersDaDt(G, c, 0.5, 0.5, 50)).toBeCloseTo(-(64 / 5) * 0.25 / 50 ** 3, 15);
    expect(petersSeparation(50, 0, G, c, 0.5, 0.5)).toBeCloseTo(50, 12);
  });

  /** 1 公転（位相 2π）ごとの平均距離と所要時間 */
  function orbitAverages(state: NBodyState, integrator: NBodyIntegrator, orbits: number, chunk: number) {
    const out: { r: number; t: number; duration: number }[] = [];
    let phase = 0;
    let prev = Math.atan2(state.y[1] - state.y[0], state.x[1] - state.x[0]);
    let sumR = 0;
    let sumT = 0;
    let n = 0;
    let start = state.time;
    while (out.length < orbits) {
      integrator.advance(state, chunk);
      const a = Math.atan2(state.y[1] - state.y[0], state.x[1] - state.x[0]);
      let d = a - prev;
      if (d < -Math.PI) d += 2 * Math.PI;
      if (d > Math.PI) d -= 2 * Math.PI;
      prev = a;
      phase += d;
      sumR += separation(state, 0, 1);
      sumT += state.time;
      n++;
      if (phase >= 2 * Math.PI) {
        out.push({ r: sumR / n, t: sumT / n, duration: state.time - start });
        phase -= 2 * Math.PI;
        sumR = sumT = n = 0;
        start = state.time;
      }
    }
    return out;
  }

  for (const [onePN, a0, m1] of [
    [false, 50, 0.5],
    [true, 100, 0.5],
    [false, 50, 0.8],
  ] as const) {
    it(`circular decay rate agrees within 5 % (a = ${a0}, m1 = ${m1}, 1PN = ${onePN})`, () => {
      const params = { G, c, m1, m2: 1 - m1, separation: a0, onePN, radiationReaction: true };
      const s = circularBinaryState(params);
      const integrator = new DormandPrince45Integrator(new PostNewtonianGravity(params), { rtol: 1e-12, atol: 1e-14 });
      const period = keplerPeriod(1, a0);
      const orbits = orbitAverages(s, integrator, 12, period / 200);
      const first = orbits[0];
      const last = orbits[orbits.length - 1];
      const measured = (last.r - first.r) / (last.t - first.t);
      const theory = petersDaDt(G, c, m1, 1 - m1, 0.5 * (first.r + last.r));
      expect(Math.abs(measured / theory - 1)).toBeLessThan(0.05);
    });
  }

  it('chirps monotonically (f_GW = 2 f_orb) and stops safely at the merger radius', () => {
    const params = { G, c, m1: 0.5, m2: 0.5, separation: 14, onePN: true, radiationReaction: true };
    const s = circularBinaryState(params);
    // 円軌道では f_GW = 2 f_orb = ω/π
    const omega = Math.abs((s.x[1] - s.x[0]) * (s.vy[1] - s.vy[0]) - (s.y[1] - s.y[0]) * (s.vx[1] - s.vx[0])) / 14 ** 2;
    expect(gwFrequency(s)).toBeCloseTo(omega / Math.PI, 12);

    const integrator = new DormandPrince45Integrator(new PostNewtonianGravity(params), { rtol: 1e-10, atol: 1e-12 });
    const rMerge = 5;
    const frequencies: number[] = [];
    let phase = 0;
    let start = 0;
    let stopped = false;
    for (let i = 0; i < 20000 && !stopped; i++) {
      const before = s.time;
      stopped = integrator.advance(s, 2, (x) => separation(x, 0, 1) <= rMerge).stopped;
      phase += gwFrequency(s) * Math.PI * (s.time - before);
      if (phase >= 2 * Math.PI) {
        frequencies.push(2 / (s.time - start));
        start = s.time;
        phase -= 2 * Math.PI;
      }
    }
    expect(stopped).toBe(true);
    expect(separation(s, 0, 1)).toBeLessThanOrEqual(rMerge);
    expect(separation(s, 0, 1)).toBeGreaterThan(0.8 * rMerge);
    for (const a of [s.x, s.y, s.vx, s.vy]) for (const v of a) expect(Number.isFinite(v)).toBe(true);
    expect(frequencies.length).toBeGreaterThan(4);
    for (let i = 1; i < frequencies.length; i++) expect(frequencies[i]).toBeGreaterThan(frequencies[i - 1]);
  });
});

describe('gravitational-wave chirp audio', () => {
  it('frequency rises monotonically during the inspiral', () => {
    let prev = 0;
    for (let x = 0; x <= 1.0001; x += 0.05) {
      const p = gwChirpAudioParams(x, x, false, 0, 1);
      expect(p.frequencyHz).toBeGreaterThan(prev);
      expect(p.gain).toBeGreaterThanOrEqual(0);
      expect(p.gain).toBeLessThanOrEqual(1);
      prev = p.frequencyHz;
    }
  });

  it('rings down exponentially after the merger', () => {
    const at = (age: number) => gwChirpAudioParams(1, 1, true, age, 1);
    expect(at(0).frequencyHz).toBeGreaterThanOrEqual(gwChirpAudioParams(1, 1, false, 0, 1).frequencyHz);
    expect(at(0.2).gain / at(0.1).gain).toBeCloseTo(at(0.3).gain / at(0.2).gain, 10);
    expect(at(0.2).gain).toBeLessThan(at(0.1).gain);
    expect(at(10).gain).toBeLessThan(1e-6);
  });

  it('is silent when muted or given invalid input', () => {
    expect(gwChirpAudioParams(0.5, 0.5, false, 0, 0).gain).toBe(0);
    expect(gwChirpAudioParams(1, 1, true, 0, 0).gain).toBe(0);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const p = gwChirpAudioParams(bad, bad, false, bad, bad);
      expect(p.gain).toBe(0);
      expect(Number.isFinite(p.frequencyHz)).toBe(true);
    }
  });

  it('creates no AudioContext until explicitly enabled; no-op without Web Audio', () => {
    let created = 0;
    const audio = new GwChirpAudio(() => {
      created++;
      return null;
    });
    expect(audio.enabled).toBe(false);
    audio.update(0.5, 0.5, false, 0, 1);
    audio.silence();
    expect(created).toBe(0);
    expect(audio.setEnabled(true)).toBe(false);
    expect(created).toBe(1);
    expect(audio.enabled).toBe(false);
    audio.dispose();
    // Node では AudioContext が無い
    expect(new GwChirpAudio().setEnabled(true)).toBe(false);
  });

  it('drives the gain with a watchdog, and silences immediately on disable / dispose', () => {
    const log: { name: string; op: string; v: number; t: number }[] = [];
    const param = (name: string) => ({
      value: 0,
      cancelScheduledValues: () => {},
      setValueAtTime: (v: number, t: number) => log.push({ name, op: 'set', v, t }),
      setTargetAtTime: (v: number, t: number) => log.push({ name, op: 'target', v, t }),
    });
    let closed = false;
    let n = 0;
    const ctx = {
      currentTime: 1,
      state: 'running',
      destination: {},
      createGain: () => ({ gain: param(`gain${n++}`), connect: () => {}, disconnect: () => {} }),
      createOscillator: () => ({ type: '', frequency: param('freq'), connect: () => {}, disconnect: () => {}, start: () => {}, stop: () => {} }),
      resume: () => Promise.resolve(),
      suspend: () => Promise.resolve(),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    };
    const audio = new GwChirpAudio(() => ctx as unknown as AudioContext);
    expect(audio.setEnabled(true)).toBe(true);
    log.length = 0;
    audio.update(0.5, 0.5, false, 0, 0.8);
    // 更新が途切れても 0 へ減衰する予約
    expect(log.some((e) => e.op === 'target' && e.v === 0 && e.t > ctx.currentTime)).toBe(true);
    expect(log.some((e) => e.op === 'target' && e.v > 0)).toBe(true);
    log.length = 0;
    audio.setEnabled(false);
    expect(log.filter((e) => e.op === 'set' && e.v === 0).length).toBeGreaterThanOrEqual(2);
    log.length = 0;
    audio.update(0.5, 0.5, false, 0, 0.8);
    expect(log).toHaveLength(0);
    audio.dispose();
    expect(closed).toBe(true);
  });
});

describe('tidal disruption events (SPEC §8.3, §10.5)', () => {
  const R_SUN = 6.957e8;

  it('fluid Roche limit r_t = 2.44 R* (M_BH/M*)^(1/3)', () => {
    expect(tidalRadiusM(1, 1, 1e6) / (2.44 * R_SUN * 100)).toBeCloseTo(1, 12);
  });

  it('horizon r_+ = (1 + √(1 − χ²)) GM/c²', () => {
    const rg = horizonRadiusM(1e6, 1);
    expect(horizonRadiusM(1e6, 0) / rg).toBeCloseTo(2, 12);
    expect(horizonRadiusM(1e6, 0.6) / rg).toBeCloseTo(1.8, 12);
    expect(horizonRadiusM(10, 0) / 29533).toBeCloseTo(1, 3);
  });

  it('Hills condition: 10⁶ M☉ disrupts a Sun-like star, 10⁹ M☉ swallows it whole', () => {
    expect(tdeOutcome(1, 1, 1e6, 0)).toBe('disrupted');
    expect(tdeOutcome(1, 1, 1e9, 0)).toBe('swallowed');
    const mh = hillsMassSolar(1, 1, 0);
    expect(mh).toBeGreaterThan(1e8);
    expect(mh).toBeLessThan(1e9);
    expect(tdeOutcome(1, 1, mh * 0.999, 0)).toBe('disrupted');
    expect(tdeOutcome(1, 1, mh * 1.001, 0)).toBe('swallowed');
    expect(Math.abs(tidalRadiusM(1, 1, mh) / horizonRadiusM(mh, 0) - 1)).toBeLessThan(1e-10);
  });

  it('energy spread Δε = G M_BH R*/r_p² and the most-bound return time', () => {
    const rp = tidalRadiusM(1, 1, 1e6);
    const de = energySpread(1e6, 1, rp);
    expect(de / ((6.6743e-11 * 1e6 * 1.98847e30 * R_SUN) / rp ** 2)).toBeCloseTo(1, 4);
    const a = (6.6743e-11 * 1e6 * 1.98847e30) / (2 * de);
    const kepler = 2 * Math.PI * Math.sqrt(a ** 3 / (6.6743e-11 * 1e6 * 1.98847e30));
    expect(fallbackTimeSec(1e6, de) / kepler).toBeCloseTo(1, 4);
  });

  it('fallback rate ∝ t^(−5/3) and returns half of the star', () => {
    const tfb = 1000;
    expect(fallbackRate(0.5 * tfb, tfb, 1)).toBe(0);
    expect(fallbackRate(4 * tfb, tfb, 1) / fallbackRate(2 * tfb, tfb, 1)).toBeCloseTo(2 ** (-5 / 3), 12);
    // ln t の積分
    let sum = 0;
    const n = 20000;
    const top = Math.log(1e6);
    for (let i = 0; i < n; i++) {
      const t = tfb * Math.exp(((i + 0.5) / n) * top);
      sum += fallbackRate(t, tfb, 1) * t * (top / n);
    }
    expect(sum).toBeCloseTo(0.5, 3);
  });

  it('debris: ≈3500 particles, half bound, deterministic, return times follow t^(−5/3)', () => {
    expect(TDE_DEBRIS_COUNT).toBe(3500);
    const d = generateDebris(TDE_DEBRIS_COUNT, 7);
    expect(d.energy).toHaveLength(TDE_DEBRIS_COUNT);
    expect(boundFraction(d)).toBeCloseTo(0.5, 3);
    for (const e of d.energy) expect(Math.abs(e)).toBeLessThanOrEqual(1);
    expect(generateDebris(TDE_DEBRIS_COUNT, 7).offset).toEqual(d.offset);
    // 周期 T ∝ |ε|^(−3/2) なので、t > T_min·x で戻る割合は束縛分の x^(−2/3)
    const bound = [...d.energy].filter((e) => e < 0);
    for (const x of [2, 5, 10]) {
      const later = bound.filter((e) => (-e) ** -1.5 > x).length / bound.length;
      expect(later).toBeCloseTo(x ** (-2 / 3), 2);
    }
  });

  it('universal-variable Kepler propagation agrees with numerical integration (bound, parabolic, unbound)', () => {
    const rp = 0.7;
    for (const energy of [-0.15, 0, 0.15]) {
      const s = createState([
        { mass: 1, position: [0, 0, 0], velocity: [0, 0, 0] },
        { mass: 0, position: [rp, 0, 0], velocity: [0, Math.sqrt(2 * (energy + 1 / rp)), 0] },
      ]);
      const integrator = dp();
      for (const t of [0.5, 4, 20]) {
        integrator.advance(s, t - s.time);
        const k = keplerFromPeriapsis(1, rp, energy, t);
        expect(Math.hypot(k.x - s.x[1], k.y - s.y[1])).toBeLessThan(1e-7);
      }
      const back = keplerFromPeriapsis(1, rp, energy, -4);
      const fwd = keplerFromPeriapsis(1, rp, energy, 4);
      expect(back.x).toBeCloseTo(fwd.x, 10);
      expect(back.y).toBeCloseTo(-fwd.y, 10);
    }
  });
});
