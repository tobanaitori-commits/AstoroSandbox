/**
 * 光球に立つ緯度（日面緯度 [deg]、自転軸に対する）ごとの活動の現れ方（ADR 0083）。
 * 返す値はすべて 0〜1 の重み（スピキュールだけ高さの倍率）。描画（sunScene）は X 線のコロナホールの暗さとスピキュールの高さに、
 * 画面は帯の名前に使う。黒点とプロミネンスそのものは同じ帯の緯度で太陽の表面に置いた目録（sunLayout.buildSurfaceCatalog）。
 *
 * 出典：
 *   - 黒点・活動領域は緯度 ±5〜35°（周期の初めは 30° 前後、終わりは 10° 前後へ下がるバタフライ図）。
 *     Hathaway, D. H. 2015, Living Rev. Sol. Phys. 12, 4（§4.6, Fig. 12–13）。
 *   - 極冠フィラメント（polar crown filaments）は緯度 50〜70° に帯状に並ぶ静穏型プロミネンス。
 *     Cliver, E. W. et al. 2014, Space Sci. Rev. 186, 169；Xu, Y. et al. 2018, ApJ 862, 117。
 *   - 極のコロナホールは活動の極小期に緯度 60° 前後より高い所を覆う。Harvey, K. L. & Recely, F. 2002, Sol. Phys. 211, 31。
 *   - コロナホールのスピキュールは静穏領域より長い。Pereira, T. M. D. et al. 2012, ApJ 759, 18
 *     （type II の長さ：コロナホール約 7,000 km、静穏領域約 4,000 km 前後）。倍率 1.4 は控えめに丸めた値。
 *
 * 活動周期の位相は持たない。周期の中ごろの典型（活動帯 15° 前後、極冠フィラメントあり、極にコロナホール）を
 * 1 枚に重ねた近似 [APPROXIMATION]。周期の位相で帯を動かすのは今後（ADR 0083 §今後）。
 */

/** 帯の境界 [deg]（|緯度|）。[立ち上がり始め, 1 になる所] */
export const SOLAR_ZONE_BOUNDS = {
  /** 活動帯の低緯度側（赤道のすぐそばには黒点がほとんど出ない） */
  activeLow: [3, 9] as const,
  /** 活動帯の高緯度側 [1 から下がり始め, 0 になる所] */
  activeHigh: [28, 38] as const,
  /** 極冠フィラメントの中心と半幅 */
  crownCenter: 60,
  crownHalfWidth: 12,
  /** 極のコロナホール */
  hole: [62, 74] as const,
} as const;

/** コロナホールの中のスピキュールの高さの倍率（Pereira et al. 2012 を丸めた値） */
export const HOLE_SPICULE_HEIGHT = 1.4;

export interface SolarSurfaceZone {
  /** 黒点・活動領域（プラージュ・活動領域のループ）の強さ */
  active: number;
  /** 極冠フィラメントの強さ */
  polarCrown: number;
  /** 極のコロナホールの強さ */
  polarHole: number;
  /** 静穏型プロミネンスの強さ（コロナホールの中では開いた磁場で支えられず消える） */
  quiescent: number;
  /** スピキュールの高さの倍率 */
  spiculeHeight: number;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function solarSurfaceZone(latDeg: number): SolarSurfaceZone {
  if (!Number.isFinite(latDeg)) return { active: 0, polarCrown: 0, polarHole: 0, quiescent: 1, spiculeHeight: 1 };
  const a = Math.min(90, Math.abs(latDeg));
  const b = SOLAR_ZONE_BOUNDS;
  const active = smoothstep(b.activeLow[0], b.activeLow[1], a) * (1 - smoothstep(b.activeHigh[0], b.activeHigh[1], a));
  const dc = Math.abs(a - b.crownCenter) / b.crownHalfWidth;
  const polarCrown = dc >= 1 ? 0 : 1 - smoothstep(0, 1, dc);
  const polarHole = smoothstep(b.hole[0], b.hole[1], a);
  return {
    active,
    polarCrown,
    polarHole,
    quiescent: 1 - polarHole,
    spiculeHeight: 1 + (HOLE_SPICULE_HEIGHT - 1) * polarHole,
  };
}

export type SolarZoneKey = 'equator' | 'active' | 'quiet' | 'crown' | 'hole';

/** 画面に出す帯の名前：いちばん強く効いている帯（どれも 0.5 未満なら赤道のそば／静穏） */
export function solarZoneKey(latDeg: number): SolarZoneKey {
  const z = solarSurfaceZone(latDeg);
  if (z.polarHole >= 0.5) return 'hole';
  if (z.polarCrown >= 0.5) return 'crown';
  if (z.active >= 0.5) return 'active';
  return Math.abs(latDeg) < SOLAR_ZONE_BOUNDS.activeLow[1] ? 'equator' : 'quiet';
}

/** 帯へ移るボタンの緯度 [deg]（北半球） */
export const SOLAR_ZONE_JUMPS: readonly { key: SolarZoneKey; latDeg: number }[] = [
  { key: 'equator', latDeg: 0 },
  { key: 'active', latDeg: 15 },
  { key: 'crown', latDeg: 55 },
  { key: 'hole', latDeg: 85 },
];
