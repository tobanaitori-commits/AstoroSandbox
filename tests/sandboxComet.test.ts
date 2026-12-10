import { describe, expect, it } from 'vitest';
import { SUN_MU_AU3_DAY2, cometStateAtDistance, dustSyndyneOffset, henyeyGreenstein } from '../src/physics/cometImpact';
import {
  COMET_DUST_BETAS,
  comaColumn,
  comaRadiusKm,
  cometHeadMagnitude,
  cometModel,
  displayFromSurfaceFlux,
  dustBetaWeights,
  hgRelative,
  keplerState,
  marsdenSublimation,
  surfaceFluxPerArcsec2,
  syndyne3,
} from '../src/physics/cometTail';
import { SB_REF_DISPLAY, SB_REF_MU, dsoMeanSurfaceDisplay } from '../src/physics/starCatalog';

type V = [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V): V => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

describe('彗星の全光度 m = H + 5 log Δ + 2.5 n log r', () => {
  it('r = Δ = 1 AU で H', () => {
    expect(cometHeadMagnitude(6, 4, 1, 1)).toBeCloseTo(6, 12);
  });
  it('ネオワイズ彗星（H = 6, n = 4）：2020-07-15 の r = 0.4518, Δ = 0.7872 で約 2 等（観測 2〜2.5 等）', () => {
    const m = cometHeadMagnitude(6, 4, 0.451848534055, 0.78721573234426);
    expect(m).toBeGreaterThan(1.8);
    expect(m).toBeLessThan(2.3);
  });
});

describe('水の昇華の g(r)（Marsden, Sekanina & Yeomans 1973）', () => {
  it('1 AU で 1、3 AU より遠くで急に小さくなる', () => {
    expect(marsdenSublimation(1)).toBeCloseTo(1, 10);
    // 近くでは r⁻²・¹⁵ に近い
    expect(marsdenSublimation(0.5) / marsdenSublimation(1)).toBeGreaterThan(3.5);
    expect(marsdenSublimation(5)).toBeLessThan(0.01 / 25);
  });
});

describe('コマの 1/ρ の柱密度（定常の等方な流出）', () => {
  it('全体の積分が光度 F に等しい', () => {
    const F = 2.5;
    const R = 1e5;
    let s = 0;
    const N = 200000;
    const rhoMax = 6 * R;
    for (let i = 0; i < N; i++) {
      const rho = ((i + 0.5) / N) * rhoMax;
      s += comaColumn(F, R, rho) * 2 * Math.PI * rho * (rhoMax / N);
    }
    expect(s / F).toBeCloseTo(1, 3);
  });
  it('コマの半径は明るい（H が小さい）彗星ほど大きい', () => {
    expect(comaRadiusKm(0, 1)).toBeGreaterThan(comaRadiusKm(8, 1));
  });
});

describe('面輝度の表示の単位（深宇宙天体と同じ換算）', () => {
  it('21.5 mag/″² で SB_REF_DISPLAY', () => {
    expect(displayFromSurfaceFlux(10 ** (-0.4 * SB_REF_MU))).toBeCloseTo(SB_REF_DISPLAY, 10);
  });
  it('一様な円盤の面輝度は dsoMeanSurfaceDisplay と一致', () => {
    // 1 AU の距離の半径 R km の一様な円盤、光度（1 AU での）10^(−0.4 m)
    const m = 8;
    const Rkm = 2e5;
    const perKm2 = 10 ** (-0.4 * m) / (Math.PI * Rkm * Rkm);
    const diamArcmin = ((2 * Rkm) / 149597870.7) * (180 / Math.PI) * 60;
    expect(displayFromSurfaceFlux(surfaceFluxPerArcsec2(perKm2)) / dsoMeanSurfaceDisplay(m, diamArcmin, diamArcmin)).toBeCloseTo(1, 6);
  });
});

describe('塵の散乱（ヘニー・グリーンスタイン、g = 0.6）', () => {
  it('散乱角 90° で 1、前方散乱で大きく、後方で小さい', () => {
    expect(hgRelative(0, 0.6)).toBeCloseTo(1, 12);
    expect(hgRelative(0.95, 0.6)).toBeGreaterThan(5);
    expect(hgRelative(-1, 0.6)).toBeLessThan(0.5);
    expect(hgRelative(0.3, 0.6)).toBeCloseTo(henyeyGreenstein(0.3, 0.6) / henyeyGreenstein(0, 0.6), 12);
  });
});

