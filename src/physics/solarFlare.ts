/**
 * 太陽フレアの見え方（ADR 0049）。光球に立って見るフレアの時間変化。three.js 非依存。
 * 単位：時間 [s]（フレアの始まりから）、長さ [km]、速さ [km/s]、X 線の流束 [W/m²]（GOES 1〜8 Å）。
 *
 * - 光度曲線：GOES の軟 X 線は立ち上がりがガウス関数、極大の後は指数関数で減る（Gryciuk et al. 2017, Sol. Phys. 292, 77 の
 *   ガウス × 指数の畳み込みを、極大の前後でつないだ形に簡単にした）[APPROXIMATION]。
 *   立ち上がり tr = 4 min × (F/M1)^0.15、e 倍の減衰 td = 15 min × (F/M1)^0.2。大きいフレアほど長い傾向（Veronig et al. 2002,
 *   A&A 382, 1070 の統計：中央値で立ち上がり約 6 min・減衰約 12 min）に合わせた当てはめ [APPROXIMATION]。
 * - Neupert 効果（Neupert 1968, ApJ 153, L59）：硬 X 線・白色光などの衝撃相の放射は、軟 X 線の立ち上がりの時間微分に比例 [ESTABLISHED]。
 * - 二本のリボン：磁気中性線（PIL）の両側で、リコネクションの点が上がるにつれて離れていく。片側の速さ V は初め十〜数十 km/s で、
 *   時間とともに遅くなる（Qiu et al. 2004 など）。s(t) = s₀ + V τ (1 − e^(−t/τ))、τ = 30 min [APPROXIMATION]。
 *   V = 15 km/s × (F/X1)^0.25、半分の長さ L = 40,000 km × (F/X1)^0.25（大きいフレアほど広い活動領域）[ILLUSTRATIVE の大きさ]。
 * - ポストフレアループ：足元がリボンの上にある半円のループ（半径 = その時のリボンの間隔の半分）。外ほど新しい入れ子。
 *   できたては 1000 万 K 以上で X 線、伝導と放射で冷えて約 20 分で 1〜2 MK（極端紫外線）、約 45 分で 1 万 K（Hα、
 *   コロナの雨として足元へ落ちる）。冷え方の時間は Cargill et al. 1995 の見積もりの桁に合わせた [APPROXIMATION]。
 * - 白色光フレア：連続光で光球より明るくなるのは強いフレア（ここでは M5 以上）の衝撃相の小さな核だけ
 *   （Carrington 1859 は X 級と推定）。コントラスト 0.5 log₁₀(F/M5)、上限 1.2 [APPROXIMATION]。
 */

/** 静かなときの軟 X 線の背景（B1）[W/m²] */
export const FLARE_BACKGROUND = 1e-7;
/** 衝撃相の始めのリボンの間隔の半分 [km] */
export const RIBBON_START_KM = 3000;
/** リボンが離れる速さが落ちる時間 [s] */
export const RIBBON_TAU_S = 1800;

const M1 = 1e-5;
const X1 = 1e-4;
const E4 = Math.exp(-4);

export type FlarePhase = 'before' | 'impulsive' | 'gradual' | 'decay' | 'over';

/** 立ち上がり（ガウス関数の幅）と e 倍の減衰の時間 [s] */
export function flareTimescales(peakFlux: number): { riseS: number; decayS: number } {
  const r = Math.max(peakFlux, 1e-8) / M1;
  return { riseS: 240 * r ** 0.15, decayS: 900 * r ** 0.2 };
}

/** 軟 X 線の形（極大で 1）。始まり t = 0 で 0、極大は t = 2 tr */
export function flareShape(peakFlux: number, tS: number): number {
  if (tS < 0) return 0;
  const { riseS, decayS } = flareTimescales(peakFlux);
  const tp = 2 * riseS;
  if (tS >= tp) return Math.exp(-(tS - tp) / decayS);
  const x = (tS - tp) / riseS;
  return (Math.exp(-x * x) - E4) / (1 - E4);
}

/** GOES の 1〜8 Å の流束 [W/m²] */
export function flareGoesFlux(peakFlux: number, tS: number): number {
  return FLARE_BACKGROUND + peakFlux * flareShape(peakFlux, tS);
}

