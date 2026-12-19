import { useState } from 'react';
import type { EngineTelemetry, TelemetryValue } from '../core/types';
import {
  COMPACT_BODIES,
  COMPACT_PRESETS,
  MAGNETIC_TILT_RANGE,
  NS_MASS_RANGE,
  NS_RADIUS_RANGE,
  SPIN_RANGE,
  VOLUME_RANGE,
  type CompactBodyId,
  type NumberRange,
} from '../experiments/compact-objects/params';
import type { TranslateFn } from '../i18n';
import { Checkbox, Panel, SubHeading, ToggleButton, Note, MoreHint } from './primitives';
import { Advanced, Level } from './uiPrefs';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
const LOG_STEPS = 1000;

type SendFn = (name: string, value?: string | number | boolean) => void;

function ValueSlider({
  label,
  range,
  value,
  step,
  digits,
  format,
  onChange,
  log = false,
}: {
  label: string;
  range: NumberRange;
  value: TelemetryValue | boolean | undefined;
  step: number;
  digits: number;
  format: (shown: string) => string;
  onChange: (v: number) => void;
  /** 対数目盛り（range.min > 0 のときだけ） */
  log?: boolean;
}) {
  // ドラッグ中はローカルの値を表示（エンジンの状態は 10〜15Hz でしか届かないため）
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? (typeof value === 'number' ? value : range.default);
  const release = () => setDrag(null);
  const span = log ? Math.log(range.max / range.min) : 1;
  return (
    <label className="mt-2 block text-[11px] text-slate-400">
      <span className="flex justify-between gap-2">
        <span>{label}</span>
        <span className="font-mono-num text-slate-100">{format(shown.toFixed(digits))}</span>
      </span>
      <input
        type="range"
        min={log ? 0 : range.min}
        max={log ? LOG_STEPS : range.max}
        step={log ? 1 : step}
        value={log ? Math.round((Math.log(shown / range.min) / span) * LOG_STEPS) : shown}
        aria-label={label}
        className="mt-1 w-full accent-cyan-400"
        onChange={(e) => {
          const raw = Number(e.target.value);
          const v = log ? range.min * Math.exp((raw / LOG_STEPS) * span) : raw;
          setDrag(v);
          onChange(v);
        }}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
    </label>
  );
}

/** コンパクト天体実験の操作パネル（状態は telemetry().state から読む） */
export function CompactControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view: CompactBodyId = (COMPACT_BODIES as readonly string[]).includes(s.view as string)
    ? (s.view as CompactBodyId)
    : 'neutron_star';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const grid = s.grid === true;
  const audio = s.audio === true;
  const earth = s.earthCompare === true;
  const particles = s.ringParticles === true;
  const preset = COMPACT_PRESETS.find((p) => p.id === s.preset);

  return (
    <Panel title={t('experiments.compactObjects.title')}>
      <Advanced>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.compactObjects.units')}</p>
      </Advanced>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {COMPACT_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && <Note>{t(preset.descKey)}</Note>}

      <SubHeading>{t('compactObjects.body')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {COMPACT_BODIES.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`compactObjects.bodies.${v}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(`compactObjects.bodyDesc.${view}`)}</Note>

      <Level min="play">
      {view === 'neutron_star' && (
        <>
          <ValueSlider
            label={t('compactObjects.mass')}
            range={NS_MASS_RANGE}
            value={s.nsMass}
            step={0.01}
            digits={2}
            format={(value) => t('compactObjects.massValue', { value })}
            onChange={(v) => send('nsMass', v)}
          />
          <ValueSlider
            label={t('compactObjects.radius')}
            range={NS_RADIUS_RANGE}
            value={s.nsRadiusKm}
            step={0.1}
            digits={1}
            format={(value) => t('compactObjects.radiusValue', { value })}
            onChange={(v) => send('nsRadiusKm', v)}
          />
          <ValueSlider
            label={t('compactObjects.spin')}
            range={SPIN_RANGE}
            value={s.spinHz}
            step={0.1}
            digits={1}
            log
            format={(value) => t('compactObjects.spinValue', { value })}
            onChange={(v) => send('spinHz', v)}
          />
          <Advanced>
          <ValueSlider
            label={t('compactObjects.magneticTilt')}
            range={MAGNETIC_TILT_RANGE}
            value={s.magneticTiltDeg}
            step={1}
            digits={0}
            format={(value) => t('compactObjects.tiltValue', { value })}
            onChange={(v) => send('magneticTiltDeg', v)}
          />
          <div className="mt-2">
            <Checkbox checked={grid} onChange={() => send('grid', !grid)} label={t('compactObjects.grid')} />
          </div>
          <Note>{t('compactObjects.gridNote')}</Note>
          </Advanced>

          <SubHeading>{t('compactObjects.sound')}</SubHeading>
          <Checkbox checked={audio} onChange={() => send('audio', !audio)} label={t('compactObjects.pulseSound')} />
          <ValueSlider
            label={t('compactObjects.volume')}
            range={VOLUME_RANGE}
            value={s.volume}
            step={0.01}
            digits={2}
            format={(value) => value}
            onChange={(v) => send('volume', v)}
          />
          <Note>{t('compactObjects.soundNote')}</Note>
        </>
      )}

      {view === 'white_dwarf' && (
        <div className="mt-2">
          <Checkbox checked={earth} onChange={() => send('earthCompare', !earth)} label={t('compactObjects.earthCompare')} />
          <Note>{t('compactObjects.earthNote')}</Note>
        </div>
      )}

      {view === 'gas_giant' && (
        <div className="mt-2">
          <Checkbox checked={particles} onChange={() => send('ringParticles', !particles)} label={t('compactObjects.ringParticles')} />
          <Note>{t('compactObjects.ringNote')}</Note>
        </div>
      )}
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
