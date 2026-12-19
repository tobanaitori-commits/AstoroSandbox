/**
 * 軌道の線（ユーザーの要望 2026-12-12）。three.js 非依存。
 *
 * 今の位置・速度から、親の天体のまわりの接触軌道（2 体の円錐曲線、μ = G(m + M)）を折れ線にする [ESTABLISHED の 2 体の式、
 * ほかの天体の摂動は入らないので N 体の実際の道とは少しずつずれる = 接触軌道の近似]。
 * 親の天体は影響圏の入れ子で決める：影響圏 r_SOI = d (m/M)^(2/5)（Laplace、d はいちばん重い天体からの距離）。
 * 天体 i の親は、i より重く、i がその影響圏の中にある天体のうち、いちばん軽いもの。どれの中にもなければいちばん重い天体。
 * 単位は呼ぶ側のもの（G = 1 の単位なら μ = m + M）。
 */

type V3 = readonly number[];

const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/**
 * 相対位置 r・相対速度 v（親から見た値）と μ から、軌道の点の列 [x, y, z, …]（親を原点）。
 * 楕円は離心近点角で n 等分した閉じた輪（n + 1 点）、双曲線・放物線は近点の maxR 倍の距離までの枝。
 * 角運動量が 0（まっすぐ落ちる）・壊れた入力は空
 */
export function orbitPolyline(r: V3, v: V3, mu: number, n: number, maxR = 50): number[] {
  const rn = norm(r);
  const h = cross(r, v);
  const hn = norm(h);
  if (!(rn > 0) || !(hn > 1e-12 * rn * Math.max(norm(v), 1e-300)) || !(mu > 0)) return [];
  // 離心率ベクトル e = (v × h)/μ − r/|r|
  const vxh = cross(v, h);
  const ev = [vxh[0] / mu - r[0] / rn, vxh[1] / mu - r[1] / rn, vxh[2] / mu - r[2] / rn];
  const e = norm(ev);
  // 近点の向き P（円に近ければ今の位置の向き）、Q = ĥ × P
  const P = e > 1e-9 ? [ev[0] / e, ev[1] / e, ev[2] / e] : [r[0] / rn, r[1] / rn, r[2] / rn];
  const hu = [h[0] / hn, h[1] / hn, h[2] / hn];
  const Q = cross(hu, P);
  const p = (hn * hn) / mu;
  const out: number[] = [];
  const push = (x: number, y: number) => out.push(x * P[0] + y * Q[0], x * P[1] + y * Q[1], x * P[2] + y * Q[2]);
  if (e < 1 - 1e-6) {
    const a = p / (1 - e * e);
    const b = a * Math.sqrt(1 - e * e);
    for (let i = 0; i <= n; i++) {
      const E = (2 * Math.PI * i) / n;
      push(a * (Math.cos(E) - e), b * Math.sin(E));
    }
    // 円に近いとき近点の向きは今の位置なので、輪は今の位置を通る。そうでなくても輪の上にある
    return out;
  }
  // 双曲線・放物線：真近点角 ν で、r = p / (1 + e cos ν) ≤ maxR × 近点距離
  const rp = p / (1 + e);
  const rMax = maxR * rp;
  const cosLim = Math.max(-1, Math.min(1, (p / rMax - 1) / e));
  const nuMax = Math.acos(cosLim);
  for (let i = 0; i <= n; i++) {
    const nu = -nuMax + (2 * nuMax * i) / n;
    const rr = p / (1 + e * Math.cos(nu));
    push(rr * Math.cos(nu), rr * Math.sin(nu));
  }
  return out;
}

/**
 * 天体ごとの親の番号（なければ −1）。mass・pos は同じ単位系。
 * 重い順に、自分より重く影響圏 r_SOI = d (m/M)^0.4 に入っている天体のうちいちばん軽いものを親にする。d・M は**その天体の親**からの距離と親の質量
 * （以前は全体の中心の天体から測っていたので衛星の影響圏が大きすぎ、エウロパがガニメデの子になった。ユーザーの指摘 2026-12-12）
 */
