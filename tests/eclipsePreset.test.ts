// プリセット total-solar-eclipse（ADR 0029 追記 2026-12-16）：2035-09-02 の日本の皆既日食を、中心線の上の茨城県の中央部から。
// 位置は天体暦（Astronomy Engine）、その後は N 体。太陽と月は光時間の位置（見える位置、ADR 0042）で比べる。
import * as A from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { lightTimePosition } from '../src/core/retardedTime';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { closeViewParams, rockyEyeHeight, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { eclipseOccluders, eclipseVisibility } from '../src/physics/eclipse';
import { solarBodyId } from '../src/world/solarSystem';
import { C, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

const doc = sandboxPresetScene('total-solar-eclipse');
const EARTH = solarBodyId('earth');
const SUN = solarBodyId('sun');
const MOON = solarBodyId('moon');

function observe(w: World) {
  const b = w.body(EARTH)!;
  const s = b.spec;
  if (s.class !== 'planet') throw new Error('earth');
  const bp = w.position(EARTH);
  const spin = closeViewParams(s, b.derived, w.time * T0_SECONDS).rocky!.spin;
  const pose = rockyStandPose(s.obliquityDeg, spin, doc.site!.latDeg, b.derived.radius, rockyEyeHeight(b.derived), doc.site!.lonDeg, s.poleLonDeg);
  return { obs: [bp[0] + pose.pos[0], bp[1] + pose.pos[1], bp[2] + pose.pos[2]] as const, up: pose.up };
}

describe('total-solar-eclipse（2035-09-02、茨城）', () => {
  it('日時は 2035-09-02 10:00 JST 頃、地球に立ち、地点は東経 140.47°・地心緯度 36.05°（測地緯度 36.24°）', () => {
    expect(doc.epoch).toMatch(/^2035-09-02T01:00/);
    expect(doc.standOn).toBe(EARTH);
    expect(doc.site!.lonDeg).toBeCloseTo(140.47, 2);
    expect(doc.site!.latDeg).toBeCloseTo(36.05, 1);
  });

  it('N 体で進めると、始めは部分食・約 8 分後に皆既（Astronomy Engine の 160.9 秒に 15 秒以内）・その後また見える。太陽の高度は約 55°', () => {
    const w = new World();
    w.load(doc);
    const sun = w.body(SUN)!;
    const moon = w.body(MOON)!;
    const vis: number[] = [];
    let el = 0;
    for (let i = 0; i <= 450; i++) {
      if (i > 0) w.advance(2 / T0_SECONDS);
      const { obs, up } = observe(w);
      const sp = lightTimePosition(w.position(SUN), w.velocity(SUN), obs, C);
      const mp = lightTimePosition(w.position(MOON), w.velocity(MOON), obs, C);
      vis.push(eclipseVisibility(obs, sp, sun.derived.radius, mp, moon.derived.radius));
      if (i === 240) {
        const d = [sp[0] - obs[0], sp[1] - obs[1], sp[2] - obs[2]];
        el = (Math.asin((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / Math.hypot(d[0], d[1], d[2])) * 180) / Math.PI;
      }
    }
    // Astronomy Engine の皆既の始まり（測地緯度 36.24°）
    const ae = A.SearchLocalSolarEclipse(A.MakeTime(new Date('2035-09-01T00:00:00Z')), new A.Observer(36.24, 140.47, 30));
    const aeBegin = (ae.total_begin!.time.date.getTime() - Date.parse(doc.epoch!)) / 1000;
    const first = vis.findIndex((v) => v === 0) * 2;
    const total = vis.filter((v) => v === 0).length * 2;
    expect(vis[0]).toBeGreaterThan(0.05);
    expect(vis[0]).toBeLessThan(0.3);
    expect(Math.abs(first - aeBegin)).toBeLessThan(20);
    expect(Math.abs(total - 160.9)).toBeLessThan(15);
    expect(vis[vis.length - 1]).toBeGreaterThan(0);
    expect(el).toBeGreaterThan(50);
    expect(el).toBeLessThan(60);
  });

  it('描画の遮蔽天体に月が選ばれる', () => {
    const w = new World();
    w.load(doc);
    const e = w.body(EARTH)!;
    const sun = w.body(SUN)!;
    const others = w.bodies.filter((b) => b.spec.id !== EARTH && b.spec.class !== 'star').map((b) => ({ pos: w.position(b.spec.id), radius: b.derived.radius, id: b.spec.id }));
    const occ = eclipseOccluders(w.position(EARTH), e.derived.radius, { pos: w.position(SUN), radius: sun.derived.radius }, others);
    expect(occ.map((o) => (o as { id?: number }).id)).toContain(MOON);
  });
});
