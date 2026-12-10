/**
 * 大気の前計算の表（ADR 0027 V3 第 2 段）。three.js 非依存（GPU へは src/render/atmosphere/atmosphereTextures.ts が載せる）。
 *
 * 単位：長さは惑星の半径 = 1（係数は planetRadiusM を掛けて換算）、太陽の放射照度 = 1。RGB は代表波長 (680, 550, 440) nm。
 * 表（すべて RGBA、A は未使用）：
 *   - 透過率 T(r, μ)：大気の上端までの透過率。座標は Bruneton (2017) "Precomputed Atmospheric Scattering: a New
 *     Implementation" の (x_μ, x_r)（地平線付近に分解能を寄せる）[ESTABLISHED]
 *   - 多重散乱 Ψ_ms(h, μ_s)：Hillaire (2020) "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" §5.5。
 *     2 次の散乱 L₂ と移送の係数 f_ms を等方の位相で求め、無限級数 L₂ / (1 − f_ms) とする [APPROXIMATION]
 *     （3 次以降の散乱も等方で、周りの点と同じ明るさとみなす）。地面の反射（ランベルト、groundAlbedo）を含む
 *   - 地表の天空照度 E_sky(μ_s)：地表の水平面が受ける空の光（単散乱 + Ψ_ms）。地面の拡散光に使う [APPROXIMATION]
 */
import type { AtmosphereParams, Rgb } from './atmosphereScattering';

export const TRANS_LUT_W = 256;
export const TRANS_LUT_H = 64;
export const MS_LUT_SIZE = 32;
export const IRR_LUT_W = 64;
/** 地面のアルベドの既定（地球の平均） */
export const DEFAULT_GROUND_ALBEDO = 0.3;

const TRANS_STEPS = 64;
const MS_DIRS = 64;
const MS_STEPS = 16;
const IRR_THETA = 10;
/** 方位角は太陽を含む面に対して対称なので、半周（0〜π）だけ積分して 2 倍する */
const IRR_PHI_HALF = 10;
const IRR_STEPS = 20;

export interface AtmosphereLuts {
  /** 大気の上端の半径（惑星の半径 = 1） */
  top: number;
  transmittance: Float32Array;
  multiScattering: Float32Array;
  skyIrradiance: Float32Array;
  /** 表の中での f_ms の最大（< 1 なら級数が収束） */
  maxFms: number;
}

/** 惑星の半径 = 1 の単位にした係数 */
interface Medium {
  top: number;
  br: Rgb;
  hr: number;
  bmS: number;
  bmE: number;
  bmA: Rgb;
  hm: number;
  g: number;
  bo: Rgb;
  oc: number;
  ow: number;
  albedo: number;
}

function medium(a: AtmosphereParams): Medium {
  const R = a.planetRadiusM;
  const s = (v: readonly number[]) => v.map((x) => x * R) as Rgb;
  return {
    top: 1 + a.topM / R,
    br: s(a.rayleighScatteringPerM),
    hr: a.rayleighScaleHeightM / R,
    bmS: a.mieScatteringPerM * R,
    bmE: a.mieExtinctionPerM * R,
    bmA: s(a.mieAbsorptionPerM ?? [0, 0, 0]),
    hm: a.mieScaleHeightM / R,
    g: a.mieG,
    bo: s(a.ozoneAbsorptionPerM),
    oc: a.ozoneCenterM / R,
    ow: a.ozoneHalfWidthM / R,
    albedo: a.groundAlbedo ?? DEFAULT_GROUND_ALBEDO,
  };
}

/** 高さ h での (散乱 RGB, 減衰 RGB, レイリーの密度, ミーの密度) を out に */
function sampleMedium(m: Medium, h: number, scat: number[], ext: number[]): [number, number] {
  const hh = Math.max(h, 0);
  const dR = Math.exp(-hh / m.hr);
  const dM = Math.exp(-hh / m.hm);
  const dO = Math.max(0, 1 - Math.abs(hh - m.oc) / m.ow);
  for (let i = 0; i < 3; i++) {
    scat[i] = m.br[i] * dR + m.bmS * dM;
    ext[i] = m.br[i] * dR + (m.bmE + m.bmA[i]) * dM + m.bo[i] * dO;
  }
  return [dR, dM];
}

/** 半径 r・天頂角の余弦 μ から大気の上端までの距離 */
function distToTop(r: number, mu: number, top: number): number {
  return Math.max(0, -r * mu + Math.sqrt(Math.max(r * r * (mu * mu - 1) + top * top, 0)));
}

