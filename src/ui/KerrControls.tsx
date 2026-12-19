import { useState } from 'react';
import type { EngineTelemetry } from '../core/types';
import { logSliderToRadius, radiusToLogSlider } from '../experiments/bh-showcase/params';
import { KERR_OBSERVER_MODES, KERR_PRESETS, TILT_RANGE, orbitRadiusRange } from '../experiments/kerr-bh/params';
import type { TranslateFn } from '../i18n';
import { KERR_SPIN_MAX } from '../physics/kerr';
import { Checkbox, Panel, SubHeading, ToggleButton, Note, MoreHint } from './primitives';
import { Advanced, Level } from './uiPrefs';

const SLIDER_STEPS = 1000;
const MASSES = ['stellar', 'sgrA', 'supermassive'] as const;
const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;

/** ドラッグ中はローカルの値を表示するスライダー（エンジンの状態は 10〜15Hz でしか届かないため） */
function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onInput,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;
  const release = () => setDrag(null);
  return (
    <label className="mt-2 block text-[11px] text-slate-400">
      <span className="flex justify-between gap-2">
        <span>{label}</span>
        <span className="font-mono-num text-slate-100">{format(shown)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        aria-label={label}
        className="mt-1 w-full accent-cyan-400"
        onChange={(e) => {
          const v = Number(e.target.value);
          setDrag(v);
          onInput(v);
        }}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
    </label>
  );
}

/** カー・ブラックホール実験の操作パネル（状態は telemetry().state から読む） */
export function KerrControls({
  tel,
  t,
  send,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: (name: string, value?: string | number | boolean) => void;
}) {
  const s = tel.experiment.state ?? {};
  const mode = s.view === 'prograde' ? 'prograde' : 'zamo';
  const spin = typeof s.spin === 'number' ? s.spin : KERR_SPIN_MAX;
  const tilt = typeof s.tiltDeg === 'number' ? s.tiltDeg : 0;
  const range = orbitRadiusRange(spin);
  const orbit = typeof s.orbitRadius === 'number' ? s.orbitRadius : range.default;
  const jet = s.jet === true;
  const disk = s.disk !== false;
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const preset = KERR_PRESETS.find((p) => p.id === s.preset);
  return (
    <Panel title={t('experiments.kerrBh.title')}>
      <Advanced>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.kerrBh.units')}</p>
      </Advanced>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {KERR_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && <Note>{t(preset.descKey)}</Note>}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {KERR_OBSERVER_MODES.map((m) => (
          <ToggleButton key={m} active={mode === m} onClick={() => send('view', m)}>
            {t(`kerrBh.observers.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(`kerrBh.observerDesc.${mode}`)}</Note>
      <Level min="play">
      {mode === 'prograde' && (
        <Slider
          label={t('kerrBh.orbitRadius')}
          value={Math.round(radiusToLogSlider(range, orbit) * SLIDER_STEPS)}
          min={0}
          max={SLIDER_STEPS}
          step={1}
          format={(v) => t('kerrBh.orbitRadiusValue', { value: logSliderToRadius(range, v / SLIDER_STEPS).toFixed(3) })}
          onInput={(v) => send('orbitRadius', logSliderToRadius(range, v / SLIDER_STEPS))}
        />
      )}

      <Slider
        label={t('kerrBh.spin')}
        value={spin}
        min={0}
        max={KERR_SPIN_MAX}
        step={0.001}
        format={(v) => v.toFixed(3)}
        onInput={(v) => send('spin', v)}
      />
      <Advanced>
      <Slider
        label={t('kerrBh.tilt')}
        value={tilt}
        min={TILT_RANGE.min}
        max={TILT_RANGE.max}
        step={0.5}
        format={(v) => `${v.toFixed(1)}°`}
        onInput={(v) => send('tiltDeg', v)}
      />
      </Advanced>

      <div className="mt-2 flex flex-wrap gap-1">
        <Checkbox checked={disk} onChange={() => send('disk', !disk)} label={t('hud.accretionDisk')} />
        <Checkbox checked={jet} onChange={() => send('jet', !jet)} label={t('kerrBh.jet')} />
      </div>
      {jet && spin === 0 && <p className="mt-1 text-[11px] leading-snug text-amber-300">{t('kerrBh.jetNeedsSpin')}</p>}

      <SubHeading>{t('hud.blackHoleMass')}</SubHeading>
      <div className="flex flex-col gap-1">
        {MASSES.map((m) => (
          <ToggleButton key={m} active={s.mass === m} onClick={() => send('mass', m)}>
            {t(`bhShowcase.masses.${m}`)}
          </ToggleButton>
        ))}
      </div>
      </Level>

      <Level min="play">
      <SubHeading>{t('hud.band')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BANDS.map((b) => (
          <ToggleButton key={b} active={band === b} onClick={() => send('band', b)}>
            {t(`bhShowcase.bands.${b}`)}
          </ToggleButton>
        ))}
      </div>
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
      </Advanced>
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
      <MoreHint min="play" textKey="ui.detail.more.experiment" />
    </Panel>
  );
}
