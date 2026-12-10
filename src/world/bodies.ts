/**
 * サンドボックスの天体の型（ADR 0016 §2.2、SPEC §8.2 の正式化）。three.js 非依存。
 *
 * 単位系：太陽単位（units.ts）。静的なパラメータ（BodySpec）だけを持ち、半径・温度などの導出量は deriveBody でそのつど計算する。
 * 運動の状態（位置・速度）は World が SoA で持つ。
 */
import { STELLAR_TRACKS, TRACK_MASSES, stellarStateAt, trackByMass, type StellarTrack } from '../physics/stellarEvolution';
import { EARTH_MASS, EARTH_RADIUS, GM_SUN_SI, JUPITER_MASS, JUPITER_RADIUS, KM, schwarzschildRadius } from './units';

/** 彗星の核の密度 [kg/m³] と万有引力定数（CODATA 2018） */
const COMET_DENSITY = 500;
const G_SI = 6.6743e-11;

export type BodyClass = 'black_hole' | 'star' | 'neutron_star' | 'white_dwarf' | 'brown_dwarf' | 'planet' | 'comet' | 'probe';
export const BODY_CLASSES: readonly BodyClass[] = ['black_hole', 'star', 'neutron_star', 'white_dwarf', 'brown_dwarf', 'planet', 'comet', 'probe'];

interface SpecBase {
  /** 単調に増える番号（削除・元に戻すのあとも使い回さない） */
  id: number;
  /** 利用者が付けた名前（空なら種類と番号で表示） */
  name: string;
}

export type BodySpec =
  /**
   * BH：disk・jet は 0／1（降着円盤・ジェットを描くか、ADR 0021 §5）。diskTiltDeg は円盤の法線とスピン軸のなす角 [deg]
   * （スピンがあるときだけ意味を持ち、レンズ・ティリング歳差で回る。kerr-bh と同じ）
   */
  | (SpecBase & { class: 'black_hole'; mass: number; spin: number; disk: number; diskTiltDeg: number; jet: number })
  | (SpecBase & { class: 'star'; initialMass: number; ageYr: number })
  /** 中性子星：spinHz は自転の周波数（0 で自転なし・ビームなし）、magneticTiltDeg は磁軸と自転軸のなす角（灯台モデル） */
  | (SpecBase & { class: 'neutron_star'; mass: number; radiusKm: number; spinHz: number; magneticTiltDeg: number })
  /** 白色矮星：radiusKm は半径（0 なら質量と半径の関係から）、teffK は表示の有効温度（ADR 0024 §2.1） */
  | (SpecBase & { class: 'white_dwarf'; mass: number; radiusKm: number; teffK: number })
  /** 褐色矮星（13〜80 木星質量、ADR 0024 §2.1）：半径 R☉、teffK は有効温度 */
  | (SpecBase & { class: 'brown_dwarf'; mass: number; radius: number; teffK: number })
  /**
   * 惑星：radius は赤道半径、flattening は扁平率 (a − c)/a、rotationHours は自転周期、ring は 0／1（土星の環の比、ADR 0024 §2.1）、
   * obliquityDeg は自転軸の傾き [deg]（x 軸まわりに −ε：自転軸 = (0, cos ε, −sin ε)。地球なら黄道座標の天の北極、ADR 0027 V4）、
   * spinPhaseDeg は時刻 0 の自転角 [deg]（観測地の地方恒星時を決める。書いていなければ 0）、
   * poleLonDeg は自転軸の北の黄経 [deg]（書いていなければ 90°：地球と同じ向き。ADR 0040）
   */
  | (SpecBase & { class: 'planet'; mass: number; radius: number; flattening: number; rotationHours: number; ring: number; obliquityDeg: number; spinPhaseDeg: number; poleLonDeg: number })
  /**
   * 彗星（ADR 0032）：radiusKm は核の半径 [km]、absMag は全光度の絶対等級 H（r = Δ = 1 au）、activityN は活動の指数 n
   * （m = H + 5 log Δ + 2.5 n log r）、dust は塵の割合（0 = ガスだけ・青いイオン尾、1 = 塵だけ・黄白色の塵の尾）
   */
  | (SpecBase & { class: 'comet'; radiusKm: number; absMag: number; activityN: number; dust: number })
  | (SpecBase & { class: 'probe' });

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** 置くときの指定（id は World が付ける。名前は省略可） */
export type NewBodySpec = DistributiveOmit<BodySpec, 'id' | 'name'> & { name?: string };

