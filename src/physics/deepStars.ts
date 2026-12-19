/**
 * 望遠鏡で見る暗い星（ADR 0091）。three.js に依存しない部分。
 *
 * 1. 深い星表：Tycho-2（Høg et al. 2000, A&A 355, L27。CDS I/259、ESO のミラー）の、ヒッパルコス番号のない星を V ≤ 11.0 まで。
 *    ヒッパルコスの星は HYG（stars-hyg41.bin）に入っている。Tycho-2 は V ≈ 11.0 でほぼ 99% そろう。
 *    位置は平均位置（元期・分点 J2000、ICRS）。平均位置のない星（pflag = X）は観測位置（元期 1991 年ごろ）[APPROXIMATION：数十年の固有運動は無視]。
 *    V と B−V は Tycho の BT・VT から V = VT − 0.090 (BT − VT)、B−V = 0.850 (BT − VT)（ESA 1997, The Hipparcos and Tycho Catalogues,
 *    Vol. 1 §1.3 Appendix 4）[APPROXIMATION]。
 *    セルの索引（立方体の面 × grid²）に並べ、縁の近くの星は隣のセルにも重ねて入れる（シェーダーは画素のセルだけ調べる）。
 * 2. 統計で補う星（V > 11.0）[APPROXIMATION の数・ILLUSTRATIVE の位置]：
 *    10〜11 等の Tycho-2 の星の数の空の分布（densityGrid の粗いセル。天の川の濃淡や暗黒星雲が入る）を、等級ごとの数の傾き
 *    d log₁₀ N / dm = s(m, b) で暗い等級へ延ばす。s は 11 等で Tycho-2 の 10〜11.5 等の傾き（約 0.39）、暗いほど緩く（1 等で 0.015）、
 *    銀河面で急に（銀河の緯度 b の指数 15°）。全天で 11 等まで約 94 万個（Tycho-2）・20 等まで約 10 億個（よく引かれる目安）に合う。
 *    1 つ 1 つの位置・等級・色は空に固定した格子の乱数（毎回同じ）で、本物の星ではない。
 *
 * 座標系：赤道座標 J2000 の単位ベクトル。立方体の面の割り当ては starCatalog.ts の cubeFaceCell・GLSL の p1StarCellTexel と同じ。
 */

/** 深い星表の等級の上限（これより暗い星は統計で補う） */
export const DEEP_MAG_CUT = 11.0;
/** 深い星表のセルの分割（1 面あたり）：セルの幅 90°/256 ≈ 0.35° */
export const DEEP_GRID = 256;
/** 10〜11 等の星の数の分布の分割（1 面あたり）：セルの幅約 2.8°、1 セルに平均約 95 個 */
export const DEEP_DENSITY_GRID = 32;
/** 隣のセルへ重ねて入れる余白（セルの幅の割合） */
export const DEEP_MARGIN = 0.12;
/** 統計で補う殻の数（11〜18 等を 1 等ずつ。口径 1000 mm の限界等級 17.7 まで） */
export const STAT_SHELLS = 7;
/** 統計で補う星の 1 セルの数の上限（ポアソンの標本） */
export const STAT_MAX_PER_CELL = 6;

export interface DeepStar {
  dir: readonly number[];
  mag: number;
  bv: number;
}

/** 向き → 立方体の面と面の座標 (u, v) ∈ [−1, 1]（cubeFaceCell と同じ割り当て） */
export function cubeFaceUv(d: readonly number[]): { face: number; u: number; v: number } {
  const ax = Math.abs(d[0]);
  const ay = Math.abs(d[1]);
  const az = Math.abs(d[2]);
  if (ax >= ay && ax >= az) return { face: d[0] > 0 ? 0 : 1, u: d[2] / ax, v: d[1] / ax };
  if (ay >= az) return { face: d[1] > 0 ? 2 : 3, u: d[0] / ay, v: d[2] / ay };
  return { face: d[2] > 0 ? 4 : 5, u: d[0] / az, v: d[1] / az };
}

/** 面 face の座標 (u, v) → 単位ベクトル（cubeFaceUv の逆。面の外の u, v でもその面の平面の上の点の向き） */
export function faceUvToDir(face: number, u: number, v: number): [number, number, number] {
  let x: number;
  let y: number;
  let z: number;
  if (face === 0) [x, y, z] = [1, v, u];
  else if (face === 1) [x, y, z] = [-1, v, u];
  else if (face === 2) [x, y, z] = [u, 1, v];
  else if (face === 3) [x, y, z] = [u, -1, v];
  else if (face === 4) [x, y, z] = [u, v, 1];
  else [x, y, z] = [u, v, -1];
  const r = Math.hypot(x, y, z);
  return [x / r, y / r, z / r];
}

