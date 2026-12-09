import type { EngineTelemetry } from '../core/types';
import {
  BH_MASS_RANGE,
  C_OVER_V_RANGE,
  MASS_RATIO_RANGE,
  NBODY_PRESETS,
  NBODY_SYSTEMS,
  NBODY_VIEWS,
  PENETRATION_RANGE,
  VOLUME_RANGE,
  type NbodyViewId,
} from '../experiments/nbody-lab/params';
import type { TranslateFn } from '../i18n';
import { INTEGRATOR_KINDS } from '../physics/nbodyIntegrators';
import { ValueSlider } from './CometControls';
import { Panel, SubHeading, ToggleButton } from './primitives';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;

type SendFn = (name: string, value?: string | number | boolean) => void;

/** N 体・ポストニュートン・TDE の実験の操作パネル（状態は telemetry().state から読む） */
export function NbodyControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view: NbodyViewId = (NBODY_VIEWS as readonly string[]).includes(s.view as string) ? (s.view as NbodyViewId) : 'binary_bh';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const playing = s.playing !== false;
  const onePN = s.onePN !== false;
  const locked = s.integratorLocked === true;
  const audio = s.audio === true;
  const jet = s.jet !== false;
  const preset = NBODY_PRESETS.find((p) => p.id === s.preset);
  const onOff = (label: string, on: boolean) => `${label}: ${t(on ? 'hud.on' : 'hud.off')}`;
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;

  return (
    <Panel title={t('experiments.nbodyLab.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.nbodyLab.units')}</p>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {NBODY_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && note(preset.descKey)}

      <SubHeading>{t('nbodyLab.scene')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {NBODY_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`nbodyLab.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      {note(`nbodyLab.viewDesc.${view}`)}

      <SubHeading>{t('nbodyLab.playback')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={playing} onClick={() => send('play', !playing)}>
          {t(playing ? 'hud.pause' : 'hud.play')}
        </ToggleButton>
        <ToggleButton active={false} onClick={() => send('replay')}>
          {t('nbodyLab.replay')}
        </ToggleButton>
      </div>

      {view !== 'tde' && (
        <>
          <SubHeading>{t('nbodyLab.integrator')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {INTEGRATOR_KINDS.map((k) => (
              <ToggleButton key={k} active={s.activeIntegrator === k} disabled={locked} onClick={() => send('integrator', k)}>
                {t(`nbodyLab.integrators.${k}`)}
              </ToggleButton>
            ))}
          </div>
          {note(locked ? 'nbodyLab.integratorLockedNote' : 'nbodyLab.integratorNote')}
        </>
      )}

      {(view === 'binary_bh' || view === 'precession') && (
        <div className="mt-2">
          <ToggleButton active={onePN} onClick={() => send('onePN', !onePN)}>
            {onOff(t('nbodyLab.onePN'), onePN)}
          </ToggleButton>
          {note('nbodyLab.onePNNote')}
        </div>
      )}

      {view === 'binary_bh' && (
        <>
          <ValueSlider
            label={t('nbodyLab.massRatio')}
            range={MASS_RATIO_RANGE}
            value={s.massRatio}
            step={0.01}
            digits={2}
            format={(value) => value}
            onChange={(v) => send('massRatio', v)}
          />
          <SubHeading>{t('nbodyLab.sound')}</SubHeading>
          <ToggleButton active={audio} onClick={() => send('audio', !audio)}>
            {onOff(t('nbodyLab.chirpSound'), audio)}
          </ToggleButton>
          <ValueSlider
            label={t('nbodyLab.volume')}
            range={VOLUME_RANGE}
            value={s.volume}
            step={0.01}
            digits={2}
            format={(value) => value}
            onChange={(v) => send('volume', v)}
          />
          {note('nbodyLab.soundNote')}
        </>
      )}

      {view === 'precession' && (
        <>
          <ValueSlider
            label={t('nbodyLab.cOverV')}
            range={C_OVER_V_RANGE}
            value={s.cOverV}
            step={0.1}
            digits={1}
            log
            format={(value) => value}
            onChange={(v) => send('cOverV', v)}
          />
          {note('nbodyLab.cOverVNote')}
        </>
      )}

      {view === 'tde' && (
        <>
          <ValueSlider
            label={t('nbodyLab.bhMass')}
            range={BH_MASS_RANGE}
            value={s.bhMassSolar}
            step={1}
            digits={0}
            log
            format={(value) => t('nbodyLab.solarMassValue', { value: Number(value).toExponential(2) })}
            onChange={(v) => send('bhMassSolar', v)}
          />
          {note('nbodyLab.bhMassNote')}
          <ValueSlider
            label={t('nbodyLab.penetration')}
            range={PENETRATION_RANGE}
            value={s.penetration}
            step={0.05}
            digits={2}
            format={(value) => value}
            onChange={(v) => send('penetration', v)}
          />
          {note('nbodyLab.penetrationNote')}
          <div className="mt-2">
            <ToggleButton active={jet} onClick={() => send('jet', !jet)}>
              {onOff(t('nbodyLab.jet'), jet)}
            </ToggleButton>
          </div>
        </>
      )}

      {view === 'three_body' && (
        <>
          <SubHeading>{t('nbodyLab.system')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {NBODY_SYSTEMS.map((k) => (
              <ToggleButton key={k} active={s.system === k} onClick={() => send('system', k)}>
                {t(`nbodyLab.systems.${k}`)}
              </ToggleButton>
            ))}
          </div>
          {note('nbodyLab.systemNote')}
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
