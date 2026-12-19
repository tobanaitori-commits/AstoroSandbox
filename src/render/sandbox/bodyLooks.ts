/**
 * 宇宙から見る天体の見た目（ADR 0063、ユーザーの要望 2026-12-12）：「見やすく」で大きく描くときにも、その天体らしい模様・形で描く。
 * three.js 非依存（シェーダーは sandboxShaders.ts の bodyFragment・planetRingFragment・probeFragment）。
 *
 * - 惑星：近接描画・地上の空と同じ材料（火星・木星の地図、土星の縞と環、天王星・海王星の模様、地球と月の画像、衛星の見た目の表）
 * - 準惑星・小惑星：探査機・望遠鏡の観測の色（幾何アルベドと色の比）と、三軸の形（半径の比）[APPROXIMATION]。模様は作ったもの [ILLUSTRATIVE]
 * - 探査機・人工衛星：形の種類ごとの絵（画面に向けた小さな図）[ILLUSTRATIVE]
 *
 * 出典（形・アルベド）：JPL Small-Body Database の直径・アルベド、各探査機の形状モデル
 * （ケレス・ベスタ：Dawn、エロス：NEAR、イトカワ：はやぶさ、リュウグウ：はやぶさ2、ベンヌ：OSIRIS-REx、ルテティア：Rosetta、
 * イダ・ガスプラ：Galileo、マチルド：NEAR、アロコス：New Horizons、ディディモス：DART、冥王星：New Horizons）、
 * ハウメアは Ortiz et al. (2017, Nature 550, 219) の 1161 × 852 × 513 km、プシケは Shepard et al. (2021) の 278 × 238 × 171 km。
 */
import type { MoonLook, Rgb } from './moonLooks';
import type { SkyBodyMode } from './skyBodies';

/** シェーダーの見え方の番号（bodyFragment の uLookMode） */
export const BODY_LOOK = {
  /** 一様の色（ランベルト）＋ わずかなむら */
  flat: 0,
  mars: 2,
  jupiter: 3,
  saturn: 4,
  uranus: 5,
  neptune: 6,
  earth: 7,
  moon: 8,
  /** 地表の見た目のつまみ（MoonLook）で作る模様。衛星・準惑星・小惑星 */
  custom: 9,
  /** 厚い雲の球（金星型）：淡い黄白色に雲の筋 */
  clouds: 10,
  /** 知らないガス惑星：縞 */
  bands: 11,
} as const;
export type BodyLookMode = (typeof BODY_LOOK)[keyof typeof BODY_LOOK];

export interface BodyLook {
  mode: BodyLookMode;
  /** 平均の色（線形のアルベド）。flat・clouds・bands の色と、照らす光の目安 */
  albedo: Rgb;
  /** custom の模様 */
  look: MoonLook | null;
  /** 半径の比（x・y = 自転軸・z、相乗平均が 1） */
  shape: [number, number, number];
  /** 目立つ 1 か所の模様（冥王星のハート・ケレスのオッカトルの明るい点・ハウメアの赤い点）：緯度・経度 [deg]、半径 [deg]、色 */
  spot: { latDeg: number; lonDeg: number; radiusDeg: number; color: Rgb } | null;
}

const NONE: Rgb = [0, 0, 0];
function look(o: Partial<MoonLook> & Pick<MoonLook, 'bright' | 'dark' | 'darkFrac' | 'craters'>): MoonLook {
  return { rays: 0, lineae: 0, lineaeColor: NONE, volcanic: 0, twoTone: 0, cap: 0, capColor: NONE, haze: 0, ...o };
}

/** 三軸の半径 a ≥ b ≥ c（km）→ x = a、y（自転軸）= c、z = b を相乗平均 1 に */
export function triaxial(a: number, b: number, c: number): [number, number, number] {
  const g = Math.cbrt(a * b * c);
  return [a / g, c / g, b / g];
}

interface SmallLook {
  look: MoonLook;
  shape?: [number, number, number];
  spot?: BodyLook['spot'];
}

/**
 * 準惑星・小惑星の見た目（名前で引く。シーンの天体の名前は smallBodies.json・solarSystem.ts の英語名）。
 * 色は幾何アルベド p に合う明るさの線形の値、比は観測の色の目安 [APPROXIMATION]
 */
