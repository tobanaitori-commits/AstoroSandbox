/**
 * sandbox 恒星進化再生の段階別時間スケール・激しい遷移活動モデル [APPROXIMATION / ILLUSTRATIVE]。three.js 非依存。
 *
 * - 時間スケール：各段階（主系列・赤色巨星・ヘリウム閃光・AGB 熱パルス・惑星状星雲・赤色超巨星）の区間の長さに応じて
 *   画面数秒で通過する年/秒を自動決定する。これにより数十億年の主系列から数万年の惑星状星雲まで連続観察できる。
 * - 遷移活動：ヘリウム閃光（縮退核の暴走点火）、AGB 熱パルス脈動（半径・光度の脈動）、スーパーウィンド外層放出殻、
 *   および中心星の高温化（12,000 K → 45,000 K）に伴う惑星状星雲の電離強度と広がり [R☉] を返す。
 */
import { AU } from '../world/units';
import type { NewBodySpec } from '../world/bodies';
import { TYPICAL_NEUTRON_STAR_MASS, stellarFate } from './phaseTransitions';
import {
  NEUTRON_STAR_RADIUS_KM,
  stellarStateAt,
  trackEndAge,
  trackSegment,
  type StellarPhaseId,
  type StellarTrack,
} from './stellarEvolution';

export type TransitionEventId =
  | 'steady_ms'
  | 'shell_ignition'
  | 'rgb_expansion'
  | 'helium_flash'
  | 'core_helium'
  | 'agb_thermal_pulses'
  | 'nebula_ionization'
  | 'white_dwarf_cooling'
  | 'rsg_shell_burning'
  | 'supernova_ns'
  | 'core_collapse_bh';

export interface StellarTransitionActivity {
  event: TransitionEventId;
  /** 0..1: ヘリウム閃光バースト強度 */
  flashStrength: number;
  /** 脈動による半径倍率（1.0 前後） */
  pulseRadiusFactor: number;
  /** 脈動による光度倍率 */
  pulseLumFactor: number;
  /** 0..1: RGB 先端〜AGB スーパーウィンド外層放出殻の強度 */
  windStrength: number;
  /** 0..1: 惑星状星雲の電離強度 */
  nebulaIonization: number;
  /** 放出殻・惑星状星雲の基準半径 [R☉] */
  nebulaRadiusSolar: number;
}

const SEGMENT_SCREEN_S: Partial<Record<StellarPhaseId, number>> = {
  ms: 5.0,
  subgiant: 4.0,
  hertzsprung_gap: 4.5,
  rgb: 3.5,
  core_he: 4.0,
  agb: 4.5,
  post_agb: 5.0,
  rsg: 4.5,
  white_dwarf: 5.0,
};
const DEFAULT_SEGMENT_SCREEN_S = 4.0;
const HELIUM_FLASH_SCREEN_S = 4.5;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  if (!(e1 > e0)) return x >= e1 ? 1 : 0;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function effectiveEndAge(track: StellarTrack, maxAgeYr?: number): number {
  const trackMax = trackEndAge(track);
  return maxAgeYr !== undefined && Number.isFinite(maxAgeYr) ? Math.min(trackMax, maxAgeYr) : trackMax;
}

function segmentIndexFor(track: StellarTrack, ageYr: number, endAge: number): number {
  const p = track.points;
  const clamped = Math.max(p[0].ageYr, Math.min(endAge, ageYr));
  let idx = trackSegment(track, clamped);
  // maxAgeYr 上限に達している場合は直前の有効区間を返す
  while (idx > 0 && p[idx].ageYr >= endAge) idx--;
  return idx;
}

function segmentDurationS(track: StellarTrack, seg: number): number {
  const p = track.points;
  if (p[seg].marker === 'rgbTip' && p[seg + 1]?.marker === 'heIgnition') return HELIUM_FLASH_SCREEN_S;
  return SEGMENT_SCREEN_S[p[seg].phase] ?? DEFAULT_SEGMENT_SCREEN_S;
}

