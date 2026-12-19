import * as THREE from 'three';
import { yieldToPaint } from '../../core/loadProgress';

/**
 * タイル可能な 3D Perlin（勾配）ノイズのボリュームテクスチャ（R8, 64³, RepeatWrapping）。
 * K. Perlin, "Improving Noise", SIGGRAPH 2002 の 5 次フェード関数と 12 方向勾配を使い、格子を周期 PERIOD で巻き戻して
 * テクスチャ座標 1 ごとに完全に繰り返す（= 1 テクスチャ単位あたり PERIOD 個の特徴）。
 * シェーダーではハードウェアの三線形補間で 1 フェッチ/オクターブの FBM を評価する（ハッシュ演算より大幅に速い）。
 * 降着円盤の方位角方向の周期性（φ → φ + 2π）は、この整数周期性で保証する。
 */
export const NOISE_SIZE = 64;
export const NOISE_PERIOD = 8;

const GRADS: [number, number, number][] = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** タイル可能 Perlin ノイズのデータ（値域 0..255） */
export function buildNoiseData(size = NOISE_SIZE, period = NOISE_PERIOD, seed = 1337): Uint8Array<ArrayBuffer> {
  const rnd = mulberry32(seed);
  const n = period;
  const grad = new Int8Array(n * n * n);
  for (let i = 0; i < grad.length; i++) grad[i] = Math.floor(rnd() * 12);
  const gidx = (x: number, y: number, z: number) => grad[((z % n) * n + (y % n)) * n + (x % n)];
  const dot = (g: number, x: number, y: number, z: number) => {
    const v = GRADS[g];
    return v[0] * x + v[1] * y + v[2] * z;
  };
  const out = new Uint8Array(size * size * size);
  const scale = period / size;
  let o = 0;
  for (let k = 0; k < size; k++) {
    const pz = k * scale;
    const z0 = Math.floor(pz);
    const fz = pz - z0;
    const wz = fade(fz);
    for (let j = 0; j < size; j++) {
      const py = j * scale;
      const y0 = Math.floor(py);
      const fy = py - y0;
      const wy = fade(fy);
      for (let i = 0; i < size; i++) {
        const px = i * scale;
        const x0 = Math.floor(px);
        const fx = px - x0;
        const wx = fade(fx);
        const x1 = x0 + 1;
        const y1 = y0 + 1;
        const z1 = z0 + 1;
        const n000 = dot(gidx(x0, y0, z0), fx, fy, fz);
        const n100 = dot(gidx(x1, y0, z0), fx - 1, fy, fz);
        const n010 = dot(gidx(x0, y1, z0), fx, fy - 1, fz);
        const n110 = dot(gidx(x1, y1, z0), fx - 1, fy - 1, fz);
        const n001 = dot(gidx(x0, y0, z1), fx, fy, fz - 1);
        const n101 = dot(gidx(x1, y0, z1), fx - 1, fy, fz - 1);
        const n011 = dot(gidx(x0, y1, z1), fx, fy - 1, fz - 1);
        const n111 = dot(gidx(x1, y1, z1), fx - 1, fy - 1, fz - 1);
        const nx00 = n000 + wx * (n100 - n000);
        const nx10 = n010 + wx * (n110 - n010);
        const nx01 = n001 + wx * (n101 - n001);
        const nx11 = n011 + wx * (n111 - n011);
        const nxy0 = nx00 + wy * (nx10 - nx00);
        const nxy1 = nx01 + wy * (nx11 - nx01);
        const v = nxy0 + wz * (nxy1 - nxy0); // おおよそ [−1, 1]
        out[o++] = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
      }
    }
  }
  return out;
}

/**
 * Worley（セル）ノイズの細胞の数（テクスチャ座標 1 あたり）。G = 8、B = 16（64 画素で 1 細胞 8・4 画素）。
 * 雲の縁を削る高い周波数の模様（Schneider 2015, "The Real-time Volumetric Cloudscapes of Horizon Zero Dawn"、ADR 0065）
 */
export const WORLEY_CELLS = [8, 16] as const;