/** 向き d を面 face の平面へ射影した座標（その面の軸の側にあるときだけ意味がある） */
function projectToFace(d: readonly number[], face: number): [number, number] {
  if (face === 0) return [d[2] / d[0], d[1] / d[0]];
  if (face === 1) return [d[2] / -d[0], d[1] / -d[0]];
  if (face === 2) return [d[0] / d[1], d[2] / d[1]];
  if (face === 3) return [d[0] / -d[1], d[2] / -d[1]];
  if (face === 4) return [d[0] / d[2], d[1] / d[2]];
  return [d[0] / -d[2], d[1] / -d[2]];
}

/** 面の座標 u の区間 [a, b] と v の区間 [c, e] の立体角（tan の面の上の面積の積分） */
function faceRectSolidAngle(a: number, b: number, c: number, e: number): number {
  const F = (x: number, y: number) => Math.atan2(x * y, Math.sqrt(1 + x * x + y * y));
  return F(b, e) - F(a, e) - F(b, c) + F(a, c);
}

/** 1 面 n × n の分割のセル (i, j) の立体角 [sr] */
export function cubeCellSolidAngle(i: number, j: number, n: number): number {
  const u0 = (i / n) * 2 - 1;
  const v0 = (j / n) * 2 - 1;
  return faceRectSolidAngle(u0, u0 + 2 / n, v0, v0 + 2 / n);
}

function cellOf(d: readonly number[], n: number): number {
  const { face, u, v } = cubeFaceUv(d);
  const i = Math.min(n - 1, Math.max(0, Math.floor(((u + 1) / 2) * n)));
  const j = Math.min(n - 1, Math.max(0, Math.floor(((v + 1) / 2) * n)));
  return face * n * n + j * n + i;
}

// ── 2 進の符号化 ───────────────────────────────────────────
// 頭 32 バイト：'ASD1'、版 1、grid、densityGrid、記録の数、等級の上限（f32）、予約 2。
// 続いて 10〜11 等の数の分布 f32 × 6 densityGrid²（1 等あたり [個/deg²]）、セルの先頭 u32 × (6 grid² + 1)、
// 記録 8 バイト × 記録の数：セルの中の位置 u・v（uint16、セルの幅で −0.5〜1.5）、等級 × 1000（uint16）、B−V × 1000（int16）
const MAGIC = 0x31445341; // 'ASD1'
const LOCAL_MIN = -0.5;
const LOCAL_RANGE = 2;

export interface DeepEncodeOptions {
  grid: number;
  densityGrid: number;
  /** 10〜11 等の 1 等あたりの数 [個/deg²]、長さ 6 densityGrid² */
  density: Float32Array;
  margin: number;
}

export function encodeDeepStars(stars: readonly DeepStar[], o: DeepEncodeOptions): ArrayBuffer {
  const n = o.grid;
  const cellAngle = Math.PI / 2 / n;
  const off = o.margin * cellAngle;
  const pairs: { cell: number; k: number }[] = [];
  stars.forEach((s, k) => {
    const d = s.dir;
    const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const e1 = normalize(cross(a, d));
    const e2 = cross(d, e1);
    const seen = new Set<number>();
    for (const du of [-1, 0, 1])
      for (const dv of [-1, 0, 1]) {
        const p = normalize([d[0] + off * (du * e1[0] + dv * e2[0]), d[1] + off * (du * e1[1] + dv * e2[1]), d[2] + off * (du * e1[2] + dv * e2[2])]);
        const c = cellOf(p, n);
        if (!seen.has(c)) {
          seen.add(c);
          pairs.push({ cell: c, k });
        }
      }
  });
  pairs.sort((x, y) => x.cell - y.cell || x.k - y.k);
  const cells = 6 * n * n;
  const dn = 6 * o.densityGrid * o.densityGrid;
  const head = 32 + dn * 4 + (cells + 1) * 4;
  const buf = new ArrayBuffer(head + pairs.length * 8);
  const v = new DataView(buf);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, 1, true);
  v.setUint32(8, n, true);
  v.setUint32(12, o.densityGrid, true);
  v.setUint32(16, pairs.length, true);
  v.setFloat32(20, DEEP_MAG_CUT, true);
  for (let k = 0; k < dn; k++) v.setFloat32(32 + k * 4, o.density[k] ?? 0, true);
  const cs = 32 + dn * 4;
  let p = 0;
  for (let c = 0; c <= cells; c++) {
    while (p < pairs.length && pairs[p].cell < c) p++;
    v.setUint32(cs + c * 4, p, true);
  }
  let r = head;
  for (const { cell, k } of pairs) {
    const s = stars[k];
    const f = Math.floor(cell / (n * n));
    const j = Math.floor((cell % (n * n)) / n);
    const i = cell % n;
    const [u, w] = projectToFace(s.dir, f);
    const lu = ((u + 1) / 2) * n - i;
    const lv = ((w + 1) / 2) * n - j;
    v.setUint16(r, quant(lu), true);
    v.setUint16(r + 2, quant(lv), true);
    v.setUint16(r + 4, Math.round(Math.max(0, Math.min(65.535, s.mag)) * 1000), true);
    v.setInt16(r + 6, Math.round(Math.max(-1, Math.min(32, s.bv)) * 1000), true);
    r += 8;
  }
  return buf;
}

