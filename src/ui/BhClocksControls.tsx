import { useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { EngineTelemetry, PickInfo, TelemetryValue } from '../core/types';
import {
  CLOCK_KINDS,
  CLOCK_RADIUS_RANGE,
  DISTANT_RADIUS_RANGE,
  MAX_CLOCKS,
  logSliderToRadius,
  radiusToLogSlider,
  type ClockKind,
  type RadiusRange,
} from '../experiments/bh-showcase/params';
import type { TranslateFn } from '../i18n';
import {
  createClockWorldline,
  efTime,
  ingoingNullInvariant,
  outgoingNullInvariant,
  type ClockWorldline,
} from '../physics/schwarzschildClocks';
import { buildClockMenu, type ClockSendFn } from './clocksMenu';
import { sharedContextMenu } from './contextMenu';
import { formatNumber } from './format';
import { SubHeading, ToggleButton } from './primitives';
import { formatDuration } from './TimeControls';
import { watchHandAngles } from './pocketWatch';
import { clockTimeUncertainty, formatPreciseSeconds, preciseDifference } from './preciseTime';

/**
 * bh-showcase「時計」視点の操作・時計表・時空図（Phase 6 / 6A、ADR 0013）。
 * 状態は実験の telemetry().state（clock{i}Kind など）から読む。時空図の世界線は UI 側で同じ物理モジュール
 * （src/physics/schwarzschildClocks.ts）から描く（エンジンから大きな配列を送らない）。
 */

type SendFn = ClockSendFn;

export const CLOCK_COLORS = ['#22d3ee', '#fbbf24', '#c084fc', '#34d399'];
const SLIDER_STEPS = 1000;
/** 時空図の描画で使う停止半径（実験と同じ） */
const STOP_RADIUS = 0.12;

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);

interface ClockRow {
  kind: ClockKind;
  radius: number;
  /** 解放時刻（最後のリスタートから、R_s/c） */
  epoch: number;
  /** いまの位置（PG デカルト、R_s） */
  x: number;
  y: number;
  z: number;
  r: number;
  tauS: number;
  rate: number;
  status: string;
  seenTauS: number;
  seenRatio: number;
  seenToHorizonS: number;
  seenT: number;
  seenR: number;
}

function readClocks(s: Record<string, TelemetryValue>): ClockRow[] {
  const n = Math.min(num(s.clocksCount) || 0, MAX_CLOCKS);
  const rows: ClockRow[] = [];
  for (let i = 0; i < n; i++) {
    const kind = s[`clock${i}Kind`];
    if (typeof kind !== 'string' || !(CLOCK_KINDS as readonly string[]).includes(kind)) continue;
    rows.push({
      kind: kind as ClockKind,
      radius: num(s[`clock${i}Radius`]),
      epoch: num(s[`clock${i}Epoch`]) || 0,
      x: num(s[`clock${i}X`]),
      y: num(s[`clock${i}Y`]),
      z: num(s[`clock${i}Z`]),
      r: num(s[`clock${i}R`]),
      tauS: num(s[`clock${i}TauS`]),
      rate: num(s[`clock${i}Rate`]),
      status: typeof s[`clock${i}Status`] === 'string' ? (s[`clock${i}Status`] as string) : 'outside',
      seenTauS: num(s[`clock${i}SeenTauS`]),
      seenRatio: num(s[`clock${i}SeenRatio`]),
      seenToHorizonS: num(s[`clock${i}SeenToHorizonS`]),
      seenT: num(s[`clock${i}SeenT`]),
      seenR: num(s[`clock${i}SeenR`]),
    });
  }
  return rows;
}

