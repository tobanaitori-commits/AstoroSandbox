/**
 * 磁力線の形（ADR 0090）。3D の折れ線（ワールド座標、R☉）を返す。描くのは 2D の重ね描き（シェーダーは使わない）。
 *
 * - 双極子：磁力線は r = L R cos²λ（λ は磁気緯度、L はマッキルウェインの L 値。Kivelson & Russell 1995『Introduction to Space Physics』§6）。
 *   惑星の磁気圏は太陽風で昼側が縮み夜側が伸びるが、ここでは描かない（双極子だけ、図示）。
 * - 太陽風の磁場（パーカー螺旋）：源の面 r₀ = 2.5 R から、速さ v の風に乗って φ(r) = φ₀ − Ω (r − r₀)/v（Parker 1958, ApJ 128, 664）。
 *   太陽（Ω = 2π / 25.4 日、v = 400 km/s）では 1 au で約 45° 傾く。
 */

import { R_SUN_M } from '../world/units';

type V3 = [number, number, number];

function basis(axis: readonly number[]): { a: V3; e1: V3; e2: V3 } {
  const n = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const a: V3 = [axis[0] / n, axis[1] / n, axis[2] / n];
  const ref: V3 = Math.abs(a[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let e1: V3 = [ref[1] * a[2] - ref[2] * a[1], ref[2] * a[0] - ref[0] * a[2], ref[0] * a[1] - ref[1] * a[0]];
  const l = Math.hypot(e1[0], e1[1], e1[2]);
  e1 = [e1[0] / l, e1[1] / l, e1[2] / l];
  const e2: V3 = [a[1] * e1[2] - a[2] * e1[1], a[2] * e1[0] - a[0] * e1[2], a[0] * e1[1] - a[1] * e1[0]];
  return { a, e1, e2 };
}

/** 自転軸 spin から tiltDeg 傾け、自転の位相 phase [rad] で回した磁軸 */
export function magneticAxis(spin: readonly number[], tiltDeg: number, phase: number): V3 {
  const { a, e1, e2 } = basis(spin);
  const t = (tiltDeg * Math.PI) / 180;
  const c = Math.cos(phase);
  const s = Math.sin(phase);
  const st = Math.sin(t);
  const ct = Math.cos(t);
  return [a[0] * ct + st * (c * e1[0] + s * e2[0]), a[1] * ct + st * (c * e1[1] + s * e2[1]), a[2] * ct + st * (c * e1[2] + s * e2[2])];
}

/**
 * 双極子の磁力線：L 値ごと・経度ごとに 1 本。両端は表面（cos²λ₀ = 1/L）。
 * center・radius [R☉]、axis は磁軸（北の磁極の向き）
 */
export function dipoleFieldLines(center: readonly number[], radius: number, axis: readonly number[], shells: readonly number[], longitudes: number, segments = 40): V3[][] {
  const { a, e1, e2 } = basis(axis);
  const out: V3[][] = [];
  for (const L of shells) {
    if (!(L > 1)) continue;
    const lam0 = Math.acos(Math.sqrt(1 / L));
    for (let k = 0; k < longitudes; k++) {
      const phi = (2 * Math.PI * k) / longitudes;
      const h: V3 = [Math.cos(phi) * e1[0] + Math.sin(phi) * e2[0], Math.cos(phi) * e1[1] + Math.sin(phi) * e2[1], Math.cos(phi) * e1[2] + Math.sin(phi) * e2[2]];
      const line: V3[] = [];
      for (let i = 0; i <= segments; i++) {
        const lam = -lam0 + (2 * lam0 * i) / segments;
        const r = L * radius * Math.cos(lam) * Math.cos(lam);
        const cl = Math.cos(lam) * r;
        const sl = Math.sin(lam) * r;
        line.push([center[0] + cl * h[0] + sl * a[0], center[1] + cl * h[1] + sl * a[1], center[2] + cl * h[2] + sl * a[2]]);
      }
      out.push(line);
    }
  }
  return out;
}

/** パーカー螺旋の方位の遅れ [rad]：半径 r [R☉] での φ₀ − φ（Ω [rad/s]、v [km/s]、r₀ [R☉]） */
export function parkerLag(rRsun: number, r0Rsun: number, omegaRadS: number, windKmS: number): number {
  return (omegaRadS * Math.max(0, rRsun - r0Rsun) * R_SUN_M) / (windKmS * 1000);
}

/**
 * 太陽風の開いた磁力線（パーカー螺旋）：赤道と磁気緯度 ±latDeg の円錐の上に、経度ごとに 1 本。
 * spin は自転軸（自転の向きは右ねじ）、半径は r₀ = 2.5 R から rMax まで（対数の刻み）
 */
export function parkerSpiralLines(
  center: readonly number[],
  radius: number,
  spin: readonly number[],
  omegaRadS: number,
  windKmS: number,
  rMax: number,
  longitudes: number,
  latDeg: readonly number[] = [0],
  segments = 80,
): V3[][] {
  const { a, e1, e2 } = basis(spin);
  const r0 = 2.5 * radius;
  const out: V3[][] = [];
  if (!(rMax > r0)) return out;
  for (const latD of latDeg) {
    const lat = (latD * Math.PI) / 180;
    for (let k = 0; k < longitudes; k++) {
      const phi0 = (2 * Math.PI * k) / longitudes;
      const line: V3[] = [];
      for (let i = 0; i <= segments; i++) {
        const r = r0 * Math.pow(rMax / r0, i / segments);
        const phi = phi0 - parkerLag(r, r0, omegaRadS, windKmS);
        const cl = Math.cos(lat) * r;
        const sl = Math.sin(lat) * r;
        const c = Math.cos(phi);
        const s = Math.sin(phi);
        line.push([center[0] + cl * (c * e1[0] + s * e2[0]) + sl * a[0], center[1] + cl * (c * e1[1] + s * e2[1]) + sl * a[1], center[2] + cl * (c * e1[2] + s * e2[2]) + sl * a[2]]);
      }
      out.push(line);
    }
  }
  return out;
}

/** カメラ cam から点 p を見る視線が、球（中心 c・半径 r）に p より手前で遮られるか */
export function occludedBySphere(cam: readonly number[], p: readonly number[], c: readonly number[], r: number): boolean {
  const d = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (!(len > 0)) return false;
  const u = [d[0] / len, d[1] / len, d[2] / len];
  const oc = [c[0] - cam[0], c[1] - cam[1], c[2] - cam[2]];
  const tca = oc[0] * u[0] + oc[1] * u[1] + oc[2] * u[2];
  const d2 = oc[0] * oc[0] + oc[1] * oc[1] + oc[2] * oc[2] - tca * tca;
  if (d2 > r * r) return false;
  const t0 = tca - Math.sqrt(r * r - d2);
  return t0 > 0 && t0 < len * (1 - 1e-9);
}

/** 折れ線を、隠れた点で切って見える部分の列に分ける */
export function splitVisible(line: readonly V3[], visible: (p: V3) => boolean): V3[][] {
  const out: V3[][] = [];
  let cur: V3[] = [];
  for (const p of line) {
    if (visible(p)) cur.push(p);
    else {
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
