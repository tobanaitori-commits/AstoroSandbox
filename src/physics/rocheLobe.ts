/**
 * 連星の質量移動（ロッシュ・ローブからあふれたガス、ADR 0076）。three.js 非依存。
 *
 * 単位系：無次元（連星の間隔 a = 1、公転の角速度 Ω = 1、G (M_d + M_a) = 1）。
 * 座標系：連星と一緒に回る座標系（円軌道を仮定）。原点は重心、受け取る側（accretor）が x = −μ、あふれる側（donor）が x = 1 − μ
 * （μ = M_d / (M_d + M_a)）、公転は +z まわり（反時計回り）。
 *
 * 式と出典：
 *   - ロッシュ・ローブの体積等価半径 r_L/a = 0.49 q^(2/3) / (0.6 q^(2/3) + ln(1 + q^(1/3)))、q = M_d/M_a
 *     （Eggleton 1983, ApJ 268, 368。全ての q で 1% 以内）[APPROXIMATION]
 *   - L1 点：回る座標系の有効ポテンシャル Φ = −(1−μ)/r_a − μ/r_d − (x² + y²)/2 の x 軸上の鞍点（二分法）[ESTABLISHED]
 *   - ガスの流れ：L1 から出た粒子の弾道の軌跡（重力 + 遠心力 + コリオリ力、圧力は無視）（Lubow & Shu 1975, ApJ 198, 383）[APPROXIMATION]
 *     出る速さは音速ほど（c_s ≈ 0.03 aΩ と置く。実際は c_s/(aΩ) ≈ 0.01〜0.05）[APPROXIMATION]
 *   - 円盤ができる条件：流れが受け取る側に最も近づく距離 r_min が受け取る側の半径より大きい（Lubow & Shu 1975）。
 *     r_min は軌跡から数える（比べ用の近似式 r_min/a ≈ 0.0488 q^(−0.464)、Ulrich & Burger 1976）
 *   - 円盤の円化半径 R_circ/a = (1 + q)(0.500 − 0.227 log₁₀ q)⁴（Hessman & Hopp 1990；Frank, King & Raine 2002 式 4.20）[APPROXIMATION]
 *   - 円盤の外縁（潮汐で切られる半径）r_d/a ≈ 0.6 / (1 + q)（Warner 1995 式 2.61、0.03 < q < 1）[APPROXIMATION]。
 *     R_circ 以上、受け取る側のロッシュ・ローブの 0.9 倍以下に収める
 */

/** 出る速さ（音速、aΩ 単位）と流れの太さ（a 単位）[APPROXIMATION] */
export const STREAM_SOUND_SPEED = 0.03;

/** Eggleton (1983) のロッシュ・ローブの半径 r_L/a（q = 自分の質量 / 相手の質量） */
export function rocheLobeRadius(q: number): number {
  const q13 = Math.cbrt(q);
  const q23 = q13 * q13;
  return (0.49 * q23) / (0.6 * q23 + Math.log(1 + q13));
}

/** 回る座標系の重力 + 遠心力の加速度（コリオリ力は含めない）。μ = M_d/(M_d+M_a) */
function gravCentrifugal(mu: number, x: number, y: number, z: number, out: Float64Array): void {
  const xa = x + mu;
  const xd = x - 1 + mu;
  const ra2 = xa * xa + y * y + z * z;
  const rd2 = xd * xd + y * y + z * z;
  const ka = (1 - mu) / (ra2 * Math.sqrt(ra2));
  const kd = mu / (rd2 * Math.sqrt(rd2));
  out[0] = -ka * xa - kd * xd + x;
  out[1] = -ka * y - kd * y + y;
  out[2] = -ka * z - kd * z;
}

