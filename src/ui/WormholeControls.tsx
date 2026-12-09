import type { EngineTelemetry } from '../core/types';
import {
  BETA_RANGE,
  DNEG_A_RANGE,
  DNEG_M_RANGE,
  SEPARATION_RANGE,
  TRIP_RANGE,
  WORMHOLE_PRESETS,
  WORMHOLE_VIEWS,
  spacetimeDiagramExtent,
} from '../experiments/wormhole-lab/params';
import type { TranslateFn } from '../i18n';
import { WORMHOLE_SHAPES, wormholeRadius, type WormholeGeometry, type WormholeShape } from '../physics/wormhole';
import {
  chronologyHorizonYears,
  lightArrivalAtMouthB,
  mouthBEventAtProperTime,
  mouthBPosition,
  mouthBProperTime,
  type TimeMachineParams,
} from '../physics/wormholeTimeMachine';
import { ValueSlider } from './CometControls';
import { formatNumber } from './format';
import { Panel, SubHeading, ToggleButton } from './primitives';

const TONE_MAPS = ['cinematic', 'scientific'] as const;

type SendFn = (name: string, value?: string | number | boolean) => void;

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * 喉の断面（ℓ に沿った r(ℓ) を上下に描いた「トンネル」）とカメラの位置。
 * 横 = 固有距離 ℓ [ρ]（右が A 側、左が B 側）、縦 = 半径 r [ρ]。縦横の縮尺は同じ（形がそのまま見える）。
 */
function ThroatProfile({ geometry, ell, t }: { geometry: WormholeGeometry; ell: number; t: TranslateFn }) {
  const W = 240;
  const H = 96;
  const L = Math.min(24, Math.max(6, Math.abs(ell) * 1.25, geometry.shape === 'dneg' ? geometry.a + 4 : 0));
  const sx = (W - 16) / (2 * L);
  const rMax = wormholeRadius(L, geometry);
  const sy = Math.min(sx, (H / 2 - 6) / rMax);
  const X = (l: number) => W / 2 + l * sx;
  const Y = (r: number) => H / 2 - r * sy;
  const pts: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i <= 120; i++) {
    const l = -L + (2 * L * i) / 120;
    const r = wormholeRadius(l, geometry);
    pts.push(`${X(l).toFixed(1)},${Y(r).toFixed(1)}`);
    bottom.push(`${X(l).toFixed(1)},${Y(-r).toFixed(1)}`);
  }
  const cx = X(Math.max(-L, Math.min(L, ell)));
  return (
    <figure className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded bg-slate-950/60" role="img" aria-label={t('wormholeLab.profile')}>
        <polyline points={pts.join(' ')} fill="none" stroke="#22d3ee" strokeWidth="1.2" />
        <polyline points={bottom.join(' ')} fill="none" stroke="#22d3ee" strokeWidth="1.2" />
        <line x1={X(0)} y1={Y(1)} x2={X(0)} y2={Y(-1)} stroke="#e879f9" strokeDasharray="2 2" strokeWidth="0.8" />
        <line x1={8} y1={H / 2} x2={W - 8} y2={H / 2} stroke="#334155" strokeWidth="0.6" />
        <circle cx={cx} cy={H / 2} r="3" fill="#f8fafc" />
        <text x={W - 6} y={10} fontSize="8" textAnchor="end" fill="#94a3b8">
          {t('wormholeLab.sideShort.a')}
        </text>
        <text x={6} y={10} fontSize="8" fill="#94a3b8">
          {t('wormholeLab.sideShort.b')}
        </text>
        <text x={X(0)} y={H - 3} fontSize="7" textAnchor="middle" fill="#e879f9">
          {t('wormholeLab.throat')}
        </text>
      </svg>
      <figcaption className="text-[10px] leading-snug text-slate-500">{t('wormholeLab.profileCaption')}</figcaption>
    </figure>
  );
}

