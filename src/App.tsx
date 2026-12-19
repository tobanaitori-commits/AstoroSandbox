import { useCallback, useEffect, useRef, useState } from 'react';
import { CaptureController } from './core/captureController';
import { CoreEngine, WebGL2UnavailableError } from './core/engine';
import type { LoadProgress } from './core/loadProgress';
import { decodePermalink, launchSearch, permalinkToPresetConfig } from './core/permalink';
import type { ExperimentModule, PresetConfig } from './core/types';
import { DEFAULT_COMET_PRESET_ID, cometPresetById, cometPresetToConfig } from './experiments/comet-showcase/params';
import { DEFAULT_COMPACT_PRESET_ID, compactPresetById, compactPresetToConfig } from './experiments/compact-objects/params';
import { DEFAULT_KERR_PRESET_ID, kerrPresetById, kerrPresetToConfig } from './experiments/kerr-bh/params';
import { DEFAULT_NBODY_PRESET_ID, nbodyPresetById, nbodyPresetToConfig } from './experiments/nbody-lab/params';
import { DEFAULT_SUN_PRESET_ID, sunPresetById, sunPresetToConfig } from './experiments/sun-showcase/params';
import { DEFAULT_STELLAR_PRESET_ID, stellarPresetById, stellarPresetToConfig } from './experiments/stellar-evolution/params';
import { DEFAULT_SUPERNOVA_PRESET_ID, supernovaPresetById, supernovaPresetToConfig } from './experiments/supernova-lab/params';
import { DEFAULT_WORMHOLE_PRESET_ID, wormholePresetById, wormholePresetToConfig } from './experiments/wormhole-lab/params';
import { I18nProvider, useI18n } from './i18n';
import { Hud, type ExperimentId } from './ui/Hud';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { UiPrefsProvider } from './ui/uiPrefs';

type InitError = { kind: 'webgl2' } | { kind: 'runtime'; message: string };

const INITIAL_LOAD_PROGRESS: LoadProgress = {
  phase: 'module',
  progress: 0.06,
  detailKey: 'app.loadingStages.module',
};

/** 実験モジュールの登録（Vite の動的 import でコード分割・遅延読み込み, SPEC §6） */
const EXPERIMENTS: Record<ExperimentId, { factory: () => Promise<ExperimentModule>; preset: PresetConfig }> = {
  'bh-showcase': {
    factory: () => import('./experiments/bh-showcase').then((m) => m.default()),
    // 看板シーン 1 の基準プリセット（SPEC v3.1 §1.3：10⁸ M☉）
    preset: { view: 'overview', mass: 'supermassive', band: 'visible', toneMapping: 'cinematic' },
  },
  'kerr-bh': {
    factory: () => import('./experiments/kerr-bh').then((m) => m.default()),
    preset: kerrPresetToConfig(kerrPresetById(DEFAULT_KERR_PRESET_ID)!),
  },
  'sun-showcase': {
    factory: () => import('./experiments/sun-showcase').then((m) => m.default()),
    preset: sunPresetToConfig(sunPresetById(DEFAULT_SUN_PRESET_ID)!),
  },
  'compact-objects': {
    factory: () => import('./experiments/compact-objects').then((m) => m.default()),
    preset: compactPresetToConfig(compactPresetById(DEFAULT_COMPACT_PRESET_ID)!),
  },
  'comet-showcase': {
    factory: () => import('./experiments/comet-showcase').then((m) => m.default()),
    preset: cometPresetToConfig(cometPresetById(DEFAULT_COMET_PRESET_ID)!),
  },
  'nbody-lab': {
    factory: () => import('./experiments/nbody-lab').then((m) => m.default()),
    preset: nbodyPresetToConfig(nbodyPresetById(DEFAULT_NBODY_PRESET_ID)!),
  },
  'supernova-lab': {
    factory: () => import('./experiments/supernova-lab').then((m) => m.default()),
    preset: supernovaPresetToConfig(supernovaPresetById(DEFAULT_SUPERNOVA_PRESET_ID)!),
  },
  'stellar-evolution': {
    factory: () => import('./experiments/stellar-evolution').then((m) => m.default()),
    preset: stellarPresetToConfig(stellarPresetById(DEFAULT_STELLAR_PRESET_ID)!),
  },
  'wormhole-lab': {
    factory: () => import('./experiments/wormhole-lab').then((m) => m.default()),
    preset: wormholePresetToConfig(wormholePresetById(DEFAULT_WORMHOLE_PRESET_ID)!),
  },
  sandbox: {
    factory: () => import('./experiments/sandbox').then((m) => m.default()),
    // 開いたときは今の日時の太陽系（ユーザーの要望 2026-12-12）。URL の preset を省いたときの既定（DEFAULT_SANDBOX_PRESET_ID）は共有 URL の互換のため変えない
    preset: { preset: 'solar-system' },
  },
  'phase0-spike': {
    factory: () => import('./experiments/phase0-spike').then((m) => m.default()),
    preset: { mode: 'B' },
  },
};