export const SMALL_BODY_LOOKS: Readonly<Record<string, SmallLook>> = {
  // 冥王星（p ≈ 0.52）：窒素の氷の明るいハート（トンボー領域、北緯 20°・東経 180°）と赤茶色のクトゥルフの暗い帯
  Pluto: {
    look: look({ bright: [0.66, 0.58, 0.47], dark: [0.16, 0.09, 0.055], darkFrac: 0.4, craters: 0.2 }),
    spot: { latDeg: 20, lonDeg: 180, radiusDeg: 32, color: [0.86, 0.83, 0.78] },
  },
  // ケレス（p ≈ 0.09）：暗い灰色、オッカトル・クレーターの炭酸塩の明るい点（北緯 20°・東経 239°）
  Ceres: {
    look: look({ bright: [0.105, 0.104, 0.1], dark: [0.08, 0.079, 0.076], darkFrac: 0.35, craters: 0.8 }),
    shape: triaxial(482, 482, 446),
    spot: { latDeg: 20, lonDeg: 239, radiusDeg: 3, color: [0.55, 0.55, 0.53] },
  },
  // エリス（p ≈ 0.96）：メタンの霜で真っ白
  Eris: { look: look({ bright: [0.95, 0.94, 0.92], dark: [0.85, 0.84, 0.82], darkFrac: 0.2, craters: 0 }) },
  // ハウメア（p ≈ 0.8）：結晶の水の氷、速い自転で細長い。暗い赤い点（Lacerda et al. 2008）
  Haumea: {
    look: look({ bright: [0.82, 0.82, 0.8], dark: [0.72, 0.72, 0.7], darkFrac: 0.2, craters: 0.1 }),
    shape: triaxial(1161, 852, 513),
    spot: { latDeg: 0, lonDeg: 90, radiusDeg: 25, color: [0.55, 0.38, 0.32] },
  },
  // マケマケ（p ≈ 0.81）：赤みがかった白（メタンの氷とソリン）
  Makemake: { look: look({ bright: [0.88, 0.76, 0.62], dark: [0.72, 0.58, 0.45], darkFrac: 0.3, craters: 0.1 }) },
  // ゴンゴン（p ≈ 0.14）・クワオアー（0.11）・セドナ（0.32）：赤い。オルクス（0.23）は灰色
  Gonggong: { look: look({ bright: [0.22, 0.12, 0.075], dark: [0.15, 0.08, 0.05], darkFrac: 0.3, craters: 0.3 }) },
  Quaoar: { look: look({ bright: [0.16, 0.1, 0.066], dark: [0.11, 0.07, 0.045], darkFrac: 0.3, craters: 0.3 }) },
  Sedna: { look: look({ bright: [0.48, 0.24, 0.13], dark: [0.36, 0.17, 0.09], darkFrac: 0.3, craters: 0.2 }) },
  Orcus: { look: look({ bright: [0.25, 0.25, 0.25], dark: [0.18, 0.18, 0.185], darkFrac: 0.3, craters: 0.3 }) },
  // ベスタ（p ≈ 0.42）：明るい灰褐色と暗い炭素質の斑、南極の大きな盆地で少しつぶれる
  Vesta: {
    look: look({ bright: [0.45, 0.42, 0.37], dark: [0.24, 0.22, 0.19], darkFrac: 0.35, craters: 0.8 }),
    shape: triaxial(286, 279, 223),
  },
  Pallas: { look: look({ bright: [0.165, 0.163, 0.158], dark: [0.12, 0.118, 0.115], darkFrac: 0.3, craters: 0.8 }), shape: triaxial(284, 266, 224) },
  Hygiea: { look: look({ bright: [0.075, 0.074, 0.072], dark: [0.055, 0.055, 0.054], darkFrac: 0.3, craters: 0.7 }) },
  Juno: { look: look({ bright: [0.23, 0.21, 0.18], dark: [0.17, 0.155, 0.135], darkFrac: 0.3, craters: 0.8 }), shape: triaxial(160, 133, 100) },
  // プシケ（p ≈ 0.12）：金属の多い灰色（わずかに青い）
  'Psyche': { look: look({ bright: [0.13, 0.13, 0.14], dark: [0.1, 0.1, 0.108], darkFrac: 0.3, craters: 0.7 }), shape: triaxial(139, 119, 85.5) },
  Lutetia: { look: look({ bright: [0.2, 0.19, 0.175], dark: [0.15, 0.14, 0.13], darkFrac: 0.3, craters: 0.8 }), shape: triaxial(60.5, 50.5, 37.5) },
  Ida: { look: look({ bright: [0.28, 0.25, 0.21], dark: [0.2, 0.18, 0.15], darkFrac: 0.3, craters: 0.9 }), shape: triaxial(30, 12.5, 9.5) },
  Mathilde: { look: look({ bright: [0.047, 0.046, 0.045], dark: [0.036, 0.035, 0.034], darkFrac: 0.3, craters: 1 }), shape: triaxial(33, 24, 23) },
  Gaspra: { look: look({ bright: [0.27, 0.24, 0.2], dark: [0.2, 0.18, 0.15], darkFrac: 0.3, craters: 0.6 }), shape: triaxial(9.1, 5.2, 4.4) },
  Eros: { look: look({ bright: [0.27, 0.24, 0.19], dark: [0.2, 0.18, 0.14], darkFrac: 0.3, craters: 0.7 }), shape: triaxial(17, 5.5, 5.5) },
  Toutatis: { look: look({ bright: [0.42, 0.38, 0.33], dark: [0.3, 0.27, 0.24], darkFrac: 0.3, craters: 0.4 }), shape: triaxial(2.38, 1.2, 0.98) },
  // イトカワ（はやぶさ）：ラッコの形の瓦礫の山
  Itokawa: { look: look({ bright: [0.31, 0.28, 0.24], dark: [0.2, 0.18, 0.155], darkFrac: 0.45, craters: 0.2 }), shape: triaxial(267, 147, 104) },
  // リュウグウ・ベンヌ（p ≈ 0.045）：真っ黒なそろばん玉（赤道が出っ張ったコマの形）
  Ryugu: { look: look({ bright: [0.048, 0.047, 0.046], dark: [0.034, 0.034, 0.033], darkFrac: 0.4, craters: 0.5 }), shape: triaxial(502, 502, 438) },
  Bennu: { look: look({ bright: [0.047, 0.046, 0.045], dark: [0.033, 0.033, 0.032], darkFrac: 0.4, craters: 0.5 }), shape: triaxial(282, 268, 250) },
  Apophis: { look: look({ bright: [0.37, 0.34, 0.29], dark: [0.27, 0.25, 0.21], darkFrac: 0.3, craters: 0.3 }), shape: triaxial(0.245, 0.175, 0.15) },
  Didymos: { look: look({ bright: [0.16, 0.155, 0.145], dark: [0.12, 0.115, 0.108], darkFrac: 0.35, craters: 0.4 }), shape: triaxial(0.41, 0.41, 0.34) },
  // ファエトン（p ≈ 0.11）：わずかに青い
  Phaethon: { look: look({ bright: [0.105, 0.11, 0.12], dark: [0.08, 0.083, 0.09], darkFrac: 0.3, craters: 0.5 }) },
  // アロコス（New Horizons）：赤い雪だるまの形（2 つの平たい塊がつながる）。三軸の楕円体で近づける
  Arrokoth: { look: look({ bright: [0.32, 0.16, 0.085], dark: [0.24, 0.12, 0.065], darkFrac: 0.3, craters: 0.2 }), shape: triaxial(18, 10, 5) },
  // オウムアムア：赤みがかった、葉巻（またはパンケーキ）の形。光度曲線から 6 : 1 程度
  "1I/'Oumuamua": { look: look({ bright: [0.13, 0.085, 0.065], dark: [0.1, 0.065, 0.05], darkFrac: 0.3, craters: 0 }), shape: triaxial(6, 1, 1) },
};

