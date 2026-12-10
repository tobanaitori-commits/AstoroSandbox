import { useEffect, useRef, useState } from 'react';
import { RATE_LOG10_RANGE, type TimeAction } from '../core/timeControl';
import type { TimeTelemetry } from '../core/types';
import type { TranslateFn } from '../i18n';
import { formatNumber } from './format';
import { SubHeading, ToggleButton } from './primitives';

/**
 * 共通の時間制御（Phase 6 / 6A、ADR 0013 §1.1）。実験が TelemetryFrame.time を返すときだけ表示する。
 * 画面の下の真ん中の帯（ADR 0015、電磁界シミュレータの再生の帯と同じ置き方）：再生／一時停止・コマ送り・自動／手動・速さのつまみ。
 * 基準の時計と巻き戻しは「▾」で帯の上に開く窓に置く。
 */

const SLIDER_STEP = 0.1;

/** 秒を読みやすい単位で（ms・s・分・時間・日・年） */
export function formatDuration(sec: number, t: TranslateFn): string {
  if (!Number.isFinite(sec)) return '—';
  const a = Math.abs(sec);
  if (a === 0) return t('time.units.s', { v: formatNumber(0) });
  const units: [number, string][] = [
    [365.25 * 86400, 'time.units.yr'],
    [86400, 'time.units.d'],
    [3600, 'time.units.h'],
    [60, 'time.units.min'],
    [1, 'time.units.s'],
    [1e-3, 'time.units.ms'],
    [1e-6, 'time.units.us'],
  ];
  for (const [size, key] of units) {
    if (a >= size || size === 1e-6) return t(key, { v: formatNumber(sec / size) });
  }
  return t('time.units.s', { v: formatNumber(sec) });
}

const DOCK_BUTTON =
  'flex h-7 min-w-7 items-center justify-center rounded border px-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40';
const dockButtonClass = (active: boolean) =>
  `${DOCK_BUTTON} ${
    active
      ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100'
      : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100'
  }`;

