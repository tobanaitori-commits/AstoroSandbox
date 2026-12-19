// 大彗星の核の一部が惑星のそばではがれ、1 つが惑星に落ちる（ADR 0075）
import { describe, expect, it } from 'vitest';
import {
  DRIFT_DV_KMS_MAX,
  DRIFT_DV_KMS_MIN,
  SPLIT_MAX_EVENTS,
  aimAtPlanet,
  burstMagOffset,
  splitPlan,
  splitsAtApproach,
} from '../src/physics/cometSplitting';
import { AU, KM, T0_SECONDS } from '../src/world/units';

describe('最接近で割れるか（splitsAtApproach）', () => {
  it('割れやすさ 0 は割れない、1 は必ず割れる。回数の上限を越えると割れない', () => {
    expect(splitsAtApproach(3, 0, 0)).toBe(false);
    expect(splitsAtApproach(3, 0, 1)).toBe(true);
    expect(splitsAtApproach(3, SPLIT_MAX_EVENTS, 1)).toBe(false);
  });
  it('同じ彗星・同じ回目なら同じ結果。割れやすさ 0.5 ならおよそ半分の彗星が割れる', () => {
    expect(splitsAtApproach(7, 0, 0.5)).toBe(splitsAtApproach(7, 0, 0.5));
    let yes = 0;
    for (let id = 0; id < 400; id++) if (splitsAtApproach(id, 0, 0.5)) yes++;
    expect(yes / 400).toBeGreaterThan(0.4);
    expect(yes / 400).toBeLessThan(0.6);
  });
});

describe('分裂の中身（splitPlan）', () => {
  const parent = { id: 3, radiusKm: 12, absMag: 2 };
  it('落ちる破片がちょうど 1 個（半径は親の 2%、下限 0.1 km）と、離れていく破片 0〜2 個', () => {
    for (let id = 1; id < 40; id++) {
      const p = splitPlan({ ...parent, id }, 0);
      expect(p.fragments.filter((f) => f.impactor).length).toBe(1);
      expect(p.fragments.length).toBeLessThanOrEqual(3);
      expect(p.fragments[0].impactor).toBe(true);
      expect(p.fragments[0].radiusKm).toBeCloseTo(0.24, 10);
      expect(p.fragments[0].ngBeta).toBe(0);
    }
    expect(splitPlan({ ...parent, radiusKm: 2 }, 0).fragments[0].radiusKm).toBe(0.1);
  });
  it('離れていく破片：半径は親の 5〜15%、速さは演出の範囲、向きは単位ベクトル、減速は 1e-5〜1e-3', () => {
    let seen = 0;
    for (let id = 1; id < 40; id++) {
      for (const f of splitPlan({ ...parent, id }, 0).fragments.filter((x) => !x.impactor)) {
        seen++;
        expect(f.radiusKm).toBeGreaterThanOrEqual(0.05 * 12 - 1e-9);
        expect(f.radiusKm).toBeLessThanOrEqual(0.15 * 12 + 1e-9);
        expect(f.dvKmS).toBeGreaterThanOrEqual(DRIFT_DV_KMS_MIN);
        expect(f.dvKmS).toBeLessThanOrEqual(DRIFT_DV_KMS_MAX);
        expect(Math.hypot(...f.dir)).toBeCloseTo(1, 10);
        expect(f.ngBeta).toBeGreaterThanOrEqual(1e-5);
        expect(f.ngBeta).toBeLessThanOrEqual(1e-3);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
  it('破片は落ち着くと表面積の比で暗いが、割れた直後は親より 1 等暗い明るさから始まる。親も増光する', () => {
    const p = splitPlan(parent, 0);
    for (const f of p.fragments) {
      expect(f.absMag).toBeCloseTo(parent.absMag - 5 * Math.log10(f.radiusKm / parent.radiusKm), 6);
      expect(f.absMag - f.burstMag).toBeCloseTo(parent.absMag + 1, 6);
    }
    expect(p.parentBurstMag).toBeGreaterThan(0);
  });
  it('同じ入力なら同じ結果', () => {
    expect(splitPlan(parent, 0)).toEqual(splitPlan(parent, 0));
  });
});

describe('明るさの増光と減衰（burstMagOffset）', () => {
  it('割れる前は 0、割れた瞬間に −burstMag、e 倍で減る', () => {
    expect(burstMagOffset(2, 100, 5, 99)).toBe(0);
    expect(burstMagOffset(2, 100, 5, 100)).toBeCloseTo(-2, 12);
    expect(burstMagOffset(2, 100, 5, 100 + 5 * 86400)).toBeCloseTo(-2 / Math.E, 10);
    expect(burstMagOffset(0, 100, 5, 200)).toBe(0);
  });
});

describe('惑星に当てる狙い（aimAtPlanet）', () => {
  it('太陽と地球の重力の中で、0.12 au 先の地球の中心に 3.5 日後に当たる（外れは地球の半径の 1/10 より小さい）', () => {
    const earthPos: [number, number, number] = [AU, 0, 0];
    const vEarth = Math.sqrt(1 / AU);
    const earth = { pos: earthPos, vel: [0, 0, vEarth] as [number, number, number], mass: 3.003e-6 };
    const sun = { pos: [0, 0, 0] as [number, number, number], vel: [0, 0, 0] as [number, number, number], mass: 1 };
    const start: [number, number, number] = [AU + 0.05 * AU, 0.1 * AU, 0.04 * AU];
    const T = (3.5 * 86400) / T0_SECONDS;
    const r = aimAtPlanet(start, [sun, earth], 1, T);
    expect(r.miss).toBeLessThan(637 * KM);
  });
});
