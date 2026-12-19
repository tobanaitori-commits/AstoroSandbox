/**
 * 空と地上の見え方（ADR 0066・0067、ユーザーの要望 2026-12-12）。
 * 表示モード 1 つ（肉眼リアル・星景写真・観測ガイド）と、星空の調整・地上と大気の調整のスライダー。
 * スライダー 1 本がシェーダーの値 1 つ（または決まった組み合わせ）に対応する：
 *
 *   星空の調整
 *     starMag      星の明るさ [等級]            → uSkyTune.x
 *     starGlow     星の大きさ・輝き（ブルーム）  → uSkyTune.y（大きさ 1 + 0.15 g）と uNightSky.x（にじみ・芯）
 *     spikes       光条（十字）                  → uNightSky2.y
 *     mwStrength   天の川の濃さ（明るさ・コントラスト・暗黒帯の細部をまとめて）
 *                  → uSkyTune.z（明るさ 5^v 倍）・uSkyTune.w（コントラスト 0.3 v）・uNightSky.z（細部 v）
 *     mwLift       天の川の淡い光の持ち上げ（写真の現像の持ち上げ） → uMwGrade.x（ADR 0070）
 *     mwSaturation 天の川の彩度                  → uNightSky.y
 *     mwWarmth     天の川の色調（中心のクリーム色・暗黒帯と外側の茶色） → uMwGrade.y（ADR 0070）
 *     nebulaGlow   星雲の発光                    → uNightSky2.x
 *   地上と大気の調整
 *     skyBlue      夜空の青み（大気光）          → uNightSky.w（色、1 まで）と uNightGround.y（地平線の青い光、2 まで）
 *     mountains    地平線の起伏（山の高さ）      → uNightGround.x
 *     groundLight  地面の明るさ（星明かりの照り返し・凹凸） → uNightGround.z
 *     water        水面の反射                    → uNightSky2.w
 *     fog          遠くのかすみ                  → uNightGround.w
 *   光害（街明かり）は風景と連動する別の値（モードでは変えない）→ uNightSky2.z
 *
 * 肉眼リアル以外は見せ方のための演出 [ILLUSTRATIVE]。肉眼リアルは星空の uniform がすべて 0（物理の表示の尺度のまま）。
 */
import type { SkyTune } from './skyTune';

export interface SkyLook {
  starMag: number;
  starGlow: number;
  spikes: number;
  mwStrength: number;
  mwLift: number;
  mwSaturation: number;
  mwWarmth: number;
  nebulaGlow: number;
  skyBlue: number;
  mountains: number;
  groundLight: number;
  water: number;
  fog: number;
}

export const SKY_LOOK_MODES = ['naked', 'photo', 'guide'] as const;
export type SkyLookMode = (typeof SKY_LOOK_MODES)[number];

/** 肉眼リアル：物理の表示の尺度のまま（山並みは風景なので出す） */
export const SKY_LOOK_NAKED: SkyLook = {
  starMag: 0,
  starGlow: 0,
  spikes: 0,
  mwStrength: 0,
  mwLift: 0,
  mwSaturation: 1,
  mwWarmth: 0,
  nebulaGlow: 0,
  skyBlue: 0,
  mountains: 1,
  groundLight: 0,
  water: 0,
  fog: 0,
};

/** 星景写真：長時間露光の写真のように天の川・星雲・地上の照り返しを美しく（既定） */
export const SKY_LOOK_PHOTO: SkyLook = {
  starMag: 1,
  starGlow: 1.5,
  spikes: 0.6,
  mwStrength: 1,
  mwLift: 1.5,
  mwSaturation: 2,
  mwWarmth: 1,
  nebulaGlow: 1,
  skyBlue: 1,
  mountains: 1,
  groundLight: 1,
  water: 1,
  fog: 1,
};

/** 観測ガイド：星座・天体を探しやすく（明るい星と星雲を目立たせ、地平線は低く・地上は控えめ） */
export const SKY_LOOK_GUIDE: SkyLook = {
  starMag: 1.5,
  starGlow: 1,
  spikes: 0,
  mwStrength: 0.4,
  mwLift: 0.5,
  mwSaturation: 1.2,
  mwWarmth: 0.3,
  nebulaGlow: 1.5,
  skyBlue: 0.5,
  mountains: 0.4,
  groundLight: 0.6,
  water: 0.3,
  fog: 0.3,
};