function quant(x: number): number {
  return Math.round(Math.max(0, Math.min(1, (x - LOCAL_MIN) / LOCAL_RANGE)) * 65535);
}

export interface DeepCatalog {
  grid: number;
  densityGrid: number;
  magCut: number;
  density: Float32Array;
  /** セルの先頭（長さ 6 grid² + 1） */
  cellStart: Uint32Array;
  /** 記録ごとの向き（赤道座標）・等級・B−V */
  dirs: Float32Array;
  mags: Float32Array;
  bvs: Float32Array;
}

export function decodeDeepStars(buf: ArrayBuffer): DeepCatalog {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== MAGIC) throw new Error('not a deep star catalog');
  const n = v.getUint32(8, true);
  const nd = v.getUint32(12, true);
  const count = v.getUint32(16, true);
  const magCut = v.getFloat32(20, true);
  const dn = 6 * nd * nd;
  const density = new Float32Array(dn);
  for (let k = 0; k < dn; k++) density[k] = v.getFloat32(32 + k * 4, true);
  const cells = 6 * n * n;
  const cs = 32 + dn * 4;
  const cellStart = new Uint32Array(cells + 1);
  for (let c = 0; c <= cells; c++) cellStart[c] = v.getUint32(cs + c * 4, true);
  const dirs = new Float32Array(count * 3);
  const mags = new Float32Array(count);
  const bvs = new Float32Array(count);
  let r = cs + (cells + 1) * 4;
  for (let c = 0; c < cells; c++) {
    const f = Math.floor(c / (n * n));
    const j = Math.floor((c % (n * n)) / n);
    const i = c % n;
    for (let k = cellStart[c]; k < cellStart[c + 1]; k++) {
      const lu = LOCAL_MIN + (v.getUint16(r, true) / 65535) * LOCAL_RANGE;
      const lv = LOCAL_MIN + (v.getUint16(r + 2, true) / 65535) * LOCAL_RANGE;
      const d = faceUvToDir(f, ((i + lu) / n) * 2 - 1, ((j + lv) / n) * 2 - 1);
      dirs[k * 3] = d[0];
      dirs[k * 3 + 1] = d[1];
      dirs[k * 3 + 2] = d[2];
      mags[k] = v.getUint16(r + 4, true) / 1000;
      bvs[k] = v.getInt16(r + 6, true) / 1000;
      r += 8;
    }
  }
  return { grid: n, densityGrid: nd, magCut, density, cellStart, dirs, mags, bvs };
}

// ── 統計で補う星の模型 ───────────────────────────────────────
/** 銀河の緯度 b [deg] による傾きの補正（銀河面で急）。シェーダーと同じ式 */
function latSlope(bDeg: number): number {
  return 0.05 * (Math.exp(-Math.abs(bDeg) / 15) - 0.3);
}

/** 等級 m での星の数の傾き d log₁₀ N / dm（1 等あたりの数の増え方） */
export function starCountSlope(m: number, bDeg: number): number {
  return 0.39 - 0.015 * (m - 11) + latSlope(bDeg);
}

/** 1 等あたりの星の数の、10.5 等（10〜11 等の殻の中心）に対する比：10^∫_{10.5}^{m} s dm。シェーダーの p1StatGrowth と同じ式 */
export function starCountGrowth(m: number, bDeg: number): number {
  const G = (0.39 + latSlope(bDeg)) * (m - 10.5) - 0.0075 * ((m - 11) ** 2 - 0.25);
  return 10 ** G;
}

/** 殻 [mk, mk + 1) の格子の分割（1 面あたり）：全天平均（10.5 等で 14.1 個/deg²/等、b = 30°）で 1 セルに約 0.6 個 */
export function statShellGrid(mk: number): number {
  return Math.round(90 * Math.sqrt((14.1 * starCountGrowth(mk + 0.5, 30)) / 0.6));
}

function cross(a: readonly number[], b: readonly number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: readonly number[]): number[] {
  const r = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / r, v[1] / r, v[2] / r];
}
