import { useSyncExternalStore } from 'react';
import { initialEngineTelemetry } from '../core/engine';
import { TelemetryStore } from '../core/telemetryStore';
import type { EngineTelemetry } from '../core/types';

const idleStore = new TelemetryStore<EngineTelemetry>(initialEngineTelemetry());

/**
 * Telemetry Store を React から購読する（SPEC §5.4）。
 * 通知は TelemetryStore 側で 80ms（≒12.5Hz）に間引かれるため、HUD の再レンダリングもそのレートに律速される。
 */
export function useTelemetry(store: TelemetryStore<EngineTelemetry> | null): EngineTelemetry {
  const s = store ?? idleStore;
  return useSyncExternalStore(s.subscribe, s.getSnapshot, s.getSnapshot);
}
