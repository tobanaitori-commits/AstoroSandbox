// ウラシマ効果のプリセット（ADR 0102）：rails の trip（宇宙船の往復）と World の時計
import { describe, expect, it } from 'vitest';
import { JULIAN_YEAR_S } from '../src/physics/relativisticTrip';
import { parseTripKey, railState, tripKey, tripRailFromKey, TRIP_LAUNCH_OFFSET } from '../src/world/rails';
import { parseScene } from '../src/world/scene';
import { C, T0_SECONDS, YEAR } from '../src/world/units';
import { World } from '../src/world/world';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';

const PROXIMA_KEY = 'trip:4.2465:1:1:217.429:-62.679';

describe('trip のキー', () => {
  it('読み書きが往復し、48 文字に収まる', () => {
    const p = parseTripKey(PROXIMA_KEY)!;
    expect(p).toEqual({ distanceLy: 4.2465, accelG: 1, betaMax: 1, raDeg: 217.429, decDeg: -62.679 });
    expect(tripKey(p)).toBe(PROXIMA_KEY);
    const long = tripKey({ distanceLy: 123456.1234, accelG: 12.345, betaMax: 0.999999, raDeg: 359.999, decDeg: -89.999 });
    expect(long.length).toBeLessThanOrEqual(48);
    expect(parseTripKey(long)).not.toBeNull();
  });

  it('範囲の外・壊れた形は null', () => {
    expect(parseTripKey('trip:0:1:1:0:0')).toBeNull();
    expect(parseTripKey('trip:4:1:1.5:0:0')).toBeNull();
    expect(parseTripKey('trip:4:1:1:400:0')).toBeNull();
    expect(parseTripKey('trip:4:1:1:0')).toBeNull();
    expect(parseTripKey('sat:moon')).toBeNull();
  });

  it('出発の位置は地球の半径の 2 倍、目的地の向きへ遠ざかる', () => {
    const r = tripRailFromKey(PROXIMA_KEY, 0)!;
    const s0 = railState(r, 0)!;
    expect(Math.hypot(...s0.pos)).toBeCloseTo(TRIP_LAUNCH_OFFSET, 12);
    const s1 = railState(r, 1e3 * 86400 * 365)!;
    const d = s1.pos.map((x, i) => x - s0.pos[i]);
    const n = Math.hypot(...d);
    for (let k = 0; k < 3; k++) expect(d[k] / n).toBeCloseTo(r.dir[k], 9);
    // 速度は c より小さい
    expect(Math.hypot(...s1.vel)).toBeLessThan(C);
  });
});

describe('World：往復した宇宙船の時計（ウラシマ効果）', () => {
  const scene = () =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [
        { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
        { id: 2, name: 'Earth', class: 'planet', mass: 3.003489e-6, radius: 0.00915768291, position: [215.032, 0, 0], velocity: [0, 0, -0.0688] },
        { id: 3, name: 'Ship', class: 'probe', position: [215.05, 0, 0], velocity: [0, 0, 0] },
      ],
      gravity: { onePN: true },
      rails: [{ id: 3, key: PROXIMA_KEY, parent: 2 }],
    });

  it('プロキシマを 1g で往復：帰ると船の時計は地球より約 4.66 年遅れ、船は地球のそばに戻る', () => {
    const w = new World({ onePN: true });
    w.load(scene());
    expect(w.isRail(3)).toBe(true);
    const info0 = w.tripInfo(3)!;
    expect(info0.state.phase).toBe('before');
    const total = info0.plan.totalT / T0_SECONDS;
    // 1 年ずつ進める（地球の公転を積分しながら）
    const yearsT = Math.ceil(total / YEAR) + 1;
    let maxBeta = 0;
    for (let k = 0; k < yearsT; k++) {
      w.advance(YEAR);
      const st = w.tripInfo(3)!.state;
      maxBeta = Math.max(maxBeta, Math.abs(st.beta));
      // 途中も船の時計は地球の時計 − 遅れ
      expect(w.properTime(2) - w.properTime(3)).toBeCloseTo(st.lag / T0_SECONDS, 6);
    }
    const info = w.tripInfo(3)!;
    expect(info.state.phase).toBe('home');
    const lagYears = ((w.properTime(2) - w.properTime(3)) * T0_SECONDS) / JULIAN_YEAR_S;
    expect(lagYears).toBeCloseTo(11.745 - 7.084, 2);
    const sep = Math.hypot(...w.relative(3, 2));
    expect(sep).toBeCloseTo(TRIP_LAUNCH_OFFSET, 9);
    expect(maxBeta).toBeGreaterThan(0.9);
    expect(maxBeta).toBeLessThan(0.95);
  });

  it('時計の進み dτ/dt は途中で 1/γ（地球の進みとの積）、時間を戻すと遅れも戻る', () => {
    const w = new World({ onePN: true });
    w.load(scene());
    w.advance(3 * YEAR);
    const st = w.tripInfo(3)!.state;
    const earth = w.clockRateMinus1(2);
    const ship = w.clockRateMinus1(3);
    expect(1 + ship).toBeCloseTo((1 + earth) / st.gamma, 12);
    const lag3 = w.properTime(2) - w.properTime(3);
    expect(lag3).toBeGreaterThan(0);
    w.advance(-2 * YEAR);
    const lag1 = w.properTime(2) - w.properTime(3);
    expect(lag1).toBeGreaterThan(0);
    expect(lag1).toBeLessThan(lag3);
    expect(lag1).toBeCloseTo(w.tripInfo(3)!.state.lag / T0_SECONDS, 6);
  });

  it('ふつうの天体の時計：光速に近い速さでも (1 − U/c²)√(1 − v²/c²)', () => {
    const w = new World({ onePN: false });
    w.load(
      parseScene({
        format: 'astrosandbox-scene',
        version: 1,
        bodies: [{ id: 1, name: 'Fast', class: 'probe', position: [0, 0, 0], velocity: [0.9 * C, 0, 0] }],
        gravity: { onePN: false },
      }),
    );
    expect(w.clockRate(1)).toBeCloseTo(Math.sqrt(1 - 0.81), 12);
  });
});

describe('プリセット', () => {
  it('urashima-proxima・urashima-vega に往復の宇宙船がいる', () => {
    for (const id of ['urashima-proxima', 'urashima-vega'] as const) {
      const doc = sandboxPresetScene(id);
      expect(doc.rails?.some((r) => r.key.startsWith('trip:'))).toBe(true);
      const w = new World({ onePN: doc.gravity.onePN });
      w.load(doc);
      const ship = doc.rails!.find((r) => r.key.startsWith('trip:'))!.id;
      expect(w.tripInfo(ship)).not.toBeNull();
    }
  });
});