/** 指定年齢における自動時間スケール [年 / 画面秒] */
export function evolutionTimeScaleYrPerSec(
  track: StellarTrack,
  ageYr: number,
  speedMult = 1,
  maxAgeYr?: number,
): number {
  const endAge = effectiveEndAge(track, maxAgeYr);
  const p = track.points;
  if (p.length < 2 || !(endAge > p[0].ageYr)) return 0;
  const i = segmentIndexFor(track, ageYr, endAge);
  const span = Math.max(1e-6, Math.min(endAge, p[i + 1].ageYr) - p[i].ageYr);
  const dur = segmentDurationS(track, i);
  const k = Number.isFinite(speedMult) && speedMult > 0 ? speedMult : 1;
  return (span / dur) * k;
}

/** 段階ごとの時間倍率で dtScreen [s] 分だけ恒星年齢を進める */
export function advanceStellarAge(
  track: StellarTrack,
  ageYr: number,
  dtScreen: number,
  speedMult = 1,
  maxAgeYr?: number,
): { ageYr: number; rateYrPerSec: number; finished: boolean } {
  const p = track.points;
  const minAge = p[0]?.ageYr ?? 0;
  const endAge = effectiveEndAge(track, maxAgeYr);
  let cur = Number.isFinite(ageYr) ? Math.max(minAge, Math.min(endAge, ageYr)) : minAge;
  if (!(dtScreen > 0) || cur >= endAge) {
    return {
      ageYr: cur,
      rateYrPerSec: evolutionTimeScaleYrPerSec(track, cur, speedMult, maxAgeYr),
      finished: cur >= endAge,
    };
  }
  let rest = dtScreen;
  let lastRate = evolutionTimeScaleYrPerSec(track, cur, speedMult, maxAgeYr);
  let guard = 0;
  while (rest > 1e-12 && cur < endAge && guard++ < 64) {
    const seg = segmentIndexFor(track, cur, endAge);
    const segEnd = Math.min(endAge, p[seg + 1].ageYr);
    const rate = evolutionTimeScaleYrPerSec(track, cur, speedMult, maxAgeYr);
    if (!(rate > 0)) break;
    lastRate = rate;
    const dtToEnd = (segEnd - cur) / rate;
    if (rest >= dtToEnd) {
      cur = segEnd;
      rest -= dtToEnd;
    } else {
      cur += rest * rate;
      rest = 0;
    }
  }
  if (cur >= endAge) cur = endAge;
  return {
    ageYr: cur,
    rateYrPerSec: lastRate,
    finished: cur >= endAge,
  };
}

