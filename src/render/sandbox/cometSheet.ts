import type { CometModel } from '../../physics/cometTail';
import { AU_KM } from '../../physics/cometImpact';

/**
 * 塵の尾の面の表（ADR 0032 §描画）：cometTail の 3 次元シンダイン（β ごとの曲線、τ ごとの点）を、
 * 核を原点にした局所座標（x = 恒星から外向き、y = 公転の進行の向き（x に垂直な成分）、z = 軌道面の法線）に移し、
 * (β, τ) を細かく補間して xy の表へ光度を積む。表の値は
 *   R：面密度 Σ [光度 / AU²]（xy 面へ投影した単位面積あたり。光度は cometTail の flux と同じ単位）
 *   G：z の重みつき平均 z₀ [AU]（3 次元のシンダインは軌道面から少しずれる）
 *   B：厚さ（z 方向のガウスの σ）[AU]
 *   A：放出からの時間の割合 τ/τ_max（古い塵ほど黄色い）
 * 描画側は z 方向をガウス N(z; z₀, σ) で積分する。表の全体の光度は塵の点の光度の和に等しい（テストで確かめる）[APPROXIMATION]。
 */
export const SHEET_W = 256;
export const SHEET_H = 128;
/** β の補間の細かさ（曲線の間を何分割するか）と τ の補間の細かさ */
const SUB_B = 12;
const SUB_T = 8;

export interface CometSheet {
  /** RGBA（上の説明の順）、行が y、列が x */
  data: Float32Array;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** |z₀| + 3σ の最大 [AU]（光線を当てる箱の厚さ） */
  zMax: number;
  /** 局所座標の軸（ワールドの向き、単位ベクトル） */
  ex: [number, number, number];
  ey: [number, number, number];
  ez: [number, number, number];
  /** 表に積んだ光度の和 */
  total: number;
}

