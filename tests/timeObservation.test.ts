/**
 * SPEC §10.7 時間観測（Phase 6 / Milestone 6A）。単位 R_s = 1, c = 1、PG 座標時 T。
 * 実装：src/physics/schwarzschildClocks.ts（ADR 0013）。
 */
import { describe, expect, it } from 'vitest';
import {
  advanceFreeFallFromRest,
  createFreeFallFromRest,
  dropFromRestProperTime,
  dropFromRestRadius,
  freeFallCoordinateTimeAtEta,
} from '../src/physics/schwarzschild';
import {
  CLOCK_KINDS,
  createClockWorldline,
  distantClockFinalSeen,
  distantClockSeenBy,
  efTime,
  ingoingNullInvariant,
  outgoingNullInvariant,
  radialNullDrdT,
  seenByDistantObserver,
} from '../src/physics/schwarzschildClocks';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

/** 数値微分 dτ/dT（中心差分） */
function numericRate(wl: ReturnType<typeof createClockWorldline>, T: number, h = 1e-5): number {
  return (wl.at(T + h).tau - wl.at(T - h).tau) / (2 * h);
}

describe('時計の進み（§10.7）', () => {
  it('種類の一覧', () => {
    expect(CLOCK_KINDS).toEqual(['static', 'dropFromRest', 'raindrop', 'circular']);
  });

  it('雨滴時計：dτ/dT = 1（PG の T は雨滴観測者の固有時間）', () => {
    const wl = createClockWorldline({ kind: 'raindrop', radius: 6 });
    // 特異点到達は T = 6^{3/2}/1.5 ≈ 9.80
    for (const T of [-20, 0, 3, 8, 9.5]) {
      const e = wl.at(T);
      expect(e.uT).toBe(1);
      expect(e.tau).toBeCloseTo(T, 12);
      expect(rel(numericRate(wl, T), 1)).toBeLessThan(1e-8);
    }
    // r(T)^{3/2} = r₀^{3/2} − 1.5 T
    expect(rel(wl.at(4).r, (6 ** 1.5 - 6) ** (2 / 3))).toBeLessThan(1e-12);
    // 地平面通過の時刻
    expect(rel(wl.horizonT!, (6 ** 1.5 - 1) / 1.5)).toBeLessThan(1e-12);
  });

  it('静止時計：dτ/dT = √(1 − 1/r)', () => {
    for (const r of [1.05, 1.5, 3, 20]) {
      const wl = createClockWorldline({ kind: 'static', radius: r });
      const e = wl.at(7);
      expect(rel(1 / e.uT, Math.sqrt(1 - 1 / r))).toBeLessThan(1e-14);
      expect(rel(e.tau, 7 * Math.sqrt(1 - 1 / r))).toBeLessThan(1e-14);
      expect(e.r).toBe(r);
      expect(wl.horizonT).toBeNull();
    }
  });

  it('円軌道の時計：dτ/dT = √(1 − 1.5/r)', () => {
    for (const r of [1.6, 3, 10]) {
      const wl = createClockWorldline({ kind: 'circular', radius: r });
      expect(rel(1 / wl.at(2).uT, Math.sqrt(1 - 1.5 / r))).toBeLessThan(1e-14);
      expect(rel(numericRate(wl, 2), Math.sqrt(1 - 1.5 / r))).toBeLessThan(1e-8);
    }
  });

  it('静止落下：解放前は静止、解放後は advanceFreeFallFromRest・サイクロイドと一致（地平面の内側を含む）', () => {
    const r0 = 5;
    const wl = createClockWorldline({ kind: 'dropFromRest', radius: r0 });
    const pre = wl.at(-3);
    expect(pre.r).toBe(r0);
    expect(rel(pre.tau, -3 * Math.sqrt(1 - 1 / r0))).toBeLessThan(1e-14);
    // 1B の RK4 積分（相対 1e-5 程度の精度）とも一致
    let st = createFreeFallFromRest(r0);
    for (const T of [0.5, 5, 10, 14, 16, 17]) {
      st = advanceFreeFallFromRest(st, T - st.T);
      const e = wl.at(T);
      expect(rel(e.r, st.r)).toBeLessThan(1e-5);
      expect(rel(e.tau, st.tau)).toBeLessThan(1e-5);
    }
    // 厳密な照合：η を与えて求積した T(η) で引くと、サイクロイドの r(η), τ(η) に戻る
    for (const eta of [0.3, 1.2, 2.0, 2.6, 3.0]) {
      const T = freeFallCoordinateTimeAtEta(r0, eta, 64);
      const ev = wl.at(T);
      expect(rel(ev.r, dropFromRestRadius(r0, eta))).toBeLessThan(1e-10);
      expect(rel(ev.tau, dropFromRestProperTime(r0, eta))).toBeLessThan(1e-10);
    }
    // r と τ はサイクロイドの同じ η に対応している
    const e = wl.at(15);
    const eta = Math.acos((2 * e.r) / r0 - 1);
    expect(rel(e.tau, dropFromRestProperTime(r0, eta))).toBeLessThan(1e-10);
    expect(rel(dropFromRestRadius(r0, eta), e.r)).toBeLessThan(1e-12);
    // 地平面通過後
    expect(wl.horizonT).not.toBeNull();
    expect(wl.at(wl.horizonT! + 0.2).r).toBeLessThan(1);
  });

  it('特異点手前で止まる：endT 以降は ended', () => {
    const wl = createClockWorldline({ kind: 'raindrop', radius: 4 }, 0.12);
    expect(wl.at(wl.endT - 1e-6).ended).toBe(false);
    const after = wl.at(wl.endT + 5);
    expect(after.ended).toBe(true);
    expect(after.r).toBeCloseTo(0.12, 10);
  });
});