/**
 * 時空図（口 A の静止系。横 x [ly]、縦 t [yr]、光は 45°）：口 A・口 B の世界線、喉を通して同一視される事象の組（破線）、
 * 現在の時刻、時間順序の地平面と（成立後は）過去へ戻る一周の経路。
 */
function SpacetimeDiagram({ p, now, t }: { p: TimeMachineParams; now: number; t: TranslateFn }) {
  const e = spacetimeDiagramExtent(p);
  const W = 240;
  const H = 200;
  const left = 22;
  const top = 6;
  const w = W - left - 8;
  const h = H - top - 18;
  // 光が 45° になるよう縦横の縮尺をそろえる（はみ出す方の範囲を広げる）
  const scale = Math.min(w / (e.xMax - e.xMin), h / (e.tMax - e.tMin));
  const X = (x: number) => left + (x - e.xMin) * scale;
  const Y = (tt: number) => top + h - (tt - e.tMin) * scale;
  const T = p.tripYears;
  const D = p.separationLy;
  const tEnd = e.tMin + h / scale;
  const bLine = [
    [D, e.tMin],
    [D, 0],
    [D + (p.beta * T) / 2, T / 2],
    [D, T],
    [D, tEnd],
  ]
    .map(([x, tt]) => `${X(x).toFixed(1)},${Y(tt).toFixed(1)}`)
    .join(' ');
  const links: { tau: number; bx: number; bt: number }[] = [];
  const stepYears = Math.max(0.5, (tEnd - e.tMin) / 12);
  for (let tau = Math.ceil(e.tMin / stepYears) * stepYears; tau <= tEnd; tau += stepYears) {
    const ev = mouthBEventAtProperTime(p, tau);
    if (ev.t <= tEnd) links.push({ tau, bx: ev.x, bt: ev.t });
  }
  const horizon = chronologyHorizonYears(p);
  const nowB = mouthBPosition(p, now);
  let loop: { arr: number; back: number } | null = null;
  if (horizon !== null && now >= horizon) {
    const arr = lightArrivalAtMouthB(p, now);
    loop = { arr, back: mouthBProperTime(p, arr) };
  }
  return (
    <figure className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded bg-slate-950/60" role="img" aria-label={t('wormholeLab.spacetime')}>
        <line x1={X(0)} y1={top} x2={X(0)} y2={top + h} stroke="#22d3ee" strokeWidth="1.4" />
        <polyline points={bLine} fill="none" stroke="#fbbf24" strokeWidth="1.4" />
        {links.map((l) => (
          <line key={l.tau} x1={X(0)} y1={Y(l.tau)} x2={X(l.bx)} y2={Y(l.bt)} stroke="#e879f9" strokeWidth="0.6" strokeDasharray="2 2" opacity="0.7" />
        ))}
        {horizon !== null && (
          <g>
            <line
              x1={X(0)}
              y1={Y(horizon)}
              x2={X(mouthBPosition(p, lightArrivalAtMouthB(p, horizon)))}
              y2={Y(lightArrivalAtMouthB(p, horizon))}
              stroke="#f87171"
              strokeWidth="1"
            />
            <circle cx={X(0)} cy={Y(horizon)} r="2.2" fill="#f87171" />
          </g>
        )}
        {loop && (
          <g>
            <line x1={X(0)} y1={Y(now)} x2={X(mouthBPosition(p, loop.arr))} y2={Y(loop.arr)} stroke="#fde68a" strokeWidth="1.2" />
            <line
              x1={X(mouthBPosition(p, loop.arr))}
              y1={Y(loop.arr)}
              x2={X(0)}
              y2={Y(loop.back)}
              stroke="#fde68a"
              strokeWidth="1.2"
              strokeDasharray="3 2"
            />
            <circle cx={X(0)} cy={Y(loop.back)} r="2.4" fill="#fde68a" />
          </g>
        )}
        <line x1={left} y1={Y(now)} x2={left + w} y2={Y(now)} stroke="#f8fafc" strokeWidth="0.5" opacity="0.6" />
        <circle cx={X(0)} cy={Y(now)} r="2.6" fill="#22d3ee" />
        <circle cx={X(nowB)} cy={Y(now)} r="2.6" fill="#fbbf24" />
        <text x={X(0) + 3} y={top + 8} fontSize="7" fill="#22d3ee">
          {t('wormholeLab.mouthA')}
        </text>
        <text x={X(D + (p.beta * T) / 2) + 3} y={Y(T / 2) + 3} fontSize="7" fill="#fbbf24">
          {t('wormholeLab.mouthB')}
        </text>
        <text x={left + w} y={H - 4} fontSize="7" textAnchor="end" fill="#64748b">
          {t('wormholeLab.axisX')}
        </text>
        <text x={2} y={top + 8} fontSize="7" fill="#64748b">
          {t('wormholeLab.axisT')}
        </text>
      </svg>
      <figcaption className="text-[10px] leading-snug text-slate-500">{t('wormholeLab.spacetimeCaption')}</figcaption>
    </figure>
  );
}

