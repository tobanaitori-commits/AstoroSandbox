import { AU, KM } from '../../world/units';

/**
 * 距離の目盛りの円（置く面の上、注視点が中心）：半径は表示の単位で 1・2・5 × 10^k のきりのよい値にして、
 * 円ごとに「1 au」のような値を重ね描きで出す（ユーザーの要望 2026-12-12）。単位は刻みの大きさで km・R☉・au・光年から選ぶ。
 * 長さはシミュレーションの単位（R☉）。
 */
export type GridUnit = 'km' | 'rsun' | 'au' | 'ly';

export const GRID_RING_COUNT = 7;

/** 1 光年 [R☉]（ユリウス年 × c） */
export const LIGHT_YEAR = 63241.077 * AU;

const UNIT_LEN: Record<GridUnit, number> = { km: KM, rsun: 1, au: AU, ly: LIGHT_YEAR };

export function gridUnitFor(step: number): GridUnit {
  if (step < 1e5 * KM) return 'km';
  if (step < 0.1 * AU) return 'rsun';
  if (step < 0.1 * LIGHT_YEAR) return 'au';
  return 'ly';
}

export interface GridRing {
  /** 半径 [R☉] */
  radius: number;
  /** 表示の単位での値 */
  value: number;
  unit: GridUnit;
}

/** step：目盛りの目安の間隔 [R☉]。最初の円は step の半分以上 */
export function gridRings(step: number, count = GRID_RING_COUNT): GridRing[] {
  const unit = gridUnitFor(step);
  const len = UNIT_LEN[unit];
  const s = step / len;
  const base = 10 ** Math.floor(Math.log10(s));
  const out: GridRing[] = [];
  for (let k = 0; out.length < count && k < 12; k++) {
    for (const m of [1, 2, 5]) {
      const value = Number((m * base * 10 ** k).toPrecision(6));
      if (value < s * 0.5 * (1 - 1e-9)) continue;
      if (out.length < count) out.push({ radius: value * len, value, unit });
    }
  }
  return out;
}

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

/** 目盛りの値の文字：0.001〜99 万はそのまま（3 桁ごとの区切り）、それ以外は「2×10⁶」 */
export function formatGridValue(v: number): string {
  if (v >= 1e6 || v < 1e-3) {
    const k = Math.floor(Math.log10(v) + 1e-9);
    const m = Number((v / 10 ** k).toPrecision(3));
    const exp = String(k).replace(/./g, (c) => SUP[c] ?? c);
    return m === 1 ? `10${exp}` : `${m}×10${exp}`;
  }
  return v >= 1000 ? v.toLocaleString('en-US') : String(v);
}