export function TransportDock({ time, t, dispatch }: { time: TimeTelemetry; t: TranslateFn; dispatch: (action: TimeAction) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shown = drag ?? time.log10Rate;
  const manual = time.mode === 'manual';
  // 再生だけの実験（ADR 0019）は速さのつまみ・基準の時計・巻き戻しの窓を出さない
  const rateControl = time.rateControl !== false;

  // 詳細の窓は、外をクリックするか Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="pointer-events-auto relative flex flex-col items-center gap-1">
      {open && rateControl && (
        <div
          role="dialog"
          aria-label={t('time.details')}
          className="absolute bottom-full mb-2 w-[22rem] max-w-[90vw] rounded-md border border-slate-700/70 bg-slate-950/95 p-3 text-slate-200 shadow-lg backdrop-blur-sm"
        >
          <p className="text-[11px] leading-snug text-slate-400">{t(manual ? 'time.manualNote' : 'time.autoNote')}</p>
          <SubHeading>{t('time.reference')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {time.references.map((r) => (
              <ToggleButton key={r} active={time.reference === r} onClick={() => dispatch({ kind: 'reference', reference: r })}>
                {t(`time.references.${r}`)}
              </ToggleButton>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            {t('time.cameraClock', {
              clock: t(time.cameraClockKey),
              rate: formatNumber(time.referenceClockRate),
            })}
          </p>
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('time.simultaneityNote')}</p>
          {time.rewind && (
            <>
              <SubHeading>{t('time.rewind')}</SubHeading>
              <div className="flex flex-wrap gap-1">
                <ToggleButton active={false} onClick={() => dispatch({ kind: 'snapshot' })}>
                  {t('time.saveSnapshot')}
                </ToggleButton>
              </div>
              {time.snapshots.length > 0 && (
                <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">
                  {[...time.snapshots].reverse().map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => dispatch({ kind: 'restore', id: s.id })}
                        className="w-full rounded border border-slate-700 bg-slate-900/70 px-2 py-0.5 text-left text-[11px] text-slate-300 hover:border-slate-500 hover:text-slate-100"
                      >
                        {t(s.labelKey)} <span className="font-mono-num text-slate-500">T = {formatDuration(s.simTimeS, t)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('time.rewindNote')}</p>
            </>
          )}
        </div>
      )}
      {(time.rewound || time.limited) && (
        <p
          role="status"
          className="max-w-[32rem] rounded border border-amber-400/60 bg-amber-950/70 px-2 py-0.5 text-center text-[11px] leading-snug text-amber-200"
        >
          {t(time.rewound ? 'time.rewoundNotice' : 'time.limited')}
        </p>
      )}
      <div
        role="toolbar"
        aria-label={t('time.title')}
        className="flex items-center gap-1.5 rounded-md border border-slate-700/70 bg-slate-950/85 px-2 py-1.5 shadow-lg backdrop-blur-sm"
      >
        {time.reverse !== undefined && (
          <button
            type="button"
            className={dockButtonClass(time.reverse)}
            onClick={() => dispatch({ kind: 'direction', reverse: !time.reverse })}
            title={t(time.reverse ? 'time.forward' : 'time.reverse')}
            aria-label={t(time.reverse ? 'time.forward' : 'time.reverse')}
            aria-pressed={time.reverse}
          >
            ◀◀
          </button>
        )}
        <button
          type="button"
          className={dockButtonClass(!time.paused)}
          onClick={() => dispatch({ kind: 'toggle' })}
          title={`${t(time.paused ? 'hud.play' : 'hud.pause')} (Space)`}
          aria-label={t(time.paused ? 'hud.play' : 'hud.pause')}
        >
          {time.paused ? '▶' : '❚❚'}
        </button>
        <button
          type="button"
          className={dockButtonClass(false)}
          disabled={!time.paused}
          onClick={() => dispatch({ kind: 'step' })}
          title={`${t('time.step')} (→)`}
          aria-label={t('time.step')}
        >
          ▶❘
        </button>
        {time.replay && (
          <button
            type="button"
            className={dockButtonClass(false)}
            onClick={() => dispatch({ kind: 'replay' })}
            title={t('time.replay')}
            aria-label={t('time.replay')}
          >
            ⟲
          </button>
        )}
        {rateControl && (
          <>
            <span className="mx-0.5 h-5 w-px bg-slate-700" aria-hidden />
            <button type="button" className={dockButtonClass(!manual)} onClick={() => dispatch({ kind: 'mode', mode: 'auto' })}>
              {t('time.auto')}
            </button>
            <button type="button" className={dockButtonClass(manual)} onClick={() => dispatch({ kind: 'mode', mode: 'manual' })}>
              {t('time.manual')}
            </button>
            <input
              type="range"
              min={RATE_LOG10_RANGE.min}
              max={RATE_LOG10_RANGE.max}
              step={SLIDER_STEP}
              value={shown}
              aria-label={t('time.rateLabel')}
              title={t('time.rateLabel')}
              className="w-32 accent-cyan-400"
              onChange={(e) => {
                const v = Number(e.target.value);
                setDrag(v);
                dispatch({ kind: 'rate', log10Rate: v });
              }}
              onPointerUp={() => setDrag(null)}
              onKeyUp={() => setDrag(null)}
              onBlur={() => setDrag(null)}
            />
            <span className="whitespace-nowrap text-[11px] text-slate-400">
              {t('time.ratePerSecond', {
                v: formatDuration(manual ? 10 ** shown : time.referenceSecondsPerRealSecond, t),
              })}
            </span>
            <span className="mx-0.5 h-5 w-px bg-slate-700" aria-hidden />
            <button
              type="button"
              className={dockButtonClass(open)}
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              title={t('time.details')}
            >
              {t('time.detailsShort')} ▾
            </button>
          </>
        )}
      </div>
    </div>
  );
}