export function choosePrimaries(bodies: readonly { mass: number; pos: V3 }[]): number[] {
  const n = bodies.length;
  if (n === 0) return [];
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => bodies[b].mass - bodies[a].mass || a - b);
  const parent = new Array<number>(n).fill(-1);
  const soi = new Array<number>(n).fill(0);
  const dist = (a: number, b: number) => Math.hypot(bodies[a].pos[0] - bodies[b].pos[0], bodies[a].pos[1] - bodies[b].pos[1], bodies[a].pos[2] - bodies[b].pos[2]);
  const root = order[0];
  soi[root] = Infinity;
  for (let k = 1; k < n; k++) {
    const i = order[k];
    let best = root;
    for (let q = 0; q < k; q++) {
      const j = order[q];
      if (j === root || !(bodies[j].mass > bodies[i].mass)) continue;
      if (dist(i, j) < soi[j] && bodies[j].mass < bodies[best].mass) best = j;
    }
    parent[i] = best;
    const M = bodies[best].mass;
    soi[i] = M > 0 ? dist(i, best) * Math.pow(Math.max(bodies[i].mass, 0) / M, 0.4) : 0;
  }
  return parent;
}

/**
 * 軌跡の基準の天体（ADR 0100）：親（choosePrimaries）が中心の天体（親のない天体）でなければその親、ほかは −1（慣性系）。
 * 衛星の軌跡を親に対する位置で記録すると、親の公転で引き伸ばされたらせんにならず、親のまわりの輪になる。
 * 惑星・連星の相手（中心の天体の子）は慣性系のまま（連星が重心のまわりを回る形を残す）
 */
export function trailAnchors(parents: readonly number[]): number[] {
  return parents.map((p) => (p >= 0 && parents[p] >= 0 ? p : -1));
}

/**
 * 軌跡のどの点から残すか（ADR 0100 追記）：点の列 tr（x, y, z の並び、基準の天体に対する位置）を新しい方からたどり、
 * となりの点のあいだの角度（基準の天体から見た角度）を足して maxAngle を超える手前の点の番号を返す。超えなければ 0。
 * 衛星の軌跡を親に対して記録すると何十周もの輪が同じ所に重なるので、1 周（2π）までにする。原点の点は角度 0 として飛ばす
 */
export function trailKeepFrom(tr: readonly number[], maxAngle: number): number {
  const n = Math.floor(tr.length / 3);
  let sum = 0;
  for (let i = n - 1; i > 0; i--) {
    const ax = tr[3 * i], ay = tr[3 * i + 1], az = tr[3 * i + 2];
    const bx = tr[3 * i - 3], by = tr[3 * i - 2], bz = tr[3 * i - 1];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const d = ax * bx + ay * by + az * bz;
    const ang = Math.atan2(Math.hypot(cx, cy, cz), d);
    if (Number.isFinite(ang)) sum += ang;
    if (sum > maxAngle) return i;
  }
  return 0;
}

/** 近づいたら軌跡を消す比 R / D の範囲（R：軌跡の広がり、D：カメラからいちばん近い点まで）[ILLUSTRATIVE] */
export const TRAIL_FADE_FROM = 0.4;
export const TRAIL_FADE_TO = 1.2;

/**
 * 軌跡の明るさの倍率（ADR 0100 追記、ユーザーの指摘 2026-12-19「近づいた時に一緒に拡大する必要は無い」）：
 * R / D（およその見かけの大きさ [rad]）が TRAIL_FADE_FROM までは 1、TRAIL_FADE_TO で 0。
 * 天体に寄ると、その天体や衛星の軌跡が画面より大きな輪・線になってカメラのそばを通り、太く明るく見えた
 */
export function trailNearFade(extent: number, nearest: number): number {
  if (!(extent > 0)) return 1;
  if (!(nearest > 0)) return 0;
  const x = Math.min(1, Math.max(0, (extent / nearest - TRAIL_FADE_FROM) / (TRAIL_FADE_TO - TRAIL_FADE_FROM)));
  return 1 - x * x * (3 - 2 * x);
}
