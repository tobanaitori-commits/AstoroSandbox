/**
 * ADR 0022：sandbox の観測者（ホバリング・周回・自由落下）。基準の天体の時空で厳密に決める運動。
 * 単位：半径 r_s（= 2GM/c²）、時間 r_s/c。レイトレーサーへ渡す位置はシュワルツシルト・中性子星で r_s、カーで r_g = r_s/2。
 */
import { describe, expect, it } from 'vitest';
import {
  advanceObserver,
  observerAutoRate,
  observerLookBasis,
  observerPose,
  observerRadiusRange,
  parseObserver,
  startObserver,
  type SceneObserver,
} from '../src/world/observer';
import {
  advanceFreeFallFromRest,
  circularOrbitAngularVelocity,
  createFreeFallFromRest,
  freeFallFromRestTetrad,
  staticClockRate,
  staticTetrad,
} from '../src/physics/schwarzschild';
import { circularOrbitClockRate, iscoRadius, kerrAxisymmetricTetrad, kerrCircularOrbitTetrad } from '../src/physics/kerr';

const near = (a: readonly number[], b: readonly number[], tol: number) => a.forEach((x, i) => expect(Math.abs(x - b[i])).toBeLessThan(tol));

describe('parseObserver', () => {
  const ids = new Set([1, 2]);
  it('知っている mode・天体だけを読み、既定を埋める', () => {
    expect(parseObserver({ mode: 'fall', body: 1, radiusRs: 5 }, ids)).toEqual({ mode: 'fall', body: 1, radiusRs: 5, yawDeg: 0, elevationDeg: 0 });
    expect(parseObserver({ mode: 'orbit', body: 2, radiusRs: 10, yawDeg: 30, elevationDeg: 10, split: true }, ids)).toEqual({
      mode: 'orbit',
      body: 2,
      radiusRs: 10,
      yawDeg: 30,
      elevationDeg: 10,
    });
    expect(parseObserver({ mode: 'fall', body: 1, radiusRs: 2.2, split: true }, ids)!.split).toBe(true);
  });
  it('free・知らない mode・ない天体・壊れた半径は持たない', () => {
    expect(parseObserver({ mode: 'free', body: 1, radiusRs: 5 }, ids)).toBeUndefined();
    expect(parseObserver({ mode: 'warp', body: 1, radiusRs: 5 }, ids)).toBeUndefined();
    expect(parseObserver({ mode: 'fall', body: 9, radiusRs: 5 }, ids)).toBeUndefined();
    expect(parseObserver({ mode: 'fall', body: 1, radiusRs: -1 }, ids)).toBeUndefined();
    expect(parseObserver('x', ids)).toBeUndefined();
  });
});

describe('半径の範囲', () => {
  it('周回は ISCO × 1.01 から（シュワルツシルト 3 r_s、カーは χ による）、ホバリングは 1.05 r_s から', () => {
    expect(observerRadiusRange('orbit', 'schwarzschild', 0, 0).min).toBeCloseTo(3.03, 10);
    expect(observerRadiusRange('orbit', 'kerr', 0.998, 0).min).toBeCloseTo((iscoRadius(0.998) * 1.01) / 2, 10);
    expect(observerRadiusRange('hover', 'schwarzschild', 0, 0).min).toBe(1.05);
  });
  it('中性子星では表面より内側に入らない（表面に立つ = 表面でホバリング）', () => {
    expect(observerRadiusRange('hover', 'neutron_star', 0, 2.9).min).toBeGreaterThanOrEqual(2.9);
    expect(observerRadiusRange('fall', 'neutron_star', 0, 2.9).min).toBeGreaterThanOrEqual(2.9);
    expect(observerRadiusRange('orbit', 'neutron_star', 0, 2.9).min).toBeCloseTo(3.03, 10);
  });
});

