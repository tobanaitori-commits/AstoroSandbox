import { MOONS, meanLookAlbedo, type MoonId } from './moonLooks';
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

/** 見分けられる衛星（ADR 0051・0058）。closeRouting.knownMoonOf が質量と半径で見分ける */
export type KnownMoon = MoonId;
/**
 * 幾何アルベド p（V）と色（輝度で割る前の比）：衛星の見た目の表（moonLooks.ts）から。
 * ガリレオ衛星の p は NSSDCA の平均の衝の等級を直径から再現する値（ADR 0051）[ESTABLISHED]、ほかは JPL の衛星の物理定数 [ESTABLISHED]。
 * 色は地表の平均のアルベドの比 [APPROXIMATION]
 */
export const KNOWN_MOON_LOOK: Record<KnownMoon, { p: number; color: [number, number, number] }> = Object.fromEntries(
  MOONS.map((m) => {
    const a = meanLookAlbedo(m.look);
    const mx = Math.max(a[0], a[1], a[2]) || 1;
    return [m.id, { p: m.p, color: [a[0] / mx, a[1] / mx, a[2] / mx] as [number, number, number] }];
  }),
) as Record<KnownMoon, { p: number; color: [number, number, number] }>;
/** 月と同じ反射（Lommel–Seeliger と衝効果、rockyShaders の sf_skyBodies）の円盤の満ちた形の平均の明るさは、アルベドの 2/1.1 倍 */
const LUNAR_FULL_GAIN = 2 / 1.1;

/**
 * 見え方：反射の形と、輝度 1 あたりの色を掛けたアルベド（線形）、点で描くときの幾何アルベド geometric
 * （見かけの等級と点の光の量に使う。知らない天体は今までどおりアルベドの平均）
 */
export function skyBodyLook(
  view: CloseKind | null,
  regime: PlanetRegime | null,
  earth: boolean,
  moon = false,
  map: PlanetMap | null = null,
  known: KnownMoon | null = null,
): { mode: SkyBodyMode; albedo: [number, number, number]; geometric: number } {
  const look = skyBodyLookBase(view, regime, earth, moon, map, known);
  if (known) return { ...look, geometric: KNOWN_MOON_LOOK[known].p };
  return { ...look, geometric: (look.albedo[0] + look.albedo[1] + look.albedo[2]) / 3 };
}

function skyBodyLookBase(
  view: CloseKind | null,
  regime: PlanetRegime | null,
  earth: boolean,
  moon: boolean,
  map: PlanetMap | null,
  known: KnownMoon | null,
): { mode: SkyBodyMode; albedo: [number, number, number] } {
  if (known) {
    // 円盤の満ちた形の平均の明るさが幾何アルベドになるように
    const k = KNOWN_MOON_LOOK[known];
    const lum = 0.2126 * k.color[0] + 0.7152 * k.color[1] + 0.0722 * k.color[2];
    const s = k.p / LUNAR_FULL_GAIN / lum;
    return { mode: 'lunar', albedo: [k.color[0] * s, k.color[1] * s, k.color[2] * s] };
  }
  if (earth) return { mode: 'earth', albedo: [0.3, 0.3, 0.3] };
  // 地図のある惑星（ADR 0050）。アルベドは照らす光・点の等級に使う平均の値（幾何アルベドの目安：火星 0.17、木星 0.54、土星 0.50）[APPROXIMATION]
  if (map === 'mars') return { mode: 'mars', albedo: [0.25, 0.15, 0.1] };
  if (map === 'jupiter') return { mode: 'jupiter', albedo: [0.58, 0.54, 0.47] };
  if (map === 'saturn') return { mode: 'saturn', albedo: [0.58, 0.5, 0.38] };
  // 天王星・海王星（ADR 0058）：幾何アルベド 0.51・0.44、色は Irwin et al. (2024) の見た目の色の目安 [APPROXIMATION]
  if (map === 'uranus') return { mode: 'lambert', albedo: [0.42, 0.62, 0.66] };
  if (map === 'neptune') return { mode: 'lambert', albedo: [0.28, 0.45, 0.66] };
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

/**
 * 点にしか見えない天体の光の量（ADR 0051）：円盤の平均の明るさ p·SUN_E × 立体角 π sin²β × 位相関数 Φ(α)（Φ(0) = 1）。
 * 単位は空の円盤と同じ SUN_E（観測者のところの恒星の照度で照らす表示の約束。恒星からの距離の 2 乗では暗くしない）。
 * 望遠鏡で画素が小さくなると、星の表示の尺度（画素の明るさが等級で決まる）では木星の面に比べて衛星が暗すぎて見えなかった
 */
export function skyPointFlux(p: number, sinBeta: number, phase: number): number {
  return Math.PI * p * Math.max(phase, 0) * sinBeta * sinBeta;
}

/**
 * 球（半径 r）の影の中の明るさ（ADR 0051）：影の軸からの距離 dPerp、球の後ろの奥行き t（光の向きに測る。負なら球の前で影はない）、
 * その位置での恒星の見かけの半径 θ。本影の半径 r − tθ、半影の外の半径 r + tθ（小さい角の近似）[ESTABLISHED]。
 * 本影が届かない（金環の形の）ときの中心は、恒星の円盤を覆う割合 (r / tθ)² だけ暗い。半影の中は smoothstep [APPROXIMATION]。
 * rockyShaders の sf_sphereShadow と同じ式
 */
export function sphereShadowLight(dPerp: number, t: number, r: number, theta: number): number {
  if (!(t > 0)) return 1;
  const pen = t * theta;
  const ru = r - pen;
  const rp = r + pen;
  if (dPerp >= rp) return 1;
  const deep = ru > 0 ? 0 : 1 - Math.min(1, (r / pen) ** 2);
  const inner = Math.abs(ru);
  if (dPerp <= inner) return deep;
  const s = (dPerp - inner) / (rp - inner);
  return deep + (1 - deep) * s * s * (3 - 2 * s);
}

/**
 * 点の天体が空の円盤の手前か（ADR 0051）：向き dir（単位）・距離 dist の点に重なる円盤のうち、点より近いものがあれば奥（隠れる）。
 * 衛星が木星の前を通る（経過）ときは手前に描き、後ろに回る（掩蔽）ときは隠す。重ならなければ手前（どちらでも同じ）
 */
export function pointInFront(
  dir: readonly number[],
  dist: number,
  disks: readonly { pos: readonly number[]; radius: number }[],
  observer: readonly number[] = [0, 0, 0],
): boolean {
  for (const b of disks) {
    const d = [b.pos[0] - observer[0], b.pos[1] - observer[1], b.pos[2] - observer[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    if (!(l < dist)) continue;
    const c = (d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2]) / l;
    const sep = Math.acos(Math.max(-1, Math.min(1, c)));
    if (sep <= Math.asin(Math.min(1, b.radius / l))) return false;
  }
  return true;
}
