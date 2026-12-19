/**
 * オーロラ（ADR 0047）。three.js 非依存。角度は [deg]（関数の引数・戻り値は名前に Deg / Rad）、高さ [km]、明るさ [kR]（キロレイリー）。
 * 座標は体固定の単位ベクトル [cos φ sin λ, sin φ, cos φ cos λ]（φ 緯度、λ 東経。rockyShaders の q、cloudAmount.standSiteBody と同じ）。
 *
 * - 地磁気：中心にある双極子。IGRF-14 の 2025.0 の 1 次の係数 g₁⁰・g₁¹・h₁¹ から地磁気の北極（80.8°N, 72.8°W）[APPROXIMATION：双極子だけ、年変化なし]
 * - 磁気地方時 MLT：地磁気の軸のまわりの、太陽からの経度差（正午 12 時、真夜中 0 時、東へ進むほど遅い時刻）[ESTABLISHED]
 * - オーロラの帯（オーバル）：赤道側の境の地磁気緯度は真夜中 66° − 2 Kp、正午 75° − Kp、その間は cos(2π MLT/24) でつなぐ。
 *   幅は真夜中 5 + 0.8 Kp、正午 2.5 + 0.3 Kp [deg]。Feldstein のオーバルの Kp による広がり（Holzworth & Meng 1975、Starkov 1994）の形を直線で写した値 [APPROXIMATION]
 * - 明るさ：オーバルの中の緑（OI 557.7 nm）の天頂方向の柱の明るさ I₀ = 1.2 × 10^(Kp/4.2) kR（Kp 0 で 1.2、Kp 4 で 10、Kp 9 で 165）。
 *   国際明るさ階級 IBC I〜IV（1・10・100・1000 kR）の静穏〜嵐の範囲 [APPROXIMATION]
 * - 高さ：緑は 110 km をピーク（下 σ 8 km・上 σ 35 km）、赤（OI 630.0 nm）は 230 km（下 40・上 80）、青（N₂⁺ 427.8 nm）は 108 km（下 6・上 20）。
 *   赤・青の比は緑の 0.15・0.25。嵐（Kp 5 以上）では赤道側に広い赤い光が足される [APPROXIMATION]
 */
export type V3 = [number, number, number];

/** IGRF-14 の 2025.0 の 1 次のガウス係数 [nT]（Alken et al. 2025、IGRF-14） */
export const IGRF_2025 = { g10: -29350.0, g11: -1410.3, h11: 4545.5 } as const;

/** 地磁気の北極（双極子の軸が北半球で地表と交わる点）の緯度・経度 [deg] */
export function geomagneticPoleDeg(c: { g10: number; g11: number; h11: number } = IGRF_2025): { latDeg: number; lonDeg: number } {
  const b0 = Math.hypot(c.g10, c.g11, c.h11);
  const colat = Math.acos(-c.g10 / b0);
  const lon = Math.atan2(-c.h11, -c.g11);
  return { latDeg: 90 - (colat * 180) / Math.PI, lonDeg: (lon * 180) / Math.PI };
}

export function bodyVector(latDeg: number, lonDeg: number): V3 {
  const p = (latDeg * Math.PI) / 180;
  const l = (lonDeg * Math.PI) / 180;
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
}

export const pole = geomagneticPoleDeg();
/** 地磁気の北極の体固定の向き */
export const MAG_POLE: V3 = bodyVector(pole.latDeg, pole.lonDeg);

/** 磁軸の傾き [deg]（0〜90）と経度 [deg] から磁気北極の体固定ベクトルを返す */
export function auroraPoleFromTiltDeg(tiltDeg: number, lonDeg = -72.8): V3 {
  return bodyVector(90 - Math.max(0, Math.min(90, tiltDeg)), lonDeg);
}

/** オーロラの発光色パレット（0: 地球型 O/N₂、1: 水素・ヘリウム巨大惑星、2: CO₂・薄大気、3: 氷惑星、4: 火山プラズマ・イオ） */
export const AURORA_PALETTE_CODE = { earth: 0, hydrogen: 1, co2: 2, iceGiant: 3, volcanic: 4 } as const;

