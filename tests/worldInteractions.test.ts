/**
 * ADR 0044 6D-1：接触の規則をワールドに当てはめる（吸い込み・未計算・時間を戻すと元に戻る）。単位：太陽単位（G = 1）。
 */
import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { AU, EARTH_MASS, EARTH_RADIUS, KM, KM_PER_S_PER_UNIT } from '../src/world/units';

const Y_UP: [number, number, number] = [0, 1, 0];
const planetSpec = (mass: number, radius: number) =>
  ({ class: 'planet', mass, radius, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }) as const;

/** 地球と、そこへまっすぐ落ちる小惑星（惑星の種類、質量 10⁻¹² M☉） */
function fallScene() {
  const w = new World({ onePN: false });
  const e = w.add(planetSpec(EARTH_MASS, EARTH_RADIUS), { point: [0, 0, 0], normal: Y_UP }, 'rest');
  const a = w.add(planetSpec(1e-12, 5 * KM), { point: [5 * EARTH_RADIUS, 0, 0], normal: Y_UP }, 'rest');
  if (!e.ok || !a.ok) throw new Error('place failed');
  // 地球へ向かう速さ（G = 1 の太陽単位）
  w.setMotion(a.id, null, [-3e-3, 0, 0]);
  return { w, earth: e.id, ast: a.id };
}

