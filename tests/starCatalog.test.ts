/**
 * 実在の星表・深宇宙天体（ADR 0028）：色指数 → 有効温度、2 進の符号化、天球の座標系、セルの索引。
 * 座標系：赤道座標 J2000（x → 春分点、z → 天の北極）。sandbox の座標系は黄道 J2000（x → 春分点、y → 黄道の北極）。
 */
import { describe, expect, it } from 'vitest';
import {
  GALACTIC_FROM_EQUATORIAL,
  STAR_CELL_GRID,
  bvToTeff,
  DSO_PATCH_GAIN_DEFAULT,
  dsoPatchGain,
  dsoTileBasis,
  dsoTileUv,
  milkyWayImageUv,
  MW_IMAGE_ROTATION,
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

describe('dsoTileUv（深宇宙天体の画像のタイル、北が上・東が左）', () => {
  const deg = Math.PI / 180;
  const b = dsoTileBasis(83.82, -5.39); // オリオン大星雲
  const t = Math.tan(0.75 * deg);
  it('中心はタイルの中央', () => {
    const uv = dsoTileUv(raDecToVec(83.82 * deg, -5.39 * deg), b, t)!;
    expect(uv[0]).toBeCloseTo(0.5, 9);
    expect(uv[1]).toBeCloseTo(0.5, 9);
  });
  it('北（赤緯が大きい）は上、東（赤経が大きい）は左', () => {
    const n = dsoTileUv(raDecToVec(83.82 * deg, -5.0 * deg), b, t)!;
    expect(n[1]).toBeGreaterThan(0.7);
    expect(n[0]).toBeCloseTo(0.5, 6);
    const e = dsoTileUv(raDecToVec(84.2 * deg, -5.39 * deg), b, t)!;
    expect(e[0]).toBeLessThan(0.3);
  });
  it('角度の幅の外・裏側は null', () => {
    expect(dsoTileUv(raDecToVec(83.82 * deg, -7.0 * deg), b, t)).toBeNull();
    expect(dsoTileUv(raDecToVec(263.82 * deg, 5.39 * deg), b, t)).toBeNull();
  });
});

describe('dsoPatchGain（深宇宙天体の画像の明るさ）', () => {
  it('円の中の平均が星表の平均の面輝度になる', () => {
    const object = { name: 'M 42', mag: 4, maj: 90, min: 60, meanInObject: 0.05 };
    expect(dsoPatchGain({ object }) * 0.05).toBeCloseTo(dsoMeanSurfaceDisplay(4, 90, 60), 9);
  });
  it('等級が仮の値（10）・天体なしは既定の係数、極端な値は範囲に収める', () => {
    expect(dsoPatchGain({ object: { name: 'x', mag: 10, maj: 60, min: 60, meanInObject: 0.1 } })).toBe(DSO_PATCH_GAIN_DEFAULT);
    expect(dsoPatchGain({ object: null })).toBe(DSO_PATCH_GAIN_DEFAULT);
    expect(dsoPatchGain({ object: { name: 'x', mag: 1, maj: 60, min: 60, meanInObject: 1e-4 } })).toBe(4);
  });
});

describe('dsoSkyIndex（空の向き → 深宇宙天体の画像の区画）', () => {
  it('区画の中のどの向きも、その向きのマスに区画が載っている', async () => {
    const { dsoSkyIndex, dsoSkyCell, DSO_INDEX_W, DSO_INDEX_K, dsoTileBasis: basis, dsoTileUv: tileUv } = await import('../src/physics/starCatalog');
    const patches = [
      { ra: 83.82, dec: -5.39, tanHalf: Math.tan((0.5 * Math.PI) / 180) },
      { ra: 10.68, dec: 41.27, tanHalf: Math.tan((1.4 * Math.PI) / 180) },
      { ra: 37.95, dec: 89.26, tanHalf: Math.tan((0.3 * Math.PI) / 180) }, // 天の北極のそば
      { ra: 359.9, dec: 0.1, tanHalf: Math.tan((0.2 * Math.PI) / 180) }, // 赤経 0 h をまたぐ
    ];
    const { cells, overflow } = dsoSkyIndex(patches);
    expect(overflow).toBe(0);
    const d2r = Math.PI / 180;
    patches.forEach((p, k) => {
      const b = basis(p.ra, p.dec);
      for (let a = -0.98; a <= 0.98; a += 0.14) {
        for (let c = -0.98; c <= 0.98; c += 0.14) {
          const v = [b.c[0] + p.tanHalf * (a * b.east[0] + c * b.north[0]), b.c[1] + p.tanHalf * (a * b.east[1] + c * b.north[1]), b.c[2] + p.tanHalf * (a * b.east[2] + c * b.north[2])];
          const n = Math.hypot(...v);
          const d = v.map((x) => x / n);
          expect(tileUv(d, b, p.tanHalf)).not.toBeNull();
          const [i, j] = dsoSkyCell(d);
          const list = Array.from(cells.slice((j * DSO_INDEX_W + i) * DSO_INDEX_K, (j * DSO_INDEX_W + i + 1) * DSO_INDEX_K));
          expect(list, `patch ${k}`).toContain(k);
        }
      }
    });
    // 区画から遠いマスは空
    const far = dsoSkyCell(raDecToVec(200 * d2r, -60 * d2r));
    expect(cells[(far[1] * DSO_INDEX_W + far[0]) * DSO_INDEX_K]).toBe(-1);
  });
});

describe('MW_IMAGE_ROTATION（天の川の画像の座標の向きの補正、ADR 0074）', () => {
  const R = MW_IMAGE_ROTATION;
  const deg = Math.PI / 180;
  const apply = (v: number[]) => [0, 1, 2].map((i) => R[i * 3] * v[0] + R[i * 3 + 1] * v[1] + R[i * 3 + 2] * v[2]);
  const vec = (l: number, b: number) => [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  it('回転（直交・行列式 1）で、角度は約 3.8°', () => {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const d = R[i * 3] * R[j * 3] + R[i * 3 + 1] * R[j * 3 + 1] + R[i * 3 + 2] * R[j * 3 + 2];
        expect(d).toBeCloseTo(i === j ? 1 : 0, 5);
      }
    }
    const angle = Math.acos((R[0] + R[4] + R[8] - 1) / 2) / deg;
    expect(angle).toBeGreaterThan(3.5);
    expect(angle).toBeLessThan(4.1);
  });
  it('M31（l = 121.17°, b = −21.57°）は、画像の中で M31 が写っている所（l ≈ 117.6°, b ≈ −23.3°）を引く', () => {
    const q = apply(vec(121.174 * deg, -21.573 * deg));
    expect(Math.atan2(q[1], q[0]) / deg).toBeCloseTo(117.56, 0);
    expect(Math.asin(q[2]) / deg).toBeCloseTo(-23.31, 0);
  });
});
