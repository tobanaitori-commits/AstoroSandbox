import { formatLoadPercent, type LoadProgress } from '../core/loadProgress';
import type { TranslateFn } from '../i18n';

/**
 * 実験モジュールの読み込み中に表示する進捗カード。
 * パーセント表示・工程ラベル・進捗バーとシマーアニメーションで進行を伝える。
 */
export function LoadingOverlay({ progress, t }: { progress: LoadProgress; t: TranslateFn }) {
  const percent = formatLoadPercent(progress.progress);
  return (
    <div
      role="status"
      aria-live="polite"
      className="w-80 max-w-[calc(100vw-2rem)] rounded-md border border-slate-700/80 bg-slate-950/90 px-5 py-4 shadow-xl backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-slate-200">{t('app.loading')}</span>
        <span className="font-mono-num text-xs text-cyan-300">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={t('app.loading')}
        className="relative mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-800"
      >
        <div
          className="h-full rounded-full bg-cyan-400"
          style={{ width: `${percent}%` }}
        />
        {percent < 100 && <div className="loading-bar-shimmer pointer-events-none absolute inset-0" aria-hidden="true" />}
      </div>
      <p className="mt-2 text-xs text-slate-400">{t(progress.detailKey)}</p>
    </div>
  );
}