export interface NumberRange {
  min: number;
  max: number;
  default: number;
}

/** 恒星の年齢の上限：白色矮星になる前の最後の点（6B では恒星の一生は進めない。6F） */
function maxStarAge(track: StellarTrack): number {
  const p = track.points;
  let last = p[0].ageYr;
  for (const q of p) {
    if (q.phase === 'white_dwarf') break;
    last = q.ageYr;
  }
  return last;
}

export const STAR_INITIAL_MASSES: readonly number[] = TRACK_MASSES;

export function starAgeRange(initialMass: number): NumberRange {
  const track = trackByMass(initialMass) ?? STELLAR_TRACKS[0];
  const min = track.points[0].ageYr;
  const max = maxStarAge(track);
  // 既定：主系列のなかほど（最初の点と主系列の終わりの間。なければ範囲の 4 割）
  const msEnd = track.points.find((q) => q.phase !== 'ms')?.ageYr ?? max;
  return { min, max, default: Math.min(max, min + 0.45 * (msEnd - min)) };
}

/** 種類ごとのパラメータの範囲（UI のスライダーと読み込みの範囲の確認に使う） */
export const BODY_RANGES = {
  black_hole: {
    mass: { min: 3, max: 1e10, default: 10 },
    spin: { min: 0, max: 0.998, default: 0 },
    // kerr-bh と同じ範囲
    diskTiltDeg: { min: 0, max: 25, default: 0 },
  },
  neutron_star: {
    // 上限は状態方程式による（約 2.2〜2.5 M☉、不確か）[APPROXIMATION]
    mass: { min: 1.0, max: 2.2, default: 1.4 },
    radiusKm: { min: 10, max: 14, default: 12 },
    // 0 は自転なし。最速の既知のパルサーは PSR J1748−2446ad の 716 Hz（Hessels et al. 2006, Science 311, 1901）
    spinHz: { min: 0, max: 716, default: 0 },
    magneticTiltDeg: { min: 0, max: 90, default: 80 },
  },
  white_dwarf: {
    mass: { min: 0.2, max: 1.38, default: 0.6 },
    // 0 は質量と半径の関係から（それ以外はこの範囲に収める）
    radiusKm: { min: 3000, max: 20000, default: 0 },
    // 冷えた白色矮星（約 4,000 K）〜若い高温の白色矮星
    teffK: { min: 4000, max: 150000, default: 15000 },
  },
  brown_dwarf: {
    // 重水素燃焼（13 木星質量）〜水素燃焼（約 80 木星質量）の境目（compact-objects の substellarRegime と同じ）
    mass: { min: 13 * JUPITER_MASS, max: 80 * JUPITER_MASS, default: 47 * JUPITER_MASS },
    radius: { min: 0.6 * JUPITER_RADIUS, max: 1.5 * JUPITER_RADIUS, default: 0.95 * JUPITER_RADIUS },
    // Y 型（約 250 K）〜 L 型の初め（約 3,000 K）
    teffK: { min: 250, max: 3000, default: 1300 },
  },
  planet: {
    // 小惑星（イトカワ 3.5×10¹⁰ kg・半径 0.16 km）〜重水素燃焼の境目（約 13 木星質量）。ADR 0040 で月・冥王星、ADR 0042 で小さな衛星・小惑星まで下げた
    mass: { min: 1e-20, max: 0.0124, default: EARTH_MASS },
    radius: { min: 0.1 * KM, max: 2.2 * JUPITER_RADIUS, default: EARTH_RADIUS },
    flattening: { min: 0, max: 0.2, default: 0 },
    rotationHours: { min: 0.1, max: 10000, default: 24 },
    // 0〜180°（90° を超えると逆行の自転：金星 177°）
    obliquityDeg: { min: 0, max: 180, default: 0 },
    spinPhaseDeg: { min: 0, max: 360, default: 0 },
    poleLonDeg: { min: 0, max: 360, default: 90 },
  },
  comet: {
    // 核の半径：小さい彗星 0.1 km 〜 ヘール・ボップ彗星の約 30 km・C/2014 UN271 の約 60 km
    radiusKm: { min: 0.1, max: 60, default: 3 },
    // 絶対等級：ヘール・ボップ彗星 約 −1、百武彗星 約 5、ネオワイズ彗星 約 6、暗い彗星 15
    absMag: { min: -2, max: 16, default: 6 },
    activityN: { min: 2, max: 6, default: 4 },
    dust: { min: 0, max: 1, default: 0.5 },
  },
} as const satisfies Record<string, Record<string, NumberRange>>;

