// 架空の大彗星と、前の回帰で割れたかけら（ADR 0075、scripts/genCometFragmentPreset.ts）：
// 親は地球のそばを通り過ぎ、同じ軌道を数時間遅れて進むかけらが地球の大気に突入する
import { describe, expect, it } from 'vitest';
import preset from '../src/data/scenes/comet-fragment-impact.json';
import { World } from '../src/world/world';
import { parseScene } from '../src/world/scene';
import { KM, T0_SECONDS } from '../src/world/units';

const HOUR = 3600 / T0_SECONDS;

function load(): World {
  const doc = parseScene(preset);
  if (!doc) throw new Error('scene');
  const w = new World({ onePN: true });
  w.load(doc);
  return w;
}

describe('comet-fragment-impact（ADR 0075）', () => {
  it('2 つの核は同じ軌道をずれて進む（速度の差は地球の重力の分の秒速数 m）', () => {
    const w = load();
    for (const id of [3, 4]) expect(w.bodies.find((b) => b.spec.id === id)?.spec.class).toBe('comet');
    // 比エネルギー（太陽に対して）がほぼ等しい：放物線に近い同じ軌道
    const eps = (id: number) => Math.hypot(...w.velocity(id)) ** 2 / 2 - 1 / Math.hypot(...w.position(id));
    const vEsc2 = 2 / Math.hypot(...w.position(3));
    expect(Math.abs(eps(3) - eps(4)) / vEsc2).toBeLessThan(1e-3);
  });

  it('親は地球から約 58 万 km を通り過ぎ、その数時間後にかけらが秒速 40〜50 km で突入する', () => {
    const w = load();
    let ca = { d: Infinity, t: 0 };
    for (let k = 0; k < 72 * 4; k++) {
      w.advance(HOUR / 4);
      if (!w.bodies.some((b) => b.spec.id === 3)) break;
      const d = Math.hypot(...w.relative(3, 2));
      if (d < ca.d) ca = { d, t: w.time };
      if (w.events.some((e) => e.outcome === 'atmospheric_entry')) break;
    }
    const entry = w.events.find((e) => e.outcome === 'atmospheric_entry');
    expect(entry).toBeDefined();
    // 突入したのはかけら（id 4）。かけらは弱い（30 Pa）ので地表の約 1100 km 上で地球の潮汐でさらに割れ、その破片が突入する。親（id 3）は残る
    const breakup = w.events.find((e) => e.outcome === 'breakup');
    const fromFragment = [4, ...(breakup?.ids.includes(4) ? breakup.resultIds : [])];
    expect(fromFragment).toContain(entry!.ids[1]);
    expect(breakup?.ids ?? [4]).not.toContain(3);
    expect(w.bodies.some((b) => b.spec.id === 3)).toBe(true);
    expect(entry!.time / HOUR).toBeGreaterThan(55);
    expect(entry!.time / HOUR).toBeLessThan(65);
    expect(entry!.entry!.speedKmS).toBeGreaterThan(40);
    expect(entry!.entry!.speedKmS).toBeLessThan(50);
    // 親の最接近
    expect(ca.d / KM).toBeGreaterThan(45e4);
    expect(ca.d / KM).toBeLessThan(70e4);
    expect((entry!.time - ca.t) / HOUR).toBeGreaterThan(2);
  });
});
