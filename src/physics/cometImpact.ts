/**
 * 彗星の尾・SL9 の潮汐分裂・チェリャビンスク隕石の大気突入（Phase 3 / Milestone 3A, SPEC §8.3, §11）。
 * three.js 非依存の CPU 参照実装（float64）。
 *
 * 座標系・単位系（節ごとに明記）：
 *   - 彗星の尾：日心慣性系、軌道面 = xy 平面。長さ AU、時間 day。
 *   - SL9     ：木心系、軌道面内の 2 次元座標（+x = 近木点方向、+y = 近木点での進行方向）。長さ R_J、時間は近木点からの秒。
 *   - 大気突入：球形の地球の鉛直面内。SI（m, s, kg, Pa）。時間は高度 100 km を通過してからの秒。
 *
 * 出典：
 *   [Burns1979]  J. A. Burns, P. L. Lamy, S. Soter, Icarus 40, 1（輻射圧比 β）
 *   [FP1968]     M. L. Finson, R. F. Probstein, ApJ 154, 327（ダスト尾のシンダイン・シンクロン解析）
 *   [Barker]     放物線軌道の時間–真近点角の関係（Barker の式。例：Danby, Fundamentals of Celestial Mechanics §6）
 *   [Roche]      流体衛星のロッシュ限界 d ≈ 2.44 R (ρ_M/ρ_m)^(1/3)
 *   [Asphaug96]  E. Asphaug, W. Benz, Icarus 121, 225（SL9 は強度がほとんどないラブルパイル）
 *   [Chyba1993]  C. F. Chyba, P. J. Thomas, K. J. Zahnle, Nature 361, 40（パンケーキモデル）
 *   [Collins2005] G. S. Collins, H. J. Melosh, R. A. Marcus, Meteoritics & Planet. Sci. 40, 817
 *   [Popova2013] O. P. Popova et al., Science 342, 1069（チェリャビンスクの観測諸元）
 */

// ───────────────────────────── 定数 ─────────────────────────────

export const AU_KM = 149_597_870.7;
/** 太陽の重力定数 μ = k²（Gauss 定数 k = 0.01720209895）[AU³/day²] */
export const SUN_MU_AU3_DAY2 = 0.01720209895 ** 2;
/** 万有引力定数 [m³ kg⁻¹ s⁻²]（CODATA 2018） */
export const GRAVITATIONAL_CONSTANT = 6.6743e-11;
/** TNT 換算 1 kt [J] */
export const KT_TNT_J = 4.184e12;
export const EARTH_RADIUS_M = 6_371_000;
const STANDARD_GRAVITY = 9.80665;

export const JUPITER = {
  massKg: 1.898e27,
  radiusKm: 69_911,
  densityKgM3: 1326,
  rotationPeriodS: 9.925 * 3600,
  flattening: 0.0649,
} as const;

/** A〜W（I と O を除く 21 個）[OBSERVED] */
const SL9_LABELS = 'ABCDEFGHJKLMNPQRSTUVW'.split('');

export const SL9 = {
  /** 分裂前の核の半径 [m]（推定値。不確か） */
  nucleusRadiusM: 900,
  densityKgM3: 500,
  /**
   * 引張強度の既定値 [Pa] [APPROXIMATION]。
   * この大きさ・密度の核が近木点 1.35 R_J で受ける潮汐応力は G M ρ R²/r³ ≈ 61 Pa しかないため、
   * 分裂が起きるには強度がそれより小さい必要がある（[Asphaug96] ラブルパイル）。500 Pa では分裂しない。
   */
  tensileStrengthPa: 30,
  perijoveRj: 1.35,
  fragmentCount: SL9_LABELS.length,
  fragmentLabels: SL9_LABELS as readonly string[],
  /** 最初の衝突（A, 1994-07-16 約 20 時 UT）から最後の衝突（W, 07-22 約 8 時 UT）まで [s] */
  impactSpanS: 5.5 * 86400,
  /** 衝突点の木星緯度 [deg]（南半球） */
  impactLatitudeDeg: -44,
  /**
   * 砕片列の広がる速さ（軌道上の時刻のずれ / 分裂からの経過時間）。[ILLUSTRATIVE]
   * 実際には数か月かけて伸びた列を、近木点通過中に見えるよう誇張している。
   */
  spreadRate: 0.1,
} as const;

