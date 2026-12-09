/**
 * ADR 0020：すべてのプリセットを sandbox のシーンから作る。載せ替えたプリセットが元の実験と同じ値を出すことを確かめる（同等性テスト）。
 * 単位系：sandbox は太陽単位（R☉・M☉・G = 1、src/world/units.ts）、nbody-lab は G = M = a = 1・c = cOverV の無次元。
 * 比べるのは無次元の量（1 周あたりの近点移動 [rad] など）。
 */
import { describe, expect, it } from 'vitest';
import { precessionPerOrbit } from '../src/physics/postNewtonian';
import { PrecessionSim } from '../src/experiments/nbody-lab/scenario';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { C } from '../src/world/units';
import { World } from '../src/world/world';

/** sandbox の 2 体の近点の向き（離心率ベクトル、Laplace–Runge–Lenz）を近点通過ごとに記録し、1 周あたりの移動 [rad] を返す */
function measureSandboxPrecession(w: World, a: number, b: number, orbits: number, stepsPerOrbit = 600): number {
  const ma = w.body(a)!.derived.mass;
  const mb = w.body(b)!.derived.mass;
  const mu = ma + mb;
  const rel = () => {
    const r = w.relative(b, a);
    const va = w.velocity(a);
    const vb = w.velocity(b);
    return [r[0], r[2], vb[0] - va[0], vb[2] - va[2]]; // xz 面
  };
  const r0 = Math.hypot(...w.relative(b, a));
  // 1 周の目安（ケプラー）
  const v0 = rel();
  const sp = Math.hypot(v0[2], v0[3]);
  const semi = 1 / (2 / r0 - (sp * sp) / mu);
  const period = 2 * Math.PI * Math.sqrt(semi ** 3 / mu);
  const dt = period / stepsPerOrbit;
  const angles: number[] = [];
  let prev = rel();
  for (let k = 0; k < (orbits + 0.5) * stepsPerOrbit; k++) {
    w.advance(dt);
    const cur = rel();
    const g0 = prev[0] * prev[2] + prev[1] * prev[3];
    const g1 = cur[0] * cur[2] + cur[1] * cur[3];
    if (g0 < 0 && g1 >= 0) {
      const s = g0 / (g0 - g1);
      const [x, y, vx, vy] = prev.map((p, i) => p + s * (cur[i] - p));
      const h = x * vy - y * vx;
      const r = Math.hypot(x, y);
      const ex = (vy * h) / mu - x / r;
      const ey = (-vx * h) / mu - y / r;
      angles.push(Math.atan2(ey, ex));
    }
    prev = cur;
  }
  let total = 0;
  for (let i = 1; i < angles.length; i++) {
    let d = angles[i] - angles[i - 1];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d;
  }
  return Math.abs(total) / (angles.length - 1);
}

describe('nbody-lab mercury-1pn-precession → sandbox bh-precession', () => {
  it('同じ無次元の条件：G(M+m)/(a c²) = 1/81、離心率 0.5', () => {
    const doc = sandboxPresetScene('bh-precession');
    const [bh, star] = doc.bodies;
    expect(bh.spec.class).toBe('black_hole');
    expect(star.spec.class).toBe('star');
    const M = bh.spec.class === 'black_hole' ? bh.spec.mass : 0;
    const mu = M + 1;
    const ra = Math.abs(star.position[0] - bh.position[0]);
    const v = Math.abs(star.velocity[2] - bh.velocity[2]);
    const a = 1 / (2 / ra - (v * v) / mu);
    expect((mu / (a * C * C)) * 81).toBeCloseTo(1, 6);
    expect(ra / a - 1).toBeCloseTo(0.5, 6);
  });

  it('1 周あたりの近点移動が nbody-lab の実測と 1% 以内で一致し、1PN の式 6πGM/(a(1−e²)c²) とも合う', () => {
    const w = new World();
    w.load(sandboxPresetScene('bh-precession'));
    const sandboxShift = measureSandboxPrecession(w, 1, 2, 3);
    expect(w.contact).toBeNull();

    const sim = new PrecessionSim({ integrator: 'dopri45', onePN: true, cOverV: 9 });
    for (let i = 0; i < 4000 && sim.passages < 4; i++) sim.advance(0.5);
    const nbodyShift = sim.measuredShiftRad!;
    expect(nbodyShift).not.toBeNull();

    expect(Math.abs(sandboxShift / nbodyShift - 1)).toBeLessThan(0.01);
    // 1PN の摂動の式（e = 0.5、c/v = 9）≈ 0.31 rad。1PN の数値解は高次の項のぶん式からわずかにずれる
    expect(Math.abs(sandboxShift / precessionPerOrbit(1, 1, 0.5, 9) - 1)).toBeLessThan(0.05);
  });
});
