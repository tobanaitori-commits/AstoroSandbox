/**
 * 惑星の環の種類（ADR 0095）：土星型・木星型・天王星型・海王星型の半径ごとの光学的厚さと、粒子の反射の性質。
 * GLSL（src/render/compact/compactShaders.ts の RING_TAU）はこの表から生成する。
 *
 * 座標・単位：半径は惑星の赤道半径の単位 [R_p]、光学的厚さ τ は環の面に垂直な向き（normal optical depth）、無次元。
 *
 * 出典（半径・幅・τ は代表値 [OBSERVED]）：
 *   - 木星：Ockert-Bell et al. (1999) Icarus 138, 188；Burns et al. (1999) Science 284, 1146；de Pater et al. (1999) Icarus 138, 214。
 *     ハロー 92,000〜122,500 km（τ ≈ 1×10⁻⁶）、主環 122,500〜129,000 km（τ ≈ 5.9×10⁻⁶）、
 *     アマルテアのゴサマー環 129,000〜182,000 km（τ ≈ 1×10⁻⁷）、テーベのゴサマー環 129,000〜226,000 km（τ ≈ 3×10⁻⁸）。R_J = 71,492 km。
 *     ハローとゴサマー環は厚みのある円環だが、薄い面で近似する [APPROXIMATION]。
 *   - 天王星：French et al. (1991) in Uranus (Univ. Arizona Press) 327；Esposito et al. (1991)；de Pater et al. (2006) Science 312, 92。
 *     細い環 6・5・4・α・β・η・γ・δ・λ・ε（幅 1.5〜58 km、τ 0.15〜1.5、ε は離心のため幅 20〜96 km の平均）、
 *     塵の環 ζ（37,850〜41,350 km、τ ~10⁻⁴）、外側の ν（66,100〜69,900 km、τ ≈ 5.4×10⁻⁶）・μ（86,000〜103,000 km、τ ≈ 8.5×10⁻⁶）。R_U = 25,559 km。
 *   - 海王星：Smith et al. (1989) Science 246, 1422；Porco et al. (1995) in Neptune and Triton 703；de Pater et al. (2005) Icarus 174, 263。
 *     ガレ環 40,900〜42,900 km（τ ~10⁻⁴）、ルヴェリエ環 53,200 km（幅 113 km、τ ≈ 2×10⁻³）、ラッセル環 53,200〜57,200 km（τ ~1.5×10⁻⁴）、
 *     アラゴ環 57,200 km（幅 ~100 km、τ ~2×10⁻⁴）、アダムズ環 62,932 km（幅 35 km、τ ≈ 0.011）。R_N = 24,764 km。
 *     アダムズ環の弧（経度方向に濃い 4〜5 個の塊、τ 0.03〜0.09）は描かない（半径だけの分布）[APPROXIMATION]。
 *   - 土星：src/physics/compactCatalog.ts の RING_SEGMENTS（ADR 0027 V4）。
 *
 * 粒子の性質（src/physics/ringScattering.ts の 2 種の粒子の描像）：
 *   - 土星型：氷の大きな粒（ϖ = 0.55）と塵（光学的に薄い所に多い）。
 *   - 木星型：ほとんどが µm の塵（強い前方散乱、HG g ≈ 0.7）。大きな母天体は暗い（幾何アルベド ~0.05、Ockert-Bell et al. 1999）。
 *     逆光（太陽の向きに環を見る）でだけ明るく見える。
 *   - 天王星型：細い環は塵の少ない暗い大きな粒（アルベド ~0.03、Ockert et al. 1987）。ζ・μ・ν などの薄い環は塵。
 *   - 海王星型：暗い粒（アルベド ~0.04）に塵が 20〜70%（Smith et al. 1989）。
 * 塵の割合・ϖ は代表値 [APPROXIMATION]。
 */
import { RING_SEGMENTS } from './compactCatalog';

/** 環の種類（BodySpec の ring）：0 なし・1 土星型・2 木星型・3 天王星型・4 海王星型 */
export const RING_KIND_MAX = 4;
export type RingKind = 0 | 1 | 2 | 3 | 4;
export const RING_KIND_KEYS = ['none', 'saturn', 'jupiter', 'uranus', 'neptune'] as const;

