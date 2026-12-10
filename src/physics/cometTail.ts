/**
 * サンドボックスの彗星（ADR 0032）：頭部の明るさ・コマ・イオン尾・塵の尾（3 次元のシンダイン）。three.js 非依存、float64。
 *
 * 座標系・単位系：恒星（彗星を照らす恒星）の中心の慣性系。向きは呼び出し側の座標系のまま（回転に依らない）。
 *   長さ AU、時間 day、速度 AU/day、μ = k² M [AU³/day²]（k = ガウス定数）。光度は「1 AU から見た 0 等星の明るさ」を 1 とする単位。
 *
 * 出典：
 *   [IAU]      彗星の全光度 m = M1 + 5 log Δ + K1 log r（JPL Horizons の T-mag と同じ式。K1 = 2.5 n）[ESTABLISHED]
 *   [MSY1973]  B. G. Marsden, Z. Sekanina, D. K. Yeomans, AJ 78, 211（水の昇華の g(r)：r₀ = 2.808 AU, m = 2.15, n = 5.093, k = 4.6142）
 *   [Haser]    L. Haser 1957（定常の等方な流出：柱密度 ∝ 1/ρ）
 *   [FP1968]   M. L. Finson, R. F. Probstein, ApJ 154, 327（シンダイン：同じ β の粒を時刻を変えて放出した線）
 *   [Burns1979] J. A. Burns, P. L. Lamy, S. Soter, Icarus 40, 1（β = 輻射圧 / 重力、β ≈ 0.57 Q_pr / (ρ a)、cgs）
 *   [Fulle2004] M. Fulle, Comets II, 565（塵の大きさの分布 n(a) ∝ a^−3.5 前後）
 *   [Marcus2007] J. N. Marcus, ICQ 29, 39（塵の強い前方散乱。g ≈ 0.6 のヘニー・グリーンスタインで近似）
 *   [Brandt]   イオン尾の光行差（太陽風の速度 − 彗星の速度、cometImpact.ionTailDirectionAberrated）
 */
import { AU_KM, SOLAR_WIND_KMS, henyeyGreenstein, ionTailDirectionAberrated, type OrbitState, type Vec3 } from './cometImpact';
import { SB_REF_DISPLAY, SB_REF_MU } from './starCatalog';

/** ガウス定数 k（μ☉ = k² [AU³/day²]） */
export const GAUSS_K = 0.01720209895;

// ── 頭部の明るさ ────────────────────────────────────────────

/** 1 AU から見た全光度（日心距離 r）：H + 2.5 n log r [IAU] */
export function cometMagnitudeAt1Au(H: number, n: number, rAu: number): number {
  return H + 2.5 * n * Math.log10(Math.max(rAu, 1e-3));
}

/** 地心距離 Δ も入れた全光度 [IAU] */
export function cometHeadMagnitude(H: number, n: number, rAu: number, deltaAu: number): number {
  return cometMagnitudeAt1Au(H, n, rAu) + 5 * Math.log10(Math.max(deltaAu, 1e-9));
}

/** 水の昇華の割合 g(r) / g(1)[MSY1973]。3 AU より遠くで急に小さくなる（雪線） */
export function marsdenSublimation(rAu: number): number {
  const g = (r: number) => {
    const x = Math.max(r, 1e-3) / 2.808;
    return x ** -2.15 * (1 + x ** 5.093) ** -4.6142;
  };
  return g(rAu) / g(1);
}

/** 尾の活動の切れ目：近くでは 1、雪線より遠くで 0 へ（g(r) を r^−2.15 で割ったもの）[MSY1973] */
export function sublimationCutoff(rAu: number): number {
  return Math.min(1, marsdenSublimation(rAu) * Math.max(rAu, 1e-3) ** 2.15);
}

// ── コマ ──────────────────────────────────────────────

