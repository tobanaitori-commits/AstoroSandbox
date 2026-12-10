/**
 * 地表に立つ地点（ADR 0033）：緯度・経度 [deg]（天体の自転に固定、経度は東が正）と地表からの高度 [m]。
 * 岩石惑星（衛星も含む）の地表に立つときに使う。書かなければ北緯 35°・経度 0・高さ 50 m（ADR 0027 V4 の固定の地点）。
 */
export interface StandSite {
  latDeg: number;
  lonDeg: number;
  altitudeM: number;
  /** 地上の風景（ADR 0034）。書かなければ平原 */
  landscape?: Landscape;
}

/**
 * 地上の風景（ADR 0034）：平原（なだらかな丘）・海（水平線と海面の反射）・山頂（眼下の山並み）・町（建物の並びと光害）。
 * 番号はシェーダーの uLandscape
 */
export const LANDSCAPES = ['plain', 'sea', 'mountain', 'town'] as const;
export type Landscape = (typeof LANDSCAPES)[number];

export function landscapeIndex(l: Landscape | undefined): number {
  return l ? LANDSCAPES.indexOf(l) : 0;
}

/** 山頂を選んだときの高度の下限 [m]（眼下に山並みが見える高さ。富士山 3,776 m・森林限界の上） */
export const MOUNTAIN_MIN_ALT_M = 3000;

/** 風景を替える。山頂はそれより低い高度を MOUNTAIN_MIN_ALT_M に上げる。平原は書かない */
export function withLandscape(s: StandSite, l: Landscape): StandSite {
  const { landscape: _old, ...rest } = s;
  if (l === 'plain') return rest;
  const altitudeM = l === 'mountain' ? Math.max(s.altitudeM, MOUNTAIN_MIN_ALT_M) : s.altitudeM;
  return { ...rest, altitudeM, landscape: l };
}

const isLandscape = (x: unknown): x is Landscape => typeof x === 'string' && (LANDSCAPES as readonly string[]).includes(x);

/**
 * 高度の範囲：10 m（float32 の位置の分解能は地球の半径 × 1.2e−7 ≈ 0.8 m なので、その十分上）〜 30 km（成層圏の気球。
 * それより上は地表の空のシェーダーの大気の扱い（観測者が大気の中）を外れるので、宇宙からの視点を使う）
 */
export const STAND_SITE_RANGES = {
  latDeg: [-90, 90],
  lonDeg: [-180, 180],
  altitudeM: [10, 30000],
} as const;

export const DEFAULT_STAND_SITE: StandSite = { latDeg: 35, lonDeg: 0, altitudeM: 50 };

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function clampStandSite(s: StandSite): StandSite {
  const [la0, la1] = STAND_SITE_RANGES.latDeg;
  const [h0, h1] = STAND_SITE_RANGES.altitudeM;
  // 経度は (−180, 180] に回す
  let lon = s.lonDeg;
  if (lon > 180 || lon < -180) {
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    if (lon === -180 && s.lonDeg > 0) lon = 180;
  }
  return {
    latDeg: Math.max(la0, Math.min(la1, s.latDeg)),
    lonDeg: lon,
    altitudeM: Math.max(h0, Math.min(h1, s.altitudeM)),
    ...(s.landscape && s.landscape !== 'plain' ? { landscape: s.landscape } : {}),
  };
}

export function parseStandSite(raw: unknown): StandSite | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  return clampStandSite({
    latDeg: finite(r.latDeg) ? r.latDeg : DEFAULT_STAND_SITE.latDeg,
    lonDeg: finite(r.lonDeg) ? r.lonDeg : DEFAULT_STAND_SITE.lonDeg,
    altitudeM: finite(r.altitudeM) ? r.altitudeM : DEFAULT_STAND_SITE.altitudeM,
    ...(isLandscape(r.landscape) ? { landscape: r.landscape } : {}),
  });
}