/** 地面までの距離（当たらなければ −1） */
function distToGround(r: number, mu: number): number {
  const disc = r * r * (mu * mu - 1) + 1;
  if (disc < 0 || mu >= 0) return -1;
  const t = -r * mu - Math.sqrt(disc);
  return t > 0 ? t : -1;
}

/** (r, μ) → 透過率の表の (x_μ, x_r) ∈ [0, 1]²（Bruneton 2017） */
export function transmittanceUv(r: number, mu: number, top: number): [number, number] {
  const H = Math.sqrt(top * top - 1);
  const rho = Math.sqrt(Math.max(r * r - 1, 0));
  const d = distToTop(r, mu, top);
  const dMin = top - r;
  const dMax = rho + H;
  return [dMax > dMin ? (d - dMin) / (dMax - dMin) : 0, rho / H];
}

/** (x_μ, x_r) → (r, μ) */
export function transmittanceRMu(xMu: number, xR: number, top: number): [number, number] {
  const H = Math.sqrt(top * top - 1);
  const rho = H * xR;
  const r = Math.sqrt(rho * rho + 1);
  const dMin = top - r;
  const dMax = rho + H;
  const d = dMin + xMu * (dMax - dMin);
  const mu = d === 0 ? 1 : (H * H - rho * rho - d * d) / (2 * r * d);
  return [r, Math.max(-1, Math.min(1, mu))];
}

function bilinear(tex: Float32Array, w: number, h: number, x: number, y: number, out: number[]): number[] {
  const fx = Math.max(0, Math.min(1, x)) * (w - 1);
  const fy = Math.max(0, Math.min(1, y)) * (h - 1);
  const x0 = Math.min(Math.floor(fx), w - 2);
  const y0 = Math.min(Math.floor(fy), h - 2);
  const tx = fx - x0;
  const ty = fy - y0;
  for (let c = 0; c < 3; c++) {
    const a = tex[(y0 * w + x0) * 4 + c] * (1 - tx) + tex[(y0 * w + x0 + 1) * 4 + c] * tx;
    const b = tex[((y0 + 1) * w + x0) * 4 + c] * (1 - tx) + tex[((y0 + 1) * w + x0 + 1) * 4 + c] * tx;
    out[c] = a * (1 - ty) + b * ty;
  }
  return out;
}

function lutTransmittance(trans: Float32Array, top: number, r: number, mu: number, out: number[]): number[] {
  // transmittanceUv と同じ式（配列を作らない）
  const rr = Math.min(r, top);
  const H = Math.sqrt(top * top - 1);
  const rho = Math.sqrt(Math.max(rr * rr - 1, 0));
  const d = distToTop(rr, mu, top);
  const dMin = top - rr;
  const dMax = rho + H;
  return bilinear(trans, TRANS_LUT_W, TRANS_LUT_H, dMax > dMin ? (d - dMin) / (dMax - dMin) : 0, rho / H, out);
}

/** 点（半径 r、太陽の天頂角の余弦 μ_s）から太陽への透過率（惑星に遮られれば 0） */
function sunTransmittance(trans: Float32Array, top: number, r: number, muS: number, out: number[]): number[] {
  if (distToGround(r, muS) > 0) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  return lutTransmittance(trans, top, r, muS, out);
}

function buildTransmittance(m: Medium): Float32Array {
  const out = new Float32Array(TRANS_LUT_W * TRANS_LUT_H * 4);
  for (let j = 0; j < TRANS_LUT_H; j++) {
    for (let i = 0; i < TRANS_LUT_W; i++) {
      const [r, mu] = transmittanceRMu(i / (TRANS_LUT_W - 1), j / (TRANS_LUT_H - 1), m.top);
      const d = distToTop(r, mu, m.top);
      const dt = d / TRANS_STEPS;
      // 光学的厚さは成分ごとの密度の積分の線形結合なので、密度の積分（3 つ）だけを行進する
      let iR = 0;
      let iM = 0;
      let iO = 0;
      for (let k = 0; k < TRANS_STEPS; k++) {
        const t = (k + 0.5) * dt;
        const h = Math.max(Math.sqrt(r * r + t * t + 2 * r * mu * t) - 1, 0);
        iR += Math.exp(-h / m.hr);
        iM += Math.exp(-h / m.hm);
        iO += Math.max(0, 1 - Math.abs(h - m.oc) / m.ow);
      }
      const o = (j * TRANS_LUT_W + i) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = Math.exp(-(m.br[c] * iR + (m.bmE + m.bmA[c]) * iM + m.bo[c] * iO) * dt);
      out[o + 3] = 1;
    }
  }
  return out;
}

