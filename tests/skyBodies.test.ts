import { describe, expect, it } from 'vitest';
import { KNOWN_MOON_LOOK, SKY_BODY_MAX, SKY_BODY_MIN_RAD, pointInFront, selectSkyBodies, skyBodyLook, skyBodyIrradiance, skyPointFlux, sphereShadowLight, type KnownMoon } from '../src/render/sandbox/skyBodies';
import { absoluteMagnitude } from '../src/physics/apparentMagnitude';

// 空に見える近い天体（ADR 0036）
describe('空の近い天体の選び方', () => {
  const at = (x: number, r: number, id: number) => ({ id, pos: [x, 0, 0] as [number, number, number], radius: r });
  it('見かけの半径が下限より大きいものを、大きい順に最大 4 個', () => {
    const list = [at(60, 1, 1), at(400, 0.27, 2), at(1e6, 1, 3), at(10, 1, 4), at(20, 1, 5), at(30, 1, 6), at(40, 1, 7)];
    const s = selectSkyBodies([0, 0, 0], list, new Set());
    expect(s).toHaveLength(SKY_BODY_MAX);
    expect(s.map((b) => b.id)).toEqual([4, 5, 6, 7]);
    expect(s.every((b) => b.beta >= SKY_BODY_MIN_RAD)).toBe(true);
  });
  it('除く天体（日食の遮蔽天体・照らす恒星）は選ばない、小さすぎるものも選ばない', () => {
    const list = [at(60, 1, 1), at(1e6, 1, 3)];
    expect(selectSkyBodies([0, 0, 0], list, new Set([1]))).toEqual([]);
  });
  it('月から見た地球（38 万 km 先の半径 6371 km）は約 0.95° の半径で選ばれる', () => {
    const s = selectSkyBodies([0, 0, 0], [at(384400, 6371, 9)], new Set());
    expect(s[0].beta * (180 / Math.PI)).toBeCloseTo(0.95, 2);
  });
});

describe('見え方と照らす光', () => {
  it('地球型は画像、大気のない天体は月と同じ反射（アルベド約 0.12）', () => {
    expect(skyBodyLook('rocky', 'temperate', true).mode).toBe('earth');
    const m = skyBodyLook('rocky', 'airless', false);
    expect(m.mode).toBe('lunar');
    expect(0.2126 * m.albedo[0] + 0.7152 * m.albedo[1] + 0.0722 * m.albedo[2]).toBeCloseTo(0.12, 2);
    expect(skyBodyLook('gas_giant', null, false).mode).toBe('lambert');
  });
  it('ランベルト球の照度：満ちた形（位相角 0）で (2/3) a sin²β、半月で 1/π 倍、新月で 0', () => {
    const a = 0.3;
    const sb = 0.0166;
    const full = skyBodyIrradiance(a, sb, 0);
    expect(full).toBeCloseTo((2 / 3) * a * sb * sb, 12);
    expect(skyBodyIrradiance(a, sb, Math.PI / 2) / full).toBeCloseTo(1 / Math.PI, 6);
    expect(skyBodyIrradiance(a, sb, Math.PI)).toBeCloseTo(0, 12);
  });
  it('満月の夜の地上の照度は太陽の約 2×10⁻⁶ 倍（実測 0.25 lx / 10⁵ lx の桁）', () => {
    const e = skyBodyIrradiance(0.12, 1737.4 / 384400, 0);
    expect(e).toBeGreaterThan(1e-6);
    expect(e).toBeLessThan(4e-6);
  });
});

// 望遠鏡で見る衛星（ADR 0051）
describe('点の天体の光の量・影・ガリレオ衛星', () => {
  it('ガリレオ衛星の幾何アルベドは、平均の衝の等級 V(1,0)（NSSDCA）を直径から再現する（±0.05 等）', () => {
    const cases: [KnownMoon, number, number][] = [
      ['io', 3643.2, -1.68],
      ['europa', 3121.6, -1.41],
      ['ganymede', 5262.4, -2.09],
      ['callisto', 4820.6, -1.05],
    ];
    for (const [id, dKm, h] of cases) expect(Math.abs(absoluteMagnitude(dKm, KNOWN_MOON_LOOK[id].p) - h)).toBeLessThan(0.05);
  });
  it('既知の衛星の見え方は月と同じ反射、満ちた形の円盤の平均の明るさが幾何アルベドになる色', () => {
    const io = skyBodyLook('rocky', 'airless', false, false, null, 'io');
    expect(io.mode).toBe('lunar');
    expect(io.geometric).toBeCloseTo(0.63, 6);
    // Lommel–Seeliger と衝効果の円盤は満ちた形で 2/1.1 倍
    const lum = 0.2126 * io.albedo[0] + 0.7152 * io.albedo[1] + 0.0722 * io.albedo[2];
    expect(lum * (2 / 1.1)).toBeCloseTo(0.63, 3);
    // イオは黄色い（青が暗い）
    expect(io.albedo[2]).toBeLessThan(io.albedo[0] * 0.8);
    // 知らない天体の幾何アルベドは今までどおり平均
    const j = skyBodyLook('gas_giant', null, false, false, 'jupiter');
    expect(j.geometric).toBeCloseTo((0.58 + 0.54 + 0.47) / 3, 6);
  });
  it('点の光の量は円盤の平均の明るさ × 立体角：π p Φ sin²β（太陽の円盤と同じ SUN_E の単位）', () => {
    const p = 0.63;
    const sb = 1821.5 / (4.2 * 1.496e8);
    expect(skyPointFlux(p, sb, 1)).toBeCloseTo(Math.PI * p * sb * sb, 20);
    expect(skyPointFlux(p, sb, 0.5)).toBeCloseTo(0.5 * Math.PI * p * sb * sb, 20);
  });
  it('球の影：本影の中は 0、外は 1、半影はその間。本影が届かないときは覆う割合 (r / tθ)² だけ暗い', () => {
    const r = 1821.5;
    const theta = 0.00465 / 5.2;
    const t = 422000;
    expect(sphereShadowLight(0, t, r, theta)).toBe(0);
    expect(sphereShadowLight(r + t * theta + 1, t, r, theta)).toBe(1);
    const mid = sphereShadowLight(r, t, r, theta);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
    // 球の前（光の側）には影はない
    expect(sphereShadowLight(0, -10, r, theta)).toBe(1);
    // 遠すぎて本影が届かない
    expect(sphereShadowLight(0, 10 * r / theta, r, theta)).toBeCloseTo(1 - 0.01, 6);
  });
  it('手前か奥か：円盤に重なって、その天体より遠い点は奥（隠れる）、近い点・重ならない点は手前', () => {
    const disks = [{ pos: [1000, 0, 0] as [number, number, number], radius: 10 }];
    expect(pointInFront([1, 0, 0], 1100, disks)).toBe(false);
    expect(pointInFront([1, 0, 0], 900, disks)).toBe(true);
    expect(pointInFront([0, 1, 0], 1100, disks)).toBe(true);
  });
});