describe('3 次元のシンダイン（任意の μ）', () => {
  it('軌道面内では cometImpact.dustSyndyneOffset（2 次元）と一致', () => {
    const s = cometStateAtDistance(0.8);
    for (const [beta, tau] of [
      [0.3, 5],
      [0.8, 20],
    ]) {
      const a = dustSyndyneOffset(s, beta, tau);
      const b = syndyne3({ position: s.position, velocity: s.velocity }, SUN_MU_AU3_DAY2, beta, tau);
      expect(Math.hypot(b.offset[0] - a[0], b.offset[1] - a[1], b.offset[2] - a[2]) / Math.hypot(...a)).toBeLessThan(2e-3);
    }
  });
  it('β = 0 の粒は核とともに動く', () => {
    const s = cometStateAtDistance(1);
    const b = syndyne3(s, SUN_MU_AU3_DAY2, 0, 10);
    expect(Math.hypot(...b.offset)).toBeLessThan(1e-7);
  });
  it('軌道面を傾けても同じ形（回転で写る）', () => {
    const s = cometStateAtDistance(0.6);
    const c = Math.cos(0.7);
    const sn = Math.sin(0.7);
    const rot = (v: readonly number[]): V => [v[0], c * v[1] - sn * v[2], sn * v[1] + c * v[2]];
    const a = syndyne3(s, SUN_MU_AU3_DAY2, 0.5, 15).offset;
    const b = syndyne3({ position: rot(s.position), velocity: rot(s.velocity) }, SUN_MU_AU3_DAY2, 0.5, 15).offset;
    const ra = rot(a);
    expect(Math.hypot(b[0] - ra[0], b[1] - ra[1], b[2] - ra[2]) / Math.hypot(...a)).toBeLessThan(1e-9);
  });
  it('μ が 2 倍（2 M☉ の恒星）でも短い時間では ½ β μ τ² / r² の反太陽方向', () => {
    const s = cometStateAtDistance(1);
    const tau = 0.5;
    const b = syndyne3(s, 2 * SUN_MU_AU3_DAY2, 0.4, tau).offset;
    const expected = 0.5 * 0.4 * 2 * SUN_MU_AU3_DAY2 * tau * tau;
    expect(Math.hypot(...b) / expected).toBeCloseTo(1, 1);
    expect(dot(norm(b), norm(s.position as V))).toBeGreaterThan(0.99);
  });
  it('放出したときの核の日心距離を返す', () => {
    const s = cometStateAtDistance(0.8);
    const b = syndyne3(s, SUN_MU_AU3_DAY2, 0.3, 30);
    expect(b.emitR).toBeGreaterThan(0.5);
    expect(b.emitR).toBeLessThan(0.8);
  });
});

describe('塵の大きさの分布（n(a) ∝ a^−3.5、β ∝ 1/a）', () => {
  it('ln β あたりの断面積の重み ∝ β^0.5、合計 1', () => {
    const w = dustBetaWeights(COMET_DUST_BETAS);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const i = 0;
    const j = COMET_DUST_BETAS.length - 1;
    expect(w[j] / w[i]).toBeCloseTo(Math.sqrt(COMET_DUST_BETAS[j] / COMET_DUST_BETAS[i]), 10);
  });
});

describe('ケプラー軌道（離心率が 1 に近い）', () => {
  it('ネオワイズ彗星：近日点通過の時刻に q の距離、エネルギー保存', () => {
    const el = { q: 0.2946512493809196, e: 0.9991780262531292, iDeg: 128.9375027594809, nodeDeg: 61.01042818536988, periDeg: 37.2786584481257 };
    const s = keplerState(el, 0, SUN_MU_AU3_DAY2);
    expect(Math.hypot(...s.position)).toBeCloseTo(el.q, 10);
    const a = el.q / (1 - el.e);
    for (const t of [-30, 12, 60]) {
      const p = keplerState(el, t, SUN_MU_AU3_DAY2);
      const r = Math.hypot(...p.position);
      const v2 = dot(p.velocity as V, p.velocity as V);
      expect((v2 / 2 - SUN_MU_AU3_DAY2 / r) / (-SUN_MU_AU3_DAY2 / (2 * a))).toBeCloseTo(1, 6);
    }
  });
});

describe('cometModel（核に対する尾の形と明るさ）', () => {
  const s = cometStateAtDistance(0.5);
  const m = cometModel({ H: 4, n: 4, dust: 0.6, rAu: 0.5, state: s, mu: SUN_MU_AU3_DAY2, luminosity: 1, timeDays: 0 });
  it('塵の尾は β ごとの曲線、イオン尾は 1 本', () => {
    expect(m.dustCurves.length).toBe(COMET_DUST_BETAS.length);
    expect(m.ion.points.length).toBeGreaterThan(8);
  });
  it('イオン尾は反太陽方向（光行差で数度だけ傾く）', () => {
    const p = m.ion.points[m.ion.points.length - 1].offsetAu;
    const ang = (Math.acos(dot(norm(p as V), norm(s.position as V))) * 180) / Math.PI;
    expect(ang).toBeGreaterThan(1);
    expect(ang).toBeLessThan(12);
  });
  it('塵の尾の光度の合計は dust の割合に比例し、遠くでは尾が消える', () => {
    const sum = (mm: ReturnType<typeof cometModel>) => mm.dustCurves.reduce((a, c) => a + c.points.reduce((b, p) => b + p.flux, 0), 0);
    const far = cometModel({ H: 4, n: 4, dust: 0.6, rAu: 6, state: cometStateAtDistance(6), mu: SUN_MU_AU3_DAY2, luminosity: 1, timeDays: 0 });
    expect(sum(far) / sum(m)).toBeLessThan(1e-3);
    const dusty = cometModel({ H: 4, n: 4, dust: 0.9, rAu: 0.5, state: s, mu: SUN_MU_AU3_DAY2, luminosity: 1, timeDays: 0 });
    expect(sum(dusty) / sum(m)).toBeCloseTo(0.9 / 0.6, 6);
  });
  it('明るい恒星（L = 4）のそばでは同じ距離でも明るい（日射の等しい距離 r/√L）', () => {
    const hot = cometModel({ H: 4, n: 4, dust: 0.6, rAu: 0.5, state: s, mu: SUN_MU_AU3_DAY2, luminosity: 4, timeDays: 0 });
    expect(hot.headFlux1Au).toBeGreaterThan(m.headFlux1Au * 10);
  });
});
