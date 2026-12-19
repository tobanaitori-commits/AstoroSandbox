/**
 * 共通の時間制御（SPEC §11 Milestone 6A、ADR 0013 §1.1）。three.js 非依存の純粋ロジック。
 *
 * ■ 状態と座標時
 *   実験の状態は 1 つの座標時（bh-showcase では PG 座標時 T, R_s/c 単位）で進める。ここで決めるのは
 *   「このフレームで座標時をいくつ進めるか ΔT」だけで、同時刻の約束（T 一定面）は変えない。
 *
 * ■ 速度
 *   - auto  ：実験が決めた ΔT（autoDT）をそのまま使う（従来の演出的な再生速度）。
 *   - manual：「1 実秒あたり基準時計が 10^log10Rate 秒（SI）進む」。
 *             Δτ_ref = 10^log10Rate · dtReal [s] → 幾何単位では Δτ_ref / timeUnitSeconds、
 *             ΔT = Δτ_ref / (dτ_ref/dT)。dτ_ref/dT は基準時計の進み（無限遠の静止時計は 1）。
 *   基準時計の dτ/dT → 0（地平面付近のホバリング）では ΔT が発散するので、1 フレーム MAX_DT_PER_FRAME で打ち切る。
 *
 * ■ 巻き戻し（ADR 0012 (a)）
 *   SnapshotRing はデータを structuredClone で深くコピーして保持する（保存後・復元後の変更が互いに影響しない）。
 *   巻き戻しはツール操作であり物理現象ではない。
 */

import type { TimeTelemetry } from './types';

export type TimeReference = 'distant' | 'camera';
export const TIME_REFERENCES: readonly TimeReference[] = ['distant', 'camera'];
export type RateMode = 'auto' | 'manual';

export interface TimeControlState {
  paused: boolean;
  mode: RateMode;
  /** 手動モードの速度：log10(基準時計の秒 / 実秒) */
  log10Rate: number;
  reference: TimeReference;
}

/** 手動速度の範囲（log10 [s/実秒]）：10⁻⁶（1 μs/s、恒星質量 BH 付近の超スロー）〜 10⁹（超大質量 BH の外を早送り） */
export const RATE_LOG10_RANGE = { min: -6, max: 9 } as const;

export const DEFAULT_TIME_CONTROL: TimeControlState = { paused: false, mode: 'auto', log10Rate: 0, reference: 'distant' };

/** 1 フレームで進める座標時の上限 [実験の基準時間単位]（bh-showcase：R_s/c） */
export const MAX_DT_PER_FRAME = 4;

/** コマ送り 1 回ぶんの実時間 [s] */
export const STEP_REAL_SECONDS = 1 / 30;

export type TimeAction =
  | { kind: 'play' }
  | { kind: 'pause' }
  | { kind: 'toggle' }
  | { kind: 'step' }
  | { kind: 'mode'; mode: RateMode }
  | { kind: 'rate'; log10Rate: number }
  | { kind: 'reference'; reference: TimeReference }
  | { kind: 'snapshot' }
  | { kind: 'restore'; id: number }
  /** 最初から再生し直す（再生だけの実験、ADR 0019） */
  | { kind: 'replay' }
  /** 時間の向き（過去へ進めるか、ADR 0033。対応する実験だけ処理する） */
  | { kind: 'direction'; reverse: boolean };

/** 時間制御の状態だけを変える操作（step・snapshot・restore は実験側で処理するので状態は変えない） */
export function applyTimeAction(state: TimeControlState, action: TimeAction): TimeControlState {
  switch (action.kind) {
    case 'play':
      return { ...state, paused: false };
    case 'pause':
      return { ...state, paused: true };
    case 'toggle':
      return { ...state, paused: !state.paused };
    case 'mode':
      return action.mode === 'auto' || action.mode === 'manual' ? { ...state, mode: action.mode } : state;
    case 'rate':
      if (!Number.isFinite(action.log10Rate)) return state;
      return {
        ...state,
        mode: 'manual',
        log10Rate: Math.min(RATE_LOG10_RANGE.max, Math.max(RATE_LOG10_RANGE.min, action.log10Rate)),
      };
    case 'reference':
      return action.reference === 'distant' || action.reference === 'camera' ? { ...state, reference: action.reference } : state;
    default:
      return state;
  }
}

export interface FrameAdvanceInput {
  /** このフレームの実時間 [s]（撮影中は 1/fps） */
  dtReal: number;
  /** 自動モードでこのフレームに進める座標時（dtReal に対する値） */
  autoDT: number;
  /** 基準時計の進み dτ_ref/dT（無限遠の静止時計 = 1） */
  refRate: number;
  /** 基準時間単位 1 あたりの秒（bh-showcase：R_s/c [s]） */
  timeUnitSeconds: number;
  /** 一時停止中のコマ送り要求 */
  stepRequested?: boolean;
  /** 1 フレームの上限（既定 MAX_DT_PER_FRAME） */
  maxDT?: number;
}

export interface FrameAdvance {
  /** 進める座標時 */
  dT: number;
  /** 上限で打ち切ったか */
  limited: boolean;
  /** 実効速度：1 実秒あたり基準時計が進む秒（自動では autoDT から換算した値） */
  referenceSecondsPerRealSecond: number;
}