/** 現在の年齢・表示時計に応じた遷移イベント・脈動・放出殻・電離星雲の強度を計算する */
export function stellarTransitionActivity(
  track: StellarTrack,
  ageYr: number,
  visualTimeS: number,
): StellarTransitionActivity {
  const st = stellarStateAt(track, ageYr);
  const pts = track.points;
  const findPtIdx = (marker: string) => pts.findIndex((pt) => pt.marker === marker);
  const rgbTipIdx = findPtIdx('rgbTip');
  const heIgnIdx = findPtIdx('heIgnition');
  const agbTipIdx = findPtIdx('agbTip');
  const pnIdx = findPtIdx('planetaryNebula');
  const wdIdx = findPtIdx('whiteDwarf');

  // 1. ヘリウム閃光（rgbTip 直前から heIgnition 直後にかけてのバースト）
  let flashStrength = 0;
  if (rgbTipIdx > 0 && heIgnIdx > rgbTipIdx) {
    const rgbTipAge = pts[rgbTipIdx].ageYr;
    const heIgnAge = pts[heIgnIdx].ageYr;
    const prevAge = pts[rgbTipIdx - 1].ageYr;
    const nextAge = pts[Math.min(pts.length - 1, heIgnIdx + 1)].ageYr;
    const riseStart = rgbTipAge - 0.15 * (rgbTipAge - prevAge);
    const fallEnd = heIgnAge + 0.25 * (nextAge - heIgnAge);
    if (ageYr >= riseStart && ageYr <= fallEnd) {
      if (ageYr < rgbTipAge) flashStrength = smoothstep(riseStart, rgbTipAge, ageYr);
      else if (ageYr <= heIgnAge) flashStrength = 1;
      else flashStrength = 1 - smoothstep(heIgnAge, fallEnd, ageYr);
    }
  }

  // 2. AGB 熱パルス脈動 / RGB・RSG の大規模対流脈動
  let amp = 0;
  if (st.phase === 'agb') amp = 0.22;
  else if (st.phase === 'post_agb' && st.teffK < 15000) amp = 0.12;
  else if ((st.phase === 'rgb' && st.luminositySolar > 100) || st.phase === 'rsg') amp = 0.07;

  const wave = 0.72 * Math.sin(visualTimeS * 2.6) + 0.28 * Math.sin(visualTimeS * 5.2 + 0.6);
  const pulseRadiusFactor = amp > 0 ? 1 + amp * wave : 1;
  const pulseLumFactor = amp > 0 ? Math.max(0.45, 1 + 1.8 * amp * wave) : 1;

  // 3. 惑星状星雲の電離点火・拡散（AGB 終端後に輝きだし、惑星状星雲を経て白色矮星までに星間空間へ散逸）
  let nebulaIonization = 0;
  let nebulaRadiusSolar = 0;
  if (wdIdx >= 0 && (ageYr >= pts[wdIdx].ageYr || st.phase === 'white_dwarf')) {
    nebulaIonization = 0;
    nebulaRadiusSolar = 0;
  } else if (agbTipIdx >= 0 && ageYr >= pts[agbTipIdx].ageYr) {
    const agbTipAge = pts[agbTipIdx].ageYr;
    const pnAge = pnIdx > agbTipIdx ? pts[pnIdx].ageYr : agbTipAge + 3e4;
    const wdAge = wdIdx > pnIdx ? pts[wdIdx].ageYr : pnAge + 3e4;
    const ion = smoothstep(12000, 45000, st.teffK);
    if (ageYr <= pnAge) {
      const span = Math.max(1e3, pnAge - agbTipAge);
      const frac = clamp01((ageYr - agbTipAge) / span);
      nebulaRadiusSolar = AU * (1.1 + 2.4 * Math.sqrt(Math.max(frac, 0.05)));
      nebulaIonization = ion;
    } else {
      const dispFrac = clamp01((ageYr - pnAge) / Math.max(1e3, wdAge - pnAge));
      nebulaRadiusSolar = AU * (3.5 + 20.5 * dispFrac);
      nebulaIonization = ion * (1 - smoothstep(0.0, 1.0, dispFrac));
    }
  }

  // 4. スーパーウィンド外層放出殻（惑星状星雲が始まると散り、白矮星で消滅）
  let windStrength = 0;
  if (st.phase === 'rgb' && st.logL > 2.2) {
    windStrength = 0.45 * smoothstep(2.2, 3.4, st.logL);
  } else if (st.phase === 'agb') {
    windStrength = 0.55 + 0.45 * smoothstep(1.7, 3.6, st.logL);
  } else if (st.phase === 'post_agb') {
    windStrength = pnIdx >= 0 && ageYr >= pts[pnIdx].ageYr ? 0 : 0.85 * (1 - smoothstep(0.05, 0.7, nebulaIonization));
  } else if (st.phase === 'rsg') {
    windStrength = 0.65;
  }
  if (windStrength > 0 && nebulaRadiusSolar <= 0) {
    nebulaRadiusSolar = Math.max(st.radiusSolar * 3.2, 0.5 * AU);
  }

  let event: TransitionEventId = 'steady_ms';
  if (flashStrength > 0.35) event = 'helium_flash';
  else if (st.phase === 'white_dwarf') event = 'white_dwarf_cooling';
  else if (nebulaIonization > 0.12 || st.phase === 'post_agb') event = 'nebula_ionization';
  else if (st.phase === 'agb') event = 'agb_thermal_pulses';
  else if (st.phase === 'core_he') event = 'core_helium';
  else if (st.phase === 'rgb') event = 'rgb_expansion';
  else if (st.phase === 'subgiant' || st.phase === 'hertzsprung_gap') event = 'shell_ignition';
  else if (st.phase === 'rsg') event = 'rsg_shell_burning';

  return {
    event,
    flashStrength,
    pulseRadiusFactor,
    pulseLumFactor,
    windStrength,
    nebulaIonization,
    nebulaRadiusSolar,
  };
}

