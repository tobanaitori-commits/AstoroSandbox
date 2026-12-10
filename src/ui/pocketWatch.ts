/**
 * 懐中時計の針の角度（ADR 0026 §2）。レイトレーサーのビーコン（bhPhase1Raytracer.ts の probeDial）と同じ規則：
 * 目盛 1 つ = tick（固有時間）。秒針は 60 tick で 1 周、分針は 3600 tick、時針は 43200 tick（12 時間）で 1 周。
 * 角度は 12 時の向きから時計回り [deg]。tau と tick は同じ単位なら何でもよい。
 */
export interface WatchHands {
  hour: number;
  minute: number;
  second: number;
}

const frac = (x: number): number => x - Math.floor(x);

export function watchHandAngles(tau: number, tick: number): WatchHands {
  if (!Number.isFinite(tau) || !(tick > 0)) return { hour: 0, minute: 0, second: 0 };
  const s = tau / tick;
  return { hour: 360 * frac(s / 43200), minute: 360 * frac(s / 3600), second: 360 * frac(s / 60) };
}
