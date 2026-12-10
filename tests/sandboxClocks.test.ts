/**
 * sandbox のシーンの時計（ADR 0023 §2.2）。単位：R_s = 1, c = 1、時刻は PG 座標時 T [R_s/c]。
 */
import { describe, expect, it } from 'vitest';
import { buildClockSet, clockRowsState, clocksAutoRate, clocksNow, parseClocks, type SceneClock } from '../src/world/sceneClocks';
import { createClockWorldline, seenByDistantObserver } from '../src/physics/schwarzschildClocks';
import { SINGULARITY_STOP_RADIUS } from '../src/experiments/bh-showcase/params';

const ids = new Set([1, 2]);

describe('parseClocks', () => {
  it('種類・天体・半径・向きを読む。範囲外の半径は収める', () => {
    const c = parseClocks(
      [
        { kind: 'static', body: 1, radiusRs: 0.5, yawDeg: 10, elevationDeg: 95 },
        { kind: 'raindrop', body: 1, radiusRs: 6 },
      ],
      ids,
    )!;
    expect(c).toHaveLength(2);
    expect(c[0]).toEqual({ kind: 'static', body: 1, radiusRs: 1.02, yawDeg: 10, elevationDeg: 89 });
    expect(c[1]).toEqual({ kind: 'raindrop', body: 1, radiusRs: 6, yawDeg: 0, elevationDeg: 0 });
  });

  it('知らない種類・無い天体・最初の時計と違う天体は捨て、最大 4 個', () => {
    const one = { kind: 'static', body: 1, radiusRs: 2 };
    const c = parseClocks([{ kind: 'x', body: 1, radiusRs: 2 }, { ...one, body: 9 }, one, { ...one, body: 2 }, one, one, one, one], ids)!;
    expect(c).toHaveLength(4);
    expect(c.every((x) => x.body === 1)).toBe(true);
  });

  it('配列でない・空なら undefined', () => {
    expect(parseClocks(undefined, ids)).toBeUndefined();
    expect(parseClocks([], ids)).toBeUndefined();
    expect(parseClocks([{ kind: 'bad' }], ids)).toBeUndefined();
  });
});

describe('時計の状態', () => {
  const clocks: SceneClock[] = [
    { kind: 'static', body: 1, radiusRs: 2, yawDeg: 0, elevationDeg: 0 },
    { kind: 'dropFromRest', body: 1, radiusRs: 6, yawDeg: 90, elevationDeg: 25 },
    { kind: 'circular', body: 1, radiusRs: 4, yawDeg: 0, elevationDeg: 0 },
  ];
  const set = buildClockSet(clocks);

  it('向きは方位・仰角（y が上）、解放は T = 0、世界線は bh-showcase と同じ停止半径', () => {
    expect(set.clocks[1].dir[0]).toBeCloseTo(Math.cos((25 * Math.PI) / 180), 12);
    expect(set.clocks[1].dir[1]).toBeCloseTo(Math.sin((25 * Math.PI) / 180), 12);
    expect(set.clocks.every((c) => c.epoch === 0)).toBe(true);
    const ref = createClockWorldline({ kind: 'dropFromRest', radius: 6 }, SINGULARITY_STOP_RADIUS);
    expect(set.lines[1].endT).toBe(ref.endT);
    // 円軌道は xz 面（法線 y）
    expect(set.clocks[2].normal).toEqual([0, 1, 0]);
  });

  it('位置・固有時間・遠方に見える放射は世界線そのもの', () => {
    const T = 30;
    const now = clocksNow(set, T, 40);
    const ev = set.lines[1].at(T);
    expect(now[1].event.tau).toBe(ev.tau);
    expect(Math.hypot(...now[1].pos)).toBeCloseTo(ev.r, 12);
    expect(now[1].seen!.tauEmit).toBe(seenByDistantObserver(set.lines[1], 40, T)!.tauEmit);
    expect(now[2].seen).toBeNull();
  });

  it('自動の速さ：落下中の時計の最小の半径で 0.55 max(r, 0.3)^{3/2}、なければ null', () => {
    const now = clocksNow(set, 0, 40);
    expect(clocksAutoRate(set, now)).toBeCloseTo(0.55 * 6 ** 1.5, 12);
    const still = buildClockSet([clocks[0]]);
    expect(clocksAutoRate(still, clocksNow(still, 0, 40))).toBeNull();
  });

  it('表の状態のキーは bh-showcase の時計表と同じ', () => {
    const now = clocksNow(set, 10, 40);
    const st = clockRowsState(set.clocks, now, 0, 2);
    expect(st.clock1Kind).toBe('dropFromRest');
    expect(st.clock1Radius).toBe(6);
    expect(st.clock1Epoch).toBe(0);
    expect(st.clock1TauS).toBeCloseTo(now[1].event.tau * 2, 12);
    expect(st.clock1Rate).toBeCloseTo(1 / now[1].event.uT, 12);
    expect(st.clock1Status).toBe('outside');
    expect(st.clock1SeenTauS).toBeCloseTo(now[1].seen!.tauEmit * 2, 12);
    expect(st.clock2SeenTauS).toBeUndefined();
  });
});