/** 自動時間スケール [年/秒] を日本語・英語の読みやすい表記に */
export function formatEvolutionRate(rateYrPerSec: number, lang: 'ja' | 'en'): string {
  if (!(rateYrPerSec > 0) || !Number.isFinite(rateYrPerSec)) return '—';
  if (lang === 'ja') {
    if (rateYrPerSec >= 1e8) return `${(rateYrPerSec / 1e8).toFixed(1)} 億年/秒`;
    if (rateYrPerSec >= 1e4) return `${(rateYrPerSec / 1e4).toFixed(1)} 万年/秒`;
    if (rateYrPerSec >= 10) return `${Math.round(rateYrPerSec).toLocaleString('en-US')} 年/秒`;
    return `${rateYrPerSec.toFixed(1)} 年/秒`;
  }
  if (rateYrPerSec >= 1e9) return `${(rateYrPerSec / 1e9).toFixed(2)} Gyr/s`;
  if (rateYrPerSec >= 1e6) return `${(rateYrPerSec / 1e6).toFixed(1)} Myr/s`;
  if (rateYrPerSec >= 1e3) return `${(rateYrPerSec / 1e3).toFixed(1)} kyr/s`;
  return `${(rateYrPerSec >= 10 ? Math.round(rateYrPerSec) : rateYrPerSec.toFixed(1)).toLocaleString('en-US')} yr/s`;
}

/** 初期質量に応じた重力崩壊・超新星後のコンパクト天体仕様（8 M☉ 未満の白色矮星はトラック終端で連続移行するため null） */
export function collapseRemnantSpec(initialMassSolar: number, baseName: string): NewBodySpec | null {
  const fate = stellarFate(initialMassSolar);
  if (fate.remnant === 'black_hole') {
    const mass = Math.max(3, Math.min(25, Number((0.4 * initialMassSolar).toFixed(1))));
    return {
      class: 'black_hole',
      name: baseName ? `${baseName} (BH)` : '',
      mass,
      spin: 0.5,
      disk: 1,
      diskTiltDeg: 0,
      jet: 0,
    };
  }
  if (fate.remnant === 'neutron_star') {
    return {
      class: 'neutron_star',
      name: baseName ? `${baseName} (NS)` : '',
      mass: TYPICAL_NEUTRON_STAR_MASS,
      radiusKm: NEUTRON_STAR_RADIUS_KM,
      spinHz: 30,
      magneticTiltDeg: 45,
    };
  }
  return null;
}

/** 超新星爆発・重力崩壊の閃光と膨張衝撃波シェルの演出強度 */
export function collapseBurstVisual(
  elapsedS: number,
  startRadiusSolar: number,
  durationS = 14,
): { flashStrength: number; nebulaIonization: number; nebulaRadiusSolar: number; active: boolean } {
  if (!(elapsedS >= 0) || elapsedS >= durationS) {
    return { flashStrength: 0, nebulaIonization: 0, nebulaRadiusSolar: 0, active: false };
  }
  const t = elapsedS / durationS;
  return {
    flashStrength: Math.exp(-elapsedS / 1.4),
    nebulaIonization: Math.sin(t * Math.PI) * (1 - 0.35 * t),
    nebulaRadiusSolar: Math.max(startRadiusSolar, 0.5 * AU) + 22 * AU * Math.pow(t, 0.7),
    active: true,
  };
}
