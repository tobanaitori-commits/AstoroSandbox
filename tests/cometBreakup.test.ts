/**
 * ADR 0044 6D-4：彗星の潮汐分裂。comet-showcase の SL9（cometImpact.ts）と同じ距離・時刻で分裂し、21 個の破片になる。
 * 単位：太陽単位（G = 1、長さ R☉、時間 t₀）。木星と SL9 の値は cometImpact.ts の JUPITER・SL9。
 */
import { describe, expect, it } from 'vitest';
import { JUPITER, SL9, SL9_ROCHE_RJ, sl9BreakupTimeSec, sl9Breaks, sl9TidalStressPa } from '../src/physics/cometImpact';
import { cometBreakupDistance, cometRocheLimit, fragmentLabel, fragmentLayout } from '../src/physics/cometBreakup';
import { World } from '../src/world/world';
import { GM_SUN_SI, KM, T0_SECONDS } from '../src/world/units';
import type { Vec3 } from '../src/world/scene';

const M_SUN_KG = GM_SUN_SI / 6.6743e-11;
const MJ = JUPITER.massKg / M_SUN_KG;
const RJ = JUPITER.radiusKm * KM;
const RC = (SL9.nucleusRadiusM / 1000) * KM;
const Y_UP: Vec3 = [0, 1, 0];

/** 放物線軌道（近点距離 q、μ = M）の近点通過から t の位置・速度（xy 面）[Barker] */
function parabola(t: number, q: number, mu: number): { pos: Vec3; vel: Vec3 } {
  const unit = Math.sqrt((2 * q * q * q) / mu);
  const w = t / unit;
  const a = 1.5 * Math.abs(w);
  const b = Math.cbrt(a + Math.sqrt(a * a + 1));
  const d = Math.sign(w) * (b - 1 / b);
  const dd = 1 / ((1 + d * d) * unit);
  return { pos: [q * (1 - d * d), 2 * q * d, 0], vel: [-2 * q * d * dd, 2 * q * dd, 0] };
}

/** 木星と、近木点 qRj で近木点の tStart 前にいる SL9 の核 */
function sl9Scene(qRj: number = SL9.perijoveRj, tStartSec = -86400) {
  const w = new World({ onePN: false });
  const j = w.add({ class: 'planet', mass: MJ, radius: RJ, flattening: 0, rotationHours: 9.925, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
  const s = parabola(tStartSec / T0_SECONDS, qRj * RJ, MJ);
  const c = w.add({ class: 'comet', radiusKm: SL9.nucleusRadiusM / 1000, absMag: 10, activityN: 4, dust: 0.5, name: 'SL9' }, { point: s.pos, normal: Y_UP }, 'rest');
  if (!j.ok || !c.ok) throw new Error('place failed');
  w.setMotion(c.id, s.pos, s.vel);
  return { w, jupiter: j.id, comet: c.id, tPeri: -tStartSec / T0_SECONDS };
}

describe('彗星の潮汐分裂の距離（comet-showcase の SL9 と同じ判定）', () => {
  it('ロッシュ限界は cometImpact の SL9_ROCHE_RJ と一致', () => {
    // 木星の平均密度 1326 kg/m³ は質量と半径から 1.33×10³ なので、比は 3 桁まで
    expect(cometRocheLimit(MJ) / RJ).toBeCloseTo(SL9_ROCHE_RJ, 1);
  });

  it('分裂する距離 = 応力が 30 Pa になる距離（ロッシュ限界より内側）', () => {
    const rStress = SL9.perijoveRj * Math.cbrt(sl9TidalStressPa(SL9.perijoveRj) / 30);
    expect(cometBreakupDistance(MJ, RC, 30) / RJ).toBeCloseTo(rStress, 5);
    expect(rStress).toBeLessThan(SL9_ROCHE_RJ);
  });

  it('破片：同じ体積の 21 個、名前は A〜W', () => {
    const f = fragmentLayout(21, 1);
    expect(21 * f.radius ** 3).toBeCloseTo(1, 12);
    expect(f.offsets[0]).toBeCloseTo(1 - f.radius, 12);
    expect(f.offsets[20]).toBeCloseTo(-(1 - f.radius), 12);
    expect(fragmentLabel(0, 21)).toBe('A');
    expect(fragmentLabel(20, 21)).toBe('W');
    expect(f.deltaMag).toBeCloseTo(2.5 * Math.log10(21 ** (2 / 3)), 12);
  });
});

describe('World：SL9 の分裂（comet-showcase と同等）', () => {
  it('近木点の前の同じ時刻に分裂し、21 個の破片になる（質量は保存、止まらない）', () => {
    const { w, comet, tPeri } = sl9Scene();
    const m0 = w.body(comet)!.derived.mass;
    const r = w.advance(tPeri + 3600 / T0_SECONDS);
    expect(r.contact).toBeNull();
    expect(w.events).toHaveLength(1);
    const ev = w.events[0];
    expect(ev.outcome).toBe('breakup');
    expect(ev.ruleId).toBe('comet_tidal_breakup');
    expect(ev.ids).toContain(comet);
    expect(ev.resultIds).toHaveLength(21);
    const tb = sl9BreakupTimeSec(SL9.tensileStrengthPa)!;
    expect((ev.time - tPeri) * T0_SECONDS).toBeCloseTo(tb, -1);
    const frags = w.bodies.filter((b) => b.spec.class === 'comet');
    expect(frags).toHaveLength(21);
    expect(w.body(comet)).toBeUndefined();
    const m1 = frags.reduce((s, b) => s + b.derived.mass, 0);
    expect(m1 / m0).toBeCloseTo(1, 10);
    expect(frags[0].spec.name).toBe('SL9 A');
    expect(frags[20].spec.name).toBe('SL9 W');
  });

  it('A（木星に近い側）ほど強く束縛され、列が伸びる', () => {
    const { w, jupiter, tPeri } = sl9Scene();
    w.advance(tPeri + 6 * 3600 / T0_SECONDS);
    const frags = w.bodies.filter((b) => b.spec.class === 'comet');
    const eps = frags.map((b) => {
      const v = w.velocity(b.spec.id);
      const x = w.relative(b.spec.id, jupiter);
      return 0.5 * (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) - MJ / Math.hypot(...x);
    });
    for (let k = 1; k < eps.length; k++) expect(eps[k]).toBeGreaterThan(eps[k - 1]);
    // 破片どうしは引き合わない・ぶつからない（試験粒子）：列の長さは分裂したときの幅（直径 − 破片の直径）の 5 倍を超える
    const a = w.position(frags[0].spec.id);
    const z = w.position(frags[20].spec.id);
    expect(Math.hypot(a[0] - z[0], a[1] - z[1], a[2] - z[2])).toBeGreaterThan(5 * 2 * (RC - RC / Math.cbrt(21)));
  });

  it('時間を戻すと分裂の前の核に戻る', () => {
    const { w, comet, tPeri } = sl9Scene();
    w.advance(tPeri);
    expect(w.body(comet)).toBeUndefined();
    w.advance(-tPeri);
    expect(w.events).toHaveLength(0);
    expect(w.body(comet)).toBeDefined();
    expect(w.bodies.filter((b) => b.spec.class === 'comet')).toHaveLength(1);
  });

  it('近木点が遠い（4 R_J）と分裂しない（cometImpact の sl9Breaks と同じ）', () => {
    expect(sl9Breaks(SL9.tensileStrengthPa, 4)).toBe(false);
    const { w, tPeri } = sl9Scene(4, -2 * 86400);
    w.advance(2 * tPeri);
    expect(w.events).toHaveLength(0);
  });
});
