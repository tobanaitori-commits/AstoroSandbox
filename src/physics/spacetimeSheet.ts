import type { Float64Vec3 } from '../core/floatingOrigin';
import type { BodyClass } from '../world/bodies';
import { covectorFromDirection, pgRayDerivatives } from './pgGeodesic';
import { CRITICAL_IMPACT_PARAMETER, PHOTON_SPHERE_RADIUS } from './schwarzschild';

/**
 * 時空の歪みシート（フラム放物面＋多体重力井戸＋3D 光線軌跡）の純粋な物理計算（ADR 0080）。three.js 非依存。
 *
 * 出典・区分：
 *   - 単体 BH・中性子星（外部）：Schwarzschild 計量（t = const, θ = π/2）を 3 次元ユークリッド空間へ埋め込んだ
 *     厳密なフラム放物面 z(r) = 2√(R_s (r − R_s))（Flamm 1916; MTW §23.8）[ESTABLISHED]
 *   - 中性子星（内部）：一様密度球の厳密な空間断面（球冠、MTW Box 23.1）を表面 r = R★ で C¹ 連続に接続 [APPROXIMATION]
 *   - 時間の進み方（外部）：静的観測者の固有時比 dτ/dt = √(1 − R_s/r) [ESTABLISHED]
 *   - 複数天体・弱場シーン：軟化ニュートン重力ポテンシャルの対数圧縮による重力井戸シート [APPROXIMATION]
 *   - 3D 光線軌跡：Painlevé–Gullstrand（PG）座標での null 測地線の RK4 積分 [ESTABLISHED]
 */

export type SpacetimeSheetMode = 'exact_flamm' | 'multi_potential';

/** 臨界衝突パラメータ b_c / R_s = 3√3 / 2 ≈ 2.598076（R_s = 1 単位）[ESTABLISHED] */
export const CRITICAL_IMPACT_RS = CRITICAL_IMPACT_PARAMETER;

/** 光子球の半径 r_ph / R_s = 1.5 [ESTABLISHED] */
export const PHOTON_SPHERE_RS = PHOTON_SPHERE_RADIUS;

/** 3D 光線軌跡に使う b / b_c の既定の組（捕獲・光子球すれすれ・重力レンズの 3 種類を対称に配置） */
export const DEFAULT_LIGHT_RAY_RATIOS: readonly number[] = [
  -2.1, -1.48, -1.15, -1.02, -0.92, -0.55,
  0.55, 0.92, 1.02, 1.15, 1.48, 2.1,
];

/** どの可視化モードを使うか：厳密描画中、または BH・中性子星が 1 つだけのときはフラム放物面、それ以外は多体重力井戸 */
export function chooseCurvatureMode(
  bodies: readonly { id: number; cls: BodyClass }[],
  exactId: number | null,
): SpacetimeSheetMode {
  if (exactId !== null) return 'exact_flamm';
  if (bodies.length === 1 && (bodies[0]!.cls === 'black_hole' || bodies[0]!.cls === 'neutron_star')) {
    return 'exact_flamm';
  }
  return 'multi_potential';
}

/**
 * フラム放物面の埋め込み高さ z(r) = 2√(R_s (r − R_s))（Flamm 1916; MTW §23.8）[ESTABLISHED]
 */
export function flammZ(r: number, rs: number): number {
  if (!(rs > 0)) return 0;
  return 2 * Math.sqrt(rs * Math.max(0, r - rs));
}

/**
 * 外縁 r = rMax で高さ 0 に揃えたフラム放物面の沈み込み dy(r) ≤ 0（−y 方向に深く沈む）。
 * starRadiusRs > 1（中性子星）では表面より内側を一様密度星の球冠（MTW Box 23.1）で C¹ 連続に接続する。
 */
export function flammDepression(r: number, rs: number, rMax: number, starRadiusRs = 0): number {
  if (!(rs > 0)) return 0;
  const rRim = Math.max(rMax, rs * 1.01);
  const zRim = flammZ(rRim, rs);
  if (!(starRadiusRs > 1)) {
    return flammZ(Math.max(r, rs), rs) - zRim;
  }
  const R = starRadiusRs * rs;
  if (r >= R) {
    return flammZ(r, rs) - zRim;
  }
  const zSurf = flammZ(R, rs) - zRim;
  // 一定密度の内部解の空間断面は曲率半径 A = √(R³/R_s) の 3 次元球の球冠：dz/dr = r / √(A² − r²) が r = R で √(R_s/(R−R_s)) に一致
  const a2 = (R * R * R) / rs;
  const capAtR = Math.sqrt(Math.max(0, a2 - R * R));
  const capAtRNow = Math.sqrt(Math.max(0, a2 - r * r));
  return zSurf - (capAtRNow - capAtR);
}

