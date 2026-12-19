import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RATE_LOG10_RANGE, type TimeAction } from '../core/timeControl';
import type { TimeTelemetry } from '../core/types';
import type { TranslateFn } from '../i18n';
import { formatNumber } from './format';
import { NICE_RATES, RATE_UNITS, nearestNiceRate, rateFromInput, rateToInput, type RateUnit } from './rateUnits';
import { SubHeading, ToggleButton, Note, ActionButton } from './primitives';

/**
 * 共通の時間制御（Phase 6 / 6A、ADR 0013 §1.1）。実験が TelemetryFrame.time を返すときだけ表示する。
 * 画面の下の真ん中の帯（ADR 0015、電磁界シミュレータの再生の帯と同じ置き方）：再生／一時停止・コマ送り・自動／手動・速さのつまみ。
 * 基準の時計と巻き戻しは「▾」で帯の上に開く窓に置く。
 */


/** 秒を読みやすい単位で（ps・ns・μs・ms・s・分・時間・日・年） */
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
    [1e-9, 'time.units.ns'],
    [1e-12, 'time.units.ps'],
  ];
  for (const [size, key] of units) {
    if (a >= size || size === 1e-12) return t(key, { v: formatNumber(sec / size) });
  }
  return t('time.units.s', { v: formatNumber(sec) });
}

/**
 * 手動の速さを数と単位で入れる（ユーザーの要望 2026-12-11「時間の進め方を y/d/m/s 単位で調整したい」）：「1 秒で [値] [単位]」。
 * つまみと同じ範囲（RATE_LOG10_RANGE）に収める。入れている途中はつまみの値で上書きしない
 */
function RateInput({ sec, t, onRate }: { sec: number; t: TranslateFn; onRate: (sec: number) => void }) {
  const cur = rateToInput(sec);
  const [edit, setEdit] = useState<{ value: string; unit: RateUnit } | null>(null);
  const value = edit?.value ?? String(cur.value);
  const unit = edit?.unit ?? cur.unit;
  const commit = (v: string, u: RateUnit) => {
    const r = rateFromInput(Number(v), u);
    if (r !== null) onRate(Math.min(10 ** RATE_LOG10_RANGE.max, Math.max(10 ** RATE_LOG10_RANGE.min, r)));
  };
  const cls = 'rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-[11px] text-slate-100 focus:border-sky-400 focus:outline-none';
  return (
    <span className="flex items-center gap-1 whitespace-nowrap text-[11px] text-slate-400">
      {t('time.rateInputPrefix')}
      <input
        type="number"
        min={0}
        step={sec >= 1 ? 1 : 'any'}
        aria-label={t('time.rateInput')}
        className={`${cls} w-16`}
        value={value}
        onChange={(e) => setEdit({ value: e.target.value, unit })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit(value, unit);
            setEdit(null);
          }
        }}
        onBlur={() => {
          if (edit) commit(value, unit);
          setEdit(null);
        }}
      />
      <select
        aria-label={t('time.rateUnit')}
        className={cls}
        value={unit}
        onChange={(e) => {
          const u = e.target.value as RateUnit;
          commit(value, u);
          setEdit(null);
        }}
      >
        {RATE_UNITS.map((u) => (
          <option key={u.key} value={u.key}>
            {t(`time.unitName.${u.key}`)}
          </option>
        ))}
      </select>
    </span>
  );
}

const DOCK_BUTTON =
  'flex h-7 min-w-7 items-center justify-center rounded border px-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40';
const dockButtonClass = (active: boolean) =>
  `${DOCK_BUTTON} ${
    active
      ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100'
      : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100'
  }`;

