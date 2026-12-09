/**
 * SPEC §10.7「画面上の点の解釈」（ADR 0014 §2.2）。実装：src/physics/pgRayPick.ts。
 * 単位系：R_s = 1, c = 1。座標系：PG デカルト（BH 中心が原点、赤道面 y = 0）。
 */
import { describe, expect, it } from 'vitest';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import { integratePgNullGeodesic, pgAngularMomentum, pgEnergy } from '../src/physics/pgGeodesic';
import { pickAlongPgRay, type PickTarget } from '../src/physics/pgRayPick';
import { circularOrbitAngularVelocity, staticTetrad } from '../src/physics/schwarzschild';
import { createClockWorldline } from '../src/physics/schwarzschildClocks';

const EQUATOR: Float64Vec3 = [0, 1, 0];
const norm = (v: Float64Vec3): Float64Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

describe('pickAlongPgRay：光線の積分', () => {
  it('当たる物も面もなければ integratePgNullGeodesic と同じ脱出方向・光の遅れ（相対誤差 < 1e-9）', () => {
    const x0: Float64Vec3 = [0, 0, 30];
    const tetrad = staticTetrad(x0);
    for (const dir of [norm([0.12, 0.03, -1]), norm([0.3, -0.1, -1]), norm([1, 0.2, 0.4])]) {
      const ref = integratePgNullGeodesic(x0, null, { tetrad, localDirection: dir, stepScale: 0.02, escapeRadius: 400 });
      const got = pickAlongPgRay(x0, tetrad, dir, { stepScale: 0.02, escapeRadius: 400 });
      expect(ref.fate).toBe('escaped');
      expect(got.kind).toBe('escaped');
      if (got.kind !== 'escaped') continue;
      for (let j = 0; j < 3; j++) expect(Math.abs(got.direction[j] - ref.finalDirection[j])).toBeLessThan(1e-9);
      expect(Math.abs(got.tBack - ref.coordinateTimeBack) / ref.coordinateTimeBack).toBeLessThan(1e-9);
    }
  });

  it('BH の中心を見ると「BH の影」（捕獲）になる', () => {
    const x0: Float64Vec3 = [0, 30 * Math.sin(0.4), 30 * Math.cos(0.4)];
    const got = pickAlongPgRay(x0, staticTetrad(x0), norm([-x0[0], -x0[1], -x0[2]]), { planeNormal: EQUATOR });
    expect(got.kind).toBe('captured');
  });
});

describe('pickAlongPgRay：時計（放射時刻の位置）', () => {
  it('動径方向に見た静止時計に当たり、2° ずらすと外れる', () => {
    const x0: Float64Vec3 = [0, 0, 30];
    const tetrad = staticTetrad(x0);
    const target: PickTarget = { id: 7, radius: 0.12, centerAt: () => [0, 0, 5] };
    const hit = pickAlongPgRay(x0, tetrad, [0, 0, -1], { targets: [target] });
    expect(hit.kind).toBe('target');
    if (hit.kind === 'target') {
      expect(hit.id).toBe(7);
      expect(Math.abs(hit.point[2] - 5)).toBeLessThan(0.13);
    }
    const a = (2 * Math.PI) / 180;
    const miss = pickAlongPgRay(x0, tetrad, [Math.sin(a), 0, -Math.cos(a)], { targets: [target] });
    expect(miss.kind).not.toBe('target');
  });

  it('極から見下ろした円軌道の時計は、今の位置ではなく放射時刻 T − ΔT_back の位置で当たる', () => {
    // 観測者：北極の上 r = 40 の静止観測者。時計：赤道面の円軌道 r = 6（φ = Ω T、e1 = x、e2 = −z）
    const x0: Float64Vec3 = [0, 40, 0];
    const tetrad = staticTetrad(x0);
    const R = 6;
    const wl = createClockWorldline({ kind: 'circular', radius: R });
    const Tnow = 50;
    const posAt = (T: number): Float64Vec3 => {
      const phi = wl.at(T).phi;
      return [R * Math.cos(phi), 0, -R * Math.sin(phi)];
    };
    const target: PickTarget = { id: 1, radius: 0.12, centerAt: (tBack) => posAt(Tnow - tBack) };
    // 方位 ψ（x–z 面）へ傾けた視線。対称性から光線は y 軸と方位 ψ を含む面内にとどまる
    const dirAt = (alpha: number, psi: number): Float64Vec3 => [Math.sin(alpha) * Math.cos(psi), -Math.cos(alpha), Math.sin(alpha) * Math.sin(psi)];
    // 赤道面に半径 R で当たる傾き α を二分法で求める（傾きに対して当たる半径は単調）
    let lo = 0.01;
    let hi = 0.6;
    let tBackAtR = 0;
    for (let k = 0; k < 60; k++) {
      const mid = 0.5 * (lo + hi);
      const p = pickAlongPgRay(x0, tetrad, dirAt(mid, 0), { planeNormal: EQUATOR });
      expect(p.kind).toBe('plane');
      if (p.kind !== 'plane') return;
      const rr = Math.hypot(p.point[0], p.point[2]);
      tBackAtR = p.tBack;
      if (rr < R) lo = mid;
      else hi = mid;
    }
    const alpha = 0.5 * (lo + hi);
    expect(tBackAtR).toBeGreaterThan(30);
    const Omega = circularOrbitAngularVelocity(R);
    // 方位 ψ = atan2(z, x) = −φ
    const psiEmit = -Omega * (Tnow - tBackAtR);
    const psiNow = -Omega * Tnow;
    expect(Math.abs(Omega * tBackAtR)).toBeGreaterThan(1);

    const atEmit = pickAlongPgRay(x0, tetrad, dirAt(alpha, psiEmit), { targets: [target], planeNormal: EQUATOR });
    expect(atEmit.kind).toBe('target');
    const atNow = pickAlongPgRay(x0, tetrad, dirAt(alpha, psiNow), { targets: [target], planeNormal: EQUATOR });
    expect(atNow.kind).toBe('plane');
  });

  it('画面上の許容（toleranceAngle × 道のり）で当たり判定の球が大きくなる', () => {
    const x0: Float64Vec3 = [0, 0, 30];
    const tetrad = staticTetrad(x0);
    const target: PickTarget = { id: 2, radius: 0.12, centerAt: () => [0, 0, 5] };
    const a = (0.5 * Math.PI) / 180; // 道のり 25 で約 0.22 R_s ずれる
    const dir: Float64Vec3 = [Math.sin(a), 0, -Math.cos(a)];
    expect(pickAlongPgRay(x0, tetrad, dir, { targets: [target] }).kind).not.toBe('target');
    expect(pickAlongPgRay(x0, tetrad, dir, { targets: [target], toleranceAngle: 0.012 }).kind).toBe('target');
  });
});

