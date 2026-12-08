import { useState } from 'react';
import type { EngineTelemetry } from '../core/types';
import { PROBE_RANGE, SUN_PRESETS, SUN_VIEWS, type SunViewMode } from '../experiments/sun-showcase/params';
import type { TranslateFn } from '../i18n';
import { Panel, SubHeading, ToggleButton } from './primitives';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
/** 深さプローブの目盛り（中心核の外縁・対流層の底へ跳ぶボタン） */
const PROBE_MARKS = [0, 0.25, 0.713, 1] as const;

/** 太陽実験の操作パネル（状態は telemetry().state から読む） */
export function SunControls({
  tel,
  t,
  send,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: (name: string, value?: string | number | boolean) => void;
}) {
  const s = tel.experiment.state ?? {};
  const view: SunViewMode = (SUN_VIEWS as readonly string[]).includes(s.view as string) ? (s.view as SunViewMode) : 'overview';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const spots = s.spots !== false;
  const corona = s.corona !== false;
  const probe = typeof s.probeRadius === 'number' ? s.probeRadius : PROBE_RANGE.default;
  const preset = SUN_PRESETS.find((p) => p.id === s.preset);
  // ドラッグ中はローカルの値を表示（エンジンの状態は 10〜15Hz でしか届かないため）
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? probe;
  const release = () => setDrag(null);

  return (
    <Panel title={t('experiments.sunShowcase.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.sunShowcase.units')}</p>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {SUN_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(preset.descKey)}</p>}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {SUN_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`sunShowcase.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`sunShowcase.viewDesc.${view}`)}</p>

      {view === 'interior' ? (
        <>
          <label className="mt-2 block text-[11px] text-slate-400">
            <span className="flex justify-between gap-2">
              <span>{t('sunShowcase.probe')}</span>
              <span className="font-mono-num text-slate-100">{t('sunShowcase.probeValue', { value: shown.toFixed(3) })}</span>
            </span>
            <input
              type="range"
              min={PROBE_RANGE.min}
              max={PROBE_RANGE.max}
              step={0.001}
              value={shown}
              aria-label={t('sunShowcase.probe')}
              className="mt-1 w-full accent-cyan-400"
              onChange={(e) => {
                const v = Number(e.target.value);
                setDrag(v);
                send('probeRadius', v);
              }}
              onPointerUp={release}
              onKeyUp={release}
              onBlur={release}
            />
          </label>
          <div className="flex flex-wrap gap-1">
            {PROBE_MARKS.map((m) => (
              <ToggleButton key={m} active={Math.abs(probe - m) < 5e-4} onClick={() => send('probeRadius', m)}>
                {t('sunShowcase.probeValue', { value: String(m) })}
              </ToggleButton>
            ))}
          </div>
          <div className="mt-2">
            <ToggleButton active={false} onClick={() => send('walkRestart')}>
              {t('sunShowcase.restartWalk')}
            </ToggleButton>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('sunShowcase.walkNote')}</p>
        </>
      ) : (
        <>
          <SubHeading>{t('hud.band')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {BANDS.map((b) => (
              <ToggleButton key={b} active={band === b} onClick={() => send('band', b)}>
                {t(`bhShowcase.bands.${b}`)}
              </ToggleButton>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`sunShowcase.bandDesc.${band}`)}</p>
        </>
      )}

      <SubHeading>{t('hud.toneMapping')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TONE_MAPS.map((m) => (
          <ToggleButton key={m} active={toneMapping === m} onClick={() => send('toneMapping', m)}>
            {t(`bhShowcase.toneMaps.${m}`)}
          </ToggleButton>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-1">
        <ToggleButton active={spots} onClick={() => send('spots', !spots)}>
          {`${t('sunShowcase.spots')}: ${t(spots ? 'hud.on' : 'hud.off')}`}
        </ToggleButton>
        {view === 'overview' && (
          <ToggleButton active={corona} onClick={() => send('corona', !corona)}>
            {`${t('sunShowcase.corona')}: ${t(corona ? 'hud.on' : 'hud.off')}`}
          </ToggleButton>
        )}
      </div>
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
    </Panel>
  );
}
