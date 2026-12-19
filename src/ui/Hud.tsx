import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PresetConfig } from '../core/types';
import type { SandboxPresetId } from '../experiments/sandbox/params';
import { EXPERIMENT_LABEL, experimentEntries, presetIcon, type Challenge, type ExperimentId } from './sceneCatalog';
import { HelpDialog, SceneGallery } from './SceneGallery';
import { Modal } from './layout/Modal';
import { QuickToggles, ViewSwitch } from './SandboxQuick';
import { Advanced, DETAIL_LEVELS, Level, useUiPrefs } from './uiPrefs';
import type { CoreEngine } from '../core/engine';
import { formatLoadPercent } from '../core/loadProgress';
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
import { AxisGizmo, DateDock, SandboxBanners, SandboxBodiesTab, SandboxDisplayTab, SandboxExplorer, SandboxTable, SandboxViewTab, TelescopeBadge, TripCard } from './SandboxControls';
import { Explorer, useExplorerLayout } from './layout/Explorer';
import { useSandboxInteraction } from './sandboxMenu';
import { BODY_CLASSES, MAX_BODIES } from '../world/bodies';
import { TransportDock } from './TimeControls';
import { SidePanel, shouldOpenOnSelect, useSideLayout, type SideTab } from './layout/SidePanel';
import { CreditsPanel } from './CreditsPanel';
import { ShaderCompileWhat } from './ShaderCompileWhat';
import { Toolbar } from './layout/Toolbar';
import type { MenuItem } from './contextMenu';
import { CometControls } from './CometControls';
import { CompactControls } from './CompactControls';
import { DualPocketWatch, PocketWatchTrigger, type WatchTargetSelection } from './DualPocketWatch';
import { extractDualWatchData, shouldAutoShowWatch } from './dualWatchModel';
import { formatNumber, formatValue, translateTelemetryString } from './format';
import { KerrControls } from './KerrControls';
import { NbodyControls } from './NbodyControls';
import { Checkbox, Panel, Section, SubHeading, ToggleButton, Note, ActionButton, MoreHint } from './primitives';
import { StellarControls } from './StellarControls';
import { SunControls } from './SunControls';
import { SupernovaControls } from './SupernovaControls';
import { useTelemetry } from './useTelemetry';
import { WormholeControls } from './WormholeControls';

