/**
 * ADR 0076：サンドボックスの連星の質量移動（あふれている組を探す・粒子の位置）。単位：太陽単位（G = 1）。
 */
import { describe, expect, it } from 'vitest';
import { criticalMassRatio, rocheLobeRadius } from '../src/physics/rocheLobe';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { cachedStream, findTransfers, makeTransferOut, transferParticles, type TransferBody } from '../src/world/massTransfer';
import { World } from '../src/world/world';

/** 白色矮星（0.8 M☉）と恒星（0.4 M☉、半径 donorR）の円軌道（xz 面、間隔 a）。重心は原点 */
function binary(a: number, donorR: number, scaleV = 1): TransferBody[] {
  const ma = 0.8;
  const md = 0.4;
  const M = ma + md;
  const v = Math.sqrt(M / a) * scaleV;
  return [
    { id: 1, cls: 'white_dwarf', mass: ma, radius: 0.012, pos: [(-md / M) * a, 0, 0], vel: [0, 0, (md / M) * v] },
    { id: 2, cls: 'star', mass: md, radius: donorR, pos: [(ma / M) * a, 0, 0], vel: [0, 0, (-ma / M) * v] },
  ];
}

describe('あふれている組を探す（ADR 0076）', () => {
  const a = 1.5;
  const rl = rocheLobeRadius(0.5) * a;

  it('ロッシュ・ローブより大きい恒星だけが流れを出す', () => {
    expect(findTransfers(binary(a, rl * 0.95))).toHaveLength(0);
    const t = findTransfers(binary(a, rl * 1.05));
    expect(t).toHaveLength(1);
    expect(t[0].donorId).toBe(2);
    expect(t[0].accretorId).toBe(1);
    expect(t[0].q).toBeCloseTo(0.5, 9);
    expect(t[0].fill).toBeCloseTo(1.05, 6);
    expect(t[0].semiMajor).toBeCloseTo(a, 6);
  });

  it('束縛されていない組・触れている組は流れを出さない', () => {
    expect(findTransfers(binary(a, rl * 1.05, 1.5))).toHaveLength(0);
    expect(findTransfers(binary(a, a))).toHaveLength(0);
  });
});

