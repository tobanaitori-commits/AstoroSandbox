// プリセット total-solar-eclipse（ADR 0029）：sandbox の N 体計算のまま、地表に立つ観測者（緯度 35°）が皆既になる
import { describe, expect, it } from 'vitest';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { closeViewParams, rockyEyeHeight, rockyStandPose, ROCKY_STAND_LAT_DEG } from '../src/render/sandbox/closeRouting';
import { eclipseOccluders, eclipseVisibility } from '../src/physics/eclipse';
import { T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

function observe(w: World, earthId: number) {
  const b = w.body(earthId)!;
  const bp = w.position(earthId);
  const spin = closeViewParams(b.spec, b.derived, w.time * T0_SECONDS).rocky!.spin;
  const obl = b.spec.class === 'planet' ? b.spec.obliquityDeg : 0;
  const pose = rockyStandPose(obl, spin, ROCKY_STAND_LAT_DEG, b.derived.radius, rockyEyeHeight(b.derived));
  return { obs: [bp[0] + pose.pos[0], bp[1] + pose.pos[1], bp[2] + pose.pos[2]] as const, up: pose.up };
}

describe('total-solar-eclipse', () => {
  const doc = sandboxPresetScene('total-solar-eclipse');
  const w = new World();
  w.load(doc);
  const sun = w.bodies.find((b) => b.spec.class === 'star')!;
  const earthId = doc.standOn!;
  const moon = w.bodies.find((b) => b.spec.class === 'planet' && b.spec.id !== earthId)!;

  it('地球に立ち、地球は 23.44° 傾いて 1 恒星日で自転する', () => {
    const e = w.body(earthId)!.spec;
    expect(e.class).toBe('planet');
    if (e.class !== 'planet') return;
    expect(e.obliquityDeg).toBeCloseTo(23.44, 2);
    expect(e.rotationHours).toBeCloseTo(23.9345, 3);
  });

  it('始めは部分食で太陽は地平線の上、数分後に皆既（2〜5 分）、その後また見える', () => {
    const dt = 2 / T0_SECONDS;
    const vis: number[] = [];
    let minEl = Infinity;
    for (let i = 0; i <= 900; i++) {
      const { obs, up } = observe(w, earthId);
      const sp = w.position(sun.spec.id);
      const mp = w.position(moon.spec.id);
      vis.push(eclipseVisibility(obs, sp, sun.derived.radius, mp, moon.derived.radius));
      const d = [sp[0] - obs[0], sp[1] - obs[1], sp[2] - obs[2]];
      const el = Math.asin((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / Math.hypot(...d));
      minEl = Math.min(minEl, el);
      w.advance(dt);
    }
    expect(vis[0]).toBeGreaterThan(0.02);
    expect(vis[0]).toBeLessThan(0.5);
    const first = vis.findIndex((v) => v === 0);
    const total = vis.filter((v) => v === 0).length * 2;
    expect(first * 2).toBeGreaterThan(30);
    expect(first * 2).toBeLessThan(600);
    expect(total).toBeGreaterThan(120);
    expect(total).toBeLessThan(300);
    expect(vis[vis.length - 1]).toBeGreaterThan(0);
    expect(minEl * 180 / Math.PI).toBeGreaterThan(20);
  });

  it('描画の遮蔽天体に月が選ばれる', () => {
    const e = w.body(earthId)!;
    const occ = eclipseOccluders(w.position(earthId), e.derived.radius, { pos: w.position(sun.spec.id), radius: sun.derived.radius }, [
      { pos: w.position(moon.spec.id), radius: moon.derived.radius },
    ]);
    expect(occ).toHaveLength(1);
  });
});