export const MAX_BODIES = 160;

/** 0／1 の印（0.5 以上を 1、それ以外・NaN を 0） */
const flag = (v: number) => (v >= 0.5 ? 1 : 0);
const clamp = (v: number, r: NumberRange) => (Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : r.default);

function nearestTrackMass(m: number): number {
  if (!Number.isFinite(m)) return 1;
  return STAR_INITIAL_MASSES.reduce(
    (best, x) => (Math.abs(Math.log(x / m)) < Math.abs(Math.log(best / m)) ? x : best),
    STAR_INITIAL_MASSES[0],
  );
}

/** パラメータを範囲に収める（新しいオブジェクトを返す） */
export function clampSpec(s: BodySpec): BodySpec {
  switch (s.class) {
    case 'black_hole':
      return {
        ...s,
        mass: clamp(s.mass, BODY_RANGES.black_hole.mass),
        spin: clamp(s.spin, BODY_RANGES.black_hole.spin),
        disk: flag(s.disk),
        diskTiltDeg: clamp(s.diskTiltDeg, BODY_RANGES.black_hole.diskTiltDeg),
        jet: flag(s.jet),
      };
    case 'star': {
      const initialMass = nearestTrackMass(s.initialMass);
      return { ...s, initialMass, ageYr: clamp(s.ageYr, starAgeRange(initialMass)) };
    }
    case 'neutron_star':
      return {
        ...s,
        mass: clamp(s.mass, BODY_RANGES.neutron_star.mass),
        radiusKm: clamp(s.radiusKm, BODY_RANGES.neutron_star.radiusKm),
        spinHz: clamp(s.spinHz, BODY_RANGES.neutron_star.spinHz),
        magneticTiltDeg: clamp(s.magneticTiltDeg, BODY_RANGES.neutron_star.magneticTiltDeg),
      };
    case 'white_dwarf': {
      const r = BODY_RANGES.white_dwarf;
      return {
        ...s,
        mass: clamp(s.mass, r.mass),
        radiusKm: Number.isFinite(s.radiusKm) && s.radiusKm !== 0 ? Math.min(r.radiusKm.max, Math.max(r.radiusKm.min, s.radiusKm)) : 0,
        teffK: clamp(s.teffK, r.teffK),
      };
    }
    case 'brown_dwarf': {
      const r = BODY_RANGES.brown_dwarf;
      return { ...s, mass: clamp(s.mass, r.mass), radius: clamp(s.radius, r.radius), teffK: clamp(s.teffK, r.teffK) };
    }
    case 'planet': {
      const r = BODY_RANGES.planet;
      return {
        ...s,
        mass: clamp(s.mass, r.mass),
        radius: clamp(s.radius, r.radius),
        flattening: clamp(s.flattening, r.flattening),
        rotationHours: clamp(s.rotationHours, r.rotationHours),
        ring: flag(s.ring),
        obliquityDeg: clamp(s.obliquityDeg, r.obliquityDeg),
        spinPhaseDeg: Number.isFinite(s.spinPhaseDeg) ? ((s.spinPhaseDeg % 360) + 360) % 360 : 0,
        poleLonDeg: Number.isFinite(s.poleLonDeg) ? ((s.poleLonDeg % 360) + 360) % 360 : 90,
      };
    }
    case 'comet': {
      const r = BODY_RANGES.comet;
      return { ...s, radiusKm: clamp(s.radiusKm, r.radiusKm), absMag: clamp(s.absMag, r.absMag), activityN: clamp(s.activityN, r.activityN), dust: clamp(s.dust, r.dust) };
    }
    case 'probe':
      return { ...s };
  }
}

