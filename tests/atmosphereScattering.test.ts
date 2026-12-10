import { describe, expect, it } from 'vitest';
import {
  EARTH_ATMOSPHERE,
  chapmanGrazingFactor,
  miePhaseCornetteShanks,
  opticalDepthAlongRay,
  rayleighPhase,
  zenithTransmittance,
} from '../src/physics/atmosphereScattering';

const integrateSphere = (p: (mu: number) => number) => {
  const n = 4000;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const mu = -1 + (2 * (i + 0.5)) / n;
    s += p(mu) * (2 / n) * 2 * Math.PI;
  }
  return s;
};

describe('位相関数（全立体角で 1）', () => {
  it('レイリー 3/(16π)(1 + cos²θ)', () => {
    expect(integrateSphere(rayleighPhase)).toBeCloseTo(1, 5);
    expect(rayleighPhase(1) / rayleighPhase(0)).toBeCloseTo(2, 12);
  });
  it('ミー（Cornette–Shanks）', () => {
    for (const g of [0.5, 0.76, 0.9]) expect(integrateSphere((mu) => miePhaseCornetteShanks(mu, g))).toBeCloseTo(1, 3);
    expect(miePhaseCornetteShanks(1, 0.76)).toBeGreaterThan(100 * miePhaseCornetteShanks(-1, 0.76));
  });
});

describe('指数大気の光学的厚さ（地球、波長 550 nm 付近）', () => {
  const R = EARTH_ATMOSPHERE.planetRadiusM;
  it('天頂の光学的厚さ = Σ β H（数値積分と閉じた式）', () => {
    const num = opticalDepthAlongRay([0, R, 0], [0, 1, 0], EARTH_ATMOSPHERE, 4000);
    const want = EARTH_ATMOSPHERE.rayleighScatteringPerM[1] * EARTH_ATMOSPHERE.rayleighScaleHeightM;
    expect(num.rayleigh[1]).toBeCloseTo(want, 4);
  });
  it('天頂の透過率は緑で約 0.87〜0.9（晴れた日の観測値の範囲）', () => {
    const t = zenithTransmittance(EARTH_ATMOSPHERE);
    expect(t[1]).toBeGreaterThan(0.85);
    expect(t[1]).toBeLessThan(0.92);
    // 青ほど減る（レイリー λ⁻⁴）
    expect(t[2]).toBeLessThan(t[1]);
    expect(t[1]).toBeLessThan(t[0]);
  });
  it('地平線の光学的厚さは天頂の √(πR/(2H)) 倍（チャップマンの漸近形）', () => {
    const H = EARTH_ATMOSPHERE.rayleighScaleHeightM;
    const zen = opticalDepthAlongRay([0, R, 0], [0, 1, 0], EARTH_ATMOSPHERE, 4000).rayleigh[1];
    const hor = opticalDepthAlongRay([0, R, 0], [1, 0, 0], EARTH_ATMOSPHERE, 40000).rayleigh[1];
    expect(hor / zen).toBeCloseTo(chapmanGrazingFactor(R, H), 0);
    expect(hor / zen).toBeGreaterThan(30);
  });
});