describe('落下（bh-showcase の infall と同じ）', () => {
  const obs: SceneObserver = { mode: 'fall', body: 1, radiusRs: 5, yawDeg: (0.6 * 180) / Math.PI, elevationDeg: 25 };
  it('同じ座標時で半径・固有時間・テトラッドが同じ', () => {
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    let ref = createFreeFallFromRest(5);
    for (let i = 0; i < 40; i++) {
      rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, 0.5);
      ref = advanceFreeFallFromRest(ref, 0.5, 0.12);
    }
    const pose = observerPose(rt, obs, 'schwarzschild', 0, 0);
    expect(pose.radiusRs).toBeCloseTo(ref.r, 10);
    expect(rt.properTime).toBeCloseTo(ref.tau, 10);
    const dir = [Math.sin(0.6) * Math.cos((25 * Math.PI) / 180), Math.sin((25 * Math.PI) / 180), Math.cos(0.6) * Math.cos((25 * Math.PI) / 180)];
    near(pose.pos, dir.map((x) => x * ref.r), 1e-9);
    const t = freeFallFromRestTetrad(pose.pos, 5);
    near(pose.tetrad!.u, t.u, 1e-12);
  });
  it('地平面を越えて 0.12 r_s で止まる', () => {
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    for (let i = 0; i < 200; i++) rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, 1);
    const pose = observerPose(rt, obs, 'schwarzschild', 0, 0);
    expect(pose.stopped).toBe(true);
    expect(pose.insideHorizon).toBe(true);
    expect(pose.radiusRs).toBeCloseTo(0.12, 6);
    expect(observerAutoRate(rt, obs, 'schwarzschild', 0, 0)).toBe(0);
  });
  it('自動の速さは 0.55 r^{3/2} [r_s/c 毎秒]（bh-showcase の FALL_PLAYBACK）', () => {
    const rt = startObserver(obs, 'schwarzschild', 0, 0);
    expect(observerAutoRate(rt, obs, 'schwarzschild', 0, 0)).toBeCloseTo(0.55 * 5 ** 1.5, 10);
  });
  it('中性子星では表面で止まる', () => {
    const o: SceneObserver = { ...obs, radiusRs: 6 };
    let rt = startObserver(o, 'neutron_star', 0, 2.9);
    for (let i = 0; i < 200; i++) rt = advanceObserver(rt, o, 'neutron_star', 0, 2.9, 1);
    const pose = observerPose(rt, o, 'neutron_star', 0, 2.9);
    expect(pose.stopped).toBe(true);
    expect(pose.radiusRs).toBeGreaterThanOrEqual(2.9);
  });
  it('カーの落下は未計算（テトラッドなし、6E）', () => {
    const rt = startObserver(obs, 'kerr', 0.9, 0);
    expect(observerPose(rt, obs, 'kerr', 0.9, 0).tetrad).toBeNull();
  });
});

describe('ホバリング', () => {
  it('シュワルツシルト：静止観測者、時計の進み √(1 − 1/r)、固有時間は dτ = √(1 − 1/r) dT', () => {
    const obs: SceneObserver = { mode: 'hover', body: 1, radiusRs: 2.2, yawDeg: 0, elevationDeg: 0 };
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, 10);
    const pose = observerPose(rt, obs, 'schwarzschild', 0, 0);
    near(pose.pos, [0, 0, 2.2], 1e-12);
    near(pose.tetrad!.u, staticTetrad([0, 0, 2.2]).u, 1e-12);
    expect(pose.clockRate).toBeCloseTo(staticClockRate(2.2), 12);
    expect(rt.properTime).toBeCloseTo(10 * staticClockRate(2.2), 12);
  });
});