/** L1 点の x 座標（重心が原点、受け取る側 −μ と あふれる側 1 − μ の間） */
export function l1Point(q: number): number {
  const mu = q / (1 + q);
  const f = (x: number) => -(1 - mu) / (x + mu) ** 2 + mu / (x - 1 + mu) ** 2 + x;
  let lo = -mu + 1e-9;
  let hi = 1 - mu - 1e-9;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2;
    if (f(m) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** 円化半径 R_circ/a（q = M_d/M_a） */
export function circularizationRadius(q: number): number {
  return (1 + q) * (0.5 - 0.227 * Math.log10(q)) ** 4;
}

/** 流れが受け取る側に最も近づく距離の近似式 r_min/a（Ulrich & Burger 1976、比べ用） */
export function streamMinRadiusFit(q: number): number {
  return 0.0488 * q ** -0.464;
}

/** 円盤の外縁 r_d/a（R_circ 以上、受け取る側のロッシュ・ローブの 0.9 倍以下） */
export function diskOuterRadius(q: number): number {
  const lobe = 0.9 * rocheLobeRadius(1 / q);
  return Math.max(circularizationRadius(q), Math.min(0.6 / (1 + q), lobe));
}

export interface StreamPath {
  /** τ の刻み（1/Ω 単位）ごとの位置（xyz を並べた配列、回る座標系、受け取る側が原点） */
  pos: Float64Array;
  /** 点の数 */
  n: number;
  /** 刻み */
  step: number;
}

export interface RocheStream {
  q: number;
  /** L1 点の受け取る側からの距離 [a] */
  l1: number;
  /** 流れが受け取る側に最も近づく距離 [a]（受け取る側にぶつからないとしたとき、真ん中の筋） */
  rMin: number;
  /** 円盤ができる（流れが受け取る側にぶつからない） */
  disk: boolean;
  /** 円盤の外縁 [a]（円盤ができないときは 0） */
  diskOuter: number;
  /** 円化半径 [a]（流れがぶつかり合ってできる輪の半径） */
  rCirc: number;
  /** 筋ごとの軌跡（受け取る側にぶつかる所、または近点を過ぎた所で止める。円盤の縁で切るのは描くとき） */
  lanes: StreamPath[];
}

export interface LaneStart {
  /** L1 からの位置のずれ（y, z）[a] と、出る速さの倍率 */
  dy: number;
  dz: number;
  speed: number;
}

/** 筋の出だしのばらつき（決まった並び：真ん中の筋 + 輪 2 つ）。太さは音速 / Ω ほど */
export function laneStarts(count = 13): LaneStart[] {
  const out: LaneStart[] = [{ dy: 0, dz: 0, speed: 1 }];
  const w = STREAM_SOUND_SPEED;
  for (let i = 1; i < count; i++) {
    const ring = i <= 6 ? 0.5 : 1;
    const ang = (2 * Math.PI * i) / 6 + (ring === 1 ? Math.PI / 6 : 0);
    out.push({ dy: ring * w * Math.cos(ang), dz: ring * w * Math.sin(ang), speed: 0.85 + 0.3 * ((i * 0.618) % 1) });
  }
  return out;
}

/**
 * 1 本の筋の弾道の軌跡（RK4、刻み h）。受け取る側からの距離が stopR を下回るか、tMax を過ぎたら止める。
 * 戻り値の minR は軌跡が受け取る側に最も近づいた距離
 */
export function integrateLane(
  q: number,
  start: LaneStart,
  stopR: number,
  opts: { h?: number; tMax?: number; sampleEvery?: number; stopAfterPeri?: boolean } = {},
): { path: StreamPath; minR: number } {
  const mu = q / (1 + q);
  const h = opts.h ?? 2e-4;
  const tMax = opts.tMax ?? 3;
  const every = opts.sampleEvery ?? 20;
  const xL = l1Point(q);
  // L1 から受け取る側へ少しずらし（鞍点にとどまらないように）、音速ほどで受け取る側へ出す
  const s = [xL - 0.002, start.dy, start.dz, -STREAM_SOUND_SPEED * start.speed, 0, 0];
  const a = new Float64Array(3);
  const deriv = (u: number[], o: number[]) => {
    gravCentrifugal(mu, u[0], u[1], u[2], a);
    o[0] = u[3];
    o[1] = u[4];
    o[2] = u[5];
    o[3] = a[0] + 2 * u[4];
    o[4] = a[1] - 2 * u[3];
    o[5] = a[2];
  };
  const k1 = [0, 0, 0, 0, 0, 0];
  const k2 = [0, 0, 0, 0, 0, 0];
  const k3 = [0, 0, 0, 0, 0, 0];
  const k4 = [0, 0, 0, 0, 0, 0];
  const tmp = [0, 0, 0, 0, 0, 0];
  const samples: number[] = [];
  const push = () => samples.push(s[0] + mu, s[1], s[2]);
  push();
  let minR = Infinity;
  const steps = Math.ceil(tMax / h);
  for (let i = 1; i <= steps; i++) {
    deriv(s, k1);
    for (let k = 0; k < 6; k++) tmp[k] = s[k] + (h / 2) * k1[k];
    deriv(tmp, k2);
    for (let k = 0; k < 6; k++) tmp[k] = s[k] + (h / 2) * k2[k];
    deriv(tmp, k3);
    for (let k = 0; k < 6; k++) tmp[k] = s[k] + h * k3[k];
    deriv(tmp, k4);
    for (let k = 0; k < 6; k++) s[k] += (h / 6) * (k1[k] + 2 * k2[k] + 2 * k3[k] + k4[k]);
    const r = Math.hypot(s[0] + mu, s[1], s[2]);
    if (!Number.isFinite(r)) break;
    // 近点を過ぎた（受け取る側から遠ざかり始めた）所で止める：この先は流れどうしがぶつかって輪になる
    if (opts.stopAfterPeri && r > minR && minR < 0.5) {
      push();
      break;
    }
    minR = Math.min(minR, r);
    if (r < stopR) {
      push();
      break;
    }
    if (i % every === 0) push();
  }
  const pos = new Float64Array(samples);
  return { path: { pos, n: samples.length / 3, step: h * every }, minR };
}

/**
 * 流れ全体：各筋を、受け取る側の表面にぶつかるか、近点を過ぎる（円盤ができるとき）まで飛ばす。
 * 真ん中の筋が受け取る側に最も近づく距離 r_min が受け取る側の半径 accretorR [a] より大きければ円盤ができる
 */
export function rocheStream(q: number, accretorR: number, laneCount = 13): RocheStream {
  const mu = q / (1 + q);
  const xL = l1Point(q);
  const probe = integrateLane(q, { dy: 0, dz: 0, speed: 1 }, accretorR);
  const rMin = probe.minR;
  const disk = rMin > accretorR;
  const diskOuter = disk ? diskOuterRadius(q) : 0;
  const lanes = laneStarts(laneCount).map((st) => integrateLane(q, st, accretorR, { stopAfterPeri: disk }).path);
  return { q, l1: xL + mu, rMin, disk, diskOuter, rCirc: circularizationRadius(q), lanes };
}

/** 回る座標系の有効ポテンシャル Φ（重心が原点、a = 1、Ω = 1） */
export function rochePotential(q: number, x: number, y: number, z: number): number {
  const mu = q / (1 + q);
  const ra = Math.hypot(x + mu, y, z);
  const rd = Math.hypot(x - 1 + mu, y, z);
  return -(1 - mu) / ra - mu / rd - (x * x + y * y) / 2;
}

/**
 * あふれる側のロッシュ・ローブ（L1 を通る等ポテンシャル面、涙の形）の、あふれる側の中心から向き n（単位ベクトル、回る座標系）への半径 [a]。
 * L1 の向きがいちばん長く、L1 までの距離になる。二分法（描画の頂点シェーダーと同じ手順）
 */
export function lobeRadiusToward(q: number, n: readonly [number, number, number]): number {
  const mu = q / (1 + q);
  const xL = l1Point(q);
  const phiL = rochePotential(q, xL, 0, 0);
  const dL = 1 - mu - xL;
  let lo = 0;
  let hi = dL;
  if (rochePotential(q, 1 - mu + hi * n[0], hi * n[1], hi * n[2]) <= phiL) return dL;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (rochePotential(q, 1 - mu + m * n[0], m * n[1], m * n[2]) < phiL) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** 軌跡の τ での位置（線形補間）。out に書く */
export function pathAt(p: StreamPath, tau: number, out: Float64Array | number[], offset = 0): void {
  const f = Math.max(0, Math.min(p.n - 1, tau / p.step));
  const i = Math.min(p.n - 2, Math.floor(f));
  if (i < 0) {
    out[offset] = p.pos[0];
    out[offset + 1] = p.pos[1];
    out[offset + 2] = p.pos[2];
    return;
  }
  const w = f - i;
  for (let k = 0; k < 3; k++) out[offset + k] = p.pos[3 * i + k] * (1 - w) + p.pos[3 * i + 3 + k] * w;
}

/** 軌跡の長さ（時間、1/Ω 単位） */
export function pathDuration(p: StreamPath): number {
  return (p.n - 1) * p.step;
}

/**
 * 質量移動が安定か（ADR 0076 追記 2）。q = M_d/M_a が限界の質量比 q_crit より大きいと、あふれる側がローブより速く膨らむ（または縮み方が足りない）ので
 * 流れが暴走し、共通外層になる（Hjellming & Webbink 1987）。q_crit は Hurley, Tout & Pols 2002（MNRAS 329, 897）§2.6.1 の値 [APPROXIMATION]：
 *   - 主系列（0.7 M☉ より重い）3.0、軽い主系列・褐色矮星・惑星（深い対流層）0.695、ヘルツシュプルングの間隙・準巨星 4.0、
 *   - 巨星（赤色巨星枝・ヘリウム燃焼・漸近巨星枝・赤色超巨星）q_crit = (1.67 − x + 2 (M_c/M)⁵) / 2.13、x = 0.30、
 *   - 白色矮星 0.628
 * 巨星の芯の質量 M_c は芯の質量と光度の関係 L ≈ 2.3×10⁵ L☉ (M_c/M☉)⁶（Refsdal & Weigert 1970、縮退した芯の小質量の巨星）から [APPROXIMATION]。
 * 重い星では合わないが、q_crit には (M_c/M)⁵ でしか効かない
 */
export type DonorKind = 'ms' | 'low_ms' | 'hg' | 'giant' | 'white_dwarf';

export const GIANT_ZETA_X = 0.3;

export function giantCoreMass(luminositySolar: number, massSolar: number): number {
  const mc = (luminositySolar / 2.3e5) ** (1 / 6);
  return Math.min(0.9 * massSolar, Math.max(0.1, mc));
}

export function criticalMassRatio(kind: DonorKind, coreFraction = 0): number {
  switch (kind) {
    case 'ms':
      return 3.0;
    case 'low_ms':
      return 0.695;
    case 'hg':
      return 4.0;
    case 'giant':
      return (1.67 - GIANT_ZETA_X + 2 * coreFraction ** 5) / 2.13;
    case 'white_dwarf':
      return 0.628;
  }
}

/** 恒星の進化段階（MIST の区分）・種類から、あふれる側の種類 */
export function donorKind(cls: string, phase: string | null, massSolar: number): DonorKind {
  if (cls === 'white_dwarf') return 'white_dwarf';
  if (cls !== 'star') return 'low_ms';
  switch (phase) {
    case 'ms':
      return massSolar > 0.7 ? 'ms' : 'low_ms';
    case 'subgiant':
    case 'hertzsprung_gap':
      return 'hg';
    default:
      return 'giant';
  }
}
