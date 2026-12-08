import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CoreEngine } from '../core/engine';
import { buildShareUrl, permalinkFromState } from '../core/permalink';
import type { ConfidenceBadge, EngineTelemetry, QualityPreset, TelemetryValue } from '../core/types';
import {
  BH_PRESETS,
  INFALL_START_RANGE,
  SPLIT_START_RANGE,
  logSliderToRadius,
  radiusToLogSlider,
} from '../experiments/bh-showcase/params';
import { LANGUAGES, useI18n, type TranslateFn } from '../i18n';
import { formatNumber, formatValue } from './format';
import { useTelemetry } from './useTelemetry';

export type ExperimentId = 'bh-showcase' | 'phase0-spike';
export const EXPERIMENT_IDS: readonly ExperimentId[] = ['bh-showcase', 'phase0-spike'];
const EXPERIMENT_LABEL: Record<ExperimentId, string> = {
  'bh-showcase': 'experiments.selector.bhShowcase',
  'phase0-spike': 'experiments.selector.phase0',
};

const SPIKE_MODES = ['A', 'B', 'C', 'scale'] as const;
const QUALITIES: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
const PRESETS = ['nearNeutronStar', 'intermediate', 'nearSupergiant'] as const;
const BH_VIEWS = ['overview', 'surface', 'infall', 'split'] as const;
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

function Panel({
  title,
  children,
  className = '',
  action,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <section
      className={`pointer-events-auto rounded-md border border-slate-700/70 bg-slate-950/80 p-3 shadow-lg backdrop-blur-sm ${className}`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function ToggleButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded border px-2 py-1 text-left text-xs transition-colors ${
        active
          ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100'
          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100'
      }`}
    >
      {children}
    </button>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-slate-500 first:mt-0">{children}</h3>;
}

function Row({ label, value, emphasize = false }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono-num ${emphasize ? 'text-cyan-200' : 'text-slate-100'}`}>{value}</span>
    </div>
  );
}

/**
 * 実験が出す文字列値のうち '@' で始まるものは i18n キー（'@key|name=value|…' で差し込み値を渡せる）。
 * 例：'@bhShowcase.undefinedInside.clock'、'@bhShowcase.blueshiftDiverged|max=1000'
 */
function translateTelemetryString(v: string, t: TranslateFn): string {
  const [key, ...pairs] = v.slice(1).split('|');
  const vars: Record<string, string> = {};
  for (const p of pairs) {
    const i = p.indexOf('=');
    if (i > 0) vars[p.slice(0, i)] = p.slice(i + 1);
  }
  return t(key, vars);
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
]);