/**
 * 見えるコマの大きさ R [km]：1 AU・H = 5 で 10⁵ km、明るい（ガスを多く出す）彗星ほど √Q ∝ 10^(−0.2 H) で大きい [ILLUSTRATIVE]。
 * 実際の大きさは見え方（限界の面輝度）で決まるので目安。
 */
export function comaRadiusKm(H: number, rAu: number): number {
  const R = 1e5 * 10 ** (-0.2 * (H - 5)) * Math.sqrt(Math.max(rAu, 0.05));
  return Math.min(3e6, Math.max(1e4, R));
}

/** コマの柱の明るさ [光度 / km²]：F / (π^1.5 R ρ) · exp(−ρ²/R²)（1/ρ [Haser] を R でなだらかに切る。全体の積分が F）[APPROXIMATION] */
export function comaColumn(F: number, R: number, rho: number): number {
  return (F / (Math.PI ** 1.5 * R * Math.max(rho, 1e-9))) * Math.exp(-(rho * rho) / (R * R));
}

// ── 表示の単位 ─────────────────────────────────────────────

export const ARCSEC2_PER_SR = ((180 / Math.PI) * 3600) ** 2;

/** 柱の明るさ [光度 / km²] → 面輝度 [0 等級 / ″²]（距離に依らない） */
export function surfaceFluxPerArcsec2(perKm2: number): number {
  return (perKm2 * AU_KM * AU_KM) / ARCSEC2_PER_SR;
}

/** 面輝度 [0 等級 / ″²] → 表示の値（starCatalog.dsoMeanSurfaceDisplay と同じ換算） */
export function displayFromSurfaceFlux(s: number): number {
  return SB_REF_DISPLAY * 10 ** (0.4 * SB_REF_MU) * s;
}

/** 散乱角 90° で 1 にした塵の位相関数（cosScatter = 入射と散乱の向きの内積。前方 = 1）[Marcus2007] */
export function hgRelative(cosScatter: number, g = DUST_HG_G): number {
  return henyeyGreenstein(cosScatter, g) / henyeyGreenstein(0, g);
}
export const DUST_HG_G = 0.6;

// ── 軌道 ─────────────────────────────────────────────

/** 二体の加速度 −μ r / |r|³ で RK4。刻みは局所の時間尺度 √(r³/μ) の 2%（最大 0.25 日）。dt は負でもよい */
export function propagate3(s: OrbitState, mu: number, dt: number): OrbitState {
  let p = [...s.position] as number[];
  let v = [...s.velocity] as number[];
  let left = dt;
  const acc = (q: number[]) => {
    const r = Math.hypot(q[0], q[1], q[2]);
    const k = -mu / (r * r * r);
    return [k * q[0], k * q[1], k * q[2]];
  };
  let guard = 0;
  while (Math.abs(left) > 1e-12 && guard++ < 200000) {
    const r = Math.hypot(p[0], p[1], p[2]);
    const hMax = mu > 0 ? Math.min(0.25, 0.02 * Math.sqrt((r * r * r) / mu)) : 0.25;
    const h = Math.sign(left) * Math.min(Math.abs(left), hMax);
    const a1 = acc(p);
    const p2 = p.map((x, i) => x + 0.5 * h * v[i]);
    const v2 = v.map((x, i) => x + 0.5 * h * a1[i]);
    const a2 = acc(p2);
    const p3 = p.map((x, i) => x + 0.5 * h * v2[i]);
    const v3 = v.map((x, i) => x + 0.5 * h * a2[i]);
    const a3 = acc(p3);
    const p4 = p.map((x, i) => x + h * v3[i]);
    const v4 = v.map((x, i) => x + h * a3[i]);
    const a4 = acc(p4);
    p = p.map((x, i) => x + (h / 6) * (v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]));
    v = v.map((x, i) => x + (h / 6) * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i]));
    left -= h;
  }
  return { position: p as Vec3, velocity: v as Vec3 };
}