type V3 = [number, number, number];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: readonly number[]): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: readonly number[], b: readonly number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 局所座標の軸：radial = 恒星から核への向き、velocity = 核の速度（恒星に対して） */
export function sheetAxes(radial: readonly number[], velocity: readonly number[]): { ex: V3; ey: V3; ez: V3 } {
  const ex = norm(radial);
  const vp = [velocity[0] - dot(velocity, ex) * ex[0], velocity[1] - dot(velocity, ex) * ex[1], velocity[2] - dot(velocity, ex) * ex[2]];
  let ey = norm(vp);
  if (Math.hypot(vp[0], vp[1], vp[2]) < 1e-12) ey = norm(cross(ex, Math.abs(ex[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const ez = cross(ex, ey);
  return { ex, ey, ez };
}

export function buildCometSheet(model: CometModel, radial: readonly number[], velocity: readonly number[]): CometSheet | null {
  const curves = model.dustCurves.filter((c) => c.points.length > 1);
  if (curves.length === 0) return null;
  const { ex, ey, ez } = sheetAxes(radial, velocity);
  // 点を局所座標へ（AU）。σ も AU に
  const loc = curves.map((c) =>
    c.points.map((p) => ({
      x: dot(p.offsetAu, ex),
      y: dot(p.offsetAu, ey),
      z: dot(p.offsetAu, ez),
      f: p.flux,
      s: p.sigmaKm / AU_KM,
    })),
  );
  const total = loc.reduce((a, c) => a + c.reduce((b, p) => b + p.f, 0), 0);
  if (!(total > 0)) return null;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let sMax = 0;
  let zAbs = 0;
  for (const c of loc) {
    for (const p of c) {
      if (p.f <= 0) continue;
      xMin = Math.min(xMin, p.x - 2 * p.s);
      xMax = Math.max(xMax, p.x + 2 * p.s);
      yMin = Math.min(yMin, p.y - 2 * p.s);
      yMax = Math.max(yMax, p.y + 2 * p.s);
      sMax = Math.max(sMax, p.s);
      zAbs = Math.max(zAbs, Math.abs(p.z));
    }
  }
  const pad = 0.03 * Math.max(xMax - xMin, yMax - yMin);
  xMin -= pad;
  xMax += pad;
  yMin -= pad;
  yMax += pad;
  const W = SHEET_W;
  const H = SHEET_H;
  const cw = (xMax - xMin) / W;
  const ch = (yMax - yMin) / H;
  const sum = new Float64Array(W * H);
  const zs = new Float64Array(W * H);
  const ss = new Float64Array(W * H);
  const ts = new Float64Array(W * H);
  const nT = curves[0].points.length;
  // 1 つの標本（位置・光度・σ・τ の割合）を表の 4 つのセルへ双線形に積む。σ がセルより大きければ周りへも広げる（下の 2 次元のぼかし）
  const deposit = (x: number, y: number, z: number, f: number, s: number, tf: number) => {
    const fx = (x - xMin) / cw - 0.5;
    const fy = (y - yMin) / ch - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const ax = fx - ix;
    const ay = fy - iy;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const xx = Math.min(W - 1, Math.max(0, ix + dx));
        const yy = Math.min(H - 1, Math.max(0, iy + dy));
        const w = f * (dx ? ax : 1 - ax) * (dy ? ay : 1 - ay);
        const k = yy * W + xx;
        sum[k] += w;
        zs[k] += w * z;
        ss[k] += w * s;
        ts[k] += w * tf;
      }
    }
  };
  // β の曲線の間（隣どうし）と τ の点の間を細かく補間する。光度は (β, τ) の各区間に、両端の点の光度の平均を分ける
  const nb = loc.length;
  for (let b = 0; b < nb; b++) {
    for (let k = 0; k < nT; k++) {
      // この点の光度を、β の隣との間の半分ずつと τ の隣との間の半分ずつに配る（双線形の補間の重み）
      const p = loc[b][k];
      if (!(p.f > 0)) continue;
      for (let ib = -SUB_B + 1; ib < SUB_B; ib++) {
        const bb = b + ib / SUB_B;
        if (bb < 0 || bb > nb - 1) continue;
        const wb = 1 - Math.abs(ib) / SUB_B;
        for (let it = -SUB_T + 1; it < SUB_T; it++) {
          const tt = k + it / SUB_T;
          if (tt < 0 || tt > nT - 1) continue;
          const wt = 1 - Math.abs(it) / SUB_T;
          // 補間した位置（β・τ の双線形）
          const b0 = Math.min(Math.floor(bb), nb - 2 < 0 ? 0 : nb - 2);
          const t0 = Math.min(Math.floor(tt), nT - 2);
          const fb = nb > 1 ? bb - b0 : 0;
          const ft = tt - t0;
          const P = (bi: number, ti: number) => loc[Math.min(bi, nb - 1)][Math.min(ti, nT - 1)];
          const a00 = P(b0, t0);
          const a01 = P(b0, t0 + 1);
          const a10 = P(b0 + 1, t0);
          const a11 = P(b0 + 1, t0 + 1);
          const lerp = (q: 'x' | 'y' | 'z' | 's') => (1 - fb) * ((1 - ft) * a00[q] + ft * a01[q]) + fb * ((1 - ft) * a10[q] + ft * a11[q]);
          deposit(lerp('x'), lerp('y'), lerp('z'), (p.f * wb * wt) / (SUB_B * SUB_T), lerp('s'), tt / Math.max(nT - 1, 1));
        }
      }
    }
  }
  // 端の β・τ の点は補間の片側がないので、配った重みの和が 1 より小さい。表の全体を点の光度の和に合わせる
  const dep = sum.reduce((a, v) => a + v, 0);
  const fix = dep > 0 ? total / dep : 0;
  // 放出速度の広がり（σ）がセルより大きい所は 3×3 のぼかしを 1 回（細い所は残す）
  const blur = (src: Float64Array) => {
    const out = new Float64Array(src.length);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let a = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            const kk = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
            a += src[yy * W + xx] * kk;
          }
        }
        out[y * W + x] = a / 16;
      }
    }
    return out;
  };
  const bs = blur(sum);
  const bz = blur(zs);
  const bss = blur(ss);
  const bt = blur(ts);
  const area = cw * ch;
  const data = new Float32Array(W * H * 4);
  let tot = 0;
  for (let i = 0; i < W * H; i++) {
    const m = bs[i];
    data[4 * i] = (m * fix) / area;
    data[4 * i + 1] = m > 0 ? bz[i] / m : 0;
    data[4 * i + 2] = m > 0 ? Math.max(bss[i] / m, 0.5 * Math.min(cw, ch)) : sMax;
    data[4 * i + 3] = m > 0 ? bt[i] / m : 1;
    tot += m * fix;
  }
  return { data, xMin, xMax, yMin, yMax, zMax: zAbs + 3 * sMax, ex, ey, ez, total: tot };
}