export type { ExperimentId } from './sceneCatalog';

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
    <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.06] py-1 text-xs last:border-b-0">
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono-num font-semibold ${emphasize ? 'text-cyan-200' : 'text-slate-100'}`}>{value}</span>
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
          <p className="pt-1 text-[11px] leading-snug text-slate-400">{t('hud.separationNote')}</p>
        </div>
      </details>
    </Panel>
  );
}

/** 実験の計測値（脱出速度・恒星の年齢など）。実験（サンドボックスは「天体」）タブの最後に */
function ExperimentValuesPanel({ tel, t, collapsible = false }: { tel: EngineTelemetry; t: TranslateFn; collapsible?: boolean }) {
  const entries = Object.entries(tel.experiment.values).filter(([k]) => k !== 'spikeMode');
  if (entries.length === 0) return null;
  const rows = (
    <div className="space-y-0.5">
      {entries.map(([k, v]) => (
        <Row key={k} label={t(`telemetry.${k}`)} value={experimentValueText(k, v, t)} emphasize={EMPHASIZED_KEYS.has(k)} />
      ))}
    </div>
  );
  // サンドボックスでは数値の一覧が長いので、既定で畳む（ADR 0088）
  if (collapsible) {
    return (
      <section className="pointer-events-auto rounded-md border border-slate-700/70 bg-slate-950/80 p-2 shadow-lg backdrop-blur-sm">
        <Section id="values.experiment" title={t('hud.experimentValues')} defaultOpen={false} summary={String(entries.length)}>
          <div className="pt-1">{rows}</div>
        </Section>
      </section>
    );
  }
  return <Panel title={t('hud.experimentValues')}>{rows}</Panel>;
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
        <Note className="mt-2">{t(`modes.desc${mode === 'scale' ? 'Scale' : mode}`)}</Note>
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
        <ActionButton onClick={() => send('fallRestart')}>
          {t('hud.restart')}
        </ActionButton>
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
      <Advanced>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.bhShowcase.units')}</p>
      </Advanced>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {BH_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {presetEntry && <Note>{t(presetEntry.descKey)}</Note>}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BH_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`bhShowcase.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(`bhShowcase.viewDesc.${view}`)}</Note>

      {fallView && <FallControls tel={tel} t={t} send={send} />}
      {/* 時計はどの視点でも置ける（ADR 0014）。カメラを時計に乗せる操作は時計視点だけ */}
      {/* 時計の視点では「見る」でも出す。ほかの視点では時計を置く操作は「遊ぶ」から（ADR 0104 追記） */}
      {view === 'clocks' ? (
        <BhClocksControls tel={tel} t={t} send={send} edit={edit} inClocksView />
      ) : (
        <Level min="play">
          <BhClocksControls tel={tel} t={t} send={send} edit={edit} inClocksView={false} />
        </Level>
      )}

      <Level min="play">
      <SubHeading>{t('hud.blackHoleMass')}</SubHeading>
      <div className="flex flex-col gap-1">
        {BH_MASSES.map((m) => (
          <ToggleButton key={m} active={s.mass === m} onClick={() => send('mass', m)}>
            {t(`bhShowcase.masses.${m}`)}
          </ToggleButton>
        ))}
      </div>
      {fallView && <Note>{t('bhShowcase.massHintFall')}</Note>}
      </Level>

      <Level min="play">
      <SubHeading>{t('hud.band')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BH_BANDS.map((b) => (
          <ToggleButton key={b} active={band === b} onClick={() => send('band', b)}>
            {t(`bhShowcase.bands.${b}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(`bhShowcase.bandDesc.${band}`)}</Note>
      </Level>

      <Advanced>
      <SubHeading>{t('hud.toneMapping')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TONE_MAPS.map((m) => (
          <ToggleButton key={m} active={toneMapping === m} onClick={() => send('toneMapping', m)}>
            {t(`bhShowcase.toneMaps.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(`bhShowcase.toneMapDesc.${toneMapping}`)}</Note>
      </Advanced>

      <Level min="play">
      <SubHeading>{`${t('hud.accretionDisk')} / ${t('hud.showGrid')}`}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <Checkbox checked={disk} onChange={() => send('disk', !disk)} label={t('hud.accretionDisk')} />
        <Advanced>
          <Checkbox checked={grid} onChange={() => send('showGrid', !grid)} label={t('hud.showGrid')} />
        </Advanced>
      </div>
      </Level>
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
      <MoreHint min="play" textKey="ui.detail.more.experiment" />
    </Panel>
  );
}

/** 共有 URL をクリップボードへコピーした結果の案内 */
function ShareNotice({ status, url, onClose, t }: { status: 'copied' | 'failed'; url: string; onClose: () => void; t: TranslateFn }) {
  return (
    <div
      role="status"
      className={`pointer-events-auto flex max-w-sm items-start gap-2 rounded border px-3 py-1.5 text-xs shadow-lg ${
        status === 'copied'
          ? 'border-cyan-400/60 bg-slate-950/90 text-cyan-100'
          : 'border-amber-400/60 bg-slate-950/95 text-amber-200'
      }`}
    >
      <div className="min-w-0 flex-1">
        <p>{t(status === 'copied' ? 'hud.shareCopied' : 'hud.shareFailed')}</p>
        {status === 'failed' && (
          <input
            readOnly
            value={url}
            aria-label={t('hud.shareUrl')}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono-num text-[10px] text-slate-200"
          />
        )}
      </div>
      <button type="button" onClick={onClose} aria-label={t('ui.gallery.close')} className="text-slate-400 hover:text-slate-100">
        ×
      </button>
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
  /** preset：開くときのプリセット（ギャラリーでほかの実験からサンドボックスのプリセットを選んだとき、ADR 0057 §11） */
  onSelectExperiment: (id: ExperimentId, preset?: PresetConfig) => void;
}) {
  const { t, lang, setLang } = useI18n();
  const { detail, setDetail } = useUiPrefs();
  const tel = useTelemetry(engine?.store ?? null);
  const [visible, setVisible] = useState(true);
  const sideLayout = useSideLayout();
  const captureState = useCaptureState(capture);
  const capturing = capture !== null && isCaptureActive(captureState.phase);
  // 窓（ADR 0057）：シーンのギャラリー・操作と遊び方・設定・撮影・情報。やってみようの案内
  const [dialog, setDialog] = useState<'gallery' | 'help' | 'settings' | 'capture' | 'info' | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [shareNotice, setShareNotice] = useState<{ status: 'copied' | 'failed'; url: string } | null>(null);
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const [watchPref, setWatchPref] = useState<'auto' | 'open' | 'closed'>('auto');
  const activeId = tel.experimentId ?? experimentId;
  const activePreset = activeId === 'sandbox' && typeof tel.experiment.state?.preset === 'string' ? tel.experiment.state.preset : null;
  const sceneIdentity = `${activeId}:${activePreset ?? ''}`;
  const prevSceneIdentity = useRef(sceneIdentity);
  useEffect(() => {
    if (prevSceneIdentity.current !== sceneIdentity) {
      prevSceneIdentity.current = sceneIdentity;
      setWatchPref('auto');
    }
  }, [sceneIdentity]);

  // 右のパネルは、選ぶ天体が変わったら開いて「天体」タブに（ADR 0057 §10）
  const selectedId = Number(tel.experiment.state?.selectedId ?? Number.NaN);
  const prevSelected = useRef<number | null>(null);
  const sandboxStanding = tel.experimentId === 'sandbox' && Number(tel.experiment.state?.standOn ?? -1) >= 0;
  const [skyPick, setSkyPick] = useState(false);
  useEffect(() => {
    if (tel.experimentId !== 'sandbox' || !sandboxStanding) setSkyPick(false);
  }, [tel.experimentId, sandboxStanding]);
  useEffect(() => {
    if (!skyPick) return;
    const prev = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';
    return () => {
      document.body.style.cursor = prev;
    };
  }, [skyPick]);
  const prevStanding = useRef<boolean | null>(null);
  const { setCollapsed: setSideCollapsed, setTabId: setSideTab } = sideLayout;
  useEffect(() => {
    const prev = prevSelected.current;
    prevSelected.current = Number.isNaN(selectedId) ? -1 : selectedId;
    if (tel.experimentId !== 'sandbox') return;
    if (shouldOpenOnSelect(prev, selectedId)) {
      setSideCollapsed(false);
      setSideTab('bodies');
    }
  }, [selectedId, tel.experimentId, setSideCollapsed, setSideTab]);

  // 地上に降りたときは右パネルの「観測・環境」タブを先頭に合わせておく（自動では開かない）
  useEffect(() => {
    const prev = prevStanding.current;
    prevStanding.current = sandboxStanding;
    if (prev === false && sandboxStanding) setSideTab('view');
  }, [sandboxStanding, setSideTab]);

  // H キーで HUD の表示／非表示（撮影・鑑賞用）、? キーで操作と遊び方の窓
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'h' || e.key === 'H') setVisible((v) => !v);
      if (e.key === '?') setDialog((d) => (d === 'help' ? null : 'help'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send: SendFn = (name, value) => engine?.dispatch({ type: 'experiment', name, value });
  const isPhase0 = activeId === 'phase0-spike';
  const watchData = extractDualWatchData(tel);
  const watchOpen = watchPref === 'open' || (watchPref === 'auto' && shouldAutoShowWatch(activeId, tel));
  const watchSceneKey = `${sceneIdentity}:${String(tel.experiment.state?.view ?? '')}:${String(tel.experiment.state?.observerMode ?? '')}:${String(tel.experiment.state?.observerBody ?? '')}`;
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
  useSandboxInteraction(engine, tel, t, sandboxActive && !capturing, { active: skyPick, onDone: () => setSkyPick(false) });
  // 左のエクスプローラー：地表・光球に立つあいだは畳む（ADR 0055 追記 3）
  const explorerLayout = useExplorerLayout(
    sandboxActive,
    Number(tel.experiment.state?.standOn ?? -1) >= 0,
    typeof tel.experiment.state?.guidePreset === 'string' ? tel.experiment.state.guidePreset : '',
  );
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
    <Panel title={t('ui.settings.quality')}>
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
        <Note>{t('hud.autoExposure.note')}</Note>
      </div>
      {tel.qualitySource && tel.qualitySource !== 'user' && (
        <p className="mt-1 text-[11px] leading-snug text-slate-400">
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
        <Note>{t('hud.dynamicResolutionDesc')}</Note>
      </div>
    </Panel>
  );
  // ⚙ 設定の窓（ADR 0057 §7）：画質と性能・色の出し方（サンドボックス）・言語・かんたん／くわしく
  const sandboxTone = typeof tel.experiment.state?.toneMapping === 'string' ? tel.experiment.state.toneMapping : 'cinematic';
  const settingsContent = (
    <div className="flex flex-col gap-2">
      <Panel title={t('ui.detail.label')}>
        <div className="flex flex-wrap gap-1">
          {DETAIL_LEVELS.map((d) => (
            <ToggleButton key={d} active={detail === d} onClick={() => setDetail(d)}>
              {t(`ui.detail.${d}`)}
            </ToggleButton>
          ))}
        </div>
        <Note>{t('ui.detail.hint')}</Note>
      </Panel>
      <Panel title={t('ui.settings.language')}>
        <div className="flex flex-wrap gap-1">
          {LANGUAGES.map((l) => (
            <ToggleButton key={l} active={lang === l} onClick={() => setLang(l)}>
              {t(`lang.${l}`)}
            </ToggleButton>
          ))}
        </div>
      </Panel>
      {displayControls}
      {sandboxActive && (
        <Panel title={t('ui.settings.tone')}>
          <div className="flex flex-wrap gap-1">
            {TONE_MAPS.map((m) => (
              <ToggleButton key={m} active={sandboxTone === m} onClick={() => send('toneMapping', m)}>
                {t(`bhShowcase.toneMaps.${m}`)}
              </ToggleButton>
            ))}
          </div>
          <Note>{t(`bhShowcase.toneMapDesc.${sandboxTone === 'scientific' ? 'scientific' : 'cinematic'}`)}</Note>
        </Panel>
      )}
      <Advanced>
        <PerfPanel tel={tel} t={t} />
      </Advanced>
    </div>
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
  // 右のパネル：サンドボックスは「観測・環境（またはシーン・視点）／表示／天体」の 3 タブに整理（撮影・情報は ⋯ メニューからモーダルで開く）
  const tabs: SideTab[] = sandboxActive
    ? [
        {
          id: 'view',
          label: t(sandboxStanding ? 'hud.side.tabs.observe' : 'hud.side.tabs.sceneView'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxViewTab
                tel={tel}
                t={t}
                send={send}
                onOpenGallery={() => setDialog('gallery')}
                skyPick={skyPick}
                onToggleSkyPick={() => setSkyPick((v) => !v)}
              />
              {!sandboxStanding && <Advanced><ExperimentValuesPanel tel={tel} t={t} collapsible /></Advanced>}
            </div>
          ),
        },
        {
          id: 'display',
          label: t('hud.side.tabs.display'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxDisplayTab
                tel={tel}
                t={t}
                send={send}
                pocketWatch={{ open: watchOpen, toggle: () => setWatchPref(watchOpen ? 'closed' : 'open') }}
              />
            </div>
          ),
        },
        {
          id: 'bodies',
          label: t('hud.side.tabs.bodies'),
          content: (
            <div className="flex flex-col gap-2">
              <SandboxBodiesTab tel={tel} t={t} send={send} />
              {clocksPanels}
              {sandboxStanding && <Advanced><ExperimentValuesPanel tel={tel} t={t} collapsible /></Advanced>}
            </div>
          ),
        },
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
      ];

  // シーンのギャラリー（ADR 0057 §11・12）
  const openPreset = (id: SandboxPresetId) => {
    if (sandboxActive) send('preset', id);
    else onSelectExperiment('sandbox', { preset: id });
  };
  const pickPreset = (id: SandboxPresetId) => {
    setChallenge(null);
    setDialog(null);
    openPreset(id);
  };
  const pickExperiment = (id: ExperimentId) => {
    setChallenge(null);
    setDialog(null);
    onSelectExperiment(id);
  };
  const pickChallenge = (c: Challenge) => {
    setDialog(null);
    setChallenge(c);
    openPreset(c.preset);
  };
  const sceneEntry = experimentEntries(true).find((e) => e.id === activeId);
  const presetTitle = activePreset ? t(`sandbox.presets.${activePreset}.title`) : null;
  const sceneLabel = presetTitle && presetTitle !== `sandbox.presets.${activePreset}.title` ? presetTitle : t(EXPERIMENT_LABEL[activeId as ExperimentId] ?? 'experiments.selector.sandbox');
  const sceneIcon = activePreset ? presetIcon(activePreset as SandboxPresetId) : (sceneEntry?.icon ?? '🪐');
  const hintKey = sandboxActive ? 'app.controlsHintSandbox' : clocksActive ? 'app.controlsHintClocks' : surface ? 'app.controlsHintSurface' : 'app.controlsHint';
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
  const copyShareUrl = () => {
    const shareUrl = buildShareUrl(
      `${window.location.origin}${window.location.pathname}`,
      permalinkFromState(activeId as ExperimentId, tel.experiment.state ?? {}),
    );
    const done = (status: 'copied' | 'failed') => {
      setShareNotice({ status, url: shareUrl });
      window.clearTimeout(shareTimer.current);
      if (status === 'copied') shareTimer.current = window.setTimeout(() => setShareNotice(null), 2200);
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
  const moreMenu = (): MenuItem[] => [
    { label: t('hud.shareUrl'), hint: t('hud.shareHint'), action: copyShareUrl },
    ...(capture ? [{ label: `🎬 ${t('hud.side.tabs.capture')}`, action: () => setDialog('capture') }] : []),
    { label: `ℹ️ ${t('hud.side.tabs.info')}`, action: () => setDialog('info') },
    'separator',
    { label: t('hud.hideHud'), shortcut: 'H', action: () => setVisible(false) },
  ];

  const side = sideLayout.occupied;
  const centerStyle = { left: explorerLayout.occupied + 12, right: side + 12 };
  const shaderPending = tel.experiment.state?.shaderPending === true;
  const shaderCompileActive = tel.experiment.state?.shaderCompileActive === true;
  const shaderCompileDone = typeof tel.experiment.state?.shaderCompileDone === 'number' ? tel.experiment.state.shaderCompileDone : 0;
  const shaderCompileTotal = typeof tel.experiment.state?.shaderCompileTotal === 'number' ? tel.experiment.state.shaderCompileTotal : 0;
  const shaderCompilePct = shaderCompileTotal > 0 ? formatLoadPercent(shaderCompileDone / shaderCompileTotal) : 0;

  return (
    <div className="pointer-events-none absolute inset-0 text-slate-200">
      {overlays}

      {/* 上：ツールバー（地上視点では宇宙専用の編集・配置ボタンを隠し、常に 1 段に収める） */}
      <div className="pointer-events-none absolute top-3 flex flex-col items-center gap-2" style={centerStyle}>
        <Toolbar
          t={t}
          sceneLabel={sceneLabel}
          sceneIcon={sceneIcon}
          onOpenGallery={() => setDialog('gallery')}
          viewSwitch={sandboxActive ? <ViewSwitch tel={tel} t={t} send={send} skyPick={skyPick} onToggleSkyPick={() => setSkyPick((v) => !v)} /> : undefined}
          edit={sandboxStanding ? null : editState ? { canUndo: editState.canUndo, canRedo: editState.canRedo, run: edit } : null}
          addMenu={sandboxStanding ? null : addMenu}
          onResetCamera={() => engine?.dispatch({ type: 'resetCamera' })}
          onOpenSettings={() => setDialog('settings')}
          onOpenHelp={() => setDialog('help')}
          moreMenu={moreMenu}
        />
        {shareNotice && <ShareNotice status={shareNotice.status} url={shareNotice.url} onClose={() => setShareNotice(null)} t={t} />}
        {challenge && (
          <div role="status" className="pointer-events-auto flex max-w-xl items-start gap-2 rounded-md border border-amber-300/60 bg-slate-950/90 px-3 py-2 shadow-lg">
            <span className="text-xl leading-none" aria-hidden="true">
              {challenge.icon}
            </span>
            <div className="min-w-0 text-sm leading-snug">
              <div className="font-semibold text-amber-200">
                {t('ui.challenge.label')}：{t(`ui.challenges.${challenge.id}.title`)}
              </div>
              <div className="mt-0.5 text-slate-200">{t(`ui.challenges.${challenge.id}.hint`)}</div>
            </div>
            <button
              type="button"
              onClick={() => setChallenge(null)}
              aria-label={t('ui.challenge.dismiss')}
              title={t('ui.challenge.dismiss')}
              className="ml-1 h-7 w-7 shrink-0 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              ×
            </button>
          </div>
        )}
        {sandboxActive && <SandboxBanners tel={tel} t={t} send={send} />}
        {skyPick && (
          <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-md border border-cyan-400/70 bg-slate-950/90 px-3 py-1.5 text-xs text-cyan-100 shadow-lg">
            <span>🎯 {t('sandbox.telescope.pickBanner')}</span>
            <button
              type="button"
              onClick={() => setSkyPick(false)}
              aria-label={t('ui.gallery.close')}
              className="rounded border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-300 hover:border-slate-500 hover:text-white"
            >
              ×
            </button>
          </div>
        )}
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

      {/* 下：時間制御の帯（画面の左端と右のパネルのあいだの真ん中）。上に開く速さ・日時の窓が右下のボタンの列より手前に出るよう
          重なり順を上げる（ユーザーの指摘 2026-12-19「スライダーが後ろになって使いづらい」）。窓（Modal、z-40）よりは下 */}
      {tel.experiment.time && (
        <div className="pointer-events-none absolute bottom-3 z-20 flex justify-center" style={centerStyle}>
          <TransportDock
            time={tel.experiment.time}
            t={t}
            dispatch={(action) => engine?.dispatch({ type: 'time', action })}
            leading={sandboxActive ? <DateDock tel={tel} t={t} send={send} /> : undefined}
          />
        </div>
      )}

      {/* シェーダーを裏でコンパイル中（ADR 0053）：画面が黒いあいだの知らせ */}
      {shaderPending && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-1/2 w-80 max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-md border border-slate-700/80 bg-slate-950/90 px-4 py-3 text-sm text-slate-200 shadow-lg backdrop-blur-sm"
        >
          <div>{t('app.shaderPreparing')}</div>
          {shaderCompileTotal > 0 ? (
            <>
              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="font-mono-num text-slate-400">
                  {t('app.shaderProgress', { done: shaderCompileDone, total: shaderCompileTotal })}
                </span>
                <span className="font-mono-num text-cyan-300">{shaderCompilePct}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={shaderCompilePct}
                aria-label={t('app.shaderPreparing')}
                className="relative mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div className="h-full rounded-full bg-cyan-400" style={{ width: `${shaderCompilePct}%` }} />
                {shaderCompilePct < 100 && <div className="loading-bar-shimmer pointer-events-none absolute inset-0" aria-hidden="true" />}
              </div>
            </>
          ) : (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
              <div className="loading-bar-indeterminate h-full w-1/3 rounded-full bg-cyan-400/80" />
            </div>
          )}
          <ShaderCompileWhat state={tel.experiment.state} t={t} className="mt-2" />
        </div>
      )}

      {/* 左下（エクスプローラーの右）：デュアル懐中時計・望遠鏡モード中の倍率ミニ HUD */}
      {(sandboxActive || watchData) && (
        <div
          className={`pointer-events-none absolute flex flex-col items-start gap-2 ${tel.experiment.time ? 'bottom-16' : 'bottom-3'}`}
          style={{ left: explorerLayout.occupied + 12 }}
        >
          {watchData &&
            (watchOpen ? (
              <DualPocketWatch
                tel={tel}
                sceneKey={watchSceneKey}
                t={t}
                onCollapse={() => setWatchPref('closed')}
                onSetRate={(log10Rate) => engine?.dispatch({ type: 'time', action: { kind: 'rate', log10Rate } })}
                onSelectTarget={
                  activeId === 'sandbox' || activeId === 'bh-showcase'
                    ? (slot: 'left' | 'right', target: WatchTargetSelection) => {
                        if (target.kind === 'body') {
                          send(
                            'watchTarget',
                            target.radiusRs !== undefined
                              ? { slot, kind: 'body', id: target.id, radiusRs: target.radiusRs }
                              : { slot, kind: 'body', id: target.id },
                          );
                        } else {
                          send('watchTarget', { slot, ...target });
                        }
                      }
                    : undefined
                }
              />
            ) : (
              (watchData.strong || activeId !== 'sandbox') && (
                <PocketWatchTrigger onOpen={() => setWatchPref('open')} t={t} />
              )
            ))}
          {sandboxActive && <TelescopeBadge tel={tel} t={t} send={send} floating />}
          {sandboxActive && <TripCard tel={tel} t={t} />}
        </div>
      )}

      {/* 右下（右のパネルの左）：裏のシェーダー準備進捗・表示のボタン（サンドボックス）・エラー（ADR 0057 §8）。操作の説明はツールバーの「? 操作」と ? キー */}
      <div
        className={`absolute flex flex-col items-end gap-1.5 ${tel.experiment.time ? 'bottom-16' : 'bottom-3'}`}
        style={{ right: side + 12 }}
      >
        {!shaderPending && shaderCompileActive && shaderCompileTotal > 0 && (
          <PrewarmChip done={shaderCompileDone} total={shaderCompileTotal} pct={shaderCompilePct} t={t}>
            <ShaderCompileWhat state={tel.experiment.state} t={t} className="mt-1.5" />
          </PrewarmChip>
        )}
        {(tel.contextLost || tel.error) && (
          <div role="alert" className="max-w-[18rem] rounded bg-slate-950/80 px-2 py-1 text-right text-xs leading-snug text-amber-300">
            {tel.contextLost ? t('app.contextLost') : t('app.runtimeError', { message: tel.error ?? '' })}
          </div>
        )}
        {sandboxActive && <QuickToggles tel={tel} t={t} send={send} />}
      </div>

      {/* 左：天体の一覧（エクスプローラー、sandbox だけ。ADR 0055 追記 3） */}
      {sandboxActive && (
        <Explorer layout={explorerLayout} title={t('hud.explorer.label')} t={t}>
          <SandboxExplorer tel={tel} t={t} send={send} />
        </Explorer>
      )}

      {/* 右：設定のパネル（タブ、畳める、幅を変えられる） */}
      <SidePanel layout={sideLayout} tabs={tabs} t={t} />

      {/* 窓（ADR 0057）：シーンのギャラリー・操作と遊び方・設定 */}
      {dialog === 'gallery' && (
        <SceneGallery
          t={t}
          activeId={activeId as ExperimentId}
          activePreset={activePreset}
          onClose={() => setDialog(null)}
          onPreset={pickPreset}
          onExperiment={pickExperiment}
          onChallenge={pickChallenge}
        />
      )}
      {dialog === 'help' && <HelpDialog t={t} hintKeys={sandboxActive ? [hintKey, 'sandbox.addHint'] : [hintKey]} onClose={() => setDialog(null)} onChallenge={pickChallenge} />}
      {dialog === 'settings' && (
        <Modal title={t('ui.settings.title')} onClose={() => setDialog(null)} closeLabel={t('ui.settings.close')}>
          {settingsContent}
        </Modal>
      )}
      {dialog === 'capture' && capture && (
        <Modal title={t('hud.side.tabs.capture')} onClose={() => setDialog(null)} closeLabel={t('ui.settings.close')} wide>
          <CapturePanel controller={capture} tel={tel} t={t} />
        </Modal>
      )}
      {dialog === 'info' && (
        <Modal title={t('hud.side.tabs.info')} onClose={() => setDialog(null)} closeLabel={t('ui.settings.close')} wide>
          <div className="flex flex-col gap-2">
            <InfoPanel tel={tel} t={t} i18nBase={i18nBase} />
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * 裏のシェーダー準備の進捗（ユーザーの指摘 2026-12-19「一番見せたい領域を隠していて邪魔」）：ふだんは 1 行の小さな札（細い棒と件数）。
 * 押すと「何を」コンパイルしているかを開く
 */
function PrewarmChip({ done, total, pct, t, children }: { done: number; total: number; pct: number; t: TranslateFn; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div role="status" aria-live="polite" className={`rounded-md border border-slate-700/60 bg-slate-950/70 shadow backdrop-blur-sm ${open ? 'w-60 px-3 py-2' : 'px-2 py-1'}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={t('app.shaderPrewarmingDetail')}
        className="flex w-full items-center gap-2 text-[10px] text-slate-400 hover:text-slate-200"
      >
        <span className={open ? 'truncate text-[11px] text-slate-300' : 'shrink-0'}>{open ? t('app.shaderPrewarming') : t('app.shaderPrewarmingShort')}</span>
        <span
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={t('app.shaderPrewarming')}
          className={`relative h-1 overflow-hidden rounded-full bg-slate-800 ${open ? 'hidden' : 'w-12'}`}
        >
          <span className="block h-full rounded-full bg-cyan-400/80" style={{ width: `${pct}%` }} />
        </span>
        <span className="ml-auto shrink-0 font-mono-num text-cyan-300/90">{t('app.shaderProgress', { done, total })}</span>
      </button>
      {open && (
        <>
          <div className="relative mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
            <div className="h-full rounded-full bg-cyan-400" style={{ width: `${pct}%` }} />
          </div>
          {children}
        </>
      )}
    </div>
  );
}