/** 1 本の環（内縁・外縁 [R_p]、τ） */
export interface RingBand {
  inner: number;
  outer: number;
  tau: number;
}

const RJ = 71492;
const RU = 25559;
const RN = 24764;
const band = (innerKm: number, outerKm: number, tau: number, rKm: number): RingBand => ({ inner: innerKm / rKm, outer: outerKm / rKm, tau });
/** 中心の半径と幅 [km] で */
const narrow = (radiusKm: number, widthKm: number, tau: number, rKm: number): RingBand => band(radiusKm - widthKm / 2, radiusKm + widthKm / 2, tau, rKm);

export const JUPITER_RINGS: readonly RingBand[] = [
  band(92000, 122500, 1e-6, RJ), // ハロー
  band(122500, 129000, 5.9e-6, RJ), // 主環
  band(129000, 182000, 1e-7, RJ), // アマルテアのゴサマー環
  band(129000, 226000, 3e-8, RJ), // テーベのゴサマー環（アマルテアの環と重なる所は足す）
];

export const URANUS_RINGS: readonly RingBand[] = [
  band(37850, 41350, 1e-4, RU), // ζ（塵）
  narrow(41837, 1.9, 0.2, RU), // 6
  narrow(42234, 3.4, 0.55, RU), // 5
  narrow(42570, 3.4, 0.3, RU), // 4
  narrow(44718, 7.4, 0.35, RU), // α
  narrow(45661, 8.8, 0.2, RU), // β
  narrow(47175, 2.3, 0.2, RU), // η
  narrow(47627, 4.1, 1.1, RU), // γ
  narrow(48300, 5.1, 0.45, RU), // δ
  narrow(50023, 1.5, 0.15, RU), // λ
  narrow(51149, 58, 1.5, RU), // ε
  band(66100, 69900, 5.4e-6, RU), // ν
  band(86000, 103000, 8.5e-6, RU), // μ
];

export const NEPTUNE_RINGS: readonly RingBand[] = [
  band(40900, 42900, 1e-4, RN), // ガレ
  narrow(53200, 113, 2e-3, RN), // ルヴェリエ
  band(53200, 57200, 1.5e-4, RN), // ラッセル
  narrow(57200, 100, 2e-4, RN), // アラゴ
  narrow(62932, 35, 0.011, RN), // アダムズ
];

/** 種類ごとの環の帯（土星型は RING_SEGMENTS） */
export function ringBands(kind: RingKind): readonly RingBand[] {
  return kind === 2 ? JUPITER_RINGS : kind === 3 ? URANUS_RINGS : kind === 4 ? NEPTUNE_RINGS : RING_SEGMENTS;
}

/** 種類ごとの帯の広がり（いちばん内の内縁・いちばん外の外縁）[R_p] */
export function ringExtent(kind: RingKind): { inner: number; outer: number } {
  const b = ringBands(kind);
  return { inner: Math.min(...b.map((x) => x.inner)), outer: Math.max(...b.map((x) => x.outer)) };
}

/**
 * 種類ごとの環の既定値（BodySpec の ringInner・ringOuter・ringOpacity・ringIce）。
 * 内径・外径は実際の環の広がり（土星型は今までの値 1.235〜2.27）、氷の割合は土星型 1、ほかは 0
 */
export function ringDefaults(kind: number): { inner: number; outer: number; opacity: number; ice: number } {
  if (kind === 2 || kind === 3 || kind === 4) {
    const e = ringExtent(kind);
    return { inner: round4(e.inner), outer: round4(e.outer), opacity: 1, ice: 0 };
  }
  return { inner: 1.235, outer: 2.27, opacity: 1, ice: 1 };
}
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * 粒子の性質（I/F の ϖP）：大きな粒の ϖ と HG の g、塵の ϖ と g、塵の割合（τ による）。
 * 土星型は ringScattering.ts の値（塵の割合 τ < 0.2 で 0.35、ほかは 0.03）
 */
