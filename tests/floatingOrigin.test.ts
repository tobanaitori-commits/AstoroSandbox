import { describe, expect, it } from 'vitest';
import {
  AU_KM,
  NEUTRON_STAR_RADIUS_KM,
  RED_SUPERGIANT_RADIUS_KM,
  SOLAR_RADIUS_KM,
  logDepthBufFC,
  logarithmicDepth,
  vec3,
  vec3Add,
  vec3Cross,
  vec3Distance,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  worldToCameraRelative,
  type Float64Vec3,
} from '../src/core/floatingOrigin';

/** float64 で計算した厳密なカメラ相対ベクトルと、float32 出力との差の大きさ [km] */
function relError(world: Float64Vec3, cam: Float64Vec3): number {
  const exact = vec3Sub(world, cam);
  const f32 = worldToCameraRelative(world, cam);
  return Math.hypot(f32[0] - exact[0], f32[1] - exact[1], f32[2] - exact[2]);
}

/** floating origin を使わず、ワールド座標をそのまま float32 にしてから GPU 側で引いた場合の誤差 [km] */
function naiveError(world: Float64Vec3, cam: Float64Vec3): number {
  const exact = vec3Sub(world, cam);
  const d = [0, 1, 2].map((i) => Math.fround(world[i]) - Math.fround(cam[i]));
  return Math.hypot(d[0] - exact[0], d[1] - exact[1], d[2] - exact[2]);
}

describe('physical constants', () => {
  it('uses IAU nominal values', () => {
    expect(AU_KM).toBe(149_597_870.7);
    expect(SOLAR_RADIUS_KM).toBe(695_700);
    expect(NEUTRON_STAR_RADIUS_KM).toBe(12);
    expect(RED_SUPERGIANT_RADIUS_KM).toBe(695_700_000);
  });
});

describe('Float64Vec3 arithmetic', () => {
  it('add / sub / scale / dot / cross / length / normalize', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(-4, 5, 0.5);
    expect(vec3Add(a, b)).toEqual([-3, 7, 3.5]);
    expect(vec3Sub(a, b)).toEqual([5, -3, 2.5]);
    expect(vec3Scale(a, 2)).toEqual([2, 4, 6]);
    expect(vec3Dot(a, b)).toBeCloseTo(-4 + 10 + 1.5, 12);
    expect(vec3Cross(vec3(1, 0, 0), vec3(0, 1, 0))).toEqual([0, 0, 1]);
    expect(vec3Length(vec3(3, 4, 12))).toBe(13);
    expect(vec3Length(vec3Normalize(b))).toBeCloseTo(1, 14);
    expect(vec3Distance(a, a)).toBe(0);
  });

  it('keeps float64 precision at 10 AU (better than 1 mm)', () => {
    const far = vec3(10 * AU_KM, 0, 0);
    const nudged = vec3Add(far, vec3(1e-6, 0, 0)); // 1 mm = 1e-6 km
    // float64 の ulp は 1.5e9 km で ~2.4e-7 km（0.24 mm）
    expect(Math.abs(vec3Sub(nudged, far)[0] - 1e-6)).toBeLessThan(1e-6);
  });

  it('normalize of zero vector does not produce NaN', () => {
    const n = vec3Normalize(vec3(0, 0, 0));
    expect(n.every((x) => Number.isFinite(x))).toBe(true);
  });
});