/** オーロラの発生形態（0: 双極子オーバル、1: オフセット双極子、2: 地殻磁気異常パッチ、3: 夜側拡散・外気圏） */
export const AURORA_MODE_CODE = { dipole: 0, offset: 1, crustal: 2, diffuse: 3 } as const;

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 地磁気緯度 [deg]（u は単位ベクトル） */
export function magLatDeg(u: V3, poleVec: V3 = MAG_POLE): number {
  const m = norm(poleVec);
  return (Math.asin(Math.max(-1, Math.min(1, dot(u, m)))) * 180) / Math.PI;
}

/** 磁気地方時 [h]（0〜24）。sun は体固定の太陽の向き */
export function magLocalTime(u: V3, sun: V3, poleVec: V3 = MAG_POLE): number {
  const m = norm(poleVec);
  const sPerp: V3 = [sun[0] - m[0] * dot(sun, m), sun[1] - m[1] * dot(sun, m), sun[2] - m[2] * dot(sun, m)];
  const uPerp: V3 = [u[0] - m[0] * dot(u, m), u[1] - m[1] * dot(u, m), u[2] - m[2] * dot(u, m)];
  const sp = Math.hypot(...sPerp) > 1e-6 ? norm(sPerp) : [1, 0, 0] as V3;
  const pp = Math.hypot(...uPerp) > 1e-6 ? norm(uPerp) : sp;
  const phi = Math.atan2(dot(cross(sp, pp), m), dot(sp, pp));
  const t = 12 + (phi * 12) / Math.PI;
  return ((t % 24) + 24) % 24;
}

export const KP_RANGE = { min: 0, max: 9, default: 2 } as const;

/** 真夜中を 1、正午を 0 にする重み (1 + cos(2π MLT/24)) / 2 */
export function midnightWeight(mlt: number): number {
  return 0.5 * (1 + Math.cos((2 * Math.PI * mlt) / 24));
}

/** オーバルの赤道側・極側の境の地磁気緯度 [deg] */
export function ovalBoundsDeg(mlt: number, kp: number): { eqDeg: number; poleDeg: number } {
  const w = midnightWeight(mlt);
  const eq = 75 - kp + (66 - 2 * kp - (75 - kp)) * w;
  const width = 2.5 + 0.3 * kp + (5 + 0.8 * kp - (2.5 + 0.3 * kp)) * w;
  return { eqDeg: eq, poleDeg: eq + width };
}

/** I₀ = PEAK_KR_K0 × 10^(Kp / PEAK_KR_DECADE) */
export const PEAK_KR_K0 = 1.2;
export const PEAK_KR_DECADE = 4.2;
/** オーバルの中の緑の天頂方向の柱の明るさ [kR] */
export function peakGreenKr(kp: number): number {
  return PEAK_KR_K0 * 10 ** (kp / PEAK_KR_DECADE);
}

/** 高さの分布（片側ずつのガウス関数）。積分が 1 [1/km] になるように割る */
export interface EmissionProfile {
  peakKm: number;
  sigmaLowKm: number;
  sigmaHighKm: number;
}
export const PROFILE_GREEN: EmissionProfile = { peakKm: 110, sigmaLowKm: 8, sigmaHighKm: 35 };
export const PROFILE_RED: EmissionProfile = { peakKm: 230, sigmaLowKm: 40, sigmaHighKm: 80 };
export const PROFILE_BLUE: EmissionProfile = { peakKm: 108, sigmaLowKm: 6, sigmaHighKm: 20 };
export const RED_RATIO = 0.15;
export const BLUE_RATIO = 0.25;
/** 嵐（Kp 5 より上）の赤道側の広い赤い光：オーバルの緑の柱に対する比（Kp 9 で約 10 kR。低緯度の赤いオーロラは数〜数十 kR）[APPROXIMATION] */
export const STORM_RED_RATIO = 0.06;
/** 発光を調べる高さの範囲 [km] */
export const AURORA_BOTTOM_KM = 85;
export const AURORA_TOP_KM = 450;

export function profilePerKm(p: EmissionProfile, hKm: number): number {
  const s = hKm < p.peakKm ? p.sigmaLowKm : p.sigmaHighKm;
  const x = (hKm - p.peakKm) / s;
  return Math.exp(-x * x) / ((Math.sqrt(Math.PI) / 2) * (p.sigmaLowKm + p.sigmaHighKm));
}

