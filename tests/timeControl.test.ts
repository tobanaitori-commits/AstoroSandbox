/**
 * SPEC §10.7「時間制御」（Phase 6 / Milestone 6A）。実装：src/core/timeControl.ts（ADR 0013 §1.1）。
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_CONTROL,
  MAX_DT_PER_FRAME,
  RATE_LOG10_RANGE,
  STEP_REAL_SECONDS,
  SnapshotRing,
  advanceForFrame,
  applyTimeAction,
  type TimeControlState,
} from '../src/core/timeControl';

const manual = (log10Rate: number, reference: 'distant' | 'camera' = 'distant'): TimeControlState => ({
  ...DEFAULT_TIME_CONTROL,
  mode: 'manual',
  log10Rate,
  reference,
});

describe('advanceForFrame', () => {
  it('自動：実験が決めた ΔT をそのまま使う', () => {
    const r = advanceForFrame(DEFAULT_TIME_CONTROL, { dtReal: 0.016, autoDT: 0.128, refRate: 1, timeUnitSeconds: 985 });
    expect(r.dT).toBe(0.128);
    expect(r.limited).toBe(false);
  });

  it('一時停止：ΔT = 0（状態不変）', () => {
    const st = applyTimeAction(DEFAULT_TIME_CONTROL, { kind: 'pause' });
    expect(st.paused).toBe(true);
    expect(advanceForFrame(st, { dtReal: 0.016, autoDT: 0.128, refRate: 1, timeUnitSeconds: 985 }).dT).toBe(0);
    expect(advanceForFrame(manual(3), { dtReal: 0, autoDT: 0, refRate: 1, timeUnitSeconds: 985 }).dT).toBe(0);
  });

  it('コマ送り：一時停止中に 1/30 実秒ぶんだけ進む', () => {
    const st = { ...manual(2), paused: true };
    const r = advanceForFrame(st, { dtReal: 0.016, autoDT: 0, refRate: 1, timeUnitSeconds: 10, stepRequested: true });
    // 100 s / 実秒 × (1/30) 実秒 = 3.333… s = 0.3333… R_s/c
    expect(Math.abs(r.dT - (100 * STEP_REAL_SECONDS) / 10)).toBeLessThan(1e-15);
    const auto = { ...DEFAULT_TIME_CONTROL, paused: true };
    const ra = advanceForFrame(auto, { dtReal: 0.016, autoDT: 0.5, refRate: 1, timeUnitSeconds: 10, stepRequested: true });
    // 自動のコマ送りは「1/30 実秒ぶん」に換算（autoDT は dtReal あたり）
    expect(Math.abs(ra.dT - (0.5 / 0.016) * STEP_REAL_SECONDS)).toBeLessThan(1e-12);
  });

  it('手動：1 実秒あたりの基準時計の進みが設定値と相対誤差 < 1e-9', () => {
    const tUnit = 985.3;
    for (const lr of [-3, 0, 2.5, 6]) {
      for (const refRate of [1, 0.6, 0.05]) {
        const st = manual(lr, refRate === 1 ? 'distant' : 'camera');
        const dtReal = 0.0137;
        const r = advanceForFrame(st, { dtReal, autoDT: 0, refRate, timeUnitSeconds: tUnit, maxDT: Infinity });
        const refAdvanceSec = r.dT * refRate * tUnit;
        expect(Math.abs(refAdvanceSec / dtReal / 10 ** lr - 1)).toBeLessThan(1e-9);
        expect(Math.abs(r.referenceSecondsPerRealSecond / 10 ** lr - 1)).toBeLessThan(1e-12);
      }
    }
  });

  it('dτ_ref/dT → 0（地平面付近のホバリング）では 1 フレームの ΔT を上限で打ち切る', () => {
    const r = advanceForFrame(manual(6, 'camera'), { dtReal: 0.016, autoDT: 0, refRate: 1e-9, timeUnitSeconds: 1 });
    expect(r.dT).toBe(MAX_DT_PER_FRAME);
    expect(r.limited).toBe(true);
    const z = advanceForFrame(manual(0, 'camera'), { dtReal: 0.016, autoDT: 0, refRate: 0, timeUnitSeconds: 1 });
    expect(z.dT).toBe(MAX_DT_PER_FRAME);
    expect(z.limited).toBe(true);
  });
});

describe('applyTimeAction', () => {
  it('基準時計・速度の切替は時刻を変えない（状態の不連続なし）', () => {
    let st = manual(2);
    st = applyTimeAction(st, { kind: 'reference', reference: 'camera' });
    expect(st.reference).toBe('camera');
    expect(st.log10Rate).toBe(2);
    st = applyTimeAction(st, { kind: 'mode', mode: 'auto' });
    expect(st.mode).toBe('auto');
    expect(st.reference).toBe('camera');
  });

  it('速度は範囲内にクランプ、非有限値は無視', () => {
    expect(applyTimeAction(DEFAULT_TIME_CONTROL, { kind: 'rate', log10Rate: 99 }).log10Rate).toBe(RATE_LOG10_RANGE.max);
    expect(applyTimeAction(DEFAULT_TIME_CONTROL, { kind: 'rate', log10Rate: -99 }).log10Rate).toBe(RATE_LOG10_RANGE.min);
    expect(applyTimeAction(manual(1), { kind: 'rate', log10Rate: Number.NaN }).log10Rate).toBe(1);
    // 速度を動かすと手動へ
    expect(applyTimeAction(DEFAULT_TIME_CONTROL, { kind: 'rate', log10Rate: 1 }).mode).toBe('manual');
  });

  it('再生／一時停止の切替', () => {
    const p = applyTimeAction(DEFAULT_TIME_CONTROL, { kind: 'toggle' });
    expect(p.paused).toBe(true);
    expect(applyTimeAction(p, { kind: 'play' }).paused).toBe(false);
  });
});

describe('SnapshotRing（巻き戻し, ADR 0012 (a)）', () => {
  it('復元はビット単位で一致し、保存後の変更の影響を受けない', () => {
    const ring = new SnapshotRing<{ T: number; arr: number[] }>(4);
    const data = { T: 0.1 + 0.2, arr: [Math.PI, 1e-300] };
    const id = ring.push('time.snapshot.manual', data.T, data);
    data.arr[0] = 0;
    const back = ring.get(id)!;
    expect(Object.is(back.data.T, 0.1 + 0.2)).toBe(true);
    expect(back.data.arr).toEqual([Math.PI, 1e-300]);
    // 取り出した値を変更しても保存は変わらない
    back.data.arr[1] = 5;
    expect(ring.get(id)!.data.arr[1]).toBe(1e-300);
  });

  it('容量を超えると古いものから捨てる', () => {
    const ring = new SnapshotRing<number>(3);
    const ids = [1, 2, 3, 4].map((v) => ring.push('k', v, v));
    expect(ring.list().map((e) => e.id)).toEqual(ids.slice(1));
    expect(ring.get(ids[0])).toBeUndefined();
    ring.clear();
    expect(ring.list()).toEqual([]);
  });
});