/** 単位球の上のほぼ一様な方向（フィボナッチ格子） */
function sphereDirs(n: number): [number, number, number][] {
  const dirs: [number, number, number][] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const s = Math.sqrt(1 - y * y);
    dirs.push([s * Math.cos(ga * i), y, s * Math.sin(ga * i)]);
  }
  return dirs;
}

function buildMultiScattering(m: Medium, trans: Float32Array): { lut: Float32Array; maxFms: number } {
  const N = MS_LUT_SIZE;
  const out = new Float32Array(N * N * 4);
  const dirs = sphereDirs(MS_DIRS);
  const isoPhase = 1 / (4 * Math.PI);
  const scat = [0, 0, 0];
  const ext = [0, 0, 0];
  const sunT = [0, 0, 0];
  let maxFms = 0;
  for (let j = 0; j < N; j++) {
    const r = 1 + ((m.top - 1) * j) / (N - 1);
    for (let i = 0; i < N; i++) {
      const muS = -1 + (2 * i) / (N - 1);
      const sun: [number, number, number] = [Math.sqrt(Math.max(1 - muS * muS, 0)), muS, 0];
      const L2 = [0, 0, 0];
      const F = [0, 0, 0];
      for (const w of dirs) {
        const mu = w[1];
        const tG = distToGround(r, mu);
        const tMax = tG > 0 ? tG : distToTop(r, mu, m.top);
        const dt = tMax / MS_STEPS;
        const T = [1, 1, 1];
        const L = [0, 0, 0];
        const f = [0, 0, 0];
        for (let k = 0; k < MS_STEPS; k++) {
          const t = (k + 0.5) * dt;
          const px = w[0] * t;
          const py = r + w[1] * t;
          const pz = w[2] * t;
          const rp = Math.sqrt(px * px + py * py + pz * pz);
          sampleMedium(m, rp - 1, scat, ext);
          const muSp = (px * sun[0] + py * sun[1]) / rp;
          sunTransmittance(trans, m.top, rp, muSp, sunT);
          for (let c = 0; c < 3; c++) {
            const segT = Math.exp(-ext[c] * dt);
            const integ = ext[c] > 0 ? (1 - segT) / ext[c] : dt;
            L[c] += T[c] * scat[c] * sunT[c] * isoPhase * integ;
            f[c] += T[c] * scat[c] * integ;
            T[c] *= segT;
          }
        }
        if (tG > 0) {
          // 地面の反射（ランベルト）：地面が受ける直射 × アルベド / π
          const p: [number, number, number] = [w[0] * tG, r + w[1] * tG, w[2] * tG];
          const rp = Math.hypot(p[0], p[1], p[2]);
          const muSg = (p[0] * sun[0] + p[1] * sun[1]) / rp;
          lutTransmittance(trans, m.top, rp, muSg, sunT);
          for (let c = 0; c < 3; c++) L[c] += (T[c] * sunT[c] * Math.max(muSg, 0) * m.albedo) / Math.PI;
        }
        for (let c = 0; c < 3; c++) {
          L2[c] += L[c] / MS_DIRS;
          F[c] += f[c] / MS_DIRS;
        }
      }
      const o = (j * N + i) * 4;
      for (let c = 0; c < 3; c++) {
        // ∫ f' P_u dω ≈ Σ f' · (1/(4π)) · (4π/MS_DIRS)
        const fms = F[c];
        maxFms = Math.max(maxFms, fms);
        out[o + c] = L2[c] / (1 - fms);
      }
      out[o + 3] = 1;
    }
  }
  return { lut: out, maxFms };
}

function rayleighPhase(nu: number): number {
  return (3 / (16 * Math.PI)) * (1 + nu * nu);
}
function miePhase(nu: number, g: number): number {
  const g2 = g * g;
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + nu * nu))) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * nu, 1.5));
}

