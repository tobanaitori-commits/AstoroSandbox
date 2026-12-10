// 地表から見上げる流星（ADR 0030）
import { describe, expect, it } from 'vitest';
import { METEOR_MAX, MeteorField, directionInCone, type MeteorSource } from '../src/render/sandbox/meteorView';

const R = 6371;
const src: MeteorSource = { key: 'gem', radiant: [0, 0, 1], zhr: 150, populationIndex: 2.6, entrySpeedKmS: 36, seed: 3 };
const up = [0, 0, 1] as const;

describe('MeteorField', () => {
  it('同じ時刻からは同じ流星（巻き戻しても同じ、別のインスタンスでも同じ）', () => {
    const a = new MeteorField().active([src], up, R, 1234.5, 10);
    const f = new MeteorField();
    f.active([src], up, R, 2000, 10);
    expect(f.active([src], up, R, 1234.5, 10)).toEqual(a);
  });
  it('上限は METEOR_MAX、明るい順', () => {
    const list = new MeteorField().active([src], up, R, 500, 1000);
    expect(list.length).toBe(METEOR_MAX);
    for (let i = 1; i < list.length; i++) expect(list[i].mag).toBeGreaterThanOrEqual(list[i - 1].mag);
  });
  it('頭は尾より低い（地上へ向かって進む）', () => {
    const list = new MeteorField().active([src], up, R, 800, 1000);
    for (const m of list) expect(Math.hypot(...m.head)).toBeLessThanOrEqual(Math.hypot(...m.tail) + 1e-9);
  });
  it('倍率で数が増える（時刻をずらして数える）', () => {
    const count = (boost: number) => {
      const f = new MeteorField();
      let n = 0;
      for (let t = 0; t < 600; t += 0.25) n += f.active([src], up, R, t, boost).length;
      return n;
    };
    expect(count(20)).toBeGreaterThan(5 * count(1));
  });
});

describe('directionInCone', () => {
  it('円錐の中の単位ベクトル', () => {
    for (let k = 0; k < 50; k++) {
      const d = directionInCone([0, 1, 0], Math.PI / 3, (k * 0.37) % 1, (k * 0.61) % 1);
      expect(Math.hypot(...d)).toBeCloseTo(1, 9);
      expect(d[1]).toBeGreaterThanOrEqual(Math.cos(Math.PI / 3) - 1e-9);
    }
  });
});
