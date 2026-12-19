/**
 * 地表に立つ地点（ADR 0033）：緯度・経度 [deg]（天体の自転に固定、経度は東が正）と地表からの高度 [m]。
 * 岩石惑星（衛星も含む）の地表に立つときに使う。書かなければ北緯 35°・経度 0・高さ 50 m（ADR 0027 V4 の固定の地点）。
 */
export interface StandSite {
  latDeg: number;
  lonDeg: number;
  altitudeM: number;
  /** 地上の風景（ADR 0034・0068）。書かなければ水平線 */
  landscape?: Landscape;
}

/**
 * 地上の風景（ADR 0034、ADR 0068 で再編）：地平線（遮るもののない平らな陸地）・水平線（360° の大海原）・
 * 高原と湖畔（3D 山並みと湖面の映り込み）・森林（3D 針葉樹林と開けた草地）・都市（3D ビル群・窓明かり・電波塔）。
 * 高地天文台（番号 4）は削った（ADR 0097：風景ごとのシェーダーのコンパイルを減らす）。シェーダーの番号は LANDSCAPE_SHADER_INDEX で固定
 */
export const LANDSCAPES = ['horizon', 'ocean', 'lake', 'forest', 'city'] as const;
export type Landscape = (typeof LANDSCAPES)[number];

const LANDSCAPE_SHADER_INDEX: Record<Landscape, number> = {
  horizon: 0,
  lake: 1,
  forest: 2,
  city: 3,
  ocean: 5,
};

export function landscapeIndex(l: Landscape | undefined): number {
  return l ? LANDSCAPE_SHADER_INDEX[l] : 0;
}

/** 風景を替える（高度は変えない）。水平線は書かない */
export function withLandscape(s: StandSite, l: Landscape): StandSite {
  const { landscape: _old, ...rest } = s;
  if (l === 'horizon') return rest;
  return { ...rest, landscape: l };
}

/** 古い風景の名前（ADR 0034）の読み替え：平原→地平線（書かない）・海→水平線・山頂→高原と湖畔・町→都市・高地天文台→地平線（ADR 0097） */
const LEGACY_LANDSCAPE: Record<string, Landscape> = { plain: 'horizon', sea: 'ocean', mountain: 'lake', town: 'city', observatory: 'horizon' };

function readLandscape(x: unknown): Landscape | undefined {
  if (typeof x !== 'string') return undefined;
  if ((LANDSCAPES as readonly string[]).includes(x)) return x as Landscape;
  return LEGACY_LANDSCAPE[x];
}

/**
 * 高度の範囲：10 m（float32 の位置の分解能は地球の半径 × 1.2e−7 ≈ 0.8 m なので、その十分上）〜 300 km（国際宇宙ステーションの少し下。
 * ユーザーの要望 2026-12-19、ADR 0091）。大気の上端（約 100 km）より上では、空の散乱を視線が大気に入る所から積分する。
 * 上限で宇宙の視点へ自動で切り替えることはしない（宇宙へは「宇宙」のボタンで）
 */
export const STAND_SITE_RANGES = {
  latDeg: [-90, 90],
  lonDeg: [-180, 180],
  altitudeM: [10, 300000],
} as const;

export const DEFAULT_STAND_SITE: StandSite = { latDeg: 35, lonDeg: 0, altitudeM: 50 };

/**
 * 都市の風景ではビルの屋上に立つ（ユーザーの指摘 2026-12-19「手前に違和感、ビルの屋上みたいに」、ADR 0099）：屋上の高さ [m] と、
 * その上の目の高さ [m]。シェーダーの CITY_ROOF（rockyShaders.ts）はこの値から作る
 */
export const CITY_ROOF_M = 90;
export const CITY_EYE_ABOVE_ROOF_M = 1.7;

/** 風景ごとの目の高さ [m]：都市は屋上の上より下にならない。ほかは高度のまま */
export function landscapeEyeAltitudeM(altitudeM: number, landscape: Landscape | undefined): number {
  return landscape === 'city' ? Math.max(altitudeM, CITY_ROOF_M + CITY_EYE_ABOVE_ROOF_M) : altitudeM;
}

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
    ...(s.landscape && s.landscape !== 'horizon' ? { landscape: s.landscape } : {}),
  };
}

export function parseStandSite(raw: unknown): StandSite | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  return clampStandSite({
    latDeg: finite(r.latDeg) ? r.latDeg : DEFAULT_STAND_SITE.latDeg,
    lonDeg: finite(r.lonDeg) ? r.lonDeg : DEFAULT_STAND_SITE.lonDeg,
    altitudeM: finite(r.altitudeM) ? r.altitudeM : DEFAULT_STAND_SITE.altitudeM,
    ...(readLandscape(r.landscape) ? { landscape: readLandscape(r.landscape) } : {}),
  });
}
