/**
 * 望遠鏡で見る暗い星（ADR 0091）：Tycho-2 の深い星表（11 等まで）の符号化と、それより暗い星を統計で補う模型。
 * 座標系：赤道座標 J2000 の単位ベクトル。立方体の面の割り当ては starCatalog.ts の cubeFaceCell と同じ。
 */
import { describe, expect, it } from 'vitest';
import { cubeFaceCell } from '../src/physics/starCatalog';
import {
  DEEP_MAG_CUT,
  cubeFaceUv,
  cubeCellSolidAngle,
  decodeDeepStars,
  encodeDeepStars,
  faceUvToDir,
  starCountGrowth,
  starCountSlope,
  statShellGrid,
} from '../src/physics/deepStars';

const norm = (v: number[]) => {
  const r = Math.hypot(v[0], v[1], v[2]);
  return v.map((x) => x / r);
};

describe('立方体の面の座標', () => {
  it('cubeFaceUv と faceUvToDir は互いに逆で、面の割り当ては cubeFaceCell と同じ', () => {
    const dirs = [
      [1, 0.2, -0.3],
      [-1, 0.4, 0.1],
      [0.3, 1, -0.5],
      [0.1, -1, 0.2],
      [-0.4, 0.3, 1],
      [0.2, 0.6, -1],
      [0.577, 0.577, 0.578],
    ].map(norm);
    for (const d of dirs) {
      const { face, u, v } = cubeFaceUv(d);
      const back = faceUvToDir(face, u, v);
      for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(d[k], 12);
      const n = 64;
      const i = Math.min(n - 1, Math.floor(((u + 1) / 2) * n));
      const j = Math.min(n - 1, Math.floor(((v + 1) / 2) * n));
      expect(face * n * n + j * n + i).toBe(cubeFaceCell(d, n));
    }
  });

  it('cubeCellSolidAngle：全部のセルの立体角の和は 4π', () => {
    const n = 16;
    let sum = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sum += cubeCellSolidAngle(i, j, n);
    expect(sum * 6).toBeCloseTo(4 * Math.PI, 2);
  });
});

describe('深い星表の符号化', () => {
  it('セルごとの星を往復で保つ（位置はセルの幅の 1/16000 以内＝実際の 256 分割で 0.1″、等級は 0.001、B−V は 0.001）', () => {
    const N = 8;
    const Nd = 2;
    const stars = [
      { dir: norm([1, 0.01, 0.02]), mag: 9.123, bv: 0.65 },
      { dir: norm([-0.2, 0.3, 1]), mag: 10.987, bv: 1.402 },
      { dir: norm([0.1, -1, -0.3]), mag: 7.5, bv: -0.12 },
    ];
    const density = new Float32Array(6 * Nd * Nd).map((_, k) => k * 0.5);
    const buf = encodeDeepStars(stars, { grid: N, densityGrid: Nd, density, margin: 0.12 });
    const out = decodeDeepStars(buf);
    expect(out.grid).toBe(N);
    expect(out.densityGrid).toBe(Nd);
    expect(Array.from(out.density)).toEqual(Array.from(density));
    expect(out.cellStart.length).toBe(6 * N * N + 1);
    // 各星は自分のセルに入っている
    for (const s of stars) {
      const c = cubeFaceCell(s.dir, N);
      let found = false;
      for (let k = out.cellStart[c]; k < out.cellStart[c + 1]; k++) {
        const d = out.dirs.subarray(k * 3, k * 3 + 3);
        const ang = Math.hypot(d[0] - s.dir[0], d[1] - s.dir[1], d[2] - s.dir[2]);
        if (ang < (Math.PI / 2 / N) / 16000) {
          found = true;
          expect(out.mags[k]).toBeCloseTo(s.mag, 3);
          expect(out.bvs[k]).toBeCloseTo(s.bv, 3);
        }
      }
      expect(found).toBe(true);
    }
  });

  it('セルの縁の近くの星は隣のセルにも重ねて入る（余白）', () => {
    const N = 8;
    // 面 0 のセル (4, 4) の左の縁のすぐ内側（セルの幅の 5%）
    const u = ((4 + 0.05) / N) * 2 - 1;
    const v = ((4 + 0.5) / N) * 2 - 1;
    const d = faceUvToDir(0, u, v);
    const out = decodeDeepStars(encodeDeepStars([{ dir: d, mag: 10, bv: 0.5 }], { grid: N, densityGrid: 1, density: new Float32Array(6), margin: 0.12 }));
    const own = cubeFaceCell(d, N);
    const left = own - 1;
    expect(out.cellStart[own + 1] - out.cellStart[own]).toBe(1);
    expect(out.cellStart[left + 1] - out.cellStart[left]).toBe(1);
  });
});

describe('暗い星を統計で補う模型（ADR 0091）[APPROXIMATION]', () => {
  it('等級ごとの数の傾き：11 等で Tycho-2 の 10〜11.5 等の傾き（約 0.39）、暗いほど緩く、銀河面で急', () => {
    expect(starCountSlope(11, 45)).toBeGreaterThan(0.35);
    expect(starCountSlope(11, 45)).toBeLessThan(0.42);
    expect(starCountSlope(18, 45)).toBeLessThan(starCountSlope(12, 45));
    expect(starCountSlope(15, 0)).toBeGreaterThan(starCountSlope(15, 90));
  });

  it('全天の数：11 等までが Tycho-2 の数のとき、20 等までは約 10 億個（係数 2 以内）', () => {
    // 全天平均の 10〜11 等の 1 等あたりの数 [個/deg²]（Tycho-2：10.0〜11.0 等で 58.2 万個）
    const n105 = 581_532 / 41_253;
    // 11 等から 20 等までを 0.05 等ずつ足す（銀河の緯度は sin b が一様に）
    let deeper = 0;
    for (let bs = -0.975; bs < 1; bs += 0.05) {
      const b = (Math.asin(bs) * 180) / Math.PI;
      for (let m = DEEP_MAG_CUT; m < 20; m += 0.05) deeper += n105 * starCountGrowth(m + 0.025, b) * 0.05 * (41_253 / 40);
    }
    const total = 936_889 + deeper;
    expect(total).toBeGreaterThan(0.5e9);
    expect(total).toBeLessThan(2e9);
  });

  it('殻ごとの格子：暗い殻ほど細かく、どの殻でも全天平均の 1 セルあたりの数は 0.2〜2 個', () => {
    const n105 = 581_532 / 41_253;
    let prev = 0;
    for (let mk = 11; mk < 18; mk++) {
      const N = statShellGrid(mk);
      expect(N).toBeGreaterThan(prev);
      prev = N;
      const cellDeg2 = (90 / N) ** 2;
      const lam = n105 * starCountGrowth(mk + 0.5, 30) * cellDeg2;
      expect(lam).toBeGreaterThan(0.2);
      expect(lam).toBeLessThan(2);
    }
  });
});