/**
 * 単体シュワルツシルト時空における静的観測者の固有時比 dτ/dt：
 *   - 外部 r ≥ max(R_s, R★)：√(1 − R_s/r) [ESTABLISHED]
 *   - 中性子星の内部（一様密度球、r < R★）：3/2 √(1 − R_s/R★) − 1/2 √(1 − R_s r² / R★³) [APPROXIMATION]
 */
export function flammTimeRate(r: number, rs: number, starRadiusRs = 0): number {
  if (!(rs > 0)) return 1;
  if (!(starRadiusRs > 1)) {
    return Math.sqrt(Math.max(0, 1 - rs / Math.max(r, rs)));
  }
  const R = starRadiusRs * rs;
  if (r >= R) {
    return Math.sqrt(Math.max(0, 1 - rs / r));
  }
  const lapseSurf = Math.sqrt(Math.max(0, 1 - rs / R));
  const lapseCenter = Math.sqrt(Math.max(0, 1 - (rs * r * r) / (R * R * R)));
  return Math.max(0, 1.5 * lapseSurf - 0.5 * lapseCenter);
}

export interface MultiWellBody {
  x: number;
  y: number;
  z: number;
  rs: number;
  radius: number;
}

/** 多体シーンの重力井戸の最大深さ係数（シート半径 rMax に対する比）と対数圧縮係数 [ILLUSTRATIVE] */
export const MULTI_WELL_DEPTH_RATIO = 0.36;
export const MULTI_WELL_LOG_ALPHA = 18;
/** 弱場（太陽系・惑星など）で太陽・大惑星・地球・衛星の井戸を同時に見やすくする質量圧縮指数 M^p [ILLUSTRATIVE] */
export const WEAK_FIELD_MASS_EXPONENT = 0.25;

/** 各天体の重力ポテンシャル軟化半径 [世界単位] */
export function multiWellSoftening(body: Pick<MultiWellBody, 'rs' | 'radius'>, rMax: number): number {
  return Math.max(0.6 * body.radius, 1.05 * body.rs, 0.018 * rMax, 1e-12);
}

export interface PreparedWellBody {
  x: number;
  y: number;
  z: number;
  weight: number;
  eps: number;
  physicalRs: number;
}

export interface PreparedWellField {
  bodies: readonly PreparedWellBody[];
  phiRef: number;
  phiRim: number;
  strongField: boolean;
  rsMax: number;
}

/**
 * シート中心基準の天体群から多体重力井戸を準備する：
 *   1. シート範囲内（r ≤ 1.25 rMax）の天体を優先して選び、視界外の遠方の大質量天体によるスケール潰れを防ぐ。
 *   2. 強重力（連星 BH/NS）では実際の質量比、弱場（太陽系など）では M^{0.25} 圧縮で惑星や衛星もくぼみが見えるようにする [ILLUSTRATIVE]。
 *   3. 外縁基準 φ_rim はシート円周 8 点の最小ポテンシャルから計算する。
 */
