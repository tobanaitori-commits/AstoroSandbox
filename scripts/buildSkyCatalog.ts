/**
 * 実在の星表・深宇宙天体の表示用データを作る（ADR 0028）。
 *   npx tsx scripts/buildSkyCatalog.ts <hygdata_v41.csv> <dso.csv>
 * 入力：HYG データベース（https://codeberg.org/astronexus/hyg、星 v4.1 は CC BY-SA 4.0、dso.csv は CC BY-SA 2.5）。
 * 出力：public/data/stars-hyg41.bin（src/physics/starCatalog.ts の 2 進の形式、等級の昇順）・public/data/dso-hyg.json。
 * 出力は入力と同じ CC BY-SA で配布する（public/data/LICENSE-HYG.txt）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { encodeStarCatalog, raDecToVec, type CatalogDso, type CatalogStar, type DsoKind } from '../src/physics/starCatalog';

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const split = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0]);
  return lines.slice(1).map((l) => {
    const v = split(l);
    const r: Record<string, string> = {};
    head.forEach((h, i) => (r[h] = v[i] ?? ''));
    return r;
  });
}

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
};

const [hygPath, dsoPath] = process.argv.slice(2);
if (!hygPath || !dsoPath) throw new Error('usage: buildSkyCatalog.ts <hygdata_v41.csv> <dso.csv>');

// 星：太陽（id 0）を除く。B−V がなければ 0.65（太陽と同じ）
const stars: CatalogStar[] = [];
for (const r of parseCsv(readFileSync(hygPath, 'utf8'))) {
  if (r.id === '0') continue;
  const ra = num(r.rarad);
  const dec = num(r.decrad);
  const mag = num(r.mag);
  if (ra === null || dec === null || mag === null) continue;
  stars.push({ dir: raDecToVec(ra, dec), mag, bv: num(r.ci) ?? 0.65 });
}
stars.sort((a, b) => a.mag - b.mag);
writeFileSync('public/data/stars-hyg41.bin', new Uint8Array(encodeStarCatalog(stars)));

// 深宇宙天体：散開星団は星表の星で見えるので除く。暗黒星雲も除く
const KIND: Record<string, DsoKind> = { Gxy: 'galaxy', GxyCld: 'galaxy', GC: 'globular', PN: 'planetary', Neb: 'emission', 'OC+Neb': 'emission', HIIRgn: 'emission', SNR: 'snr' };
const dsos: CatalogDso[] = [];
for (const r of parseCsv(readFileSync(dsoPath, 'utf8'))) {
  const kind = KIND[r.type];
  if (!kind || r.dupid) continue;
  const maj = num(r.r1);
  if (maj === null || maj <= 0) continue;
  const min = num(r.r2) ?? maj;
  const messier = r.cat1 === 'M' || r.cat2 === 'M';
  let mag = num(r.mag) ?? num(r.display_mag);
  if (kind === 'galaxy' || kind === 'globular') {
    if (mag === null || (mag > 10.5 && !messier)) continue;
  } else if (kind === 'planetary') {
    if (mag === null || (mag > 12 && !messier)) continue;
  } else {
    if (maj < 3 && !messier) continue;
    // 等級のない大きな星雲は平均の面輝度 22 mag/″² とみなす [APPROXIMATION]
    if (mag === null) mag = 22 - 2.5 * Math.log10((Math.PI / 4) * maj * min * 3600);
  }
  const name = r.name || (messier ? `M ${r.cat1 === 'M' ? r.id1 : r.id2}` : `${r.cat1} ${r.id1}`);
  dsos.push({ ra: Number(r.ra) * 15, dec: Number(r.dec), kind, mag: Math.round(mag * 100) / 100, maj, min, pa: num(r.angle) ?? 0, name });
}
writeFileSync('public/data/dso-hyg.json', JSON.stringify(dsos));
console.log(`stars ${stars.length}, dso ${dsos.length}`);
