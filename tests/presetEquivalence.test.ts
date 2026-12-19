/**
 * ADR 0020：すべてのプリセットを sandbox のシーンから作る。載せ替えたプリセットが元の実験と同じ値を出すことを確かめる（同等性テスト）。
 * 単位系：sandbox は太陽単位（R☉・M☉・G = 1、src/world/units.ts）、nbody-lab は G = M = a = 1・c = cOverV の無次元。
 * 比べるのは無次元の量（1 周あたりの近点移動 [rad] など）。
 */
import { describe, expect, it } from 'vitest';
import { precessionPerOrbit } from '../src/physics/postNewtonian';
import { PrecessionSim } from '../src/experiments/nbody-lab/scenario';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { C, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

/** sandbox の 2 体の近点の向き（離心率ベクトル、Laplace–Runge–Lenz）を近点通過ごとに記録し、1 周あたりの移動 [rad] を返す */
function measureSandboxPrecession(w: World, a: number, b: number, orbits: number, stepsPerOrbit = 600): number {
  const ma = w.body(a)!.derived.mass;
  const mb = w.body(b)!.derived.mass;
  const mu = ma + mb;
  const rel = () => {
    const r = w.relative(b, a);
    const va = w.velocity(a);
    const vb = w.velocity(b);
    return [r[0], r[2], vb[0] - va[0], vb[2] - va[2]]; // xz 面
  };
  const r0 = Math.hypot(...w.relative(b, a));
  // 1 周の目安（ケプラー）
  const v0 = rel();
  const sp = Math.hypot(v0[2], v0[3]);
  const semi = 1 / (2 / r0 - (sp * sp) / mu);
  const period = 2 * Math.PI * Math.sqrt(semi ** 3 / mu);
  const dt = period / stepsPerOrbit;
  const angles: number[] = [];
  let prev = rel();
  for (let k = 0; k < (orbits + 0.5) * stepsPerOrbit; k++) {
    w.advance(dt);
    const cur = rel();
    const g0 = prev[0] * prev[2] + prev[1] * prev[3];
    const g1 = cur[0] * cur[2] + cur[1] * cur[3];
    if (g0 < 0 && g1 >= 0) {
      const s = g0 / (g0 - g1);
      const [x, y, vx, vy] = prev.map((p, i) => p + s * (cur[i] - p));
      const h = x * vy - y * vx;
      const r = Math.hypot(x, y);
      const ex = (vy * h) / mu - x / r;
      const ey = (-vx * h) / mu - y / r;
      angles.push(Math.atan2(ey, ex));
    }
    prev = cur;
  }
  let total = 0;
  for (let i = 1; i < angles.length; i++) {
    let d = angles[i] - angles[i - 1];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d;
  }
  return Math.abs(total) / (angles.length - 1);
}

describe('nbody-lab mercury-1pn-precession → sandbox bh-precession', () => {
  it('同じ無次元の条件：G(M+m)/(a c²) = 1/81、離心率 0.5', () => {
    const doc = sandboxPresetScene('bh-precession');
    const [bh, star] = doc.bodies;
    expect(bh.spec.class).toBe('black_hole');
    // 太陽型の恒星は近点で潮汐破壊されるので 1 M☉ の白色矮星（ADR 0044）
    expect(star.spec.class).toBe('white_dwarf');
    const M = bh.spec.class === 'black_hole' ? bh.spec.mass : 0;
    const mu = M + 1;
    const ra = Math.abs(star.position[0] - bh.position[0]);
    const v = Math.abs(star.velocity[2] - bh.velocity[2]);
    const a = 1 / (2 / ra - (v * v) / mu);
    expect((mu / (a * C * C)) * 81).toBeCloseTo(1, 6);
    expect(ra / a - 1).toBeCloseTo(0.5, 6);
  });

  it('1 周あたりの近点移動が nbody-lab の実測と 1% 以内で一致し、1PN の式 6πGM/(a(1−e²)c²) とも合う', () => {
    const w = new World();
    w.load(sandboxPresetScene('bh-precession'));
    const sandboxShift = measureSandboxPrecession(w, 1, 2, 3);
    expect(w.contact).toBeNull();

    const sim = new PrecessionSim({ integrator: 'dopri45', onePN: true, cOverV: 9 });
    for (let i = 0; i < 4000 && sim.passages < 4; i++) sim.advance(0.5);
    const nbodyShift = sim.measuredShiftRad!;
    expect(nbodyShift).not.toBeNull();

    expect(Math.abs(sandboxShift / nbodyShift - 1)).toBeLessThan(0.01);
    // 1PN の摂動の式（e = 0.5、c/v = 9）≈ 0.31 rad。1PN の数値解は高次の項のぶん式からわずかにずれる
    expect(Math.abs(sandboxShift / precessionPerOrbit(1, 1, 0.5, 9) - 1)).toBeLessThan(0.05);
  });
});

// ───────────── 6C-2：kerr-bh・compact-objects のプリセット（ADR 0021 §6） ─────────────
// 比べるのは、元の実験がレイトレーサーへ渡す値（カメラの位置 [r_g・R_s]・観測者のテトラッド・スピン・円盤・ジェット・視野角）。
// 元の実験のカメラは OrbitCameraRig（注視点 = BH、距離は r_g（kerr）・星の半径（compact））。

import { OrbitCameraRig } from '../src/core/cameraRig';
import type { Float64Vec3 } from '../src/core/floatingOrigin';
import { MASS_SOLAR } from '../src/experiments/bh-showcase/params';
import { compactPresetById } from '../src/experiments/compact-objects/params';
import { SIM_SPEED, kerrPresetById } from '../src/experiments/kerr-bh/params';
import { sceneCamera, type SandboxPresetId } from '../src/experiments/sandbox/params';
import { compactness, displaySpinHz } from '../src/physics/neutronStar';
import { kerrAxisymmetricTetrad, kerrZamoTetrad } from '../src/physics/kerr';
import { staticTetrad } from '../src/physics/schwarzschild';
import { cameraObserver, chooseExactBody, exactKindOf, kerrCameraObserver, toRaytracerUnits } from '../src/render/sandbox/exactRouting';
import { C_SI, GM_SUN_SI, schwarzschildRadius } from '../src/world/units';

const rigPos = (distance: number, yawDeg: number, elevationDeg: number, target: Float64Vec3 = [0, 0, 0]): Float64Vec3 => {
  const rig = new OrbitCameraRig();
  rig.target = target;
  rig.distance = distance;
  rig.yaw = (yawDeg * Math.PI) / 180;
  rig.pitch = (elevationDeg * Math.PI) / 180;
  return rig.position();
};

/** sandbox がプリセットを開いたときの、厳密に描く天体とカメラの位置 [その天体の r_s] */
function sandboxExactSetup(id: SandboxPresetId) {
  const doc = sandboxPresetScene(id);
  const w = new World();
  w.load(doc);
  const cam = sceneCamera(doc.view);
  const focus = doc.view!.focus!;
  const target = w.position(focus);
  const camPos = rigPos(cam.distance, cam.yawDeg, cam.elevationDeg, target);
  const body = w.body(focus)!;
  const rs = schwarzschildRadius(body.derived.mass);
  const chosen = chooseExactBody([{ id: focus, pos: target, rs }], camPos, null);
  const posRs = toRaytracerUnits({ camPos, bhPos: target, rs, c: C, time: 0 }).pos;
  return { spec: body.spec as unknown as Record<string, number>, mass: body.derived.mass, cam, chosen, focus, posRs };
}

const maxAbsDiff = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

describe('kerr-bh のプリセットを sandbox で（6C-2、ADR 0021 §6）', () => {
  for (const [sbId, kerrId] of [
    ['kerr-high-spin-shadow', 'high-spin-shadow'],
    ['kerr-relativistic-jet', 'relativistic-jet'],
  ] as const) {
    it(`${sbId}：BH・円盤・ジェット・カメラの位置 [r_g]・ZAMO のテトラッド・視野角が kerr-bh の ${kerrId} と同じ`, () => {
      const k = kerrPresetById(kerrId)!.params;
      const s = sandboxExactSetup(sbId);
      // 天体の属性
      expect(s.mass).toBeCloseTo(MASS_SOLAR[k.mass], 6);
      expect(s.spec.spin).toBe(k.spin);
      expect(s.spec.disk).toBe(k.disk ? 1 : 0);
      expect(s.spec.jet).toBe(k.jet ? 1 : 0);
      expect(s.spec.diskTiltDeg).toBe(k.tiltDeg);
      // 厳密に描く（カーのレイトレーサー）
      expect(s.chosen).toBe(s.focus);
      expect(exactKindOf('black_hole', s.spec.spin)).toBe('kerr');
      // カメラ：sandbox は r_s 単位 → r_g = r_s/2 単位
      const posRg = s.posRs.map((x) => 2 * x) as Float64Vec3;
      const ref = rigPos(k.cameraDistance!, k.yawDeg!, k.elevationDeg!);
      expect(maxAbsDiff(posRg, ref)).toBeLessThan(1e-6 * k.cameraDistance!);
      expect(s.cam.fovDeg).toBe(k.fovDeg);
      const display = sandboxPresetScene(sbId).display ?? {};
      expect(display.band ?? 'visible').toBe(k.band);
      expect(display.toneMapping ?? 'cinematic').toBe(k.toneMapping);
      // 観測者のテトラッド（kerr-bh の buildObserver と同じ作り方）
      const sb = kerrCameraObserver(posRg, k.spin, [0, 0, 0]);
      const kt = kerrAxisymmetricTetrad(ref, k.spin, kerrZamoTetrad(ref, k.spin).u);
      expect(sb.kind).toBe('zamo');
      expect(maxAbsDiff(sb.tetrad!.u, kt.u)).toBeLessThan(1e-6);
      for (let i = 0; i < 3; i++) expect(maxAbsDiff(sb.tetrad!.e[i], kt.e[i])).toBeLessThan(1e-6);
    });
  }
});

describe('compact-objects の pulsar-lensing を sandbox で（6C-2、ADR 0021 §6）', () => {
  it('中性子星・自転・磁軸・カメラの位置 [R_s]・静止観測者のテトラッド・視野角が同じ', () => {
    const c = compactPresetById('pulsar-lensing')!.params;
    const s = sandboxExactSetup('pulsar-lensing');
    expect(s.mass).toBe(c.nsMass);
    expect(s.spec.radiusKm).toBe(c.nsRadiusKm);
    expect(s.spec.spinHz).toBe(c.spinHz);
    expect(s.spec.magneticTiltDeg).toBe(c.magneticTiltDeg);
    // 表示：格子（橙の部分 = 重力がなければ見えない領域）・波長・トーンマップ（ADR 0021 §7）
    const display = sandboxPresetScene('pulsar-lensing').display ?? {};
    expect(display.grid ?? false).toBe(c.grid);
    expect(display.band ?? 'visible').toBe(c.band);
    expect(display.toneMapping ?? 'cinematic').toBe(c.toneMapping);
    expect(s.chosen).toBe(s.focus);
    expect(exactKindOf('neutron_star', 0)).toBe('neutron_star');
    // compact-objects：カメラの距離は星の半径単位 → レイトレーサーへは R_s 単位（× R/R_s = 1/u）
    const starRadiusRs = 1 / compactness(c.nsMass, c.nsRadiusKm);
    const ref = rigPos(c.cameraDistance! * starRadiusRs, c.yawDeg!, c.elevationDeg!);
    // 太陽単位の r_s（units.ts）と km の r_s（schwarzschild.ts）は定数の桁の違いだけ
    expect(maxAbsDiff(s.posRs, ref)).toBeLessThan(1e-5 * c.cameraDistance! * starRadiusRs);
    expect(s.cam.fovDeg).toBe(40); // compact-objects の ORBIT_FOV_DEG
    const sb = cameraObserver(s.posRs, [0, 0, 0]);
    const ct = staticTetrad(ref);
    expect(sb.kind).toBe('static');
    expect(maxAbsDiff(sb.tetrad.u, ct.u)).toBeLessThan(1e-5);
    for (let i = 0; i < 3; i++) expect(maxAbsDiff(sb.tetrad.e[i], ct.e[i])).toBeLessThan(1e-5);
  });
});

describe('6C-2 のプリセットの時間の速さ（ADR 0021 §6）', () => {
  it('kerr-bh の 2 種：1 実秒で座標時が kerr-bh の ZAMO と同じだけ進む（SIM_SPEED [r_g/c]）', () => {
    for (const id of ['kerr-high-spin-shadow', 'kerr-relativistic-jet'] as const) {
      const doc = sandboxPresetScene(id);
      const secondsPerReal = 10 ** doc.time!.log10Rate;
      const rgOverC = (doc.bodies[0].spec as { mass: number }).mass * (GM_SUN_SI / C_SI ** 3);
      expect(secondsPerReal / rgOverC).toBeCloseTo(SIM_SPEED.zamo, 4);
    }
  });

  it('pulsar-lensing：1 実秒で回る回数が compact-objects の表示の自転（displaySpinHz）と同じ', () => {
    const doc = sandboxPresetScene('pulsar-lensing');
    const spinHz = (doc.bodies[0].spec as { spinHz: number }).spinHz;
    expect(spinHz * 10 ** doc.time!.log10Rate).toBeCloseTo(displaySpinHz(spinHz), 4);
  });
});

// ───────────── 6C-3：観測者のプリセット（ADR 0022） ─────────────

import { observerPose, startObserver, advanceObserver } from '../src/world/observer';
import { kerrCircularOrbitTetrad, rotateAboutSpinAxis } from '../src/physics/kerr';
import { advanceFreeFallFromRest, createFreeFallFromRest, freeFallFromRestTetrad } from '../src/physics/schwarzschild';
import { presetById as bhPresetById } from '../src/experiments/bh-showcase/params';

describe('kerr-bh extreme-time-dilation を sandbox で（ADR 0022）', () => {
  it('順行の円軌道の観測者の位置・テトラッド・視線・視野角・時間の速さが kerr-bh と同じ', () => {
    const k = kerrPresetById('extreme-time-dilation')!.params;
    const doc = sandboxPresetScene('kerr-extreme-time-dilation');
    const bh = doc.bodies[0].spec as unknown as Record<string, number>;
    expect(bh.mass).toBe(MASS_SOLAR[k.mass]);
    expect(bh.spin).toBe(k.spin);
    expect(bh.disk).toBe(k.disk ? 1 : 0);
    const o = doc.observer!;
    expect(o.mode).toBe('orbit');
    expect(2 * o.radiusRs).toBeCloseTo(k.orbitRadius!, 12);
    // kerr-bh：azimuth = 0 で +x 軸上の [√(r² + χ²), 0, 0]、テトラッドは kerrAxisymmetricTetrad(円軌道の u)
    const rt = startObserver(o, 'kerr', k.spin, 0);
    const pose = observerPose(rt, o, 'kerr', k.spin, 0);
    const pos0: Float64Vec3 = [Math.hypot(k.orbitRadius!, k.spin), 0, 0];
    expect(maxAbsDiff(pose.pos, pos0)).toBeLessThan(1e-12);
    const ref = kerrAxisymmetricTetrad(pos0, k.spin, kerrCircularOrbitTetrad(pos0, k.spin).u);
    expect(maxAbsDiff(pose.tetrad!.u, ref.u)).toBeLessThan(1e-12);
    // 視線：kerr-bh の rig.yaw・pitch（BH 方向を基準）と視野角 = rig.distance
    const cam = sceneCamera(doc.view);
    expect(cam.yawDeg).toBe(k.yawDeg);
    expect(cam.elevationDeg).toBe(k.elevationDeg);
    expect(cam.fovDeg).toBe(k.fovDeg);
    // 時間：1 実秒で kerr-bh の SIM_SPEED.prograde [r_g/c]
    const rgOverC = bh.mass * (GM_SUN_SI / C_SI ** 3);
    expect(10 ** doc.time!.log10Rate / rgOverC).toBeCloseTo(SIM_SPEED.prograde, 4);
    // 1/4 周後も kerr-bh の azimuth の進め方（Ω dT で rotateAboutSpinAxis）と同じ位置
    const omega = 1 / (k.orbitRadius! ** 1.5 + k.spin);
    const dTg = Math.PI / 2 / omega;
    const later = observerPose(advanceObserver(rt, o, 'kerr', k.spin, 0, dTg / 2), o, 'kerr', k.spin, 0);
    expect(maxAbsDiff(later.pos, rotateAboutSpinAxis(pos0, Math.PI / 2))).toBeLessThan(1e-9);
  });
});

describe('bh-showcase infall-comparison を sandbox で（ADR 0022）', () => {
  it('10 M☉・5 r_s から静止解放、落下の向き（方位 0.6 rad・仰角 25°）・視野角 80°、同じ座標時で半径・固有時間・テトラッドが同じ', () => {
    const b = bhPresetById('infall-comparison')!.params;
    const doc = sandboxPresetScene('bh-infall');
    const bh = doc.bodies[0].spec as unknown as Record<string, number>;
    expect(bh.mass).toBe(MASS_SOLAR[b.mass as keyof typeof MASS_SOLAR]);
    expect(bh.spin).toBe(0);
    expect(bh.disk).toBe(b.disk ? 1 : 0);
    const o = doc.observer!;
    expect(o.mode).toBe('fall');
    expect(o.radiusRs).toBe(b.startRadius);
    // bh-showcase の FALL_DIR（index.ts）：方位 0.6 rad、仰角 25°
    const FALL_DIR = [Math.sin(0.6) * Math.cos((25 * Math.PI) / 180), Math.sin((25 * Math.PI) / 180), Math.cos(0.6) * Math.cos((25 * Math.PI) / 180)];
    let rt = startObserver(o, 'schwarzschild', 0, 0);
    let ref = createFreeFallFromRest(b.startRadius!);
    for (let i = 0; i < 25; i++) {
      rt = advanceObserver(rt, o, 'schwarzschild', 0, 0, 0.4);
      ref = advanceFreeFallFromRest(ref, 0.4, 0.12);
    }
    const pose = observerPose(rt, o, 'schwarzschild', 0, 0);
    expect(maxAbsDiff(pose.pos, FALL_DIR.map((x) => x * ref.r))).toBeLessThan(1e-9);
    expect(rt.properTime).toBeCloseTo(ref.tau, 10);
    expect(maxAbsDiff(pose.tetrad!.u, freeFallFromRestTetrad(pose.pos, b.startRadius!).u)).toBeLessThan(1e-12);
    // 視線は BH の方向（yaw = pitch = 0）、視野角 80°（bh-showcase の落下の既定）
    const cam = sceneCamera(doc.view);
    expect([cam.yawDeg, cam.elevationDeg, cam.fovDeg]).toEqual([0, 0, 80]);
    // 時間の速さはシーンに書かない（観測者の自動の速さ = bh-showcase の 0.55 r^{3/2}）
    expect(doc.time).toBeUndefined();
  });
});

import { splitHoverPose } from '../src/world/observer';

describe('bh-showcase hover-vs-fall を sandbox で（ADR 0022 §2.4）', () => {
  it('10⁸ M☉・2.2 r_s、左は同じ点の静止観測者・右は落下、視野角 70°、同じ T で両方の固有時間が bh-showcase と同じ', () => {
    const b = bhPresetById('hover-vs-fall')!.params;
    const doc = sandboxPresetScene('bh-hover-vs-fall');
    const bh = doc.bodies[0].spec as unknown as Record<string, number>;
    expect(bh.mass).toBe(MASS_SOLAR[b.mass as keyof typeof MASS_SOLAR]);
    expect(bh.disk).toBe(b.disk ? 1 : 0);
    const o = doc.observer!;
    expect(o).toMatchObject({ mode: 'fall', radiusRs: b.startRadius, split: true });
    let rt = startObserver(o, 'schwarzschild', 0, 0);
    let ref = createFreeFallFromRest(b.startRadius!);
    for (let i = 0; i < 10; i++) {
      rt = advanceObserver(rt, o, 'schwarzschild', 0, 0, 0.3);
      ref = advanceFreeFallFromRest(ref, 0.3, 0.12);
    }
    const hover = splitHoverPose(rt, o, 'schwarzschild', 0, 0)!;
    const FALL_DIR = [Math.sin(0.6) * Math.cos((25 * Math.PI) / 180), Math.sin((25 * Math.PI) / 180), Math.cos(0.6) * Math.cos((25 * Math.PI) / 180)];
    expect(maxAbsDiff(hover.pos, FALL_DIR.map((x) => x * b.startRadius!))).toBeLessThan(1e-9);
    expect(maxAbsDiff(hover.tetrad!.u, staticTetrad(hover.pos).u)).toBeLessThan(1e-12);
    // bh-showcase：hoverTau += dT · √(1 − 1/r₀)、落下は fall.tau
    expect(hover.properTime).toBeCloseTo(3 * Math.sqrt(1 - 1 / b.startRadius!), 12);
    expect(rt.properTime).toBeCloseTo(ref.tau, 10);
    expect(sceneCamera(doc.view).fovDeg).toBe(70);
  });
});

import { PLANET_INCLINATION, PLANET_ORBIT, PLANET_PHASE0 } from '../src/experiments/bh-showcase/params';

describe('bh-showcase planet-surface を sandbox で（ADR 0022 §2.4）', () => {
  it('10⁸ M☉・r = 10 r_s・傾き 10°・位相 2.2 rad の惑星の地表、視線・視野角 72°・速さ 8 r_s/c 毎秒が同じ', () => {
    const b = bhPresetById('planet-surface')!.params;
    const doc = sandboxPresetScene('bh-planet-surface');
    const bh = doc.bodies[0].spec as unknown as Record<string, number>;
    expect(bh.mass).toBe(MASS_SOLAR[b.mass as keyof typeof MASS_SOLAR]);
    expect(bh.disk).toBe(b.disk ? 1 : 0);
    const o = doc.observer!;
    expect(o).toMatchObject({ mode: 'orbit', radiusRs: PLANET_ORBIT, surface: true, yawDeg: 90 });
    expect(o.elevationDeg).toBeCloseTo((-PLANET_INCLINATION * 180) / Math.PI, 10);
    expect(o.phaseDeg!).toBeCloseTo((PLANET_PHASE0 * 180) / Math.PI, 9);
    // bh-showcase の地表視点の既定：rig.distance = 72（視野角）、yaw = 0、pitch = 90° − 65° − 0.1 rad
    const cam = sceneCamera(doc.view);
    expect(cam.fovDeg).toBe(72);
    expect(cam.yawDeg).toBe(0);
    expect(cam.elevationDeg).toBeCloseTo(25 - (0.1 * 180) / Math.PI, 9);
    // 速さ：bh-showcase の SIM_SPEED = 8 [r_s/c 毎実秒]
    const rsOverC = 2 * bh.mass * (GM_SUN_SI / C_SI ** 3);
    expect(10 ** doc.time!.log10Rate / rsOverC).toBeCloseTo(8, 4);
  });
});

import { ClockBoard, placedClockPosition } from '../src/experiments/bh-showcase/clockBoard';
import { CLOCK_SPACING, CLOCKS_DISTANT_FOV, DISTANT_RADIUS_RANGE, FALL_DIR as BH_FALL_DIR } from '../src/experiments/bh-showcase/params';
import { buildClockSet, clocksAutoRate, clocksNow } from '../src/world/sceneClocks';
import { createClockWorldline, seenByDistantObserver } from '../src/physics/schwarzschildClocks';
import { SINGULARITY_STOP_RADIUS } from '../src/experiments/bh-showcase/params';

describe('bh-showcase time-clocks を sandbox で（ADR 0023）', () => {
  const b = bhPresetById('time-clocks')!.params;
  const doc = sandboxPresetScene('bh-time-clocks');
  const board = new ClockBoard(BH_FALL_DIR, CLOCK_SPACING);
  const ref = board.state.clocks;
  const set = buildClockSet(doc.clocks!);

  it('いて座 A*・円盤なし・格子あり、遠方 40 r_s・方位 0.6 rad・仰角 25°・視野角 22°、速さは自動', () => {
    const bh = doc.bodies[0].spec as unknown as Record<string, number>;
    expect(bh.mass).toBe(MASS_SOLAR[b.mass as keyof typeof MASS_SOLAR]);
    expect(bh.disk).toBe(b.disk ? 1 : 0);
    expect(bh.spin).toBe(0);
    expect(doc.display?.grid).toBe(b.showGrid);
    expect(doc.time).toBeUndefined();
    const cam = sceneCamera(doc.view);
    expect(cam.distance / schwarzschildRadius(bh.mass)).toBeCloseTo(DISTANT_RADIUS_RANGE.default, 8);
    expect(cam.fovDeg).toBe(CLOCKS_DISTANT_FOV);
    const rig = new OrbitCameraRig();
    rig.yaw = (cam.yawDeg * Math.PI) / 180;
    rig.pitch = (cam.elevationDeg * Math.PI) / 180;
    rig.distance = 1;
    rig.target = [0, 0, 0];
    expect(maxAbsDiff(rig.position(), BH_FALL_DIR)).toBeLessThan(1e-9);
  });

  it('時計の種類・半径・向き・円軌道の面が bh-showcase の既定の並びと同じ', () => {
    expect(set.clocks).toHaveLength(ref.length);
    set.clocks.forEach((c, i) => {
      expect(c.kind).toBe(ref[i].kind);
      expect(c.radius).toBe(ref[i].radius);
      expect(maxAbsDiff(c.dir, ref[i].dir)).toBeLessThan(1e-9);
      expect(maxAbsDiff(c.normal, ref[i].normal)).toBeLessThan(1e-9);
    });
  });

  it('同じ T での位置・固有時間・遠方に見える時刻と、自動の速さが同じ', () => {
    for (const T of [0, 5, 20, 40, 60]) {
      const now = clocksNow(set, T, DISTANT_RADIUS_RANGE.default);
      ref.forEach((c, i) => {
        const wl = createClockWorldline(c, SINGULARITY_STOP_RADIUS);
        const ev = wl.at(T - c.epoch);
        expect(now[i].event.tau).toBe(ev.tau);
        expect(maxAbsDiff(now[i].pos, placedClockPosition(c, set.e2[i], ev))).toBeLessThan(1e-9);
        const seen = seenByDistantObserver(wl, DISTANT_RADIUS_RANGE.default, T - c.epoch);
        expect(now[i].seen?.tauEmit).toBe(seen?.tauEmit);
      });
      // bh-showcase の autoDT（時計視点・遠方の観測者）：0.55 · max(落下中の最小の r, 0.3)^{3/2}
      let rRef = Infinity;
      now.forEach((c, i) => {
        if (ref[i].kind !== 'static' && !c.event.ended) rRef = Math.min(rRef, c.event.r);
      });
      const want = Number.isFinite(rRef) ? 0.55 * Math.max(rRef, 0.3) ** 1.5 : null;
      expect(clocksAutoRate(set, now)).toBe(want);
    }
  });
});

import { BROWN_DWARF, EARTH_RADIUS_KM, GAS_GIANT, WHITE_DWARF, gasGiantProperties, keplerAngularVelocity } from '../src/physics/compactCatalog';
import { GAS_GIANT_TIME_SCALE } from '../src/render/compact/compactScene';
import { CLOSE_ENTER_RADII, chooseCloseBody, closeViewParams } from '../src/render/sandbox/closeRouting';
import { deriveBody } from '../src/world/bodies';
import { KM } from '../src/world/units';

describe('compact-objects の白色矮星・褐色矮星・ガス惑星を sandbox で（ADR 0024）', () => {
  const cases = [
    { id: 'white-dwarf', view: 'white_dwarf' },
    { id: 'brown-dwarf', view: 'brown_dwarf' },
    { id: 'gas-giant-ring', view: 'gas_giant' },
  ] as const;
  for (const { id, view } of cases) {
    it(`${id}：カメラ（赤道半径の単位の距離・方位・仰角・視野角 40°）・波長・トーンマップ・近接描画の振り分け`, () => {
      const c = compactPresetById(id)!.params;
      const doc = sandboxPresetScene(id as SandboxPresetId);
      const b = doc.bodies[0];
      const d = deriveBody(b.spec);
      const cam = sceneCamera(doc.view);
      expect(cam.distance / d.radius).toBeCloseTo(c.cameraDistance as number, 9);
      expect(cam.yawDeg).toBe(c.yawDeg);
      expect(cam.elevationDeg).toBe(c.elevationDeg);
      expect(cam.fovDeg).toBe(40);
      expect(doc.display?.band ?? 'visible').toBe(c.band);
      expect(doc.display?.toneMapping ?? 'cinematic').toBe(c.toneMapping);
      // 地球の大きさの比較は大きさの物差し（地球）に置き換えた（ADR 0108）
      expect(doc.display?.sizeRuler?.ref === 'earth').toBe(c.earthCompare);
      const rig = new OrbitCameraRig();
      rig.yaw = (cam.yawDeg * Math.PI) / 180;
      rig.pitch = (cam.elevationDeg * Math.PI) / 180;
      rig.distance = cam.distance;
      rig.target = [0, 0, 0];
      expect(cam.distance / d.radius).toBeLessThan(CLOSE_ENTER_RADII);
      expect(chooseCloseBody([{ id: b.spec.id, pos: b.position, radius: d.radius }], rig.position(), null)).toBe(b.spec.id);
      expect(closeViewParams(b.spec, d, 0).view).toBe(view);
    });
  }

  it('white-dwarf：シリウス B の質量・半径・温度、地球の大きさの比', () => {
    const doc = sandboxPresetScene('white-dwarf');
    const spec = doc.bodies[0].spec;
    const d = deriveBody(spec);
    expect(d.mass).toBe(WHITE_DWARF.massSolar);
    expect(d.radius / KM).toBeCloseTo(WHITE_DWARF.radiusKm, 6);
    const p = closeViewParams(spec, d, 0);
    expect(p.tempK).toBe(WHITE_DWARF.tempK);
    expect(p.earthScale).toBeCloseTo(EARTH_RADIUS_KM / WHITE_DWARF.radiusKm, 9);
  });

  it('brown-dwarf：47 木星質量・0.95 木星半径・1,300 K', () => {
    const doc = sandboxPresetScene('brown-dwarf');
    const d = deriveBody(doc.bodies[0].spec);
    expect(d.mass / 9.547919e-4).toBeCloseTo(BROWN_DWARF.massJupiter, 6);
    expect(d.radius / KM / 71492).toBeCloseTo(BROWN_DWARF.radiusJupiter, 6);
    expect(closeViewParams(doc.bodies[0].spec, d, 0).tempK).toBe(BROWN_DWARF.tempK);
  });

  it('gas-giant-ring：扁平・自転・環の粒子の角速度が同じ、速さは 1 秒で 1,200 秒', () => {
    const doc = sandboxPresetScene('gas-giant-ring');
    const spec = doc.bodies[0].spec;
    const d = deriveBody(spec);
    const p = closeViewParams(spec, d, 0);
    expect(p.ring).toBe(true);
    expect(p.oblate).toBeCloseTo(1 - GAS_GIANT.flattening, 12);
    expect(p.spinRate / ((2 * Math.PI * GAS_GIANT_TIME_SCALE) / GAS_GIANT.rotationPeriodS)).toBeCloseTo(1, 9);
    const omega1 = keplerAngularVelocity(GAS_GIANT.equatorialRadiusKm, gasGiantProperties().gm) * GAS_GIANT_TIME_SCALE;
    expect(p.ringOmega1 / omega1).toBeCloseTo(1, 6);
    expect(10 ** doc.time!.log10Rate).toBeCloseTo(GAS_GIANT_TIME_SCALE, 6);
  });
});

import { sunPresetById } from '../src/experiments/sun-showcase/params';
import { closeKindOf, sunCloseBand, sunCloseMode } from '../src/render/sandbox/closeRouting';

describe('sun-showcase の 3 種を sandbox で（ADR 0025）', () => {
  for (const id of ['solar-overview', 'photosphere-halpha', 'solar-interior-walk'] as const) {
    it(`${id}：見え方・波長・トーンマップ・黒点・コロナ・探針・カメラ`, () => {
      const p = sunPresetById(id)!.params;
      const doc = sandboxPresetScene(id);
      const b = doc.bodies[0];
      const d = deriveBody(b.spec);
      expect(closeKindOf(b.spec)).toBe('sun');
      const mode = sunCloseMode(doc.standOn === b.spec.id, doc.display?.starInterior ?? false);
      expect(mode).toBe(p.view);
      const band = doc.display?.band ?? 'visible';
      expect(sunCloseBand(mode, band)).toBe(sunCloseBand(p.view, p.band));
      expect(band).toBe(p.band);
      expect(doc.display?.toneMapping ?? 'cinematic').toBe(p.toneMapping);
      expect(doc.display?.spots ?? true).toBe(p.spots);
      expect(doc.display?.corona ?? true).toBe(p.corona);
      expect(doc.display?.probeRadius ?? 0.5).toBe(p.probeRadius);
      const cam = sceneCamera(doc.view);
      expect(cam.yawDeg).toBe(p.yawDeg ?? 0);
      expect(cam.elevationDeg).toBe(p.elevationDeg);
      if (p.view === 'photosphere') expect(cam.fovDeg).toBe(p.fovDeg);
      else {
        expect(cam.fovDeg).toBe(40);
        expect(cam.distance / d.radius).toBeCloseTo(p.cameraDistance!, 9);
        const rig = new OrbitCameraRig();
        rig.yaw = (cam.yawDeg * Math.PI) / 180;
        rig.pitch = (cam.elevationDeg * Math.PI) / 180;
        rig.distance = cam.distance;
        rig.target = [0, 0, 0];
        expect(chooseCloseBody([{ id: b.spec.id, pos: b.position, radius: d.radius }], rig.position(), null)).toBe(b.spec.id);
      }
    });
  }
});

describe('nbody-lab binary-bh-gw-chirp → sandbox bh-gw-chirp（ADR 0044 §3）', () => {
  it('合体までの時間（GM/c³）・残る質量が BinarySim と一致する', async () => {
    const { BinarySim } = await import('../src/experiments/nbody-lab/scenario');
    const sim = new BinarySim({ massRatio: 0.82, onePN: true });
    let tNb = Number.NaN;
    for (let k = 0; k < 200000 && !sim.merged; k++) {
      const before = sim.time;
      sim.advance(0.002);
      if (sim.merged) tNb = before;
    }
    expect(sim.merged).toBe(true);

    const doc = sandboxPresetScene('bh-gw-chirp');
    expect(doc.gravity.radiationReaction).toBe(true);
    const w = new World();
    w.load(doc);
    const M = doc.bodies.reduce((s, b) => s + (b.spec as { mass: number }).mass, 0);
    const unit = M / C ** 3;
    for (let k = 0; k < 20000 && w.events.length === 0; k++) w.advance(1 * unit);
    expect(w.contact).toBeNull();
    expect(w.events).toHaveLength(1);
    const ev = w.events[0];
    expect(ev.outcome).toBe('merge');
    const tSb = ev.time / unit;
    // nbody-lab は表示の刻み（約 0.2 GM/c³）単位で合体を見つける
    expect(Math.abs(tSb - tNb)).toBeLessThan(2);
    expect(tSb).toBeGreaterThan(1000);
    const rem = w.bodies[0];
    expect(w.bodies).toHaveLength(1);
    expect(rem.derived.mass / M).toBeCloseTo(sim.remnantMass, 9);
    // 質量比 0.82（η = 0.2476）のスピンのない合体：χ_f ≈ 0.681（等質量なら 0.687）
    expect((rem.spec as { spin: number }).spin).toBeCloseTo(0.681, 3);
  });

  it('時間を戻すと合体の前の 2 つの BH に戻り、離れていく（放射反作用の符号を反転）', () => {
    const doc = sandboxPresetScene('bh-gw-chirp');
    const w = new World();
    w.load(doc);
    const M = doc.bodies.reduce((s, b) => s + (b.spec as { mass: number }).mass, 0);
    const unit = M / C ** 3;
    const r0 = Math.hypot(...w.relative(1, 2));
    for (let k = 0; k < 20000 && w.events.length === 0; k++) w.advance(10 * unit);
    expect(w.bodies).toHaveLength(1);
    w.advance(-w.time);
    expect(w.bodies).toHaveLength(2);
    expect(w.time).toBeCloseTo(0, 6);
    // 出発点の間隔に戻る（散逸のある運動を逆に積分したので許容差は大きめ）
    expect(Math.hypot(...w.relative(1, 2)) / r0).toBeCloseTo(1, 3);
  });
});

describe('nbody-lab tde-swift-j1644 → sandbox bh-tde（ADR 0044 §4）', () => {
  it('r_t で潮汐破壊になり、結果・近点・t_fb・束縛の割合が TdeSim と同じ', async () => {
    const { TdeSim } = await import('../src/experiments/nbody-lab/scenario');
    const { horizonRadiusM, tidalRadiusM, SOLAR_RADIUS_M } = await import('../src/physics/tde');
    const { streamBoundFraction } = await import('../src/world/tdeStream');
    const sim = new TdeSim({ bhMassSolar: 1e6, penetration: 1.5 });
    const doc = sandboxPresetScene('bh-tde');
    const w = new World();
    w.load(doc);
    const R = w.body(2)!.derived.radius;
    const rt = tidalRadiusM(1, R, 1e6) / SOLAR_RADIUS_M;
    for (let k = 0; k < 4000 && w.events.length === 0; k++) w.advance(0.05);
    expect(w.events).toHaveLength(1);
    const ev = w.events[0];
    expect(ev.outcome).toBe('tidal_disruption');
    expect(sim.outcome).toBe('disrupted');
    expect(w.body(2)).toBeUndefined();
    expect(w.streams).toHaveLength(1);
    const s = w.streams[0];
    // 壊れた位置は r_t
    expect(Math.hypot(...s.x0) / rt).toBeCloseTo(1, 6);
    // 近点 = r_t / 1.5（nbody-lab の penetration）
    expect(s.rp / (sim.periapsisM / SOLAR_RADIUS_M)).toBeCloseTo(R, 3);
    // t_fb：恒星の半径（MIST 1.0018 R☉）の分だけ違う：t_fb ∝ r_p³/R^(3/2) ∝ R^(3/2)
    expect((s.tfb * T0_SECONDS) / sim.fallbackTimeSec).toBeCloseTo(R ** 1.5, 3);
    expect(streamBoundFraction(s)).toBeCloseTo(0.5, 2);
    expect(sim.horizonRadiusM / SOLAR_RADIUS_M).toBeLessThan(rt);
    expect(horizonRadiusM(1e6, 0)).toBeCloseTo(sim.horizonRadiusM, 0);
    // 時間を戻すと恒星に戻る
    w.advance(-w.time);
    expect(w.body(2)).toBeDefined();
    expect(w.streams).toHaveLength(0);
  });

  it('BH が重すぎる（10⁹ M☉、r_t < r_+）と丸呑み（潮汐破壊にならない）', () => {
    const doc = sandboxPresetScene('bh-tde');
    (doc.bodies[0].spec as { mass: number }).mass = 1e9;
    const w = new World();
    w.load(doc);
    for (let k = 0; k < 4000 && w.events.length === 0; k++) w.advance(0.05);
    expect(w.events).toHaveLength(1);
    expect(w.events[0].outcome).toBe('swallow');
    expect(w.streams).toHaveLength(0);
  });
});

describe('comet-showcase sl9-tidal-breakup → sandbox sl9-tidal-breakup（ADR 0044 §5）', () => {
  it('分裂の時刻（近木点から）・距離・破片の数が comet-showcase と同じ', async () => {
    const { parseCometPresets } = await import('../src/experiments/comet-showcase/params');
    const showcaseJson = (await import('../src/data/presets/comet-showcase.json')).default;
    const { SL9, JUPITER, sl9BreakupTimeSec } = await import('../src/physics/cometImpact');
    const { INTERACTION_RULES } = await import('../src/physics/interactionRules');
    const { KM } = await import('../src/world/units');
    const pr = parseCometPresets(showcaseJson).presets.find((p) => p.id === 'sl9-tidal-breakup')!.params;
    // 規則の強度は comet-showcase のプリセットと同じ
    expect(INTERACTION_RULES.find((r) => r.id === 'comet_tidal_breakup')!.tensileStrengthPa).toBe(pr.sl9StrengthPa);
    const doc = sandboxPresetScene('sl9-tidal-breakup');
    const w = new World();
    w.load(doc);
    const [jup, comet] = doc.bodies.map((b) => b.spec.id);
    const RJ = JUPITER.radiusKm * KM;
    // 近木点の時刻：初めの位置から放物線の時刻（Barker、D = tan(ν/2)）
    const r0 = Math.hypot(...w.relative(comet, jup)) / RJ;
    const d0 = Math.sqrt(r0 / SL9.perijoveRj - 1);
    const unitS = Math.sqrt((2 * (SL9.perijoveRj * JUPITER.radiusKm * 1000) ** 3) / (6.6743e-11 * JUPITER.massKg));
    const tPeri = (unitS * (d0 + d0 ** 3 / 3)) / T0_SECONDS;
    w.advance(tPeri + 3600 / T0_SECONDS);
    expect(w.events).toHaveLength(1);
    const ev = w.events[0];
    expect(ev.outcome).toBe('breakup');
    expect((ev.time - tPeri) * T0_SECONDS).toBeCloseTo(sl9BreakupTimeSec(pr.sl9StrengthPa)!, -1);
    expect(ev.resultIds).toHaveLength(SL9.fragmentCount);
    expect(w.bodies.filter((b) => b.spec.class === 'comet')).toHaveLength(SL9.fragmentCount);
  });
});

describe('comet-showcase chelyabinsk-airburst → sandbox asteroid-airburst（ADR 0044 §5）', () => {
  it('突入の計算（爆発の高度・エネルギー）が comet-showcase と同じ', async () => {
    const { parseCometPresets } = await import('../src/experiments/comet-showcase/params');
    const showcaseJson = (await import('../src/data/presets/comet-showcase.json')).default;
    const { simulateEntry, CHELYABINSK } = await import('../src/physics/cometImpact');
    const { Fireball } = await import('../src/physics/fireball');
    const pr = parseCometPresets(showcaseJson).presets.find((p) => p.id === 'chelyabinsk-airburst')!.params;
    const ref = simulateEntry({ entryAngleDeg: pr.entryAngleDeg, tensileStrengthPa: pr.strengthMPa * 1e6 });
    const doc = sandboxPresetScene('asteroid-airburst');
    const fb = new Fireball(doc.impact!, 6371);
    expect(doc.impact!.diameterM).toBe(CHELYABINSK.diameterM);
    expect(doc.impact!.speedKmS).toBe(CHELYABINSK.speedKmS);
    expect(doc.impact!.densityKgM3).toBe(CHELYABINSK.densityKgM3);
    expect(fb.trajectory.peakAltitudeKm).toBeCloseTo(ref.peakAltitudeKm, 9);
    expect(fb.trajectory.initialEnergyKt).toBeCloseTo(ref.initialEnergyKt, 9);
    expect(fb.trajectory.depositedKt).toBeCloseTo(ref.depositedKt, 9);
    expect(fb.trajectory.fragmentation!.altitudeKm).toBeCloseTo(ref.fragmentation!.altitudeKm, 9);
  });
});

describe('comet-showcase earth-orbit-comet・surface-comet-tail → sandbox comet-earth-orbit・comet-surface-tail（ADR 0044 §5）', () => {
  const pairs = [
    ['earth-orbit-comet', 'comet-earth-orbit'],
    ['surface-comet-tail', 'comet-surface-tail'],
  ] as const;
  for (const [showcaseId, sandboxId] of pairs) {
    it(`${sandboxId}：日心距離・近日点距離・イオン尾の光行差・塵の尾の曲がりが ${showcaseId} と同じ`, async () => {
      const { parseCometPresets } = await import('../src/experiments/comet-showcase/params');
      const showcaseJson = (await import('../src/data/presets/comet-showcase.json')).default;
      const { cometStateAtDistance, dustSyndyneOffset, ionTailDirectionAberrated, SUN_MU_AU3_DAY2 } = await import('../src/physics/cometImpact');
      const { syndyne3 } = await import('../src/physics/cometTail');
      const { AU } = await import('../src/world/units');
      const pr = parseCometPresets(showcaseJson).presets.find((p) => p.id === showcaseId)!.params;
      const ref = cometStateAtDistance(pr.sunDistanceAu);
      const doc = sandboxPresetScene(sandboxId);
      const sun = doc.bodies.find((b) => b.spec.class === 'star')!;
      const cm = doc.bodies.find((b) => b.spec.class === 'comet')!;
      const k = 86400 / T0_SECONDS / AU;
      const st = {
        position: [0, 1, 2].map((i) => (cm.position[i] - sun.position[i]) / AU) as [number, number, number],
        velocity: [0, 1, 2].map((i) => (cm.velocity[i] - sun.velocity[i]) * k) as [number, number, number],
      };
      const r = Math.hypot(...st.position);
      expect(r).toBeCloseTo(pr.sunDistanceAu, 6);
      // 近日点距離 q = h² / (2μ)（放物線）、近日点を過ぎて遠ざかる
      const h = Math.hypot(
        st.position[1] * st.velocity[2] - st.position[2] * st.velocity[1],
        st.position[2] * st.velocity[0] - st.position[0] * st.velocity[2],
        st.position[0] * st.velocity[1] - st.position[1] * st.velocity[0],
      );
      expect((h * h) / (2 * SUN_MU_AU3_DAY2)).toBeCloseTo(0.5, 4);
      expect(st.position.reduce((s, x, i) => s + x * st.velocity[i], 0)).toBeGreaterThan(0);
      const angleFromAntisolar = (pos: readonly number[], d: readonly number[]) =>
        (Math.acos((pos[0] * d[0] + pos[1] * d[1] + pos[2] * d[2]) / (Math.hypot(pos[0], pos[1], pos[2]) * Math.hypot(d[0], d[1], d[2]))) * 180) / Math.PI;
      // イオン尾の光行差の角（comet-showcase の ionAberrationDeg と同じ式）
      expect(angleFromAntisolar(st.position, ionTailDirectionAberrated(st))).toBeCloseTo(angleFromAntisolar(ref.position, ionTailDirectionAberrated(ref)), 3);
      // 塵の尾（β = プリセットの betaDust、τ = 20 r^1.5 日）：sandbox のケプラー伝播と comet-showcase の RK4 で長さ・曲がりが 0.5% 以内
      const tau = 20 * pr.sunDistanceAu ** 1.5;
      const a = syndyne3(st, SUN_MU_AU3_DAY2, pr.betaDust, tau).offset;
      const b = dustSyndyneOffset(ref, pr.betaDust, tau);
      expect(Math.hypot(...a) / Math.hypot(...b)).toBeCloseTo(1, 2);
      expect(Math.abs(angleFromAntisolar(st.position, a) - angleFromAntisolar(ref.position, b))).toBeLessThan(0.2);
    });
  }
});