export function prepareMultiWellField(
  bodies: readonly MultiWellBody[],
  rMax: number,
  maxBodies = 16,
): PreparedWellField {
  const positive = bodies.filter((b) => b.rs > 0);
  if (positive.length === 0 || !(rMax > 0)) {
    return { bodies: [], phiRef: 1, phiRim: 0, strongField: false, rsMax: 0 };
  }
  const limit = 1.25 * rMax;
  const inSheet = positive.filter((b) => Math.hypot(b.x, b.z) <= limit);
  const selected =
    inSheet.length > 0
      ? inSheet.slice().sort((a, b) => b.rs - a.rs).slice(0, maxBodies)
      : positive
          .slice()
          .sort((a, b) => Math.hypot(a.x, a.y, a.z) - Math.hypot(b.x, b.y, b.z))
          .slice(0, maxBodies);

  let physPhiRef = 0;
  let rsMax = 0;
  for (const b of selected) {
    const eps = multiWellSoftening(b, rMax);
    physPhiRef = Math.max(physPhiRef, (0.5 * b.rs) / eps);
    if (b.rs > rsMax) rsMax = b.rs;
  }
  const strongField = physPhiRef > 0.02;
  const safeRsMax = Math.max(rsMax, 1e-30);

  const prepared: PreparedWellBody[] = selected.map((b) => ({
    x: b.x,
    y: b.y,
    z: b.z,
    eps: multiWellSoftening(b, rMax),
    physicalRs: b.rs,
    weight: strongField ? b.rs / safeRsMax : Math.pow(b.rs / safeRsMax, WEAK_FIELD_MASS_EXPONENT),
  }));

  const evalPhiNorm = (x: number, z: number): number => {
    let phi = 0;
    for (const b of prepared) {
      const dx = x - b.x;
      const dy = b.y;
      const dz = z - b.z;
      phi += (0.5 * b.weight) / Math.sqrt(dx * dx + dy * dy + dz * dz + b.eps * b.eps);
    }
    return phi;
  };

  let phiRef = evalPhiNorm(0, 0);
  for (const b of prepared) {
    phiRef = Math.max(phiRef, evalPhiNorm(b.x, b.z));
  }
  phiRef = Math.max(phiRef, 1e-18);

  let minRimPhi = Infinity;
  for (let k = 0; k < 8; k++) {
    const th = (k * Math.PI) / 4;
    const p = evalPhiNorm(rMax * Math.cos(th), rMax * Math.sin(th));
    if (p < minRimPhi) minRimPhi = p;
  }
  const phiRim = Math.min(Number.isFinite(minRimPhi) ? minRimPhi : 0, 0.92 * phiRef);

  return { bodies: prepared, phiRef, phiRim, strongField, rsMax: safeRsMax };
}

/**
 * 複数天体・弱場シーン用の重力井戸の沈み込み量 dy と色の指標 [APPROXIMATION]。
 * 強重力（φ_ref > 0.02）では 1 − dτ/dt、弱場（太陽系・単体惑星など）では井戸深さ比で色を付ける。
 */
export function multiBodyWellSample(
  x: number,
  z: number,
  bodies: readonly MultiWellBody[],
  rMax: number,
): { dy: number; phi: number; timeRate: number; colorT: number } {
  const field = prepareMultiWellField(bodies, rMax);
  if (field.bodies.length === 0) return { dy: 0, phi: 0, timeRate: 1, colorT: 0 };
  let phiNorm = 0;
  let phiPhys = 0;
  for (const b of field.bodies) {
    const dx = x - b.x;
    const dy = b.y;
    const dz = z - b.z;
    const invDist = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz + b.eps * b.eps);
    phiNorm += 0.5 * b.weight * invDist;
    phiPhys += 0.5 * b.physicalRs * invDist;
  }
  const denom = Math.log(1 + MULTI_WELL_LOG_ALPHA);
  const rawU =
    (Math.log(1 + MULTI_WELL_LOG_ALPHA * (phiNorm / field.phiRef)) -
      Math.log(1 + MULTI_WELL_LOG_ALPHA * (field.phiRim / field.phiRef))) /
    denom;
  const u = Math.max(0, Math.min(1, rawU));
  const dy = -MULTI_WELL_DEPTH_RATIO * rMax * u;
  const timeRate = Math.sqrt(Math.max(0, 1 - Math.min(1, 2 * phiPhys)));
  const colorT = field.strongField ? 1 - timeRate : 0.78 * u;
  return { dy, phi: phiPhys, timeRate, colorT };
}

export interface LightRayPath {
  /** 衝突パラメータ b [R_s] */
  impactRs: number;
  fate: 'captured' | 'grazing' | 'escaped';
  /** [x, z, arcLen]（R_s 単位）の 3 要素ずつ並んだ頂点列 */
  points: Float32Array;
  /** 頂点数 */
  count: number;
}