export const CHELYABINSK = {
  diameterM: 19.5,
  speedKmS: 19.16,
  entryAngleDeg: 18.3,
  densityKgM3: 3300,
  tensileStrengthPa: 1.5e6,
  /** 観測された爆発（最大発光）高度 [km] と総エネルギー [kt TNT] [Popova2013 ほか] */
  observedPeakAltitudeKm: 29.7,
  observedEnergyKt: [440, 500] as const,
} as const;

export const ATMOSPHERE = { rho0: 1.225, scaleHeightM: 7600 } as const;

/** 抵抗係数（m dv/dt = −(C_D/2) ρ A v²）[APPROXIMATION] */
const DRAG_COEFFICIENT = 1.7;
/** アブレーション係数 σ [s²/m²]（dm/dt = −σ (C_D/2) ρ A v³）[APPROXIMATION] */
const ABLATION_COEFFICIENT = 1.0e-8;
/** パンケーキの半径の上限（初期半径の倍数）[APPROXIMATION]。観測の爆発高度 29.7 km に近くなるように選んだ値 */
const PANCAKE_LIMIT = 4;

// ───────────────────────────── 彗星の尾 ─────────────────────────────

export type Vec3 = [number, number, number];

export interface OrbitState {
  /** 日心位置 [AU] */
  position: Vec3;
  /** 速度 [AU/day] */
  velocity: Vec3;
}

/**
 * 近日点距離 q の放物線軌道上で、日心距離 r にいる（近日点通過後の）彗星の状態。反時計回り。
 * cos²(ν/2) = q/r、|v|² = 2μ/r。r < q は近日点へ丸める。
 */
export function cometStateAtDistance(rAu: number, qAu = 0.5): OrbitState {
  const q = Math.min(qAu, rAu);
  const r = Math.max(rAu, q);
  const nu = 2 * Math.acos(Math.min(1, Math.sqrt(q / r)));
  const c = Math.cos(nu);
  const s = Math.sin(nu);
  // 放物線の速度 = √(μ/p) (−sin ν, e + cos ν)、p = 2q、e = 1
  const k = Math.sqrt(SUN_MU_AU3_DAY2 / (2 * q));
  return { position: [r * c, r * s, 0], velocity: [-k * s, k * (1 + c), 0] };
}

/** イオン尾の向き：反太陽方向 +r̂（β ≫ 1。太陽風の収差角は無視）[APPROXIMATION] */
export function ionTailDirection(rSun: Readonly<Vec3>): Vec3 {
  const n = Math.hypot(rSun[0], rSun[1], rSun[2]);
  return n > 0 ? [rSun[0] / n, rSun[1] / n, rSun[2] / n] : [1, 0, 0];
}

/** 太陽風の速さの代表値 [km/s]（低速の太陽風）[ESTABLISHED] */
export const SOLAR_WIND_KMS = 400;

/** イオン尾の光行差の角 [deg]：彗星の速度の太陽風に垂直な成分 v⊥ と太陽風の速さ v_sw から atan(v⊥ / v_sw) */
export function ionTailAberrationDeg(vPerpKms: number, vSwKms = SOLAR_WIND_KMS): number {
  return (Math.atan(vPerpKms / vSwKms) * 180) / Math.PI;
}

/**
 * 光行差を入れたイオン尾の向き：彗星から見た太陽風の速度 v_sw r̂ − v を規格化（Hoffmeister 1943・Brandt の説明）[ESTABLISHED]。
 * 尾は反太陽方向から公転の後ろ側へ数度傾く。state は AU・日の単位。
 */
export function ionTailDirectionAberrated(state: OrbitState, vSwKms = SOLAR_WIND_KMS): Vec3 {
  const [x, y, z] = state.position;
  const r = Math.hypot(x, y, z);
  const k = AU_KM / 86400;
  const w: Vec3 = [
    (vSwKms * x) / r - state.velocity[0] * k,
    (vSwKms * y) / r - state.velocity[1] * k,
    (vSwKms * z) / r - state.velocity[2] * k,
  ];
  const n = Math.hypot(w[0], w[1], w[2]);
  return [w[0] / n, w[1] / n, w[2] / n];
}

/**
 * ヘニー・グリーンスタインの位相関数（全立体角で 1 に規格化）。cosθ は入射の向きと散乱した向きの角（前方 = 1）。
 * 彗星の塵は強い前方散乱（g ≈ 0.6〜0.7、Marcus 2007 の合成位相関数の前方の山）[APPROXIMATION]。
 */
