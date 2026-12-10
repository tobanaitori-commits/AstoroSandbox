// 彗星のコマの中から見た空の明るさ（ADR 0037）
import { describe, expect, it } from 'vitest';
import { DAY_CUBE_MU, DAY_PER_NIGHT, insideComaCore } from '../src/render/sandbox/cometLayer';
import { comaColumn, displayFromSurfaceFlux } from '../src/physics/cometTail';

describe('コマの中の柱の明るさ', () => {
  const R = 1e5;
  it('外向き（θ = 0）は K / r0、π K / ρ と同じ規格化で R / (π r0)', () => {
    expect(insideComaCore(R, 10, 0)).toBeCloseTo(R / (Math.PI * 10), 6);
  });
  it('地平線（θ = 90°）は外向きの π/2 倍', () => {
    expect(insideComaCore(R, 10, Math.PI / 2) / insideComaCore(R, 10, 0)).toBeCloseTo(Math.PI / 2, 9);
  });
  it('遠くからは外の 1/ρ（R / ρ）に戻る：θ = π − ρ / r0', () => {
    const r0 = 1e7;
    const rho = 1e3;
    const th = Math.PI - Math.asin(rho / r0);
    expect(insideComaCore(R, r0, th) / (R / rho)).toBeCloseTo(1, 3);
  });
  it('数値積分と一致する（n = K / r² の線の積分、K = 1）', () => {
    const r0 = 5;
    const th = 1.1;
    let sum = 0;
    const ds = 0.001;
    for (let s = ds / 2; s < 2e5; s += s < 100 ? ds : 1) {
      const step = s < 100 ? ds : 1;
      sum += step / (r0 * r0 + s * s + 2 * r0 * s * Math.cos(th));
    }
    // 外の柱 π K / ρ を ρ = R で 1 にする規格化：core = 柱 · R / π
    expect((sum * R) / Math.PI / insideComaCore(R, r0, th)).toBeCloseTo(1, 2);
  });
  it('comaColumn の外の式の規格化と同じ（ρ ≪ R で F / (π^1.5 R ρ)、ρ = R で係数 1）', () => {
    expect(comaColumn(1, R, 1) * Math.PI ** 1.5 * R).toBeCloseTo(1, 4);
  });
});

describe('昼の尺度への換算', () => {
  it('満月の面輝度 3.4 mag/″² が月の地表の値（0.39）とおなじになる', () => {
    const s = 10 ** (-0.4 * 3.4);
    const night = displayFromSurfaceFlux(s) * 0.4;
    expect(night * DAY_PER_NIGHT * 0.6).toBeCloseTo(0.39, 1);
    expect(DAY_CUBE_MU).toBeGreaterThan(2);
  });
});