/** 3 本の RK4 ベクトル加算 */
function add3(a: Float64Vec3, b: Float64Vec3, s: number): Float64Vec3 {
  return [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
}

/**
 * 赤道面（y = 0）でのシュワルツシルト null 測地線バンドルを計算する（PG 座標、R_s = 1）[ESTABLISHED]。
 * 静的時空の時間反転対称性により、(+1, 0, 0) 向きに射出した光線は逆向き・順向きで同一の空間軌跡を描く。
 */
export function computeLightRayBundle(opts: {
  starRadiusRs: number;
  rMaxRs: number;
  impactRatios?: readonly number[];
}): LightRayPath[] {
  const ratios = opts.impactRatios ?? DEFAULT_LIGHT_RAY_RATIOS;
  const rMax = Math.max(opts.rMaxRs, 6);
  const captureR = Math.max(1.015, opts.starRadiusRs > 1 ? opts.starRadiusRs : 1.015);
  const rEsc = rMax * 1.02;
  const maxSteps = 800;
  const maxStored = 240;
  const out: LightRayPath[] = [];

  for (const ratio of ratios) {
    const b = ratio * CRITICAL_IMPACT_RS;
    if (Math.abs(b) >= rMax * 0.92) continue;
    const xStart = Math.sqrt(Math.max(rMax * rMax - b * b, 9));
    // PG の川の速度で保存角運動量 L = z0 * q_x が所望の b になるよう入射 z0 を反復調整する
    let z0 = b;
    for (let k = 0; k < 5; k++) {
      const qx = covectorFromDirection([-xStart, 0, z0], [1, 0, 0])[0];
      if (Math.abs(qx) > 1e-6) z0 = b / qx;
    }
    let x: Float64Vec3 = [-xStart, 0, z0];
    let q: Float64Vec3 = covectorFromDirection(x, [1, 0, 0]);
    const buf: number[] = [x[0], x[2], 0];
    let arcLen = 0;
    let fate: LightRayPath['fate'] = 'escaped';
    let lastDir: Float64Vec3 = [1, 0, 0];

    for (let i = 0; i < maxSteps; i++) {
      const r = Math.hypot(x[0], x[1], x[2]);
      const k1 = pgRayDerivatives(x, q, 1);
      const dxLen = Math.hypot(k1.dx[0], k1.dx[1], k1.dx[2]);
      if (dxLen > 0) lastDir = [k1.dx[0] / dxLen, k1.dx[1] / dxLen, k1.dx[2] / dxLen];
      if (r <= captureR) {
        fate = 'captured';
        break;
      }
      if (i > 4 && r >= rEsc && x[0] * k1.dx[0] + x[2] * k1.dx[2] > 0) {
        const deflectionRad = Math.atan2(Math.abs(lastDir[2]), lastDir[0]);
        fate = deflectionRad > 1.1 ? 'grazing' : 'escaped';
        break;
      }
      const stepLen = 0.045 * Math.max(r - 0.65, 0.14);
      const h = stepLen / Math.max(dxLen, 1e-9);
      const k2 = pgRayDerivatives(add3(x, k1.dx, h / 2), add3(q, k1.dq, h / 2), 1);
      const k3 = pgRayDerivatives(add3(x, k2.dx, h / 2), add3(q, k2.dq, h / 2), 1);
      const k4 = pgRayDerivatives(add3(x, k3.dx, h), add3(q, k3.dq, h), 1);
      const xn: Float64Vec3 = [
        x[0] + (h / 6) * (k1.dx[0] + 2 * k2.dx[0] + 2 * k3.dx[0] + k4.dx[0]),
        0,
        x[2] + (h / 6) * (k1.dx[2] + 2 * k2.dx[2] + 2 * k3.dx[2] + k4.dx[2]),
      ];
      const qn: Float64Vec3 = [
        q[0] + (h / 6) * (k1.dq[0] + 2 * k2.dq[0] + 2 * k3.dq[0] + k4.dq[0]),
        0,
        q[2] + (h / 6) * (k1.dq[2] + 2 * k2.dq[2] + 2 * k3.dq[2] + k4.dq[2]),
      ];
      arcLen += Math.hypot(xn[0] - x[0], xn[2] - x[2]);
      x = xn;
      q = qn;
      buf.push(x[0], x[2], arcLen);
    }

    const totalPts = buf.length / 3;
    const stride = Math.max(1, Math.ceil(totalPts / maxStored));
    const sampled: number[] = [];
    for (let idx = 0; idx < totalPts; idx += stride) {
      sampled.push(buf[3 * idx]!, buf[3 * idx + 1]!, buf[3 * idx + 2]!);
    }
    if ((totalPts - 1) % stride !== 0) {
      const last = totalPts - 1;
      sampled.push(buf[3 * last]!, buf[3 * last + 1]!, buf[3 * last + 2]!);
    }
    out.push({
      impactRs: b,
      fate,
      points: new Float32Array(sampled),
      count: sampled.length / 3,
    });
  }
  return out;
}