describe('流れと円盤の粒子（ADR 0076）', () => {
  const a = 1.5;
  const bodies = binary(a, rocheLobeRadius(0.5) * a * 1.05);
  const [acc, don] = bodies;
  const pair = findTransfers(bodies)[0];
  const out = makeTransferOut();
  const omega = Math.sqrt(1.2 / a ** 3);
  /** 始まりから n 公転後 */
  const at = (orbits: number) => transferParticles(pair, don, acc, (2 * Math.PI * orbits) / omega, 0, 3500, out);
  const distAcc = (i: number) => Math.hypot(out.pos[3 * i] - acc.pos[0], out.pos[3 * i + 1] - acc.pos[1], out.pos[3 * i + 2] - acc.pos[2]);

  it('始まる前・始まった瞬間は何もない', () => {
    expect(transferParticles(pair, don, acc, -1, 0, 3500, out).n).toBe(0);
    expect(at(0).n).toBe(0);
  });

  it('出始めは L1 の近くだけ（まだ受け取る側に届かない）', () => {
    const f = at(0.03);
    expect(f.n).toBeGreaterThan(0);
    expect(f.diskOuter).toBe(0);
    const l1 = f.stream.l1 * a;
    for (let i = 0; i < f.n; i++) expect(distAcc(i)).toBeGreaterThan(0.5 * l1);
  });

  it('流れが回り込んだ後、円化半径に輪ができ、時間とともに外縁まで広がる', () => {
    const f1 = at(0.5);
    expect(f1.stream.disk).toBe(true);
    expect(f1.diskOuter).toBeGreaterThan(0);
    expect(f1.diskOuter).toBeLessThan(0.5 * (f1.stream.rCirc + f1.stream.diskOuter) * a);
    // できたばかりは円化半径の細い輪
    expect(f1.disk!.rIn).toBeGreaterThan(0.8 * f1.stream.rCirc);
    expect(f1.disk!.fill).toBeLessThan(1);
    const f2 = at(8);
    expect(f2.diskOuter).toBeGreaterThan(0.95 * f2.stream.diskOuter * a);
    expect(f2.disk!.rIn).toBeLessThan(0.6 * f2.stream.rCirc);
    expect(f2.disk!.fill).toBe(1);
    // 流れは外縁で止まる：受け取る側に最も近い流れの粒子は外縁の近く
    let minD = Infinity;
    for (let i = 0; i < f2.n; i++) minD = Math.min(minD, distAcc(i));
    expect(minD).toBeGreaterThan(0.9 * f2.diskOuter);
  });

  it('流れの明るさの重み：遅い L1 の近くほど小さい', () => {
    const f = at(3);
    const l1 = f.stream.l1 * a;
    let nearL1 = 1;
    let far = 0;
    for (let i = 0; i < f.n; i++) {
      const d = distAcc(i);
      if (d > 0.95 * l1) nearL1 = Math.min(nearL1, out.weight[i]);
      if (d < 0.8 * l1) far = Math.max(far, out.weight[i]);
    }
    expect(nearL1).toBeLessThan(far);
  });

  it('粒子はすべて有限で連星の間隔の中、流れは軌道面（xz）の近く', () => {
    const f = at(3.3);
    for (let i = 0; i < f.n; i++) {
      expect(Number.isFinite(distAcc(i))).toBe(true);
      expect(distAcc(i)).toBeLessThan(a);
      expect(Math.abs(out.pos[3 * i + 1])).toBeLessThan(0.1 * a);
      expect(out.size[i]).toBeGreaterThan(0);
    }
  });

  it('時間が進むと流れの粒子が動く（同じ形のまま流れる）', () => {
    at(3);
    const b0 = Float64Array.from(out.pos.subarray(0, 300));
    transferParticles(pair, don, acc, (2 * Math.PI * 3) / omega + 0.05, 0, 3500, out);
    let moved = 0;
    for (let i = 0; i < 300; i++) moved = Math.max(moved, Math.abs(out.pos[i] - b0[i]));
    expect(moved).toBeGreaterThan(1e-4);
  });
});

describe('プリセット（ADR 0076）', () => {
  const pairsOf = (id: 'binary-transfer-disk' | 'binary-transfer-direct', t = 0) => {
    const w = new World({ onePN: false });
    w.load(sandboxPresetScene(id));
    if (t > 0) w.advance(t);
    const bodies = w.bodies.map((b) => ({ id: b.spec.id, cls: b.spec.class, mass: b.derived.mass, radius: b.derived.radius, pos: w.position(b.spec.id), vel: w.velocity(b.spec.id) }));
    return findTransfers(bodies);
  };

  it('binary-transfer-disk：赤色巨星が 2% あふれ、BH のまわりに円盤ができ、安定（q < q_crit）', () => {
    const [p] = pairsOf('binary-transfer-disk');
    expect(p.q).toBeLessThan(criticalMassRatio('giant', 0.3));
    expect(p.fill).toBeCloseTo(1.02, 3);
    expect(cachedStream(p.q, p.accretorR).disk).toBe(true);
  });

  it('binary-transfer-direct：流れが主系列星の表面に当たる（円盤なし）', () => {
    const [p] = pairsOf('binary-transfer-direct');
    expect(p.fill).toBeCloseTo(1.02, 3);
    expect(cachedStream(p.q, p.accretorR).disk).toBe(false);
  });

  it('円軌道なので半周回してもあふれたまま', () => {
    const [p0] = pairsOf('binary-transfer-direct');
    const half = Math.PI * Math.sqrt(p0.semiMajor ** 3 / 5.998);
    const [p1] = pairsOf('binary-transfer-direct', half);
    expect(p1.fill).toBeCloseTo(p0.fill, 2);
  });
});
