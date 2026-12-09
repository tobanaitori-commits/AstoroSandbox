/**
 * 画面上の点の解釈：クリックした画素から、描画と同じ光線（PG 座標の null 測地線）を逆にたどり、最初に当たったものを返す
 * （ADR 0014 §2.2、SPEC §10.7「画面上の点の解釈」）。three.js 非依存の CPU float64 実装。
 *
 * 単位系：R_s = 1, c = 1。座標系：PG デカルト (T, x, y, z)、BH 中心が原点。
 * 光線の式・刻み・脱出の判定は integratePgNullGeodesic（pgGeodesic.ts）と同一（当たる物も面もなく脱出する光線では同じ結果になる）。
 * 捕獲の判定だけは画面と合わせて GPU と同じにする：
 *   a = E_∞ + v·q、dx/dλ = q − a v、dq/dλ = −a r^{−3/2}[q − 1.5 (x·q) x / r²]、逆追跡の座標時 dT_back/dλ = a。
 *
 * 1 刻み（x → x_n、遡った座標時 tBack → tBack + dT）ごとに、
 *   - 的（時計）：放射時刻での中心 c = centerAt(tBack + dT/2)（GPU のビーコンと同じ近似）を中心とする球と線分の交差
 *     （半径 = max(radius, toleranceAngle × 光線の道のり)：画面上の許容。UI の都合）。
 *   - 面：原点を通る法線 n の面 n·x = 0 を横切ったら、RK4 の部分刻みをセカント法で詰めて面上の点を光線上で求める
 *     （線形補間では E・L の保存が刻みの 2 乗の誤差で崩れるため）。
 * を調べ、刻みの中で先に当たった方を採る。
 */
import type { Float64Vec3 } from '../core/floatingOrigin';
import { INSIDE_CAPTURE_RADIUS, INSIDE_MODE_OBSERVER_RADIUS, Q_BLOWUP_FACTOR, initialRayFromTetrad, pgRayDerivatives } from './pgGeodesic';
import type { Tetrad } from './schwarzschild';

export interface PickTarget {
  id: number;
  /** 表示上の半径 [R_s] */
  radius: number;
  /** 逆追跡で tBack だけ遡った座標時（放射時刻 T − tBack）での中心。null ならその時刻には存在しない */
  centerAt(tBack: number): Float64Vec3 | null;
}

export interface PgPickOptions {
  targets?: readonly PickTarget[];
  /** 置く面（原点を通る）の法線。null / 省略で面なし */
  planeNormal?: Float64Vec3 | null;
  /** 当たり判定の球を光線の道のりに比例して広げる角度 [rad]（画面上の許容） */
  toleranceAngle?: number;
  stepScale?: number;
  maxSteps?: number;
  escapeRadius?: number;
  captureRadius?: number;
}

export type PgPickResult =
  | { kind: 'target'; id: number; point: Float64Vec3; tBack: number }
  | {
      kind: 'plane';
      point: Float64Vec3;
      tBack: number;
      /** 交点での q = −k_spatial（検証用） */
      q: Float64Vec3;
      /** 出発点での q（検証用） */
      q0: Float64Vec3;
      eInf: number;
    }
  | { kind: 'captured'; tBack: number }
  | { kind: 'escaped'; direction: Float64Vec3; tBack: number };

type V = Float64Vec3;
const add = (a: V, b: V, s: number): V => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 1 回の RK4（刻み h）。戻り値：次の x, q と遡った座標時 */
function rk4(x: V, q: V, eInf: number, h: number, k1: ReturnType<typeof pgRayDerivatives>): { x: V; q: V; dT: number } {
  const k2 = pgRayDerivatives(add(x, k1.dx, h / 2), add(q, k1.dq, h / 2), eInf);
  const k3 = pgRayDerivatives(add(x, k2.dx, h / 2), add(q, k2.dq, h / 2), eInf);
  const k4 = pgRayDerivatives(add(x, k3.dx, h), add(q, k3.dq, h), eInf);
  const xn: V = [0, 0, 0];
  const qn: V = [0, 0, 0];
  for (let j = 0; j < 3; j++) {
    xn[j] = x[j] + (h / 6) * (k1.dx[j] + 2 * k2.dx[j] + 2 * k3.dx[j] + k4.dx[j]);
    qn[j] = q[j] + (h / 6) * (k1.dq[j] + 2 * k2.dq[j] + 2 * k3.dq[j] + k4.dq[j]);
  }
  return { x: xn, q: qn, dT: (h / 6) * (k1.a + 2 * k2.a + 2 * k3.a + k4.a) };
}

/** 線分 p0→p1 と球（中心 c、半径 rad）の最初の交点のパラメータ t ∈ [0, 1]（なければ −1）。GLSL の segSphere と同じ */
function segSphere(p0: V, p1: V, c: V, rad: number): number {
  const d: V = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const m: V = [p0[0] - c[0], p0[1] - c[1], p0[2] - c[2]];
  const a = dot(d, d);
  const b = dot(m, d);
  const cc = dot(m, m) - rad * rad;
  if (cc <= 0) return 0;
  if (a <= 0) return -1;
  const disc = b * b - a * cc;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / a;
  return t >= 0 && t <= 1 ? t : -1;
}