export function TransportDock({
  time,
  t,
  dispatch,
  leading,
}: {
  time: TimeTelemetry;
  t: TranslateFn;
  dispatch: (action: TimeAction) => void;
  /** 帯の左端に置く実験ごとの部品（サンドボックスの日時、ADR 0055） */
  leading?: ReactNode;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const rateBox = useRef<HTMLDivElement>(null);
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

  // 進み方のスライダー窓は、外をクリックするか Esc で閉じる
  useEffect(() => {
    if (!rateOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rateBox.current && !rateBox.current.contains(e.target as Node)) setRateOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRateOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [rateOpen]);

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
          <Note>{t('time.simultaneityNote')}</Note>
          {time.rewind && (
            <>
              <SubHeading>{t('time.rewind')}</SubHeading>
              <div className="flex flex-wrap gap-1">
                <ActionButton onClick={() => dispatch({ kind: 'snapshot' })}>
                  {t('time.saveSnapshot')}
                </ActionButton>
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
              <Note>{t('time.rewindNote')}</Note>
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
        {leading && (
          <>
            {leading}
            <span className="mx-0.5 h-5 w-px bg-slate-700" aria-hidden />
          </>
        )}
        {time.reverse !== undefined ? (
          // 戻る・進むを左右対称に（ユーザーの指摘 2026-12-11）：1 コマ戻る・逆再生・一時停止・再生・1 コマ進む
          <>
            <button
              type="button"
              className={dockButtonClass(false)}
              disabled={!time.paused}
              onClick={() => {
                dispatch({ kind: 'direction', reverse: true });
                dispatch({ kind: 'step' });
              }}
              title={t('time.stepBack')}
              aria-label={t('time.stepBack')}
            >
              ❘◀
            </button>
            <button
              type="button"
              className={dockButtonClass(!time.paused && time.reverse)}
              onClick={() => {
                dispatch({ kind: 'direction', reverse: true });
                dispatch({ kind: 'play' });
              }}
              title={t('time.reverse')}
              aria-label={t('time.reverse')}
              aria-pressed={!time.paused && time.reverse}
            >
              ◀
            </button>
            <button
              type="button"
              className={dockButtonClass(time.paused)}
              onClick={() => dispatch({ kind: 'pause' })}
              title={`${t('hud.pause')} (Space)`}
              aria-label={t('hud.pause')}
              aria-pressed={time.paused}
            >
              ❚❚
            </button>
            <button
              type="button"
              className={dockButtonClass(!time.paused && !time.reverse)}
              onClick={() => {
                dispatch({ kind: 'direction', reverse: false });
                dispatch({ kind: 'play' });
              }}
              title={`${t('hud.play')} (Space)`}
              aria-label={t('hud.play')}
              aria-pressed={!time.paused && !time.reverse}
            >
              ▶
            </button>
            <button
              type="button"
              className={dockButtonClass(false)}
              disabled={!time.paused}
              onClick={() => {
                dispatch({ kind: 'direction', reverse: false });
                dispatch({ kind: 'step' });
              }}
              title={`${t('time.step')} (→)`}
              aria-label={t('time.step')}
            >
              ▶❘
            </button>
          </>
        ) : (
          <>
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
          </>
        )}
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
            <div
              ref={rateBox}
              className="relative flex items-center"
              onFocus={() => setRateOpen(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRateOpen(false);
              }}
            >
              {rateOpen && (
                <div
                  tabIndex={-1}
                  className="absolute bottom-full left-1/2 mb-2 w-56 max-w-[90vw] -translate-x-1/2 rounded-md border border-slate-700/70 bg-slate-950/95 px-3 py-2 text-slate-200 shadow-lg backdrop-blur-sm focus:outline-none"
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{t('time.speed')}</span>
                    <span className="font-mono-num text-slate-200">
                      {t('time.ratePerSecond', {
                        v: formatDuration(drag !== null || manual ? 10 ** shown : time.referenceSecondsPerRealSecond, t),
                      })}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={NICE_RATES.length - 1}
                    step={1}
                    value={nearestNiceRate(10 ** shown)}
                    aria-label={t('time.rateLabel')}
                    title={t('time.rateLabel')}
                    className="w-full accent-cyan-400"
                    onChange={(e) => {
                      // きりのよい値だけ（ユーザーの指摘 2026-12-12）
                      const v = Math.log10(NICE_RATES[Number(e.target.value)]);
                      setDrag(v);
                      dispatch({ kind: 'rate', log10Rate: v });
                    }}
                    onPointerUp={() => setDrag(null)}
                    onKeyUp={() => setDrag(null)}
                    onBlur={() => setDrag(null)}
                  />
                </div>
              )}
              {manual ? (
                <RateInput sec={10 ** shown} t={t} onRate={(sec) => dispatch({ kind: 'rate', log10Rate: Math.log10(sec) })} />
              ) : (
                <button
                  type="button"
                  aria-expanded={rateOpen}
                  title={t('time.rateLabel')}
                  onClick={() => setRateOpen(true)}
                  className="flex h-7 items-center whitespace-nowrap rounded border border-slate-700/80 bg-slate-900/70 px-2 font-mono-num text-[11px] text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100 focus:border-sky-400 focus:outline-none"
                >
                  {t('time.ratePerSecond', { v: formatDuration(time.referenceSecondsPerRealSecond, t) })}
                </button>
              )}
            </div>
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