export interface RingParticles {
  bigAlbedo: number;
  bigG: number;
  dustAlbedo: number;
  dustG: number;
  /** τ がこれより小さい所の塵の割合 */
  dustThinTau: number;
  dustThin: number;
  dustThick: number;
}
export function ringParticles(kind: RingKind): RingParticles {
  if (kind === 2) return { bigAlbedo: 0.05, bigG: -0.3, dustAlbedo: 0.5, dustG: 0.7, dustThinTau: 1, dustThin: 0.85, dustThick: 0.85 };
  if (kind === 3) return { bigAlbedo: 0.03, bigG: -0.3, dustAlbedo: 0.5, dustG: 0.7, dustThinTau: 0.01, dustThin: 0.9, dustThick: 0.02 };
  if (kind === 4) return { bigAlbedo: 0.04, bigG: -0.3, dustAlbedo: 0.5, dustG: 0.7, dustThinTau: 1, dustThin: 0.45, dustThick: 0.45 };
  return { bigAlbedo: 0.55, bigG: -0.3, dustAlbedo: 0.6, dustG: 0.7, dustThinTau: 0.2, dustThin: 0.35, dustThick: 0.03 };
}

/**
 * 画素の幅で平均した光学的厚さ（木星・天王星・海王星型）。半径 r、画素が環の面で覆う半径の幅 dr [R_p]。
 * 帯ごとに、画素の区間 [r − dr/2, r + dr/2] に重なる割合 c で不透明度（垂直に見たとき 1 − e^(−τ)）を平均し、τ に戻す：
 *   τ_eff = −ln(1 − Σ c_i (1 − e^(−τ_i)))
 * 画素より細い環（天王星の幅 2〜60 km）でも、光の量（等価幅）が保たれる。斜めに見るときの不透明度は 1 − e^(−τ_eff/μ) で、
 * 濃い細い環を斜めから見ると少し濃すぎる [APPROXIMATION]
 */
export function ringTauFiltered(bands: readonly RingBand[], r: number, dr: number): number {
  const h = Math.max(dr, 1e-6) * 0.5;
  let o = 0;
  for (const b of bands) {
    const ov = Math.max(0, Math.min(b.outer, r + h) - Math.max(b.inner, r - h));
    o += (ov / (2 * h)) * (1 - Math.exp(-b.tau));
  }
  return o > 0 ? -Math.log(Math.max(1 - Math.min(o, 0.999999), 1e-6)) : 0;
}

/**
 * シェーダーへ渡す環の 4 つの値 (内径, 外径, 光学的厚さの倍率, 氷の割合 + 2 × (種類 − 1))。
 * 4 つ目は氷の割合 0〜1 と種類（0 土星型〜3 海王星型）を 1 つに詰めたもの（GLSL の ringKindOf・ringIceOf で戻す）
 */
export function packRingShaderParams(kind: number, inner: number, outer: number, opacity: number, ice: number): [number, number, number, number] {
  const k = Math.min(Math.max(Math.round(kind), 1), RING_KIND_MAX) - 1;
  return [inner, outer, opacity, Math.min(Math.max(ice, 0), 1) + 2 * k];
}

/**
 * 「見やすく」の補助（ADR 0095）[ILLUSTRATIVE]：細い環は幅を画素の minWidthPx 倍以上に太らせ（帯の中の不透明度はそのまま）、
 * τ < thinTau の淡い塵の帯は種類ごとの gain 倍（上限 maxTau）。影には掛けない。
 * 木星の主環（5.9×10⁻⁶）が τ ≈ 0.03 に、天王星の ζ（10⁻⁴）・海王星のガレ（10⁻⁴）が 0.03・0.015 になる
 */
export const RING_AID = {
  minWidthPx: 1.5,
  thinTau: 0.01,
  maxTau: 0.05,
  /** 太らせた細い環が遠くで重なったときの不透明度の上限 */
  maxCover: 0.5,
  gain: { 2: 5000, 3: 300, 4: 150 } as Record<2 | 3 | 4, number>,
} as const;

/** 見やすくの補助を入れた、シェーダーへ渡す環の値（4 つ目に 8 を足す） */
export function withRingAid(rp: readonly [number, number, number, number], on: boolean): [number, number, number, number] {
  return on && rp[3] < 8 ? [rp[0], rp[1], rp[2], rp[3] + 8] : [rp[0], rp[1], rp[2], rp[3]];
}
