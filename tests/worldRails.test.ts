// 軌道のデータで動く天体（ADR 0042）：積分しない・重力を及ぼさない・親に対して日時から位置を決める
import { describe, expect, it } from 'vitest';
import { J2000_MS, keplerStateEq, phaseCorrection, railState, registerRailSource, type KeplerRail } from '../src/world/rails';
import { decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { parseScene, serializeScene, type SceneDoc } from '../src/world/scene';
import { KM, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

const DAY_T0 = 86400 / T0_SECONDS;

/** 1 日で 1 周する円軌道（黄道 J2000 = 基準面、半径 100000 km） */
const RAIL: KeplerRail = {
  kind: 'kepler',
  poleRaDeg: 270,
  poleDecDeg: 66.560709,
  aKm: 100000,
  e: 0,
  iDeg: 0,
  nodeDeg: 0,
  periDeg: 0,
  meanAnomalyDeg: 0,
  epochMs: J2000_MS,
  nDegPerDay: 360,
  nodeRateDegPerDay: 0,
  periRateDegPerDay: 0,
};
registerRailSource('test:moon', RAIL);

const planet = (id: number, mass: number) => ({
  spec: { id, name: '', class: 'planet' as const, mass, radius: 0.01, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 },
  position: [0, 0, 0] as [number, number, number],
  velocity: [0, 0, 0] as [number, number, number],
});

function scene(withRail: boolean, moonMass = 3e-6): SceneDoc {
  const sun = { ...planet(1, 1), spec: { ...planet(1, 1).spec, radius: 1 } };
  const p = planet(2, 3e-6);
  p.position = [215, 0, 0];
  p.velocity = [0, 0, -Math.sqrt(1 / 215)];
  const m = planet(3, moonMass);
  m.position = [215 + 100000 * KM, 0, 0];
  m.velocity = [0, 0, -Math.sqrt(1 / 215)];
  const doc: SceneDoc = { format: 'astrosandbox-scene', version: 1, bodies: [sun, p, m], gravity: { onePN: false }, epoch: '2000-01-01T11:58:55.816Z' };
  if (withRail) doc.rails = [{ id: 3, key: 'test:moon', parent: 2 }];
  return doc;
}

const sub = (a: readonly number[], b: readonly number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

describe('rails のモデル', () => {
  it('円軌道：元期で +x、1/4 日で黄道の +y（sandbox の −z）', () => {
    const a = railState(RAIL, J2000_MS)!;
    expect(a.pos[0]).toBeCloseTo(100000 * KM, 12);
    const b = keplerStateEq(RAIL, J2000_MS + 86400000 / 4);
    expect(b.pos[0]).toBeCloseTo(0, 3);
    expect(b.pos[1]).toBeGreaterThan(0);
    const c = railState(RAIL, J2000_MS + 86400000 / 4)!;
    expect(c.pos[2]).toBeLessThan(0);
  });
  it('平均近点角の補正は線形補間、範囲の外は端の値', () => {
    const r: KeplerRail = { ...RAIL, phase: { t0Ms: 0, stepMs: 10, deg: [0, 10, 30] } };
    expect(phaseCorrection(r, -5)).toBe(0);
    expect(phaseCorrection(r, 5)).toBeCloseTo(5, 12);
    expect(phaseCorrection(r, 15)).toBeCloseTo(20, 12);
    expect(phaseCorrection(r, 99)).toBe(30);
  });
});

describe('ワールドの rails', () => {
  it('親に対して日時から決まる位置にいる（積分しない）', () => {
    const w = new World({ onePN: false });
    w.load(parseScene(serializeScene(scene(true))));
    expect(w.isRail(3)).toBe(true);
    w.advance(0.3 * DAY_T0);
    const date = J2000_MS + 0.3 * 86400000;
    const want = railState(RAIL, date)!;
    const rel = sub(w.position(3), w.position(2));
    for (let k = 0; k < 3; k++) expect(rel[k]).toBeCloseTo(want.pos[k], 9);
    const vrel = sub(w.velocity(3), w.velocity(2));
    for (let k = 0; k < 3; k++) expect(vrel[k]).toBeCloseTo(want.vel[k], 9);
  });
  it('重力を及ぼさない：重い衛星があっても惑星の動きは衛星なしと同じ', () => {
    const a = new World({ onePN: false });
    a.load(parseScene(serializeScene(scene(true, 1e-3))));
    const docB = scene(false);
    docB.bodies = docB.bodies.slice(0, 2);
    const b = new World({ onePN: false });
    b.load(parseScene(serializeScene(docB)));
    a.advance(5 * DAY_T0);
    b.advance(5 * DAY_T0);
    for (let k = 0; k < 3; k++) expect(a.position(2)[k]).toBeCloseTo(b.position(2)[k], 9);
  });
  it('時間を戻しても日時の位置', () => {
    const w = new World({ onePN: false });
    w.load(parseScene(serializeScene(scene(true))));
    w.advance(-0.6 * DAY_T0);
    const want = railState(RAIL, J2000_MS - 0.6 * 86400000)!;
    const rel = sub(w.position(3), w.position(2));
    for (let k = 0; k < 3; k++) expect(rel[k]).toBeCloseTo(want.pos[k], 9);
    const vrel = sub(w.velocity(3), w.velocity(2));
    for (let k = 0; k < 3; k++) expect(vrel[k]).toBeCloseTo(want.vel[k], 9);
  });
  it('最短の力学的な時間に rails の組を数えない', () => {
    const w = new World({ onePN: false });
    w.load(parseScene(serializeScene(scene(true))));
    const withRail = w.shortestDynamicalTime();
    expect(withRail).toBeGreaterThan(100 * DAY_T0);
  });
  it('ドラッグ・運動の置き直しで rails を外す（元に戻すと戻る）', () => {
    const w = new World({ onePN: false });
    w.load(parseScene(serializeScene(scene(true))));
    w.setMotion(3, null, 'circular');
    expect(w.isRail(3)).toBe(false);
    w.undo();
    expect(w.isRail(3)).toBe(true);
  });
  it('シーン JSON と短いコードに残る', () => {
    const w = new World({ onePN: false });
    w.load(parseScene(serializeScene(scene(true))));
    const doc = w.toScene();
    expect(doc.rails).toEqual([{ id: 3, key: 'test:moon', parent: 2 }]);
    const back = parseScene(serializeScene(doc));
    expect(back.rails).toEqual([{ id: 3, key: 'test:moon', parent: 2 }]);
    const code = decodeSceneCode(encodeSceneCode(back))!;
    expect(code.rails).toEqual([{ id: 3, key: 'test:moon', parent: 2 }]);
  });
  it('読めない rails（天体がない・親が rails・キーの形が違う）は捨てる', () => {
    const doc = serializeScene(scene(true)) as Record<string, unknown>;
    doc.rails = [
      { id: 3, key: 'test:moon', parent: 9 },
      { id: 9, key: 'test:moon', parent: 2 },
      { id: 3, key: 'BAD KEY!', parent: 2 },
      { id: 2, key: 'test:moon', parent: 1 },
      { id: 3, key: 'test:moon', parent: 2 },
    ];
    // 2 が rails になると 3 の親が rails なので 3 は捨てる
    expect(parseScene(doc).rails).toEqual([{ id: 2, key: 'test:moon', parent: 1 }]);
  });
});