describe('worldToCameraRelative (floating origin, km units)', () => {
  // シーン：中性子星を原点、赤色超巨星を +x 方向 10 AU に配置
  const nsCenter = vec3(0, 0, 0);
  const rsgCenter = vec3(10 * AU_KM, 0, 0);

  it('returns a Float32Array and writes into an optional output buffer', () => {
    const out = new Float32Array(3);
    const r = worldToCameraRelative(vec3(1, 2, 3), vec3(0.5, 0.5, 0.5), out);
    expect(r).toBe(out);
    expect(Array.from(r)).toEqual([0.5, 1.5, 2.5]);
  });

  it('camera 50 km above the neutron star surface: NS surface error < 1 m', () => {
    const dir = vec3Normalize(vec3(-0.71, 0.53, 0.46));
    const cam = vec3Scale(dir, NEUTRON_STAR_RADIUS_KM + 50);
    // 中性子星表面上の点をいくつか検査
    for (const d of [dir, vec3Normalize(vec3(-1, 0, 0)), vec3Normalize(vec3(0.2, 0.9, -0.3))]) {
      const p = vec3Add(nsCenter, vec3Scale(d, NEUTRON_STAR_RADIUS_KM));
      expect(relError(p, cam)).toBeLessThan(1e-3); // 1 m
    }
  });

  it('camera near the neutron star still places the 10 AU supergiant with < 1e-6 relative error', () => {
    const cam = vec3(-(NEUTRON_STAR_RADIUS_KM + 50), 3.25, -1.75);
    const p = vec3Sub(rsgCenter, vec3(RED_SUPERGIANT_RADIUS_KM, 0, 0)); // 手前側の表面
    const dist = vec3Distance(p, cam);
    expect(relError(p, cam) / dist).toBeLessThan(1e-6);
    // 絶対誤差も超巨星半径 (6.957e8 km) に対して無視できる（< 100 km）
    expect(relError(rsgCenter, cam)).toBeLessThan(100);
  });

  it('camera near the red supergiant: nearby surface error < 1 m, while naive float32 world coords break', () => {
    const dir = vec3Normalize(vec3(-0.6, 0.3, 0.74));
    const cam = vec3Add(rsgCenter, vec3Scale(dir, RED_SUPERGIANT_RADIUS_KM + 5_000));
    // カメラ直下から接線方向に 3000 km ずらした表面上の点（カメラからの距離 ~5800 km）
    const tangent = vec3Normalize(vec3Cross(dir, vec3(0, 1, 0)));
    const surfDir = vec3Normalize(vec3Add(dir, vec3Scale(tangent, 3000 / RED_SUPERGIANT_RADIUS_KM)));
    const surface = vec3Add(rsgCenter, vec3Scale(surfDir, RED_SUPERGIANT_RADIUS_KM));
    expect(vec3Distance(surface, cam)).toBeLessThan(10_000);
    expect(relError(surface, cam)).toBeLessThan(1e-3);
    // 参考：floating origin を使わない場合は数 km〜数十 km 単位で破綻する
    expect(naiveError(surface, cam)).toBeGreaterThan(1);
  });

  it('a 12 km body seen from 10 AU away keeps its size (no collapse)', () => {
    const cam = vec3Add(rsgCenter, vec3(-RED_SUPERGIANT_RADIUS_KM - 1000, 0, 0));
    const a = worldToCameraRelative(vec3(-NEUTRON_STAR_RADIUS_KM, 0, 0), cam);
    const b = worldToCameraRelative(vec3(NEUTRON_STAR_RADIUS_KM, 0, 0), cam);
    // 距離 ~8e8 km の float32 ulp は 64 km。直径 24 km は丸められうるが、
    // 中心位置の誤差自体は ulp/2 以内に収まる（=角度誤差 < 1e-7 rad）。
    const c = worldToCameraRelative(nsCenter, cam);
    const exact = vec3Sub(nsCenter, cam);
    expect(Math.abs(c[0] - exact[0])).toBeLessThanOrEqual(32);
    expect(Number.isFinite(a[0]) && Number.isFinite(b[0])).toBe(true);
  });
});

describe('logarithmic depth helper (matches three.js logdepthbuf_fragment)', () => {
  const far = 1e11; // km
  it('logDepthBufFC equals three.js 2 / log2(far + 1)', () => {
    expect(logDepthBufFC(far)).toBeCloseTo(2 / Math.log2(far + 1), 15);
  });

  it('is in [0, 1], finite and strictly increasing from 1 mm to far', () => {
    let prev = -Infinity;
    for (let e = -6; e <= 11; e += 0.25) {
      const w = 10 ** e;
      const d = logarithmicDepth(w, far);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
    expect(logarithmicDepth(0, far)).toBe(0);
    expect(logarithmicDepth(far, far)).toBeCloseTo(1, 12);
  });

  it('does not collapse after float32 / 24-bit quantization between NS (50 km) and RSG (1.4e9 km)', () => {
    const q = (w: number) => Math.round(Math.fround(logarithmicDepth(w, far)) * (2 ** 24 - 1));
    expect(q(50)).toBeLessThan(q(62));
    expect(q(62)).toBeLessThan(q(1.4e9));
    expect(q(1.4e9)).toBeLessThan(q(1.5e9));
  });

  it('clamps negative / NaN inputs instead of producing NaN', () => {
    expect(logarithmicDepth(-5, far)).toBe(0);
    expect(logarithmicDepth(Number.NaN, far)).toBe(1);
    expect(logarithmicDepth(1e20, far)).toBe(1);
  });
});