/** 種類の既定のパラメータ */
export function defaultSpec(cls: BodyClass): NewBodySpec {
  switch (cls) {
    case 'black_hole':
      return { class: cls, mass: BODY_RANGES.black_hole.mass.default, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 };
    case 'star':
      return { class: cls, initialMass: 1, ageYr: starAgeRange(1).default };
    case 'neutron_star':
      return {
        class: cls,
        mass: BODY_RANGES.neutron_star.mass.default,
        radiusKm: BODY_RANGES.neutron_star.radiusKm.default,
        spinHz: BODY_RANGES.neutron_star.spinHz.default,
        magneticTiltDeg: BODY_RANGES.neutron_star.magneticTiltDeg.default,
      };
    case 'white_dwarf':
      return { class: cls, mass: BODY_RANGES.white_dwarf.mass.default, radiusKm: 0, teffK: BODY_RANGES.white_dwarf.teffK.default };
    case 'brown_dwarf': {
      const r = BODY_RANGES.brown_dwarf;
      return { class: cls, mass: r.mass.default, radius: r.radius.default, teffK: r.teffK.default };
    }
    case 'planet': {
      const r = BODY_RANGES.planet;
      return { class: cls, mass: r.mass.default, radius: r.radius.default, flattening: 0, rotationHours: r.rotationHours.default, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 };
    }
    case 'comet': {
      const r = BODY_RANGES.comet;
      return { class: cls, radiusKm: r.radiusKm.default, absMag: r.absMag.default, activityN: r.activityN.default, dust: r.dust.default };
    }
    case 'probe':
      return { class: cls };
  }
}

/** 白色矮星の質量–半径関係（Nauenberg 1972, ApJ 175, 417）[APPROXIMATION]。R☉ 単位 */
export const CHANDRASEKHAR_MASS = 1.44;
export function whiteDwarfRadiusSolar(massSolar: number): number {
  const x = Math.min(massSolar / CHANDRASEKHAR_MASS, 1);
  const a = x ** (-2 / 3) - x ** (2 / 3);
  return 0.0112 * Math.sqrt(Math.max(a, 0));
}

/** 表示用の有効温度 [K]（中性子星は年齢・冷却の計算をしないので固定値 [ILLUSTRATIVE]。白色矮星は属性 teffK） */
const NS_DISPLAY_TEFF = 600000;

export interface DerivedBody {
  /** 重力に使う質量（M☉）。時計は 0 */
  mass: number;
  /** 半径（R☉）。BH は地平面 r_s、時計は 0 */
  radius: number;
  /** 光る天体の有効温度 [K]（光らない天体は null） */
  teffK: number | null;
  /** 光度（L☉、恒星だけ） */
  luminosity: number | null;
  /** 恒星の進化段階（MIST の区分） */
  phase: string | null;
}

export function deriveBody(s: BodySpec): DerivedBody {
  switch (s.class) {
    case 'black_hole':
      return { mass: s.mass, radius: schwarzschildRadius(s.mass), teffK: null, luminosity: null, phase: null };
    case 'star': {
      const st = stellarStateAt(trackByMass(s.initialMass) ?? STELLAR_TRACKS[0], s.ageYr);
      return { mass: st.massSolar, radius: st.radiusSolar, teffK: st.teffK, luminosity: st.luminositySolar, phase: st.phase };
    }
    case 'neutron_star':
      return { mass: s.mass, radius: s.radiusKm * KM, teffK: NS_DISPLAY_TEFF, luminosity: null, phase: null };
    case 'white_dwarf':
      return { mass: s.mass, radius: s.radiusKm > 0 ? s.radiusKm * KM : whiteDwarfRadiusSolar(s.mass), teffK: s.teffK, luminosity: null, phase: null };
    case 'brown_dwarf':
      return { mass: s.mass, radius: s.radius, teffK: s.teffK, luminosity: null, phase: null };
    case 'planet':
      return { mass: s.mass, radius: s.radius, teffK: null, luminosity: null, phase: null };
    case 'comet': {
      // 核の密度 500 kg/m³（67P の 533 kg/m³、Pätzold et al. 2016, Nature 530, 63）[APPROXIMATION]
      const rM = s.radiusKm * 1000;
      return { mass: ((4 / 3) * Math.PI * rM ** 3 * COMET_DENSITY) / (GM_SUN_SI / G_SI), radius: s.radiusKm * KM, teffK: null, luminosity: null, phase: null };
    }
    case 'probe':
      return { mass: 0, radius: 0, teffK: null, luminosity: null, phase: null };
  }
}