/** 衝撃相の強さ（0〜1）：立ち上がりの微分を最大で 1 に規格化（Neupert 効果）。極大の後は 0 */
export function flareImpulsive(peakFlux: number, tS: number): number {
  if (tS < 0) return 0;
  const { riseS } = flareTimescales(peakFlux);
  const tp = 2 * riseS;
  if (tS >= tp) return 0;
  const x = (tS - tp) / riseS;
  // d/dx e^(−x²) = −2x e^(−x²) の最大は x = −1/√2 で √2 e^(−1/2)
  return (-2 * x * Math.exp(-x * x)) / (Math.SQRT2 * Math.exp(-0.5));
}

/** 相：衝撃相（極大まで）→ 緩慢相（NOAA の終わり＝極大の半分まで）→ 減衰（2 % まで）→ 終わり */
export function flarePhase(peakFlux: number, tS: number): FlarePhase {
  if (tS < 0) return 'before';
  const { riseS } = flareTimescales(peakFlux);
  if (tS < 2 * riseS) return 'impulsive';
  const s = flareShape(peakFlux, tS);
  return s >= 0.5 ? 'gradual' : s >= 0.02 ? 'decay' : 'over';
}

/** 片側のリボンが離れる始めの速さ [km/s] */
export function ribbonSpeedKmS(peakFlux: number): number {
  return 15 * (Math.max(peakFlux, 1e-8) / X1) ** 0.25;
}

/** リボンの長さの半分 [km] */
export function ribbonHalfLengthKm(peakFlux: number): number {
  return Math.min(1.2e5, 4e4 * (Math.max(peakFlux, 1e-8) / X1) ** 0.25);
}

/** リボンの間隔の半分 [km]（= そのときできたループの高さ） */
export function ribbonHalfSepKm(peakFlux: number, tS: number): number {
  const t = Math.max(tS, 0);
  return RIBBON_START_KM + ribbonSpeedKmS(peakFlux) * RIBBON_TAU_S * (1 - Math.exp(-t / RIBBON_TAU_S));
}

/** 半径 rhoKm のループの年齢 [s]（リボンがそこにあった時刻から）。まだできていなければ null */
export function loopAgeS(peakFlux: number, rhoKm: number, tS: number): number | null {
  const vt = ribbonSpeedKmS(peakFlux) * RIBBON_TAU_S;
  const f = (rhoKm - RIBBON_START_KM) / vt;
  if (f < 0) return null;
  if (f >= 1) return null;
  const tf = -RIBBON_TAU_S * Math.log(1 - f);
  const age = tS - tf;
  return age < -1e-6 ? null : Math.max(age, 0);
}

/** ループの年齢 [s] → 各波長での光り方（0〜1）。シェーダー（sunShaders.ts）と同じ式 */
export const LOOP_COOLING = { xrayTauS: 600, uvPeakS: 1200, uvWidthS: 600, haPeakS: 2700, haWidthS: 900 } as const;
export function loopBandWeights(ageS: number): { xray: number; uv: number; ha: number } {
  const c = LOOP_COOLING;
  const g = (a: number, p: number, w: number) => Math.exp(-(((a - p) / w) ** 2));
  return { xray: Math.exp(-Math.max(ageS, 0) / c.xrayTauS), uv: g(ageS, c.uvPeakS, c.uvWidthS), ha: g(ageS, c.haPeakS, c.haWidthS) };
}

/**
 * フレアの終わり方（ユーザーの指摘 2026-12-12「打ち出したあとにピタッと消える」）。
 * 前は始まりから 6 時間で描くのをやめ、ループも終わりまで同じ割合でできていたので、時間を速めると一度に消えた。
 * ループのでき方はエネルギーの解放の速さ（軟 X 線の形、極大までは 1）に比例させ、描く終わりは
 * 極大 + 減衰の時間の 6 倍（形 < 0.3 %）+ 最後にできたループが Hα で冷えきる時間。終わりの 25 % でなめらかに 0 へ [APPROXIMATION]
 */
export function flareShowEndS(peakFlux: number): number {
  const { riseS, decayS } = flareTimescales(peakFlux);
  return 2 * riseS + 6 * decayS + LOOP_COOLING.haPeakS + 2 * LOOP_COOLING.haWidthS;
}

/** 描く明るさの薄め（1 → 0）。終わりの 75 % から終わりまで smoothstep */
export function flareFade(peakFlux: number, tS: number): number {
  const end = flareShowEndS(peakFlux);
  const x = Math.min(1, Math.max(0, (tS - 0.75 * end) / (0.25 * end)));
  return 1 - x * x * (3 - 2 * x);
}

