/**
 * 衛星ごとの見た目（ADR 0058）。three.js 非依存。
 *
 * 太陽系の衛星（ガリレオ衛星と、groups.satellites の 18 個）を質量と半径（±5 %）で見分け、
 * 近くで見たときの地表の色・模様と、遠くで点や小さい円盤に見えるときの幾何アルベドを決める。
 * 前は、どの衛星も「大気なし（月の灰色の海と高地）」か「薄い大気（火星の赤茶色）」で描いていた。
 *
 * 出典・信頼度：
 *   - 幾何アルベド p（V）：JPL Solar System Dynamics「Planetary Satellite Physical Parameters」[ESTABLISHED]。
 *     ガリレオ衛星は NSSDCA の衝の等級から（ADR 0051、前の KNOWN_MOON_LOOK と同じ値）。
 *   - 色・明るい地形と暗い地形の割合：ボイジャー・ガリレオ・カッシーニ・ニューホライズンズの合成カラーの目安 [APPROXIMATION]。
 *   - 模様（筋・二色の半球・極冠・火山の点）の形と置き場所は作ったもの [ILLUSTRATIVE]。
 *     イアペトゥスの暗い半球は公転の進む側（体固定の +x の向きとした）、トリトンの極冠は南、カロンの赤い極冠は北。
 *   - 区分：ガリレオ衛星・トリトンなどは脱出速度の式（planetClimate の宇宙の海岸線）では「薄い大気」になるが、
 *     実際の大気は 1 Pa 程度以下（トリトン 1.4 Pa、ガニメデ・カリストは 10⁻⁶ Pa 程度）なので大気なしにする。
 *     タイタンだけは厚い大気（1.5 bar）で、もやの橙色の球に見える [APPROXIMATION：大気は火星型の薄い大気の描画のまま]。
 *
 * アルベドの単位：岩石のシェーダーの大気なしの反射（ロンメル–ゼーリガー × 衝効果、満ちた円盤の平均が アルベド × 2/1.1）に
 * 掛ける値。円盤の平均の明るさが幾何アルベド p になるように、平均のアルベドは p × 1.1/2 にそろえる。
 */
import type { PlanetRegime } from '../../physics/planetClimate';

export type Rgb = readonly [number, number, number];

export type MoonId =
  | 'io'
  | 'europa'
  | 'ganymede'
  | 'callisto'
  | 'phobos'
  | 'deimos'
  | 'mimas'
  | 'enceladus'
  | 'tethys'
  | 'dione'
  | 'rhea'
  | 'titan'
  | 'hyperion'
  | 'iapetus'
  | 'phoebe'
  | 'miranda'
  | 'ariel'
  | 'umbriel'
  | 'titania'
  | 'oberon'
  | 'triton'
  | 'charon';

/** 地表の見た目のつまみ（シェーダーの uLook* に渡す） */
export interface MoonLook {
  /** 明るい地形のアルベド（線形） */
  bright: Rgb;
  /** 暗い地形のアルベド（線形） */
  dark: Rgb;
  /** 暗い地形の割合（0〜1） */
  darkFrac: number;
  /** クレーターの起伏の強さ（0 なめらか〜1 月なみ） */
  craters: number;
  /** 新しいクレーターと光条の明るさ */
  rays: number;
  /** 筋（エウロパの割れ目・ガニメデの溝・エンケラドゥスの虎の縞・峡谷）の強さと色 */
  lineae: number;
  lineaeColor: Rgb;
  /** 火山の黒い点（イオ） */
  volcanic: number;
  /** 公転の進む側の半球を暗くする（イアペトゥス） */
  twoTone: number;
  /** 極冠：0 なし・1 北・−1 南・2 両方。色 */
  cap: 0 | 1 | -1 | 2;
  capColor: Rgb;
  /** もやの球（タイタン）：1 なら地形を出さず、なめらかな色 */
  haze: number;
}

export interface MoonEntry {
  id: MoonId;
  /** 質量（地球 = 1） */
  earthMasses: number;
  radiusKm: number;
  /** 幾何アルベド（V） */
  p: number;
  /** 気候の区分を置きかえる（大気の有無） */
  regime: PlanetRegime;
  look: MoonLook;
}

/** GM [km³/s²] → 質量（地球 = 1）。地球の GM は 398600.4418 km³/s²（IERS） */
const em = (gm: number) => gm / 398600.4418;

const NONE: Rgb = [0, 0, 0];
const base = (o: Partial<MoonLook> & Pick<MoonLook, 'bright' | 'dark' | 'darkFrac' | 'craters'>): MoonLook => ({
  rays: 0,
  lineae: 0,
  lineaeColor: NONE,
  volcanic: 0,
  twoTone: 0,
  cap: 0,
  capColor: NONE,
  haze: 0,
  ...o,
});