describe('周回', () => {
  it('シュワルツシルト：角速度 Ω で回り、傾き 0 では xz 面を +y から見て時計回り（カーの順行と同じ向き）', () => {
    const obs: SceneObserver = { mode: 'orbit', body: 1, radiusRs: 10, yawDeg: 90, elevationDeg: 0 };
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    const p0 = observerPose(rt, obs, 'schwarzschild', 0, 0).pos;
    near(p0, [10, 0, 0], 1e-9);
    const quarter = Math.PI / 2 / circularOrbitAngularVelocity(10);
    rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, quarter);
    near(observerPose(rt, obs, 'schwarzschild', 0, 0).pos, [0, 0, -10], 1e-6);
  });
  it('カー：kerr-bh の順行の観測者と同じ位置・テトラッド・時計の進み（r = 1.3 r_g、χ = 0.998）', () => {
    const chi = 0.998;
    const obs: SceneObserver = { mode: 'orbit', body: 1, radiusRs: 0.65, yawDeg: 90, elevationDeg: 0 };
    const rt = startObserver(obs, 'kerr', chi, 0);
    const pose = observerPose(rt, obs, 'kerr', chi, 0);
    const pos0: [number, number, number] = [Math.hypot(1.3, chi), 0, 0];
    near(pose.pos, pos0, 1e-12);
    const ref = kerrAxisymmetricTetrad(pos0, chi, kerrCircularOrbitTetrad(pos0, chi).u);
    near(pose.tetrad!.u, ref.u, 1e-12);
    for (let i = 0; i < 3; i++) near(pose.tetrad!.e[i], ref.e[i], 1e-12);
    expect(pose.clockRate).toBeCloseTo(circularOrbitClockRate(1.3, chi), 10);
  });
});

describe('視線の基底（bh-showcase の fallCamera・kerr-bh の順行と同じ）', () => {
  it('yaw = pitch = 0 で天体の方向を向き、yaw > 0 で −dir × ŷ 側へ回る', () => {
    const b = observerLookBasis([1, 0, 0], 0, 0);
    near(b.fwd, [-1, 0, 0], 1e-12);
    near(b.up, [0, 1, 0], 1e-12);
    const c = observerLookBasis([1, 0, 0], Math.PI / 2, 0);
    near(c.fwd, [0, 0, -1], 1e-12);
  });
});

import { splitHoverPose } from '../src/world/observer';

describe('画面の分割（bh-showcase の split と同じ、ADR 0022 §2.4）', () => {
  const obs: SceneObserver = { mode: 'fall', body: 1, radiusRs: 2.2, yawDeg: (0.6 * 180) / Math.PI, elevationDeg: 25, split: true };
  it('左はホバリング：開始の半径・同じ向きの静止観測者、固有時間は √(1 − 1/r₀) T', () => {
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, 1.5);
    const hover = splitHoverPose(rt, obs, 'schwarzschild', 0, 0)!;
    const fall = observerPose(rt, obs, 'schwarzschild', 0, 0);
    near(hover.dir, fall.dir, 1e-12);
    expect(hover.radiusRs).toBeCloseTo(2.2, 12);
    near(hover.tetrad!.u, staticTetrad(hover.pos).u, 1e-12);
    expect(hover.properTime).toBeCloseTo(1.5 * staticClockRate(2.2), 12);
  });
  it('分割しない・カー・中性子星では null', () => {
    const rt = startObserver(obs, 'schwarzschild', 0, 0);
    expect(splitHoverPose(rt, { ...obs, split: undefined }, 'schwarzschild', 0, 0)).toBeNull();
    expect(splitHoverPose(rt, obs, 'kerr', 0.5, 0)).toBeNull();
    expect(splitHoverPose(rt, obs, 'neutron_star', 0, 2.9)).toBeNull();
  });
});

import { surfacePose } from '../src/world/observer';
import { PLANET_INCLINATION, PLANET_PHASE0, PLANET_RADIUS, SURFACE_ANGLE, SURFACE_HEIGHT } from '../src/experiments/bh-showcase/params';
import { aberrateSourceDirection, boostedTetrad, circularOrbitLocalSpeed } from '../src/physics/schwarzschild';