export const SKY_LOOK_PRESETS: Record<SkyLookMode, SkyLook> = { naked: SKY_LOOK_NAKED, photo: SKY_LOOK_PHOTO, guide: SKY_LOOK_GUIDE };
export const SKY_LOOK_DEFAULT = SKY_LOOK_PHOTO;

/** 範囲。既定（星景写真）がおおむね中ほどに来るように（上げる余白を残す） */
export const SKY_LOOK_RANGES = {
  starMag: [-2, 3],
  starGlow: [0, 3],
  spikes: [0, 2],
  mwStrength: [0, 2],
  mwLift: [0, 4],
  mwSaturation: [0, 4],
  mwWarmth: [0, 2],
  nebulaGlow: [0, 3],
  skyBlue: [0, 2],
  mountains: [0, 2],
  groundLight: [0, 2],
  water: [0, 2],
  fog: [0, 2],
} as const satisfies Record<keyof SkyLook, readonly [number, number]>;

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

export function clampSkyLook(t: Partial<SkyLook>, base: SkyLook = SKY_LOOK_DEFAULT): SkyLook {
  const out = { ...base };
  for (const k of Object.keys(SKY_LOOK_RANGES) as (keyof SkyLook)[]) {
    const v = t[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clamp(v, SKY_LOOK_RANGES[k]);
  }
  return out;
}

/** 今の値がどのモードと同じか（どれでもなければ null） */
export function skyLookModeOf(t: SkyLook): SkyLookMode | null {
  for (const m of SKY_LOOK_MODES) {
    const p = SKY_LOOK_PRESETS[m];
    if ((Object.keys(p) as (keyof SkyLook)[]).every((k) => Math.abs(p[k] - t[k]) < 1e-6)) return m;
  }
  return null;
}

/** 星空の見え方の調整（skyTune.ts の SkyTune）への写し */
export function skyTuneOf(t: SkyLook): SkyTune {
  return {
    starMag: t.starMag,
    starSize: 1 + 0.15 * t.starGlow,
    milkyWay: 5 ** t.mwStrength,
    contrast: 0.3 * t.mwStrength,
  };
}

/** uNightSky = (にじみ, 彩度 − 1, 天の川の細部, 夜空の色の青み 0〜1) */
export function nightSkyVector(t: SkyLook): [number, number, number, number] {
  return [t.starGlow, t.mwSaturation - 1, t.mwStrength, Math.min(1, t.skyBlue)];
}

/** uMwGrade = (淡い光の持ち上げ, 色調の暖かさ, 0, 0)（ADR 0070） */
export function nightMwVector(t: SkyLook): [number, number, number, number] {
  return [t.mwLift, t.mwWarmth, 0, 0];
}

/**
 * 天の川の淡い光の持ち上げ（ADR 0070）[ILLUSTRATIVE]：天体写真の現像の「持ち上げ」と同じ考え。輝度 L（表示の単位、濃さを掛けたあと）に
 * 1 + s A / (L + A) 倍。淡い所ほど強く（L → 0 で 1 + s 倍）、明るい中心は 1 倍に近い。L × 倍率は単調に増えるので明るさの順は保つ。
 * 以前のコントラストの式（(L / ref)^w）は淡い所を暗くするだけで、帯が細く途切れて見えた。p1Sky と同じ式
 */
export const MW_LIFT_A = 0.1;
export function mwLiftFactor(L: number, s: number): number {
  if (s <= 0) return 1;
  return 1 + (s * MW_LIFT_A) / (Math.max(L, 0) + MW_LIFT_A);
}

/**
 * 天の川の色調（ADR 0070）[ILLUSTRATIVE]：星景写真の仕上げの色。淡い所（暗黒帯・帯の外側。塵で赤くなった光）は茶色、
 * 明るい所（バルジ・星雲の多い所）はクリーム色に。輝度 L の 0.3 A〜3 A で滑らかに移り、輝度（Rec. 709）は変えない。強さ w で白から寄せる。
 * 星のない暗い背景（L < 0.1 A）は 0.01 A〜0.1 A で白へ戻す（黒い空が茶色くならないように）。
 * p1Sky と同じ式
 */
export const MW_TINT_LOW: readonly [number, number, number] = [1.0, 0.78, 0.56];
export const MW_TINT_HIGH: readonly [number, number, number] = [1.0, 0.93, 0.8];
export function mwWarmTint(L: number, w: number): [number, number, number] {
  if (w <= 0) return [1, 1, 1];
  const x = Math.min(1, Math.max(0, (L - 0.3 * MW_LIFT_A) / (2.7 * MW_LIFT_A)));
  const t = x * x * (3 - 2 * x);
  const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const c = MW_TINT_LOW.map((v, i) => v + (MW_TINT_HIGH[i] - v) * t);
  const n = c.map((v) => v / lum(c));
  const f = Math.min(1, Math.max(0, (L - 0.01 * MW_LIFT_A) / (0.09 * MW_LIFT_A)));
  const we = w * f * f * (3 - 2 * f);
  const m = n.map((v) => Math.max(0, 1 + (v - 1) * we));
  const k = lum(m);
  return m.map((v) => v / k) as [number, number, number];
}

/** uNightGround = (地平線の起伏, 地平線の青い光, 地面の明るさ, 遠くのかすみ) */
export function nightGroundVector(t: SkyLook): [number, number, number, number] {
  return [t.mountains, t.skyBlue, t.groundLight, t.fog];
}

/** uNightSky2 = (星雲の発光, 光条, 光害, 水面の反射)。光害は見せ方ではなく空の状態なので、モードに関わらずそのまま */
export function nightSky2Vector(t: SkyLook, lightPollution: number): [number, number, number, number] {
  return [t.nebulaGlow, t.spikes, Math.min(1, Math.max(0, lightPollution)), t.water];
}

/** にじみがつく最も暗い星の等級 */
export const STAR_HALO_MAG = 3.5;

/** 等級 m の星のにじみの重み（0〜1 × 強さ）。シェーダーの p1CatalogStars と同じ式 */
export function starHaloWeight(m: number, strength: number): number {
  if (strength <= 0) return 0;
  const t = Math.min(1, Math.max(0, (STAR_HALO_MAG - m) / (STAR_HALO_MAG + 1.5)));
  return strength * t * t * (3 - 2 * t);
}

/** 彩度の調整：輝度（Rec. 709）のまわりに (1 + s) 倍。負にはしない（p1Sky と同じ式） */
export function saturate(c: readonly [number, number, number], s: number): [number, number, number] {
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => Math.max(0, L + (v - L) * (1 + s))) as [number, number, number];
}

