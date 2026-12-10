// 月の地表の地図（ADR 0041）：月と同じ質量・半径の大気のない天体だけに貼る
import { describe, expect, it } from 'vitest';
import { closeViewParams, isMoonLike } from '../src/render/sandbox/closeRouting';
import { skyBodyLook } from '../src/render/sandbox/skyBodies';
import { clampSpec, deriveBody, type BodySpec } from '../src/world/bodies';
import { EARTH_MASS, KM } from '../src/world/units';

const moonSpec = (mass = 0.0123000371 * EARTH_MASS, rKm = 1737.4) =>
  clampSpec({ id: 3, name: 'Moon', class: 'planet', mass, radius: rKm * KM, flattening: 0, rotationHours: 655.72, ring: 0, obliquityDeg: 1.5, spinPhaseDeg: 0, poleLonDeg: 90 } as BodySpec);

describe('月の地図を貼る天体', () => {
  it('月（1 au、大気なし）は moon、質量や半径が 5% 以上違えば貼らない', () => {
    const s = moonSpec();
    const p = closeViewParams(s, deriveBody(s), 0, { insolation: 1, starTeffK: 5772 });
    expect(p.rocky!.climate.regime).toBe('airless');
    expect(p.rocky!.moon).toBe(true);
    expect(isMoonLike(deriveBody(moonSpec(0.0123 * EARTH_MASS * 1.2)), p.rocky!.climate)).toBe(false);
    expect(isMoonLike(deriveBody(moonSpec(undefined, 2410)), p.rocky!.climate)).toBe(false);
  });
  it('空に見える月は moon の見え方（地図と Lommel–Seeliger）', () => {
    expect(skyBodyLook('rocky', 'airless', false, true).mode).toBe('moon');
    expect(skyBodyLook('rocky', 'airless', false, false).mode).toBe('lunar');
  });
});