describe('World：接触の規則（ADR 0044）', () => {
  it('小惑星が地球に落ちると吸い込まれ、続きを積分する（運動量は保存）', () => {
    const { w, earth, ast } = fallScene();
    const p0 = [0, 1, 2].map((k) => EARTH_MASS * w.velocity(earth)[k] + 1e-12 * w.velocity(ast)[k]);
    const T = 2 * 5 * EARTH_RADIUS / 3e-3;
    const r = w.advance(T);
    expect(r.contact).toBeNull();
    expect(w.contact).toBeNull();
    expect(w.time).toBeCloseTo(T, 9);
    expect(w.body(ast)).toBeUndefined();
    expect(w.bodies).toHaveLength(1);
    expect(w.body(earth)!.derived.mass).toBeCloseTo(EARTH_MASS + 1e-12, 18);
    const m = w.body(earth)!.derived.mass;
    const p1 = w.velocity(earth).map((v) => m * v);
    for (let k = 0; k < 3; k++) expect(p1[k]).toBeCloseTo(p0[k], 15);
    expect(w.events).toHaveLength(1);
    const ev = w.events[0];
    // 地球は大気を保つので大気突入（6D-5）。まっすぐ落ちるので突入角 90°、速さは v∞² + v_esc²(1 − 1/5) から
    expect(ev.outcome).toBe('atmospheric_entry');
    expect(ev.ruleId).toBe('planet_atmospheric_entry');
    const vInf = 3e-3 * KM_PER_S_PER_UNIT;
    const vEsc2 = (2 * EARTH_MASS) / EARTH_RADIUS * KM_PER_S_PER_UNIT ** 2;
    expect(ev.entry!.speedKmS).toBeCloseTo(Math.sqrt(vInf ** 2 + vEsc2 * (1 - EARTH_RADIUS / (5 * EARTH_RADIUS - 5 * KM))), 1);
    expect(ev.entry!.angleDeg).toBeCloseTo(90, 3);
    expect(ev.entry!.diameterM).toBeCloseTo(10_000, 6);
    expect(ev.ids).toEqual([earth, ast]);
    // 落ちた時刻は地表に届いた時（距離 ≈ 地球の半径 + 5 km）
    expect(ev.time).toBeGreaterThan(0);
    expect(ev.time).toBeLessThan(T);
    expect(w.eventSerial).toBe(1);
  });

  it('時間を戻して出来事の時刻を過ぎると、小惑星が元に戻る', () => {
    const { w, ast } = fallScene();
    const start = w.position(ast);
    const T = 2 * 5 * EARTH_RADIUS / 3e-3;
    w.advance(T);
    expect(w.body(ast)).toBeUndefined();
    const tev = w.events[0].time;
    w.advance(-(T - tev) - 1e-6 * T);
    expect(w.body(ast)).toBeDefined();
    expect(w.events).toHaveLength(0);
    w.advance(-w.time);
    expect(w.time).toBeCloseTo(0, 6);
    for (let k = 0; k < 3; k++) expect(w.position(ast)[k]).toBeCloseTo(start[k], 6);
  });

  it('巻き戻し（スナップショット）でも元に戻る', () => {
    const { w, ast } = fallScene();
    const snap = w.snapshot();
    w.advance(2 * 5 * EARTH_RADIUS / 3e-3);
    expect(w.body(ast)).toBeUndefined();
    w.restore(snap);
    expect(w.body(ast)).toBeDefined();
    expect(w.position(ast)[0]).toBeCloseTo(5 * EARTH_RADIUS, 9);
    expect(w.events).toHaveLength(0);
  });

  it('巨大衝突（月ほどの天体が地球に）は未計算で止まる', () => {
    const w = new World({ onePN: false });
    w.add(planetSpec(EARTH_MASS, EARTH_RADIUS), { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const m = w.add(planetSpec(0.0123 * EARTH_MASS, 1737 * KM), { point: [5 * EARTH_RADIUS, 0, 0], normal: Y_UP }, 'rest');
    if (!m.ok) throw new Error('place failed');
    w.setMotion(m.id, null, [-3e-3, 0, 0]);
    const r = w.advance(1e4);
    expect(r.contact).not.toBeNull();
    expect(w.events).toHaveLength(0);
    expect(w.bodies).toHaveLength(2);
  });

  it('BH に恒星が落ちると吸い込まれ、BH の質量が増える（10⁹ M☉：潮汐破壊半径が地平面より内側なので丸呑み）', () => {
    const w = new World({ onePN: false });
    const b = w.add({ class: 'black_hole', mass: 1e9, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const s = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [1e4, 0, 0], normal: Y_UP }, 'rest');
    if (!b.ok || !s.ok) throw new Error('place failed');
    const ms = w.body(s.id)!.derived.mass;
    w.advance(100);
    expect(w.body(s.id)).toBeUndefined();
    expect(w.body(b.id)!.derived.mass).toBeCloseTo(1e9 + ms, 6);
    expect(w.events[0].outcome).toBe('swallow');
  });

  it('配置を編集すると出来事の記録は消える', () => {
    const { w } = fallScene();
    w.advance(2 * 5 * EARTH_RADIUS / 3e-3);
    expect(w.events).toHaveLength(1);
    w.add({ class: 'probe' }, { point: [100 * EARTH_RADIUS, 0, 0], normal: Y_UP }, 'rest');
    expect(w.events).toHaveLength(0);
  });
});

describe('World：大気突入（ADR 0044 §6、6D-5）', () => {
  it('大気のない月（1 au の太陽に照らされる）に落ちる小惑星は吸い込み（大気突入にしない）', () => {
    const w = new World({ onePN: false });
    // 太陽は 1 au の遠くに（月の気候の区分 airless を決めるだけ。数時間では動きはほぼ変わらない）
    const sun = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, AU], normal: Y_UP }, 'rest');
    if (!sun.ok) throw new Error('place failed');
    const moonM = 0.0123 * EARTH_MASS;
    const moonR = 1737.4 * KM;
    const m = w.add(planetSpec(moonM, moonR), { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const a = w.add(planetSpec(1e-15, 1 * KM), { point: [3 * moonR, 0, 0], normal: Y_UP }, 'rest');
    if (!m.ok || !a.ok) throw new Error('place failed');
    w.setMotion(a.id, null, [-3e-3, 0, 0]);
    w.advance((2 * 3 * moonR) / 3e-3);
    expect(w.events).toHaveLength(1);
    expect(w.events[0].outcome).toBe('swallow');
    expect(w.events[0].entry).toBeUndefined();
  });
});