const SPHERE: [number, number, number] = [1, 1, 1];

/** 知らない大気のない天体の模様：平均の色から明るい所・暗い所を作る */
function genericAirless(albedo: Rgb): MoonLook {
  return look({
    bright: [albedo[0] * 1.15, albedo[1] * 1.15, albedo[2] * 1.15],
    dark: [albedo[0] * 0.75, albedo[1] * 0.75, albedo[2] * 0.75],
    darkFrac: 0.3,
    craters: 0.7,
  });
}

/**
 * 天体の見た目。name は天体の名前、sky は skyBodyLook の見え方（地上の空と同じ判定）、moonLook は衛星の見た目の表、
 * oblate は極半径 / 赤道半径、regime は岩石の気候の区分（金星型の雲の球を見分ける）
 */
export function bodyLookOf(
  name: string,
  sky: { mode: SkyBodyMode; albedo: readonly [number, number, number] },
  opts: { map: string | null; moonLook: MoonLook | null; oblate: number; regime: string | null; gas: boolean },
): BodyLook {
  const albedo: Rgb = [sky.albedo[0], sky.albedo[1], sky.albedo[2]];
  const ob: [number, number, number] = [1, opts.oblate, 1];
  const base = { albedo, look: null, shape: ob, spot: null };
  if (opts.map === 'uranus') return { ...base, mode: BODY_LOOK.uranus };
  if (opts.map === 'neptune') return { ...base, mode: BODY_LOOK.neptune };
  switch (sky.mode) {
    case 'mars':
      return { ...base, mode: BODY_LOOK.mars };
    case 'jupiter':
      return { ...base, mode: BODY_LOOK.jupiter };
    case 'saturn':
      return { ...base, mode: BODY_LOOK.saturn };
    case 'earth':
      return { ...base, mode: BODY_LOOK.earth };
    case 'moon':
      return { ...base, mode: BODY_LOOK.moon };
    default:
      break;
  }
  if (opts.moonLook) return { ...base, mode: BODY_LOOK.custom, look: opts.moonLook };
  const small = SMALL_BODY_LOOKS[name];
  if (small) return { mode: BODY_LOOK.custom, albedo, look: small.look, shape: small.shape ?? SPHERE, spot: small.spot ?? null };
  if (opts.gas) return { ...base, mode: BODY_LOOK.bands };
  if (opts.regime === 'runaway') return { ...base, mode: BODY_LOOK.clouds };
  if (sky.mode === 'lunar') return { ...base, mode: BODY_LOOK.custom, look: genericAirless(albedo) };
  return { ...base, mode: BODY_LOOK.flat };
}

