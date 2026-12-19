import { useState } from 'react';
import type { EngineTelemetry } from '../core/types';
import type { TranslateFn } from '../i18n';
import { BH_WATCH_RADIUS_PRESETS } from '../world/bodyClock';
import {
  DIAL_SCALE_CHOICES,
  DIAL_SPECS,
  chronographHandAngles,
  extractDualWatchData,
  formatLagPerSecond,
  isDialTooFast,
  pickAutoDialUnit,
  suggestedLog10RateForDial,
  type DialScaleChoice,
  type DialUnit,
} from './dualWatchModel';
import { formatNumber } from './format';
import { clockTimeUncertainty, formatPreciseSeconds, preciseDifference } from './preciseTime';
import { CLASS_ICON, bodyLabel, readSandboxBodies } from './sandboxState';

/**
 * デュアル懐中時計（クロノグラフ）HUD オーバーレイ。
 *
 * 手元の時計（固有時間 τ）と遠方の基準時計（座標時 T または光で見える遠方時刻）を 2 つ並べて表示し、
 * 時間制御の速さに合わせて s・ms・μs・ns の目盛へ自動で切り替える。rAF は持たず TelemetryStore に従う。
 */

interface ZeroOffset {
  key: string;
  coord0: number;
  leftTau0: number;
  leftLag0: number;
  rightTau0: number;
  rightLag0: number;
  seen0: number;
}

const KNOWN_MODES = new Set([
  'hover',
  'orbit',
  'fall',
  'surface',
  'static',
  'dropFromRest',
  'raindrop',
  'circular',
  'zamo',
  'prograde',
  'stand',
  'weak',
  'uncomputed',
  'infinity',
  'bodyBh',
  'bodySurface',
  'bodyProbe',
]);

export type WatchTargetSelection =
  | { kind: 'infinity' }
  | { kind: 'camera' }
  | { kind: 'body'; id: number; radiusRs?: number }
  | { kind: 'clock'; index: number };

function dialRevLabel(unit: DialUnit, t: TranslateFn): string {
  switch (unit) {
    case 'ns':
      return t('pocketWatch.revMetric', { v: '1000 ns' });
    case 'us':
      return t('pocketWatch.revMetric', { v: '1000 μs' });
    case 'ms':
      return t('pocketWatch.revMetric', { v: '1000 ms' });
    case 's':
      return t('pocketWatch.revMetric', { v: '60 s' });
    case 'min':
      return t('pocketWatch.revMetric', { v: '60 min' });
    case 'h':
      return t('pocketWatch.revMetric', { v: '24 h' });
    case 'd':
      return t('pocketWatch.revMetric', { v: '1 yr' });
  }
}

function PreciseReadout({ sec, unc, t }: { sec: number; unc: number; t: TranslateFn }) {
  if (!Number.isFinite(sec)) return <span>—</span>;
  const p = formatPreciseSeconds(sec, unc);
  if (p.belowPrecision) return <span className="text-slate-500">{t('bhShowcase.clocks.precise.below')}</span>;
  return <span className="whitespace-nowrap">{t(`time.units.${p.unit}`, { v: p.text })}</span>;
}

