/**
 * 望遠鏡で見る暗い星の星表を作る（ADR 0091）。
 *   npx tsx scripts/buildDeepStars.ts <Tycho-2 の catalog.dat（tyc2.dat と同じ形式）>
 * 入手：CDS I/259（https://cdsarc.cds.unistra.fr/viz-bin/cat/I/259）、または ESO のミラー
 *   https://archive.eso.org/ASTROM/TYC-2/data/catalog.dat（2,539,913 行、約 528 MB）。
 * 出力：public/data/stars-tycho2-deep.bin（src/physics/deepStars.ts の encodeDeepStars の形式）。
 *
 * 1 行は '|' で区切る（CDS の ReadMe）：0 TYC、1 pflag、2 RAmdeg、3 DEmdeg、…、17 BTmag、19 VTmag、23 HIP（＋CCDM）、24 RAdeg、25 DEdeg。
 * 星表に入れるのは HIP のない星で V ≤ 11.0。10〜11 等の数の分布は HIP のある星も含めて数える。
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { raDecToVec } from '../src/physics/starCatalog';
import { DEEP_DENSITY_GRID, DEEP_GRID, DEEP_MAG_CUT, DEEP_MARGIN, cubeCellSolidAngle, cubeFaceUv, encodeDeepStars, type DeepStar } from '../src/physics/deepStars';

const path = process.argv[2];
if (!path) throw new Error('usage: buildDeepStars.ts <catalog.dat>');

const D2R = Math.PI / 180;
const SR_TO_DEG2 = (180 / Math.PI) ** 2;
const nd = DEEP_DENSITY_GRID;
const counts = new Float64Array(6 * nd * nd);
const stars: DeepStar[] = [];
let lines = 0;
let skipped = 0;

const rl = createInterface({ input: createReadStream(path, { encoding: 'latin1' }), crlfDelay: Infinity });
for await (const line of rl) {
  lines++;
  const f = line.split('|');
  if (f.length < 26) {
    skipped++;
    continue;
  }
  const bt = f[17].trim();
  const vt = f[19].trim();
  let V: number;
  let bv: number;
  if (vt && bt) {
    const c = Number(bt) - Number(vt);
    V = Number(vt) - 0.09 * c;
    bv = 0.85 * c;
  } else if (vt) {
    V = Number(vt);
    bv = 0.6;
  } else if (bt) {
    // VT のない星（20 個）：太陽に似た色と見なす [APPROXIMATION]
    V = Number(bt) - 0.6;
    bv = 0.6;
  } else {
    skipped++;
    continue;
  }
  const mean = f[1] !== 'X';
  const ra = Number(mean ? f[2] : f[24]);
  const dec = Number(mean ? f[3] : f[25]);
  if (!Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(V)) {
    skipped++;
    continue;
  }
  const dir = raDecToVec(ra * D2R, dec * D2R);
  if (V > 10 && V <= 11) {
    const { face, u, v } = cubeFaceUv(dir);
    const i = Math.min(nd - 1, Math.floor(((u + 1) / 2) * nd));
    const j = Math.min(nd - 1, Math.floor(((v + 1) / 2) * nd));
    counts[face * nd * nd + j * nd + i]++;
  }
  if (V <= DEEP_MAG_CUT && f[23].trim() === '') stars.push({ dir, mag: V, bv: Math.max(-0.4, Math.min(2.5, bv)) });
}

// 10〜11 等の 1 等あたりの数 [個/deg²]：セルの立体角で割り、面の中で 3 × 3 の平均（ポアソンのゆらぎを均す）
const dens = new Float32Array(6 * nd * nd);
for (let face = 0; face < 6; face++)
  for (let j = 0; j < nd; j++)
    for (let i = 0; i < nd; i++) {
      let sum = 0;
      let area = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nd || jj >= nd) continue;
          sum += counts[face * nd * nd + jj * nd + ii];
          area += cubeCellSolidAngle(ii, jj, nd) * SR_TO_DEG2;
        }
      dens[face * nd * nd + j * nd + i] = sum / area;
    }

const buf = encodeDeepStars(stars, { grid: DEEP_GRID, densityGrid: nd, density: dens, margin: DEEP_MARGIN });
const out = 'public/data/stars-tycho2-deep.bin';
writeFileSync(out, new Uint8Array(buf));
const total10 = counts.reduce((a, b) => a + b, 0);
let dmin = Infinity;
let dmax = 0;
for (const d of dens) {
  dmin = Math.min(dmin, d);
  dmax = Math.max(dmax, d);
}
console.log(`lines ${lines}, skipped ${skipped}, deep stars ${stars.length}, bytes ${buf.byteLength}`);
console.log(`10–11 mag: ${total10} stars, mean ${(total10 / 41253).toFixed(2)} /deg², cell density ${dmin.toFixed(2)}–${dmax.toFixed(2)} /deg²/mag`);