/** 始まりから tS にできたループの重み（極大までは 1、その後は exp(−(t − t_peak) / τ_decay)） */
export function loopFormationWeight(peakFlux: number, tS: number): number {
  const { riseS, decayS } = flareTimescales(peakFlux);
  const tp = 2 * riseS;
  return tS <= tp ? 1 : Math.exp(-(tS - tp) / decayS);
}

/** 白色光の核の光球に対するコントラスト（衝撃相の極大で）。M5 未満は 0 */
export function whiteLightContrast(peakFlux: number): number {
  if (peakFlux < 5e-5) return 0;
  return Math.min(1.2, 0.5 * Math.log10(peakFlux / 5e-5));
}

export interface FlareState {
  phase: FlarePhase;
  goesFlux: number;
  /** 軟 X 線の形（0〜1）と衝撃相（0〜1） */
  shape: number;
  impulsive: number;
  ribbonHalfSepKm: number;
  ribbonHalfLengthKm: number;
  /** いちばん新しい（熱い）ループの高さ [km] */
  hotLoopHeightKm: number;
  /** 白色光の核の今のコントラスト */
  whiteLight: number;
}

/** 始まりから tS 後のフレアの状態（始まる前は null） */
export function flareState(peakFlux: number, tS: number): FlareState | null {
  if (tS < 0) return null;
  const s = ribbonHalfSepKm(peakFlux, tS);
  const imp = flareImpulsive(peakFlux, tS);
  return {
    phase: flarePhase(peakFlux, tS),
    goesFlux: flareGoesFlux(peakFlux, tS),
    shape: flareShape(peakFlux, tS),
    impulsive: imp,
    ribbonHalfSepKm: s,
    ribbonHalfLengthKm: ribbonHalfLengthKm(peakFlux),
    hotLoopHeightKm: s,
    whiteLight: whiteLightContrast(peakFlux) * imp,
  };
}

type V3 = readonly [number, number, number];
const norm3 = (v: V3): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross3 = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 活動領域の緯度 [deg]（活動帯 ±10〜30° の中ほど）と、磁気中性線の東西からの傾き [deg]（Joy の法則の向き）[ILLUSTRATIVE] */
export const FLARE_LAT_DEG = 15;
export const FLARE_PIL_TILT_DEG = 25;

/**
 * フレアの場所（恒星の中心からの単位ベクトル）と磁気中性線の向き（接線の単位ベクトル）。慣性系、+y が北。
 * 恒星から地球への向きを y の周りに offsetDeg 回した経度、緯度 FLARE_LAT_DEG（CME の向きの角度と同じ offset、ADR 0048）。
 */
export function flareSiteFrame(earthDir: V3, offsetDeg: number): { site: [number, number, number]; axis: [number, number, number] } {
  let h: V3 = [earthDir[0], 0, earthDir[2]];
  if (Math.hypot(h[0], h[2]) < 1e-9) h = [0, 0, 1];
  h = norm3(h);
  const o = (offsetDeg * Math.PI) / 180;
  const co = Math.cos(o);
  const so = Math.sin(o);
  const hx = co * h[0] + so * h[2];
  const hz = -so * h[0] + co * h[2];
  const la = (FLARE_LAT_DEG * Math.PI) / 180;
  const site = norm3([Math.cos(la) * hx, Math.sin(la), Math.cos(la) * hz]);
  const east = norm3(cross3([0, 1, 0], site));
  const north = cross3(site, east);
  const t = (FLARE_PIL_TILT_DEG * Math.PI) / 180;
  const axis = norm3([Math.cos(t) * east[0] + Math.sin(t) * north[0], Math.cos(t) * east[1] + Math.sin(t) * north[1], Math.cos(t) * east[2] + Math.sin(t) * north[2]]);
  return { site, axis };
}

/**
 * フレアを見る地点（恒星の中心からの単位ベクトル）：フレアの中心から角距離 deltaRad、磁気中性線に垂直な向きから betaRad 回した向き。
 * ループの並び（アーケード）を斜めから見渡せる [ILLUSTRATIVE]
 */
export function flareObserverDir(site: V3, axis: V3, deltaRad: number, betaRad: number): [number, number, number] {
  const across = cross3(site, axis);
  const cb = Math.cos(betaRad);
  const sb = Math.sin(betaRad);
  const d: V3 = [-(cb * across[0] + sb * axis[0]), -(cb * across[1] + sb * axis[1]), -(cb * across[2] + sb * axis[2])];
  const c = Math.cos(deltaRad);
  const s = Math.sin(deltaRad);
  return norm3([c * site[0] + s * d[0], c * site[1] + s * d[1], c * site[2] + s * d[2]]);
}
