/**
 * supernova-lab の CPU 側の配置（three.js 非依存・固定シードで決定的）。
 *
 * 光エコー実験室の小天体：単位は ly・年（c = 1）。星が原点、観測者は +z の距離 ECHO_OBSERVER_LY。
 * 画面に出す位置は遅延時刻 t_e の位置 x(t_e)（src/core/retardedTime.ts）。閃光が届いた後（t_e ≥ |x|/c）に明るくなる。
 * 軌道の大きさと速さは見やすくするための値 [ILLUSTRATIVE]。
 */
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { solveRetardedTime } from '../../core/retardedTime';
import { mulberry32 } from '../../core/timeController';

export const ECHO_BODY_COUNT = 40;
export const ECHO_OBSERVER_LY = 1000;
/** 小天体の速さ [c] */
const ECHO_BODY_BETA = 0.25;
/** 閃光に照らされた後の減光の時間 [年] */
const ECHO_BODY_FADE_YR = 2.5;

interface EchoBody {
  radius: number;
  /** 軌道面の直交基底 */
  u: Float64Vec3;
  v: Float64Vec3;
  phase: number;
}

const BODIES: readonly EchoBody[] = (() => {
  const rng = mulberry32(1987);
  return Array.from({ length: ECHO_BODY_COUNT }, (_, i) => {
    const radius = 1 + (8 * (i + rng())) / ECHO_BODY_COUNT;
    const cosI = 2 * rng() - 1;
    const sinI = Math.sqrt(1 - cosI * cosI);
    const node = 2 * Math.PI * rng();
    const u: Float64Vec3 = [Math.cos(node), Math.sin(node), 0];
    const v: Float64Vec3 = [-Math.sin(node) * cosI, Math.cos(node) * cosI, sinI];
    return { radius, u, v, phase: 2 * Math.PI * rng() };
  });
})();

function bodyPosition(b: EchoBody, t: number): Float64Vec3 {
  const a = b.phase + (ECHO_BODY_BETA * t) / b.radius;
  const c = b.radius * Math.cos(a);
  const s = b.radius * Math.sin(a);
  return [c * b.u[0] + s * b.v[0], c * b.u[1] + s * b.v[1], c * b.u[2] + s * b.v[2]];
}

/**
 * 観測時刻 tYears（直接の閃光の到達からの年）の見かけの状態を書き、照らされて見える天体の数を返す。
 *   position：見かけの位置（遅延時刻）、ghost：いまの実際の位置（見えない）、light：明るさ 0〜1
 */
export function echoBodyFrame(tYears: number, position: Float32Array, ghost: Float32Array, light: Float32Array): number {
  const observer: Float64Vec3 = [0, 0, ECHO_OBSERVER_LY];
  const tObs = ECHO_OBSERVER_LY + tYears;
  let lit = 0;
  BODIES.forEach((b, i) => {
    const te = solveRetardedTime(tObs, observer, (t) => bodyPosition(b, t), 1);
    const apparent = bodyPosition(b, te);
    const now = bodyPosition(b, tYears);
    position.set(apparent, 3 * i);
    ghost.set(now, 3 * i);
    // 円軌道なので、閃光が届く時刻は |x| / c = radius
    const since = te - b.radius;
    light[i] = since >= 0 ? Math.exp(-since / ECHO_BODY_FADE_YR) : 0;
    if (since >= 0) lit++;
  });
  return lit;
}
