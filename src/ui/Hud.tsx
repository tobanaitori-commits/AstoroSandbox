import { useEffect, useRef, useState } from 'react';
import type { CoreEngine } from '../core/engine';
import { buildShareUrl, permalinkFromState } from '../core/permalink';
import type { ConfidenceBadge, EngineTelemetry, QualityPreset, TelemetryValue } from '../core/types';
import {
  BH_PRESETS,
  CLOCK_KINDS,
  MAX_CLOCKS,
  INFALL_START_RANGE,
  SPLIT_START_RANGE,
  logSliderToRadius,
  radiusToLogSlider,
} from '../experiments/bh-showcase/params';
import { LANGUAGES, useI18n, type TranslateFn } from '../i18n';
import { isCaptureActive, type CaptureController } from '../core/captureController';
import { CaptureOverlay, CapturePanel, useCaptureState } from './CapturePanel';
import { BhClocksControls, ClocksSpacetimeDiagram, ClocksTable } from './BhClocksControls';
import { useClockInteraction } from './clocksMenu';
import { AxisGizmo, DateDock, SandboxBanners, SandboxBodiesTab, SandboxDisplayTab, SandboxExplorer, SandboxSceneTab, SandboxTable, SandboxViewTab } from './SandboxControls';
import { Explorer, useExplorerLayout } from './layout/Explorer';
import { useSandboxInteraction } from './sandboxMenu';
import { BODY_CLASSES, MAX_BODIES } from '../world/bodies';
import { TransportDock } from './TimeControls';
import { SidePanel, useSideLayout, type SideTab } from './layout/SidePanel';
import { CreditsPanel } from './CreditsPanel';
import { Toolbar, toolbarButtonClass } from './layout/Toolbar';
import type { MenuItem } from './contextMenu';
import { CometControls } from './CometControls';
import { CompactControls } from './CompactControls';
import { formatNumber, formatValue, translateTelemetryString } from './format';
import { KerrControls } from './KerrControls';
import { NbodyControls } from './NbodyControls';
import { Checkbox, Panel, SubHeading, ToggleButton } from './primitives';
import { StellarControls } from './StellarControls';
import { SunControls } from './SunControls';
import { SupernovaControls } from './SupernovaControls';
import { useTelemetry } from './useTelemetry';
import { WormholeControls } from './WormholeControls';

export type ExperimentId =
  | 'bh-showcase'
  | 'kerr-bh'
  | 'sun-showcase'
  | 'compact-objects'
  | 'comet-showcase'
  | 'nbody-lab'
  | 'supernova-lab'
  | 'stellar-evolution'
  | 'wormhole-lab'
  | 'sandbox'
  | 'phase0-spike';
export const EXPERIMENT_IDS: readonly ExperimentId[] = [
  'bh-showcase',
  'kerr-bh',
  'sun-showcase',
  'compact-objects',
  'comet-showcase',
  'nbody-lab',
  'supernova-lab',
  'stellar-evolution',
  'wormhole-lab',
  'sandbox',
  'phase0-spike',
];
const EXPERIMENT_LABEL: Record<ExperimentId, string> = {
  'bh-showcase': 'experiments.selector.bhShowcase',
  'kerr-bh': 'experiments.selector.kerrBh',
  'sun-showcase': 'experiments.selector.sunShowcase',
  'compact-objects': 'experiments.selector.compactObjects',
  'comet-showcase': 'experiments.selector.cometShowcase',
  'nbody-lab': 'experiments.selector.nbodyLab',
  'supernova-lab': 'experiments.selector.supernovaLab',
  'stellar-evolution': 'experiments.selector.stellarEvolution',
  'wormhole-lab': 'experiments.selector.wormholeLab',
  sandbox: 'experiments.selector.sandbox',
  'phase0-spike': 'experiments.selector.phase0',
};

/** 実験の名前と単位系の i18n キー（左の列の解説の窓） */
const EXPERIMENT_I18N: Record<ExperimentId, string> = {
  'bh-showcase': 'experiments.bhShowcase',
  'kerr-bh': 'experiments.kerrBh',
  'sun-showcase': 'experiments.sunShowcase',
  'compact-objects': 'experiments.compactObjects',
  'comet-showcase': 'experiments.cometShowcase',
  'nbody-lab': 'experiments.nbodyLab',
  'supernova-lab': 'experiments.supernovaLab',
  'stellar-evolution': 'experiments.stellarEvolution',
  'wormhole-lab': 'experiments.wormholeLab',
  sandbox: 'experiments.sandbox',
  'phase0-spike': 'experiments.phase0Spike',
};
/** 左の列の幅（rem）。ツールバーと時間制御の帯はこの右から置く */

const SPIKE_MODES = ['A', 'B', 'C', 'scale'] as const;
const QUALITIES: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
const PRESETS = ['nearNeutronStar', 'intermediate', 'nearSupergiant'] as const;
const BH_VIEWS = ['overview', 'surface', 'infall', 'split', 'clocks'] as const;
/** 対数スライダーの分解能 */
const SLIDER_STEPS = 1000;
const BH_MASSES = ['stellar', 'sgrA', 'supermassive'] as const;
const BH_BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;

