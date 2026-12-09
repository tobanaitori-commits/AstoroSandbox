import type { MouseEvent } from 'react';
import type { EngineTelemetry } from '../core/types';
import {
  HR_VIEW,
  MANUAL_SCALES,
  SCALE_MODES,
  STELLAR_PRESETS,
  TEST_PLANET_RANGE,
  hrDiagramPoint,
  hrDiagramTrackPath,
  nearestTrackAge,
} from '../experiments/stellar-evolution/params';
import type { TranslateFn } from '../i18n';
import { stellarFate } from '../physics/phaseTransitions';
import { SOLAR_SYSTEM_PLANETS, STELLAR_TRACKS, TRACK_MASSES, trackByMass, trackMarkers } from '../physics/stellarEvolution';
import { ValueSlider } from './CometControls';
import { Panel, SubHeading, ToggleButton } from './primitives';

const BANDS = ['visible', 'h-alpha', 'uv', 'xray', 'ir'] as const;
const TONE_MAPS = ['cinematic', 'scientific'] as const;
/** 軸の目盛り（log T_eff と log L） */
const TEFF_TICKS = [50000, 20000, 10000, 5000, 3000];
const L_TICKS = [-4, -2, 0, 2, 4, 6];
const PLANET_IDS = [...SOLAR_SYSTEM_PLANETS.map((p) => p.id), 'test'] as const;

type SendFn = (name: string, value?: string | number | boolean) => void;

/**
 * インタラクティブ HR 図：全トラック（薄い線）、選んだトラック、段階マーカー、現在の点。
 * マーカーをクリックするとその段階へ、トラックの線の近くをクリックすると最も近い年齢へ移動する。
 */
function HrDiagram({ mass, logL, logTeff, collapsed, t, send }: {
  mass: number;
  logL: number;
  logTeff: number;
  collapsed: boolean;
  t: TranslateFn;
  send: SendFn;
}) {
  const track = trackByMass(mass) ?? STELLAR_TRACKS[0];
  const v = HR_VIEW;
  const now = hrDiagramPoint(logTeff, logL);
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * v.width;
    const y = ((e.clientY - rect.top) / rect.height) * v.height;
    send('seekAge', nearestTrackAge(track, x, y));
  };
  const corner = hrDiagramPoint(v.logTeffRight, v.logLMin);
  const origin = hrDiagramPoint(v.logTeffLeft, v.logLMax);
  return (
    <figure className="mt-2">
      <svg
        viewBox={`0 0 ${v.width} ${v.height}`}
        className="w-full cursor-crosshair rounded bg-slate-950/60"
        role="img"
        aria-label={t('stellarEvolution.hrDiagram')}
        onClick={onClick}
      >
        <rect x={origin.x} y={origin.y} width={corner.x - origin.x} height={corner.y - origin.y} fill="none" stroke="#334155" />
        {TEFF_TICKS.map((T) => {
          const p = hrDiagramPoint(Math.log10(T), v.logLMin);
          return (
            <g key={T}>
              <line x1={p.x} y1={origin.y} x2={p.x} y2={corner.y} stroke="#1e293b" />
              <text x={p.x} y={v.height - 3} fontSize="7" textAnchor="middle" fill="#64748b">
                {T >= 10000 ? `${T / 1000}k` : T}
              </text>
            </g>
          );
        })}
        {L_TICKS.map((l) => {
          const p = hrDiagramPoint(v.logTeffLeft, l);
          return (
            <g key={l}>
              <line x1={origin.x} y1={p.y} x2={corner.x} y2={p.y} stroke="#1e293b" />
              <text x={3} y={p.y + 2.5} fontSize="7" fill="#64748b">
                {l === 0 ? '1' : `10${l < 0 ? '⁻' : ''}${String(Math.abs(l)).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])}`}
              </text>
            </g>
          );
        })}
        {STELLAR_TRACKS.filter((tr) => tr !== track).map((tr) => (
          <path key={tr.initialMassSolar} d={hrDiagramTrackPath(tr)} fill="none" stroke="#475569" strokeWidth="0.8" strokeDasharray="2 2" />
        ))}
        <path d={hrDiagramTrackPath(track)} fill="none" stroke="#22d3ee" strokeWidth="1.3" />
        {trackMarkers(track).map((m) => {
          const p = track.points[m.index];
          const at = hrDiagramPoint(p.logTeff, p.logL);
          return (
            <g
              key={m.marker}
              role="button"
              tabIndex={0}
              aria-label={t(`stellarEvolution.markers.${m.marker}`)}
              onClick={(e) => {
                e.stopPropagation();
                send('stage', m.marker);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') send('stage', m.marker);
              }}
              className="cursor-pointer"
            >
              <title>{t(`stellarEvolution.markers.${m.marker}`)}</title>
              <circle cx={at.x} cy={at.y} r="3.2" fill="#0f172a" stroke="#fbbf24" strokeWidth="1" />
            </g>
          );
        })}
        {!collapsed && (
          <g pointerEvents="none">
            <circle cx={now.x} cy={now.y} r="6" fill="none" stroke="#f8fafc" strokeWidth="0.8" />
            <circle cx={now.x} cy={now.y} r="2.4" fill="#f8fafc" />
          </g>
        )}
      </svg>
      <figcaption className="text-[10px] leading-snug text-slate-500">{t('stellarEvolution.hrCaption')}</figcaption>
    </figure>
  );
}

