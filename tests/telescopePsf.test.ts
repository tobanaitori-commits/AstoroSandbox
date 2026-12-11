import { describe, expect, it } from 'vitest';
import {
  airyEncircled,
  airyIntensity,
  airyRings,
  besselJ0,
  besselJ1,
  friedR0,
  PSF_RINGS,
  scopePsfPost,
  seeingJitter,
  shortExposureSigma,
  spiderSpikes,
  tiltSigmaArcsec,
} from '../src/physics/telescopePsf';

describe('望遠鏡の像：エアリー環・中央遮蔽（ADR 0050）', () => {
  it('ベッセル関数 J₀・J₁（Abramowitz & Stegun 9.4）', () => {
    expect(besselJ0(0)).toBeCloseTo(1, 7);
    expect(besselJ1(0)).toBeCloseTo(0, 7);
    expect(besselJ1(1)).toBeCloseTo(0.4400506, 6);
    expect(besselJ1(5)).toBeCloseTo(-0.3275791, 6);
    expect(besselJ0(2.404825557695773)).toBeCloseTo(0, 6);
    expect(besselJ1(3.831705970207512)).toBeCloseTo(0, 6);
    expect(besselJ1(-2)).toBeCloseTo(-besselJ1(2), 9);
  });

  it('遮蔽なし：中心 1、最初の暗環は v = 3.8317（1.22 λ/D）', () => {
    expect(airyIntensity(0, 0)).toBeCloseTo(1, 9);
    expect(airyIntensity(3.8317, 0)).toBeLessThan(1e-8);
    // v = π D θ / λ = 3.8317 ↔ θ = 1.2197 λ/D
    expect(3.8317 / Math.PI).toBeCloseTo(1.2197, 3);
  });

  it('遮蔽なしの包囲エネルギーは 1 − J₀² − J₁²（Rayleigh）。最初の暗環の内に 83.8 %', () => {
    for (const v of [1, 2.5, 3.8317, 7.0156, 12]) {
      expect(airyEncircled(v, 0)).toBeCloseTo(1 - besselJ0(v) ** 2 - besselJ1(v) ** 2, 4);
    }
    expect(airyEncircled(3.8317, 0)).toBeCloseTo(0.838, 3);
  });

  it('環：遮蔽なしで最初の明環は 1.635 λ/D、エネルギー 7.2 %、2 つ目 2.8 %', () => {
    const r = airyRings(0, 3);
    expect(r.core).toBeCloseTo(0.838, 3);
    expect(r.rings[0].radius).toBeCloseTo(1.635, 2);
    expect(r.rings[0].energy).toBeCloseTo(0.072, 3);
    expect(r.rings[1].energy).toBeCloseTo(0.028, 3);
    expect(r.rings[0].peak).toBeCloseTo(0.0175, 3);
  });

  it('中央遮蔽 ε = 0.33：最初の暗環は内へ、中心の山のエネルギーは減り、環へ移る', () => {
    const a = airyRings(0, 3);
    const b = airyRings(0.33, 3);
    expect(b.firstZero).toBeLessThan(a.firstZero);
    expect(b.core).toBeLessThan(a.core - 0.08);
    expect(b.rings[0].energy).toBeGreaterThan(a.rings[0].energy);
    // 全エネルギーは保たれる（環を足すと 1 に近づく）
    const many = airyRings(0.33, 40);
    const sum = many.core + many.rings.reduce((s, x) => s + x.energy, 0);
    expect(sum).toBeGreaterThan(0.98);
    expect(sum).toBeLessThan(1.0001);
  });
});

describe('スパイダーの光条（ADR 0050）', () => {
  it('バビネの原理：光条の光は羽根の面積の割合。4 本の十字は 2 本の線', () => {
    const s = spiderSpikes(200, 0.25, 1, 4);
    const area = 4 * 1 * (100 - 25);
    const pupil = Math.PI * (100 ** 2 - 25 ** 2);
    expect(s.fraction).toBeCloseTo(area / pupil, 9);
    expect(s.lines).toBe(2);
    // 線の長さ方向の分布 sinc²(π w θ / λ) の最初のゼロ λ / w
    expect(s.firstZeroArcsec).toBeCloseTo((550e-9 / 1e-3) * 206264.806, 3);
  });

  it('線の密度 [1/arcsec] を全長で積分すると 1 本あたりの割合', () => {
    const s = spiderSpikes(200, 0.25, 1, 4);
    let acc = 0;
    const d = 0.05;
    for (let x = -4000; x <= 4000; x += d) acc += s.density(x) * d;
    expect(acc).toBeCloseTo(s.fraction / s.lines, 3);
  });

  it('羽根の幅 0 や 3 本以下は光条なし', () => {
    expect(spiderSpikes(200, 0.25, 0, 4).fraction).toBe(0);
    expect(spiderSpikes(200, 0.25, 1, 0).lines).toBe(0);
  });
});

