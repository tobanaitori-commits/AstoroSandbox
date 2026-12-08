import { useCallback, useEffect, useRef, useState } from 'react';
import { CoreEngine, WebGL2UnavailableError } from './core/engine';
import type { ExperimentModule, PresetConfig } from './core/types';
import { I18nProvider, useI18n } from './i18n';
import { Hud, type ExperimentId } from './ui/Hud';

type InitError = { kind: 'webgl2' } | { kind: 'runtime'; message: string };

/** 実験モジュールの登録（Vite の動的 import でコード分割・遅延読み込み, SPEC §6） */
const EXPERIMENTS: Record<ExperimentId, { factory: () => Promise<ExperimentModule>; preset: PresetConfig }> = {
  'bh-showcase': {
    factory: () => import('./experiments/bh-showcase').then((m) => m.default()),
    // 看板シーン 1 の基準プリセット（SPEC v3.1 §1.3：10⁸ M☉）
    preset: { view: 'overview', mass: 'supermassive', band: 'visible', toneMapping: 'cinematic' },
  },
  'phase0-spike': {
    factory: () => import('./experiments/phase0-spike').then((m) => m.default()),
    preset: { mode: 'B' },
  },
};

const INITIAL_EXPERIMENT: ExperimentId = 'bh-showcase';

function Laboratory() {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<CoreEngine | null>(null);
  const [experimentId, setExperimentId] = useState<ExperimentId>(INITIAL_EXPERIMENT);
  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<InitError | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let eng: CoreEngine;
    try {
      eng = new CoreEngine(canvas);
    } catch (e) {
      setInitError(
        e instanceof WebGL2UnavailableError ? { kind: 'webgl2' } : { kind: 'runtime', message: String(e) },
      );
      return;
    }
    let cancelled = false;
    setEngine(eng);
    eng.start();
    const entry = EXPERIMENTS[INITIAL_EXPERIMENT];
    eng
      .loadExperiment(entry.factory, entry.preset)
      .then(() => {
        if (!cancelled) setLoading(false);
      })
      .catch((e: unknown) => {
        if (!cancelled) setInitError({ kind: 'runtime', message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
      eng.dispose();
      setEngine(null);
    };
  }, []);

  const selectExperiment = useCallback(
    (id: ExperimentId) => {
      if (!engine || id === experimentId) return;
      setExperimentId(id);
      setLoading(true);
      const entry = EXPERIMENTS[id];
      engine
        .loadExperiment(entry.factory, entry.preset)
        .then(() => setLoading(false))
        .catch((e: unknown) => setInitError({ kind: 'runtime', message: e instanceof Error ? e.message : String(e) }));
    },
    [engine, experimentId],
  );

  return (
    <div className="relative h-full w-full overflow-hidden bg-black font-mono-num">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full touch-none" />
      <Hud engine={engine} experimentId={experimentId} onSelectExperiment={selectExperiment} />
      {(loading || initError) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded border border-slate-700 bg-slate-950/90 px-4 py-3 text-sm text-slate-200">
            {initError === null
              ? t('app.loading')
              : initError.kind === 'webgl2'
                ? t('app.webgl2Unavailable')
                : t('app.runtimeError', { message: initError.message })}
          </div>
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <Laboratory />
    </I18nProvider>
  );
}
