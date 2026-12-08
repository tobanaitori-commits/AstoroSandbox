import { useState, type ReactNode } from 'react';
import type { CoreEngine } from '../core/engine';
import type { ConfidenceBadge, EngineTelemetry, QualityPreset, TelemetryValue } from '../core/types';
import { LANGUAGES, useI18n, type TranslateFn } from '../i18n';
import { formatNumber, formatValue } from './format';
import { useTelemetry } from './useTelemetry';

const SPIKE_MODES = ['A', 'B', 'C', 'scale'] as const;
const QUALITIES: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
const PRESETS = ['nearNeutronStar', 'intermediate', 'nearSupergiant'] as const;

const BADGE_STYLE: Record<ConfidenceBadge, string> = {
  OBSERVED: 'border-sky-400/60 text-sky-300 bg-sky-950/60',
  ESTABLISHED: 'border-emerald-400/60 text-emerald-300 bg-emerald-950/60',
  APPROXIMATION: 'border-amber-400/60 text-amber-300 bg-amber-950/60',
  THEORETICAL: 'border-fuchsia-400/60 text-fuchsia-300 bg-fuchsia-950/60',
};

export function BadgeChip({ badge, t }: { badge: ConfidenceBadge; t: TranslateFn }) {
  return (
    <span className={`inline-block shrink-0 rounded border px-1 py-px text-[10px] leading-tight font-mono-num ${BADGE_STYLE[badge]}`}>
      [{t(`badgeLevels.${badge}`)}]
    </span>
  );
}

function Panel({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section
      className={`pointer-events-auto rounded-md border border-slate-700/70 bg-slate-950/80 p-3 shadow-lg backdrop-blur-sm ${className}`}
    >
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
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
  }
  return formatValue(v);
}

function TelemetryPanel({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const entries = Object.entries(tel.experiment.values).filter(([k]) => k !== 'spikeMode');
  return (
    <Panel title={t('hud.telemetry')} className="w-[22rem]">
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
            <Row key={k} label={t(`telemetry.${k}`)} value={experimentValueText(k, v, t)} />
          ))}
        </div>
      )}
    </Panel>
  );
}

export function Hud({ engine }: { engine: CoreEngine | null }) {
  const { t, lang, setLang } = useI18n();
  const tel = useTelemetry(engine?.store ?? null);
  const [showGrid, setShowGrid] = useState(true);
  const values = tel.experiment.values;
  const mode = typeof values.spikeMode === 'string' ? values.spikeMode : 'B';
  const display = values.displayMode === 'exaggerated' ? 'exaggerated' : 'real';

  const send = (name: string, value?: string | number | boolean) => engine?.dispatch({ type: 'experiment', name, value });

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 text-slate-200">
      <div className="flex items-start justify-between gap-3">
        {/* 左上：タイトル・モード・品質・言語 */}
        <div className="flex max-w-[24rem] flex-col gap-3">
          <Panel title={`${t('app.title')} — ${t('app.subtitle')}`}>
            <p className="mb-2 text-xs text-slate-300">{t('experiments.phase0Spike.title')}</p>
            <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.phase0Spike.units')}</p>
            <h3 className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">{t('hud.mode')}</h3>
            <div className="flex flex-col gap-1">
              {SPIKE_MODES.map((m) => (
                <ToggleButton key={m} active={mode === m} onClick={() => send('spikeMode', m)}>
                  {t(`modes.${m}`)}
                </ToggleButton>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-snug text-slate-400">
              {t(`modes.desc${mode === 'scale' ? 'Scale' : mode}`)}
            </p>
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
              <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-slate-500">{t('hud.scaleDisplay')}</h3>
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

        {/* 中央上：スケール表示モードの常時表示（SPEC §7） */}
        {mode === 'scale' && (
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

        {/* 右上：テレメトリ */}
        <TelemetryPanel tel={tel} t={t} />
      </div>

      <div className="flex items-end justify-between gap-3">
        {/* 左下：信頼度バッジ */}
        <Panel title={t('hud.badges')} className="max-w-[34rem]">
          <ul className="space-y-1">
            {tel.experiment.badges.map((b) => (
              <li key={b.elementKey} className="flex items-start gap-2 text-xs">
                <BadgeChip badge={b.badge} t={t} />
                <span className="text-slate-300">{t(b.elementKey)}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="rounded bg-slate-950/70 px-2 py-1 text-[11px] text-slate-400">
          {tel.error ? t('app.runtimeError', { message: tel.error }) : t('app.controlsHint')}
        </div>
      </div>
    </div>
  );
}
