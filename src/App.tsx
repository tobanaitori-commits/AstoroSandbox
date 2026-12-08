import { useEffect, useRef, useState } from 'react';
import { CoreEngine, WebGL2UnavailableError } from './core/engine';
import { I18nProvider, useI18n } from './i18n';
import { Hud } from './ui/Hud';

type InitError = { kind: 'webgl2' } | { kind: 'runtime'; message: string };

function Laboratory() {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<CoreEngine | null>(null);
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
    // 実験モジュールは動的 import で遅延読み込み（SPEC §6）
    eng
      .loadExperiment(() => import('./experiments/phase0-spike').then((m) => m.default()), { mode: 'B' })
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

  return (
    <div className="relative h-full w-full overflow-hidden bg-black font-mono-num">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full touch-none" />
      <Hud engine={engine} />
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
