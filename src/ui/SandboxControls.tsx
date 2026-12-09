import type { EngineTelemetry, TelemetryValue } from '../core/types';
import { PLACE_PLANES, SANDBOX_PRESET_IDS } from '../experiments/sandbox/params';
import type { TranslateFn } from '../i18n';
import { BODY_RANGES, STAR_INITIAL_MASSES, starAgeRange, type BodySpec, type NumberRange } from '../world/bodies';
import { EARTH_MASS, EARTH_RADIUS } from '../world/units';
import { ValueSlider } from './CometControls';
import { formatNumber } from './format';
import { Panel, SubHeading, ToggleButton } from './primitives';
import { CLASS_ICON, bodyLabel, formatLength, formatMass, readSandboxBodies, type SandboxBodyRow } from './sandboxState';
import { formatDuration } from './TimeControls';

type SendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, string | number>>) => void;

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);
const scaled = (r: NumberRange, k: number): NumberRange => ({ min: r.min / k, max: r.max / k, default: r.default / k });

/** 選んだ天体のパラメータ（スライダーを動かすたびに送る。同じ天体の連続した変更は 1 回の「元に戻す」にまとまる） */
function BodyEditor({ row, t, send }: { row: SandboxBodyRow; t: TranslateFn; send: SendFn }) {
  const s: BodySpec = row.spec;
  const id = row.id;
  const set = (patch: Record<string, number>) => send('update', { id, ...patch });
  switch (s.class) {
    case 'black_hole':
      return (
        <>
          <ValueSlider
            label={t('sandbox.params.mass')}
            range={BODY_RANGES.black_hole.mass}
            value={s.mass}
            step={0.01}
            digits={1}
            log
            format={() => formatMass(s.mass, t)}
            onChange={(v) => set({ mass: v })}
          />
          <ValueSlider
            label={t('sandbox.params.spin')}
            range={BODY_RANGES.black_hole.spin}
            value={s.spin}
            step={0.001}
            digits={3}
            format={(v) => v}
            onChange={(v) => set({ spin: v })}
          />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.spinNote')}</p>
        </>
      );
    case 'star': {
      const age = starAgeRange(s.initialMass);
      return (
        <>
          <SubHeading>{t('sandbox.params.initialMass')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {STAR_INITIAL_MASSES.map((m) => (
              <ToggleButton key={m} active={s.initialMass === m} onClick={() => set({ initialMass: m })}>
                {t('sandbox.units.msun', { v: m })}
              </ToggleButton>
            ))}
          </div>
          <ValueSlider
            label={t('sandbox.params.age')}
            range={scaled(age, 1e6)}
            value={s.ageYr / 1e6}
            step={Math.max(0.01, (age.max - age.min) / 1e6 / 1000)}
            digits={2}
            format={(v) => t('sandbox.units.myr', { v })}
            onChange={(v) => set({ ageYr: v * 1e6 })}
          />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.ageNote')}</p>
        </>
      );
    }
    case 'neutron_star':
      return (
        <>
          <ValueSlider
            label={t('sandbox.params.mass')}
            range={BODY_RANGES.neutron_star.mass}
            value={s.mass}
            step={0.01}
            digits={2}
            format={(v) => t('sandbox.units.msun', { v })}
            onChange={(v) => set({ mass: v })}
          />
          <ValueSlider
            label={t('sandbox.params.radius')}
            range={BODY_RANGES.neutron_star.radiusKm}
            value={s.radiusKm}
            step={0.1}
            digits={1}
            format={(v) => t('sandbox.units.km', { v })}
            onChange={(v) => set({ radiusKm: v })}
          />
        </>
      );
    case 'white_dwarf':
      return (
        <ValueSlider
          label={t('sandbox.params.mass')}
          range={BODY_RANGES.white_dwarf.mass}
          value={s.mass}
          step={0.01}
          digits={2}
          format={(v) => t('sandbox.units.msun', { v })}
          onChange={(v) => set({ mass: v })}
        />
      );
    case 'planet':
      return (
        <>
          <ValueSlider
            label={t('sandbox.params.mass')}
            range={scaled(BODY_RANGES.planet.mass, EARTH_MASS)}
            value={s.mass / EARTH_MASS}
            step={0.001}
            digits={3}
            log
            format={(v) => t('sandbox.units.mearth', { v })}
            onChange={(v) => set({ mass: v * EARTH_MASS })}
          />
          <ValueSlider
            label={t('sandbox.params.radius')}
            range={scaled(BODY_RANGES.planet.radius, EARTH_RADIUS)}
            value={s.radius / EARTH_RADIUS}
            step={0.001}
            digits={3}
            log
            format={(v) => t('sandbox.units.rearth', { v })}
            onChange={(v) => set({ radius: v * EARTH_RADIUS })}
          />
        </>
      );
    case 'probe':
      return <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('sandbox.params.probeNote')}</p>;
  }
}

