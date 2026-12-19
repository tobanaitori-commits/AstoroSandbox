/**
 * 大気を少しずつ失う（ADR 0085）：宇宙の海岸線（Zahnle & Catling 2017）を越えたら、すぐ「大気なし」にせず
 * 放射照度が 0.5 dex 増えるあいだに大気の量を減らす。判定にはそれまでに受けたいちばん強い光を使う（失った大気は戻らない）。
 * 単位：放射照度は地球の値を 1、脱出速度 km/s、光度 L☉、年齢 年。
 */
import { describe, expect, it } from 'vitest';
import {
  AIRLESS_FRACTION,
  ATMOSPHERE_LOSS_WIDTH_DEX,
  SHORELINE_VESC_KMS,
  atmosphereFraction,
  escapeVelocityKms,
  planetClimate,
} from '../src/physics/planetClimate';
import { peakLuminositySolar, stellarStateAt, trackByMass } from '../src/physics/stellarEvolution';
import { closeViewParams } from '../src/render/sandbox/closeRouting';
import { clampSpec, deriveBody } from '../src/world/bodies';
import { EARTH_MASS, KM } from '../src/world/units';

const vEarth = escapeVelocityKms(1, 6371);
const shoreEarth = (vEarth / SHORELINE_VESC_KMS) ** 4;

describe('atmosphereFraction', () => {
  it('海岸線の内側は 1（今の地球・金星・火星の空は変わらない）', () => {
    expect(atmosphereFraction(vEarth, 1)).toBe(1);
    expect(atmosphereFraction(vEarth, shoreEarth * 0.999)).toBe(1);
    expect(atmosphereFraction(escapeVelocityKms(0.107, 3390), 0.431)).toBe(1);
  });
  it('海岸線から 0.5 dex のあいだで 1 から 0 へ単調に減る', () => {
    let prev = 1;
    for (let k = 1; k <= 20; k++) {
      const s = shoreEarth * 10 ** ((ATMOSPHERE_LOSS_WIDTH_DEX * k) / 20);
      const f = atmosphereFraction(vEarth, s);
      expect(f).toBeLessThanOrEqual(prev);
      prev = f;
    }
    expect(atmosphereFraction(vEarth, shoreEarth * 10 ** (ATMOSPHERE_LOSS_WIDTH_DEX / 2))).toBeCloseTo(0.5, 6);
    expect(atmosphereFraction(vEarth, shoreEarth * 10 ** ATMOSPHERE_LOSS_WIDTH_DEX)).toBe(0);
  });
});

describe('planetClimate と大気の量', () => {
  it('地球は光が約 25 倍を越えても、すぐには大気なしにならない', () => {
    const c = planetClimate(1, 6371, shoreEarth * 1.2);
    expect(c.regime).not.toBe('airless');
    expect(c.atmosphereFraction).toBeGreaterThan(0.5);
    expect(c.atmosphereFraction).toBeLessThan(1);
  });
  it('大気の量が AIRLESS_FRACTION 以下で airless', () => {
    expect(planetClimate(1, 6371, shoreEarth * 10 ** ATMOSPHERE_LOSS_WIDTH_DEX).regime).toBe('airless');
    expect(planetClimate(1, 6371, shoreEarth * 10 ** (0.98 * ATMOSPHERE_LOSS_WIDTH_DEX)).atmosphereFraction).toBeLessThanOrEqual(AIRLESS_FRACTION);
  });
  it('いちばん強かった光で判定する：今の光が弱くても、失った大気は戻らない', () => {
    const c = planetClimate(1, 6371, 0.1, shoreEarth * 10);
    expect(c.regime).toBe('airless');
    expect(c.insolation).toBe(0.1);
    // 区分の温度は今の光で
    expect(c.equilibriumK).toBeLessThan(200);
  });
});

describe('peakLuminositySolar（それまでの最大の光度）', () => {
  const track = trackByMass(1)!;
  it('主系列では今の光度と同じ', () => {
    expect(peakLuminositySolar(track, 4.57e9)).toBeCloseTo(stellarStateAt(track, 4.57e9).luminositySolar, 6);
  });
  it('白色矮星になっても AGB の頂点の光度を覚えている', () => {
    const wdAge = track.points.find((p) => p.marker === 'whiteDwarf')!.ageYr;
    const tip = track.points.find((p) => p.marker === 'agbTip')!;
    expect(peakLuminositySolar(track, wdAge + 1e8)).toBeCloseTo(10 ** tip.logL, 3);
    expect(stellarStateAt(track, wdAge + 1e8).luminositySolar).toBeLessThan(1);
  });
});

describe('closeViewParams：大気の量を気圧の倍率にする', () => {
  const earth = clampSpec({ id: 4, name: '', class: 'planet', mass: EARTH_MASS, radius: 6371 * KM, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 });
  const d = deriveBody(earth);
  it('いまの地球は倍率 1', () => {
    const p = closeViewParams(earth, d, 0, { insolation: 1, starTeffK: 5772 }, true);
    expect(p.atmo?.pressure).toBe(1);
  });
  it('海岸線を越えると区分は保ったまま気圧が下がる（シェーダーは切り替わらない）', () => {
    const s = shoreEarth * 10 ** (ATMOSPHERE_LOSS_WIDTH_DEX / 2);
    const p = closeViewParams(earth, d, 0, { insolation: s, starTeffK: 3500 }, true);
    expect(p.rocky!.climate.regime).toBe('runaway');
    expect(p.atmo!.pressure).toBeGreaterThan(0.3);
    expect(p.atmo!.pressure).toBeLessThan(0.7);
  });
  it('過去の光で失った大気は、今の光が弱くても戻らない', () => {
    const p = closeViewParams(earth, d, 0, { insolation: 0.1, peakInsolation: shoreEarth * 10, starTeffK: 1e5 }, true);
    expect(p.rocky!.climate.regime).toBe('airless');
    expect(p.atmo).toBeNull();
  });
  it('気圧をはっきり決めた惑星は自動では減らさない', () => {
    const forced = clampSpec({ ...earth, atmoPressure: 2 } as typeof earth);
    const p = closeViewParams(forced, deriveBody(forced), 0, { insolation: shoreEarth * 2, starTeffK: 3500 }, true);
    expect(p.atmo!.pressure).toBe(2);
  });
});