export const MOONS: readonly MoonEntry[] = [
  // ガリレオ衛星（質量・半径は NSSDCA、ADR 0051 と同じ）
  {
    id: 'io',
    earthMasses: 0.014956,
    radiusKm: 1821.5,
    p: 0.63,
    regime: 'airless',
    // 硫黄の黄色い平原、赤橙の堆積（ペレのまわりなど）、黒い火口と溶岩
    look: base({ bright: [0.42, 0.36, 0.15], dark: [0.3, 0.15, 0.06], darkFrac: 0.3, craters: 0, volcanic: 0.8 }),
  },
  {
    id: 'europa',
    earthMasses: 0.008037,
    radiusKm: 1560.8,
    p: 0.67,
    regime: 'airless',
    // 白い氷、茶色の割れ目（リネア）と混沌地形
    look: base({ bright: [0.41, 0.39, 0.35], dark: [0.27, 0.2, 0.13], darkFrac: 0.22, craters: 0.05, lineae: 0.85, lineaeColor: [0.2, 0.12, 0.06] }),
  },
  {
    id: 'ganymede',
    earthMasses: 0.024813,
    radiusKm: 2631.2,
    p: 0.43,
    regime: 'airless',
    // 暗い古い地域と明るい溝の地域、明るい光条クレーター、極の霜
    look: base({
      bright: [0.32, 0.3, 0.27],
      dark: [0.14, 0.12, 0.1],
      darkFrac: 0.45,
      craters: 0.5,
      rays: 0.6,
      lineae: 0.35,
      lineaeColor: [0.36, 0.35, 0.33],
      cap: 2,
      capColor: [0.42, 0.42, 0.43],
    }),
  },
  {
    id: 'callisto',
    earthMasses: 0.018015,
    radiusKm: 2410.3,
    p: 0.2,
    regime: 'airless',
    // 太陽系でいちばんクレーターの多い暗い地表と、白い新しいクレーター
    look: base({ bright: [0.13, 0.115, 0.095], dark: [0.085, 0.075, 0.062], darkFrac: 0.5, craters: 1, rays: 1 }),
  },
  // 火星の衛星
  { id: 'phobos', earthMasses: em(0.0007087), radiusKm: 11.08, p: 0.071, regime: 'airless', look: base({ bright: [0.044, 0.039, 0.035], dark: [0.031, 0.028, 0.025], darkFrac: 0.3, craters: 1, lineae: 0.3, lineaeColor: [0.028, 0.025, 0.022] }) },
  { id: 'deimos', earthMasses: em(0.0000962), radiusKm: 6.2, p: 0.068, regime: 'airless', look: base({ bright: [0.042, 0.038, 0.034], dark: [0.033, 0.03, 0.027], darkFrac: 0.2, craters: 0.4 }) },
  // 土星の衛星
  { id: 'mimas', earthMasses: em(2.50349), radiusKm: 198.2, p: 0.962, regime: 'airless', look: base({ bright: [0.55, 0.55, 0.55], dark: [0.47, 0.47, 0.48], darkFrac: 0.3, craters: 1, rays: 0.2 }) },
  {
    id: 'enceladus',
    earthMasses: em(7.21037),
    radiusKm: 252.1,
    p: 1.375,
    regime: 'airless',
    // 太陽系でいちばん白い。南極の「虎の縞」は青みの筋
    look: base({ bright: [0.79, 0.79, 0.79], dark: [0.7, 0.72, 0.74], darkFrac: 0.3, craters: 0.3, lineae: 0.5, lineaeColor: [0.5, 0.6, 0.68] }),
  },
  { id: 'tethys', earthMasses: em(41.21353), radiusKm: 531.1, p: 1.229, regime: 'airless', look: base({ bright: [0.7, 0.7, 0.69], dark: [0.6, 0.6, 0.59], darkFrac: 0.3, craters: 0.9 }) },
  {
    id: 'dione',
    earthMasses: em(73.11607),
    radiusKm: 561.4,
    p: 0.998,
    regime: 'airless',
    // 後ろの半球の明るい細い筋（氷の崖）
    look: base({ bright: [0.59, 0.59, 0.58], dark: [0.42, 0.42, 0.42], darkFrac: 0.3, craters: 0.8, lineae: 0.4, lineaeColor: [0.7, 0.7, 0.7] }),
  },
  { id: 'rhea', earthMasses: em(153.94175), radiusKm: 763.5, p: 0.949, regime: 'airless', look: base({ bright: [0.56, 0.55, 0.53], dark: [0.45, 0.44, 0.42], darkFrac: 0.3, craters: 1, rays: 0.4 }) },
  {
    id: 'titan',
    earthMasses: em(8978.1371),
    radiusKm: 2574.76,
    p: 0.22,
    regime: 'thin',
    // 橙色のもやの球。北半球が少し暗い（季節のもやの差）
    look: base({ bright: [0.17, 0.105, 0.04], dark: [0.13, 0.085, 0.035], darkFrac: 0.5, craters: 0, haze: 1 }),
  },
  { id: 'hyperion', earthMasses: em(0.37049), radiusKm: 135, p: 0.3, regime: 'airless', look: base({ bright: [0.19, 0.165, 0.14], dark: [0.1, 0.085, 0.07], darkFrac: 0.3, craters: 1 }) },
  {
    id: 'iapetus',
    earthMasses: em(120.51511),
    radiusKm: 734.3,
    p: 0.6,
    regime: 'airless',
    // 進む側の半球が炭のように暗く（アルベド約 0.05）、後ろの半球が雪のように明るい
    look: base({ bright: [0.36, 0.34, 0.31], dark: [0.035, 0.026, 0.018], darkFrac: 0, craters: 0.9, twoTone: 1 }),
  },
  { id: 'phoebe', earthMasses: em(0.55479), radiusKm: 106.5, p: 0.081, regime: 'airless', look: base({ bright: [0.05, 0.047, 0.044], dark: [0.035, 0.033, 0.031], darkFrac: 0.3, craters: 1 }) },
  // 天王星の衛星（灰色。オベロン・ウンブリエルは暗い）
  {
    id: 'miranda',
    earthMasses: em(4.3),
    radiusKm: 235.8,
    p: 0.32,
    regime: 'airless',
    // つぎはぎの地形（コロナの縞）
    look: base({ bright: [0.22, 0.22, 0.22], dark: [0.13, 0.13, 0.13], darkFrac: 0.35, craters: 0.6, lineae: 0.6, lineaeColor: [0.28, 0.28, 0.28] }),
  },
  { id: 'ariel', earthMasses: em(83.5), radiusKm: 578.9, p: 0.53, regime: 'airless', look: base({ bright: [0.32, 0.32, 0.32], dark: [0.22, 0.22, 0.22], darkFrac: 0.25, craters: 0.6, rays: 0.4, lineae: 0.4, lineaeColor: [0.17, 0.17, 0.17] }) },
  { id: 'umbriel', earthMasses: em(85.1), radiusKm: 584.7, p: 0.26, regime: 'airless', look: base({ bright: [0.15, 0.15, 0.15], dark: [0.12, 0.12, 0.12], darkFrac: 0.3, craters: 1 }) },
  { id: 'titania', earthMasses: em(226.9), radiusKm: 788.9, p: 0.35, regime: 'airless', look: base({ bright: [0.21, 0.2, 0.19], dark: [0.15, 0.145, 0.14], darkFrac: 0.3, craters: 0.8, rays: 0.3, lineae: 0.3, lineaeColor: [0.12, 0.12, 0.12] }) },
  { id: 'oberon', earthMasses: em(205.3), radiusKm: 761.4, p: 0.31, regime: 'airless', look: base({ bright: [0.19, 0.175, 0.16], dark: [0.11, 0.1, 0.09], darkFrac: 0.3, craters: 1, rays: 0.5 }) },
  // 海王星の衛星
  {
    id: 'triton',
    earthMasses: em(1428.49546),
    radiusKm: 1352.6,
    p: 0.719,
    regime: 'airless',
    // 桃色がかった窒素の氷、メロンの皮の地形、南極冠と黒い筋（間欠泉の跡）
    look: base({
      bright: [0.45, 0.41, 0.38],
      dark: [0.3, 0.27, 0.25],
      darkFrac: 0.2,
      craters: 0.05,
      lineae: 0.3,
      lineaeColor: [0.18, 0.16, 0.15],
      cap: -1,
      capColor: [0.52, 0.45, 0.42],
    }),
  },
  // 冥王星の衛星：灰色、北極の赤茶色（モルドール斑）
  {
    id: 'charon',
    earthMasses: em(106.1),
    radiusKm: 606,
    p: 0.41,
    regime: 'airless',
    look: base({ bright: [0.25, 0.245, 0.24], dark: [0.19, 0.185, 0.18], darkFrac: 0.3, craters: 0.5, lineae: 0.3, lineaeColor: [0.15, 0.15, 0.15], cap: 1, capColor: [0.12, 0.07, 0.04] }),
  },
];