/**
 * シンダインの 1 点 [FP1968]：τ 日前に核から初速 0 で放出され、実効の重力 μ(1−β) で動いた粒の、今の核からの変位 [AU]。
 * emitR は放出したときの核の日心距離 [AU]。放出速度とローレンツ力は入れない [APPROXIMATION]。
 */
export function syndyne3(s: OrbitState, mu: number, beta: number, tauDays: number): { offset: Vec3; emitR: number } {
  const emitted = propagate3(s, mu, -tauDays);
  return syndyneFrom(s, emitted, mu, beta, tauDays);
}

function syndyneFrom(now: OrbitState, emitted: OrbitState, mu: number, beta: number, tauDays: number): { offset: Vec3; emitR: number } {
  const g = propagate3(emitted, mu * (1 - beta), tauDays);
  return {
    offset: [g.position[0] - now.position[0], g.position[1] - now.position[1], g.position[2] - now.position[2]],
    emitR: Math.hypot(...emitted.position),
  };
}

/** 軌道要素（近日点距離 q [AU]・離心率 e・傾斜角・昇交点黄経・近日点引数 [deg]） */
export interface OrbitElements {
  q: number;
  e: number;
  iDeg: number;
  nodeDeg: number;
  periDeg: number;
}

/** 近日点通過から t 日後の位置・速度（黄道座標、AU・AU/day）。e < 1 は楕円、e > 1 は双曲線（e = 1 は 1 − 10⁻⁹ に寄せる） */
export function keplerState(el: OrbitElements, tDays: number, mu: number): OrbitState {
  const e = Math.abs(el.e - 1) < 1e-9 ? 1 - 1e-9 : el.e;
  const a = el.q / Math.abs(1 - e);
  const n = Math.sqrt(mu / (a * a * a));
  const M = n * tDays;
  let x: number;
  let y: number;
  let vx: number;
  let vy: number;
  if (e < 1) {
    let E = e < 0.8 ? M : Math.sign(M) * Math.min(Math.cbrt(6 * Math.abs(M)), Math.PI);
    for (let k = 0; k < 100; k++) {
      const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-15) break;
    }
    const c = Math.cos(E);
    const s = Math.sin(E);
    const b = Math.sqrt(1 - e * e);
    // a (cos E − e) = a (1 − e) − a (1 − cos E)（1 に近い e で桁落ちしないように）
    x = el.q - a * 2 * Math.sin(E / 2) ** 2;
    y = a * b * s;
    const k = (a * n) / (1 - e * c);
    vx = -k * s;
    vy = k * b * c;
  } else {
    let Hh = Math.asinh(M / e);
    for (let k = 0; k < 100; k++) {
      const d = (e * Math.sinh(Hh) - Hh - M) / (e * Math.cosh(Hh) - 1);
      Hh -= d;
      if (Math.abs(d) < 1e-15) break;
    }
    const ch = Math.cosh(Hh);
    const sh = Math.sinh(Hh);
    const b = Math.sqrt(e * e - 1);
    x = a * (e - ch);
    y = a * b * sh;
    const k = (a * n) / (e * ch - 1);
    vx = -k * sh;
    vy = k * b * ch;
  }
  const d = Math.PI / 180;
  const [cO, sO] = [Math.cos(el.nodeDeg * d), Math.sin(el.nodeDeg * d)];
  const [ci, si] = [Math.cos(el.iDeg * d), Math.sin(el.iDeg * d)];
  const [cw, sw] = [Math.cos(el.periDeg * d), Math.sin(el.periDeg * d)];
  const P: Vec3 = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si];
  const Q: Vec3 = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si];
  return {
    position: [x * P[0] + y * Q[0], x * P[1] + y * Q[1], x * P[2] + y * Q[2]],
    velocity: [vx * P[0] + vy * Q[0], vx * P[1] + vy * Q[1], vx * P[2] + vy * Q[2]],
  };
}

// ── 塵の大きさ ───────────────────────────────────────────

