import { describe, expect, it } from 'vitest';
import { GAUSS_K, cometModel } from '../src/physics/cometTail';
import { SHEET_H, SHEET_W, buildCometSheet, sheetAxes } from '../src/render/sandbox/cometSheet';

// 百武彗星に近い状態（恒星に対して、AU・AU/day）
const state = { position: [-1.0409, -0.0831, 0.0908] as [number, number, number], velocity: [0.0211, 0.0081, 0.00726] as [number, number, number] };
const model = cometModel({ H: 4.8, n: 4, dust: 0.5, rAu: Math.hypot(...state.position), state, mu: GAUSS_K ** 2, luminosity: 1, timeDays: 0 });

describe('塵の尾の面の表', () => {
  it('軸は直交する単位ベクトル、x は恒星から外向き', () => {
    const { ex, ey, ez } = sheetAxes(state.position, state.velocity);
    const d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(d(ex, ex)).toBeCloseTo(1, 12);
    expect(d(ey, ey)).toBeCloseTo(1, 12);
    expect(d(ex, ey)).toBeCloseTo(0, 12);
    expect(d(ez, ex)).toBeCloseTo(0, 12);
    expect(d(ex, state.position)).toBeGreaterThan(0);
    expect(d(ey, state.velocity)).toBeGreaterThan(0);
  });
  it('表の光度の和は塵の点の光度の和（2 % 以内）', () => {
    const sheet = buildCometSheet(model, state.position, state.velocity)!;
    const pts = model.dustCurves.reduce((a, c) => a + c.points.reduce((b, p) => b + p.flux, 0), 0);
    const area = ((sheet.xMax - sheet.xMin) / SHEET_W) * ((sheet.yMax - sheet.yMin) / SHEET_H);
    let s = 0;
    for (let i = 0; i < SHEET_W * SHEET_H; i++) s += sheet.data[4 * i] * area;
    expect(Math.abs(s / pts - 1)).toBeLessThan(0.02);
  });
  it('塵は恒星と反対側（x > 0）へ、公転の後ろ（y < 0）へ曲がる', () => {
    const sheet = buildCometSheet(model, state.position, state.velocity)!;
    let mx = 0;
    let my = 0;
    let m = 0;
    for (let j = 0; j < SHEET_H; j++) {
      for (let i = 0; i < SHEET_W; i++) {
        const v = sheet.data[4 * (j * SHEET_W + i)];
        const x = sheet.xMin + ((i + 0.5) / SHEET_W) * (sheet.xMax - sheet.xMin);
        const y = sheet.yMin + ((j + 0.5) / SHEET_H) * (sheet.yMax - sheet.yMin);
        mx += v * x;
        my += v * y;
        m += v;
      }
    }
    expect(mx / m).toBeGreaterThan(0);
    expect(my / m).toBeLessThan(0);
  });
  it('塵がなければ表はない', () => {
    const m0 = cometModel({ H: 4.8, n: 4, dust: 0, rAu: 1.05, state, mu: GAUSS_K ** 2, luminosity: 1, timeDays: 0 });
    expect(buildCometSheet(m0, state.position, state.velocity)).toBeNull();
  });
});