/**
 * 地磁気緯度 obsDeg の地表から、高さ hKm の発光が地平線の上に見える一番遠いオーバルの地磁気緯度 [deg]（同じ磁気子午線の上）。
 * 地平線までの角距離 arccos(R/(R+h))
 */
export function horizonReachDeg(hKm: number, radiusKm = 6371): number {
  return (Math.acos(radiusKm / (radiusKm + hKm)) * 180) / Math.PI;
}

/** 赤い光の上の方（見える範囲の目安）[km] */
export const RED_SIGHT_KM = 300;
export type AuroraSight = 'equatorward' | 'overhead' | 'green' | 'red' | 'none';
/**
 * 真夜中（オーバルが最も赤道側）に、地磁気緯度 magLatDeg の地表から見えるオーロラ：赤道側の空（オーバルより極側にいる）、頭の上（オーバルの中）、
 * 極側の空に緑まで、赤だけ（地平線の近く）、見えない
 */
export function auroraSightAtMidnight(magLatDegVal: number, kp: number, radiusKm = 6371, hScale = 1): AuroraSight {
  const lat = Math.abs(magLatDegVal);
  const { eqDeg: eq, poleDeg } = ovalBoundsDeg(0, kp);
  if (lat > poleDeg) return 'equatorward';
  if (lat >= eq) return 'overhead';
  const r = Math.max(radiusKm, 50);
  if (eq - lat < horizonReachDeg(PROFILE_GREEN.peakKm * hScale, r)) return 'green';
  if (eq - lat < horizonReachDeg(RED_SIGHT_KM * hScale, r)) return 'red';
  return 'none';
}

function latLonFromBodyVec(u: V3): { latDeg: number; lonDeg: number } {
  const v = norm(u);
  return {
    latDeg: (Math.asin(Math.max(-1, Math.min(1, v[1]))) * 180) / Math.PI,
    lonDeg: (Math.atan2(v[0], v[2]) * 180) / Math.PI,
  };
}

