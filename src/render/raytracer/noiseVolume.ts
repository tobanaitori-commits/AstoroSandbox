import * as THREE from 'three';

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

export function createNoiseVolumeTexture(): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(buildNoiseData(), NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  tex.format = THREE.RedFormat;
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