/**
 * 起動時の実験とプリセット。URL パーマリンク（?exp=…&preset=…&view=…, SPEC §2 / Milestone 1B）があればそれを使い、
 * 無ければサンドボックスの今の日時の太陽系（ユーザーの要望 2026-12-12。前は 1A の bh-showcase の俯瞰）。不正なパラメータは decodePermalink が安全に捨てる。
 */
function initialLaunch(): { id: ExperimentId; preset: PresetConfig } {
  const search = typeof window !== 'undefined' ? launchSearch(window.location.search, window.location.hash) : '';
  if (!search || search === '?') return { id: 'sandbox', preset: EXPERIMENTS.sandbox.preset };
  const s = decodePermalink(search);
  return { id: s.exp, preset: permalinkToPresetConfig(s) ?? EXPERIMENTS[s.exp].preset };
}

const INITIAL = initialLaunch();

function Laboratory() {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<CoreEngine | null>(null);
  const [experimentId, setExperimentId] = useState<ExperimentId>(INITIAL.id);
  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<LoadProgress>(INITIAL_LOAD_PROGRESS);
  const [initError, setInitError] = useState<InitError | null>(null);
  const loadReqRef = useRef(0);
  // 撮影モード（Milestone 1C）：エンジンと同じ寿命のコントローラ（React の外の状態）
  const [capture, setCapture] = useState<CaptureController | null>(null);
  useEffect(() => {
    if (!engine) return;
    const c = new CaptureController(engine);
    setCapture(c);
    return () => {
      c.dispose();
      setCapture(null);
    };
  }, [engine]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let eng: CoreEngine;
    try {
      eng = new CoreEngine(canvas);
    } catch (e) {
      setInitError(e instanceof WebGL2UnavailableError ? { kind: 'webgl2' } : { kind: 'runtime', message: String(e) });
      return;
    }
    let cancelled = false;
    const reqId = ++loadReqRef.current;
    setEngine(eng);
    eng.start();
    const entry = EXPERIMENTS[INITIAL.id];
    eng
      .loadExperiment(entry.factory, INITIAL.preset, (p) => {
        if (!cancelled && reqId === loadReqRef.current) setLoadProgress(p);
      })
      .then(() => {
        if (!cancelled && reqId === loadReqRef.current) setLoading(false);
      })
      .catch((e: unknown) => {
        if (!cancelled && reqId === loadReqRef.current) {
          setLoading(false);
          setInitError({ kind: 'runtime', message: e instanceof Error ? e.message : String(e) });
        }
      });
    return () => {
      cancelled = true;
      eng.dispose();
      setEngine(null);
    };
  }, []);

  // preset：開くときのプリセット（ギャラリーでほかの実験からサンドボックスのプリセットを選んだとき、ADR 0057 §11）
  const selectExperiment = useCallback(
    (id: ExperimentId, preset?: PresetConfig) => {
      if (!engine || id === experimentId) return;
      const reqId = ++loadReqRef.current;
      setExperimentId(id);
      setInitError(null);
      setLoadProgress(INITIAL_LOAD_PROGRESS);
      setLoading(true);
      const entry = EXPERIMENTS[id];
      engine
        .loadExperiment(entry.factory, preset ?? entry.preset, (p) => {
          if (reqId === loadReqRef.current) setLoadProgress(p);
        })
        .then(() => {
          if (reqId === loadReqRef.current) setLoading(false);
        })
        .catch((e: unknown) => {
          if (reqId === loadReqRef.current) {
            setLoading(false);
            setInitError({ kind: 'runtime', message: e instanceof Error ? e.message : String(e) });
          }
        });
    },
    [engine, experimentId],
  );

  return (
    <div className="relative h-full w-full overflow-hidden bg-black font-mono-num">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full touch-none" />
      <Hud engine={engine} capture={capture} experimentId={experimentId} onSelectExperiment={selectExperiment} />
      {(loading || initError) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {initError === null ? (
            <LoadingOverlay progress={loadProgress} t={t} />
          ) : (
            <div className="rounded border border-slate-700 bg-slate-950/90 px-4 py-3 text-sm text-slate-200">
              {initError.kind === 'webgl2'
                ? t('app.webgl2Unavailable')
                : t('app.runtimeError', { message: initError.message })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <UiPrefsProvider>
        <Laboratory />
      </UiPrefsProvider>
    </I18nProvider>
  );
}