const BADGE_STYLE: Record<ConfidenceBadge, string> = {
  OBSERVED: 'border-sky-400/60 text-sky-300 bg-sky-950/60',
  ESTABLISHED: 'border-emerald-400/60 text-emerald-300 bg-emerald-950/60',
  APPROXIMATION: 'border-amber-400/60 text-amber-300 bg-amber-950/60',
  // 演出は破線枠＋斜体で、色に頼らず他の 4 種と区別（SPEC §2 色覚多様性）
  ILLUSTRATIVE: 'border-dashed border-rose-300/70 text-rose-200 bg-rose-950/50 italic',
  THEORETICAL: 'border-fuchsia-400/60 text-fuchsia-300 bg-fuchsia-950/60',
};

export function BadgeChip({ badge, t }: { badge: ConfidenceBadge; t: TranslateFn }) {
  return (
    <span className={`inline-block shrink-0 rounded border px-1 py-px text-[10px] leading-tight font-mono-num ${BADGE_STYLE[badge]}`}>
      [{t(`badgeLevels.${badge}`)}]
    </span>
  );
}

function Row({ label, value, emphasize = false }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono-num ${emphasize ? 'text-cyan-200' : 'text-slate-100'}`}>{value}</span>
    </div>
  );
}

function experimentValueText(key: string, v: TelemetryValue, t: TranslateFn): string {
  if (typeof v === 'string') {
    if (v.startsWith('@')) return translateTelemetryString(v, t);
    if (key === 'spikeMode') return t(`modes.${v}`);
    if (key === 'displayMode') return t(`scaleDisplay.${v}`);
    if (key === 'cameraPreset') return t(`presets.${v}`);
    if (key === 'observerKind') return t(`bhShowcase.observer.${v}`);
  }
  return formatValue(v);
}

const EMPHASIZED_KEYS = new Set([
  'clockRate',
  'localBeta',
  'localBetaRaindrop',
  'gForward',
  'fallRadiusRs',
  'fallProperTimeS',
  'hoverProperTimeS',
  'properTimeDifferenceS',
  'cameraClockRate',
  'seenDistantTauS',
  'seenDistantRatio',
  'finalDistantTauS',
  'kerrSpin',
  'frameDragOmegaM',
  'sunProbeLayer',
  'sunProbeTempK',
  'sunDiffusionYears',
  'nsApparentRadiusKm',
  'nsVisiblePercent',
  'nsRedshift',
  'nsBeamFlux',
  'sl9DistanceOverRoche',
  'sl9TidalStressPa',
  'sl9ImpactCount',
  'chAltitudeKm',
  'chDynamicPressureMPa',
  'chEnergyReleasedKt',
  'cometTimeScale',
  'gwFrequencyHz',
  'gwSeparation',
  'precMeasuredDeg',
  'tdeOutcome',
  'tdeRtOverRplus',
  'tbEnergyError',
  'snElapsed',
  'snNeutrinoCount',
  'snLuminosityW',
  'iaWdMassSolar',
  'whThroatAngleDeg',
  'whNecHere',
  'tmLag',
  'tmLoopGain',
  'tmStatus',
  'echoSpeedC',
  'stAge',
  'stLuminositySolar',
  'stRadiusSolar',
  'stEarthStatus',
]);

/** 性能（FPS・描画の解像度・ループの頻度）。「表示」タブで、畳んだ状態から開く */
function PerfPanel({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  return (
    <Panel title={t('hud.telemetry')}>
      <details>
        <summary className="cursor-pointer text-[11px] text-slate-400">
          {t('hud.perfSummary', { fps: formatNumber(Math.round(tel.fps)) })}
        </summary>
        <div className="mt-1 space-y-0.5">
          <Row label={t('hud.fps')} value={formatNumber(Math.round(tel.fps))} emphasize />
          <Row label={t('hud.frameTime')} value={tel.frameTimeMs.toFixed(2)} />
          <Row label={t('hud.cpuTime')} value={tel.cpuTimeMs.toFixed(2)} />
          <Row label={t('hud.renderScale')} value={`${tel.renderScale.toFixed(2)}x`} />
          <Row label={t('hud.resolution')} value={`${tel.drawingBufferWidth} × ${tel.drawingBufferHeight}`} />
        </div>
        <div className="mt-2 space-y-0.5 border-t border-slate-800 pt-2">
          <Row label={t('hud.physicsHz')} value={tel.physicsHz.toFixed(1)} emphasize />
          <Row label={t('hud.publishHz')} value={tel.publishHz.toFixed(1)} />
          <Row label={t('hud.reactHz')} value={tel.reactHz.toFixed(1)} emphasize />
          <p className="pt-1 text-[10px] leading-snug text-slate-500">{t('hud.separationNote')}</p>
        </div>
      </details>
    </Panel>
  );
}

/** 実験の計測値（脱出速度・恒星の年齢など）。実験（サンドボックスは「天体」）タブの最後に */
function ExperimentValuesPanel({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const entries = Object.entries(tel.experiment.values).filter(([k]) => k !== 'spikeMode');
  if (entries.length === 0) return null;
  return (
    <Panel title={t('hud.experimentValues')}>
      <div className="space-y-0.5">
        {entries.map(([k, v]) => (
          <Row key={k} label={t(`telemetry.${k}`)} value={experimentValueText(k, v, t)} emphasize={EMPHASIZED_KEYS.has(k)} />
        ))}
      </div>
    </Panel>
  );
}

/** 「情報」タブ：実験の説明・単位系・信頼度バッジ（元は左の列）とクレジット */
function InfoPanel({ tel, t, i18nBase }: { tel: EngineTelemetry; t: TranslateFn; i18nBase: string }) {
  return (
    <>
      <Panel title={t(`${i18nBase}.title`)}>
        <p className="text-[10px] text-slate-500 font-mono-num">{t(`${i18nBase}.units`)}</p>
        <SubHeading>{t('hud.badges')}</SubHeading>
        <ul className="space-y-1">
          {tel.experiment.badges.map((b) => (
            <li key={b.elementKey} className="flex items-start gap-2 text-xs">
              <BadgeChip badge={b.badge} t={t} />
              <span className="text-slate-300">{t(b.elementKey)}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <CreditsPanel t={t} />
    </>
  );
}

type SendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, string | number>>) => void;

/** Phase 0 スパイクの操作パネル（従来どおり） */
function Phase0Controls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const [showGrid, setShowGrid] = useState(true);
  const values = tel.experiment.values;
  const mode = typeof values.spikeMode === 'string' ? values.spikeMode : 'B';
  const display = values.displayMode === 'exaggerated' ? 'exaggerated' : 'real';
  return (
    <>
      <Panel title={t('experiments.phase0Spike.title')}>
        <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.phase0Spike.units')}</p>
        <SubHeading>{t('hud.mode')}</SubHeading>
        <div className="flex flex-col gap-1">
          {SPIKE_MODES.map((m) => (
            <ToggleButton key={m} active={mode === m} onClick={() => send('spikeMode', m)}>
              {t(`modes.${m}`)}
            </ToggleButton>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-snug text-slate-400">{t(`modes.desc${mode === 'scale' ? 'Scale' : mode}`)}</p>
      </Panel>

      {mode === 'scale' ? (
        <Panel title={t('hud.cameraPresets')}>
          <div className="flex flex-col gap-1">
            {PRESETS.map((p) => (
              <ToggleButton key={p} active={values.cameraPreset === p} onClick={() => send('cameraPreset', p)}>
                {t(`presets.${p}`)}
              </ToggleButton>
            ))}
          </div>
          <SubHeading>{t('hud.scaleDisplay')}</SubHeading>
          <div className="flex gap-1">
            {(['real', 'exaggerated'] as const).map((d) => (
              <ToggleButton key={d} active={display === d} onClick={() => send('scaleDisplay', d)}>
                {t(`scaleDisplay.${d}`)}
              </ToggleButton>
            ))}
          </div>
        </Panel>
      ) : (
        <Panel title={t('hud.showGrid')}>
          <div className="flex gap-1">
            {[true, false].map((g) => (
              <ToggleButton
                key={String(g)}
                active={showGrid === g}
                onClick={() => {
                  setShowGrid(g);
                  send('showGrid', g);
                }}
              >
                {t(g ? 'hud.on' : 'hud.off')}
              </ToggleButton>
            ))}
          </div>
        </Panel>
      )}
    </>
  );
}

/** Phase 1 ブラックホール実験の操作パネル（状態は実験の telemetry().state から読む） */
/** 落下・分割の操作（再生／一時停止／リスタート、開始半径の対数スライダー） */
function FallControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const range = s.view === 'split' ? SPLIT_START_RANGE : INFALL_START_RANGE;
  const r0 = typeof s.startRadius === 'number' ? s.startRadius : range.default;
  const singularity = s.singularity === true;
  // ドラッグ中はローカルの値を表示（エンジンの状態は 10〜15Hz でしか届かないため）
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? r0;
  return (
    <>
      <SubHeading>{t('hud.fallControls')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={false} onClick={() => send('fallRestart')}>
          {t('hud.restart')}
        </ToggleButton>
      </div>
      {singularity && <p className="mt-1 text-[11px] leading-snug text-amber-300">{t('bhShowcase.singularityShort')}</p>}
      <label className="mt-2 block text-[11px] text-slate-400">
        <span className="flex justify-between gap-2">
          <span>{t('hud.startRadius')}</span>
          <span className="font-mono-num text-slate-100">{t('hud.startRadiusValue', { value: shown.toFixed(3) })}</span>
        </span>
        <input
          type="range"
          min={0}
          max={SLIDER_STEPS}
          step={1}
          value={Math.round(radiusToLogSlider(range, shown) * SLIDER_STEPS)}
          aria-label={t('hud.startRadius')}
          className="mt-1 w-full accent-cyan-400"
          onChange={(e) => {
            const r = logSliderToRadius(range, Number(e.target.value) / SLIDER_STEPS);
            setDragValue(r);
            send('startRadius', r);
          }}
          onPointerUp={() => setDragValue(null)}
          onKeyUp={() => setDragValue(null)}
          onBlur={() => setDragValue(null)}
        />
        <span className="flex justify-between font-mono-num text-[10px] text-slate-500">
          <span>{range.min}</span>
          <span>{range.max}</span>
        </span>
      </label>
    </>
  );
}

function BhShowcaseControls({
  tel,
  t,
  send,
  edit,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  edit: (action: 'undo' | 'redo') => void;
}) {
  const s = tel.experiment.state ?? {};
  const view = (BH_VIEWS as readonly string[]).includes(s.view as string) ? (s.view as (typeof BH_VIEWS)[number]) : 'overview';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const disk = s.disk !== false;
  const grid = s.showGrid === true;
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const preset = typeof s.preset === 'string' ? s.preset : '';
  const presetEntry = BH_PRESETS.find((p) => p.id === preset);
  const fallView = view === 'infall' || view === 'split';
  return (
    <Panel title={t('experiments.bhShowcase.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.bhShowcase.units')}</p>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {BH_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {presetEntry && <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(presetEntry.descKey)}</p>}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BH_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`bhShowcase.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`bhShowcase.viewDesc.${view}`)}</p>

      {fallView && <FallControls tel={tel} t={t} send={send} />}
      {/* 時計はどの視点でも置ける（ADR 0014）。カメラを時計に乗せる操作は時計視点だけ */}
      <BhClocksControls tel={tel} t={t} send={send} edit={edit} inClocksView={view === 'clocks'} />

      <SubHeading>{t('hud.blackHoleMass')}</SubHeading>
      <div className="flex flex-col gap-1">
        {BH_MASSES.map((m) => (
          <ToggleButton key={m} active={s.mass === m} onClick={() => send('mass', m)}>
            {t(`bhShowcase.masses.${m}`)}
          </ToggleButton>
        ))}
      </div>
      {fallView && <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('bhShowcase.massHintFall')}</p>}

      <SubHeading>{t('hud.band')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BH_BANDS.map((b) => (
          <ToggleButton key={b} active={band === b} onClick={() => send('band', b)}>
            {t(`bhShowcase.bands.${b}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`bhShowcase.bandDesc.${band}`)}</p>

      <SubHeading>{t('hud.toneMapping')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TONE_MAPS.map((m) => (
          <ToggleButton key={m} active={toneMapping === m} onClick={() => send('toneMapping', m)}>
            {t(`bhShowcase.toneMaps.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`bhShowcase.toneMapDesc.${toneMapping}`)}</p>

      <SubHeading>{`${t('hud.accretionDisk')} / ${t('hud.showGrid')}`}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <Checkbox checked={disk} onChange={() => send('disk', !disk)} label={t('hud.accretionDisk')} />
        <Checkbox checked={grid} onChange={() => send('showGrid', !grid)} label={t('hud.showGrid')} />
      </div>
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
    </Panel>
  );
}

/** 現在の実験状態から共有 URL（パーマリンク）を作ってクリップボードへコピー（コピー完了のフィードバック付き） */
function ShareButton({ tel, experimentId, t }: { tel: EngineTelemetry; experimentId: ExperimentId; t: TranslateFn }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [url, setUrl] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = () => {
    const shareUrl = buildShareUrl(
      `${window.location.origin}${window.location.pathname}`,
      permalinkFromState(experimentId, tel.experiment.state ?? {}),
    );
    setUrl(shareUrl);
    const done = (s: 'copied' | 'failed') => {
      setStatus(s);
      window.clearTimeout(timer.current);
      if (s === 'copied') timer.current = window.setTimeout(() => setStatus('idle'), 2000);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(shareUrl).then(
        () => done('copied'),
        () => done('failed'),
      );
    } else {
      done('failed');
    }
  };
  return (
    <div className="relative">
      <button type="button" className={toolbarButtonClass(status === 'copied')} onClick={copy}>
        {t(status === 'copied' ? 'hud.shareCopied' : 'hud.shareUrl')}
      </button>
      <span role="status" className="sr-only">
        {status === 'copied' ? t('hud.shareCopied') : ''}
      </span>
      {status === 'failed' && (
        <div className="absolute left-0 top-full z-10 mt-1 w-72 rounded border border-amber-400/60 bg-slate-950/95 p-2 text-[11px] leading-snug text-amber-300 shadow-lg">
          <p>{t('hud.shareFailed')}</p>
          <input
            readOnly
            value={url}
            aria-label={t('hud.shareUrl')}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono-num text-[10px] text-slate-200"
          />
        </div>
      )}
    </div>
  );
}

function num(v: TelemetryValue | undefined): string {
  return typeof v === 'number' ? formatNumber(v) : typeof v === 'string' ? v : '—';
}

/** sandbox の画面分割（ADR 0022 §2.4）：中央の仕切り線と左右のラベル（bh-showcase と同じ文言。ツールバーが 2 段なので少し下。値は半径と固有時間） */
function SandboxSplitOverlay({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const v = tel.experiment.values;
  const s = tel.experiment.state ?? {};
  const inside = v.sbObserverHorizon === '@sandbox.observer.inside' || v.sbObserverHorizon === '@sandbox.observer.stopped';
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200/60 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
      <div className="absolute right-1/2 top-28 mr-3 max-w-[18rem] rounded border border-sky-400/50 bg-slate-950/75 px-2 py-1 text-right text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-sky-200">{t('bhShowcase.split.leftTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(s.observerRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.sbObserverHoverProperTimeS) })}</div>
      </div>
      <div className="absolute left-1/2 top-28 ml-3 max-w-[18rem] rounded border border-amber-400/50 bg-slate-950/75 px-2 py-1 text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-amber-200">{t('bhShowcase.split.rightTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(v.sbObserverRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.sbObserverProperTimeS) })}</div>
        {inside && <div className="text-amber-300">{t('bhShowcase.split.inside')}</div>}
      </div>
    </div>
  );
}

/** 画面分割：中央の仕切り線と、画面上部の左右ラベル（ホバリング vs 自由落下の比較値） */
function SplitOverlay({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const v = tel.experiment.values;
  const text = (x: TelemetryValue | undefined) => (typeof x === 'string' && x.startsWith('@') ? translateTelemetryString(x, t) : num(x));
  const inside = tel.experiment.state?.insideHorizon === true;
  const beta = v.localBetaRaindrop ?? v.localBeta;
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200/60 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
      <div className="absolute right-1/2 top-16 mr-3 max-w-[18rem] rounded border border-sky-400/50 bg-slate-950/75 px-2 py-1 text-right text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-sky-200">{t('bhShowcase.split.leftTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(v.hoverRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.hoverProperTimeS) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.blueshift', { g: text(v.hoverBlueshift) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.accel', { a: num(v.hoverAccelG) })}</div>
      </div>
      <div className="absolute left-1/2 top-16 ml-3 max-w-[18rem] rounded border border-amber-400/50 bg-slate-950/75 px-2 py-1 text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-amber-200">{t('bhShowcase.split.rightTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(v.fallRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.fallProperTimeS) })}</div>
        <div className="font-mono-num">
          {t('bhShowcase.split.beta', {
            beta: num(beta),
            frame: text(v.betaReference),
          })}
        </div>
        {inside && <div className="text-amber-300">{t('bhShowcase.split.inside')}</div>}
      </div>
    </div>
  );
}

/** 特異点の手前で自動停止したときのバナー（SPEC §3） */
function SingularityBanner({ t }: { t: TranslateFn }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/3 flex justify-center px-4">
      <div role="alert" className="max-w-lg rounded-md border border-amber-400/70 bg-slate-950/90 px-4 py-3 text-center shadow-lg">
        <p className="text-sm font-semibold text-amber-200">{t('bhShowcase.singularityTitle')}</p>
        <p className="mt-1 text-xs leading-snug text-slate-300">{t('bhShowcase.singularityBody')}</p>
      </div>
    </div>
  );
}

export function Hud({
  engine,
  capture = null,
  experimentId,
  onSelectExperiment,
}: {
  engine: CoreEngine | null;
  /** 撮影モード（Milestone 1C）。null なら撮影パネルを出さない */
  capture?: CaptureController | null;
  experimentId: ExperimentId;
  onSelectExperiment: (id: ExperimentId) => void;
}) {
  const { t, lang, setLang } = useI18n();
  const tel = useTelemetry(engine?.store ?? null);
  const [visible, setVisible] = useState(true);
  const sideLayout = useSideLayout();
  const captureState = useCaptureState(capture);
  const capturing = capture !== null && isCaptureActive(captureState.phase);

  // H キーで HUD の表示／非表示（撮影・鑑賞用）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'h' || e.key === 'H') setVisible((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send: SendFn = (name, value) => engine?.dispatch({ type: 'experiment', name, value });
  const activeId = tel.experimentId ?? experimentId;
  const isPhase0 = activeId === 'phase0-spike';
  const values = tel.experiment.values;
  const scaleMode = isPhase0 && values.spikeMode === 'scale';
  const display = values.displayMode === 'exaggerated' ? 'exaggerated' : 'real';
  const bhView = isPhase0 ? null : tel.experiment.state?.view;
  // 地表・落下・分割はいずれも「ドラッグ：視線、ホイール：視野角」
  const surface =
    bhView === 'surface' ||
    bhView === 'infall' ||
    bhView === 'split' ||
    bhView === 'clocks' ||
    bhView === 'prograde' ||
    bhView === 'photosphere' ||
    bhView === 'surface_comet';
  // 配置の操作（ADR 0014）：bh-showcase のどの視点でも右クリック・クリック・キー。Space・→ は時間制御のある実験で共通
  const clocksActive = activeId === 'bh-showcase';
  useClockInteraction(engine, tel, t, clocksActive && !capturing, !!tel.experiment.time && !capturing);
  const sandboxActive = activeId === 'sandbox';
  useSandboxInteraction(engine, tel, t, sandboxActive && !capturing);
  // 左のエクスプローラー：地表・光球に立つあいだは畳む（ADR 0055 追記 3）
  const explorerLayout = useExplorerLayout(sandboxActive, Number(tel.experiment.state?.standOn ?? -1) >= 0);
  const overlays = (
    <>
      {bhView === 'split' && <SplitOverlay tel={tel} t={t} />}
      {sandboxActive && tel.experiment.state?.observerSplit === true && tel.experiment.state?.observerMode === 'fall' && (
        <SandboxSplitOverlay tel={tel} t={t} />
      )}
      {!isPhase0 && tel.experiment.state?.singularity === true && <SingularityBanner t={t} />}
    </>
  );

  // 書き出し中（HUD 非表示設定）：HUD を隠し、進捗とキャンセルだけを出す（書き出す映像はオフライン描画なので HUD は映らない）
  if (capturing && capture && (captureState.settings.hideHud || !visible)) {
    return (
      <div className="pointer-events-none absolute inset-0">
        <CaptureOverlay controller={capture} state={captureState} t={t} />
      </div>
    );
  }

  if (!visible) {
    return (
      <div className="pointer-events-none absolute inset-0 p-3">
        {overlays}
        <button
          type="button"
          onClick={() => setVisible(true)}
          className="pointer-events-auto absolute right-3 top-3 rounded border border-slate-700/70 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-400 backdrop-blur-sm hover:text-slate-100"
        >
          {t('hud.showHud')}
        </button>
      </div>
    );
  }

  const edit = (action: 'undo' | 'redo') => engine?.dispatch({ type: 'edit', action });
  const experimentControls = isPhase0 ? (
    <Phase0Controls tel={tel} t={t} send={send} />
  ) : activeId === 'kerr-bh' ? (
    <KerrControls tel={tel} t={t} send={send} />
  ) : activeId === 'sun-showcase' ? (
    <SunControls tel={tel} t={t} send={send} />
  ) : activeId === 'compact-objects' ? (
    <CompactControls tel={tel} t={t} send={send} />
  ) : activeId === 'comet-showcase' ? (
    <CometControls tel={tel} t={t} send={send} />
  ) : activeId === 'nbody-lab' ? (
    <NbodyControls tel={tel} t={t} send={send} />
  ) : activeId === 'supernova-lab' ? (
    <SupernovaControls tel={tel} t={t} send={send} />
  ) : activeId === 'stellar-evolution' ? (
    <StellarControls tel={tel} t={t} send={send} />
  ) : activeId === 'wormhole-lab' ? (
    <WormholeControls tel={tel} t={t} send={send} />
  ) : (
    <BhShowcaseControls tel={tel} t={t} send={send} edit={edit} />
  );

  const displayControls = (
    <Panel title={`${t('hud.quality')} / ${t('hud.language')}`}>
      <SubHeading>{t('hud.quality')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {QUALITIES.map((q) => (
          <ToggleButton key={q} active={tel.quality === q} onClick={() => engine?.dispatch({ type: 'setQuality', quality: q })}>
            {t(`quality.${q}`)}
          </ToggleButton>
        ))}
      </div>
      <div className="mt-2">
        <ToggleButton
          active={tel.autoExposure === true}
          onClick={() => engine?.dispatch({ type: 'setAutoExposure', enabled: !tel.autoExposure, ev: tel.exposureEv ?? 0 })}
        >
          {t('hud.autoExposure.toggle')}
        </ToggleButton>
        {tel.autoExposure && (
          <label className="mt-1 flex items-center gap-2 text-[11px] text-slate-300">
            <span>{t('hud.autoExposure.ev')}</span>
            <input
              type="range"
              min={-3}
              max={3}
              step={0.5}
              value={tel.exposureEv ?? 0}
              aria-label={t('hud.autoExposure.ev')}
              onChange={(e) => engine?.dispatch({ type: 'setAutoExposure', enabled: true, ev: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="font-mono-num w-10 text-right">{(tel.exposureEv ?? 0).toFixed(1)}</span>
          </label>
        )}
        <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('hud.autoExposure.note')}</p>
      </div>
      {tel.qualitySource && tel.qualitySource !== 'user' && (
        <p className="mt-1 text-[10px] leading-snug text-slate-500">
          {t(`hud.qualityAuto.${tel.qualitySource}`, { gpu: t(`hud.gpuClass.${tel.gpuClass ?? 'unknown'}`) })}
        </p>
      )}
      <div className="mt-2">
        <ToggleButton
          active={tel.dynamicResolution}
          onClick={() =>
            engine?.dispatch({
              type: 'setDynamicResolution',
              enabled: !tel.dynamicResolution,
            })
          }
        >
          {`${t('hud.dynamicResolution')}: ${t(tel.dynamicResolution ? 'hud.enabled' : 'hud.disabled')}`}
        </ToggleButton>
        <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('hud.dynamicResolutionDesc')}</p>
      </div>
      <SubHeading>{t('hud.language')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {LANGUAGES.map((l) => (
          <ToggleButton key={l} active={lang === l} onClick={() => setLang(l)}>
            {t(`lang.${l}`)}
          </ToggleButton>
        ))}
      </div>
    </Panel>
  );

  const i18nBase = EXPERIMENT_I18N[activeId as ExperimentId] ?? 'experiments.bhShowcase';
  const clockCount = Number(tel.experiment.state?.clocksCount) || 0;
  // 左の列はなくし（ユーザーの要望 2026-12-12）、中身は右のパネルのタブへ：説明・バッジ → 情報、計測値 → 実験（天体）、性能 → 表示
  const clocksPanels = (
    <>
      {(activeId === 'bh-showcase' || sandboxActive) && <ClocksTable tel={tel} t={t} />}
      {sandboxActive && <SandboxTable tel={tel} t={t} send={send} />}
      {((activeId === 'bh-showcase' && bhView === 'clocks') || ((activeId === 'bh-showcase' || sandboxActive) && clockCount > 0)) && (
        <Panel title={t('bhShowcase.clocks.diagram')}>
          <ClocksSpacetimeDiagram tel={tel} t={t} />
        </Panel>
      )}
    </>
  );
  const captureTab: SideTab[] = capture
    ? [{ id: 'capture', label: t('hud.side.tabs.capture'), content: <CapturePanel controller={capture} tel={tel} t={t} /> }]
    : [];
  const infoTab: SideTab = { id: 'info', label: t('hud.side.tabs.info'), content: <InfoPanel tel={tel} t={t} i18nBase={i18nBase} /> };
  const perf = <PerfPanel tel={tel} t={t} />;
  const tabs: SideTab[] = sandboxActive
    ? [
        {
          id: 'bodies',
          label: t('hud.side.tabs.bodies'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxBodiesTab tel={tel} t={t} send={send} />
              {clocksPanels}
            </div>
          ),
        },
        // 場面：プリセット・重力・置く面・シーンのファイル・計測値（ADR 0055 追記 4）
        {
          id: 'scene',
          label: t('hud.side.tabs.scene'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxSceneTab tel={tel} t={t} send={send} />
              <ExperimentValuesPanel tel={tel} t={t} />
            </div>
          ),
        },
        { id: 'view', label: t('hud.side.tabs.view'), content: <SandboxViewTab tel={tel} t={t} send={send} /> },
        {
          id: 'display',
          label: t('hud.side.tabs.display'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxDisplayTab tel={tel} t={t} send={send} />
              {displayControls}
              {perf}
            </div>
          ),
        },
        ...captureTab,
        infoTab,
      ]
    : [
        {
          id: 'experiment',
          label: t('hud.side.tabs.experiment'),
          content: (
            <div className="flex flex-col gap-2">
              {experimentControls}
              {clocksPanels}
              <ExperimentValuesPanel tel={tel} t={t} />
            </div>
          ),
        },
        {
          id: 'display',
          label: t('hud.side.tabs.display'),
          content: (
            <div className="flex flex-col gap-2">
              {displayControls}
              {perf}
            </div>
          ),
        },
        ...captureTab,
        infoTab,
      ];

  // ツールバーの ▾ メニュー
  const experimentMenu = (): MenuItem[] => [
    { header: t('hud.experiment') },
    ...EXPERIMENT_IDS.map((id) => ({ label: t(EXPERIMENT_LABEL[id]), checked: id === activeId, action: () => onSelectExperiment(id) })),
  ];
  const addMenu =
    activeId === 'bh-showcase'
      ? (): MenuItem[] => [
          { header: t('toolbar.addClockHeader') },
          ...CLOCK_KINDS.map((k) => ({
            label: t('bhShowcase.menu.placeKind', { kind: t(`bhShowcase.clocks.kinds.${k}`) }),
            action: () => send('clockAdd', k),
            disabled: clockCount >= MAX_CLOCKS,
            hint: clockCount >= MAX_CLOCKS ? t('bhShowcase.menu.issue.full') : t(`bhShowcase.clocks.kindShort.${k}`),
          })),
          'separator',
          { header: t('toolbar.addRightClickHint') },
        ]
      : activeId === 'sandbox'
        ? (): MenuItem[] => {
            const full = (Number(tel.experiment.state?.bodiesCount) || 0) >= MAX_BODIES;
            return [
              { header: t('sandbox.menu.addHeader') },
              ...BODY_CLASSES.map((k) => ({
                label: t('sandbox.menu.placeKind', { kind: t(`sandbox.classes.${k}`) }),
                action: () => send('addAuto', k),
                disabled: full,
                hint: full ? t('sandbox.menu.issue.tooMany') : undefined,
              })),
              {
                label: t('sandbox.menu.paste'),
                action: () => send('paste'),
                disabled: full || tel.experiment.edit?.canPaste !== true,
                shortcut: 'Ctrl+V',
              },
              'separator',
              { header: t('toolbar.addRightClickHint') },
            ];
          }
        : null;
  const editState = tel.experiment.edit;

  const side = sideLayout.occupied;
  const centerStyle = { left: explorerLayout.occupied + 12, right: side + 12 };

  return (
    <div className="pointer-events-none absolute inset-0 text-slate-200">
      {overlays}

      {/* 上：ツールバー（画面の左端と右のパネルのあいだの真ん中） */}
      <div className="pointer-events-none absolute top-3 flex flex-col items-center gap-2" style={centerStyle}>
        <Toolbar
          t={t}
          experimentLabel={t(EXPERIMENT_LABEL[activeId as ExperimentId] ?? 'experiments.selector.bhShowcase')}
          experimentMenu={experimentMenu}
          edit={editState ? { canUndo: editState.canUndo, canRedo: editState.canRedo, run: edit } : null}
          addMenu={addMenu}
          onResetCamera={() => engine?.dispatch({ type: 'resetCamera' })}
          share={<ShareButton tel={tel} experimentId={activeId as ExperimentId} t={t} />}
          onHide={() => setVisible(false)}
        />
        {sandboxActive && <SandboxBanners tel={tel} t={t} />}
        {/* スケール表示モードの常時表示（SPEC §7） */}
        {scaleMode && (
          <div
            className={`pointer-events-none rounded border px-3 py-1.5 text-sm font-semibold font-mono-num ${
              display === 'real'
                ? 'border-emerald-400/70 bg-emerald-950/70 text-emerald-200'
                : 'border-amber-400/70 bg-amber-950/70 text-amber-200'
            }`}
          >
            {t(display === 'real' ? 'scaleDisplay.currentReal' : 'scaleDisplay.currentExaggerated')}
          </div>
        )}
      </div>

      {/* 右上（右のパネルの左）：軸のガイド（sandbox、ADR 0033） */}
      {sandboxActive && (
        <div className="pointer-events-none absolute top-24" style={{ right: side + 12 }}>
          <AxisGizmo tel={tel} t={t} send={send} />
        </div>
      )}

      {/* 下：時間制御の帯（画面の左端と右のパネルのあいだの真ん中） */}
      {tel.experiment.time && (
        <div className="pointer-events-none absolute bottom-3 flex justify-center" style={centerStyle}>
          <TransportDock
            time={tel.experiment.time}
            t={t}
            dispatch={(action) => engine?.dispatch({ type: 'time', action })}
            leading={sandboxActive ? <DateDock tel={tel} t={t} send={send} /> : undefined}
          />
        </div>
      )}

      {/* シェーダーを裏でコンパイル中（ADR 0053）：画面が黒いあいだの知らせ */}
      {tel.experiment.state?.shaderPending === true && (
        <div role="status" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-slate-950/80 px-4 py-2 text-sm text-slate-200">
          {t('app.shaderPreparing')}
        </div>
      )}

      {/* 右下（右のパネルの左）：操作の説明・エラー */}
      <div
        role={tel.contextLost ? 'alert' : undefined}
        className={`absolute max-w-[18rem] rounded bg-slate-950/70 px-2 py-1 text-right text-[11px] leading-snug ${
          tel.contextLost ? 'text-amber-300' : 'text-slate-400'
        } ${tel.experiment.time ? 'bottom-16' : 'bottom-3'}`}
        style={{ right: side + 12 }}
      >
        {tel.contextLost
          ? t('app.contextLost')
          : tel.error
            ? t('app.runtimeError', { message: tel.error })
            : t(
                sandboxActive
                  ? 'app.controlsHintSandbox'
                  : clocksActive
                    ? 'app.controlsHintClocks'
                    : surface
                      ? 'app.controlsHintSurface'
                      : 'app.controlsHint',
              )}
      </div>

      {/* 左：天体の一覧（エクスプローラー、sandbox だけ。ADR 0055 追記 3） */}
      {sandboxActive && (
        <Explorer layout={explorerLayout} title={t('hud.explorer.label')} t={t}>
          <SandboxExplorer tel={tel} t={t} send={send} />
        </Explorer>
      )}

      {/* 右：設定のパネル（タブ、畳める、幅を変えられる） */}
      <SidePanel layout={sideLayout} tabs={tabs} t={t} />
    </div>
  );
}
