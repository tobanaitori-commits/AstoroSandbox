/**
 * 星座線（ADR 0084）。
 *   npx tsx scripts/buildConstellationLines.ts <constellations.lines.json>
 * 入力は d3-celestial（Olaf Frohn、BSD 3 条項、public/data/LICENSE-CONSTELLATION-LINES.txt）の data/constellations.lines.json：
 * GeoJSON の MultiLineString、座標は [赤経 deg（−180〜180）, 赤緯 deg]（J2000）。IAU の 88 星座。
 * 出力：src/data/constellationLines.json（[略号, [[x, y, z, x, y, z, …] 折れ線ごと]]）。向きは J2000 赤道座標の単位ベクトル
 * （src/data/constellations.json と同じ）。小数 5 桁（約 2″）。
 * d3-celestial の頂点は星表（HYG）の星の位置と 0.01° 以内で一致する（確かめ済み、2026-12-15）。読み込む側で正規化する。
 */
import { readFileSync, writeFileSync } from 'node:fs';
const [path] = process.argv.slice(2);
if (!path) throw new Error('usage: buildConstellationLines.ts <constellations.lines.json>');
const src = JSON.parse(readFileSync(path, 'utf8')) as {
  features: { id: string; geometry: { type: string; coordinates: [number, number][][] } }[];
};
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const out = src.features.map((f) => {
  if (f.geometry.type !== 'MultiLineString') throw new Error(`unexpected geometry ${f.geometry.type} in ${f.id}`);
  const lines = f.geometry.coordinates.map((line) =>
    line.flatMap(([raDeg, decDeg]) => {
      const ra = (raDeg * Math.PI) / 180;
      const dec = (decDeg * Math.PI) / 180;
      return [r5(Math.cos(dec) * Math.cos(ra)), r5(Math.cos(dec) * Math.sin(ra)), r5(Math.sin(dec))];
    }),
  );
  return [f.id, lines];
});
writeFileSync('src/data/constellationLines.json', JSON.stringify(out));
console.log(`${out.length} constellations`);
