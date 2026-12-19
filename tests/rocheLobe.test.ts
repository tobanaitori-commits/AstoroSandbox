/**
 * ADR 0076：連星の質量移動（ロッシュ・ローブ・L1・弾道の流れ・円盤）。単位：a = 1、Ω = 1、G(M_d + M_a) = 1。
 */
import { describe, expect, it } from 'vitest';
import {
  circularizationRadius,
  criticalMassRatio,
  donorKind,
  giantCoreMass,
  diskOuterRadius,
  integrateLane,
  l1Point,
  pathAt,
  pathDuration,
  lobeRadiusToward,
  rocheLobeRadius,
  rocheStream,
  streamMinRadiusFit,
} from '../src/physics/rocheLobe';

describe('ロッシュ・ローブと L1（ADR 0076）', () => {
  it('Eggleton の式：q = 1 で 0.3789、q = 0.1 で 0.2068', () => {
    expect(rocheLobeRadius(1)).toBeCloseTo(0.3789, 3);
    expect(rocheLobeRadius(0.1)).toBeCloseTo(0.2068, 3);
  });

  it('等しい質量の L1 は重心（受け取る側から 0.5 a）', () => {
    expect(l1Point(1)).toBeCloseTo(0, 6);
  });

  it('L1 では重力と遠心力がつり合う（q = 0.3）', () => {
    const q = 0.3;
    const mu = q / (1 + q);
    const x = l1Point(q);
    const g = -(1 - mu) / (x + mu) ** 2 + mu / (x - 1 + mu) ** 2 + x;
    expect(Math.abs(g)).toBeLessThan(1e-9);
    // 軽い側（あふれる側）に寄る：受け取る側からの距離は 0.5 a より大きい
    expect(x + mu).toBeGreaterThan(0.5);
  });

  it('円化半径：q = 1 で (1+1)(0.5)⁴ = 0.125。円盤の外縁は円化半径より外', () => {
    expect(circularizationRadius(1)).toBeCloseTo(0.125, 6);
    for (const q of [0.1, 0.3, 1]) expect(diskOuterRadius(q)).toBeGreaterThanOrEqual(circularizationRadius(q));
  });
});

describe('L1 から出る弾道の流れ（Lubow & Shu 1975）', () => {
  it('最も近づく距離は Ulrich & Burger の近似式と 20% 以内（q = 0.1〜1）', () => {
    for (const q of [0.1, 0.3, 0.6, 1]) {
      const { minR } = integrateLane(q, { dy: 0, dz: 0, speed: 1 }, 1e-4);
      const fit = streamMinRadiusFit(q);
      expect(Math.abs(minR - fit) / fit).toBeLessThan(0.2);
    }
  });

  it('コリオリ力で公転の向き（+y）へ曲がり、受け取る側を順行で回る', () => {
    const q = 0.4;
    const { path } = integrateLane(q, { dy: 0, dz: 0, speed: 1 }, 1e-4, { tMax: 1.5 });
    const mid = [0, 0, 0];
    pathAt(path, pathDuration(path) * 0.5, mid);
    expect(mid[1]).toBeGreaterThan(0);
    // 受け取る側（原点）まわりの角運動量の z 成分（回る座標系の速度 + Ω × r）が正
    const p0 = [0, 0, 0];
    const p1 = [0, 0, 0];
    const t = pathDuration(path) * 0.9;
    pathAt(path, t, p0);
    pathAt(path, t + path.step, p1);
    const vx = (p1[0] - p0[0]) / path.step - p0[1];
    const vy = (p1[1] - p0[1]) / path.step + p0[0];
    expect(p0[0] * vy - p0[1] * vx).toBeGreaterThan(0);
  });

  it('小さい受け取る側（白色矮星）には円盤ができ、筋は近点を過ぎた所（円化半径の内側）で止まる', () => {
    const q = 0.3;
    const s = rocheStream(q, 0.01);
    expect(s.disk).toBe(true);
    expect(s.diskOuter).toBeCloseTo(diskOuterRadius(q), 9);
    for (const lane of s.lanes) {
      const end = [0, 0, 0];
      pathAt(lane, pathDuration(lane), end);
      expect(Math.hypot(end[0], end[1], end[2])).toBeLessThan(s.rCirc);
    }
  });

  it('大きい受け取る側（Algol 型の恒星）には円盤ができず、流れが表面に当たる', () => {
    const s = rocheStream(0.25, 0.3);
    expect(s.disk).toBe(false);
    expect(s.diskOuter).toBe(0);
    const end = [0, 0, 0];
    pathAt(s.lanes[0], pathDuration(s.lanes[0]), end);
    expect(Math.hypot(end[0], end[1], end[2])).toBeLessThan(0.3 + 1e-3);
  });

  it('L1 の位置：受け取る側から l1 [a]、あふれる側のロッシュ・ローブの半径と同じ程度', () => {
    const s = rocheStream(0.5, 0.01);
    expect(s.l1).toBeGreaterThan(rocheLobeRadius(2));
    expect(1 - s.l1).toBeGreaterThan(rocheLobeRadius(0.5) * 0.9);
  });
});

