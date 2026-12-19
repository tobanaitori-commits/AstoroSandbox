import { describe, expect, it } from 'vitest';
import { dopplerZ, formatRadialVelocity, radialVelocityColor, radialVelocityKmS, radialVelocityTone } from '../src/physics/radialVelocity';
import { dipoleFieldLines, magneticAxis, occludedBySphere, parkerLag, parkerSpiralLines, splitVisible } from '../src/physics/magneticFieldLines';
import { AU, KM_PER_S_PER_UNIT } from '../src/world/units';

describe('視線速度（ADR 0090）', () => {
  it('遠ざかるのが正、近づくのが負、横向きは 0', () => {
    const v = 30 / KM_PER_S_PER_UNIT;
    expect(radialVelocityKmS([AU, 0, 0], [v, 0, 0])).toBeCloseTo(30, 6);
    expect(radialVelocityKmS([AU, 0, 0], [-v, 0, 0])).toBeCloseTo(-30, 6);
    expect(radialVelocityKmS([AU, 0, 0], [0, v, 0])).toBeCloseTo(0, 9);
    expect(radialVelocityKmS([0, 0, 0], [v, 0, 0])).toBe(0);
  });
  it('ドップラー：小さい速さでは z ≈ v/c、光速に近づいても有限', () => {
    expect(dopplerZ(30)).toBeCloseTo(30 / 299792.458, 7);
    expect(dopplerZ(-30)).toBeLessThan(0);
    expect(Number.isFinite(dopplerZ(1e9))).toBe(true);
  });
  it('色調：符号どおり、大きいほど濃く、飽和する', () => {
    expect(radialVelocityTone(0)).toBe(0);
    expect(radialVelocityTone(30)).toBeGreaterThan(0);
    expect(radialVelocityTone(-30)).toBeLessThan(0);
    expect(radialVelocityTone(3000)).toBeGreaterThan(radialVelocityTone(30));
    expect(radialVelocityTone(1e9)).toBe(1);
    expect(radialVelocityColor(-1e5)).toBe('rgb(96,165,250)');
    expect(radialVelocityColor(1e5)).toBe('rgb(248,113,113)');
  });
  it('文字', () => {
    expect(formatRadialVelocity(12.345)).toBe('+12.3 km/s');
    expect(formatRadialVelocity(-1234.5)).toBe('−1,235 km/s');
    expect(formatRadialVelocity(0.5)).toBe('+0.50 km/s');
  });
});

describe('磁力線（ADR 0090）', () => {
  it('双極子：両端は表面、赤道で L R', () => {
    const lines = dipoleFieldLines([0, 0, 0], 2, [0, 1, 0], [3], 4, 40);
    expect(lines.length).toBe(4);
    for (const l of lines) {
      expect(Math.hypot(...l[0])).toBeCloseTo(2, 6);
      expect(Math.hypot(...l[l.length - 1])).toBeCloseTo(2, 6);
      expect(Math.hypot(...l[20])).toBeCloseTo(6, 6);
      // 両端は北と南の半球
      expect(l[0][1]).toBeLessThan(0);
      expect(l[l.length - 1][1]).toBeGreaterThan(0);
    }
    expect(dipoleFieldLines([0, 0, 0], 1, [0, 1, 0], [1, 0.5], 4)).toEqual([]);
  });
  it('磁軸：傾き 0 なら自転軸、傾けると角度どおり', () => {
    const a0 = magneticAxis([0, 1, 0], 0, 1.2);
    expect(a0[1]).toBeCloseTo(1, 9);
    const a = magneticAxis([0, 1, 0], 10, 0.3);
    expect(Math.acos(a[1]) * (180 / Math.PI)).toBeCloseTo(10, 6);
    expect(Math.hypot(...a)).toBeCloseTo(1, 9);
  });
  it('パーカー螺旋：太陽の 1 au で約 45°（v = 400 km/s、25.4 日）', () => {
    const omega = (2 * Math.PI) / (25.4 * 86400);
    const lag = parkerLag(AU, 2.5, omega, 400);
    // 螺旋の角 ψ：tan ψ = Ω r / v
    const psi = Math.atan((omega * AU * 6.957e8) / 400e3) * (180 / Math.PI);
    expect(psi).toBeGreaterThan(40);
    expect(psi).toBeLessThan(50);
    expect(lag).toBeGreaterThan(0);
    const lines = parkerSpiralLines([0, 0, 0], 1, [0, 1, 0], omega, 400, AU, 6, [0, 30], 40);
    expect(lines.length).toBe(12);
    expect(Math.hypot(...lines[0][0])).toBeCloseTo(2.5, 6);
    expect(Math.hypot(...lines[0][40])).toBeCloseTo(AU, 4);
  });
  it('球に隠れるか・見える部分に分ける', () => {
    expect(occludedBySphere([0, 0, 10], [0, 0, -10], [0, 0, 0], 1)).toBe(true);
    expect(occludedBySphere([0, 0, 10], [0, 0, 5], [0, 0, 0], 1)).toBe(false);
    expect(occludedBySphere([0, 0, 10], [5, 0, -10], [0, 0, 0], 1)).toBe(false);
    const parts = splitVisible(
      [
        [0, 0, 0],
        [1, 0, 0],
        [2, 0, 0],
        [3, 0, 0],
        [4, 0, 0],
      ],
      (p) => p[0] !== 2,
    );
    expect(parts.length).toBe(2);
  });
});

