// 割れやすさ（演出）：彗星が地球のそばで割れ、破片の 1 つが地球の大気に突入する（ADR 0075）
import { describe, expect, it } from 'vitest';
import great from '../src/data/scenes/comet-great-fictional.json';
import { World } from '../src/world/world';
import { parseScene } from '../src/world/scene';
import { T0_SECONDS } from '../src/world/units';

const DAY = 86400 / T0_SECONDS;

function load(): World {
  // プリセットそのものは割れない（割れやすさ 0）。ここでは割れやすさ 1 にして試す
  const doc = parseScene({ ...great, bodies: great.bodies.map((b) => (b.class === 'comet' ? { ...b, fragility: 1 } : b)) });
  if (!doc) throw new Error('scene');
  const w = new World({ onePN: false });
  w.load(doc);
  return w;
}

describe('World：大彗星の分裂（ADR 0075）', () => {
  it('プリセットの大彗星は割れない（割れやすさ 0）', () => {
    const doc = parseScene(great)!;
    const c = doc.bodies.find((b) => b.spec.class === 'comet')!;
    expect(c.spec.class === 'comet' && (c.spec.fragility ?? 0)).toBe(0);
  });

  it('地球に最も近づいた所で割れ、破片の 1 つが数日のうちに地球の大気に突入する', () => {
    const w = load();
    const n0 = w.bodies.length;
    for (let k = 0; k < 24; k++) w.advance(DAY / 4);
    const split = w.events.find((e) => e.outcome === 'split');
    expect(split).toBeDefined();
    // 割れた時刻は始まりから 1 日以内（プリセットは最接近の直前）
    expect(split!.time).toBeLessThan(DAY);
    const entry = w.events.find((e) => e.outcome === 'atmospheric_entry');
    expect(entry).toBeDefined();
    expect(split!.resultIds).toContain(entry!.ids[1]);
    // 突入の速さは彗星として自然な値（地球に対して 40〜80 km/s）
    expect(entry!.entry!.speedKmS).toBeGreaterThan(40);
    expect(entry!.entry!.speedKmS).toBeLessThan(80);
    // 親は残っている
    expect(w.bodies.length).toBeGreaterThanOrEqual(n0);
  });

  it('時間を戻すと割れる前（1 つの核）に戻る', () => {
    const w = load();
    const n0 = w.bodies.length;
    w.advance(DAY / 2);
    expect(w.events.some((e) => e.outcome === 'split')).toBe(true);
    w.advance(-DAY / 2);
    expect(w.events.some((e) => e.outcome === 'split')).toBe(false);
    expect(w.bodies.length).toBe(n0);
  });
});
