// サンドボックスの彗星の天体（ADR 0032）と、惑星の自転の位相
import { describe, expect, it } from 'vitest';
import { BODY_CLASSES, BODY_RANGES, clampSpec, defaultSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { parseScene, serializeScene } from '../src/world/scene';
import { decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { closeKindOf, closeViewParams, standKindOf } from '../src/render/sandbox/closeRouting';
import { EARTH_MASS, EARTH_RADIUS, KM } from '../src/world/units';

const comet = { id: 3, name: 'C', class: 'comet' as const, radiusKm: 2.1, absMag: 6, activityN: 4, dust: 0.5 };

describe('彗星（comet）', () => {
  it('種類の一覧にあり、既定値は範囲の中', () => {
    expect(BODY_CLASSES).toContain('comet');
    const d = defaultSpec('comet') as Extract<BodySpec, { class: 'comet' }>;
    expect(d.radiusKm).toBe(BODY_RANGES.comet.radiusKm.default);
    expect(d.absMag).toBe(BODY_RANGES.comet.absMag.default);
  });
  it('質量は核の大きさ・密度 500 kg/m³ から（重力にはほとんど効かない）、半径は核の半径', () => {
    const d = deriveBody(comet);
    const m = (4 / 3) * Math.PI * (2100 ** 3) * 500 / 1.98892e30;
    expect(d.mass / m).toBeCloseTo(1, 3);
    expect(d.radius / (2.1 * KM)).toBeCloseTo(1, 10);
    expect(d.teffK).toBeNull();
  });
  it('範囲に収める', () => {
    const c = clampSpec({ ...comet, radiusKm: 1e6, absMag: -40, activityN: 99, dust: 3 }) as typeof comet;
    expect(c.radiusKm).toBe(BODY_RANGES.comet.radiusKm.max);
    expect(c.absMag).toBe(BODY_RANGES.comet.absMag.min);
    expect(c.activityN).toBe(BODY_RANGES.comet.activityN.max);
    expect(c.dust).toBe(1);
  });
  it('シーン JSON と符号で往復する', () => {
    const doc = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [{ ...comet, position: [1, 2, 3], velocity: [0, 0.1, 0] }], gravity: { onePN: false } });
    expect(doc.bodies[0].spec).toEqual(comet);
    expect(parseScene(serializeScene(doc)).bodies[0].spec).toEqual(comet);
    expect(decodeSceneCode(encodeSceneCode(doc))!.bodies[0].spec).toEqual(comet);
  });
  it('核は岩石の近接描画（大気なし）で描き、地表に立てる（ADR 0037）', () => {
    expect(closeKindOf(comet)).toBe('rocky');
    expect(standKindOf(comet)).toBe('rocky');
    const p = closeViewParams(comet, deriveBody(comet), 0, { insolation: 4, starTeffK: 5772 });
    expect(p.view).toBe('rocky');
    expect(p.rocky!.climate.regime).toBe('airless');
    expect(p.rocky!.nucleus).toBe(true);
    expect(p.rocky!.earth).toBe(false);
    expect(p.spinAxis).toEqual([0, 1, 0]);
  });
  it('核の自転は名目の 12 時間（67P は 12.4 時間）[APPROXIMATION]', () => {
    const d = deriveBody(comet);
    const a = closeViewParams(comet, d, 0).rocky!.spin;
    const b = closeViewParams(comet, d, 3 * 3600).rocky!.spin;
    expect(b - a).toBeCloseTo(Math.PI / 2, 6);
  });
  it('惑星は核ではない', () => {
    const earth = { id: 1, name: 'E', class: 'planet' as const, mass: EARTH_MASS, radius: EARTH_RADIUS, rotationHours: 24, obliquityDeg: 0, flattening: 0, ring: 0, spinPhaseDeg: 0, poleLonDeg: 90 } as BodySpec;
    expect(closeViewParams(earth, deriveBody(earth), 0, { insolation: 1, starTeffK: 5772 }).rocky!.nucleus).toBe(false);
  });
});

describe('惑星の自転の位相（spinPhaseDeg：時刻 0 の自転角）', () => {
  const earth = { id: 2, name: '', class: 'planet' as const, mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 90, poleLonDeg: 90 };
  it('時刻 0 の自転角が位相になり、時間とともに進む', () => {
    const p0 = closeViewParams(earth, deriveBody(earth), 0).rocky!.spin;
    expect(p0).toBeCloseTo(Math.PI / 2, 12);
    const p6 = closeViewParams(earth, deriveBody(earth), 6 * 3600).rocky!.spin;
    expect(p6).toBeCloseTo(Math.PI, 9);
  });
  it('書いていない古いシーンは 0、符号で往復する', () => {
    const { spinPhaseDeg: _s, ...old } = earth;
    const doc = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [{ ...old, position: [0, 0, 0], velocity: [0, 0, 0] }], gravity: { onePN: true } });
    expect((doc.bodies[0].spec as typeof earth).spinPhaseDeg).toBe(0);
    const d2 = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [{ ...earth, position: [0, 0, 0], velocity: [0, 0, 0] }], gravity: { onePN: true } });
    expect((decodeSceneCode(encodeSceneCode(d2))!.bodies[0].spec as typeof earth).spinPhaseDeg).toBeCloseTo(90, 9);
  });
});
