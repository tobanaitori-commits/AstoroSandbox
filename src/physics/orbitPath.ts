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

/** 天体ごとの親の番号（なければ −1）。mass・pos は同じ単位系 */
export function choosePrimaries(bodies: readonly { mass: number; pos: V3 }[]): number[] {
  let root = -1;
  for (let i = 0; i < bodies.length; i++) if (root < 0 || bodies[i].mass > bodies[root].mass) root = i;
  if (root < 0) return [];
  const R = bodies[root];
  const soi = bodies.map((b, i) => {
    if (i === root) return Infinity;
    const d = Math.hypot(b.pos[0] - R.pos[0], b.pos[1] - R.pos[1], b.pos[2] - R.pos[2]);
    return R.mass > 0 ? d * Math.pow(Math.max(b.mass, 0) / R.mass, 0.4) : 0;
  });
  return bodies.map((b, i) => {
    if (i === root) return -1;
    let best = root;
    for (let j = 0; j < bodies.length; j++) {
      if (j === i || j === root || !(bodies[j].mass > b.mass)) continue;
      const q = bodies[j];
      const d = Math.hypot(b.pos[0] - q.pos[0], b.pos[1] - q.pos[1], b.pos[2] - q.pos[2]);
      if (d < soi[j] && (best === root || q.mass < bodies[best].mass)) best = j;
    }
    return best;
  });
}