/**
 * タイル可能な反転 Worley ノイズ（値域 0〜1）：周期 cells の格子の各細胞に特徴点を 1 つ置き、いちばん近い特徴点までの距離 f1 を
 * 細胞の幅で測って 1 − f1 にする（特徴点で 1、もこもこした塊の模様）
 */
export function buildWorleyData(size: number, cells: number, seed: number): Float32Array {
  const rnd = mulberry32(seed);
  const pts = new Float32Array(cells * cells * cells * 3);
  for (let i = 0; i < pts.length; i++) pts[i] = rnd();
  const out = new Float32Array(size * size * size);
  const s = cells / size;
  let o = 0;
  for (let k = 0; k < size; k++) {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const px = (i + 0.5) * s;
        const py = (j + 0.5) * s;
        const pz = (k + 0.5) * s;
        const cx = Math.floor(px);
        const cy = Math.floor(py);
        const cz = Math.floor(pz);
        let best = 9;
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const gx = cx + dx;
              const gy = cy + dy;
              const gz = cz + dz;
              const w = ((((gz % cells) + cells) % cells) * cells + (((gy % cells) + cells) % cells)) * cells + (((gx % cells) + cells) % cells);
              const fx = gx + pts[3 * w] - px;
              const fy = gy + pts[3 * w + 1] - py;
              const fz = gz + pts[3 * w + 2] - pz;
              const d2 = fx * fx + fy * fy + fz * fz;
              if (d2 < best) best = d2;
            }
        out[o++] = Math.max(0, 1 - Math.sqrt(best));
      }
    }
  }
  return out;
}

/** ボリュームのデータ：worley なら RGBA（R Perlin、G・B Worley、A 0）、でなければ R だけ */
export function buildNoiseVolumeData(worley: boolean): Uint8Array<ArrayBuffer> {
  const r = buildNoiseData();
  if (!worley) return r;
  const g = buildWorleyData(NOISE_SIZE, WORLEY_CELLS[0], 4242);
  const b = buildWorleyData(NOISE_SIZE, WORLEY_CELLS[1], 9191);
  const out = new Uint8Array(r.length * 4);
  for (let i = 0; i < r.length; i++) {
    out[4 * i] = r[i];
    out[4 * i + 1] = Math.round(g[i] * 255);
    out[4 * i + 2] = Math.round(b[i] * 255);
  }
  return out;
}

/** 各工程のあとに描画フレームを譲りながらノイズ・ボリュームのデータを生成する */
export async function buildNoiseVolumeDataAsync(
  worley: boolean,
  onProgress?: (p: number) => void,
  yieldFn: () => Promise<void> = yieldToPaint,
): Promise<Uint8Array<ArrayBuffer>> {
  const r = buildNoiseData();
  if (!worley) {
    onProgress?.(1);
    return r;
  }
  onProgress?.(0.25);
  await yieldFn();
  const g = buildWorleyData(NOISE_SIZE, WORLEY_CELLS[0], 4242);
  onProgress?.(0.6);
  await yieldFn();
  const b = buildWorleyData(NOISE_SIZE, WORLEY_CELLS[1], 9191);
  onProgress?.(0.92);
  await yieldFn();
  const out = new Uint8Array(r.length * 4);
  for (let i = 0; i < r.length; i++) {
    out[4 * i] = r[i];
    out[4 * i + 1] = Math.round(g[i] * 255);
    out[4 * i + 2] = Math.round(b[i] * 255);
  }
  onProgress?.(1);
  return out;
}

function wrapNoiseTexture(data: Uint8Array<ArrayBuffer>, worley: boolean): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  tex.format = worley ? THREE.RGBAFormat : THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** worley：G・B に Worley ノイズを詰める（sandbox の雲、ADR 0065。サンプラーの数を増やさない） */
export function createNoiseVolumeTexture(worley = false): THREE.Data3DTexture {
  return wrapNoiseTexture(buildNoiseVolumeData(worley), worley);
}

/** 進捗を報告しながら非同期でノイズ・ボリュームの 3D テクスチャを生成する */
export async function createNoiseVolumeTextureAsync(worley = false, onProgress?: (p: number) => void): Promise<THREE.Data3DTexture> {
  const data = await buildNoiseVolumeDataAsync(worley, onProgress);
  return wrapNoiseTexture(data, worley);
}
