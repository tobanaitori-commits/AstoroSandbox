import namedStarData from '../data/namedStars.json';
import dsoLabelData from '../data/dsoLabels.json';
import { translate, type Language } from '../i18n';

/**
 * 自動導入の目標（ADR 0056）：シーンの天体（ID）、固有名のある明るい星（HYG v4.1、scripts/buildNamedStars.py）、
 * 星雲・銀河・星団（OpenNGC、scripts/buildDsoLabels.py）。星と深宇宙天体の位置は J2000 の赤経・赤緯。
 * 文字の鍵：'body:3'・'star:Sirius'・'dso:M42'（UI とテレメトリで使う）。
 */
export type GotoTarget = { kind: 'body'; id: number } | { kind: 'star'; name: string } | { kind: 'dso'; id: string };

/** [HIP, 赤経 deg, 赤緯 deg, 等級, 英語名] */
export const GOTO_STARS = (namedStarData as [number, number, number, number, string][]).map(([, ra, dec, mag, name]) => ({ name, raDeg: ra, decDeg: dec, mag }));
/** [id, 赤経 deg, 赤緯 deg, 等級, 日本語名, 英語名] */
export const GOTO_DSOS = (dsoLabelData as [string, number, number, number, string, string][]).map(([id, ra, dec, mag, ja, en]) => ({ id, raDeg: ra, decDeg: dec, mag, ja, en }));

export function gotoTargetKey(t: GotoTarget): string {
  return t.kind === 'body' ? `body:${t.id}` : t.kind === 'star' ? `star:${t.name}` : `dso:${t.id}`;
}

export function parseGotoTarget(key: string): GotoTarget | null {
  const i = key.indexOf(':');
  if (i < 0) return null;
  const kind = key.slice(0, i);
  const rest = key.slice(i + 1);
  if (kind === 'body') {
    const id = Number(rest);
    return Number.isInteger(id) && id >= 0 ? { kind: 'body', id } : null;
  }
  if (kind === 'star') return GOTO_STARS.some((s) => s.name === rest) ? { kind: 'star', name: rest } : null;
  if (kind === 'dso') return GOTO_DSOS.some((d) => d.id === rest) ? { kind: 'dso', id: rest } : null;
  return null;
}

/** 星・深宇宙天体の赤経・赤緯（天体は null） */
export function gotoFixedTarget(t: GotoTarget): { raDeg: number; decDeg: number } | null {
  if (t.kind === 'star') return GOTO_STARS.find((s) => s.name === t.name) ?? null;
  if (t.kind === 'dso') return GOTO_DSOS.find((d) => d.id === t.id) ?? null;
  return null;
}

/** 星の名前（i18n の stars.{英語名}）・深宇宙天体の名前（「M42 オリオン大星雲」） */
export function gotoFixedName(t: GotoTarget, lang: Language): string {
  if (t.kind === 'star') return starName(t.name, lang);
  if (t.kind === 'dso') {
    const d = GOTO_DSOS.find((x) => x.id === t.id);
    if (!d) return t.id;
    const common = lang === 'ja' ? d.ja || d.en : d.en;
    if (!common) return d.id;
    return d.id === 'LMC' || d.id === 'SMC' ? common : `${d.id} ${common}`;
  }
  return '';
}

export function starName(name: string, lang: Language): string {
  return translate(lang, `stars.${name}`);
}
