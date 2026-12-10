import { describe, expect, it } from 'vitest';
import { SKY_BODY_MAX, SKY_BODY_MIN_RAD, selectSkyBodies, skyBodyLook, skyBodyIrradiance } from '../src/render/sandbox/skyBodies';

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