describe('pickAlongPgRay：置く面（赤道面）', () => {
  it('交点は面の上（|y| < 1e-9）で、光線の E・L が保存（相対誤差 < 1e-6）', () => {
    const x0: Float64Vec3 = [30 * Math.cos(0.4) * Math.sin(0.6), 30 * Math.sin(0.4), 30 * Math.cos(0.4) * Math.cos(0.6)];
    const tetrad = staticTetrad(x0);
    const toBh = norm([-x0[0], -x0[1], -x0[2]]);
    for (const off of [
      [0.1, 0.0, 0.0],
      [-0.08, 0.05, 0.02],
      [0.0, 0.18, 0.0], // 穴の向こう側の面（レンズの上側の像）
    ] as Float64Vec3[]) {
      const dir = norm([toBh[0] + off[0], toBh[1] + off[1], toBh[2] + off[2]]);
      const p = pickAlongPgRay(x0, tetrad, dir, { planeNormal: EQUATOR });
      expect(p.kind).toBe('plane');
      if (p.kind !== 'plane') continue;
      expect(Math.abs(p.point[1])).toBeLessThan(1e-9);
      expect(Math.abs(pgEnergy(p.point, p.q) - p.eInf) / p.eInf).toBeLessThan(1e-6);
      const l0 = Math.hypot(...pgAngularMomentum(x0, p.q0));
      const l1 = Math.hypot(...pgAngularMomentum(p.point, p.q));
      expect(Math.abs(l1 - l0) / l0).toBeLessThan(1e-6);
    }
  });

  it('BH の向こう側を通る光線は、手前ではなく裏側の面（実際の位置）に当たる', () => {
    // 観測者は赤道面の少し上。BH のすぐ上をかすめる光線は曲げられて穴の裏側の面に落ちる
    const x0: Float64Vec3 = [0, 30 * Math.sin(0.15), 30 * Math.cos(0.15)];
    const tetrad = staticTetrad(x0);
    const toBh = norm([-x0[0], -x0[1], -x0[2]]);
    const up: Float64Vec3 = [0, Math.cos(0.15), -Math.sin(0.15)];
    const b = 0.16; // 影の縁（≈ 0.1 rad）の少し外
    const dir = norm([toBh[0] + b * up[0], toBh[1] + b * up[1], toBh[2] + b * up[2]]);
    const p = pickAlongPgRay(x0, tetrad, dir, { planeNormal: EQUATOR });
    expect(p.kind).toBe('plane');
    if (p.kind === 'plane') expect(p.point[2]).toBeLessThan(0);
  });
});
