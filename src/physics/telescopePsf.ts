/**
 * 望遠鏡の像の形（ADR 0050）。three.js 非依存。角度は λ/D の単位か [arcsec]、長さ [mm]、λ = 550 nm。
 *
 * - エアリー像（円形の開口と中央遮蔽 ε）：v = π D θ / λ として
 *   I(v) = [ (2J₁(v)/v − ε² 2J₁(εv)/(εv)) / (1 − ε²) ]²（中心 1）。全エネルギーは ∫ I v dv = 2 / (1 − ε²)
 *   （Born & Wolf §8.5.2、Schroeder "Astronomical Optics" §10.2）[ESTABLISHED]。
 *   遮蔽なしの包囲エネルギーは 1 − J₀(v)² − J₁(v)²（Rayleigh）。
 * - ベッセル関数：Abramowitz & Stegun 9.4.1〜9.4.6 の多項式（誤差 10⁻⁷ 程度）[ESTABLISHED]。
 * - スパイダーの光条：細い羽根（幅 w）が遮る光は、バビネの原理で羽根と同じ形の開口の回折になり、羽根に垂直な線に広がる。
 *   線の長さ方向の分布は sinc²(π w θ / λ)（羽根の幅の方向のフーリエ変換）、線の幅は λ / (羽根の長さ) でほぼ画素より細い。
 *   光条へ行く光の割合 ≈ 羽根の面積 / 開口の面積 [APPROXIMATION：羽根と開口の干渉の項を省く]。
 *   向かい合う 2 本の羽根は同じ線を作るので、偶数本なら n/2 本、奇数本なら n 本の線。
 * - シーイング：フリードの r₀ = 0.98 λ / FWHM（Fried 1966、長時間露光の半値全幅）[ESTABLISHED]。
 *   像の揺れ（1 軸の rms）σ_tilt² = 0.182 (λ/D)² (D/r₀)^(5/3)（Noll 1976 の Z-tilt）[ESTABLISHED]。
 *   短時間露光の像はガウス関数とみなして σ_SE² = σ_LE² − σ_tilt² [APPROXIMATION]。
 *   揺れの時間変化は単位分散のオルンシュタイン・ウーレンベック過程（相関時間 τ）[APPROXIMATION]。
 */
import { FWHM_PER_SIGMA, WAVELENGTH_NM } from './telescope';

const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;
const LAMBDA_M = WAVELENGTH_NM * 1e-9;

export function besselJ0(x: number): number {
  const ax = Math.abs(x);
  if (ax <= 3) {
    const y = (ax / 3) ** 2;
    return 1 + y * (-2.2499997 + y * (1.2656208 + y * (-0.3163866 + y * (0.0444479 + y * (-0.0039444 + y * 0.00021)))));
  }
  const y = 3 / ax;
  const f0 = 0.79788456 + y * (-0.00000077 + y * (-0.0055274 + y * (-0.00009512 + y * (0.00137237 + y * (-0.00072805 + y * 0.00014476)))));
  const t0 = ax - 0.78539816 + y * (-0.04166397 + y * (-0.00003954 + y * (0.00262573 + y * (-0.00054125 + y * (-0.00029333 + y * 0.00013558)))));
  return (f0 * Math.cos(t0)) / Math.sqrt(ax);
}

export function besselJ1(x: number): number {
  const ax = Math.abs(x);
  let r: number;
  if (ax <= 3) {
    const y = (ax / 3) ** 2;
    r = ax * (0.5 + y * (-0.56249985 + y * (0.21093573 + y * (-0.03954289 + y * (0.00443319 + y * (-0.00031761 + y * 0.00001109))))));
  } else {
    const y = 3 / ax;
    const f1 = 0.79788456 + y * (0.00000156 + y * (0.01659667 + y * (0.00017105 + y * (-0.00249511 + y * (0.00113653 + y * -0.00020033)))));
    const t1 = ax - 2.35619449 + y * (0.12499612 + y * (0.0000565 + y * (-0.00637879 + y * (0.00074348 + y * (0.00079824 + y * -0.00029166)))));
    r = (f1 * Math.cos(t1)) / Math.sqrt(ax);
  }
  return x < 0 ? -r : r;
}

/** 2 J₁(u) / u（u → 0 で 1） */
function jinc(u: number): number {
  return Math.abs(u) < 1e-6 ? 1 : (2 * besselJ1(u)) / u;
}

/** 中央遮蔽 ε のエアリー像の強度（中心 = 1）。v = π D θ / λ */
export function airyIntensity(v: number, eps: number): number {
  const a = (jinc(v) - eps * eps * jinc(eps * v)) / (1 - eps * eps);
  return a * a;
}

const EE_STEP = 0.002;