export function henyeyGreenstein(cosTheta: number, g: number): number {
  const d = 1 + g * g - 2 * g * cosTheta;
  return (1 - g * g) / (4 * Math.PI * d * Math.sqrt(d));
}

/** RK4（軌道面内の 2 次元、中心力 −μ r/|r|³）。s = [x, y, vx, vy] */
function propagate(s: number[], mu: number, dt: number, steps: number): number[] {
  const h = dt / steps;
  const deriv = (y: number[]): number[] => {
    const r = Math.hypot(y[0], y[1]);
    const k = -mu / (r * r * r);
    return [y[2], y[3], k * y[0], k * y[1]];
  };
  let y = s;
  for (let i = 0; i < steps; i++) {
    const k1 = deriv(y);
    const k2 = deriv(y.map((v, j) => v + 0.5 * h * k1[j]));
    const k3 = deriv(y.map((v, j) => v + 0.5 * h * k2[j]));
    const k4 = deriv(y.map((v, j) => v + h * k3[j]));
    y = y.map((v, j) => v + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
  }
  return y;
}

/**
 * シンダイン上の点 [FP1968]：τ 日前に核から初速 0 で放出され、実効重力 μ(1−β) で運動した粒子の、
 * 現在の核に対する相対位置 [AU]（軌道面は xy。放出速度とローレンツ力は無視）[APPROXIMATION]。
 */
export function dustSyndyneOffset(state: OrbitState, beta: number, tauDays: number): Vec3 {
  const now = [state.position[0], state.position[1], state.velocity[0], state.velocity[1]];
  const steps = Math.max(16, Math.ceil(tauDays * 4));
  const emitted = propagate(now, SUN_MU_AU3_DAY2, -tauDays, steps);
  const grain = propagate(emitted, SUN_MU_AU3_DAY2 * (1 - beta), tauDays, steps);
  return [grain[0] - state.position[0], grain[1] - state.position[1], 0];
}

/** 活動度（受ける日射 ∝ r⁻²、1 AU で 1）[APPROXIMATION] */
export function cometActivity(rAu: number): number {
  const r = Math.max(rAu, 0.05);
  return 1 / (r * r);
}

// ───────────────────────────── SL9 ─────────────────────────────

/** 流体ロッシュ限界 2.44 R (ρ_primary/ρ_body)^(1/3)（R と同じ単位）[Roche] */
export function fluidRocheLimit(primaryRadius: number, primaryDensity: number, bodyDensity: number): number {
  return 2.44 * primaryRadius * Math.cbrt(primaryDensity / bodyDensity);
}

/** 潮汐による引張応力の目安 σ = G M ρ_c R_c² / r³ [Pa] */
export function tidalStressPa(rM: number, primaryMassKg: number, bodyDensity: number, bodyRadiusM: number): number {
  return (GRAVITATIONAL_CONSTANT * primaryMassKg * bodyDensity * bodyRadiusM * bodyRadiusM) / (rM * rM * rM);
}

const JUPITER_RADIUS_M = JUPITER.radiusKm * 1000;
const JUPITER_MU = GRAVITATIONAL_CONSTANT * JUPITER.massKg;

export const SL9_ROCHE_RJ = fluidRocheLimit(1, JUPITER.densityKgM3, SL9.densityKgM3);

export function sl9TidalStressPa(rRj: number): number {
  return tidalStressPa(rRj * JUPITER_RADIUS_M, JUPITER.massKg, SL9.densityKgM3, SL9.nucleusRadiusM);
}

/** 最接近距離 perijoveRj を通る核が分裂するか（ロッシュ限界の内側、かつ潮汐応力 > 引張強度） */
export function sl9Breaks(strengthPa: number, perijoveRj: number = SL9.perijoveRj): boolean {
  return perijoveRj < SL9_ROCHE_RJ && sl9TidalStressPa(perijoveRj) > strengthPa;
}

export interface ParabolicState {
  x: number;
  y: number;
  r: number;
}

/** 放物線軌道（近点距離 q、重力定数 μ、近点通過からの時刻 t）[Barker]。単位は q・μ・t に揃える */
export function parabolicState(t: number, q: number, mu: number): ParabolicState {
  // D = tan(ν/2) は D³ + 3D = 3W の実根、W = t / √(2q³/μ)
  const w = t / Math.sqrt((2 * q * q * q) / mu);
  const a = 1.5 * Math.abs(w);
  const b = Math.cbrt(a + Math.sqrt(a * a + 1));
  const d = Math.sign(w) * (b - 1 / b);
  return { x: q * (1 - d * d), y: 2 * q * d, r: q * (1 + d * d) };
}

/** SL9 の親天体（1992 年の通過。e ≈ 0.996 の長楕円を放物線で近似）[APPROXIMATION]。長さ R_J */
export function sl9ParentState(tSec: number): ParabolicState {
  const p = parabolicState(tSec, SL9.perijoveRj * JUPITER_RADIUS_M, JUPITER_MU);
  return { x: p.x / JUPITER_RADIUS_M, y: p.y / JUPITER_RADIUS_M, r: p.r / JUPITER_RADIUS_M };
}

/** 分裂する時刻（近木点から [s]、負 = 通過前）。分裂しなければ null */
export function sl9BreakupTimeSec(strengthPa: number): number | null {
  if (!sl9Breaks(strengthPa)) return null;
  // 往路で σ(r) = 強度 となる半径（ロッシュ限界より外なら限界の半径）
  const rStress = SL9.perijoveRj * Math.cbrt(sl9TidalStressPa(SL9.perijoveRj) / strengthPa);
  const r = Math.min(rStress, SL9_ROCHE_RJ);
  const q = SL9.perijoveRj;
  const d = Math.sqrt(Math.max(r / q - 1, 0));
  const unitTime = Math.sqrt((2 * (q * JUPITER_RADIUS_M) ** 3) / JUPITER_MU);
  return -unitTime * (d + (d * d * d) / 3);
}

export interface FragmentPosition extends ParabolicState {
  label: string;
  /** 親の軌道上のどの時刻の位置にいるか [s]（先頭ほど大きい） */
  orbitTimeSec: number;
}

/**
 * 砕片 index（0 = A が先頭、20 = W が最後尾）の位置。分裂前は親と一致し、分裂後は同じ軌道の上を
 * 時刻のずれ ξ·κ·(t − t_break) だけ前後して進む（軌道接線方向の列）。[APPROXIMATION / ILLUSTRATIVE]
 */
export function sl9FragmentPosition(index: number, tSec: number, strengthPa: number): FragmentPosition {
  const tb = sl9BreakupTimeSec(strengthPa);
  const xi = 1 - (2 * index) / (SL9.fragmentCount - 1);
  const orbitTimeSec = tb === null || tSec <= tb ? tSec : tSec + xi * SL9.spreadRate * (tSec - tb);
  return { ...sl9ParentState(orbitTimeSec), orbitTimeSec, label: SL9.fragmentLabels[index] };
}

/** 衝突時刻（A の衝突からの秒）。実際の間隔は不等だが等間隔で表す [APPROXIMATION] */
export function sl9ImpactTimeSec(index: number): number {
  return (index / (SL9.fragmentCount - 1)) * SL9.impactSpanS;
}

// ───────────────────────────── 大気突入 ─────────────────────────────

export function atmosphereDensity(altitudeM: number): number {
  return ATMOSPHERE.rho0 * Math.exp(-Math.max(altitudeM, 0) / ATMOSPHERE.scaleHeightM);
}

export interface EntryParams {
  diameterM: number;
  speedKmS: number;
  entryAngleDeg: number;
  densityKgM3: number;
  tensileStrengthPa: number;
}

export interface EntrySample {
  t: number;
  altitudeKm: number;
  speedKmS: number;
  massKg: number;
  /** パンケーキ化した半径 / 初期半径 */
  radiusFactor: number;
  /** 水平面から下向きの飛行経路角 [deg] */
  angleDeg: number;
  /** 地表に沿った進行距離 [km] */
  downrangeKm: number;
  ramPressurePa: number;
  energyDepositedKt: number;
  /** エネルギー解放率 [kt/s] */
  powerKtS: number;
}

export interface EntryTrajectory {
  params: EntryParams;
  samples: EntrySample[];
  /** 動圧が引張強度を超えた瞬間（超えなければ null） */
  fragmentation: EntrySample | null;
  /** 単位高度あたりのエネルギー解放 −dE/dh が最大の高度 [km] */
  peakAltitudeKm: number;
  /** その高度を通過した時刻 [s] */
  peakTimeSec: number;
  maxPowerKtS: number;
  initialEnergyKt: number;
  depositedKt: number;
  reachedGround: boolean;
}

const ENTRY_ALTITUDE_M = 100_000;
const ENTRY_DT = 0.002;
const SAMPLE_EVERY = 10;
const PEAK_BIN_KM = 0.5;

/**
 * 大気突入の積分（指数大気・抵抗・アブレーション・重力と地表の曲率・パンケーキ拡がり）。
 *   dv/dt = −(C_D/2) ρ A v²/m + g sin γ
 *   dm/dt = −σ (C_D/2) ρ A v³
 *   dh/dt = −v sin γ、 dγ/dt = (g/v − v/(R+h)) cos γ
 *   ρv² ≥ S となった後：r d²r/dt² = ρ v² / (2 ρ_m)（[Chyba1993], [Collins2005]）、r ≤ 4 r₀
 * γ は水平面から下向きを正。
 */
export function simulateEntry(overrides: Partial<EntryParams> = {}): EntryTrajectory {
  const params: EntryParams = {
    diameterM: CHELYABINSK.diameterM,
    speedKmS: CHELYABINSK.speedKmS,
    entryAngleDeg: CHELYABINSK.entryAngleDeg,
    densityKgM3: CHELYABINSK.densityKgM3,
    tensileStrengthPa: CHELYABINSK.tensileStrengthPa,
    ...overrides,
  };
  const r0 = params.diameterM / 2;
  const m0 = (params.densityKgM3 * Math.PI * params.diameterM ** 3) / 6;
  let h = ENTRY_ALTITUDE_M;
  let v = params.speedKmS * 1000;
  let m = m0;
  let radius = r0;
  let radiusRate = 0;
  let gamma = (params.entryAngleDeg * Math.PI) / 180;
  let x = 0;
  let t = 0;
  let deposited = 0;
  let broken = false;
  const initialEnergy = 0.5 * m0 * v * v;

  const samples: EntrySample[] = [];
  let fragmentation: EntrySample | null = null;
  const bins = new Map<number, { energy: number; time: number }>();
  const sample = (power: number): EntrySample => ({
    t,
    altitudeKm: h / 1000,
    speedKmS: v / 1000,
    massKg: m,
    radiusFactor: radius / r0,
    angleDeg: (gamma * 180) / Math.PI,
    downrangeKm: x / 1000,
    ramPressurePa: atmosphereDensity(h) * v * v,
    energyDepositedKt: deposited / KT_TNT_J,
    powerKtS: power / KT_TNT_J,
  });

  let power = 0;
  let maxPower = 0;
  for (let step = 0; step < 100_000; step++) {
    const rho = atmosphereDensity(h);
    const ram = rho * v * v;
    if (!broken && ram >= params.tensileStrengthPa) {
      broken = true;
      fragmentation = sample(power);
      samples.push(fragmentation);
    } else if (step % SAMPLE_EVERY === 0) {
      samples.push(sample(power));
    }

    if (broken && radius < PANCAKE_LIMIT * r0) {
      radiusRate += (ram / (2 * params.densityKgM3 * radius)) * ENTRY_DT;
      radius = Math.min(radius + radiusRate * ENTRY_DT, PANCAKE_LIMIT * r0);
    }
    const area = Math.PI * radius * radius;
    const dragForce = 0.5 * DRAG_COEFFICIENT * rho * area * v * v;
    const g = STANDARD_GRAVITY * (EARTH_RADIUS_M / (EARTH_RADIUS_M + h)) ** 2;
    const energyBefore = 0.5 * m * v * v;
    const gravityWork = m * g * Math.sin(gamma) * v * ENTRY_DT;
    // 抵抗とアブレーションは指数形で更新（大きな減速でも v・m が負にならない）
    const vNext = v * Math.exp((-dragForce / (m * v)) * ENTRY_DT) + g * Math.sin(gamma) * ENTRY_DT;
    const mNext = m * Math.exp(((-ABLATION_COEFFICIENT * dragForce * v) / m) * ENTRY_DT);
    const dE = Math.max(0, energyBefore + gravityWork - 0.5 * mNext * vNext * vNext);

    const dh = -v * Math.sin(gamma) * ENTRY_DT;
    x += v * Math.cos(gamma) * (EARTH_RADIUS_M / (EARTH_RADIUS_M + h)) * ENTRY_DT;
    gamma += (g / v - v / (EARTH_RADIUS_M + h)) * Math.cos(gamma) * ENTRY_DT;
    h += dh;
    v = vNext;
    m = mNext;
    t += ENTRY_DT;
    deposited += dE;
    power = dE / ENTRY_DT;
    maxPower = Math.max(maxPower, power);

    const bin = Math.floor(h / 1000 / PEAK_BIN_KM);
    const b = bins.get(bin) ?? { energy: 0, time: t };
    b.energy += dE;
    bins.set(bin, b);

    // 終了：地表、暗黒飛行（超音速でなくなる）、燃え尽き、大気をかすめて脱出
    if (h <= 0 || v < 1000 || m < 0.01 * m0 || h > ENTRY_ALTITUDE_M + 500) break;
  }
  const reachedGround = h <= 0;
  h = Math.max(h, 0);
  samples.push(sample(0));

  let peakBin = 0;
  let peak = { energy: -1, time: 0 };
  for (const [bin, b] of bins) {
    if (b.energy > peak.energy) {
      peak = b;
      peakBin = bin;
    }
  }
  return {
    params,
    samples,
    fragmentation,
    peakAltitudeKm: Math.max(0, (peakBin + 0.5) * PEAK_BIN_KM),
    peakTimeSec: peak.time,
    maxPowerKtS: maxPower / KT_TNT_J,
    initialEnergyKt: initialEnergy / KT_TNT_J,
    depositedKt: deposited / KT_TNT_J,
    reachedGround,
  };
}

/** 時刻 t の状態。t < 0 は大気圏外の直線の接近、最後のサンプル以降は終端の値を保持する */
export function sampleEntry(traj: EntryTrajectory, t: number): EntrySample {
  const s = traj.samples;
  const first = s[0];
  if (t <= 0) {
    const a = (first.angleDeg * Math.PI) / 180;
    return {
      ...first,
      t,
      altitudeKm: first.altitudeKm - first.speedKmS * Math.sin(a) * t,
      downrangeKm: first.speedKmS * Math.cos(a) * t,
      ramPressurePa: atmosphereDensity((first.altitudeKm - first.speedKmS * Math.sin(a) * t) * 1000) * (first.speedKmS * 1000) ** 2,
    };
  }
  const last = s[s.length - 1];
  if (t >= last.t) return { ...last, powerKtS: 0 };
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof EntrySample)[]) out[k] = a[k] + (b[k] - a[k]) * f;
  return out;
}

