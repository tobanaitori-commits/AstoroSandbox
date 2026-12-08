import { useEffect, useState, type ReactNode } from 'react';
import type { CoreEngine } from '../core/engine';
import type { ConfidenceBadge, EngineTelemetry, QualityPreset, TelemetryValue } from '../core/types';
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
const BH_VIEWS = ['overview', 'surface'] as const;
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

function experimentValueText(key: string, v: TelemetryValue, t: TranslateFn): string {
  if (typeof v === 'string') {
    if (key === 'spikeMode') return t(`modes.${v}`);
    if (key === 'displayMode') return t(`scaleDisplay.${v}`);
    if (key === 'cameraPreset') return t(`presets.${v}`);
    if (key === 'observerKind') return t(`bhShowcase.observer.${v}`);
  }
  return formatValue(v);
}

const EMPHASIZED_KEYS = new Set(['clockRate', 'localBeta', 'gForward']);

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
function BhShowcaseControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view = s.view === 'surface' ? 'surface' : 'overview';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const disk = s.disk !== false;
  const grid = s.showGrid === true;
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  return (
    <Panel title={t('experiments.bhShowcase.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.bhShowcase.units')}</p>
      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BH_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`bhShowcase.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`bhShowcase.viewDesc.${view}`)}</p>

      <SubHeading>{t('hud.blackHoleMass')}</SubHeading>
      <div className="flex flex-col gap-1">
        {BH_MASSES.map((m) => (
          <ToggleButton key={m} active={s.mass === m} onClick={() => send('mass', m)}>
            {t(`bhShowcase.masses.${m}`)}
          </ToggleButton>
        ))}
      </div>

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
  const surface = tel.experiment.state?.view === 'surface';

  if (!visible) {
    return (
      <div className="pointer-events-none absolute inset-0 p-3">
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