/** 恒星進化の実験の操作パネル（状態は telemetry().state から読む） */
export function StellarControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const mass = typeof s.initialMassSolar === 'number' && TRACK_MASSES.includes(s.initialMassSolar) ? s.initialMassSolar : 1;
  const track = trackByMass(mass)!;
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const scale = s.scale === 'real' ? 'real' : 'exaggerated';
  const playing = s.playing !== false;
  const auto = s.autoTimeScale !== false;
  const preset = STELLAR_PRESETS.find((p) => p.id === s.preset);
  const fate = stellarFate(mass);
  const onOff = (label: string, on: boolean) => `${label}: ${t(on ? 'hud.on' : 'hud.off')}`;
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;

  return (
    <Panel title={t('experiments.stellarEvolution.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.stellarEvolution.units')}</p>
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
        send={send}
      />

      <SubHeading>{t('stellarEvolution.playback')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={playing} onClick={() => send('play', !playing)}>
          {t(playing ? 'hud.pause' : 'hud.play')}
        </ToggleButton>
        <ToggleButton active={false} onClick={() => send('replay')}>
          {t('stellarEvolution.replay')}
        </ToggleButton>
        <ToggleButton active={auto} onClick={() => send('autoTimeScale', !auto)}>
          {onOff(t('stellarEvolution.autoTimeScale'), auto)}
        </ToggleButton>
      </div>
      <SubHeading>{t('stellarEvolution.jump')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {trackMarkers(track).map((m) => (
          <ToggleButton key={m.marker} active={false} onClick={() => send('stage', m.marker)}>
            {t(`stellarEvolution.markers.${m.marker}`)}
          </ToggleButton>
        ))}
      </div>
      <SubHeading>{t('stellarEvolution.manualScale')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {MANUAL_SCALES.map((m) => (
          <ToggleButton key={m.id} active={!auto && s.manualScale === m.scale} onClick={() => send('manualScale', m.scale)}>
            {t(`stellarEvolution.scales.${m.id}`)}
          </ToggleButton>
        ))}
      </div>
      {note('stellarEvolution.timeNote')}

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
      <ToggleButton active={false} onClick={() => send('approachStar')}>
        {t(s.lensKind === 'black_hole' ? 'stellarEvolution.approachBlackHole' : 'stellarEvolution.approachStar')}
      </ToggleButton>
      {note(s.lensKind === 'black_hole' ? 'stellarEvolution.lensNoteBh' : 'stellarEvolution.lensNote')}

      <SubHeading>{t('stellarEvolution.scaleMode')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {SCALE_MODES.map((m) => (
          <ToggleButton key={m} active={scale === m} onClick={() => send('scale', m)}>
            {t(`stellarEvolution.scaleModes.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-amber-200/80">{t(`stellarEvolution.scaleNote.${scale}`)}</p>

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
