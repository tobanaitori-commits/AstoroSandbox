/**
 * comet-showcase の再生時計（TimeController の 2 段構成, SPEC §5.2）。three.js 非依存。
 * 入力の dt（実時間、撮影中は 1/fps）だけから決まるので、撮影で再現できる。
 */
import { TimeController } from '../../core/timeController';
import {
  SL9,
  recommendedImpactTimeScale,
  sampleEntry,
  type EntryTrajectory,
  type Sl9Act,
} from '../../physics/cometImpact';
import type { CometViewId } from './params';

export const SL9_PASSAGE_START_S = -4 * 3600;
export const SL9_PASSAGE_END_S = 5 * 3600;
export const SL9_IMPACT_START_S = -3 * 3600;
export const SL9_IMPACT_END_S = SL9.impactSpanS + 6 * 3600;
/** 突入の再生を始める高度 [km] */
export const CH_START_ALTITUDE_KM = 300;
/** 軌跡の終端のあと残煙を見せる時間 [s] */
export const CH_AFTERGLOW_S = 40;
/** 彗星の 2 視点の時間倍率（地球の自転と雲の流れ）[ILLUSTRATIVE] */
export const COMET_TIME_SCALE = 600;

const SUBSTEP_S = 1 / 60;

export interface Scenario {
  view: CometViewId;
  clock: TimeController;
  act: Sl9Act;
  /** 直近に使った時間倍率 */
  timeScale: number;
}

export interface ScenarioOptions {
  /** 自動の時間倍率。false なら実時間（1 倍） */
  auto: boolean;
  sl9Broken: boolean;
  trajectory: EntryTrajectory;
}

function startTime(view: CometViewId, traj: EntryTrajectory): number {
  if (view === 'sl9') return SL9_PASSAGE_START_S;
  if (view !== 'chelyabinsk') return 0;
  const s = traj.samples[0];
  return -(CH_START_ALTITUDE_KM - s.altitudeKm) / (s.speedKmS * Math.sin((s.angleDeg * Math.PI) / 180));
}

export function initialScenario(view: CometViewId, trajectory: EntryTrajectory): Scenario {
  const clock = new TimeController();
  clock.setTime(0, startTime(view, trajectory));
  return { view, clock, act: 'passage', timeScale: view === 'sl9' || view === 'chelyabinsk' ? 1 : COMET_TIME_SCALE };
}

export function advanceScenario(s: Scenario, dtSec: number, o: ScenarioOptions): void {
  if (!(dtSec > 0)) return;
  const n = Math.max(1, Math.ceil(dtSec / SUBSTEP_S - 1e-6));
  const h = dtSec / n;
  for (let i = 0; i < n; i++) {
    const t = s.clock.totalSeconds;
    let end = Infinity;
    if (s.view === 'chelyabinsk') {
      s.timeScale = o.auto
        ? recommendedImpactTimeScale('chelyabinsk', { altitudeKm: sampleEntry(o.trajectory, t).altitudeKm })
        : 1;
      end = o.trajectory.samples[o.trajectory.samples.length - 1].t + CH_AFTERGLOW_S;
    } else if (s.view === 'sl9') {
      s.timeScale = o.auto ? recommendedImpactTimeScale('sl9', { act: s.act, timeSec: t }) : 1;
      end = s.act === 'passage' ? SL9_PASSAGE_END_S : SL9_IMPACT_END_S;
    } else {
      s.timeScale = COMET_TIME_SCALE;
    }
    s.clock.timeScale = s.timeScale;
    s.clock.advanceRealtime(h);
    if (s.clock.totalSeconds >= end) {
      if (s.view === 'sl9' && s.act === 'passage' && o.sl9Broken) {
        s.act = 'impact';
        s.clock.setTime(0, SL9_IMPACT_START_S);
      } else {
        s.clock.setTime(0, end);
      }
    }
  }
}