// ───────────────────────────── 自動の時間倍率 ─────────────────────────────

export type ImpactMode = 'chelyabinsk' | 'sl9';
export type Sl9Act = 'passage' | 'impact';

export interface ImpactTimeState {
  /** chelyabinsk：高度 [km] */
  altitudeKm?: number;
  /** sl9：passage は近木点から、impact は最初の衝突からの秒 */
  timeSec?: number;
  act?: Sl9Act;
}

function smooth(a: number, b: number, x: number): number {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

/** 対数空間で滑らかに切り替える */
function logMix(a: number, b: number, w: number): number {
  return a * (b / a) ** w;
}

/**
 * 再生の時間倍率（シミュレーション秒 / 実秒）[ILLUSTRATIVE]。
 *   chelyabinsk：高度 100 km より上は 10 倍、80〜15 km は実時間、8 km より下（残煙）は 4 倍。
 *   sl9 passage：近木点の前後 1 時間は毎秒 10 分、遠方は毎秒 30 分。
 *   sl9 impact ：最初の衝突まで毎秒 1 時間、衝突が続く間は毎秒 4 時間。
 */
export function recommendedImpactTimeScale(mode: ImpactMode, state: ImpactTimeState): number {
  if (mode === 'chelyabinsk') {
    const h = state.altitudeKm ?? 0;
    if (h >= 80) return logMix(1, 10, smooth(80, 100, h));
    return logMix(4, 1, smooth(8, 15, h));
  }
  const t = state.timeSec ?? 0;
  if (state.act === 'impact') return logMix(3600, 14400, smooth(-3600, 3600, t));
  return logMix(600, 1800, smooth(3600, 3 * 3600, Math.abs(t)));
}