describe('重力波の空（ADR 0090）', async () => {
  const g = await import('../src/physics/gravitationalWaveSky');
  const { C } = await import('../src/world/units');
  const PC = 3.0857e16 / 6.957e8;
  it('GW150914 くらい（36 + 29 M☉、410 Mpc、合体の直前）で 10⁻²¹ の桁', () => {
    // 合体直前の距離はシュワルツシルト半径の数倍（~ 350 km）
    const a = 350 / 6.957e5;
    const h = g.gwStrainAmplitude(36, 29, a, 410e6 * PC);
    expect(h).toBeGreaterThan(3e-22);
    expect(h).toBeLessThan(1e-20);
    const f = g.gwFrequencyHz(65, a);
    expect(f).toBeGreaterThan(50);
    expect(f).toBeLessThan(500);
    expect(g.gwDetectorBand(f)).toBe('ground');
  });
  it('距離に反比例・質量の積に比例', () => {
    expect(g.gwStrainAmplitude(1, 1, 10, 100) / g.gwStrainAmplitude(1, 1, 10, 200)).toBeCloseTo(2, 9);
    expect(g.gwStrainAmplitude(2, 1, 10, 100) / g.gwStrainAmplitude(1, 1, 10, 100)).toBeCloseTo(2, 9);
    expect(g.gwStrainAmplitude(0, 1, 10, 100)).toBe(0);
  });
  it('太陽と木星：周期 11.86 年の半分（f ≈ 5.3 nHz、パルサータイミングの帯域）、波長は数光年', () => {
    const a = 5.2 * 215.03;
    const f = g.gwFrequencyHz(1.001, a);
    expect(f).toBeGreaterThan(4.5e-9);
    expect(f).toBeLessThan(6e-9);
    expect(g.gwDetectorBand(f)).toBe('pta');
    expect(g.gwWavelength(f)).toBeGreaterThan(1e5 * 215);
    expect(C).toBeGreaterThan(600);
  });
  it('組：互いに回る組だけ（太陽系なら太陽と各惑星、地球と月）', () => {
    const AU = 215.03;
    const pairs = g.gwPairs([
      { id: 0, mass: 1, pos: [0, 0, 0] },
      { id: 1, mass: 3e-6, pos: [AU, 0, 0] },
      { id: 2, mass: 3.7e-8, pos: [AU + 0.553, 0, 0] },
      { id: 3, mass: 3.2e-7, pos: [-1.52 * AU, 0, 0] },
    ]);
    const keys = pairs.map((p) => [p.a, p.b].sort().join('-')).sort();
    expect(keys).toEqual(['0-1', '0-3', '1-2']);
  });
  it('等しい質量の連星も 1 組', () => {
    const pairs = g.gwPairs([
      { id: 0, mass: 30, pos: [0, 0, 0] },
      { id: 1, mass: 30, pos: [1, 0, 0] },
    ]);
    expect(pairs.length).toBe(1);
  });
  it('表示の明るさ', () => {
    expect(g.gwDisplayLevel(1e-21, 0)).toBeCloseTo(0.75, 6);
    expect(g.gwDisplayLevel(1e-30, 0)).toBe(0);
    expect(g.gwDisplayLevel(1e-25, 4)).toBeGreaterThan(g.gwDisplayLevel(1e-25, 0));
  });
});

describe('全天図の座標（ADR 0090）', async () => {
  const m = await import('../src/render/sandbox/allSkyMaps');
  const { galacticFromSandbox } = await import('../src/physics/starCatalog');
  const G = galacticFromSandbox();
  // 銀河座標の (l, b) → sandbox の向き（G は直交行列なので転置で戻す）
  const fromLB = (l: number, b: number) => {
    const r = Math.PI / 180;
    const g = [Math.cos(b * r) * Math.cos(l * r), Math.cos(b * r) * Math.sin(l * r), Math.sin(b * r)];
    return [G[0] * g[0] + G[3] * g[1] + G[6] * g[2], G[1] * g[0] + G[4] * g[1] + G[7] * g[2], G[2] * g[0] + G[5] * g[1] + G[8] * g[2]];
  };
  it('銀河中心は (0, 0)、北銀極は b = 90', () => {
    const [l, b] = m.galacticLB(fromLB(0, 0));
    expect(l).toBeCloseTo(0, 6);
    expect(b).toBeCloseTo(0, 6);
    expect(m.galacticLB(fromLB(30, 90))[1]).toBeCloseTo(90, 4);
    const [l2, b2] = m.galacticLB(fromLB(-100, 20));
    expect(l2).toBeCloseTo(-100, 6);
    expect(b2).toBeCloseTo(20, 6);
  });
  it('画素：中心・左右・上下（FITS の CAR、銀経は右へ減る）', () => {
    expect(m.allSkyPixel(0, 0)).toEqual([511.5, 255.5]);
    expect(m.allSkyPixel(90, 0)[0]).toBeCloseTo(511.5 - 256, 6);
    expect(m.allSkyPixel(-90, 0)[0]).toBeCloseTo(511.5 + 256, 6);
    expect(m.allSkyPixel(0, 90)[1]).toBe(0);
    expect(m.allSkyPixel(0, -90)[1]).toBe(511);
  });
  it('値：画素の 0 と 255 が lo と hi', () => {
    const data = new Uint8Array(1024 * 512).fill(255);
    const map = { w: 1024, h: 512, data, lo: 1, hi: 3 };
    expect(m.sampleAllSky(map, fromLB(10, 10))).toBeCloseTo(1000, 6);
    data.fill(0);
    expect(m.sampleAllSky(map, fromLB(10, 10))).toBeCloseTo(10, 6);
  });
});
