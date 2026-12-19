/**
 * ADR 0076 追記 4：サンドボックスの質量移動の見通しと早送り。
 */
import { describe, expect, it } from 'vitest';
import { sandboxPresetScene } from '../src/experiments/sandbox/params';
import { findTransfers, type TransferPair } from '../src/world/massTransfer';
import { fastForwardTransfer, transferForecast } from '../src/world/transferEvolution';
import { World } from '../src/world/world';

function pairOf(w: World): TransferPair | undefined {
  return findTransfers(w.bodies.map((b) => ({ id: b.spec.id, cls: b.spec.class, mass: b.derived.mass, radius: b.derived.radius, pos: w.position(b.spec.id), vel: w.velocity(b.spec.id) })))[0];
}
function load(id: 'binary-transfer-disk' | 'binary-transfer-direct'): World {
  const w = new World({ onePN: false });
  w.load(sandboxPresetScene(id));
  return w;
}

describe('質量移動の見通しと早送り（ADR 0076 追記 4）', () => {
  it('binary-transfer-disk の見通し：Ṁ ≈ 10⁻⁹〜10⁻⁸ M☉/年、外層がなくなるのは 1 億年ほど後、最後の周期は 1 年ほど', () => {
    const w = load('binary-transfer-disk');
    const plan = transferForecast(w, pairOf(w)!);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.forecast.mdotNow).toBeGreaterThan(1e-9);
    expect(plan.forecast.mdotNow).toBeLessThan(1e-8);
    expect(plan.forecast.yearsToEnd).toBeGreaterThan(5e7);
    expect(plan.forecast.yearsToEnd).toBeLessThan(5e8);
    expect(plan.forecast.finalPeriodDays).toBeGreaterThan(200);
    expect(plan.forecast.finalPeriodDays).toBeLessThan(800);
  });

  it('100 万年の早送り：巨星が軽くなり、BH が重くなり、間隔が広がる。流れは続き、元に戻せる', () => {
    const w = load('binary-transfer-disk');
    const p0 = pairOf(w)!;
    const md0 = w.body(p0.donorId)!.derived.mass;
    const ma0 = w.body(p0.accretorId)!.derived.mass;
    const r = fastForwardTransfer(w, p0, 1e6);
    expect(r.ok).toBe(true);
    const p1 = pairOf(w)!;
    expect(p1).toBeDefined();
    expect(w.body(p1.donorId)!.derived.mass).toBeLessThan(md0);
    expect(w.body(p1.accretorId)!.derived.mass).toBeGreaterThan(ma0);
    expect(p1.separation).toBeGreaterThan(p0.separation);
    // 円軌道のまま（相対速度 = 円軌道の速さ）
    const rel = w.relative(p1.accretorId, p1.donorId);
    const vd = w.velocity(p1.donorId);
    const va = w.velocity(p1.accretorId);
    const v = Math.hypot(vd[0] - va[0], vd[1] - va[1], vd[2] - va[2]);
    const M = w.body(p1.donorId)!.derived.mass + w.body(p1.accretorId)!.derived.mass;
    expect(v).toBeCloseTo(Math.sqrt(M / Math.hypot(...rel)), 6);
    expect(w.undo()).toBe(true);
    expect(w.body(p0.donorId)!.derived.mass).toBeCloseTo(md0, 9);
  });

  it('外層がなくなるまで：巨星はヘリウムの白色矮星（0.3〜0.5 M☉）になり、流れは止まる', () => {
    const w = load('binary-transfer-disk');
    const p0 = pairOf(w)!;
    const r = fastForwardTransfer(w, p0, Infinity);
    expect(r.ok && r.exhausted).toBe(true);
    const d = w.body(p0.donorId)!;
    expect(d.spec.class).toBe('white_dwarf');
    expect(d.derived.mass).toBeGreaterThan(0.3);
    expect(d.derived.mass).toBeLessThan(0.5);
    expect(pairOf(w)).toBeUndefined();
  });

  it('不安定な組（巨星 0.97 M☉ → 白色矮星 1.3 M☉、q ≈ 0.75 > q_crit）は計算しない', () => {
    const w = load('binary-transfer-disk');
    const p0 = pairOf(w)!;
    w.replace(p0.accretorId, { class: 'white_dwarf', mass: 1.3, radiusKm: 0, teffK: 30000 });
    // 同じ間隔ではローブが大きくなってあふれないので、組の値だけ作る（安定かは q で決まる）
    const p1: TransferPair = { ...p0, q: w.body(p0.donorId)!.derived.mass / 1.3 };
    expect(transferForecast(w, p1)).toEqual({ ok: false, reason: 'unstable' });
    expect(fastForwardTransfer(w, p1, 1e6)).toEqual({ ok: false, reason: 'unstable' });
  });
});