export function advanceForFrame(state: TimeControlState, input: FrameAdvanceInput): FrameAdvance {
  const maxDT = input.maxDT ?? MAX_DT_PER_FRAME;
  const refRate = Math.max(0, input.refRate);
  let dtReal = input.dtReal;
  let autoDT = input.autoDT;
  if (state.paused) {
    if (!input.stepRequested) {
      return { dT: 0, limited: false, referenceSecondsPerRealSecond: rateOf(state, input, refRate) };
    }
    autoDT = dtReal > 0 ? (autoDT / dtReal) * STEP_REAL_SECONDS : 0;
    dtReal = STEP_REAL_SECONDS;
  }
  if (!(dtReal > 0)) return { dT: 0, limited: false, referenceSecondsPerRealSecond: rateOf(state, input, refRate) };

  let dT: number;
  if (state.mode === 'auto') {
    dT = Math.max(0, autoDT);
  } else {
    const dTauRef = (10 ** state.log10Rate * dtReal) / input.timeUnitSeconds;
    dT = refRate > 0 ? dTauRef / refRate : Infinity;
  }
  let limited = false;
  if (!(dT <= maxDT)) {
    dT = maxDT;
    limited = true;
  }
  return { dT, limited, referenceSecondsPerRealSecond: rateOf(state, input, refRate) };
}

function rateOf(state: TimeControlState, input: FrameAdvanceInput, refRate: number): number {
  if (state.mode === 'manual') return 10 ** state.log10Rate;
  return input.dtReal > 0 ? (input.autoDT / input.dtReal) * refRate * input.timeUnitSeconds : 0;
}

export interface SnapshotEntry<T> {
  id: number;
  /** i18n キー（例 'time.snapshot.horizon'） */
  labelKey: string;
  /** 保存時の座標時 */
  simTime: number;
  data: T;
}

/** 巻き戻し用のスナップショット（固定容量のリングバッファ、古いものから捨てる） */
export class SnapshotRing<T> {
  private entries: SnapshotEntry<T>[] = [];
  private nextId = 1;

  constructor(readonly capacity = 12) {}

  push(labelKey: string, simTime: number, data: T): number {
    const id = this.nextId++;
    this.entries.push({ id, labelKey, simTime, data: structuredClone(data) });
    while (this.entries.length > this.capacity) this.entries.shift();
    return id;
  }

  /** 深いコピーを返す（取り出した値を変更しても保存は変わらない） */
  get(id: number): SnapshotEntry<T> | undefined {
    const e = this.entries.find((x) => x.id === id);
    return e ? { ...e, data: structuredClone(e.data) } : undefined;
  }

  /** id のスナップショットを捨てる（無ければ何もしない） */
  remove(id: number): void {
    this.entries = this.entries.filter((e) => e.id !== id);
  }

  /** 最新のスナップショットの id（空なら null） */
  latestId(): number | null {
    return this.entries.length > 0 ? this.entries[this.entries.length - 1].id : null;
  }

  list(): { id: number; labelKey: string; simTime: number }[] {
    return this.entries.map(({ id, labelKey, simTime }) => ({ id, labelKey, simTime }));
  }

  clear(): void {
    this.entries = [];
  }
}

// ── 再生だけの実験（ADR 0019）────────────────────────────────
//   comet・nbody・supernova・stellar・wormhole（タイムマシン）は場面ごとに独自の時間の進め方（自動の時間スケール・倍率）を持つ。
//   下の帯では再生／一時停止・コマ送り・最初から、だけを共通にし、速さのつまみ（自動／手動）は出さない。

/** 再生だけの実験が帯の操作から行うこと */
export type PlaybackIntent = 'play' | 'pause' | 'step' | 'replay';

/**
 * 帯の操作を、再生だけの実験の操作に読み替える。
 *   paused  ：いま止まって見えるか（終わりまで進んだときも true）
 *   finished：終わりまで進んだか（このときの再生は最初から）
 */
export function playbackIntent(action: TimeAction, paused: boolean, finished: boolean): PlaybackIntent | null {
  switch (action.kind) {
    case 'toggle':
      if (!paused) return 'pause';
      return finished ? 'replay' : 'play';
    case 'play':
      if (!paused) return null;
      return finished ? 'replay' : 'play';
    case 'pause':
      return paused ? null : 'pause';
    case 'step':
      return paused && !finished ? 'step' : null;
    case 'replay':
      return 'replay';
    default:
      return null;
  }
}

/** このフレームに再生を進める実時間 [s]：再生中は dt、止まっていればコマ送りのときだけ STEP_REAL_SECONDS */
export function playbackDt(playing: boolean, stepRequested: boolean, dt: number): number {
  if (playing) return dt;
  return stepRequested ? STEP_REAL_SECONDS : 0;
}

/** 再生だけの実験の帯の状態（速さのつまみ・基準の時計・巻き戻しなし） */
export function playbackTimeTelemetry(paused: boolean): TimeTelemetry {
  return {
    paused,
    mode: 'auto',
    log10Rate: 0,
    reference: 'distant',
    references: ['distant'],
    referenceSecondsPerRealSecond: 0,
    limited: false,
    referenceClockRate: 1,
    cameraClockKey: 'time.references.distant',
    rewind: false,
    snapshots: [],
    rewound: false,
    rateControl: false,
    replay: true,
  };
}