/** 探査機・人工衛星の絵の形（probeFragment の uProbeShape） */
export const PROBE_SHAPE = {
  /** 大きなパラボラアンテナ（ボイジャー・パイオニア・ニューホライズンズ・カッシーニ・ガリレオ・ユリシーズ） */
  dish: 0,
  /** 箱と 2 枚の太陽電池パネル（ドーン・ロゼッタ・はやぶさ など） */
  wings: 1,
  /** 3 枚のパネル（ジュノー） */
  tri: 2,
  /** 長いトラスとたくさんのパネル（ISS） */
  station: 3,
  /** 筒と 2 枚のパネル（ハッブル） */
  tube: 4,
  /** 金色の六角形の鏡と菱形の日よけ（JWST） */
  jwst: 5,
  /** 白い耐熱シールド（パーカー・ソーラー・プローブ） */
  shield: 6,
  /** T 字の棟とパネル（天宮） */
  tee: 7,
  /** 箱と片側のパネル（静止気象衛星） */
  geo: 8,
} as const;
export type ProbeShape = (typeof PROBE_SHAPE)[keyof typeof PROBE_SHAPE];

const PROBE_SHAPES: Readonly<Record<string, ProbeShape>> = {
  'Pioneer 10': PROBE_SHAPE.dish,
  'Pioneer 11': PROBE_SHAPE.dish,
  'Voyager 1': PROBE_SHAPE.dish,
  'Voyager 2': PROBE_SHAPE.dish,
  Galileo: PROBE_SHAPE.dish,
  Ulysses: PROBE_SHAPE.dish,
  Cassini: PROBE_SHAPE.dish,
  'New Horizons': PROBE_SHAPE.dish,
  Juno: PROBE_SHAPE.tri,
  'Parker Solar Probe': PROBE_SHAPE.shield,
  JWST: PROBE_SHAPE.jwst,
  ISS: PROBE_SHAPE.station,
  Hubble: PROBE_SHAPE.tube,
  Tiangong: PROBE_SHAPE.tee,
  'Himawari-9': PROBE_SHAPE.geo,
};

/** 探査機の形（知らない名前は箱と 2 枚のパネル） */
export function probeShapeOf(name: string): ProbeShape {
  return PROBE_SHAPES[name] ?? PROBE_SHAPE.wings;
}
