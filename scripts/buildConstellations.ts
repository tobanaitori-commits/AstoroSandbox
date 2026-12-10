/**
 * 星座の名前を置く位置（ADR 0033）。
 *   npx tsx scripts/buildConstellations.ts <hygdata_v41.csv>
 * HYG データベース（CC BY-SA 4.0、public/data/LICENSE-HYG.txt）の星座の欄（con）から、星座ごとに V ≤ 5 の星（なければ V ≤ 6.5）の向き（J2000 赤道座標の単位ベクトル）を
 * 明るさの平方根で重みづけて平均し、正規化した向きを名前の位置にする（星座の形の中心の目安）[APPROXIMATION]。
 * 出力：src/data/constellations.json（[略号, x, y, z]、HYG と同じ CC BY-SA で配布）。名前は i18n の constellations.{略号}。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [path] = process.argv.slice(2);
if (!path) throw new Error('usage: buildConstellations.ts <hygdata_v41.csv>');
const lines = readFileSync(path, 'utf8').split(/\r?\n/);
const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
const col = (n: string) => head.indexOf(n);
const iRa = col('rarad');
const iDec = col('decrad');
const iMag = col('mag');
const iCon = col('con');
const acc = new Map<string, [number, number, number, number]>();
// V ≤ 5 の星がない星座（テーブルさん座）は V ≤ 6.5 の星で
const faint = new Map<string, [number, number, number, number]>();
for (const l of lines.slice(1)) {
  if (!l) continue;
  // この CSV の欄には「,」を含む引用がないので単純に分ける
  const v = l.split(',').map((x) => x.replace(/"/g, ''));
  const con = v[iCon];
  const mag = Number(v[iMag]);
  if (!con || !(mag <= 6.5)) continue;
  const m = mag <= 5 ? acc : faint;
  const ra = Number(v[iRa]);
  const dec = Number(v[iDec]);
  const w = Math.pow(10, -0.2 * mag);
  const a = m.get(con) ?? [0, 0, 0, 0];
  a[0] += w * Math.cos(dec) * Math.cos(ra);
  a[1] += w * Math.cos(dec) * Math.sin(ra);
  a[2] += w * Math.sin(dec);
  a[3] += 1;
  m.set(con, a);
}
for (const [con, a] of faint) if (!acc.has(con)) acc.set(con, a);
const out = [...acc.entries()]
  .sort((p, q) => p[0].localeCompare(q[0]))
  .map(([con, a]) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return [con, +(a[0] / l).toFixed(5), +(a[1] / l).toFixed(5), +(a[2] / l).toFixed(5)];
  });
writeFileSync('src/data/constellations.json', `${JSON.stringify(out)}\n`);
console.log(`${out.length} constellations`);