function Derived({ row, rows, t }: { row: SandboxBodyRow; rows: SandboxBodyRow[]; t: TranslateFn }) {
  const ref = rows.find((r) => r.id === row.refId);
  const line = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-slate-400">{label}</span>
      <span className="font-mono-num text-slate-100">{value}</span>
    </div>
  );
  return (
    <div className="mt-2 space-y-0.5 border-t border-slate-800 pt-2">
      {row.spec.class !== 'probe' && line(t('sandbox.derived.mass'), formatMass(row.mass, t))}
      {row.spec.class !== 'probe' &&
        line(t(row.spec.class === 'black_hole' ? 'sandbox.derived.horizon' : 'sandbox.derived.radius'), formatLength(row.radius, t))}
      {row.teffK !== null && line(t('sandbox.derived.teff'), `${formatNumber(Math.round(row.teffK))} K`)}
      {row.luminosity !== null &&
        line(t('sandbox.derived.luminosity'), t('sandbox.units.lsun', { v: formatNumber(Number(row.luminosity.toPrecision(4))) }))}
      {row.phase && line(t('sandbox.derived.phase'), t(`stellarEvolution.phases.${row.phase}`))}
      {ref && row.refDist !== null && line(t('sandbox.derived.distanceTo', { name: bodyLabel(ref.spec, t) }), formatLength(row.refDist, t))}
      {line(t('sandbox.derived.speed'), t('sandbox.units.kms', { v: formatNumber(Number(row.speedKmS.toPrecision(4))) }))}
      {line(t('sandbox.derived.tau'), formatDuration(row.tauS, t))}
      {line(t('sandbox.derived.rate'), row.rateMinus1.toExponential(3))}
    </div>
  );
}

