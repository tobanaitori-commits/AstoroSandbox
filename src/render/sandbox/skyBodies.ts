import type { PlanetRegime } from '../../physics/planetClimate';
import type { CloseKind, PlanetMap } from './closeRouting';

/**
 * 地表から見上げる空の近い天体（ADR 0036）：月から見た地球、地球から見た月、衛星から見た親の惑星などを、
 * 全天のキューブマップ（0.18°/画素）ではなく画素ごとに円盤として描く。three.js 非依存。
 *
 * 選び方：見かけの半径 β = asin(R / d) が SKY_BODY_MIN_RAD（0.057°）以上の天体を大きい順に最大 SKY_BODY_MAX 個。
 * 見え方：地球型は NASA Blue Marble の画像（雲・大気の縁の青は演出 [ILLUSTRATIVE]）、月は USGS の月の地図（ADR 0041）、大気のない天体は月と同じ
 *         Lommel–Seeliger の反射、ほかはランベルト反射。アルベドは気候の区分の目安 [APPROXIMATION]。
 * 照らす光：ランベルト球の照度 E/E☉ = (2/3) a Φ(α) sin²β、Φ(α) = (sin α + (π − α) cos α) / π [ESTABLISHED]。
 */
export const SKY_BODY_MAX = 4;
export const SKY_BODY_MIN_RAD = 1e-3;

export interface SkyBodyCandidate {
  id: number;
  /** 中心の位置（観測する天体の中心から、R☉） */
  pos: [number, number, number];
  radius: number;
}

/**
 * 円盤に描く見かけの半径の下限 [rad]：ふだんは SKY_BODY_MIN_RAD、望遠鏡で画素が小さいときは画素の 1.5 倍（ADR 0050）。
 * pixelAngle：1 画素の角 [rad]
 */
export function skyBodyMinRad(pixelAngle: number): number {
  return Math.min(SKY_BODY_MIN_RAD, 1.5 * pixelAngle);
}

export function selectSkyBodies<T extends SkyBodyCandidate>(
  observer: readonly number[],
  list: readonly T[],
  exclude: ReadonlySet<number>,
  minRad: number = SKY_BODY_MIN_RAD,
  /** 視野（カメラの向き・半角 [rad]）。この中に見える天体を大きさより先に選ぶ（望遠鏡で向けた惑星が 5 番目で落ちないように、ADR 0050） */
  view?: { dir: readonly number[]; halfAngle: number },
): (T & { beta: number })[] {
  const out: (T & { beta: number })[] = [];
  for (const b of list) {
    if (exclude.has(b.id) || !(b.radius > 0)) continue;
    const d = Math.hypot(b.pos[0] - observer[0], b.pos[1] - observer[1], b.pos[2] - observer[2]);
    if (!(d > b.radius)) continue;
    const beta = Math.asin(Math.min(1, b.radius / d));
    if (beta >= minRad) out.push({ ...b, beta });
  }
  const inView = (b: T & { beta: number }): boolean => {
    if (!view) return false;
    const d = [b.pos[0] - observer[0], b.pos[1] - observer[1], b.pos[2] - observer[2]];
    const n = Math.hypot(d[0], d[1], d[2]) * Math.hypot(view.dir[0], view.dir[1], view.dir[2]);
    const c = (d[0] * view.dir[0] + d[1] * view.dir[1] + d[2] * view.dir[2]) / n;
    return Math.acos(Math.max(-1, Math.min(1, c))) <= view.halfAngle + b.beta;
  };
  out.sort((a, b) => Number(inView(b)) - Number(inView(a)) || b.beta - a.beta);
  return out.slice(0, SKY_BODY_MAX);
}

export type SkyBodyMode = 'earth' | 'moon' | 'lunar' | 'lambert' | PlanetMap;

/** 見え方：反射の形と、輝度 1 あたりの色を掛けたアルベド（線形） */
export function skyBodyLook(
  view: CloseKind | null,
  regime: PlanetRegime | null,
  earth: boolean,
  moon = false,
  map: PlanetMap | null = null,
): { mode: SkyBodyMode; albedo: [number, number, number] } {
  if (earth) return { mode: 'earth', albedo: [0.3, 0.3, 0.3] };
  // 地図のある惑星（ADR 0050）。アルベドは照らす光・点の等級に使う平均の値（幾何アルベドの目安：火星 0.17、木星 0.54、土星 0.50）[APPROXIMATION]
  if (map === 'mars') return { mode: 'mars', albedo: [0.25, 0.15, 0.1] };
  if (map === 'jupiter') return { mode: 'jupiter', albedo: [0.58, 0.54, 0.47] };
  if (map === 'saturn') return { mode: 'saturn', albedo: [0.58, 0.5, 0.38] };
  // 月の地図（ADR 0041）。アルベドは照らす光の計算に使う平均の値
  if (moon) return { mode: 'moon', albedo: [0.124, 0.12, 0.113] };
  if (view === 'gas_giant') return { mode: 'lambert', albedo: [0.55, 0.5, 0.42] };
  switch (regime) {
    case 'airless':
      return { mode: 'lunar', albedo: [0.124, 0.12, 0.113] };
    case 'thin':
      return { mode: 'lambert', albedo: [0.3, 0.17, 0.09] };
    case 'runaway':
      return { mode: 'lambert', albedo: [0.8, 0.74, 0.58] };
    case 'icy':
      return { mode: 'lambert', albedo: [0.7, 0.75, 0.8] };
    case 'temperate':
      return { mode: 'lambert', albedo: [0.3, 0.33, 0.38] };
    default:
      return { mode: 'lambert', albedo: [0.3, 0.3, 0.3] };
  }
}

/** ランベルト球（アルベド a、見かけの半径の正弦 sinBeta、位相角 alpha）が照らす照度（恒星に垂直な照度に対する比） */
export function skyBodyIrradiance(a: number, sinBeta: number, alpha: number): number {
  const phi = (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
  return (2 / 3) * a * Math.max(phi, 0) * sinBeta * sinBeta;
}