describe('動径方向の光（PG）', () => {
  it('外向き dr/dT = 1 − √(1/r)（地平面で 0、内側で負）、内向き dr/dT = −1 − √(1/r)', () => {
    expect(radialNullDrdT(4, 'out')).toBeCloseTo(0.5, 14);
    expect(radialNullDrdT(1, 'out')).toBeCloseTo(0, 14);
    expect(radialNullDrdT(0.25, 'out')).toBeCloseTo(-1, 14);
    expect(radialNullDrdT(4, 'in')).toBeCloseTo(-1.5, 14);
  });

  /** dr/dT を RK4 で積分（T を独立変数に） */
  function integrateRay(r: number, T: number, dir: 'in' | 'out', dT: number, n: number): [number, number][] {
    const out: [number, number][] = [[T, r]];
    for (let i = 0; i < n && r > 0.3; i++) {
      const f = (x: number) => radialNullDrdT(x, dir);
      const k1 = f(r);
      const k2 = f(r + 0.5 * dT * k1);
      const k3 = f(r + 0.5 * dT * k2);
      const k4 = f(r + dT * k3);
      r += (dT / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      T += dT;
      out.push([T, r]);
    }
    return out;
  }

  it('内向きの光に沿って v = T + r − 2√r + 2 ln(1 + √r) が一定（地平面の内側を含む）', () => {
    const path = integrateRay(8, 3, 'in', 1e-3, 6200); // r: 8 → ≈ 0.3
    expect(path[path.length - 1][1]).toBeLessThan(0.31);
    const v0 = ingoingNullInvariant(path[0][0], path[0][1]);
    for (const [T, r] of path) expect(rel(ingoingNullInvariant(T, r), v0)).toBeLessThan(1e-9);
  });

  it('外向きの光に沿って T − U(r) が一定（r > 1）', () => {
    const path = integrateRay(1.3, 0, 'out', 1e-3, 20000);
    const u0 = outgoingNullInvariant(path[0][0], path[0][1]);
    for (const [T, r] of path) expect(Math.abs(outgoingNullInvariant(T, r) - u0)).toBeLessThan(1e-9 * Math.max(1, Math.abs(u0)));
  });

  it('内向きエディントン＝フィンケルシュタイン時刻 t* = v − r', () => {
    expect(efTime(5, 2)).toBeCloseTo(ingoingNullInvariant(5, 2) - 2, 13);
  });
});

describe('遠方の観測者から見た落下時計（§10.7）', () => {
  const rObs = 40;

  it('見えている固有時間は受信時刻とともに増え、地平面通過時の τ_H に届かない（通過は見えない）', () => {
    for (const kind of ['dropFromRest', 'raindrop'] as const) {
      const wl = createClockWorldline({ kind, radius: 6 });
      const tauH = wl.at(wl.horizonT!).tau;
      let prevTau = -Infinity;
      let prevToHorizon = Infinity;
      for (const Tobs of [0, 20, 40, 60, 80, 120, 200, 400]) {
        const s = seenByDistantObserver(wl, rObs, Tobs)!;
        expect(s).not.toBeNull();
        // 地平面通過までの残り固有時間は正で、受信時刻とともに単調に減る（float64 の τ では区別できない 10⁻⁸⁰ 程度まで）
        expect(s.tauToHorizon!).toBeGreaterThan(0);
        expect(s.tauToHorizon!).toBeLessThan(prevToHorizon);
        expect(s.rMinusOne).toBeGreaterThan(0);
        expect(s.tauEmit).toBeGreaterThanOrEqual(prevTau);
        expect(s.tauEmit).toBeLessThanOrEqual(tauH);
        if (Tobs <= 60) {
          // 方程式 T_e − U(r_e) = T_obs − U(r_obs) を満たす（r − 1 が float64 で表せる範囲）
          expect(Math.abs(outgoingNullInvariant(s.Temit, s.rEmit) - outgoingNullInvariant(Tobs, rObs))).toBeLessThan(1e-8);
        }
        prevTau = s.tauEmit;
        prevToHorizon = s.tauToHorizon!;
      }
      expect(seenByDistantObserver(wl, rObs, 400)!.tauToHorizon!).toBeLessThan(1e-3);
    }
  });

  it('静止時計の見かけの進みは √(1 − 1/r)/√(1 − 1/r_obs)（重力赤方偏移）', () => {
    const r = 2;
    const wl = createClockWorldline({ kind: 'static', radius: r });
    const s = seenByDistantObserver(wl, rObs, 100)!;
    expect(rel(s.freqRatio, Math.sqrt(1 - 1 / r) / Math.sqrt(1 - 1 / rObs))).toBeLessThan(1e-12);
    // 見かけの進み dτ_emit/dτ_obs（観測者の固有時間 dτ_obs = √(1 − 1/r_obs) dT）
    const s2 = seenByDistantObserver(wl, rObs, 110)!;
    expect(rel((s2.tauEmit - s.tauEmit) / (10 * Math.sqrt(1 - 1 / rObs)), s.freqRatio)).toBeLessThan(1e-9);
  });

  it('後期の赤方偏移：ln(1 + z) の受信時刻に対する傾き → κ = 1/2（e 倍時間 2 R_s/c）', () => {
    for (const kind of ['dropFromRest', 'raindrop'] as const) {
      const wl = createClockWorldline({ kind, radius: 6 });
      const lnz = (T: number) => -Math.log(seenByDistantObserver(wl, rObs, T)!.freqRatio);
      const slope = (lnz(150) - lnz(140)) / 10;
      expect(rel(slope, 0.5)).toBeLessThan(1e-3);
    }
  });

  it('円軌道の時計は動径方向の光で結べない → null', () => {
    expect(seenByDistantObserver(createClockWorldline({ kind: 'circular', radius: 4 }), rObs, 10)).toBeNull();
  });
});

describe('落下者から見た遠方の時計（§10.7）', () => {
  const rd = 40;

  it('雨滴観測者が受け取る遠方（無限遠）からの動径光の振動数比 = 1/(1 + √(1/r))', () => {
    const wl = createClockWorldline({ kind: 'raindrop', radius: 8 });
    for (const r of [4, 1, 0.25]) {
      const T = (8 ** 1.5 - r ** 1.5) / 1.5;
      const e = wl.at(T);
      expect(rel(e.r, r)).toBeLessThan(1e-12);
      // 遠方の静止時計 r_d → 大きくすると無限遠の値に近づく
      const s = distantClockSeenBy(e, T, 1e12);
      expect(rel(s.freqRatio, 1 / (1 + Math.sqrt(1 / r)))).toBeLessThan(1e-6);
    }
    // 地平面で 1/2（赤方偏移：外の未来が早回しには見えない）
    const T1 = (8 ** 1.5 - 1) / 1.5;
    expect(distantClockSeenBy(wl.at(T1), T1, 1e12).freqRatio).toBeCloseTo(0.5, 6);
  });

  it('静止時計が見る遠方の時計は青方偏移 √(1 − 1/r_d)/√(1 − 1/r)', () => {
    const r = 1.5;
    const wl = createClockWorldline({ kind: 'static', radius: r });
    const s = distantClockSeenBy(wl.at(30), 30, rd);
    expect(rel(s.freqRatio, Math.sqrt(1 - 1 / rd) / Math.sqrt(1 - 1 / r))).toBeLessThan(1e-12);
  });

  it('見えている遠方の時計の時刻は v で決まり、特異点までに見える最終時刻は有限', () => {
    for (const kind of ['dropFromRest', 'raindrop'] as const) {
      const wl = createClockWorldline({ kind, radius: 6 }, 0);
      const fin = distantClockFinalSeen(wl, rd)!;
      expect(Number.isFinite(fin.tauDistant)).toBe(true);
      // 座標時 t_e = v(特異点) − r_d − ln(r_d − 1)。PG の T とシュワルツシルトの t の差 f(r_d) を足して比較
      const fRd = 2 * Math.sqrt(rd) + Math.log((Math.sqrt(rd) - 1) / (Math.sqrt(rd) + 1));
      const tE = fin.TSingularity - rd - Math.log(rd - 1);
      expect(rel(fin.Temit, tE + fRd)).toBeLessThan(1e-12);
      expect(rel(fin.tauDistant, Math.sqrt(1 - 1 / rd) * fin.Temit)).toBeLessThan(1e-12);
      // 特異点の直前に見ている時刻は最終時刻に近づく（単調増加）
      let prev = -Infinity;
      for (const f of [0.5, 0.9, 0.99, 0.9999]) {
        const T = f * fin.TSingularity;
        const s = distantClockSeenBy(wl.at(T), T, rd);
        expect(s.tauDistant).toBeGreaterThan(prev);
        expect(s.tauDistant).toBeLessThanOrEqual(fin.tauDistant + 1e-9);
        prev = s.tauDistant;
      }
      expect(fin.tauDistant - prev).toBeLessThan(1e-2);
    }
  });
});