/** 磁気北極または磁気南極の夜側オーロラ楕円直下の観測地（緯度・経度 [deg]） */
export function auroraTargetSite(poleVec: V3, sunBodyDir: V3, kp: number): { latDeg: number; lonDeg: number } {
  const m = norm(poleVec);
  const sl = Math.hypot(sunBodyDir[0], sunBodyDir[1], sunBodyDir[2]);
  const s: V3 = sl > 1e-6 ? [sunBodyDir[0] / sl, sunBodyDir[1] / sl, sunBodyDir[2] / sl] : [0, 0, 1];
  const sDotM = dot(s, m);
  let anti: V3 = [-s[0] + m[0] * sDotM, -s[1] + m[1] * sDotM, -s[2] + m[2] * sDotM];
  if (Math.hypot(...anti) < 1e-4) {
    const alt: V3 = Math.abs(m[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    anti = cross(m, alt);
  }
  anti = norm(anti);
  const b = ovalBoundsDeg(0, Math.max(0, Math.min(9, kp)));
  const latRad = (Math.min(86, b.eqDeg + 0.45 * (b.poleDeg - b.eqDeg)) * Math.PI) / 180;
  const sinL = Math.sin(latRad);
  const cosL = Math.cos(latRad);
  const northPt = norm([m[0] * sinL + anti[0] * cosL, m[1] * sinL + anti[1] * cosL, m[2] * sinL + anti[2] * cosL]);
  const southPt = norm([-m[0] * sinL + anti[0] * cosL, -m[1] * sinL + anti[1] * cosL, -m[2] * sinL + anti[2] * cosL]);
  const u = dot(northPt, s) <= dot(southPt, s) ? northPt : southPt;
  return latLonFromBodyVec(u);
}

/**
 * 体固定の太陽方向から見やすい昼側（太陽高度 35° 前後の斜光）の観測地を返す。keepLatDeg を渡すとその緯度を保ち、
 * 経度だけ午後の太陽高度 35°（南中で届かなければ南中）の所へ動かす（極夜なら南中 20° の緯度まで寄せる）
 */
export function daylightTargetSite(sunBodyDir: V3, keepLatDeg?: number): { latDeg: number; lonDeg: number } {
  const sl = Math.hypot(sunBodyDir[0], sunBodyDir[1], sunBodyDir[2]);
  const s: V3 = sl > 1e-6 ? [sunBodyDir[0] / sl, sunBodyDir[1] / sl, sunBodyDir[2] / sl] : [0, 0, 1];
  if (keepLatDeg !== undefined && Number.isFinite(keepLatDeg)) {
    // 今の緯度を保つ（季節がそのまま：12 月の北緯 35° は冬の昼。以前は太陽直下点の近くへ飛び、12 月は赤道の入道雲の中に立った。
    // ユーザーの指摘 2026-12-19）。南中高度 90° − |φ − δ| が 20° に届かない（極夜）ときだけ、届く緯度まで寄せる。
    // 太陽高度 h = min(35°, 南中高度) の午後の時角 H：sin h = sin φ sin δ + cos φ cos δ cos H [ESTABLISHED、球面三角]
    const D = Math.PI / 180;
    const sub = latLonFromBodyVec(s);
    const dec = sub.latDeg;
    let lat = Math.max(-89, Math.min(89, keepLatDeg));
    if (90 - Math.abs(lat - dec) < 20) lat = dec + Math.sign(lat - dec || 1) * 70;
    const noon = 90 - Math.abs(lat - dec);
    const h = Math.min(35, noon) * D;
    const den = Math.cos(lat * D) * Math.cos(dec * D);
    const cosH = den > 1e-9 ? (Math.sin(h) - Math.sin(lat * D) * Math.sin(dec * D)) / den : 1;
    const H = Math.acos(Math.max(-1, Math.min(1, cosH))) / D;
    let lon = sub.lonDeg + H;
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    return { latDeg: lat, lonDeg: lon };
  }
  const upRef: V3 = Math.abs(s[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const tangent = norm(cross(upRef, s));
  const u = norm([s[0] * 0.72 + tangent[0] * 0.55 + upRef[0] * 0.25, s[1] * 0.72 + tangent[1] * 0.55 + upRef[1] * 0.25, s[2] * 0.72 + tangent[2] * 0.55 + upRef[2] * 0.25]);
  return latLonFromBodyVec(u);
}

// ── 形と動き（ADR 0077）────────────────────────────────────────────

/** 発光の構造の基準の高さ [km]（弧の位置・光線の模様はこの高さの足元で決め、磁力線に沿って上下に伸ばす） */
export const FOOTPRINT_REF_KM = 110;

/**
 * 双極子の磁力線 r = L cos²λ に沿って、高さ hKm・地磁気緯度 magLatDeg の点を基準の高さの足元の地磁気緯度へ写す [ESTABLISHED]。
 * cos²λ₀ = cos²λ (R + h₀) / (R + h)。上の点ほど赤道側に傾くので、カーテンは磁力線に沿って傾き、
 * 光線は真下から見上げると磁気天頂（伏角の向き）に集まる（コロナ型）
 */
export function footprintMagLatDeg(magLatDeg: number, hKm: number, radiusKm = 6371, refKm = FOOTPRINT_REF_KM): number {
  const c = Math.cos((magLatDeg * Math.PI) / 180);
  const c0 = Math.min(1, c * Math.sqrt((radiusKm + refKm) / (radiusKm + hKm)));
  return Math.sign(magLatDeg || 1) * ((Math.acos(c0) * 180) / Math.PI);
}

/** 双極子の伏角 [deg]（tan I = 2 tan λ）。磁気天頂の天頂からの角は 90° − I */
export function dipDeg(magLatDeg: number): number {
  return (Math.atan(2 * Math.tan((magLatDeg * Math.PI) / 180)) * 180) / Math.PI;
}

/**
 * 降り込む電子の特性エネルギー [keV]（マクスウェル分布の E₀）[APPROXIMATION：典型の値]。
 * 拡散オーロラ（プラズマシートの電子）数 keV、弧は赤道側ほど硬く極側ほど柔らかい（逆 V 型の加速）、
 * 脈動オーロラは 10 keV を超える硬い電子（下の縁が 90 km 台）、昼の側（カスプ）は 0.1〜0.5 keV の柔らかい電子（赤）
 */
export const E0_DIFFUSE_KEV = 5;
export const E0_ARCS_KEV = [6, 3, 1.5] as const;
export const E0_PULSATING_KEV = 12;
/** 昼の側でエネルギーに掛ける比（正午で E0_NOON_FACTOR、真夜中で 1） */
export const E0_NOON_FACTOR = 0.1;

/**
 * サブストームの 1 周（実際は 2〜3 時間を 6 分に縮めた [ILLUSTRATIVE]）。時間は描画の時計 [s]（実時間）。
 * 成長相：弧が静かに赤道側へずれる。拡大相（オンセット）：真夜中の少し前（磁気地方時 23 時）で急に明るくなり、
 * 明るい領域が極側と東西に広がり、ひだ・渦・光線が速く動く。回復相：明るさが戻り、朝の側に脈動オーロラ。
 */
export const SUBSTORM_GROWTH_S = 150;
export const SUBSTORM_EXPANSION_S = 90;
export const SUBSTORM_RECOVERY_S = 120;
export const SUBSTORM_CYCLE_S = SUBSTORM_GROWTH_S + SUBSTORM_EXPANSION_S + SUBSTORM_RECOVERY_S;
/** オンセットの立ち上がりの時定数 [s] */
export const SUBSTORM_RISE_S = 6;
/** 明るくなる領域の中心の磁気地方時 [h] */
export const SUBSTORM_CENTER_MLT = 23;

export type SubstormPhase = 'growth' | 'expansion' | 'recovery';
export interface SubstormState {
  phase: SubstormPhase;
  /** 相の中の進み 0〜1 */
  s: number;
  /** 明るくなる領域の中心での明るさの倍率 */
  boost: number;
  /** 明るくなる領域の東西の半幅 [h]（磁気地方時） */
  halfWidthH: number;
  /** 明るくなる領域でオーバルが極側へ広がる角 [deg] */
  polewardDeg: number;
  /** 動きの激しさ 0〜1（ひだの深さ・光線の流れの速さ） */
  activity: number;
  /** 脈動オーロラの強さ 0〜1（朝の側） */
  pulsation: number;
  /** 成長相で弧が赤道側へずれる角 [deg]（負が赤道側） */
  eqShiftDeg: number;
}

/** サブストームの大きさ（Kp 0 で 0.4、Kp 4 で 1、Kp 9 で 1.75）[ILLUSTRATIVE] */
export function substormAmplitude(kp: number): number {
  return 0.4 + 0.15 * Math.max(0, kp);
}

/** 描画の時計 tSec [s] のサブストームの状態。各相の境で値は続いている（オンセットの activity だけ跳ぶ） */
export function substormState(tSec: number, kp: number): SubstormState {
  const a = substormAmplitude(kp);
  const t = ((tSec % SUBSTORM_CYCLE_S) + SUBSTORM_CYCLE_S) % SUBSTORM_CYCLE_S;
  const pole = 2 + 2 * a;
  if (t < SUBSTORM_GROWTH_S) {
    const s = t / SUBSTORM_GROWTH_S;
    return { phase: 'growth', s, boost: 1, halfWidthH: 1, polewardDeg: 0, activity: 0.15, pulsation: 1 - s, eqShiftDeg: -1.5 * s };
  }
  if (t < SUBSTORM_GROWTH_S + SUBSTORM_EXPANSION_S) {
    const s = (t - SUBSTORM_GROWTH_S) / SUBSTORM_EXPANSION_S;
    const rise = 1 - Math.exp(-(s * SUBSTORM_EXPANSION_S) / SUBSTORM_RISE_S);
    return {
      phase: 'expansion',
      s,
      boost: 1 + 2 * a * rise * (1 - 0.25 * s),
      halfWidthH: 1 + 3 * s,
      polewardDeg: pole * Math.sqrt(s),
      activity: 1,
      pulsation: 0,
      eqShiftDeg: -1.5 * (1 - s),
    };
  }
  const s = (t - SUBSTORM_GROWTH_S - SUBSTORM_EXPANSION_S) / SUBSTORM_RECOVERY_S;
  const p = Math.min(1, s / 0.3);
  return {
    phase: 'recovery',
    s,
    boost: 1 + 1.5 * a * (1 - s) ** 2,
    halfWidthH: 4,
    polewardDeg: pole * (1 - s),
    activity: 0.15 + 0.85 * (1 - s),
    pulsation: p * p * (3 - 2 * p),
    eqShiftDeg: 0,
  };
}
