import { describe, expect, it } from 'vitest';
import {
  AU_KM,
  cometStateAtDistance,
  henyeyGreenstein,
  ionTailAberrationDeg,
  ionTailDirectionAberrated,
  SOLAR_WIND_KMS,
} from '../src/physics/cometImpact';
import { buildDustDensityMap, DUST_MAP_CLIP, DUST_MAP_H, DUST_MAP_W, buildDustSyndyneGrid } from '../src/render/comet/cometLayout';

describe('henyeyGreenstein（塵の散乱の位相関数）', () => {
  it('全立体角で積分すると 1', () => {
    for (const g of [0, 0.3, 0.7]) {
      const n = 4000;
      let s = 0;
      for (let i = 0; i < n; i++) {
        const mu = -1 + (2 * (i + 0.5)) / n;
        s += henyeyGreenstein(mu, g) * (2 / n) * 2 * Math.PI;
      }
      expect(s).toBeCloseTo(1, 4);
    }
  });
  it('g > 0 で前方（cos θ = 1）が後方より明るい（前方散乱）', () => {
    expect(henyeyGreenstein(1, 0.6) / henyeyGreenstein(-1, 0.6)).toBeCloseTo(((1 + 0.6) / (1 - 0.6)) ** 3, 6);
    expect(henyeyGreenstein(0.3, 0)).toBeCloseTo(1 / (4 * Math.PI), 12);
  });
});

describe('イオン尾の光行差（太陽風と彗星の速度）', () => {
  it('角は atan(v⊥ / v_sw)：v⊥ = 30 km/s, v_sw = 400 km/s で約 4.3°', () => {
    expect(ionTailAberrationDeg(30, 400)).toBeCloseTo((Math.atan(30 / 400) * 180) / Math.PI, 12);
    expect(ionTailAberrationDeg(30, 400)).toBeGreaterThan(4);
    expect(ionTailAberrationDeg(30, 400)).toBeLessThan(5);
  });
  it('向きは v_sw r̂ − v を規格化：反太陽方向から公転の後ろ側へ傾く', () => {
    const st = cometStateAtDistance(1);
    const d = ionTailDirectionAberrated(st, SOLAR_WIND_KMS);
    const r = Math.hypot(st.position[0], st.position[1]);
    const rh = [st.position[0] / r, st.position[1] / r];
    const cos = d[0] * rh[0] + d[1] * rh[1];
    const vKms = st.velocity.map((v) => (v * AU_KM) / 86400);
    const vr = vKms[0] * rh[0] + vKms[1] * rh[1];
    const vPerp = Math.hypot(vKms[0] - vr * rh[0], vKms[1] - vr * rh[1]);
    const expected = Math.atan2(vPerp, SOLAR_WIND_KMS - vr);
    expect(Math.acos(cos)).toBeCloseTo(expected, 9);
    // 後ろ側：速度の接線成分と逆向き
    const tx = vKms[0] - vr * rh[0];
    const ty = vKms[1] - vr * rh[1];
    expect(d[0] * tx + d[1] * ty).toBeLessThan(0);
    expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 12);
  });
});

describe('buildDustDensityMap（シンダイン格子から塵の尾の柱密度の表）', () => {
  const grid = buildDustSyndyneGrid(1, 0.4);
  const map = buildDustDensityMap(grid, 7);
  it('大きさと範囲、上位 3% の値で規格化（核のそばの発散は切る）', () => {
    expect(map.data.length).toBe(DUST_MAP_W * DUST_MAP_H * 2);
    const vals: number[] = [];
    for (let i = 0; i < map.data.length; i += 2) if (map.data[i] > 0) vals.push(map.data[i]);
    vals.sort((a, b) => a - b);
    expect(vals[vals.length - 1]).toBeLessThanOrEqual(DUST_MAP_CLIP);
    expect(vals[Math.floor(0.97 * vals.length)]).toBeCloseTo(1, 6);
    // 尾の帯の大部分が見える明るさ（上位 25% が上位 3% の 2% 以上。値の小さい残りは β の外挿の薄い裾）
    expect(vals[Math.floor(0.75 * vals.length)]).toBeGreaterThan(0.02);
    expect(map.xMax).toBeGreaterThan(map.xMin);
    expect(map.yMax).toBeGreaterThan(map.yMin);
  });
  it('密度は核の近くで大きく、遠い先端で小さい（古い塵ほど広がる）', () => {
    const at = (x: number, y: number) => {
      const i = Math.floor(((x - map.xMin) / (map.xMax - map.xMin)) * (DUST_MAP_W - 1));
      const j = Math.floor(((y - map.yMin) / (map.yMax - map.yMin)) * (DUST_MAP_H - 1));
      let best = 0;
      for (let dj = -2; dj <= 2; dj++)
        for (let di = -2; di <= 2; di++) {
          const ii = Math.min(DUST_MAP_W - 1, Math.max(0, i + di));
          const jj = Math.min(DUST_MAP_H - 1, Math.max(0, j + dj));
          best = Math.max(best, map.data[2 * (jj * DUST_MAP_W + ii)]);
        }
      return best;
    };
    const mid = Math.floor(grid.points.length / 4 / 24) * 24;
    const near = [grid.points[2 * (mid + 2)], grid.points[2 * (mid + 2) + 1]];
    const far = [grid.points[2 * (mid + 20)], grid.points[2 * (mid + 20) + 1]];
    expect(at(near[0], near[1])).toBeGreaterThan(at(far[0], far[1]));
  });
  it('同じシードなら同じ表（決定的）', () => {
    const again = buildDustDensityMap(grid, 7);
    expect(Array.from(again.data.slice(0, 200))).toEqual(Array.from(map.data.slice(0, 200)));
  });
});