function LogSlider({ label, range, value, onChange }: { label: string; range: RadiusRange; value: number; onChange: (v: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;
  return (
    <label className="mt-2 block text-[11px] text-slate-400">
      <span className="flex justify-between gap-2">
        <span>{label}</span>
        <span className="font-mono-num text-slate-100">{shown.toFixed(3)} R_s</span>
      </span>
      <input
        type="range"
        min={0}
        max={SLIDER_STEPS}
        step={1}
        value={Math.round(radiusToLogSlider(range, shown) * SLIDER_STEPS)}
        aria-label={label}
        className="mt-1 w-full accent-cyan-400"
        onChange={(e) => {
          const r = logSliderToRadius(range, Number(e.target.value) / SLIDER_STEPS);
          setDrag(r);
          onChange(r);
        }}
        onPointerUp={() => setDrag(null)}
        onKeyUp={() => setDrag(null)}
        onBlur={() => setDrag(null)}
      />
    </label>
  );
}

export function BhClocksControls({
  tel,
  t,
  send,
  edit,
  inClocksView = true,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  edit: (action: 'undo' | 'redo') => void;
  /** 「時計を置いて比べる」視点か（カメラを時計に乗せる操作はこの視点だけ。時計の配置はどの視点でもできる） */
  inClocksView?: boolean;
}) {
  const s = tel.experiment.state ?? {};
  const rows = readClocks(s);
  const cameraOn = num(s.cameraOn);
  const selected = Math.min(Math.max(num(s.selectedClock) || 0, 0), Math.max(rows.length - 1, 0));
  const sel = rows[selected];
  const tick = num(s.clockTickS);
  const rd = num(s.distantRadius) || DISTANT_RADIUS_RANGE.default;
  return (
    <>
      {inClocksView && (
        <>
          <SubHeading>{t('bhShowcase.clocks.camera')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            <ToggleButton active={cameraOn < 0} onClick={() => send('cameraOn', -1)}>
              {t('bhShowcase.clocks.distantObserver')}
            </ToggleButton>
            {rows.map((c, i) => (
              <ToggleButton key={i} active={cameraOn === i} onClick={() => send('cameraOn', i)}>
                <PocketWatchIcon tau={c.tauS} tick={tick} color={CLOCK_COLORS[i]} />{' '}
                <span style={{ color: CLOCK_COLORS[i] }}>#{i + 1}</span> {t(`bhShowcase.clocks.kinds.${c.kind}`)}
              </ToggleButton>
            ))}
          </div>
          <LogSlider
            label={t('bhShowcase.clocks.distantRadius')}
            range={DISTANT_RADIUS_RANGE}
            value={rd}
            onChange={(v) => send('distantRadius', v)}
          />
        </>
      )}

      <SubHeading>{t('bhShowcase.clocks.title')}</SubHeading>
      <ClocksPlacementMap tel={tel} t={t} send={send} edit={edit} />
      {rows.length === 0 && <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('bhShowcase.clocks.empty')}</p>}
      <div className="mt-2 flex flex-wrap gap-1">
        {rows.map((c, i) => (
          <ToggleButton key={i} active={selected === i} onClick={() => send('clockSelect', i)}>
            <span style={{ color: CLOCK_COLORS[i] }}>#{i + 1}</span> {t(`bhShowcase.clocks.kinds.${c.kind}`)} {formatNumber(c.radius)}
          </ToggleButton>
        ))}
      </div>
      {sel && (
        <div className="mt-2 rounded border border-slate-800 p-2">
          <div className="flex flex-wrap gap-1">
            {CLOCK_KINDS.map((k) => (
              <ToggleButton key={k} active={sel.kind === k} onClick={() => send('clockKind', k)}>
                {t(`bhShowcase.clocks.kinds.${k}`)}
              </ToggleButton>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(`bhShowcase.clocks.kindDesc.${sel.kind}`)}</p>
          <LogSlider
            label={t(`bhShowcase.clocks.radiusLabel.${sel.kind}`)}
            range={CLOCK_RADIUS_RANGE[sel.kind]}
            value={sel.radius}
            onChange={(v) => send('clockRadius', v)}
          />
          <div className="mt-2">
            <ToggleButton active={false} onClick={() => send('clockRemove', selected)}>
              {t('bhShowcase.clocks.remove')}
            </ToggleButton>
          </div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        {CLOCK_KINDS.map((k) => (
          <ToggleButton key={k} active={false} disabled={rows.length >= MAX_CLOCKS} onClick={() => send('clockAdd', k)}>
            {t('bhShowcase.clocks.add', {
              kind: t(`bhShowcase.clocks.kinds.${k}`),
            })}
          </ToggleButton>
        ))}
        <ToggleButton active={false} disabled={rows.length === 0} onClick={() => send('clocksRestart')}>
          {t('bhShowcase.clocks.restart')}
        </ToggleButton>
        <ToggleButton active={false} disabled={!tel.experiment.edit?.canUndo} onClick={() => edit('undo')}>
          {t('bhShowcase.menu.undo')}
        </ToggleButton>
        <ToggleButton active={false} disabled={!tel.experiment.edit?.canRedo} onClick={() => edit('redo')}>
          {t('bhShowcase.menu.redo')}
        </ToggleButton>
      </div>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('bhShowcase.clocks.layoutNote')}</p>
    </>
  );
}

/**
 * 懐中時計のアイコン（ビーコンと同じ意匠：金の縁・白いエナメルの文字盤・3 本の針、ADR 0026）。
 * tau と tick は同じ単位。針の規則は pocketWatch.ts（目盛 1 つ = tick）。
 */
export function PocketWatchIcon({ tau, tick, color, size = 14 }: { tau: number; tick: number; color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-10 -11 20 21" aria-hidden="true" className="inline-block align-[-2px]">
      <PocketWatchGlyph tau={tau} tick={tick} color={color} />
    </svg>
  );
}

/** 懐中時計の図形（中心が原点、半径 ≈ 10）。SVG の中に置くときは transform で位置と大きさを決める */
function PocketWatchGlyph({ tau, tick, color, transform }: { tau: number; tick: number; color?: string; transform?: string }) {
  const h = watchHandAngles(tau, tick);
  const hand = (deg: number, len: number, w: number, c: string) => {
    const a = (deg * Math.PI) / 180;
    return <line x1={0} y1={0} x2={len * Math.sin(a)} y2={-len * Math.cos(a)} stroke={c} strokeWidth={w} strokeLinecap="round" />;
  };
  return (
    <g transform={transform}>
      <rect x={-1.6} y={-11} width={3.2} height={2.4} rx={0.6} fill="#d4a94a" />
      <circle r={8.6} fill="#f4efe3" stroke="#d4a94a" strokeWidth={1.8} />
      {color && <circle r={9.8} fill="none" stroke={color} strokeWidth={0.8} />}
      {[0, 90, 180, 270].map((d) => {
        const a = (d * Math.PI) / 180;
        return <line key={d} x1={6 * Math.sin(a)} y1={-6 * Math.cos(a)} x2={7.4 * Math.sin(a)} y2={-7.4 * Math.cos(a)} stroke="#3a3326" strokeWidth={0.9} />;
      })}
      {hand(h.hour, 4, 1.4, '#1e2a4a')}
      {hand(h.minute, 6.2, 1, '#1e2a4a')}
      {hand(h.second, 7, 0.5, '#b42318')}
      <circle r={0.9} fill="#d4a94a" />
    </g>
  );
}

/** 計算できる桁までの時刻（ns・ps）。値が不確かさより小さければ「計算の精度以下」 */
function PreciseSeconds({ sec, unc, t }: { sec: number; unc: number; t: TranslateFn }) {
  if (!Number.isFinite(sec)) return <>—</>;
  const p = formatPreciseSeconds(sec, unc);
  if (p.belowPrecision) return <span className="text-slate-500">{t('bhShowcase.clocks.precise.below')}</span>;
  return <span className="whitespace-nowrap">{t(`time.units.${p.unit}`, { v: p.text })}</span>;
}

/** 時計表（左の列の窓、ADR 0015）：各時計の固有時間と、遠方の観測者にいま見えている時刻 */
export function ClocksTable({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readClocks(s);
  const cameraOn = s.view === 'clocks' ? num(s.cameraOn) : -1;
  const tick = num(s.clockTickS);
  const [precise, setPrecise] = useState(false);
  if (rows.length === 0) return null;
  // 桁落ちの基準：いまの座標時（秒）。解放後の短い τ も T の丸め誤差を受け継ぐ
  const scale = Math.abs(num(s.clocksT) * num(s.tUnitS)) || 0;
  const ref = rows[0];
  return (
    <section
      aria-label={t('bhShowcase.clocks.tableTitle')}
      className="pointer-events-auto rounded-md border border-slate-700/70 bg-slate-950/80 p-2 text-[11px] shadow-lg backdrop-blur-sm"
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('bhShowcase.clocks.tableTitle')}</h2>
        <button
          type="button"
          aria-pressed={precise}
          onClick={() => setPrecise((v) => !v)}
          title={t('bhShowcase.clocks.precise.hint')}
          className={`rounded border px-1.5 py-0.5 text-[10px] ${
            precise ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100' : 'border-slate-700 text-slate-400 hover:text-slate-200'
          }`}
        >
          {t('bhShowcase.clocks.precise.toggle')}
        </button>
      </div>
      <table className="w-full font-mono-num">
        <thead className="text-[10px] text-slate-500">
          <tr>
            <th className="text-left font-normal">{t('bhShowcase.clocks.table.clock')}</th>
            <th className="pl-1 text-right align-bottom font-normal">r [R_s]</th>
            <th className="pl-1 text-right align-bottom font-normal">{t('bhShowcase.clocks.table.tau')}</th>
            <th className="pl-1 text-right align-bottom font-normal">dτ/dT</th>
            <th className="pl-1 text-right align-bottom font-normal">{t('bhShowcase.clocks.table.seenTau')}</th>
            <th className="pl-1 text-right align-bottom font-normal">{t('bhShowcase.clocks.table.seenRatio')}</th>
            {precise && <th className="pl-1 text-right align-bottom font-normal">{t('bhShowcase.clocks.precise.delta')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={i} className={cameraOn === i ? 'text-cyan-100' : 'text-slate-200'}>
              <td className="text-left">
                <PocketWatchIcon tau={c.tauS} tick={tick} color={CLOCK_COLORS[i]} />{' '}
                <span style={{ color: CLOCK_COLORS[i] }}>#{i + 1}</span> {t(`bhShowcase.clocks.kinds.${c.kind}`)}{' '}
                <span className={c.status === 'outside' ? 'text-slate-500' : 'text-amber-300'}>
                  {t(`bhShowcase.clocks.status.${c.status}`)}
                </span>
                {cameraOn === i && <span className="text-cyan-300"> ◀ {t('bhShowcase.clocks.you')}</span>}
              </td>
              <td className="whitespace-nowrap pl-1 text-right align-top">{formatNumber(c.r)}</td>
              <td className="whitespace-nowrap pl-1 text-right align-top">
                {precise ? <PreciseSeconds sec={c.tauS} unc={clockTimeUncertainty(c.tauS, scale)} t={t} /> : formatDuration(c.tauS, t)}
              </td>
              <td className="whitespace-nowrap pl-1 text-right align-top">{formatNumber(c.rate)}</td>
              <td className="whitespace-nowrap pl-1 text-right align-top">
                {!Number.isFinite(c.seenTauS) ? (
                  '—'
                ) : precise ? (
                  <PreciseSeconds sec={c.seenTauS} unc={clockTimeUncertainty(c.seenTauS, scale)} t={t} />
                ) : (
                  formatDuration(c.seenTauS, t)
                )}
                {Number.isFinite(c.seenToHorizonS) && (
                  <div className="text-[10px] text-slate-500">
                    {t('bhShowcase.clocks.table.toHorizon', {
                      v: formatDuration(c.seenToHorizonS, t),
                    })}
                  </div>
                )}
              </td>
              <td className="whitespace-nowrap pl-1 text-right align-top">{Number.isFinite(c.seenRatio) ? formatNumber(c.seenRatio) : '—'}</td>
              {precise && (
                <td className="whitespace-nowrap pl-1 text-right align-top">
                  {i === 0 || !ref ? (
                    <span className="text-slate-500">{t('bhShowcase.clocks.precise.reference')}</span>
                  ) : (
                    (() => {
                      const d = preciseDifference(c.tauS, ref.tauS, scale);
                      return <PreciseSeconds sec={d.value} unc={d.unc} t={t} />;
                    })()
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">
        {t('bhShowcase.clocks.table.note', {
          r: formatNumber(num(s.distantRadius)),
          tick: formatDuration(tick, t),
        })}
      </p>
      {precise && (
        <p className="mt-1 text-[10px] leading-snug text-slate-500">
          {t('bhShowcase.clocks.precise.note', { rel: '1e-14' })}
        </p>
      )}
    </section>
  );
}

/** 時計の世界線を仕様ごとにキャッシュ（静止落下の表の作成は数 ms かかる） */
function useWorldlines(rows: ClockRow[]): ClockWorldline[] {
  // 世界線は種類と半径だけで決まる（解放時刻は描くときに T − epoch でずらす）
  const key = rows.map((r) => `${r.kind}:${r.radius}`).join('|');
  return useMemo(
    () =>
      key
        .split('|')
        .filter(Boolean)
        .map((k) => {
          const [kind, radius] = k.split(':');
          return createClockWorldline({ kind: kind as ClockKind, radius: Number(radius) }, STOP_RADIUS);
        }),
    [key],
  );
}

/**
 * 時空図（内向きエディントン＝フィンケルシュタイン座標：横軸 r、縦軸 t* = v − r）。この座標では内向きの光が 45°、
 * 地平面 r = 1 で外向きの光が垂直になり、内側では外向きの光も r が減る向きに傾く。
 */
export function ClocksSpacetimeDiagram({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readClocks(s);
  const lines = useWorldlines(rows);
  const Tnow = num(s.clocksT) || 0;
  const cameraOn = num(s.cameraOn);
  const W = 320;
  const H = 230;
  const left = 22;
  const top = 8;
  const w = W - left - 8;
  const h = H - top - 20;
  const rMax = Math.min(20, Math.max(3, ...rows.map((r) => r.radius * 1.25)));
  const Tlo = Math.min(0, Tnow) - 2;

  // 世界線（T を等間隔に）
  const wl = lines.map((line, i) => {
    const pts: [number, number][] = [];
    const epoch = rows[i]?.epoch ?? 0;
    const Tend = Math.min(Tnow, line.endT + epoch);
    const n = 120;
    for (let k = 0; k <= n; k++) {
      const T = Tlo + ((Tend - Tlo) * k) / n;
      const r = line.at(T - epoch).r;
      if (r <= rMax) pts.push([r, efTime(T, r)]);
    }
    return pts;
  });
  const nowCurve: [number, number][] = [];
  for (let k = 0; k <= 60; k++) {
    const r = 0.01 + ((rMax - 0.01) * k) / 60;
    nowCurve.push([r, efTime(Tnow, r)]);
  }
  // 遠方の観測者に届いている外向きの光
  const outRays = rows.map((c) => {
    if (!Number.isFinite(c.seenT) || !(c.seenR > 1 + 1e-9)) return [] as [number, number][];
    const inv = outgoingNullInvariant(c.seenT, c.seenR);
    const pts: [number, number][] = [];
    for (let k = 0; k <= 40; k++) {
      const r = c.seenR + ((rMax - c.seenR) * k) / 40;
      const T = inv - outgoingNullInvariant(0, r);
      pts.push([r, efTime(T, r)]);
    }
    return pts;
  });
  // カメラ（時計に乗っているとき）に届いている遠方からの内向きの光：v 一定 → t* = v − r
  const ride = cameraOn >= 0 ? rows[cameraOn] : undefined;
  const inRay: [number, number][] = [];
  if (ride && Number.isFinite(ride.r)) {
    const v = ingoingNullInvariant(Tnow, ride.r);
    inRay.push([ride.r, v - ride.r], [rMax, v - rMax]);
  }

  const all = [...wl.flat(), ...nowCurve, ...outRays.flat(), ...inRay];
  const ys = all.map((p) => p[1]).filter(Number.isFinite);
  const yMin = Math.min(...ys, efTime(Tlo, rMax));
  const yMax = Math.max(...ys, efTime(Tnow, 0)) + 1;
  const X = (r: number) => left + (r / rMax) * w;
  const Y = (y: number) => top + h - ((y - yMin) / Math.max(yMax - yMin, 1e-9)) * h;
  const poly = (pts: [number, number][]) => pts.map(([r, y]) => `${X(r).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');

  // 光円錐（各時計のいまの事象）：内向き (−1, +1)、外向き (r − 1, r + 1)（dt*/dr = (r + 1)/(r − 1)）
  const coneLen = 0.07 * Math.min(w, h);
  const cone = (r: number, y: number, dr: number, dy: number) => {
    const sx = (dr / rMax) * w;
    const sy = (-dy / Math.max(yMax - yMin, 1e-9)) * h;
    const L = Math.hypot(sx, sy) || 1;
    return { x2: X(r) + (sx / L) * coneLen, y2: Y(y) + (sy / L) * coneLen };
  };

  return (
    <figure className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded bg-slate-950/60" role="img" aria-label={t('bhShowcase.clocks.diagram')}>
        <line x1={X(0)} y1={top} x2={X(0)} y2={top + h} stroke="#f87171" strokeWidth="2" />
        <line x1={X(1)} y1={top} x2={X(1)} y2={top + h} stroke="#f8fafc" strokeWidth="0.8" strokeDasharray="3 2" opacity="0.7" />
        <polyline points={poly(nowCurve)} fill="none" stroke="#f8fafc" strokeWidth="0.6" opacity="0.5" />
        {outRays.map((pts, i) =>
          pts.length > 1 ? (
            <polyline key={`o${i}`} points={poly(pts)} fill="none" stroke={CLOCK_COLORS[i]} strokeWidth="0.7" strokeDasharray="2 2" />
          ) : null,
        )}
        {inRay.length === 2 && <polyline points={poly(inRay)} fill="none" stroke="#f8fafc" strokeWidth="0.8" strokeDasharray="4 2" />}
        {wl.map((pts, i) =>
          pts.length > 1 ? <polyline key={i} points={poly(pts)} fill="none" stroke={CLOCK_COLORS[i]} strokeWidth="1.4" /> : null,
        )}
        {rows.map((c, i) => {
          if (!Number.isFinite(c.r) || c.r > rMax) return null;
          const y = efTime(Tnow, c.r);
          const a = cone(c.r, y, -1, 1);
          const b = cone(c.r, y, c.r - 1, c.r + 1);
          return (
            <g key={`c${i}`}>
              <line x1={X(c.r)} y1={Y(y)} x2={a.x2} y2={a.y2} stroke="#fde68a" strokeWidth="0.8" />
              <line x1={X(c.r)} y1={Y(y)} x2={b.x2} y2={b.y2} stroke="#fde68a" strokeWidth="0.8" />
              {cameraOn === i && <circle cx={X(c.r)} cy={Y(y)} r={6.6} fill="none" stroke="#f8fafc" strokeWidth="0.8" />}
              <PocketWatchGlyph
                tau={c.tauS}
                tick={num(s.clockTickS)}
                color={CLOCK_COLORS[i]}
                transform={`translate(${X(c.r)} ${Y(y)}) scale(0.55)`}
              />
            </g>
          );
        })}
        <text x={X(0) + 3} y={top + 8} fontSize="7" fill="#f87171">
          {t('bhShowcase.clocks.singularity')}
        </text>
        <text x={X(1) + 3} y={top + 8} fontSize="7" fill="#f8fafc">
          {t('bhShowcase.clocks.horizon')}
        </text>
        <text x={left + w} y={H - 4} fontSize="7" textAnchor="end" fill="#64748b">
          {t('bhShowcase.clocks.axisR')}
        </text>
        <text x={2} y={top + 8} fontSize="7" fill="#64748b">
          t*
        </text>
      </svg>
      <figcaption className="text-[10px] leading-snug text-slate-500">{t('bhShowcase.clocks.diagramCaption')}</figcaption>
    </figure>
  );
}

// ── 配置図（ADR 0014 §2.1）：置く面（赤道面）を真上から見た図。実際の位置で、光の曲がり・遅れは入らない ──

/** 配置図の半径の目盛り：ρ = log(1 + r) / log(1 + R_MAP)（地平面付近を広げ、20 R_s まで 1 枚に収める） */
const R_MAP = 25;
const MAP_SIZE = 260;
const MAP_PAD = 12;
const MAP_R = MAP_SIZE / 2 - MAP_PAD;
const mapRho = (r: number) => (MAP_R * Math.log1p(Math.max(r, 0))) / Math.log1p(R_MAP);
const mapR = (rho: number) => Math.expm1((Math.min(rho, MAP_R) / MAP_R) * Math.log1p(R_MAP));
/** 赤道面の点 (x, z)（y は捨てる）→ 図の座標（真上から：右 = +x、下 = +z） */
function toMap(x: number, z: number): [number, number] {
  const r = Math.hypot(x, z);
  if (!(r > 0)) return [MAP_SIZE / 2, MAP_SIZE / 2];
  const k = mapRho(r) / r;
  return [MAP_SIZE / 2 + x * k, MAP_SIZE / 2 + z * k];
}

export function ClocksPlacementMap({
  tel,
  t,
  send,
  edit,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  edit: (action: 'undo' | 'redo') => void;
}) {
  const s = tel.experiment.state ?? {};
  const rows = readClocks(s);
  const cameraOn = s.view === 'clocks' ? num(s.cameraOn) : -1;
  const selected = num(s.selectedClock);
  const [hoverR, setHoverR] = useState<number | null>(null);
  const normal: [number, number, number] = [num(s.placeNx) || 0, Number.isFinite(num(s.placeNy)) ? num(s.placeNy) : 1, num(s.placeNz) || 0];
  const dirX = num(s.distantDirX);
  const dirZ = num(s.distantDirZ);

  /** マウスの位置 → 図の座標・面の点・近くの時計 */
  const locate = (e: ReactMouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * MAP_SIZE;
    const my = ((e.clientY - rect.top) / rect.height) * MAP_SIZE;
    const dx = mx - MAP_SIZE / 2;
    const dz = my - MAP_SIZE / 2;
    const rho = Math.hypot(dx, dz);
    const r = mapR(rho);
    const point: [number, number, number] = rho > 0 ? [(dx / rho) * r, 0, (dz / rho) * r] : [0, 0, 0];
    let near = -1;
    let best = 9;
    rows.forEach((c, i) => {
      if (!Number.isFinite(c.x)) return;
      const [px, py] = toMap(c.x, c.z);
      const d = Math.hypot(px - mx, py - my);
      if (d < best) {
        best = d;
        near = i;
      }
    });
    return { point, r, near, inside: rho <= MAP_R };
  };

  const onMenu = (e: ReactMouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    const at = locate(e);
    if (!at.inside && at.near < 0) return;
    const info: PickInfo =
      at.near >= 0
        ? {
            target: { kind: 'clock', index: at.near },
            point: null,
            normal: null,
          }
        : { target: null, point: at.point, normal };
    const ed = tel.experiment.edit;
    const menu = sharedContextMenu();
    menu.notFoundLabel = t('bhShowcase.menu.notFound');
    menu.show(
      e.clientX,
      e.clientY,
      buildClockMenu(
        {
          state: s,
          canUndo: !!ed?.canUndo,
          canRedo: !!ed?.canRedo,
          canPaste: !!ed?.canPaste,
          t,
          send,
          edit,
        },
        info,
      ),
    );
  };

  const c0 = MAP_SIZE / 2;
  const ring = (r: number) => mapRho(r);
  const ticks = [1, 1.5, 3, 6, 10, 20];
  return (
    <figure className="mt-1">
      <svg
        viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`}
        className="w-full cursor-crosshair rounded bg-slate-950/60"
        role="img"
        aria-label={t('bhShowcase.map.title')}
        onContextMenu={onMenu}
        onClick={(e) => {
          const at = locate(e);
          if (at.near >= 0) send('clockSelect', at.near);
        }}
        onMouseMove={(e) => {
          const at = locate(e);
          setHoverR(at.inside ? at.r : null);
        }}
        onMouseLeave={() => setHoverR(null)}
      >
        <circle cx={c0} cy={c0} r={ring(R_MAP)} fill="none" stroke="#1e293b" />
        {ticks.map((r) => (
          <circle
            key={r}
            cx={c0}
            cy={c0}
            r={ring(r)}
            fill={r === 1 ? '#000' : 'none'}
            stroke={r === 1 ? '#f8fafc' : r === 1.5 ? '#fbbf24' : '#334155'}
            strokeWidth={r === 1 ? 0.9 : 0.6}
            strokeDasharray={r === 1 ? undefined : r === 1.5 ? '3 2' : '1 2'}
            opacity={r === 1 ? 0.9 : 0.8}
          />
        ))}
        {ticks.slice(1).map((r) => (
          <text key={`t${r}`} x={c0 + ring(r) + 1.5} y={c0 - 2} fontSize="6.5" fill={r === 1.5 ? '#fbbf24' : '#64748b'}>
            {r}
          </text>
        ))}
        {Number.isFinite(dirX) && Number.isFinite(dirZ) && Math.hypot(dirX, dirZ) > 1e-6 && (
          <g>
            <line
              x1={c0 + (dirX / Math.hypot(dirX, dirZ)) * ring(R_MAP) * 0.8}
              y1={c0 + (dirZ / Math.hypot(dirX, dirZ)) * ring(R_MAP) * 0.8}
              x2={c0 + (dirX / Math.hypot(dirX, dirZ)) * ring(R_MAP)}
              y2={c0 + (dirZ / Math.hypot(dirX, dirZ)) * ring(R_MAP)}
              stroke="#e2e8f0"
              strokeWidth="1.2"
            />
            <text
              x={c0 + (dirX / Math.hypot(dirX, dirZ)) * ring(R_MAP) * 0.78}
              y={c0 + (dirZ / Math.hypot(dirX, dirZ)) * ring(R_MAP) * 0.78 - 4}
              fontSize="7"
              textAnchor="middle"
              fill="#e2e8f0"
            >
              {t('bhShowcase.map.distant')}
            </text>
          </g>
        )}
        {rows.map((c, i) => {
          if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) return null;
          const [px, py] = toMap(c.x, c.z);
          const offPlane = Math.abs(c.y) > 1e-3;
          const color = CLOCK_COLORS[i];
          return (
            <g key={i}>
              {c.kind !== 'circular' && <line x1={c0} y1={c0} x2={px} y2={py} stroke={color} strokeWidth="0.5" opacity="0.35" />}
              {c.kind === 'circular' && !offPlane && (
                <circle cx={c0} cy={c0} r={ring(c.radius)} fill="none" stroke={color} strokeWidth="0.5" opacity="0.4" />
              )}
              {selected === i && <circle cx={px} cy={py} r={6.5} fill="none" stroke="#f8fafc" strokeWidth="0.8" />}
              <circle cx={px} cy={py} r={cameraOn === i ? 4.2 : 3.4} fill={offPlane ? 'none' : color} stroke={color} strokeWidth="1.2" />
              <text x={px + 5} y={py - 4} fontSize="7.5" fill={color}>
                #{i + 1}
                {cameraOn === i ? ` ${t('bhShowcase.clocks.you')}` : ''}
              </text>
            </g>
          );
        })}
        <text x={MAP_SIZE - 4} y={MAP_SIZE - 4} fontSize="7" textAnchor="end" fill="#94a3b8">
          {hoverR !== null ? `r = ${formatNumber(hoverR)} R_s` : ''}
        </text>
      </svg>
      <figcaption className="text-[10px] leading-snug text-slate-500">{t('bhShowcase.map.caption')}</figcaption>
    </figure>
  );
}