function buildSkyIrradiance(m: Medium, trans: Float32Array, ms: Float32Array): Float32Array {
  const out = new Float32Array(IRR_LUT_W * 4);
  const scat = [0, 0, 0];
  const ext = [0, 0, 0];
  const sunT = [0, 0, 0];
  const psi = [0, 0, 0];
  const r0 = 1 + 1e-6;
  for (let i = 0; i < IRR_LUT_W; i++) {
    const muS = -1 + (2 * i) / (IRR_LUT_W - 1);
    const sun: [number, number, number] = [Math.sqrt(Math.max(1 - muS * muS, 0)), muS, 0];
    const E = [0, 0, 0];
    for (let a = 0; a < IRR_THETA; a++) {
      // 天頂角 θ の帯（cosθ で重みづけ）
      const th = ((a + 0.5) / IRR_THETA) * (Math.PI / 2);
      const dOmegaRing = (Math.PI / 2 / IRR_THETA) * Math.sin(th) * ((2 * Math.PI) / (2 * IRR_PHI_HALF));
      for (let b = 0; b < IRR_PHI_HALF; b++) {
        const ph = ((b + 0.5) / IRR_PHI_HALF) * Math.PI;
        const w: [number, number, number] = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
        const nu = w[0] * sun[0] + w[1] * sun[1];
        const pR = rayleighPhase(nu);
        const pM = miePhase(nu, m.g);
        const tMax = distToTop(r0, w[1], m.top);
        const T = [1, 1, 1];
        const L = [0, 0, 0];
        for (let k = 0; k < IRR_STEPS; k++) {
          // 地面の近く（ミーの層）に標本を寄せる
          const u0 = k / IRR_STEPS;
          const u1 = (k + 1) / IRR_STEPS;
          const t0 = tMax * u0 * u0;
          const t1 = tMax * u1 * u1;
          const t = 0.5 * (t0 + t1);
          const seg = t1 - t0;
          const px = w[0] * t;
          const py = r0 + w[1] * t;
          const pz = w[2] * t;
          const rp = Math.sqrt(px * px + py * py + pz * pz);
          const [dR, dM] = sampleMedium(m, rp - 1, scat, ext);
          const muSp = (px * sun[0] + py * sun[1]) / rp;
          sunTransmittance(trans, m.top, rp, muSp, sunT);
          bilinear(ms, MS_LUT_SIZE, MS_LUT_SIZE, (muSp + 1) / 2, (rp - 1) / (m.top - 1), psi);
          for (let c = 0; c < 3; c++) {
            const S = sunT[c] * (m.br[c] * dR * pR + m.bmS * dM * pM) + psi[c] * scat[c];
            const segT = Math.exp(-ext[c] * seg);
            const integ = ext[c] > 0 ? (1 - segT) / ext[c] : seg;
            L[c] += T[c] * S * integ;
            T[c] *= segT;
          }
        }
        for (let c = 0; c < 3; c++) E[c] += 2 * L[c] * Math.cos(th) * dOmegaRing;
      }
    }
    for (let c = 0; c < 3; c++) out[i * 4 + c] = E[c];
    out[i * 4 + 3] = 1;
  }
  return out;
}

export function buildAtmosphereLuts(a: AtmosphereParams): AtmosphereLuts {
  const m = medium(a);
  const transmittance = buildTransmittance(m);
  const { lut: multiScattering, maxFms } = buildMultiScattering(m, transmittance);
  const skyIrradiance = buildSkyIrradiance(m, transmittance, multiScattering);
  return { top: m.top, transmittance, multiScattering, skyIrradiance, maxFms };
}

export function sampleTransmittance(l: AtmosphereLuts, r: number, mu: number): Rgb {
  return lutTransmittance(l.transmittance, l.top, r, mu, [0, 0, 0]) as Rgb;
}

/** Ψ_ms（h は高さ、惑星の半径 = 1 の単位） */
export function sampleMultiScattering(l: AtmosphereLuts, h: number, muS: number): Rgb {
  return bilinear(l.multiScattering, MS_LUT_SIZE, MS_LUT_SIZE, (muS + 1) / 2, h / (l.top - 1), [0, 0, 0]) as Rgb;
}

export function sampleSkyIrradiance(l: AtmosphereLuts, muS: number): Rgb {
  const x = Math.max(0, Math.min(1, (muS + 1) / 2)) * (IRR_LUT_W - 1);
  const i = Math.min(Math.floor(x), IRR_LUT_W - 2);
  const t = x - i;
  return [0, 1, 2].map((c) => l.skyIrradiance[i * 4 + c] * (1 - t) + l.skyIrradiance[(i + 1) * 4 + c] * t) as Rgb;
}