/** 包囲エネルギー（0〜v の円の中の光の割合） */
export function airyEncircled(v: number, eps: number): number {
  const n = Math.max(2, Math.ceil(v / EE_STEP / 2) * 2);
  const h = v / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const u = i * h;
    const w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
    s += w * airyIntensity(u, eps) * u;
  }
  return ((s * h) / 3) * ((1 - eps * eps) / 2);
}

export interface AiryRing {
  /** 明環の極大の半径 [λ/D] */
  radius: number;
  /** その環の光の割合（前後の暗環の間） */
  energy: number;
  /** 極大の強度（中心 = 1） */
  peak: number;
}

export interface AiryRings {
  /** 最初の暗環の半径 [λ/D] */
  firstZero: number;
  /** 中心の山の光の割合 */
  core: number;
  rings: AiryRing[];
}

/** 中心の山と n 個の明環（極小と極大を細かい格子で探し、間の光を積分する） */
export function airyRings(eps: number, n: number): AiryRings {
  const h = EE_STEP;
  const norm = (1 - eps * eps) / 2;
  const minima: { v: number; ee: number }[] = [];
  const maxima: { v: number; I: number }[] = [];
  let ee = 0;
  let prevI = airyIntensity(0, eps);
  let prevV = 0;
  let I1 = airyIntensity(h, eps);
  for (let i = 1; minima.length <= n; i++) {
    const v = i * h;
    const I2 = airyIntensity(v + h, eps);
    // 台形で積分（格子が細かいので十分）
    ee += 0.5 * (prevI * prevV + I1 * v) * h * norm;
    if (I1 <= prevI && I1 < I2) minima.push({ v, ee });
    else if (I1 >= prevI && I1 > I2 && minima.length > 0) maxima.push({ v, I: I1 });
    prevI = I1;
    prevV = v;
    I1 = I2;
    if (i > 1e6) break;
  }
  const rings: AiryRing[] = [];
  for (let k = 0; k < n && k + 1 < minima.length; k++) {
    const m = maxima[k];
    rings.push({ radius: m.v / Math.PI, energy: minima[k + 1].ee - minima[k].ee, peak: m.I });
  }
  return { firstZero: minima[0].v / Math.PI, core: minima[0].ee, rings };
}

export interface SpiderSpikes {
  /** 光条へ行く光の割合（全体） */
  fraction: number;
  /** 線の本数（光条の数の半分） */
  lines: number;
  /** 線の長さ方向の分布の最初のゼロ λ / w [arcsec] */
  firstZeroArcsec: number;
  /** 1 本の線の長さ方向の密度 [1/arcsec]（中心からの距離 x [arcsec]）。全長の積分 = fraction / lines */
  density: (xArcsec: number) => number;
}

export function spiderSpikes(apertureMm: number, eps: number, vaneMm: number, vanes: number): SpiderSpikes {
  const R = apertureMm / 2;
  const lines = vanes <= 0 ? 0 : vanes % 2 === 0 ? vanes / 2 : vanes;
  const fraction = vanes > 0 && vaneMm > 0 ? (vanes * vaneMm * R * (1 - eps)) / (Math.PI * R * R * (1 - eps * eps)) : 0;
  const firstZeroArcsec = vaneMm > 0 ? (LAMBDA_M / (vaneMm * 1e-3)) * RAD_TO_ARCSEC : Infinity;
  const perLine = lines > 0 ? fraction / lines : 0;
  const density = (x: number): number => {
    if (!(perLine > 0)) return 0;
    const u = (Math.PI * x) / firstZeroArcsec;
    const s = Math.abs(u) < 1e-9 ? 1 : Math.sin(u) / u;
    return (perLine * s * s) / firstZeroArcsec;
  };
  return { fraction, lines, firstZeroArcsec, density };
}

/** フリードの r₀ [m]（長時間露光の半値全幅 [arcsec] から） */
export function friedR0(seeingArcsec: number): number {
  return (0.98 * LAMBDA_M) / (seeingArcsec / RAD_TO_ARCSEC);
}

/** 像の揺れの 1 軸の rms [arcsec] */
export function tiltSigmaArcsec(apertureMm: number, seeingArcsec: number): number {
  if (!(seeingArcsec > 0)) return 0;
  const D = apertureMm * 1e-3;
  return Math.sqrt(0.182) * (LAMBDA_M / D) * RAD_TO_ARCSEC * (D / friedR0(seeingArcsec)) ** (5 / 6);
}

/** 短時間露光のシーイングの σ [arcsec]（揺れを除いた分） */
export function shortExposureSigma(apertureMm: number, seeingArcsec: number): number {
  const le = seeingArcsec / FWHM_PER_SIGMA;
  return Math.sqrt(Math.max(0, le * le - tiltSigmaArcsec(apertureMm, seeingArcsec) ** 2));
}

