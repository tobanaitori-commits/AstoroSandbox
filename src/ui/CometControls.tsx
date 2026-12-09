import { useState } from 'react';
import type { EngineTelemetry, TelemetryValue } from '../core/types';
import {
  CH_ANGLE_RANGE,
  CH_STRENGTH_RANGE,
  COMET_PRESETS,
  COMET_VIEWS,
  DUST_BETA_RANGE,
  SL9_STRENGTH_RANGE,
  SUN_DISTANCE_RANGE,
  type CometViewId,
  type NumberRange,
} from '../experiments/comet-showcase/params';
import type { TranslateFn } from '../i18n';
import { Panel, SubHeading, ToggleButton } from './primitives';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
const LOG_STEPS = 1000;

type SendFn = (name: string, value?: string | number | boolean) => void;

export function ValueSlider({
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
  value: TelemetryValue | undefined;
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

/** 彗星・衝突の実験の操作パネル（状態は telemetry().state から読む） */
export function CometControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view: CometViewId = (COMET_VIEWS as readonly string[]).includes(s.view as string) ? (s.view as CometViewId) : 'earth_comet';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const playing = s.playing !== false;
  const auto = s.autoTimeScale !== false;
  const roche = s.rocheGuide !== false;
  const preset = COMET_PRESETS.find((p) => p.id === s.preset);
  const onOff = (label: string, on: boolean) => `${label}: ${t(on ? 'hud.on' : 'hud.off')}`;
  const timed = view === 'sl9' || view === 'chelyabinsk';
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;

  return (
    <Panel title={t('experiments.cometShowcase.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.cometShowcase.units')}</p>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {COMET_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && note(preset.descKey)}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {COMET_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`cometShowcase.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      {note(`cometShowcase.viewDesc.${view}`)}

      <SubHeading>{t('cometShowcase.playback')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={playing} onClick={() => send('play', !playing)}>
          {t(playing ? 'hud.pause' : 'hud.play')}
        </ToggleButton>
        <ToggleButton active={false} onClick={() => send('replay')}>
          {t('cometShowcase.replay')}
        </ToggleButton>
        {timed && (
          <ToggleButton active={auto} onClick={() => send('autoTimeScale', !auto)}>
            {onOff(t('cometShowcase.autoTimeScale'), auto)}
          </ToggleButton>
        )}
      </div>
      {timed && note('cometShowcase.autoTimeScaleNote')}

      {(view === 'earth_comet' || view === 'surface_comet') && (
        <>
          <ValueSlider
            label={t('cometShowcase.betaDust')}
            range={DUST_BETA_RANGE}
            value={s.betaDust}
            step={0.01}
            digits={2}
            format={(value) => value}
            onChange={(v) => send('betaDust', v)}
          />
          <ValueSlider
            label={t('cometShowcase.sunDistance')}
            range={SUN_DISTANCE_RANGE}
            value={s.sunDistanceAu}
            step={0.01}
            digits={2}
            log
            format={(value) => t('cometShowcase.sunDistanceValue', { value })}
            onChange={(v) => send('sunDistanceAu', v)}
          />
          {note('cometShowcase.tailNote')}
        </>
      )}

      {view === 'sl9' && (
        <>
          <ValueSlider
            label={t('cometShowcase.sl9Strength')}
            range={SL9_STRENGTH_RANGE}
            value={s.sl9StrengthPa}
            step={1}
            digits={0}
            log
            format={(value) => t('cometShowcase.pascalValue', { value })}
            onChange={(v) => send('sl9StrengthPa', v)}
          />
          {note('cometShowcase.sl9StrengthNote')}
          <div className="mt-2">
            <ToggleButton active={roche} onClick={() => send('rocheGuide', !roche)}>
              {onOff(t('cometShowcase.rocheGuide'), roche)}
            </ToggleButton>
          </div>
        </>
      )}

      {view === 'chelyabinsk' && (
        <>
          <ValueSlider
            label={t('cometShowcase.entryAngle')}
            range={CH_ANGLE_RANGE}
            value={s.entryAngleDeg}
            step={0.1}
            digits={1}
            format={(value) => t('cometShowcase.degreeValue', { value })}
            onChange={(v) => send('entryAngleDeg', v)}
          />
          <ValueSlider
            label={t('cometShowcase.strength')}
            range={CH_STRENGTH_RANGE}
            value={s.strengthMPa}
            step={0.1}
            digits={1}
            log
            format={(value) => t('cometShowcase.megapascalValue', { value })}
            onChange={(v) => send('strengthMPa', v)}
          />
          {note('cometShowcase.entryNote')}
        </>
      )}

      <SubHeading>{t('hud.band')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BANDS.map((b) => (
          <ToggleButton key={b} active={band === b} onClick={() => send('band', b)}>
            {t(`bhShowcase.bands.${b}`)}
          </ToggleButton>
        ))}
      </div>

      <SubHeading>{t('hud.toneMapping')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TONE_MAPS.map((m) => (
          <ToggleButton key={m} active={toneMapping === m} onClick={() => send('toneMapping', m)}>
            {t(`bhShowcase.toneMaps.${m}`)}
          </ToggleButton>
        ))}
      </div>
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
    </Panel>
  );
}