function WatchFaceSvg({
  sec,
  unit,
  bezel,
  face,
  accent,
  sweepColor,
  label,
}: {
  sec: number;
  unit: DialUnit;
  bezel: string;
  face: string;
  accent: string;
  sweepColor: string;
  label: string;
}) {
  const spec = DIAL_SPECS[unit];
  const angles = chronographHandAngles(sec, unit);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const totalTicks = spec.majorCount * spec.minorPerMajor;

  const handLine = (deg: number, len: number, tail: number, w: number, color: string) => {
    const a = rad(deg);
    const sx = Math.sin(a);
    const cy = -Math.cos(a);
    return <line x1={-tail * sx} y1={-tail * cy} x2={len * sx} y2={len * cy} stroke={color} strokeWidth={w} strokeLinecap="round" />;
  };

  return (
    <svg width={112} height={122} viewBox="-56 -64 112 122" role="img" aria-label={label} className="shrink-0 drop-shadow-md">
      {/* 提げ環（ボウ）と竜頭（クラウン） */}
      <circle cx={0} cy={-55} r={6.5} fill="none" stroke={bezel} strokeWidth={2.2} />
      <rect x={-4.5} y={-51.5} width={9} height={5.5} rx={1.5} fill={bezel} stroke="#1e293b" strokeWidth={0.6} />

      {/* 外枠ベゼル・文字盤 */}
      <circle r={46.5} fill={bezel} />
      <circle r={44} fill="none" stroke={accent} strokeWidth={1.1} opacity={0.85} />
      <circle r={42.2} fill={face} stroke="#334155" strokeWidth={0.6} />

      {/* 目盛 */}
      {Array.from({ length: totalTicks }, (_, i) => {
        const major = i % spec.minorPerMajor === 0;
        const a = (i / totalTicks) * 2 * Math.PI;
        const r0 = major ? 35.5 : 38.2;
        const r1 = 40.6;
        return (
          <line
            key={i}
            x1={r0 * Math.sin(a)}
            y1={-r0 * Math.cos(a)}
            x2={r1 * Math.sin(a)}
            y2={-r1 * Math.cos(a)}
            stroke={major ? '#1e293b' : '#64748b'}
            strokeWidth={major ? 1.2 : 0.6}
          />
        );
      })}

      {/* 数字 */}
      {spec.labels.map((txt, i) => {
        const a = (i / spec.majorCount) * 2 * Math.PI;
        const r = 29;
        return (
          <text
            key={i}
            x={r * Math.sin(a)}
            y={-r * Math.cos(a)}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#1e293b"
            fontSize={spec.mode === 'metric' ? 5.6 : 6.4}
            fontWeight="600"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {txt}
          </text>
        );
      })}

      {/* 12 時下の単位表記 */}
      <text
        x={0}
        y={-14}
        textAnchor="middle"
        dominantBaseline="central"
        fill="#475569"
        fontSize={6.2}
        fontWeight="700"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      >
        {unit === 'us' ? 'μs' : unit}
      </text>

      {/* 6 時位置の精密サブダイヤル */}
      <g transform="translate(0, 17)">
        <circle r={12.5} fill="#ffffff" fillOpacity={0.65} stroke="#94a3b8" strokeWidth={0.8} />
        {Array.from({ length: 10 }, (_, i) => {
          const a = (i / 10) * 2 * Math.PI;
          return (
            <line
              key={i}
              x1={9.8 * Math.sin(a)}
              y1={-9.8 * Math.cos(a)}
              x2={11.8 * Math.sin(a)}
              y2={-11.8 * Math.cos(a)}
              stroke="#475569"
              strokeWidth={i % 5 === 0 ? 0.9 : 0.5}
            />
          );
        })}
        <text
          x={0}
          y={5.4}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#64748b"
          fontSize={4.8}
          fontWeight="600"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {spec.fineUnit}
        </text>
        {handLine(angles.fineDeg, 9.5, 2, 0.85, sweepColor)}
        <circle r={1.1} fill="#334155" />
      </g>

      {/* メイン針（時針・補助針・主スイープ針） */}
      {angles.hourDeg !== null && handLine(angles.hourDeg, 18.5, 4, 2.3, '#1e293b')}
      {handLine(angles.coarseDeg, angles.hourDeg !== null ? 28 : 22, 5, angles.hourDeg !== null ? 1.6 : 1.9, '#334155')}
      {handLine(angles.mainDeg, 35, 8, 1.1, sweepColor)}
      <circle r={2.3} fill={bezel} stroke="#1e293b" strokeWidth={0.6} />
    </svg>
  );
}

export function PocketWatchTrigger({ onOpen, t }: { onOpen: () => void; t: TranslateFn }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('pocketWatch.openHint')}
      className="pointer-events-auto flex items-center gap-1.5 rounded-md border border-amber-400/50 bg-slate-950/85 px-2.5 py-1 text-xs text-amber-100 shadow-lg backdrop-blur-sm transition-colors hover:border-amber-300 hover:bg-slate-900"
    >
      <span aria-hidden="true">⌚</span>
      <span>{t('pocketWatch.toggle')}</span>
    </button>
  );
}

