import lineData from '../../data/constellationLines.json';

/**
 * 星座線（ADR 0084）。d3-celestial（Olaf Frohn、BSD 3 条項、public/data/LICENSE-CONSTELLATION-LINES.txt）の線を
 * scripts/buildConstellationLines.ts で J2000 赤道座標の単位ベクトルにしたもの。three.js 非依存。
 * 線の形（どの星を結ぶか）は慣習の図で、星座の境界（IAU）とは別 [ESTABLISHED（慣習）]。
 */

export type Vec3 = readonly [number, number, number];

export const CONSTELLATION_LINES_EQ: readonly { abbr: string; lines: Vec3[][] }[] = (lineData as [string, number[][]][]).map(
  ([abbr, lines]) => ({
    abbr,
    lines: lines.map((flat) => {
      const pts: Vec3[] = [];
      // 小数 5 桁に丸めてあるので長さがわずかに 1 からずれる。正規化する
      for (let i = 0; i + 2 < flat.length; i += 3) {
        const r = Math.hypot(flat[i], flat[i + 1], flat[i + 2]) || 1;
        pts.push([flat[i] / r, flat[i + 1] / r, flat[i + 2] / r]);
      }
      return pts;
    }),
  }),
);

/**
 * 単位ベクトル a から b への大円の弧を、隣どうしが maxStepDeg 以下になるように刻む（両端を含む）。
 * 地平線や画面の後ろで線を切るため（画面へは直線で射影されるので、見た目のためには刻まなくてよい）
 */
export function subdivideArc(a: Vec3 | readonly number[], b: Vec3 | readonly number[], maxStepDeg: number): [number, number, number][] {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const om = Math.acos(dot);
  const n = Math.max(1, Math.ceil((om * 180) / Math.PI / maxStepDeg));
  const out: [number, number, number][] = [];
  const s = Math.sin(om);
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    // 球面線形補間（ほぼ同じ向きなら線形）
    const wa = s > 1e-9 ? Math.sin((1 - t) * om) / s : 1 - t;
    const wb = s > 1e-9 ? Math.sin(t * om) / s : t;
    out.push([wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]]);
  }
  return out;
}
