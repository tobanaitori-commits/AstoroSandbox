/**
 * supernova-lab の再生シナリオ（three.js 非依存・決定的）。
 * advance(dt) の dt は画面（映像）の秒。同じ dt の列なら同じ状態になる（撮影モードの再現性）。
 * 時刻の原点は src/physics/supernova.ts の冒頭を参照。単位は秒。
 */
import { TimeController } from '../../core/timeController';
import {
  SHOCK_BREAKOUT_S,
  SUPERNOVA_PHASES,
  recommendedSupernovaTimeScale,
  supernovaPhaseIndex,
  type SupernovaViewId,
} from '../../physics/supernova';
import { SUPERNOVA_STAGES, TIME_LIMITS } from './params';

/** 閃光が起きる時刻 [s]（衝撃波の突破・熱核暴走・直接の閃光の到達） */
export const EVENT_TIME_S: Record<SupernovaViewId, number> = {
  sn1987a: SHOCK_BREAKOUT_S,
  type_ia: 0,
  light_echo: 0,
};

/** 閃光より後へジャンプしたときの「閃光からの画面秒」（閃光を再生しない） */
const EVENT_LONG_AGO_S = 60;

export class SupernovaSim {
  autoTimeScale = true;
  manualScale = 1;
  /** 閃光が起きてからの画面の秒（起きる前は −1） */
  eventAgeS = -1;
  private readonly time = new TimeController();

  constructor(readonly view: SupernovaViewId) {
    this.time.setTime(0, TIME_LIMITS[view].start);
  }

  get timeSec(): number {
    return this.time.totalSeconds;
  }

  get finished(): boolean {
    return this.timeSec >= TIME_LIMITS[this.view].end;
  }

  get timeScale(): number {
    return this.autoTimeScale ? recommendedSupernovaTimeScale(this.view, this.timeSec) : this.manualScale;
  }

  get phaseId(): string {
    return SUPERNOVA_PHASES[this.view][supernovaPhaseIndex(this.view, this.timeSec)].id;
  }

  advance(dt: number): void {
    if (!(dt > 0)) return;
    const event = EVENT_TIME_S[this.view];
    const end = TIME_LIMITS[this.view].end;
    const phases = SUPERNOVA_PHASES[this.view];
    let rest = dt;
    // 段階の境目・閃光・終了をまたぐときは区切って進める（13 秒のバーストを飛び越さない）
    while (rest > 1e-12) {
      const t = this.timeSec;
      const scale = this.timeScale;
      let next = t < event ? event : end;
      if (this.autoTimeScale) next = Math.min(next, phases[supernovaPhaseIndex(this.view, t) + 1]?.start ?? end);
      const toNext = (next - t) / scale;
      const step = t >= end ? rest : Math.min(rest, toNext);
      if (t < end) {
        if (step === toNext) this.time.setTime(0, next);
        else {
          this.time.timeScale = scale;
          this.time.advanceRealtime(step);
        }
      }
      if (this.eventAgeS >= 0) this.eventAgeS += step;
      else if (this.timeSec >= event) this.eventAgeS = 0;
      rest -= step;
    }
  }

  /** 段階へ移動する。未知の段階なら false */
  jump(stageId: string): boolean {
    const stage = SUPERNOVA_STAGES[this.view].find((s) => s.id === stageId);
    if (!stage) return false;
    this.time.setTime(0, stage.timeSec);
    const event = EVENT_TIME_S[this.view];
    this.eventAgeS = stage.timeSec < event ? -1 : stage.timeSec === event ? 0 : EVENT_LONG_AGO_S;
    return true;
  }
}