function Clock({ label, years, color, t }: { label: string; years: number; color: string; t: TranslateFn }) {
  return (
    <div className="rounded border border-slate-700 bg-slate-900/70 px-2 py-1">
      <div className="text-[10px] text-slate-400">{label}</div>
      <div className={`font-mono-num text-lg ${color}`}>{t('wormholeLab.yearsValue', { value: years.toFixed(2) })}</div>
    </div>
  );
}

/** ワームホール実験の操作パネル（状態は telemetry().state から読む） */
export function WormholeControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const view = s.view === 'time_machine' ? 'time_machine' : 'traverse';
  const shape: WormholeShape = s.shape === 'dneg' ? 'dneg' : 'ellis';
  const geometry: WormholeGeometry = { shape, a: num(s.dnegA, DNEG_A_RANGE.default), M: num(s.dnegM, DNEG_M_RANGE.default) };
  const ell = num(s.cameraEll, 6);
  const toneMapping = s.toneMapping === 'scientific' ? 'scientific' : 'cinematic';
  const traveling = s.traveling === true;
  const preset = WORMHOLE_PRESETS.find((p) => p.id === s.preset);
  const tm: TimeMachineParams = {
    beta: num(s.beta, BETA_RANGE.default),
    tripYears: num(s.tripYears, TRIP_RANGE.default),
    separationLy: num(s.separationLy, SEPARATION_RANGE.default),
  };
  const now = num(s.tmYears, 0);
  const playing = s.tmPlaying === true;
  const onOff = (label: string, on: boolean) => `${label}: ${t(on ? 'hud.on' : 'hud.off')}`;
  const note = (key: string, vars?: Record<string, string | number>) => (
    <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key, vars)}</p>
  );

  return (
    <Panel title={t('experiments.wormholeLab.title')}>
      <p className="mb-2 text-[10px] text-slate-500 font-mono-num">{t('experiments.wormholeLab.units')}</p>
      <p className="mb-2 text-[11px] leading-snug text-fuchsia-200/90">{t('wormholeLab.theoryNote')}</p>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {WORMHOLE_PRESETS.map((p) => (
          <ToggleButton key={p.id} active={preset?.id === p.id} onClick={() => send('preset', p.id)}>
            {t(p.titleKey)}
          </ToggleButton>
        ))}
      </div>
      {preset && note(preset.descKey)}

      <SubHeading>{t('hud.view')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {WORMHOLE_VIEWS.map((v) => (
          <ToggleButton key={v} active={view === v} onClick={() => send('view', v)}>
            {t(`wormholeLab.views.${v}`)}
          </ToggleButton>
        ))}
      </div>

      <SubHeading>{t('wormholeLab.shape')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {WORMHOLE_SHAPES.map((sh) => (
          <ToggleButton key={sh} active={shape === sh} onClick={() => send('shape', sh)}>
            {t(`wormholeLab.shapes.${sh}`)}
          </ToggleButton>
        ))}
      </div>
      {note(`wormholeLab.shapeNote.${shape}`)}
      {shape === 'dneg' && (
        <>
          <ValueSlider
            label={t('wormholeLab.dnegA')}
            range={DNEG_A_RANGE}
            value={s.dnegA}
            step={0.01}
            digits={2}
            format={(value) => t('wormholeLab.rhoValue', { value })}
            onChange={(v) => send('dnegA', v)}
          />
          <ValueSlider
            label={t('wormholeLab.dnegM')}
            range={DNEG_M_RANGE}
            value={s.dnegM}
            step={0.01}
            digits={2}
            log
            format={(value) => t('wormholeLab.rhoValue', { value })}
            onChange={(v) => send('dnegM', v)}
          />
        </>
      )}
      <ThroatProfile geometry={geometry} ell={ell} t={t} />

      <SubHeading>{t('wormholeLab.travelHeading')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={traveling} disabled={traveling} onClick={() => send('travel')}>
          {t('wormholeLab.travel')}
        </ToggleButton>
        <ToggleButton active={s.lookingBack === true} disabled={traveling} onClick={() => send('lookBack')}>
          {t('wormholeLab.lookBack')}
        </ToggleButton>
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {([1, -1] as const).map((side) => (
          <ToggleButton key={side} active={s.side === side} disabled={traveling} onClick={() => send('side', side)}>
            {t(`wormholeLab.sides.${side > 0 ? 'a' : 'b'}`)}
          </ToggleButton>
        ))}
        <ToggleButton active={s.grid === true} onClick={() => send('grid', s.grid !== true)}>
          {onOff(t('wormholeLab.grid'), s.grid === true)}
        </ToggleButton>
      </div>
      {note('wormholeLab.travelNote')}
      {note('wormholeLab.exoticNote')}

      {view === 'time_machine' && (
        <>
          <SubHeading>{t('wormholeLab.timeMachine')}</SubHeading>
          <div className="grid grid-cols-2 gap-1">
            <Clock label={t('wormholeLab.clockA')} years={now} color="text-cyan-200" t={t} />
            <Clock label={t('wormholeLab.clockB')} years={mouthBProperTime(tm, now)} color="text-amber-200" t={t} />
          </div>
          <SpacetimeDiagram p={tm} now={now} t={t} />
          <div className="mt-1 flex flex-wrap gap-1">
            <ToggleButton active={playing} onClick={() => send('tmPlay', !playing)}>
              {t(playing ? 'hud.pause' : 'hud.play')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => send('tmReplay')}>
              {t('wormholeLab.replay')}
            </ToggleButton>
          </div>
          <ValueSlider
            label={t('wormholeLab.beta')}
            range={BETA_RANGE}
            value={s.beta}
            step={0.01}
            digits={2}
            format={(value) => `β = ${value}`}
            onChange={(v) => send('beta', v)}
          />
          <ValueSlider
            label={t('wormholeLab.trip')}
            range={TRIP_RANGE}
            value={s.tripYears}
            step={0.5}
            digits={1}
            format={(value) => t('wormholeLab.yearsValue', { value })}
            onChange={(v) => send('tripYears', v)}
          />
          <ValueSlider
            label={t('wormholeLab.separation')}
            range={SEPARATION_RANGE}
            value={s.separationLy}
            step={0.01}
            digits={2}
            log
            format={(value) => t('wormholeLab.lyValue', { value })}
            onChange={(v) => send('separationLy', v)}
          />
          {note('wormholeLab.tmNote', {
            lag: formatNumber(tm.tripYears * (1 - Math.sqrt(1 - tm.beta * tm.beta))),
            d: formatNumber(tm.separationLy),
          })}
          {note('wormholeLab.protectionNote')}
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
      {s.floatTargets === false && <p className="mt-2 text-[11px] leading-snug text-amber-300">{t('hud.hdrFallback')}</p>}
    </Panel>
  );
}
