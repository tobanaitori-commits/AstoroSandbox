// 天体の入れ替え（ユーザーの要望 2026-12-12、ADR 0064）：右クリックで、置いてある天体を別の種類の天体に。位置・速度はそのまま
import { describe, expect, it } from 'vitest';
import { BODY_RANGES, clampSpec, deriveBody, replacementSpec, planetRadiusFromMass } from '../src/world/bodies';
import { World } from '../src/world/world';
import { EARTH_MASS, EARTH_RADIUS, JUPITER_MASS, JUPITER_RADIUS } from '../src/world/units';

describe('replacementSpec', () => {
  it('質量を保つ：BH・中性子星・白色矮星・褐色矮星・惑星は質量、恒星は初期質量（範囲に収める）', () => {
    expect(replacementSpec('black_hole', 20, true)).toMatchObject({ class: 'black_hole', mass: 20 });
    // 太陽（1 M☉）を BH に：下限 2.2 M☉ に収まる（clampSpec で）
    const bh = clampSpec({ ...replacementSpec('black_hole', 1, true), id: 1, name: '' } as never);
    expect(deriveBody(bh).mass).toBe(BODY_RANGES.black_hole.mass.min);
    expect(replacementSpec('star', 2, true)).toMatchObject({ class: 'star', initialMass: 2 });
    expect(replacementSpec('planet', JUPITER_MASS, true)).toMatchObject({ class: 'planet', mass: JUPITER_MASS });
  });
  it('質量を保たない：その種類の既定', () => {
    expect(replacementSpec('black_hole', 1, false)).toMatchObject({ mass: BODY_RANGES.black_hole.mass.default });
    expect(replacementSpec('probe', 1, true)).toEqual({ class: 'probe' });
  });
  it('惑星の半径は質量から（Chen & Kipping 2017 の区分のべき）', () => {
    expect(planetRadiusFromMass(EARTH_MASS) / EARTH_RADIUS).toBeCloseTo(1, 6);
    const rj = planetRadiusFromMass(JUPITER_MASS) / JUPITER_RADIUS;
    expect(rj).toBeGreaterThan(0.8);
    expect(rj).toBeLessThan(1.3);
    expect(planetRadiusFromMass(10 * EARTH_MASS)).toBeGreaterThan(planetRadiusFromMass(5 * EARTH_MASS));
  });
});

describe('World.replace', () => {
  const Y: [number, number, number] = [0, 1, 0];
  const planet = { class: 'planet' as const, mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 };
  const world = (planetX = 215) => {
    const w = new World();
    const sun = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9, name: 'Sun' }, { point: [0, 0, 0], normal: Y }, 'rest');
    const p = w.add({ ...planet, name: 'P' }, { point: [planetX, 0, 0], normal: Y }, 'circular');
    if (!sun.ok || !p.ok) throw new Error('setup');
    return { w, sun: sun.id, p: p.id };
  };
  it('番号・位置・速度はそのまま、種類と値が変わる。名前は消す（種類が変わるので）。元に戻せる', () => {
    const { w, sun, p } = world();
    const p0 = [...w.position(sun)];
    const r = w.replace(sun, replacementSpec('black_hole', 10, true));
    expect(r.ok).toBe(true);
    const b = w.body(sun)!;
    expect(b.spec.class).toBe('black_hole');
    expect(b.spec.name).toBe('');
    expect([...w.position(sun)]).toEqual(p0);
    expect(w.indexOf(p)).toBeGreaterThanOrEqual(0);
    expect(w.undo()).toBe(true);
    expect(w.body(sun)!.spec.class).toBe('star');
  });
  it('同じ種類への入れ替えは名前を残す', () => {
    const { w, p } = world();
    expect(w.replace(p, replacementSpec('planet', EARTH_MASS * 2, true)).ok).toBe(true);
    expect(w.body(p)!.spec.name).toBe('P');
  });
  it('大きくなってほかの天体と重なるなら入れ替えない', () => {
    const { w, p } = world(1.5);
    expect(w.replace(p, replacementSpec('star', 1, false)).ok).toBe(false);
    expect(w.body(p)!.spec.class).toBe('planet');
  });
});
