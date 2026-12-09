/**
 * ADR 0021（6C-1）：sandbox の描画の振り分けとカメラの観測者。
 * 単位系：sandbox は太陽単位（R☉）、レイトレーサーは BH を原点に R_s = 1, c = 1（PG 座標）。
 */
import { describe, expect, it } from 'vitest';
import { metricDot } from '../src/physics/schwarzschild';
import {
  EXACT_ENTER_RS,
  EXACT_LEAVE_RS,
  RAINDROP_BELOW_RS,
  cameraObserver,
  chooseExactBody,
  toRaytracerUnits,
} from '../src/render/sandbox/exactRouting';

const bh = (id: number, x: number, rs: number) => ({ id, pos: [x, 0, 0] as [number, number, number], rs });

describe('chooseExactBody（どの BH を厳密に描くか）', () => {
  it('BH がなければ null', () => {
    expect(chooseExactBody([], [0, 0, 0], null)).toBeNull();
  });
  it('d / r_s が 1000 以下になった BH を選ぶ', () => {
    const list = [bh(1, 0, 1)];
    expect(chooseExactBody(list, [EXACT_ENTER_RS * 1.01, 0, 0], null)).toBeNull();
    expect(chooseExactBody(list, [EXACT_ENTER_RS * 0.99, 0, 0], null)).toBe(1);
  });
  it('いったん選んだら 1300 を超えるまで続ける（ちらつかない）', () => {
    const list = [bh(1, 0, 1)];
    expect(chooseExactBody(list, [EXACT_ENTER_RS * 1.1, 0, 0], 1)).toBe(1);
    expect(chooseExactBody(list, [EXACT_LEAVE_RS * 1.01, 0, 0], 1)).toBeNull();
  });
  it('いちばん強く効く（d / r_s が小さい）BH を選ぶ', () => {
    // BH 1：r_s = 1 で d = 500、BH 2：r_s = 10 で d = 3000（d/r_s = 300）
    const list = [bh(1, 0, 1), bh(2, 3500, 10)];
    expect(chooseExactBody(list, [500, 0, 0], null)).toBe(2);
  });
  it('選んでいた BH より、別の BH が入る条件を満たしてずっと強く効くなら切り替える', () => {
    const list = [bh(1, 0, 1), bh(2, 2000, 10)];
    // カメラ (1100, 0, 0)：BH 1 は d/r_s = 1100（続ける範囲）、BH 2 は 90
    expect(chooseExactBody(list, [1100, 0, 0], 1)).toBe(2);
  });
});

describe('cameraObserver（カメラの観測者のテトラッド）', () => {
  const orthonormal = (x: [number, number, number], t: ReturnType<typeof cameraObserver>['tetrad']) => {
    expect(metricDot(x, t.u, t.u)).toBeCloseTo(-1, 9);
    for (let i = 0; i < 3; i++) {
      expect(metricDot(x, t.u, t.e[i])).toBeCloseTo(0, 9);
      for (let j = 0; j < 3; j++) expect(metricDot(x, t.e[i], t.e[j])).toBeCloseTo(i === j ? 1 : 0, 9);
    }
  };

  it('地平面の外では静止した観測者、正規直交', () => {
    const x: [number, number, number] = [3, 1, -2];
    const o = cameraObserver(x, [0, 0, 0]);
    expect(o.kind).toBe('static');
    orthonormal(x, o.tetrad);
  });
  it(`${RAINDROP_BELOW_RS} R_s より内側（地平面の内側を含む）は雨滴の観測者`, () => {
    for (const x of [
      [1.02, 0, 0],
      [0.5, 0.1, 0.2],
    ] as [number, number, number][]) {
      const o = cameraObserver(x, [0, 0, 0]);
      expect(o.kind).toBe('raindrop');
      orthonormal(x, o.tetrad);
    }
  });
  it('BH が動いていれば観測者を逆向きにブーストする（u の空間成分が −v の向き）', () => {
    const x: [number, number, number] = [50, 0, 0];
    const o = cameraObserver(x, [0, 0, 0.1]);
    expect(o.kind).toBe('static');
    orthonormal(x, o.tetrad);
    expect(o.tetrad.u[3]).toBeLessThan(0);
  });
});

describe('toRaytracerUnits（太陽単位 → R_s = 1）', () => {
  it('位置は BH からの相対位置を r_s で割り、時刻は t c / r_s', () => {
    const r = toRaytracerUnits({ camPos: [10, 2, 0], bhPos: [4, 2, 0], rs: 2, c: 686, time: 3 });
    expect(r.pos).toEqual([3, 0, 0]);
    expect(r.time).toBeCloseTo((3 * 686) / 2, 12);
  });
});
