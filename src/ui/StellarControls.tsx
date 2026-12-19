import type { EngineTelemetry } from '../core/types';
import {
  MANUAL_SCALES,
  SCALE_MODES,
  STELLAR_PRESETS,
  TEST_PLANET_RANGE,
} from '../experiments/stellar-evolution/params';
import type { TranslateFn } from '../i18n';
import { stellarFate } from '../physics/phaseTransitions';
import { SOLAR_SYSTEM_PLANETS, TRACK_MASSES, trackByMass, trackMarkers } from '../physics/stellarEvolution';
import { ValueSlider } from './CometControls';
import { HrDiagram } from './HrDiagram';
import { Checkbox, Panel, SubHeading, ToggleButton, Note, ActionButton, MoreHint } from './primitives';
import { Advanced, Level } from './uiPrefs';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
const PLANET_IDS = [...SOLAR_SYSTEM_PLANETS.map((p) => p.id), 'test'] as const;

type SendFn = (name: string, value?: string | number | boolean) => void;

/** 恒星進化の実験の操作パネル（状態は telemetry().state から読む） */
export function StellarControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const mass = typeof s.initialMassSolar === 'number' && TRACK_MASSES.includes(s.initialMassSolar) ? s.initialMassSolar : 1;
  const track = trackByMass(mass)!;
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const scale = s.scale === 'real' ? 'real' : 'exaggerated';
  const auto = s.autoTimeScale !== false;
  const preset = STELLAR_PRESETS.find((p) => p.id === s.preset);
  const fate = stellarFate(mass);
  const note = (key: string) => <Note>{t(key)}</Note>;

  return (
    <Panel title={t('experiments.stellarEvolution.title')}>
      <Advanced>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.stellarEvolution.units')}</p>
      </Advanced>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {STELLAR_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && note(preset.descKey)}

      <SubHeading>{t('stellarEvolution.initialMass')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TRACK_MASSES.map((m) => (
          <ToggleButton key={m} active={mass === m} onClick={() => send('mass', m)}>
            {t('stellarEvolution.massValue', { value: m })}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-300">
        {t(`stellarEvolution.fates.${fate.ruleId}`)}
        {fate.uncertain && <span className="ml-1 text-amber-300">{t('stellarEvolution.certainty.uncertain')}</span>}
      </p>

      <HrDiagram
        mass={mass}
        logL={typeof s.logL === 'number' ? s.logL : 0}
        logTeff={typeof s.logTeff === 'number' ? s.logTeff : 3.76}
        collapsed={s.collapsed === true}
        t={t}
        onSeekAge={(age) => send('seekAge', age)}
        onSelectStage={(marker) => send('stage', marker)}
      />

      <Level min="play">
      <SubHeading>{t('stellarEvolution.playback')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <Checkbox checked={auto} onChange={() => send('autoTimeScale', !auto)} label={t('stellarEvolution.autoTimeScale')} />
      </div>
      </Level>
      <SubHeading>{t('stellarEvolution.jump')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {trackMarkers(track).map((m) => (
          <ToggleButton key={m.marker} active={false} onClick={() => send('stage', m.marker)}>
            {t(`stellarEvolution.markers.${m.marker}`)}
          </ToggleButton>
        ))}
      </div>
      <Advanced>
      <SubHeading>{t('stellarEvolution.manualScale')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {MANUAL_SCALES.map((m) => (
          <ToggleButton key={m.id} active={!auto && s.manualScale === m.scale} onClick={() => send('manualScale', m.scale)}>
            {t(`stellarEvolution.scales.${m.id}`)}
          </ToggleButton>
        ))}
      </div>
      {note('stellarEvolution.timeNote')}
      </Advanced>

      <Level min="play">
      <SubHeading>{t('stellarEvolution.planets')}</SubHeading>
      <ul className="grid grid-cols-2 gap-x-2 text-[11px]">
        {PLANET_IDS.map((id) => {
          const engulfed = s[`planet_${id}`] === 'engulfed';
          return (
            <li key={id} className={engulfed ? 'text-rose-300' : 'text-slate-300'}>
              {t('stellarEvolution.planetLine', {
                name: t(`stellarEvolution.planetNames.${id}`),
                status: t(`stellarEvolution.planetStatus.${engulfed ? 'engulfed' : 'orbiting'}`),
              })}
            </li>
          );
        })}
      </ul>
      <ValueSlider
        label={t('stellarEvolution.testPlanet')}
        range={TEST_PLANET_RANGE}
        value={s.testPlanetAU}
        step={0.01}
        digits={2}
        log
        format={(value) => t('stellarEvolution.auValue', { value })}
        onChange={(v) => send('testPlanetAU', v)}
      />
      {note('stellarEvolution.engulfNote')}

      <SubHeading>{t('stellarEvolution.lensing')}</SubHeading>
      <ActionButton onClick={() => send('approachStar')}>
        {t(s.lensKind === 'black_hole' ? 'stellarEvolution.approachBlackHole' : 'stellarEvolution.approachStar')}
      </ActionButton>
      {note(s.lensKind === 'black_hole' ? 'stellarEvolution.lensNoteBh' : 'stellarEvolution.lensNote')}
      </Level>

      <Advanced>
      <SubHeading>{t('stellarEvolution.scaleMode')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {SCALE_MODES.map((m) => (
          <ToggleButton key={m} active={scale === m} onClick={() => send('scale', m)}>
            {t(`stellarEvolution.scaleModes.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-amber-200/80">{t(`stellarEvolution.scaleNote.${scale}`)}</p>
      </Advanced>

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