describe('シーイングの時間変化（ADR 0050）', () => {
  it('フリードの r₀ = 0.98 λ / FWHM：2″ で 5.5 cm', () => {
    expect(friedR0(2)).toBeCloseTo((0.98 * 550e-9) / (2 / 206264.806), 9);
    expect(friedR0(2)).toBeCloseTo(0.0556, 3);
  });

  it('像の揺れ（1 軸の rms）σ = 0.427 (λ/D)(D/r₀)^(5/6)（Noll 1976 の Z-tilt）', () => {
    const D = 0.2;
    const r0 = friedR0(2);
    const lod = (550e-9 / D) * 206264.806;
    expect(tiltSigmaArcsec(200, 2)).toBeCloseTo(0.427 * lod * (D / r0) ** (5 / 6), 2);
    // 口径が大きいほど揺れは小さい（D^(−1/6)）
    expect(tiltSigmaArcsec(1000, 2)).toBeLessThan(tiltSigmaArcsec(100, 2));
  });

  it('短時間露光の σ² = 長時間の σ² − 揺れの σ²（0 未満にしない）', () => {
    const se = shortExposureSigma(200, 2);
    const le = 2 / 2.3548200450309493;
    expect(se ** 2 + tiltSigmaArcsec(200, 2) ** 2).toBeCloseTo(le ** 2, 9);
    expect(se).toBeGreaterThan(0);
    expect(shortExposureSigma(50, 0.3)).toBeGreaterThanOrEqual(0);
  });

  it('揺れの過程：同じ種で同じ値、時間で滑らかに変わり、長い平均で rms が σ に近い', () => {
    const j1 = seeingJitter(7);
    const j2 = seeingJitter(7);
    const a = j1.step(0.001, 0.05);
    expect(j2.step(0.001, 0.05)).toEqual(a);
    let sx = 0;
    let n = 0;
    let prev = j1.step(0.001, 0.05);
    let maxJump = 0;
    for (let i = 0; i < 20000; i++) {
      const s = j1.step(0.001, 0.05);
      sx += s.x * s.x + s.y * s.y;
      maxJump = Math.max(maxJump, Math.abs(s.x - prev.x));
      prev = s;
      n += 2;
    }
    expect(Math.sqrt(sx / n)).toBeGreaterThan(0.85);
    expect(Math.sqrt(sx / n)).toBeLessThan(1.15);
    expect(maxJump).toBeLessThan(1.5);
  });
});

describe('後処理に渡す像の形（ADR 0050）', () => {
  const base = { apertureMm: 200, focalMm: 1200, eyepieceMm: 6, afovDeg: 52, seeingArcsec: 2, obstruction: 0.25, vaneMm: 1 };

  it('光の量を保つ：中心 + 環 + 光条（4 方向 × タップ）= 1', () => {
    for (const app of [0.05, 0.3, 2]) {
      const p = scopePsfPost(base, false, app, { x: 0, y: 0, boil: 0 });
      const rings = p.rings.reduce((s, r) => s + r.energy, 0);
      const spikes = 4 * p.spikeW.reduce((s, w) => s + w, 0);
      expect(p.core + rings + spikes).toBeCloseTo(1, 9);
      expect(p.core).toBeGreaterThan(0.5);
    }
  });

  it('画素より細い環は入れない。拡大すると環が出る', () => {
    const coarse = scopePsfPost(base, true, 2, { x: 0, y: 0, boil: 0 });
    for (const r of coarse.rings) expect(r.rPx).toBeGreaterThanOrEqual(0.75);
    expect(coarse.rings.length).toBeLessThan(PSF_RINGS);
    const fine = scopePsfPost(base, false, 0.05, { x: 0, y: 0, boil: 0 });
    expect(fine.rings.length).toBeGreaterThan(2);
    // 最初の明環の半径（遮蔽 0.25 で 1.6 λ/D 前後）
    const lod = (550e-9 / 0.2) * 206264.806;
    expect(fine.rings[0].rPx * 0.05).toBeGreaterThan(1.4 * lod);
    expect(fine.rings[0].rPx * 0.05).toBeLessThan(1.8 * lod);
  });

  it('大気がなければ揺れもシーイングもない。あれば揺れは σ_tilt × 過程の値 [px]', () => {
    const a = scopePsfPost(base, false, 0.5, { x: 1, y: -2, boil: 1 });
    expect(a.shiftPx).toEqual([0, 0]);
    const b = scopePsfPost(base, true, 0.5, { x: 1, y: -2, boil: 0 });
    expect(b.shiftPx[0]).toBeCloseTo(tiltSigmaArcsec(200, 2) / 0.5, 9);
    expect(b.shiftPx[1]).toBeCloseTo((-2 * tiltSigmaArcsec(200, 2)) / 0.5, 9);
    // シーイングがあるほうが中心の山の σ が大きい
    expect(b.sigmaPx).toBeGreaterThan(a.sigmaPx);
  });

  it('羽根なし・遮蔽なし（屈折）は光条なし、中心の山が大きい', () => {
    const r = scopePsfPost({ ...base, obstruction: 0, vaneMm: 0 }, false, 0.05, { x: 0, y: 0, boil: 0 });
    expect(r.spikeW.length).toBe(0);
    const n = scopePsfPost(base, false, 0.05, { x: 0, y: 0, boil: 0 });
    expect(r.core).toBeGreaterThan(n.core);
  });
});