/** 像の揺れの相関時間 [s]：開口を風（10 m/s）が横切る時間。画面で追えるよう 0.05 s 以上 [APPROXIMATION] */
export function tiltTimeS(apertureMm: number): number {
  return Math.max(0.05, (apertureMm * 1e-3) / 10);
}

/** 単位分散の 2 次元のオルンシュタイン・ウーレンベック過程（種で決まる） */
export function seeingJitter(seed: number): { step: (dt: number, tau: number) => { x: number; y: number } } {
  let s = seed >>> 0 || 1;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-12))) * Math.cos(2 * Math.PI * rnd());
  let x = gauss();
  let y = gauss();
  return {
    step(dt: number, tau: number) {
      const a = Math.exp(-Math.max(dt, 0) / Math.max(tau, 1e-6));
      const b = Math.sqrt(1 - a * a);
      x = a * x + b * gauss();
      y = a * y + b * gauss();
      return { x, y };
    },
  };
}

/** 後処理に渡す環の数・光条のタップ数（hdrPostPipeline の SCOPE_RINGS・SCOPE_SPIKE_TAPS と同じ） */
export const PSF_RINGS = 5;
export const PSF_SPIKE_TAPS = 24;
/** これより細い（半径の小さい）環は中心の山に含める [px] */
const MIN_RING_PX = 0.75;
/** 短時間露光の像の大きさのゆらぎ（σ の相対の振れ）[ILLUSTRATIVE] */
export const SEEING_BOIL = 0.15;

const ringCache = new Map<number, AiryRings>();
function ringsOf(eps: number): AiryRings {
  const k = Math.round(eps * 1000) / 1000;
  let r = ringCache.get(k);
  if (!r) {
    r = airyRings(k, PSF_RINGS);
    ringCache.set(k, r);
  }
  return r;
}

export interface ScopePsfPost {
  /** 中心の山（回折の芯とシーイング）のガウス関数の σ [px] */
  sigmaPx: number;
  /** 像の揺れ [px]（x 右、y 上） */
  shiftPx: [number, number];
  /** 中心の山の重み */
  core: number;
  rings: { rPx: number; energy: number }[];
  spikeStepPx: number;
  /** 光条の片側 1 タップの重み（縦横 2 本の線の 4 方向それぞれに掛ける） */
  spikeW: number[];
}

/**
 * 設定・画素の角 [arcsec/px]・揺れの過程の値（x・y は単位分散、boil は像の大きさのゆらぎ）→ 後処理の値。
 * atmosphere：大気のある天体の地表から（シーイングと揺れを入れる）
 */
export function scopePsfPost(
  t: { apertureMm: number; seeingArcsec: number; obstruction: number; vaneMm: number },
  atmosphere: boolean,
  arcsecPerPx: number,
  jitter: { x: number; y: number; boil: number },
): ScopePsfPost {
  const lod = (LAMBDA_M / (t.apertureMm * 1e-3)) * RAD_TO_ARCSEC;
  const airySigma = (1.029 * lod) / FWHM_PER_SIGMA;
  const se = atmosphere ? shortExposureSigma(t.apertureMm, t.seeingArcsec) * Math.max(0.3, 1 + SEEING_BOIL * jitter.boil) : 0;
  const tilt = atmosphere ? tiltSigmaArcsec(t.apertureMm, t.seeingArcsec) : 0;
  const R = ringsOf(t.obstruction);
  const rings = R.rings.map((r) => ({ rPx: (r.radius * lod) / arcsecPerPx, energy: r.energy })).filter((r) => r.rPx >= MIN_RING_PX);
  const spikes = spiderSpikes(t.apertureMm, t.obstruction, t.vaneMm, 4);
  const spikeW: number[] = [];
  let stepPx = 1;
  if (spikes.fraction > 0 && spikes.lines === 2) {
    const extentArcsec = 3 * spikes.firstZeroArcsec;
    const stepArcsec = Math.max(extentArcsec / PSF_SPIKE_TAPS, arcsecPerPx);
    const n = Math.min(PSF_SPIKE_TAPS, Math.floor(extentArcsec / stepArcsec));
    stepPx = stepArcsec / arcsecPerPx;
    for (let j = 0; j < n; j++) spikeW.push(spikes.density((j + 1) * stepArcsec) * stepArcsec);
  }
  const ringE = rings.reduce((s, r) => s + r.energy, 0);
  const spikeE = 4 * spikeW.reduce((s, w) => s + w, 0);
  return {
    sigmaPx: Math.hypot(airySigma, se) / arcsecPerPx,
    shiftPx: tilt > 0 ? [(jitter.x * tilt) / arcsecPerPx, (jitter.y * tilt) / arcsecPerPx] : [0, 0],
    core: 1 - ringE - spikeE,
    rings,
    spikeStepPx: stepPx,
    spikeW,
  };
}
