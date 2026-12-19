import type { EngineTelemetry } from '../core/types';
import {
  MANUAL_SCALES,
  SHEET_DISTANCE_RANGE,
  SUPERNOVA_PRESETS,
  SUPERNOVA_STAGES,
  SUPERNOVA_VIEWS,
  type SupernovaViewId,
} from '../experiments/supernova-lab/params';
import type { TranslateFn } from '../i18n';
import { KAMIOKANDE_II_EVENTS } from '../physics/supernova';
import { ValueSlider } from './CometControls';
import { Checkbox, Panel, SubHeading, ToggleButton, Note, ActionButton, MoreHint } from './primitives';
import { Advanced, Level } from './uiPrefs';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
const MAX_ENERGY_MEV = Math.max(...KAMIOKANDE_II_EVENTS.map((e) => e.energyMeV));
const LAST_EVENT_S = KAMIOKANDE_II_EVENTS[KAMIOKANDE_II_EVENTS.length - 1].timeS;

type SendFn = (name: string, value?: string | number | boolean) => void;

/** Kamiokande II の 11 事象（横：到達時刻、高さ：エネルギー）。検出済みの事象が点灯する */
function NeutrinoChart({ count, t }: { count: number; t: TranslateFn }) {
  return (
    <figure className="mt-2">
      <svg viewBox="0 0 260 56" className="w-full" role="img" aria-label={t('supernovaLab.neutrinoChart')}>
        <line x1="4" y1="52" x2="256" y2="52" stroke="currentColor" className="text-slate-600" />
        {KAMIOKANDE_II_EVENTS.map((e, i) => {
          const x = 4 + (e.timeS / LAST_EVENT_S) * 250;
          const h = (e.energyMeV / MAX_ENERGY_MEV) * 48;
          return <rect key={e.timeS} x={x} y={52 - h} width="2.5" height={h} fill={i < count ? '#22d3ee' : '#334155'} />;
        })}
      </svg>
      <figcaption className="text-[11px] leading-snug text-slate-400">{t('supernovaLab.neutrinoChartCaption')}</figcaption>
    </figure>
  );
}

/** 超新星・光エコーの実験の操作パネル（状態は telemetry().state から読む） */
export function SupernovaControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view: SupernovaViewId = (SUPERNOVA_VIEWS as readonly string[]).includes(s.view as string)
    ? (s.view as SupernovaViewId)
    : 'sn1987a';
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const auto = s.autoTimeScale !== false;
  const preset = SUPERNOVA_PRESETS.find((p) => p.id === s.preset);
  const note = (key: string) => <Note>{t(key)}</Note>;

  return (
    <Panel title={t('experiments.supernovaLab.title')}>
      <Advanced>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.supernovaLab.units')}</p>
      </Advanced>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {SUPERNOVA_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && note(preset.descKey)}

      <SubHeading>{t('supernovaLab.scene')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {SUPERNOVA_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`supernovaLab.views.${v}`)}
          </ToggleButton>
        ))}
      </div>
      {note(`supernovaLab.viewDesc.${view}`)}

      <Level min="play">
      <SubHeading>{t('supernovaLab.playback')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <Checkbox checked={auto} onChange={() => send('autoTimeScale', !auto)} label={t('supernovaLab.autoTimeScale')} />
      </div>
      </Level>
      <SubHeading>{t('supernovaLab.jump')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {SUPERNOVA_STAGES[view].map((stage) => (
          <ToggleButton key={stage.id} active={false} onClick={() => send('stage', stage.id)}>
            {t(`supernovaLab.stages.${stage.id}`)}
          </ToggleButton>
        ))}
      </div>
      <Advanced>
      <SubHeading>{t('supernovaLab.manualScale')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {MANUAL_SCALES.map((m) => (
          <ToggleButton key={m.id} active={!auto && s.manualScale === m.scale} onClick={() => send('manualScale', m.scale)}>
            {t(`supernovaLab.scales.${m.id}`)}
          </ToggleButton>
        ))}
      </div>
      {note('supernovaLab.timeNote')}
      </Advanced>

      {view === 'sn1987a' && <NeutrinoChart count={typeof s.neutrinoCount === 'number' ? s.neutrinoCount : 0} t={t} />}

      <Level min="play">
      {view === 'light_echo' && (
        <>
          <ValueSlider
            label={t('supernovaLab.sheetDistance')}
            range={SHEET_DISTANCE_RANGE}
            value={s.sheetDistanceLy}
            step={0.1}
            digits={1}
            format={(value) => t('supernovaLab.lightYearValue', { value })}
            onChange={(v) => send('sheetDistanceLy', v)}
          />
          {note('supernovaLab.sheetNote')}
        </>
      )}
      </Level>

      {view !== 'type_ia' && (
        <div className="mt-2">
          <ActionButton onClick={() => send('earthView')}>
            {t('supernovaLab.earthView')}
          </ActionButton>
          {note('supernovaLab.earthViewNote')}
        </div>
      )}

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
