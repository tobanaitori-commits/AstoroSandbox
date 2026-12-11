/**
 * 薄明光線・反薄明光線（ADR 0045）。GLSL（rockyShaders.ts の crepCloudSegment・crepuscularLoss）と同じ式。テストのために TypeScript にも置く。
 *
 * 空の明るさは視線に沿った散乱の積分（atmosphereGlsl.ts の at_scatter）。雲の影の中の空気には太陽の光が届かないので、
 * その点の単散乱を雲の透過率 V = exp(−∫σ dl) だけ弱める。影は太陽の向きに平行な柱なので、遠近法で
 * 太陽の方では太陽へ、反対側では反太陽点へ収束して見える（同じ積分から両方が出る）。
 * 長さの単位は惑星の半径 = 1、惑星の中心が原点（atmosphereGlsl.ts と同じ）。
 */
export type V3 = readonly [number, number, number];

/** 原点中心・半径 rad の球と光線 q + t d の交点 (t0, t1)（当たらなければ null） */
function sphere(q: V3, d: V3, rad: number): [number, number] | null {
  const b = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
  const c = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] - rad * rad;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  return [-b - s, -b + s];
}

/**
 * 点 q から向き d（太陽の向き）へ進む光線が、雲の層（半径 rB〜rT の殻）を通る最初の区間 [a, b]（t > 0）。通らなければ null。
 * 雲底より下からは雲底を出た所から雲頂まで、層の中からはその点から、層の上からは下りて層に入った所から。
 */
export function cloudShellSegment(q: V3, d: V3, rB: number, rT: number): [number, number] | null {
  const top = sphere(q, d, rT);
  if (!top || top[1] <= 0) return null;
  let a = Math.max(top[0], 0);
  let b = top[1];
  const base = sphere(q, d, rB);
  if (base && base[0] < base[1]) {
    if (base[0] <= a && base[1] > a) a = base[1];
    else if (base[0] > a) b = Math.min(b, base[0]);
  }
  return b > a ? [a, b] : null;
}

/** 視線の標本の位置 t_i = L ((i + j)/N)²（観測者の近くを細かく、j は画素ごと・フレームごとのずらし）と幅 */
export function crepSample(i: number, n: number, jitter: number, L: number): { t: number; dt: number } {
  const u0 = i / n;
  const u1 = (i + 1) / n;
  const u = (i + jitter) / n;
  return { t: L * u * u, dt: L * (u1 * u1 - u0 * u0) };
}