describe('周回の始めの位相 phaseDeg', () => {
  it('軌道に沿って phaseDeg だけ進んだ位置から始める', () => {
    const obs: SceneObserver = { mode: 'orbit', body: 1, radiusRs: 10, yawDeg: 90, elevationDeg: 0, phaseDeg: 90 };
    near(observerPose(startObserver(obs, 'schwarzschild', 0, 0), obs, 'schwarzschild', 0, 0).pos, [0, 0, -10], 1e-9);
  });
});

describe('惑星の地表の観測者（bh-showcase の planet-surface と同じ、ADR 0022 §2.4）', () => {
  // bh-showcase：e1 = +x、nO = (0, cos i, −sin i)、e2 = nO × e1、位相 = PLANET_PHASE0 + Ω T、r = 10
  const obs: SceneObserver = {
    mode: 'orbit',
    body: 1,
    radiusRs: 10,
    yawDeg: 90,
    elevationDeg: (-PLANET_INCLINATION * 180) / Math.PI,
    phaseDeg: (PLANET_PHASE0 * 180) / Math.PI,
    surface: true,
  };
  it('位置・テトラッド・局所の上と北・地平線の下がりが同じ', () => {
    let rt = startObserver(obs, 'schwarzschild', 0, 0);
    rt = advanceObserver(rt, obs, 'schwarzschild', 0, 0, 37);
    const sp = surfacePose(rt, obs)!;
    const ci = Math.cos(PLANET_INCLINATION);
    const si = Math.sin(PLANET_INCLINATION);
    const nO = [0, ci, -si];
    const e1 = [1, 0, 0];
    const e2 = [0, -si, -ci];
    const ph = PLANET_PHASE0 + circularOrbitAngularVelocity(10) * 37;
    const xp = [0, 1, 2].map((k) => 10 * (Math.cos(ph) * e1[k] + Math.sin(ph) * e2[k]));
    const rHat = xp.map((x) => x / 10);
    const nS0 = [0, 1, 2].map((k) => -Math.cos(SURFACE_ANGLE) * rHat[k] + Math.sin(SURFACE_ANGLE) * nO[k]);
    const l = Math.hypot(...nS0);
    const nS = nS0.map((x) => x / l);
    const pos = [0, 1, 2].map((k) => xp[k] + (PLANET_RADIUS + SURFACE_HEIGHT) * nS[k]) as [number, number, number];
    near(sp.pos, pos, 1e-9);
    const t0 = [nO[1] * xp[2] - nO[2] * xp[1], nO[2] * xp[0] - nO[0] * xp[2], nO[0] * xp[1] - nO[1] * xp[0]];
    const tl = Math.hypot(...t0);
    const beta = circularOrbitLocalSpeed(Math.hypot(...pos));
    const betaVec = t0.map((x) => (beta * x) / tl) as [number, number, number];
    const tet = boostedTetrad(staticTetrad(pos), betaVec);
    near(sp.tetrad!.u, tet.u, 1e-9);
    near(sp.up, nS, 1e-12);
    const toBh = pos.map((x) => -x / Math.hypot(...pos)) as [number, number, number];
    const app = aberrateSourceDirection(toBh, betaVec);
    near(sp.bhApparent, app.map((x) => x / Math.hypot(...app)), 1e-9);
    expect(sp.horizonDip).toBeCloseTo(Math.acos(PLANET_RADIUS / (PLANET_RADIUS + SURFACE_HEIGHT)), 12);
    // observerPose も地表の姿勢を返す（時計の進みは地表の観測者のもの）
    expect(observerPose(rt, obs, 'schwarzschild', 0, 0).clockRate).toBeCloseTo(1 / tet.u[0], 9);
  });
  it('カー・中性子星では地表は出さない（null）', () => {
    const rt = startObserver(obs, 'schwarzschild', 0, 0);
    expect(surfacePose(rt, { ...obs, surface: undefined })).toBeNull();
  });
});
