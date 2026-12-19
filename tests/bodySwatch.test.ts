import { describe, expect, it } from 'vitest';
import { blackbodyRgb, bodySwatch } from '../src/ui/bodySwatch';
import type { BodySpec } from '../src/world/bodies';

describe('天体の見出しのカードの色（ADR 0103 追記 3）', () => {
  it('黒体の色：低温は赤、太陽は白に近い、高温は青', () => {
    const [r3, , b3] = blackbodyRgb(3000);
    expect(r3).toBeGreaterThan(b3 + 80);
    const [r6, g6, b6] = blackbodyRgb(5772);
    expect(Math.min(r6, g6, b6)).toBeGreaterThan(200);
    const [r20, , b20] = blackbodyRgb(20000);
    expect(b20).toBeGreaterThan(r20);
  });

  it('値は 0〜255 に収まる（極端な温度でも）', () => {
    for (const k of [100, 1000, 1e5, 1e7]) {
      for (const c of blackbodyRgb(k)) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(255);
      }
    }
  });

  it('恒星は表面温度の色、地球は青、名前のない惑星も色を持つ', () => {
    const star = { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9 } as BodySpec;
    expect(bodySwatch(star, 5772).kind).toBe('star');
    const earth = { id: 2, name: 'Earth', class: 'planet', mass: 3e-6, ring: 0 } as BodySpec;
    const sw = bodySwatch(earth, null);
    expect(sw.kind).toBe('planet');
    const [r, , b] = sw.rgb;
    expect(b).toBeGreaterThan(r);
    const noname = { id: 3, name: '', class: 'planet', mass: 1e-3, ring: 1 } as BodySpec;
    expect(bodySwatch(noname, null).ring).toBe(true);
  });

  it('ブラックホールは黒（縁だけ光る）', () => {
    const bh = { id: 4, name: '', class: 'black_hole', mass: 10, spin: 0, disk: 1, diskTiltDeg: 0, jet: 0 } as BodySpec;
    const sw = bodySwatch(bh, null);
    expect(sw.kind).toBe('black_hole');
    expect(Math.max(...sw.rgb)).toBeLessThan(30);
  });
});