describe('あふれる側の形（ロッシュ・ローブ、L1 で尖る涙の形）', () => {
  /** 球面の向きで平均した体積 (1/3)∫r³ dΩ から体積等価半径 */
  function volumeRadius(q: number): number {
    let sum = 0;
    let wsum = 0;
    const nTh = 90;
    const nPh = 90;
    for (let i = 0; i < nTh; i++) {
      const th = ((i + 0.5) / nTh) * Math.PI;
      for (let j = 0; j < nPh; j++) {
        const ph = ((j + 0.5) / nPh) * 2 * Math.PI;
        const n: [number, number, number] = [Math.cos(th), Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph)];
        sum += lobeRadiusToward(q, n) ** 3 * Math.sin(th);
        wsum += Math.sin(th);
      }
    }
    return Math.cbrt(sum / wsum);
  }

  it('L1 の向き（−x）の半径は L1 までの距離（形の先端が L1）', () => {
    const q = 0.5;
    const mu = q / (1 + q);
    expect(lobeRadiusToward(q, [-1, 0, 0])).toBeCloseTo(1 - mu - l1Point(q), 6);
  });

  it('体積等価半径は Eggleton の式と 1% 以内（q = 0.2・0.74・2）', () => {
    for (const q of [0.2, 0.74, 2]) expect(Math.abs(volumeRadius(q) / rocheLobeRadius(q) - 1)).toBeLessThan(0.01);
  });

  it('L1 の向きの半径は体積等価半径より 2 割以上長い（球で描くと L1 まで届かない）', () => {
    const q = 0.74;
    expect(lobeRadiusToward(q, [-1, 0, 0])).toBeGreaterThan(1.2 * rocheLobeRadius(q));
  });
});

describe('質量移動の安定性（Hurley, Tout & Pols 2002）', () => {
  it('赤色巨星（1 M☉・L ≈ 120 L☉）：芯 約 0.28 M☉、q_crit ≈ 0.645', () => {
    const mc = giantCoreMass(123, 0.97);
    expect(mc).toBeGreaterThan(0.26);
    expect(mc).toBeLessThan(0.3);
    expect(criticalMassRatio('giant', mc / 0.97)).toBeCloseTo(0.645, 2);
  });

  it('白色矮星 1.3 M☉ へ 0.97 M☉ の巨星（q = 0.75）は不安定、BH 12.4 M☉ へ（q = 0.08）は安定', () => {
    const qc = criticalMassRatio('giant', 0.29);
    expect(0.97 / 1.3).toBeGreaterThan(qc);
    expect(0.97 / 12.4).toBeLessThan(qc);
  });

  it('種類の振り分け', () => {
    expect(donorKind('star', 'ms', 1)).toBe('ms');
    expect(donorKind('star', 'ms', 0.5)).toBe('low_ms');
    expect(donorKind('star', 'subgiant', 1)).toBe('hg');
    expect(donorKind('star', 'rgb', 1)).toBe('giant');
    expect(donorKind('white_dwarf', null, 0.6)).toBe('white_dwarf');
    expect(donorKind('planet', null, 0.001)).toBe('low_ms');
    expect(criticalMassRatio('hg')).toBe(4);
  });
});