/**
 * 質量（地球 = 1）と半径 [km] が ±5 % で合う衛星のうち、いちばん近いもの（なければ null）。
 * アリエルとウンブリエルは質量・半径とも 2 % 以内で並ぶので、最初に合ったものではなく近いほうを選ぶ。
 * 名前は使わない（ユーザーが付け替えられるため）
 */
export function moonByMassRadius(earthMasses: number, radiusKm: number): MoonEntry | null {
  let best: { m: MoonEntry; e: number } | null = null;
  for (const m of MOONS) {
    const em = Math.abs(earthMasses / m.earthMasses - 1);
    const er = Math.abs(radiusKm / m.radiusKm - 1);
    if (em >= 0.05 || er >= 0.05) continue;
    const e = em + er;
    if (!best || e < best.e) best = { m, e };
  }
  return best?.m ?? null;
}

export function moonById(id: MoonId): MoonEntry {
  return MOONS.find((m) => m.id === id)!;
}

/** 地表の平均のアルベド（線形）：暗い地形の割合と二色の半球（半分）を混ぜる */
export function meanLookAlbedo(l: MoonLook): [number, number, number] {
  const k = Math.min(1, l.darkFrac + 0.5 * l.twoTone);
  return [0, 1, 2].map((i) => l.bright[i] * (1 - k) + l.dark[i] * k) as [number, number, number];
}
