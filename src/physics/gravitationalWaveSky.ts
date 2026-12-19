/**
 * 重力波で見る空（ADR 0090）：連星ごとの歪みの振幅と周波数。
 *
 * 単位：サンドボックスの単位（G = 1、質量 M☉、長さ R☉、光速 C、ADR 0016）。周波数は Hz。
 * 円軌道の連星の四重極放射の振幅（向きで平均しない、真上から見たときの最大）：
 *   h₀ = 4 G² m₁ m₂ / (c⁴ a D)（Maggiore 2008『Gravitational Waves Vol. 1』式 4.31 を軌道長半径 a で書いたもの）。
 *   周波数 f_GW = 2 f_orb = (1/π) √(G M / a³)。
 * 楕円軌道・向き（傾き）・赤方偏移は入れない。a はそのときの距離（楕円でも瞬間の値）[APPROXIMATION]。
 * 観測者が波長 λ = c / f より近いときは「近接場」で、波としての式は成り立たない（表示では印を付ける）。
 */

import { C, T0_SECONDS } from '../world/units';

/** 歪みの振幅 h₀（無次元） */
export function gwStrainAmplitude(m1: number, m2: number, separation: number, distance: number): number {
  if (!(m1 > 0) || !(m2 > 0) || !(separation > 0) || !(distance > 0)) return 0;
  return (4 * m1 * m2) / (C ** 4 * separation * distance);
}

/** 重力波の周波数 [Hz]（軌道の 2 倍） */
export function gwFrequencyHz(totalMass: number, separation: number): number {
  if (!(totalMass > 0) || !(separation > 0)) return 0;
  return Math.sqrt(totalMass / separation ** 3) / Math.PI / T0_SECONDS;
}

/** 波長 [R☉] */
export function gwWavelength(freqHz: number): number {
  return freqHz > 0 ? (C / T0_SECONDS) / freqHz : Infinity;
}

export type GwDetectorBand = 'pta' | 'lisa' | 'ground' | 'none';

/** どの検出器の帯域か：パルサータイミング（1 nHz〜0.1 μHz）・LISA（0.1 mHz〜0.1 Hz）・地上の干渉計（10 Hz〜2 kHz） */
export function gwDetectorBand(freqHz: number): GwDetectorBand {
  if (freqHz >= 1e-9 && freqHz <= 1e-7) return 'pta';
  if (freqHz >= 1e-4 && freqHz <= 0.1) return 'lisa';
  if (freqHz >= 10 && freqHz <= 2000) return 'ground';
  return 'none';
}

export interface GwBodyIn {
  id: number;
  mass: number;
  pos: readonly number[];
}

/**
 * 連星の組（互いに回る組だけ）：軽い方の天体 x ごとに、x を自分のヒル球の中に持つ重い天体 y のうち、
 * ヒル球のいちばん小さい（いちばん身近な）ものと組にする。ヒル球の半径は y の主星（y を最も強く引く、y より重い天体）までの距離 × ∛(m_y / 3 m_主星)、
 * 主星のない天体は無限大。地球と月は組になり（月は太陽にいちばん強く引かれているが、地球のヒル球の中）、地球と火星はならない。
 * 同じ質量は id の小さい方を重いとみなす
 */
export function gwPairs(bodies: readonly GwBodyIn[]): { a: number; b: number }[] {
  const list = bodies.filter((b) => b.mass > 0);
  const heavier = (y: GwBodyIn, x: GwBodyIn) => y.mass > x.mass || (y.mass === x.mass && y.id < x.id);
  const d2 = (p: readonly number[], q: readonly number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  const hill = new Map<number, number>();
  for (const y of list) {
    let prim: GwBodyIn | null = null;
    let pull = 0;
    for (const z of list) {
      if (z === y || !heavier(z, y)) continue;
      const f = z.mass / Math.max(d2(z.pos, y.pos), 1e-30);
      if (f > pull) {
        pull = f;
        prim = z;
      }
    }
    hill.set(y.id, prim ? Math.sqrt(d2(prim.pos, y.pos)) * Math.cbrt(y.mass / (3 * prim.mass)) : Infinity);
  }
  const out: { a: number; b: number }[] = [];
  for (const x of list) {
    let best: GwBodyIn | null = null;
    let bestHill = Infinity;
    for (const y of list) {
      if (y === x || !heavier(y, x)) continue;
      const h = hill.get(y.id)!;
      if (Math.sqrt(d2(x.pos, y.pos)) < h && (best === null || h < bestHill)) {
        best = y;
        bestHill = h;
      }
    }
    if (best) out.push({ a: x.id, b: best.id });
  }
  return out;
}

/** 表示の明るさ 0〜1：h = 10⁻²¹（GW150914 の最大くらい）がゲイン 0 で 0.75。8 桁 */
export const GW_REF_STRAIN = 1e-21;
export function gwDisplayLevel(h: number, gainDecades: number): number {
  if (!(h > 0)) return 0;
  return Math.max(0, Math.min(1, (Math.log10(h / GW_REF_STRAIN) + gainDecades + 6) / 8));
}
