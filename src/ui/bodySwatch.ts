import type { BodySpec } from '../world/bodies';
import { GAS_GIANT_MIN_MASS } from '../render/sandbox/closeRouting';

/**
 * 天体タブの見出しのカードに描く小さな球の色（ADR 0103 追記 3）。UI の飾りで、物理の値ではない。
 * - 恒星・白色矮星・褐色矮星：表面温度 T_eff の黒体の色 [APPROXIMATION]。
 *   Tanner Helland (2012)「How to Convert Temperature (K) to RGB」の経験式
 *   （CIE 1964 10° の黒体の色に合わせた折れ線。1000〜40000 K で数 % の誤差。範囲の外は端の値に収める）。
 * - 惑星・衛星：名前の表（太陽系の天体の見た目の代表色）。表にないものは質量でガス惑星か岩石かを分けて決める。
 * - そのほか（ブラックホール・中性子星・彗星・探査機）：種類で決めた色。
 */

export type Rgb = readonly [number, number, number];

const clamp255 = (v: number) => Math.round(Math.min(255, Math.max(0, v)));

/** 黒体の色 [0..255]（Tanner Helland の経験式、T は K） */
export function blackbodyRgb(teffK: number): Rgb {
  const t = Math.min(40000, Math.max(1000, teffK)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [clamp255(r), clamp255(g), clamp255(b)];
}

/** 太陽系の天体の代表色（見た目の印象。写真の平均色を丸めたもの） */
const NAMED: Readonly<Record<string, Rgb>> = {
  Mercury: [150, 144, 138],
  Venus: [222, 200, 150],
  Earth: [70, 130, 210],
  Moon: [170, 168, 162],
  Mars: [200, 100, 60],
  Jupiter: [205, 175, 135],
  Saturn: [222, 200, 145],
  Uranus: [150, 215, 225],
  Neptune: [70, 110, 220],
  Pluto: [200, 175, 150],
  Io: [225, 205, 110],
  Europa: [210, 195, 170],
  Ganymede: [160, 150, 140],
  Callisto: [120, 110, 100],
  Titan: [215, 165, 80],
  Ceres: [140, 135, 130],
  Eris: [215, 215, 210],
};

export interface Swatch {
  kind: 'star' | 'planet' | 'black_hole' | 'compact' | 'comet' | 'probe';
  rgb: Rgb;
  /** 環を描くか（惑星で ring > 0） */
  ring: boolean;
}

export function bodySwatch(spec: BodySpec, teffK: number | null): Swatch {
  switch (spec.class) {
    case 'star':
    case 'white_dwarf':
    case 'brown_dwarf': {
      const k = teffK ?? (spec.class === 'star' ? 5772 : spec.teffK);
      return { kind: 'star', rgb: blackbodyRgb(k), ring: false };
    }
    case 'neutron_star':
      return { kind: 'compact', rgb: [190, 215, 255], ring: false };
    case 'black_hole':
      return { kind: 'black_hole', rgb: [6, 6, 10], ring: false };
    case 'comet':
      return { kind: 'comet', rgb: [190, 225, 240], ring: false };
    case 'probe':
      return { kind: 'probe', rgb: [190, 195, 205], ring: false };
    case 'planet': {
      const named = NAMED[spec.name];
      const rgb: Rgb = named ?? (spec.mass >= GAS_GIANT_MIN_MASS ? [200, 175, 140] : [150, 135, 120]);
      return { kind: 'planet', rgb, ring: spec.ring > 0 };
    }
  }
}

const css = ([r, g, b]: Rgb, a = 1) => `rgb(${r} ${g} ${b} / ${a})`;
const scale = ([r, g, b]: Rgb, k: number): Rgb => [clamp255(r * k), clamp255(g * k), clamp255(b * k)];

/** 球の CSS（左上から光が当たる陰影。恒星は自ら光るので縁まで明るく、まわりに光の輪） */
export function swatchStyle(sw: Swatch): { background: string; boxShadow: string } {
  if (sw.kind === 'black_hole') {
    return {
      background: 'radial-gradient(circle at 50% 50%, #000 58%, rgb(255 170 80 / 0.9) 66%, rgb(255 120 40 / 0.25) 78%, transparent 80%)',
      boxShadow: '0 0 14px rgb(255 140 60 / 0.35)',
    };
  }
  if (sw.kind === 'star' || sw.kind === 'compact') {
    return {
      background: `radial-gradient(circle at 42% 40%, #fff 0%, ${css(sw.rgb)} 45%, ${css(scale(sw.rgb, 0.8))} 100%)`,
      boxShadow: `0 0 18px ${css(sw.rgb, 0.55)}, 0 0 4px ${css(sw.rgb, 0.8)}`,
    };
  }
  return {
    background: `radial-gradient(circle at 32% 30%, ${css(scale(sw.rgb, 1.35))} 0%, ${css(sw.rgb)} 35%, ${css(scale(sw.rgb, 0.45))} 78%, ${css(scale(sw.rgb, 0.15))} 100%)`,
    boxShadow: `inset -3px -4px 8px rgb(0 0 0 / 0.45), 0 0 10px ${css(sw.rgb, 0.18)}`,
  };
}
