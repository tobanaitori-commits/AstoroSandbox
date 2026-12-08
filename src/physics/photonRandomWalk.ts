/**
 * 太陽内部の光子ランダムウォーク（Milestone 2B）。
 *
 * 座標系：太陽中心のデカルト座標、長さは R_sun（球の半径 = 1）。実物理の時間・長さは SI。
 *
 * 1) 表示用の軌跡（generatePhotonWalk）：固定長 stepR の 3D 等方ランダムウォーク。
 *    実際の平均自由行程（10⁻⁴〜10⁻³ m）は R_sun の 10⁻¹² 倍で描けないため、歩幅は大幅な誇張 [ILLUSTRATIVE]。
 * 2) 実物理の拡散時間：拡散近似 D = c l/3 で、中心から半径 R まで到達する平均時間は
 *    l が一定なら t = R²/(6D) = R²/(2 c l)、l が半径によるなら t = ∫₀^R r dr / (c l(r))。[ESTABLISHED]
 *    （S. Chandrasekhar 1943, Rev. Mod. Phys. 15, 1。太陽への適用は R. Mitalas & K. R. Sills 1992,
 *    ApJ 401, 759：平均約 1.7×10⁵ 年。）定義や不透明度で値は 10⁴〜2×10⁵ 年の幅があり、
 *    ここの l(r) は solarModel.ts の粗い見積もりなので桁の目安 [APPROXIMATION]。
 */
import { mulberry32 } from '../core/timeController';
import { RADIATIVE_CONVECTIVE_BOUNDARY, SOLAR_RADIUS_M, sampleSolarInterior } from './solarModel';

const SPEED_OF_LIGHT = 299_792_458;
/** ユリウス年 [s] */
const YEAR_S = 3.15576e7;

export interface PhotonWalk {
  seed: number;
  /** 歩幅 [R_sun] */
  stepR: number;
  /** (stepsTaken + 1) 点の xyz [R_sun]。0 番目は中心 */
  points: Float32Array;
  stepsTaken: number;
  /** 表面に達した歩（達しなければ null） */
  escapedStep: number | null;
}

export function generatePhotonWalk(seed: number, maxSteps: number, stepR: number): PhotonWalk {
  const rnd = mulberry32(seed);
  const pts: number[] = [0, 0, 0];
  let x = 0;
  let y = 0;
  let z = 0;
  let escapedStep: number | null = null;
  let n = 0;
  while (n < maxSteps && escapedStep === null) {
    // 球面上の一様分布：cos θ と φ が一様
    const ct = 2 * rnd() - 1;
    const st = Math.sqrt(Math.max(0, 1 - ct * ct));
    const ph = 2 * Math.PI * rnd();
    const dx = st * Math.cos(ph);
    const dy = ct;
    const dz = st * Math.sin(ph);
    n++;
    const nx = x + stepR * dx;
    const ny = y + stepR * dy;
    const nz = z + stepR * dz;
    if (nx * nx + ny * ny + nz * nz >= (1 - 1e-6) ** 2) {
      // 表面との交点で打ち切る：|x + h d| = 1。float32 に丸めても外へ出ないよう半径を僅かに内側へ置く
      const b = x * dx + y * dy + z * dz;
      const h = -b + Math.sqrt(Math.max(0, b * b - (x * x + y * y + z * z - 1)));
      const ex = x + h * dx;
      const ey = y + h * dy;
      const ez = z + h * dz;
      const k = (1 - 5e-7) / Math.hypot(ex, ey, ez);
      x = ex * k;
      y = ey * k;
      z = ez * k;
      escapedStep = n;
    } else {
      x = nx;
      y = ny;
      z = nz;
    }
    pts.push(x, y, z);
  }
  return { seed, stepR, points: Float32Array.from(pts), stepsTaken: n, escapedStep };
}

/**
 * 軌跡を第 1 象限（x, y, z ≥ 0）へ折り返す（切欠き断面の中に表示するため）。
 * 座標面での反射は半径を変えず、反射壁をもつランダムウォークと統計的に同じ。offset は断面との重なりを避ける量。
 */
export function foldIntoOctant(points: Float32Array, offset: number): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i++) out[i] = Math.abs(points[i]) + offset;
  return out;
}

/** 光が R_sun を直進する時間 [s]（約 2.32 s） */
export function sunLightCrossingSeconds(): number {
  return SOLAR_RADIUS_M / SPEED_OF_LIGHT;
}

/**
 * 中心から rOuter [R_sun] まで拡散で達する平均時間 [s]：t = ∫ r dr / (c l(r))。
 * 既定の rOuter は放射層の外縁。その外の対流層ではエネルギーは主に対流で運ばれる（約 1 か月）。
 */
export function solarPhotonDiffusionSeconds(rOuter = RADIATIVE_CONVECTIVE_BOUNDARY): number {
  const n = 2000;
  const dr = rOuter / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = (i + 0.5) * dr;
    sum += r / sampleSolarInterior(r).meanFreePathM;
  }
  return (sum * dr * SOLAR_RADIUS_M * SOLAR_RADIUS_M) / SPEED_OF_LIGHT;
}

export function solarPhotonDiffusionYears(rOuter = RADIATIVE_CONVECTIVE_BOUNDARY): number {
  return solarPhotonDiffusionSeconds(rOuter) / YEAR_S;
}

/** 平均自由行程 l [m] が一様な球の拡散時間 R²/(2 c l) [年] */
export function uniformDiffusionYears(meanFreePathM: number, radiusM = SOLAR_RADIUS_M): number {
  return (radiusM * radiusM) / (2 * SPEED_OF_LIGHT * meanFreePathM) / YEAR_S;
}

/** 同条件の平均散乱回数（行路長 c·t を l で割る）R²/(2 l²) */
export function uniformScatterCount(meanFreePathM: number, radiusM = SOLAR_RADIUS_M): number {
  return (radiusM * radiusM) / (2 * meanFreePathM * meanFreePathM);
}