function WatchTargetPicker({
  ariaLabel,
  targetKind,
  targetId,
  targetIsBh,
  targetRadiusRs,
  targetMinRs,
  allowInfinity,
  bodies,
  clockOptions,
  t,
  onSelect,
}: {
  ariaLabel: string;
  targetKind: 'infinity' | 'camera' | 'body' | 'clock';
  targetId: number;
  targetIsBh: boolean;
  targetRadiusRs: number;
  targetMinRs: number;
  allowInfinity: boolean;
  bodies: readonly ReturnType<typeof readSandboxBodies>[number][];
  clockOptions: readonly { index: number; kind: string; radius: number }[];
  t: TranslateFn;
  onSelect: (target: WatchTargetSelection) => void;
}) {
  const targetValue =
    targetKind === 'infinity'
      ? 'infinity'
      : targetKind === 'body'
        ? `body:${targetId}`
        : targetKind === 'clock'
          ? `clock:${targetId}`
          : 'camera';
  const bhMinR = Math.max(1.01, targetMinRs);
  const bhMaxR = 50;
  const bhCurR = Math.min(bhMaxR, Math.max(bhMinR, targetRadiusRs > 0 ? targetRadiusRs : 2));
  const bhSlider = Math.min(1, Math.max(0, Math.log(bhCurR / bhMinR) / Math.log(bhMaxR / bhMinR)));

  return (
    <div className="mb-1.5 w-full">
      <select
        aria-label={ariaLabel}
        value={targetValue}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'infinity') onSelect({ kind: 'infinity' });
          else if (v.startsWith('body:')) onSelect({ kind: 'body', id: Number(v.slice(5)) });
          else if (v.startsWith('clock:')) onSelect({ kind: 'clock', index: Number(v.slice(6)) });
          else onSelect({ kind: 'camera' });
        }}
        className="w-full truncate rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[10px] text-slate-100 focus:border-amber-400 focus:outline-none"
      >
        {allowInfinity && <option value="infinity">{t('pocketWatch.targetInfinity')}</option>}
        <option value="camera">{t('pocketWatch.targetCamera')}</option>
        {clockOptions.length > 0 && (
          <optgroup label={t('pocketWatch.targetClocksGroup')}>
            {clockOptions.map((c) => (
              <option key={c.index} value={`clock:${c.index}`}>
                #{c.index + 1} {t(`bhShowcase.clocks.kinds.${c.kind}`)} ({formatNumber(c.radius)} R_s)
              </option>
            ))}
          </optgroup>
        )}
        {bodies.length > 0 && (
          <optgroup label={t('pocketWatch.targetBodiesGroup')}>
            {bodies.map((b) => (
              <option key={b.id} value={`body:${b.id}`}>
                {CLASS_ICON[b.spec.class]} {bodyLabel(b.spec, t)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {targetKind === 'body' && targetIsBh && (
        <div className="mt-1 space-y-0.5 text-[9px]">
          <div className="flex flex-wrap items-center gap-0.5">
            {BH_WATCH_RADIUS_PRESETS.filter((p) => p >= bhMinR).map((p) => {
              const active = Math.abs(targetRadiusRs - p) < 0.01;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSelect({ kind: 'body', id: targetId, radiusRs: p })}
                  className={`rounded border px-1 py-px font-mono-num transition-colors ${
                    active
                      ? 'border-amber-400/80 bg-amber-900/50 text-amber-100'
                      : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1">
            <span className="shrink-0 text-slate-400">{t('pocketWatch.bhRadiusLabel')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={bhSlider}
              aria-label={`${ariaLabel} ${t('pocketWatch.bhRadiusLabel')}`}
              onChange={(e) => {
                const r = Number((bhMinR * (bhMaxR / bhMinR) ** Number(e.target.value)).toFixed(3));
                onSelect({ kind: 'body', id: targetId, radiusRs: r });
              }}
              className="min-w-0 flex-1 accent-amber-400"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function DualPocketWatch({
  tel,
  sceneKey,
  t,
  onCollapse,
  onSetRate,
  onSelectTarget,
}: {
  tel: EngineTelemetry;
  sceneKey: string;
  t: TranslateFn;
  onCollapse: () => void;
  onSetRate: (log10Rate: number) => void;
  onSelectTarget?: (slot: 'left' | 'right', target: WatchTargetSelection) => void;
}) {
  const data = extractDualWatchData(tel);
  const [scaleChoice, setScaleChoice] = useState<DialScaleChoice>('auto');
  const [distantMode, setDistantMode] = useState<'coord' | 'seen'>('coord');
  const [zero, setZero] = useState<ZeroOffset | null>(null);

  if (!data) return null;

  const right = data.right;
  const fullZeroKey = `${sceneKey}:${data.targetKind}:${data.targetId}:${data.targetIsBh ? data.targetRadiusRs.toFixed(4) : ''}:${right.targetKind}:${right.targetId}:${right.targetIsBh ? right.targetRadiusRs.toFixed(4) : ''}`;
  // シーン・対象切替や巻き戻し（時刻が戻った）ときは 0 リセットを自動解除
  const validZero = zero && zero.key === fullZeroKey && data.coordS >= zero.coord0 - 1e-12 ? zero : null;
  const shownLocal = validZero ? data.localTauS - validZero.leftTau0 : data.localTauS;
  const shownRightCoord = validZero ? right.tauS - validZero.rightTau0 : right.tauS;
  const hasSeen = right.targetKind === 'infinity' && Number.isFinite(data.seenDistantS);
  const effectiveDistantMode = distantMode === 'seen' && hasSeen ? 'seen' : 'coord';
  const shownSeen = hasSeen ? (validZero && Number.isFinite(validZero.seen0) ? data.seenDistantS - validZero.seen0 : data.seenDistantS) : Number.NaN;
  const shownDistant = effectiveDistantMode === 'seen' ? shownSeen : shownRightCoord;

  const activeUnit: DialUnit =
    scaleChoice === 'auto'
      ? pickAutoDialUnit(data.simRateS, Math.max(Math.abs(shownDistant), Math.abs(shownLocal)))
      : scaleChoice;
  const tooFast = isDialTooFast(activeUnit, data.simRateS);

  const scaleRef = Math.max(data.scaleS, Math.abs(shownDistant), Math.abs(shownLocal), 0);
  const localUnc = clockTimeUncertainty(shownLocal, scaleRef);
  const distantUnc = clockTimeUncertainty(shownDistant, scaleRef);

  const delta =
    effectiveDistantMode === 'coord' && Number.isFinite(data.lagS) && Number.isFinite(right.lagS)
      ? {
          value: data.lagS - right.lagS - (validZero ? validZero.leftLag0 - validZero.rightLag0 : 0),
          unc: 2 * clockTimeUncertainty(Math.max(Math.abs(shownLocal), Math.abs(shownDistant), scaleRef)),
        }
      : preciseDifference(shownLocal, shownDistant, scaleRef);

  const relRate = Number.isFinite(data.rate) && Number.isFinite(right.rate) && right.rate > 0 ? data.rate / right.rate : Number.NaN;
  const relRateMinus1 =
    Number.isFinite(data.rateMinus1) && Number.isFinite(right.rateMinus1) && right.rate > 0
      ? (data.rateMinus1 - right.rateMinus1) / right.rate
      : Number.isFinite(relRate)
        ? relRate - 1
        : Number.NaN;
  const lagPerSec = formatLagPerSecond(relRateMinus1);
  const modeKey = KNOWN_MODES.has(data.mode) ? `pocketWatch.modes.${data.mode}` : 'pocketWatch.modes.static';
  const rightModeKey = KNOWN_MODES.has(right.mode) ? `pocketWatch.modes.${right.mode}` : 'pocketWatch.modes.static';
  const distantRateDisplay = effectiveDistantMode === 'seen' ? data.seenDistantRate : right.rate;

  const s = tel.experiment.state ?? {};
  const hasDualSlot = typeof s.watchRTargetKind === 'string';
  const allBodies = readSandboxBodies(s);
  const bodies = allBodies.filter(
    (b) => !b.hidden || (data.targetKind === 'body' && data.targetId === b.id) || (right.targetKind === 'body' && right.targetId === b.id),
  );
  const clockCount = Math.max(0, Math.min(4, Number(s.clocksCount) || 0));
  const clockOptions = Array.from({ length: clockCount }, (_, i) => ({
    index: i,
    kind: typeof s[`clock${i}Kind`] === 'string' ? String(s[`clock${i}Kind`]) : 'static',
    radius: Number(s[`clock${i}Radius`]),
  }));
  const showTargetSelect = !!onSelectTarget && (bodies.length > 0 || clockOptions.length > 0 || hasDualSlot);

  const syncZero = () => {
    setZero({
      key: fullZeroKey,
      coord0: data.coordS,
      leftTau0: data.localTauS,
      leftLag0: data.lagS,
      rightTau0: right.tauS,
      rightLag0: right.lagS,
      seen0: data.seenDistantS,
    });
  };

  return (
    <section
      aria-label={t('pocketWatch.title')}
      className="pointer-events-auto w-[23rem] max-w-[92vw] rounded-lg border border-slate-700/80 bg-slate-950/90 p-2.5 text-xs text-slate-200 shadow-xl backdrop-blur-md"
    >
      {/* ヘッダ */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden="true">⌚</span>
          <h2 className="truncate text-[11px] font-semibold uppercase tracking-wider text-amber-200">{t('pocketWatch.title')}</h2>
          {Number.isFinite(data.radiusRs) && (
            <span
              className={`shrink-0 rounded border px-1 py-px font-mono-num text-[10px] ${
                data.insideHorizon ? 'border-amber-400/60 bg-amber-950/60 text-amber-200' : 'border-slate-700 bg-slate-900/70 text-slate-300'
              }`}
            >
              {data.insideHorizon ? t('pocketWatch.insideHorizon') : `r = ${formatNumber(data.radiusRs)} R_s`}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={syncZero}
            title={t('pocketWatch.syncHint')}
            className="rounded border border-slate-700 bg-slate-900/80 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-amber-400/70 hover:text-amber-100"
          >
            {validZero ? t('pocketWatch.synced') : t('pocketWatch.sync')}
          </button>
          <button
            type="button"
            onClick={onCollapse}
            aria-label={t('pocketWatch.collapse')}
            title={t('pocketWatch.collapse')}
            className="h-5 w-5 rounded border border-slate-700 bg-slate-900/80 text-center text-[11px] leading-none text-slate-400 hover:border-slate-500 hover:text-slate-100"
          >
            −
          </button>
        </div>
      </div>

      {/* 目盛スケール切替 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
        <div role="radiogroup" aria-label={t('pocketWatch.scaleLabel')} className="flex items-center gap-0.5">
          {DIAL_SCALE_CHOICES.map((c) => {
            const active = scaleChoice === c;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setScaleChoice(c)}
                className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                  active
                    ? 'border-amber-400/80 bg-amber-900/50 text-amber-100'
                    : 'border-slate-700 bg-slate-900/60 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                }`}
              >
                {t(`pocketWatch.scales.${c}`)}
              </button>
            );
          })}
        </div>
        <span className="font-mono-num text-[10px] text-slate-400">{dialRevLabel(activeUnit, t)}</span>
      </div>

      {/* 速すぎ注意＋ワンクリック合わせ */}
      {tooFast && data.canChangeRate && (
        <div className="mt-1.5 flex items-center justify-between gap-2 rounded border border-amber-400/50 bg-amber-950/60 px-2 py-1 text-[10px] text-amber-200">
          <span>{t('pocketWatch.tooFast')}</span>
          <button
            type="button"
            onClick={() => onSetRate(suggestedLog10RateForDial(activeUnit))}
            className="shrink-0 rounded border border-amber-300/70 bg-amber-900/70 px-1.5 py-0.5 font-medium text-amber-100 hover:bg-amber-800/80"
          >
            {t('pocketWatch.matchRate')}
          </button>
        </div>
      )}

      {/* 左右 2 つの懐中時計（それぞれ任意の計測場所を設定可能） */}
      <div className="mt-2 grid grid-cols-2 gap-2">
        {/* 左の時計 */}
        <div className="flex flex-col items-center rounded border border-amber-500/30 bg-slate-900/55 px-1.5 py-2">
          {showTargetSelect && onSelectTarget && (
            <WatchTargetPicker
              ariaLabel={t('pocketWatch.leftTargetLabel')}
              targetKind={data.targetKind}
              targetId={data.targetId}
              targetIsBh={data.targetIsBh}
              targetRadiusRs={data.targetRadiusRs}
              targetMinRs={data.targetMinRs}
              allowInfinity={hasDualSlot}
              bodies={bodies}
              clockOptions={clockOptions}
              t={t}
              onSelect={(target) => onSelectTarget('left', target)}
            />
          )}
          <WatchFaceSvg
            sec={shownLocal}
            unit={activeUnit}
            bezel="#d4a94a"
            face="#f6f1e4"
            accent={data.insideHorizon ? '#f59e0b' : '#22d3ee'}
            sweepColor="#b42318"
            label={t('pocketWatch.localLabel', { mode: t(modeKey) })}
          />
          <div className="mt-1 text-center text-[10px] font-semibold text-amber-200">
            {t('pocketWatch.localLabel', { mode: t(modeKey) })}
          </div>
          <div className="mt-0.5 font-mono-num text-[11px] font-medium text-slate-100">
            <PreciseReadout sec={shownLocal} unc={localUnc} t={t} />
          </div>
          <div className="font-mono-num text-[10px] text-cyan-300">
            {Number.isFinite(data.rate) ? `dτ/dT = ${formatNumber(data.rate)}` : t('pocketWatch.rateUndefined')}
          </div>
        </div>

        {/* 右の時計 */}
        <div className="flex flex-col items-center rounded border border-slate-500/35 bg-slate-900/55 px-1.5 py-2">
          {showTargetSelect && hasDualSlot && onSelectTarget && (
            <WatchTargetPicker
              ariaLabel={t('pocketWatch.rightTargetLabel')}
              targetKind={right.targetKind}
              targetId={right.targetId}
              targetIsBh={right.targetIsBh}
              targetRadiusRs={right.targetRadiusRs}
              targetMinRs={right.targetMinRs}
              allowInfinity
              bodies={bodies}
              clockOptions={clockOptions}
              t={t}
              onSelect={(target) => onSelectTarget('right', target)}
            />
          )}
          <WatchFaceSvg
            sec={shownDistant}
            unit={activeUnit}
            bezel="#94a3b8"
            face="#eef2f6"
            accent={right.insideHorizon ? '#f59e0b' : '#38bdf8'}
            sweepColor="#0369a1"
            label={
              right.targetKind === 'infinity'
                ? t(effectiveDistantMode === 'seen' ? 'pocketWatch.distantSeen' : 'pocketWatch.distantCoord')
                : t('pocketWatch.rightLabel', { mode: t(rightModeKey) })
            }
          />
          {hasSeen ? (
            <div className="mt-1 flex items-center gap-0.5" role="radiogroup" aria-label={t('pocketWatch.distantSourceLabel')}>
              {(['coord', 'seen'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={effectiveDistantMode === m}
                  onClick={() => setDistantMode(m)}
                  className={`rounded border px-1 py-px text-[9px] transition-colors ${
                    effectiveDistantMode === m
                      ? 'border-sky-400/80 bg-sky-900/50 text-sky-100'
                      : 'border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t(m === 'seen' ? 'pocketWatch.distantSeen' : 'pocketWatch.distantCoord')}
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-1 text-center text-[10px] font-semibold text-sky-200">
              {right.targetKind === 'infinity' ? t('pocketWatch.distantCoord') : t('pocketWatch.rightLabel', { mode: t(rightModeKey) })}
            </div>
          )}
          <div className="mt-0.5 font-mono-num text-[11px] font-medium text-slate-100">
            <PreciseReadout sec={shownDistant} unc={distantUnc} t={t} />
          </div>
          <div
            className={`font-mono-num text-[10px] ${
              effectiveDistantMode === 'seen' && Number.isFinite(distantRateDisplay)
                ? distantRateDisplay < 1
                  ? 'text-rose-300'
                  : distantRateDisplay > 1
                    ? 'text-sky-300'
                    : 'text-slate-400'
                : 'text-sky-300'
            }`}
          >
            {Number.isFinite(distantRateDisplay)
              ? effectiveDistantMode === 'seen'
                ? t('pocketWatch.seenRate', { r: formatNumber(distantRateDisplay) })
                : right.targetKind === 'infinity'
                  ? t('pocketWatch.coordRate')
                  : `dτ/dT = ${formatNumber(right.rate)}`
              : t('pocketWatch.rateUndefined')}
          </div>
        </div>
      </div>

      {/* 比較フッター */}
      <div className="mt-2 space-y-0.5 rounded border border-slate-800 bg-slate-900/60 px-2 py-1.5 text-[10px]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-400">
            {t(
              right.targetKind === 'infinity'
                ? effectiveDistantMode === 'seen'
                  ? 'pocketWatch.deltaSeen'
                  : 'pocketWatch.deltaCoord'
                : 'pocketWatch.deltaPair',
            )}
          </span>
          <span className="font-mono-num font-medium text-amber-200">
            <PreciseReadout sec={delta.value} unc={delta.unc} t={t} />
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-slate-400">
          <span>{t('pocketWatch.speedCompare')}</span>
          <span className="font-mono-num text-slate-200">
            {lagPerSec
              ? t('pocketWatch.lagPerSec', { v: formatNumber(lagPerSec.value), u: lagPerSec.unit === 'us' ? 'μs' : lagPerSec.unit })
              : Number.isFinite(relRate)
                ? t(right.targetKind === 'infinity' ? 'pocketWatch.relativeMultiplier' : 'pocketWatch.relativePairMultiplier', {
                    v: formatNumber(relRate),
                  })
                : '—'}
          </span>
        </div>
      </div>
    </section>
  );
}
