/**
 * Core の遅延時刻ユーティリティ（Milestone 4A, SPEC §11）。
 */
import { describe, expect, it } from 'vitest';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import {
  aberrate,
  aberrationCameraForward,
  lightEchoRingDelay,
  lightTimePosition,
  planarLightEchoRadius,
  planarLightEchoSpeed,
  retardedTimeStatic,
  solveRetardedTime,
} from '../src/core/retardedTime';

const dist = (a: Float64Vec3, b: Float64Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('retardedTimeStatic', () => {
  it('t_emit = t_obs − d / c', () => {
    expect(retardedTimeStatic(100, 30, 3)).toBe(90);
    expect(retardedTimeStatic(0, 299792458, 299792458)).toBe(-1);
  });
});

describe('solveRetardedTime (light-cone equation)', () => {
  const check = (tObs: number, obs: Float64Vec3, src: (t: number) => Float64Vec3, c: number) => {
    const te = solveRetardedTime(tObs, obs, src, c);
    expect(Number.isFinite(te)).toBe(true);
    expect(te).toBeLessThanOrEqual(tObs);
    const light = c * (tObs - te);
    expect(Math.abs(dist(src(te), obs) - light)).toBeLessThan(1e-10 * Math.max(1, light));
    return te;
  };

  it('matches the static result for a source at rest', () => {
    const te = check(10, [0, 0, 0], () => [3, 4, 0], 1);
    expect(te).toBeCloseTo(5, 10);
  });

  it('matches the closed form for uniform straight-line motion (approaching and receding)', () => {
    const c = 1;
    for (const v of [-0.999, -0.9, -0.3, 0.3, 0.9, 0.999]) {
      // x(t) = x0 + v t（観測者の正の側）→ x0 + v t_e = c (t_obs − t_e)
      const x0 = 1000;
      const tObs = 50;
      const te = check(tObs, [0, 0, 0], (t) => [x0 + v * t, 0, 0], c);
      const exact = (c * tObs - x0) / (c + v);
      expect(Math.abs(te - exact)).toBeLessThan(1e-10 * Math.max(1, Math.abs(exact)));
    }
  });

  it('satisfies the light-cone equation for transverse and circular motion', () => {
    check(7, [0, 0, 20], (t) => [0.8 * t, 2, 0], 1);
    for (const beta of [0.1, 0.6, 0.99]) {
      const a = 5;
      const w = beta / a;
      for (const tObs of [0, 13, 1000.5]) check(tObs, [0, 0, 40], (t) => [a * Math.cos(w * t), 0, a * Math.sin(w * t)], 1);
    }
  });

  it('works in SI units', () => {
    const c = 299792458;
    check(1e4, [0, 0, 0], (t) => [1.5e11 * Math.cos(2e-7 * t), 1.5e11 * Math.sin(2e-7 * t), 0], c);
  });

  it('returns NaN for invalid input', () => {
    expect(solveRetardedTime(0, [0, 0, 0], () => [1, 0, 0], 0)).toBeNaN();
    expect(solveRetardedTime(Number.NaN, [0, 0, 0], () => [1, 0, 0], 1)).toBeNaN();
    expect(solveRetardedTime(0, [0, 0, 0], () => [Number.NaN, 0, 0], 1)).toBeNaN();
  });
});

describe('light echo geometry', () => {
  it('ring delay Δt = (r / c)(1 − cos θ): the near side lights first, the far side last', () => {
    expect(lightEchoRingDelay(6, 1, 2)).toBe(0);
    expect(lightEchoRingDelay(6, 0, 2)).toBe(3);
    expect(lightEchoRingDelay(6, -1, 2)).toBe(6);
    expect(lightEchoRingDelay(6, 0.5, 2)).toBeLessThan(lightEchoRingDelay(6, -0.5, 2));
  });

  it('planar echo radius ρ = √(2ctd + (ct)²) is consistent with the path delay on the sheet', () => {
    const c = 1;
    const d = 1.5;
    expect(planarLightEchoRadius(0, d, c)).toBe(0);
    expect(planarLightEchoRadius(-3, d, c)).toBe(0);
    for (const t of [0.01, 0.5, 2, 10]) {
      const rho = planarLightEchoRadius(t, d, c);
      expect(rho).toBeCloseTo(Math.sqrt(2 * t * d + t * t), 12);
      const r = Math.hypot(rho, d);
      expect(lightEchoRingDelay(r, d / r, c)).toBeCloseTo(t, 10);
    }
  });

  it('expands apparently faster than light (dρ/dt > c) for every t > 0', () => {
    const c = 299792458;
    const d = 1.5 * 9.4607304725808e15;
    for (const t of [1e3, 1e6, 3e7, 3e8, 1e10]) {
      const h = t * 1e-6;
      const numeric = (planarLightEchoRadius(t + h, d, c) - planarLightEchoRadius(t - h, d, c)) / (2 * h);
      expect(numeric).toBeGreaterThan(c);
      expect(planarLightEchoSpeed(t, d, c) / numeric).toBeCloseTo(1, 6);
    }
    expect(planarLightEchoSpeed(0, d, c)).toBeNaN();
  });
});

describe('光時間と光行差（ADR 0042）', () => {
  const c = 299792.458;
  it('光時間：1 au 先を 30 km/s で横切る天体は v τ = 14,960 km 手前（運動の逆向き）に見える', () => {
    const AU = 1.495978707e8;
    const p = lightTimePosition([AU, 0, 0], [0, 30, 0], [0, 0, 0], c);
    const tau = AU / c;
    expect(p[1]).toBeCloseTo(-30 * tau, 0);
    expect(-p[1]).toBeGreaterThan(14900);
    expect(-p[1]).toBeLessThan(15020);
  });
  it('光行差：地球の公転 29.78 km/s で向点から 90° の星は 20.49″ 向点へ寄る', () => {
    const u = aberrate([1, 0, 0], [0, 29.78, 0], c);
    const arcsec = (Math.atan2(u[1], u[0]) * 180 * 3600) / Math.PI;
    expect(arcsec).toBeCloseTo(20.49, 1);
    // 向点の方向は動かない
    const a = aberrate([0, 1, 0], [0, 29.78, 0], c);
    expect(a[1]).toBeCloseTo(1, 12);
  });
  it('カメラを傾けると、視線の先の天体が画面の中で光行差と同じだけ向点の側へずれる', () => {
    const v = [0, 29.78, 0];
    const fwd = aberrationCameraForward([1, 0, 0], v, c);
    // カメラが向点と反対へ傾く = 正面にあった天体は画面の中で向点の側に見える
    const tilt = (Math.atan2(-fwd[1], fwd[0]) * 180 * 3600) / Math.PI;
    expect(tilt).toBeCloseTo(20.49, 1);
  });
});
