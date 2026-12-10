import { describe, expect, it } from 'vitest';
import { AU } from '../src/world/units';
import { World } from '../src/world/world';

const Y_UP: [number, number, number] = [0, 1, 0];

/** 時間の逆戻し（ADR 0033）：ニュートン重力も 1PN（EIH）も速度の偶関数なので時間反転に対称。速度を反転して進めれば過去へ戻る */
describe('World：時間を逆に進める', () => {
  for (const onePN of [false, true]) {
    it(`進めて同じだけ戻すと元の状態・時刻・固有時間（1PN ${onePN ? 'あり' : 'なし'}）`, () => {
      const w = new World({ onePN });
      const sun = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
      const earth = w.add({ class: 'planet', mass: 3.003e-6, radius: 0.009158, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [AU, 0, 0], normal: Y_UP }, 'circular');
      if (!sun.ok || !earth.ok) throw new Error('place failed');
      const p0 = [...w.position(earth.id)];
      const v0 = [...w.velocity(earth.id)];
      const t0 = w.time;
      const T = 0.3 * 2 * Math.PI * Math.sqrt(AU ** 3);
      w.advance(T);
      const tau1 = w.properTime(earth.id);
      expect(Math.hypot(...w.position(earth.id).map((x, i) => x - p0[i])) / AU).toBeGreaterThan(0.5);
      w.advance(-T);
      expect(w.time).toBeCloseTo(t0, 6);
      expect(Math.hypot(...w.position(earth.id).map((x, i) => x - p0[i])) / AU).toBeLessThan(1e-7);
      expect(Math.hypot(...w.velocity(earth.id).map((x, i) => x - v0[i])) / Math.hypot(...v0)).toBeLessThan(1e-7);
      expect(Math.abs(w.properTime(earth.id))).toBeLessThan(1e-6 * tau1);
    });
  }
  it('過去へ進める：逆向きの 1/4 公転は前向きの 3/4 公転と同じ位置', () => {
    const mk = () => {
      const w = new World({ onePN: false });
      w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
      const e = w.add({ class: 'planet', mass: 3.003e-6, radius: 0.009158, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [AU, 0, 0], normal: Y_UP }, 'circular');
      if (!e.ok) throw new Error('place failed');
      return { w, id: e.id };
    };
    const a = mk();
    const b = mk();
    const ms = a.w.bodies[0].derived.mass;
    const P = 2 * Math.PI * Math.sqrt(AU ** 3 / (ms + 3.003e-6));
    a.w.advance(-P / 4);
    b.w.advance((3 * P) / 4);
    expect(a.w.time).toBeCloseTo(-P / 4, 6);
    const d = a.w.position(a.id).map((x, i) => x - b.w.position(b.id)[i]);
    // 円軌道の初速と周期の式の差（太陽も重心のまわりを動く）程度の差は残る
    expect(Math.hypot(...d) / AU).toBeLessThan(1e-4);
  });
});
