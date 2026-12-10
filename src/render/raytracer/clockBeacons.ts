/**
 * 時計のビーコン（PG レイトレーサーの uProbe* uniform）を書く。bh-showcase と sandbox で共有（ADR 0023 §2.1）。
 *
 * 単位：R_s = 1, c = 1、時刻は PG 座標時 T [R_s/c]。ビーコンは時計の放射時刻の位置に描く（LUT は clockProbeLut.ts）。
 */
import type * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import type { ClockWorldline } from '../../physics/schwarzschildClocks';
import type { ClockKind } from '../../experiments/bh-showcase/params';
import { MAX_PROBES } from './clockProbeLut';

/** ビーコンの表示半径 [R_s]（誇張 [ILLUSTRATIVE]） */
export const PROBE_DISPLAY_RADIUS = 0.12;
/** ビーコンの放射体の黒体温度 [K] */
export const PROBE_TEMP_K = 8000;

const KIND_CODE: Record<ClockKind, number> = { static: 0, dropFromRest: 1, raindrop: 2, circular: 3 };

/** 1, 2, 5 × 10^k のうち x 以上で最小の値 */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 5, 10]) if (m * p >= x * (1 - 1e-12)) return m * p;
  return 10 * p;
}

/**
 * 文字盤の目盛 1 つの固有時間 P：届く目盛の頻度 ≤ (dT/実秒)/P ≤ 1.5 Hz になるよう 1, 2, 5 × 10^k で選ぶ
 * （秒針が 1 周 ≥ 40 実秒で読める速さ。ADR 0026 §2.2）。
 * 進んでいないときは前の値のまま。
 */
export function nextProbeTick(prev: number, simDt: number, dtReal: number): number {
  if (!(simDt > 0 && dtReal > 0)) return prev;
  const need = niceCeil(Math.max(1, simDt / dtReal / 1.5));
  return need > prev || need < prev / 10 ? need : prev;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface BeaconClock {
  kind: ClockKind;
  radius: number;
  dir: Float64Vec3;
  epoch: number;
}

/** ビーコンの uniform を書く。ridden 番目の時計（カメラが乗っている）は描かない。clocks が空なら何も描かない */
export function writeClockBeacons(
  u: Record<string, THREE.IUniform>,
  o: {
    clocks: readonly BeaconClock[];
    e2: readonly Float64Vec3[];
    lines: readonly ClockWorldline[];
    lutSpans: readonly number[];
    T: number;
    ridden: number;
    tick: number;
  },
): void {
  const n = Math.min(o.clocks.length, MAX_PROBES);
  const kinds = u.uProbeKind.value as number[];
  const e1s = u.uProbeE1.value as THREE.Vector3[];
  const e2s = u.uProbeE2.value as THREE.Vector3[];
  const r0s = u.uProbeR0.value as number[];
  const ages = u.uProbeAge.value as number[];
  const ends = u.uProbeEndAge.value as number[];
  const spans = u.uProbeLutSpan.value as number[];
  for (let i = 0; i < MAX_PROBES; i++) {
    const spec = o.clocks[i];
    if (i >= n || !spec) {
      kinds[i] = -1;
      continue;
    }
    kinds[i] = i === o.ridden ? -1 : KIND_CODE[spec.kind];
    const d = spec.dir;
    const e2 = o.e2[i];
    e1s[i].set(d[0], d[1], d[2]);
    e2s[i].set(e2[0], e2[1], e2[2]);
    r0s[i] = spec.radius;
    ages[i] = o.T - spec.epoch;
    const end = o.lines[i].endT;
    ends[i] = Number.isFinite(end) ? end : 1e30;
    spans[i] = o.lutSpans[i];
  }
  u.uProbeCount.value = n;
  u.uProbeRadius.value = PROBE_DISPLAY_RADIUS;
  u.uProbeTemp.value = PROBE_TEMP_K;
  u.uProbeEmission.value = 2; // 文字盤が白飛びしない明るさ（ADR 0026）
  // 目盛 1 つの固有時間。針の回転は明るさの点滅ではないので、prefers-reduced-motion でも止めない（ADR 0026 §2.3）
  u.uProbeTick.value = o.tick;
}
