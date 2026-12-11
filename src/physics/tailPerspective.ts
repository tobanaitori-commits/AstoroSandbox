/**
 * 彗星の尾の見かけ（遠近法、ADR 0044 §6、6D-5）。three.js 非依存。長さの単位はそろっていれば何でもよい。
 *
 * 尾はほぼ反太陽方向へまっすぐ伸びる線分（頭 H から向き u に長さ L）。観測者 O から見ると：
 * - 見かけの長さ = 頭の向き (H − O) と先の向き (H + L u − O) のなす角
 * - 尾を延ばした先の消失点 = u の向き。u が反太陽方向なら消失点は反太陽点で、地球の近くを通る長い尾は
 *   空を横切って反太陽点へ収束して見える（平行な線の遠近法。反薄明光線と同じ）
 */
export type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const angleDeg = (a: V3, b: V3) => {
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]));
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
};

export interface TailView {
  /** 尾の見かけの長さ [deg] */
  lengthDeg: number;
  /** 尾の先から反太陽点まで [deg] */
  tipToAntisolarDeg: number;
  /** 尾の消失点（向き u）から反太陽点まで [deg]（u が反太陽方向なら 0 に近い） */
  vanishingToAntisolarDeg: number;
  /** 頭の離角（太陽からの角）[deg] */
  elongationDeg: number;
}

export function tailView(observer: V3, head: V3, dir: V3, length: number, sun: V3): TailView {
  const n = Math.hypot(dir[0], dir[1], dir[2]);
  const u: V3 = [dir[0] / n, dir[1] / n, dir[2] / n];
  const h = sub(head, observer);
  const tip = sub([head[0] + length * u[0], head[1] + length * u[1], head[2] + length * u[2]], observer);
  const anti = sub(observer, sun);
  return {
    lengthDeg: angleDeg(h, tip),
    tipToAntisolarDeg: angleDeg(tip, anti),
    vanishingToAntisolarDeg: angleDeg(u, anti),
    elongationDeg: angleDeg(h, sub(sun, observer)),
  };
}
