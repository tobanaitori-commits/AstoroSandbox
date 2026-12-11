import { describe, expect, it } from 'vitest';
import { tailView } from '../src/physics/tailPerspective';

describe('彗星の尾の見かけ（遠近法、ADR 0044 §6）', () => {
  it('視線に垂直な尾の見かけの長さは atan(L/D)', () => {
    const v = tailView([0, 0, 0], [0, 0, -2], [1, 0, 0], 1, [0, 0, 1e9]);
    expect(v.lengthDeg).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 9);
  });

  it('反太陽方向へ伸びる尾は、長くなるほど先が反太陽点へ近づく（収束）', () => {
    const sun: [number, number, number] = [-1, 0, 0];
    const obs: [number, number, number] = [0, 0, 0];
    // 頭は観測者から 0.02 の所、太陽から見て外向きの尾
    const head: [number, number, number] = [0.01, 0.02, 0];
    const dir: [number, number, number] = [head[0] - sun[0], head[1] - sun[1], head[2] - sun[2]];
    const a = tailView(obs, head, dir, 0.1, sun);
    const b = tailView(obs, head, dir, 1, sun);
    const c = tailView(obs, head, dir, 100, sun);
    expect(b.tipToAntisolarDeg).toBeLessThan(a.tipToAntisolarDeg);
    expect(c.tipToAntisolarDeg).toBeLessThan(b.tipToAntisolarDeg);
    expect(c.tipToAntisolarDeg).toBeLessThan(1.5);
    // 消失点と反太陽点のずれは、太陽から見た観測者と頭の角（視差）だけ
    expect(a.vanishingToAntisolarDeg).toBeLessThan(1.5);
    // 見かけの長さは頭から反太陽点までの角（ここでは 63.4°）を超えない
    const headToAnti = (Math.atan2(0.02, 0.01) * 180) / Math.PI;
    expect(b.lengthDeg).toBeGreaterThan(55);
    expect(c.lengthDeg).toBeLessThan(headToAnti + 1.5);
  });
});
