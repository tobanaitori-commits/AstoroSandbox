/**
 * 電波・X 線・ガンマ線の全天図（ADR 0090、scripts/buildAllSkyMaps.py）。
 *
 * 画像：public/data/allsky-<名前>.png（8 ビット濃淡、銀河座標の正距円筒 1024 × 512、上が銀緯 +90°、
 * x = 511.5 − l / 0.3515625（銀経は右へ減る、FITS の CAR の向き）、y = 255.5 − b / 0.3515625）。
 * 値：log10(値) = lo + (hi − lo) v / 255（allsky.json）。WebGL を使わず 2D の絵（neutrinoView）で引く（シェーダーを増やさない）。
 */

import { galacticFromSandbox, mat3MulVec } from '../../physics/starCatalog';

export type AllSkyName = 'radio' | 'xray' | 'gamma';
export const ALL_SKY_NAMES: readonly AllSkyName[] = ['radio', 'xray', 'gamma'];

export interface AllSkyMap {
  w: number;
  h: number;
  data: Uint8Array;
  lo: number;
  hi: number;
}

const DEG_PER_PX = 0.3515625;
const GAL = galacticFromSandbox();

/** sandbox の向き → 銀経・銀緯 [deg]（銀経は −180〜180） */
export function galacticLB(d: readonly number[]): [number, number] {
  const g = mat3MulVec(GAL, d);
  const n = Math.hypot(g[0], g[1], g[2]) || 1;
  const l = Math.atan2(g[1], g[0]) * (180 / Math.PI);
  const b = Math.asin(Math.max(-1, Math.min(1, g[2] / n))) * (180 / Math.PI);
  return [l, b];
}

/** 銀経・銀緯 → 画素（小数、1024 × 512 の規約） */
export function allSkyPixel(lDeg: number, bDeg: number, w = 1024, h = 512): [number, number] {
  const s = (DEG_PER_PX * 1024) / w;
  let x = (w / 2 - 0.5) - lDeg / s;
  x = ((x % w) + w) % w;
  const y = h / 2 - 0.5 - bDeg / s;
  return [x, Math.max(0, Math.min(h - 1, y))];
}

/** 向き → 値（log10 の線形補間を 10 の冪に） */
export function sampleAllSky(m: AllSkyMap, d: readonly number[]): number {
  const [l, b] = galacticLB(d);
  const [x, y] = allSkyPixel(l, b, m.w, m.h);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const x1 = (x0 + 1) % m.w;
  const y1 = Math.min(m.h - 1, y0 + 1);
  const at = (xx: number, yy: number) => m.data[yy * m.w + xx];
  const v = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
  return 10 ** (m.lo + ((m.hi - m.lo) * v) / 255);
}

const cache = new Map<AllSkyName, Promise<AllSkyMap | null>>();
let metaPromise: Promise<Record<string, { lo: number; hi: number }> | null> | null = null;

/** 読み込み（初めて使うときだけ。失敗したら null） */
export function loadAllSky(name: AllSkyName, base = `${(import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'}data/`): Promise<AllSkyMap | null> {
  const hit = cache.get(name);
  if (hit) return hit;
  metaPromise ??= fetch(`${base}allsky.json`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const p = metaPromise.then(
    (meta) =>
      new Promise<AllSkyMap | null>((resolve) => {
        const info = meta?.[name];
        if (!info) return resolve(null);
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d', { willReadFrequently: true });
          if (!g) return resolve(null);
          g.drawImage(img, 0, 0);
          const rgba = g.getImageData(0, 0, img.width, img.height).data;
          const data = new Uint8Array(img.width * img.height);
          for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
          resolve({ w: img.width, h: img.height, data, lo: info.lo, hi: info.hi });
        };
        img.onerror = () => resolve(null);
        img.src = `${base}allsky-${name}.png`;
      }),
  );
  cache.set(name, p);
  return p;
}