function TelemetryPanel({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const entries = Object.entries(tel.experiment.values).filter(([k]) => k !== 'spikeMode');
  return (
    <Panel title={t('hud.telemetry')} className="w-[23rem] min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-0.5">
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
      {entries.length > 0 && (
        <div className="mt-2 space-y-0.5 border-t border-slate-800 pt-2">
          <h3 className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">{t('hud.experimentValues')}</h3>
          {entries.map(([k, v]) => (
            <Row key={k} label={t(`telemetry.${k}`)} value={experimentValueText(k, v, t)} emphasize={EMPHASIZED_KEYS.has(k)} />
          ))}
        </div>
      )}
    </Panel>
  );
}

type SendFn = (name: string, value?: string | number | boolean) => void;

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
  const playing = s.fallPlaying === true;
  const singularity = s.singularity === true;
  // ドラッグ中はローカルの値を表示（エンジンの状態は 10〜15Hz でしか届かないため）
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? r0;
  return (
    <>
      <SubHeading>{t('hud.fallControls')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={playing} onClick={() => send('fallPlay', !playing)}>
          {t(playing ? 'hud.pause' : 'hud.play')}
        </ToggleButton>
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

function BhShowcaseControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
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
        <ToggleButton active={disk} onClick={() => send('disk', !disk)}>
          {`${t('hud.accretionDisk')}: ${t(disk ? 'hud.on' : 'hud.off')}`}
        </ToggleButton>
        <ToggleButton active={grid} onClick={() => send('showGrid', !grid)}>
          {`${t('hud.showGrid')}: ${t(grid ? 'hud.on' : 'hud.off')}`}
        </ToggleButton>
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
    <div className="mt-2">
      <ToggleButton active={status === 'copied'} onClick={copy}>
        {t(status === 'copied' ? 'hud.shareCopied' : 'hud.shareUrl')}
      </ToggleButton>
      <span role="status" className="sr-only">
        {status === 'copied' ? t('hud.shareCopied') : ''}
      </span>
      {status === 'failed' && (
        <div className="mt-1 text-[11px] leading-snug text-amber-300">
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

/** 画面分割：中央の仕切り線と、画面上部の左右ラベル（ホバリング vs 自由落下の比較値） */
function SplitOverlay({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const v = tel.experiment.values;
  const text = (x: TelemetryValue | undefined) => (typeof x === 'string' && x.startsWith('@') ? translateTelemetryString(x, t) : num(x));
  const inside = tel.experiment.state?.insideHorizon === true;
  const beta = v.localBetaRaindrop ?? v.localBeta;
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200/60 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
      <div className="absolute right-1/2 top-3 mr-3 max-w-[18rem] rounded border border-sky-400/50 bg-slate-950/75 px-2 py-1 text-right text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-sky-200">{t('bhShowcase.split.leftTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(v.hoverRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.hoverProperTimeS) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.blueshift', { g: text(v.hoverBlueshift) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.accel', { a: num(v.hoverAccelG) })}</div>
      </div>
      <div className="absolute left-1/2 top-3 ml-3 max-w-[18rem] rounded border border-amber-400/50 bg-slate-950/75 px-2 py-1 text-[11px] leading-snug text-slate-200">
        <div className="font-semibold text-amber-200">{t('bhShowcase.split.rightTitle')}</div>
        <div className="font-mono-num">{t('bhShowcase.split.radius', { r: num(v.fallRadiusRs) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.tau', { tau: num(v.fallProperTimeS) })}</div>
        <div className="font-mono-num">{t('bhShowcase.split.beta', { beta: num(beta), frame: text(v.betaReference) })}</div>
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
  experimentId,
  onSelectExperiment,
}: {
  engine: CoreEngine | null;
  experimentId: ExperimentId;
  onSelectExperiment: (id: ExperimentId) => void;
}) {
  const { t, lang, setLang } = useI18n();
  const tel = useTelemetry(engine?.store ?? null);
  const [visible, setVisible] = useState(true);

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
  const surface = bhView === 'surface' || bhView === 'infall' || bhView === 'split';
  const overlays = (
    <>
      {bhView === 'split' && <SplitOverlay tel={tel} t={t} />}
      {!isPhase0 && tel.experiment.state?.singularity === true && <SingularityBanner t={t} />}
    </>
  );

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

  return (
    <div className="pointer-events-none absolute inset-0 flex justify-between gap-3 p-3 text-slate-200">
      {overlays}
      {/* 左列：操作パネル（スクロール可）＋ 信頼度バッジ（重なり防止） */}
      <div className="pointer-events-none flex h-full max-w-[24rem] flex-col justify-between gap-3 overflow-hidden">
        <div className="pointer-events-none flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
          <Panel
            title={`${t('app.title')} — ${t('app.subtitle')}`}
            action={
              <button
                type="button"
                onClick={() => setVisible(false)}
                className="rounded border border-slate-700 px-1.5 py-px text-[10px] text-slate-400 hover:border-slate-500 hover:text-slate-100"
              >
                {t('hud.hideHud')}
              </button>
            }
          >
            <SubHeading>{t('hud.experiment')}</SubHeading>
            <div className="flex flex-wrap gap-1">
              {EXPERIMENT_IDS.map((id) => (
                <ToggleButton key={id} active={activeId === id} onClick={() => onSelectExperiment(id)}>
                  {t(EXPERIMENT_LABEL[id])}
                </ToggleButton>
              ))}
            </div>
          </Panel>

          {isPhase0 ? <Phase0Controls tel={tel} t={t} send={send} /> : <BhShowcaseControls tel={tel} t={t} send={send} />}

          <Panel title={`${t('hud.quality')} / ${t('hud.language')}`}>
            <div className="flex flex-wrap gap-1">
              {QUALITIES.map((q) => (
                <ToggleButton key={q} active={tel.quality === q} onClick={() => engine?.dispatch({ type: 'setQuality', quality: q })}>
                  {t(`quality.${q}`)}
                </ToggleButton>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {LANGUAGES.map((l) => (
                <ToggleButton key={l} active={lang === l} onClick={() => setLang(l)}>
                  {t(`lang.${l}`)}
                </ToggleButton>
              ))}
              <ToggleButton active={false} onClick={() => engine?.dispatch({ type: 'resetCamera' })}>
                {t('hud.resetCamera')}
              </ToggleButton>
            </div>
            <div className="mt-2">
              <ToggleButton
                active={tel.dynamicResolution}
                onClick={() => engine?.dispatch({ type: 'setDynamicResolution', enabled: !tel.dynamicResolution })}
              >
                {`${t('hud.dynamicResolution')}: ${t(tel.dynamicResolution ? 'hud.enabled' : 'hud.disabled')}`}
              </ToggleButton>
              <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('hud.dynamicResolutionDesc')}</p>
            </div>
            <ShareButton tel={tel} experimentId={activeId as ExperimentId} t={t} />
          </Panel>
        </div>

        {/* 左下：信頼度バッジ */}
        <Panel title={t('hud.badges')} className="max-h-[28vh] max-w-[24rem] shrink-0 overflow-y-auto">
          <ul className="space-y-1">
            {tel.experiment.badges.map((b) => (
              <li key={b.elementKey} className="flex items-start gap-2 text-xs">
                <BadgeChip badge={b.badge} t={t} />
                <span className="text-slate-300">{t(b.elementKey)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      {/* 中央上：スケール表示モードの常時表示（SPEC §7） */}
      {scaleMode && (
        <div
          className={`pointer-events-none self-start rounded border px-3 py-1.5 text-sm font-semibold font-mono-num ${
            display === 'real'
              ? 'border-emerald-400/70 bg-emerald-950/70 text-emerald-200'
              : 'border-amber-400/70 bg-amber-950/70 text-amber-200'
          }`}
        >
          {t(display === 'real' ? 'scaleDisplay.currentReal' : 'scaleDisplay.currentExaggerated')}
        </div>
      )}

      {/* 右列：テレメトリ ＋ 操作ヒント */}
      <div className="pointer-events-none flex h-full flex-col items-end justify-between gap-3 overflow-hidden">
        <TelemetryPanel tel={tel} t={t} />
        <div
          role={tel.contextLost ? 'alert' : undefined}
          className={`shrink-0 rounded bg-slate-950/70 px-2 py-1 text-[11px] ${tel.contextLost ? 'text-amber-300' : 'text-slate-400'}`}
        >
          {tel.contextLost
            ? t('app.contextLost')
            : tel.error
              ? t('app.runtimeError', { message: tel.error })
              : t(surface ? 'app.controlsHintSurface' : 'app.controlsHint')}
        </div>
      </div>
    </div>
  );
}