/**
 * 塵の尾を描く β（大きい粒 0.02 ≈ 30 µm 〜 小さい粒 0.8 ≈ 0.7 µm、密度 1 g/cm³・Q_pr = 1 [Burns1979]）。
 * β ≥ 1 の粒（サブミクロン）は光をあまり散乱しない（Mie）ので入れない [APPROXIMATION]
 */
export const COMET_DUST_BETAS: readonly number[] = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8];

/** β ごとの明るさの重み：n(a) ∝ a^−3.5 のとき ln a あたりの断面積 ∝ a^−0.5 ∝ β^0.5 [Fulle2004]。合計 1 */
export function dustBetaWeights(betas: readonly number[]): number[] {
  const w = betas.map((b) => Math.sqrt(b));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

// ── 彗星の全体 ─────────────────────────────────────────────

/**
 * 頭部（コマ）の光度に対する尾の光度の割合：塵の尾 × dust、イオン尾 × (1 − dust) [ILLUSTRATIVE]。
 * 百武彗星（1996）・ヘール・ボップ彗星（1997）の尾が暗い空で天の川くらい（核の近くで約 21〜22 mag/″²）に見えたことに合わせた目安。
 * 観測者の「全光度」はコマの数分角の中の光なので、空に何十度も広がる尾の光度の合計はそれより大きくてよい
 */
export const DUST_TAIL_SHARE = 3.0;
export const ION_TAIL_SHARE = 5.0;
/** 塵を放出してきた時間の長さ [day]（古い塵は広がって暗くなる）[ILLUSTRATIVE] */
export const DUST_TAU_MAX_DAYS = 45;
export const DUST_SAMPLES = 24;
/** イオン尾の明るさの減る長さ [km]（CO⁺ の尾は 10⁷〜10⁸ km 見える。百武彗星の尾は Ulysses が 3.8 au 先で横切った）[APPROXIMATION] */
export const ION_SCALE_KM = 3e7;
export const ION_SAMPLES = 32;
/** 塵の放出速度 v = 0.5 √β / √r [km/s]（尾の幅の広がり）[APPROXIMATION] */
const DUST_EJECT_KMS = 0.5;

export interface TailPoint {
  /** 核からの変位 [AU] */
  offsetAu: Vec3;
  /** その点が受け持つ光度（等方散乱。前方散乱は描く側で掛ける） */
  flux: number;
  /** 断面のガウスの幅 σ [km] */
  sigmaKm: number;
  /** 核からの尾に沿った長さ [km]（イオン尾の筋の動きに使う） */
  sKm: number;
}

export interface CometModel {
  /** 頭部の光度（1 AU から見た明るさ、0 等級 = 1） */
  headFlux1Au: number;
  comaRadiusKm: number;
  /** 塵の割合（コマの色と前方散乱の割合） */
  dust: number;
  /** 日射の等しい太陽系の距離 r / √L [AU] */
  rEff: number;
  dustCurves: { beta: number; points: TailPoint[] }[];
  ion: { points: TailPoint[]; dir: Vec3 };
}

export interface CometInput {
  H: number;
  n: number;
  dust: number;
  /** 恒星からの距離 [AU] */
  rAu: number;
  /** 恒星に対する状態（AU・AU/day） */
  state: OrbitState;
  /** 恒星の μ [AU³/day²] */
  mu: number;
  /** 恒星の光度 [L☉] */
  luminosity: number;
  timeDays: number;
}

/**
 * 彗星の形と明るさ（核に対する変位。照らす恒星は 1 つ）。
 * 恒星の光度 L の違いは日射の等しい距離 r/√L で入れる [APPROXIMATION]。
 * 塵は τ 日前の核の位置から放出し、放出したときの活動（頭部の光度の式と g(r)）に比例して重み付ける。
 */
export function cometModel(inp: CometInput): CometModel {
  const L = Math.max(inp.luminosity, 1e-6);
  const rEff = inp.rAu / Math.sqrt(L);
  const head = 10 ** (-0.4 * cometMagnitudeAt1Au(inp.H, inp.n, rEff));
  const dust = Math.min(1, Math.max(0, inp.dust));
  const Rc = comaRadiusKm(inp.H, rEff);
  const rate = (r: number) => {
    const re = r / Math.sqrt(L);
    return 10 ** (-0.4 * cometMagnitudeAt1Au(inp.H, inp.n, re)) * sublimationCutoff(re);
  };
  const rateNow = rate(inp.rAu);
  const sigma0 = 0.3 * Rc;

  // 塵：τ_k = τmax (k/(N−1))²（核の近くを細かく）。核の過去の状態は 1 回だけ逆にたどる
  const taus = Array.from({ length: DUST_SAMPLES }, (_, k) => DUST_TAU_MAX_DAYS * (k / (DUST_SAMPLES - 1)) ** 2);
  const past: OrbitState[] = [];
  let st = inp.state;
  let prevTau = 0;
  for (const tau of taus) {
    st = tau > prevTau ? propagate3(st, inp.mu, -(tau - prevTau)) : st;
    prevTau = tau;
    past.push(st);
  }
  const weights = dustBetaWeights(COMET_DUST_BETAS);
  const Fd = DUST_TAIL_SHARE * dust * head * sublimationCutoff(rEff);
  const dustCurves = COMET_DUST_BETAS.map((beta, bi) => {
    const points: TailPoint[] = taus.map((tau, k) => {
      const sy = k === 0 ? { offset: [0, 0, 0] as Vec3, emitR: inp.rAu } : syndyneFrom(inp.state, past[k], inp.mu, beta, tau);
      const dTau = (taus[Math.min(k + 1, taus.length - 1)] - taus[Math.max(k - 1, 0)]) / 2;
      const gp: Vec3 = [inp.state.position[0] + sy.offset[0], inp.state.position[1] + sy.offset[1], inp.state.position[2] + sy.offset[2]];
      const rg = Math.hypot(...gp);
      const illum = (inp.rAu / Math.max(rg, 1e-6)) ** 2;
      const flux = rateNow > 0 ? Fd * weights[bi] * (dTau / DUST_TAU_MAX_DAYS) * (rate(sy.emitR) / rateNow) * illum : 0;
      const vEj = (DUST_EJECT_KMS * Math.sqrt(beta)) / Math.sqrt(Math.max(sy.emitR, 0.05));
      const spread = vEj * tau * 86400;
      return { offsetAu: sy.offset, flux, sigmaKm: Math.hypot(sigma0, spread), sKm: Math.hypot(...sy.offset) * AU_KM };
    });
    return { beta, points };
  });

  // イオン尾：光行差の向きへまっすぐ。明るさは exp(−s/L)
  const dir = ionTailDirectionAberrated(inp.state, SOLAR_WIND_KMS);
  const Fi = ION_TAIL_SHARE * (1 - dust) * head * sublimationCutoff(rEff);
  const sMax = 4 * ION_SCALE_KM;
  const ss = Array.from({ length: ION_SAMPLES }, (_, k) => sMax * (k / (ION_SAMPLES - 1)) ** 1.5);
  const ionPoints: TailPoint[] = ss.map((s, k) => {
    const ds = (ss[Math.min(k + 1, ss.length - 1)] - ss[Math.max(k - 1, 0)]) / 2;
    const sAu = s / AU_KM;
    return {
      offsetAu: [dir[0] * sAu, dir[1] * sAu, dir[2] * sAu],
      flux: Fi * Math.exp(-s / ION_SCALE_KM) * (ds / ION_SCALE_KM),
      sigmaKm: Math.hypot(sigma0, 0.03 * s),
      sKm: s,
    };
  });
  return { headFlux1Au: head, comaRadiusKm: Rc, dust, rEff, dustCurves, ion: { points: ionPoints, dir } };
}