/**
 * 観測者（位置 x0、テトラッド）の視線 localDir（テトラッドの x,y,z ラベルでの単位ベクトル。シェーダーの d と同じ）の先にあるもの。
 */
export function pickAlongPgRay(x0: Float64Vec3, tetrad: Tetrad, localDir: Float64Vec3, options: PgPickOptions = {}): PgPickResult {
  const stepScale = options.stepScale ?? 0.02;
  const maxSteps = options.maxSteps ?? 400_000;
  const targets = options.targets ?? [];
  const n = options.planeNormal ?? null;
  const tol = options.toleranceAngle ?? 0;
  const init = initialRayFromTetrad(x0, tetrad, localDir);
  const eInf = init.eInf;
  let x: V = [...x0];
  let q: V = init.q;
  const q0: V = [...init.q];
  const r0 = Math.hypot(...x);
  const inside = r0 <= INSIDE_MODE_OBSERVER_RADIUS;
  // 捕獲の判定は GPU（bhPhase1Raytracer.ts）と同じ：外部の観測者は r < 1.03 か |q| の発散、内部は r < 0.08 か |q| の発散。
  // （画面に見えているものと同じ判定にする。脱出する光線では integratePgNullGeodesic と同一の結果になる）
  const rCap = options.captureRadius ?? (inside ? INSIDE_CAPTURE_RADIUS : 1.03);
  const rEsc = options.escapeRadius ?? Math.max(2 * r0, 400);
  const qBlowup2 = Q_BLOWUP_FACTOR * Math.max(eInf * eInf, 1);
  let tBack = 0;
  let path = 0;
  if (!(eInf > 0)) return { kind: 'captured', tBack: 0 };

  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(...x);
    const k1 = pgRayDerivatives(x, q, eInf);
    if (!(r >= rCap) || dot(q, q) > qBlowup2) return { kind: 'captured', tBack };
    if (r > rEsc && dot(x, k1.dx) > 0) {
      const l = Math.hypot(...k1.dx);
      return { kind: 'escaped', direction: [k1.dx[0] / l, k1.dx[1] / l, k1.dx[2] / l], tBack };
    }
    const stepLen = stepScale * Math.max(r - 0.6, 0.15);
    const h = stepLen / Math.hypot(...k1.dx);
    const nx = rk4(x, q, eInf, h, k1);

    // 的（時計）：刻みの中で最初に当たる t
    let bestT = 2;
    let bestId = -1;
    let bestPoint: V | null = null;
    const segLen = Math.hypot(nx.x[0] - x[0], nx.x[1] - x[1], nx.x[2] - x[2]);
    for (const tg of targets) {
      const c = tg.centerAt(tBack + 0.5 * nx.dT);
      if (!c) continue;
      const rad = Math.max(tg.radius, tol * (path + 0.5 * segLen));
      const t = segSphere(x, nx.x, c, rad);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestId = tg.id;
        bestPoint = add(x, [nx.x[0] - x[0], nx.x[1] - x[1], nx.x[2] - x[2]], t);
      }
    }
    // 面：符号が変わったら部分刻みの長さをセカント法で詰める
    if (n) {
      const s0 = dot(n, x);
      const s1 = dot(n, nx.x);
      if (s0 !== 0 && (s0 > 0 ? s1 <= 0 : s1 >= 0)) {
        let fa = 0;
        let sa = s0;
        let fb = 1;
        let sb = s1;
        let f = s0 / (s0 - s1);
        let part = rk4(x, q, eInf, h * f, k1);
        for (let it = 0; it < 30; it++) {
          const sf = dot(n, part.x);
          if (Math.abs(sf) < 1e-13 * Math.max(r, 1)) break;
          if (sf > 0 === sa > 0) {
            fa = f;
            sa = sf;
          } else {
            fb = f;
            sb = sf;
          }
          const fNew = fa + (sa / (sa - sb)) * (fb - fa);
          if (!(fNew > fa && fNew < fb)) break;
          f = fNew;
          part = rk4(x, q, eInf, h * f, k1);
        }
        if (f < bestT) {
          // 面上に正確に載せる（残りの丸め誤差 ≲ 1e-13 を法線方向に除く）
          const sf = dot(n, part.x);
          const nn = dot(n, n);
          const p = add(part.x, n, -sf / nn);
          return { kind: 'plane', point: p, tBack: tBack + part.dT, q: part.q, q0, eInf };
        }
      }
    }
    if (bestId >= 0 && bestPoint) return { kind: 'target', id: bestId, point: bestPoint, tBack: tBack + bestT * nx.dT };

    path += segLen;
    tBack += nx.dT;
    x = nx.x;
    q = nx.q;
  }
  return { kind: 'captured', tBack };
}
