/**
 * 実在の星表・深宇宙天体（ADR 0028）：色指数 → 有効温度、2 進の符号化、天球の座標系、セルの索引。
 * 座標系：赤道座標 J2000（x → 春分点、z → 天の北極）。sandbox の座標系は黄道 J2000（x → 春分点、y → 黄道の北極）。
 */
import { describe, expect, it } from 'vitest';
import {
  GALACTIC_FROM_EQUATORIAL,
  STAR_CELL_GRID,
  bvToTeff,
  milkyWayImageUv,
  buildStarCells,
  cubeFaceCell,
  decodeStarCatalog,
  dsoMeanSurfaceDisplay,
  encodeStarCatalog,
  equatorialFromSandbox,
  equatorialFromSkyFrame,
  mat3MulVec,
  raDecToVec,
  starDisplayPeak,
  type CatalogStar,
} from '../src/physics/starCatalog';

const deg = Math.PI / 180;
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('bvToTeff（Ballesteros 2012）', () => {
  it('太陽 B−V = 0.65 で約 5800 K、ベガ 0.0 で約 10000 K、赤い星ほど低い', () => {
    expect(bvToTeff(0.65)).toBeGreaterThan(5600);
    expect(bvToTeff(0.65)).toBeLessThan(6000);
    expect(bvToTeff(0)).toBeGreaterThan(9000);
    expect(bvToTeff(1.5)).toBeLessThan(4000);
    expect(bvToTeff(1.0)).toBeLessThan(bvToTeff(0.5));
  });
});

describe('天球の座標系', () => {
  it('銀河中心（RA 266.405°, Dec −28.936°）は銀河座標の +x、銀河の北極（192.859°, 27.128°）は +z', () => {
    const gc = mat3MulVec(GALACTIC_FROM_EQUATORIAL, raDecToVec(266.405 * deg, -28.936 * deg));
    expect(gc[0]).toBeCloseTo(1, 4);
    const ngp = mat3MulVec(GALACTIC_FROM_EQUATORIAL, raDecToVec(192.859 * deg, 27.128 * deg));
    expect(ngp[2]).toBeCloseTo(1, 4);
  });
  it('sandbox：+x は春分点、+y は黄道の北極（RA 270°, Dec 66.56°）、右手系', () => {
    const E = equatorialFromSandbox();
    expect(mat3MulVec(E, [1, 0, 0])[0]).toBeCloseTo(1, 10);
    const pole = mat3MulVec(E, [0, 1, 0]);
    expect(dot(pole, raDecToVec(270 * deg, 66.560708 * deg))).toBeCloseTo(1, 6);
    const z = mat3MulVec(E, [0, 0, 1]);
    const x = mat3MulVec(E, [1, 0, 0]);
    const y = pole;
    const cross = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    expect(dot(cross, z)).toBeCloseTo(1, 10);
  });
  it('既存の銀河の向き G から天球の座標系を作ると、天の川の位置が変わらない（E = Mᵀ G）', () => {
    const G = [0.6, 0.8, 0, -0.8, 0.6, 0, 0, 0, 1];
    const E = equatorialFromSkyFrame(G);
    const d = [0.3, -0.5, 0.81];
    const n = Math.hypot(...d);
    const dir = d.map((v) => v / n);
    const viaEq = mat3MulVec(GALACTIC_FROM_EQUATORIAL, mat3MulVec(E, dir));
    const direct = mat3MulVec(G, dir);
    for (let i = 0; i < 3; i++) expect(viaEq[i]).toBeCloseTo(direct[i], 10);
  });
});

describe('2 進の符号化', () => {
  it('方向・等級・色指数を往復できる（方向は 1e-4 rad、等級は 0.01）', () => {
    const stars: CatalogStar[] = [
      { dir: raDecToVec(101.287 * deg, -16.716 * deg), mag: -1.44, bv: 0.009 },
      { dir: raDecToVec(88.793 * deg, 7.407 * deg), mag: 0.45, bv: 1.5 },
    ];
    const back = decodeStarCatalog(encodeStarCatalog(stars));
    expect(back.length).toBe(2);
    for (let i = 0; i < 2; i++) {
      expect(dot(back[i].dir, stars[i].dir)).toBeGreaterThan(Math.cos(1e-4));
      expect(back[i].mag).toBeCloseTo(stars[i].mag, 2);
      expect(back[i].bv).toBeCloseTo(stars[i].bv, 2);
    }
  });
});

describe('セルの索引（明るい星を毎フレーム描く）', () => {
  it('星はその方向のセルに必ず入る。近い隣のセルにも余白ぶん重複して入る', () => {
    const sirius = raDecToVec(101.287 * deg, -16.716 * deg);
    const cells = buildStarCells([{ dir: sirius, mag: -1.44, bv: 0 }], STAR_CELL_GRID, 0.35);
    const c = cubeFaceCell(sirius, STAR_CELL_GRID);
    const start = cells.cells[c * 2];
    const count = cells.cells[c * 2 + 1];
    expect(count).toBe(1);
    expect(cells.data[start * 4]).toBeCloseTo(sirius[0], 6);
    // 全体の件数は 1 以上 4 以下（角の近くでも 2×2 まで）
    expect(cells.entries).toBeGreaterThanOrEqual(1);
    expect(cells.entries).toBeLessThanOrEqual(4);
  });
  it('セル番号は 0 〜 6N² − 1', () => {
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0.577, 0.577, -0.577]]) {
      const c = cubeFaceCell(d, 8);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(6 * 64);
    }
  });
});

describe('表示の明るさ [ILLUSTRATIVE の圧縮]', () => {
  it('明るい星ほど明るく、5 等の差は 100 倍でなく 10^(0.4·γ·5) 倍（γ < 1 で圧縮）', () => {
    const r = starDisplayPeak(0) / starDisplayPeak(5);
    expect(r).toBeGreaterThan(3);
    expect(r).toBeLessThan(100);
  });
  it('広がった天体の平均の面輝度は、同じ等級なら面積に反比例', () => {
    const a = dsoMeanSurfaceDisplay(4, 10, 10);
    const b = dsoMeanSurfaceDisplay(4, 20, 20);
    expect(a / b).toBeCloseTo(4, 6);
  });
});

describe('milkyWayImageUv（ESO のパノラマ eso0932a の画素の位置）', () => {
  const deg = Math.PI / 180;
  it('銀河中心は画像の中央', () => {
    const [u, v] = milkyWayImageUv(0, 0);
    expect(u).toBeCloseTo(0.5, 12);
    expect(v).toBeCloseTo(0.5, 12);
  });
  it('大マゼラン雲（l = 280.5°, b = −32.9°）は画像の右下（元の画像で x ≈ 0.72・上から y ≈ 0.68 に写っている）', () => {
    const [u, v] = milkyWayImageUv(280.47 * deg, -32.89 * deg);
    expect(u).toBeCloseTo(0.721, 2);
    expect(1 - v).toBeCloseTo(0.683, 2);
  });
  it('銀経は左へ増え、一周でつながる', () => {
    expect(milkyWayImageUv(90 * deg, 0)[0]).toBeCloseTo(0.25, 12);
    expect(milkyWayImageUv(-90 * deg, 0)[0]).toBeCloseTo(0.75, 12);
    expect(milkyWayImageUv(Math.PI, 0)[0]).toBeCloseTo(0, 12);
  });
});