/** sandbox の操作パネル（右のパネルの「実験」タブ）。状態は telemetry().state から読む */
export function SandboxControls({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const selected = num(s.selectedId);
  const focus = num(s.focusId);
  const row = rows.find((r) => r.id === selected);
  const onOff = (label: string, on: boolean) => `${label}: ${t(on ? 'hud.on' : 'hud.off')}`;
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;

  return (
    <Panel title={t('experiments.sandbox.title')}>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <div className="flex flex-col gap-1">
        {SANDBOX_PRESET_IDS.map((id) => (
          <ToggleButton key={id} active={s.preset === id} onClick={() => send('preset', id)}>
            {t(`sandbox.presets.${id}.title`)}
          </ToggleButton>
        ))}
      </div>
      {typeof s.preset === 'string' && s.preset !== '' && note(`sandbox.presets.${s.preset}.desc`)}

      <SubHeading>{t('sandbox.bodies')}</SubHeading>
      {rows.length === 0 ? (
        note('sandbox.emptyHint')
      ) : (
        <ul className="space-y-0.5">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => send('select', r.id)}
                className={`flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-xs ${
                  r.id === selected ? 'bg-cyan-900/50 text-cyan-100' : 'text-slate-200 hover:bg-slate-800/70'
                }`}
              >
                <span>
                  <span className="text-slate-400">{CLASS_ICON[r.spec.class]}</span> {bodyLabel(r.spec, t)}
                  {r.id === focus && <span className="text-cyan-300"> ◎ {t('sandbox.following')}</span>}
                </span>
                <span className="font-mono-num text-[10px] text-slate-400">{r.spec.class === 'probe' ? '' : formatMass(r.mass, t)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {note('sandbox.addHint')}

      {row && (
        <div className="mt-2 rounded border border-slate-700/80 p-2">
          <h3 className="text-xs font-semibold text-slate-100">
            {CLASS_ICON[row.spec.class]} {bodyLabel(row.spec, t)}
          </h3>
          <BodyEditor row={row} t={t} send={send} />
          <Derived row={row} rows={rows} t={t} />
          <div className="mt-2 flex flex-wrap gap-1">
            <ToggleButton active={row.id === focus} onClick={() => send('focus', row.id === focus ? -1 : row.id)}>
              {t(row.id === focus ? 'sandbox.menu.unfollow' : 'sandbox.menu.follow')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => send('circular', row.id)}>
              {t('sandbox.menu.circular')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => send('copy', row.id)}>
              {t('sandbox.menu.copy')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => send('remove', row.id)}>
              {t('sandbox.menu.remove')}
            </ToggleButton>
          </div>
        </div>
      )}

      <SubHeading>{t('sandbox.gravity')}</SubHeading>
      <ToggleButton active={s.onePN !== false} onClick={() => send('onePN', s.onePN === false)}>
        {onOff(t('sandbox.onePN'), s.onePN !== false)}
      </ToggleButton>
      {note('sandbox.onePNNote')}

      <SubHeading>{t('sandbox.placing')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {PLACE_PLANES.map((p) => (
          <ToggleButton key={p} active={s.plane === p} onClick={() => send('plane', p)}>
            {t(`sandbox.planes.${p}`)}
          </ToggleButton>
        ))}
      </div>
      {note('sandbox.planeNote')}

      <SubHeading>{t('sandbox.display')}</SubHeading>
      <ToggleButton active={s.exaggerate === true} onClick={() => send('exaggerate', s.exaggerate !== true)}>
        {onOff(t('sandbox.exaggerate'), s.exaggerate === true)}
      </ToggleButton>
      {note('sandbox.exaggerateNote')}
    </Panel>
  );
}

/** 左の列：天体と時計の表（固有時間と時計の進み） */
export function SandboxTable({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const selected = num(s.selectedId);
  if (rows.length === 0) return null;
  return (
    <section
      aria-label={t('sandbox.table.title')}
      className="pointer-events-auto shrink-0 rounded-md border border-slate-700/70 bg-slate-950/80 p-2 text-[11px] shadow-lg backdrop-blur-sm"
    >
      <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('sandbox.table.title')}</h2>
      <table className="w-full font-mono-num">
        <thead className="text-[10px] text-slate-500">
          <tr>
            <th className="text-left font-normal">{t('sandbox.table.body')}</th>
            <th className="text-right font-normal">{t('sandbox.table.distance')}</th>
            <th className="text-right font-normal">{t('sandbox.table.tau')}</th>
            <th className="text-right font-normal">dτ/dt − 1</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              onClick={() => send('select', r.id)}
              className={`cursor-pointer ${r.id === selected ? 'text-cyan-100' : 'text-slate-200 hover:text-slate-50'}`}
            >
              <td className="text-left">
                <span className="text-slate-400">{CLASS_ICON[r.spec.class]}</span> {bodyLabel(r.spec, t)}
              </td>
              <td className="text-right">{r.refDist !== null ? formatLength(r.refDist, t) : '—'}</td>
              <td className="text-right">{formatDuration(r.tauS, t)}</td>
              <td className="text-right">{r.rateMinus1.toExponential(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.table.note')}</p>
    </section>
  );
}

/** 画面の上：接触で止まった・強い重力の知らせ */
export function SandboxBanners({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const name = (id: number) => {
    const r = rows.find((x) => x.id === id);
    return r ? bodyLabel(r.spec, t) : '?';
  };
  return (
    <>
      {s.contact === true && (
        <div
          role="alert"
          className="pointer-events-none rounded border border-amber-400/70 bg-amber-950/80 px-3 py-1.5 text-xs text-amber-100"
        >
          {t('sandbox.contactBanner', { a: name(num(s.contactA)), b: name(num(s.contactB)) })}
        </div>
      )}
      {s.strongField === true && s.contact !== true && (
        <div className="pointer-events-none rounded border border-fuchsia-400/60 bg-fuchsia-950/70 px-3 py-1 text-[11px] text-fuchsia-100">
          {t('sandbox.strongFieldBanner', { v: formatNumber(num(s.compactness)) })}
        </div>
      )}
    </>
  );
}