/** 天の川の細部：画素の輝度 L と周りの平均 Lm の比を k 乗（0.25〜4 倍に収める）。p1Sky と同じ式 */
export function milkyWayDetailFactor(L: number, Lm: number, k: number): number {
  if (k <= 0) return 1;
  const r = Math.max(L, 1e-9) / Math.max(Lm, 1e-9);
  return Math.min(4, Math.max(0.25, r ** k));
}

/** 「都市」を選んだときの光害の初期値（都市の夜空、ADR 0068） */
export const LIGHT_POLLUTION_CITY = 0.8;

/**
 * 風景を選んだときの光害の初期値（ADR 0068）。都市は 0.8、森林は遠くの町のごく弱い明かり 0.05、
 * 水平線・高原と湖畔は 0（あとはスライダーで自由に）
 */
export function defaultLightPollution(landscape: string | undefined): number {
  if (landscape === 'city') return LIGHT_POLLUTION_CITY;
  if (landscape === 'forest') return 0.05;
  return 0;
}

/**
 * 光害 x（0〜1）で空に足す明るさ（自然の夜空の天頂の何倍か）：10^(1.6x) − 1。
 * 0.7 で約 12 倍（郊外、天頂 約 19.5 mag/″²、Bortle 6）、0.8 で約 18 倍（都市、約 19 mag/″²、Bortle 7）、1 で約 39 倍（都心、約 18 mag/″²、Bortle 8〜9）。
 * 等級の目安は Falchi et al. 2016 (Sci. Adv. 2, e1600377) の人工の夜空の明るさの区分 [APPROXIMATION]。rockyShaders の lpSkyFactor と同じ式
 */
export function lightPollutionSkyFactor(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return 10 ** (1.6 * c) - 1;
}
