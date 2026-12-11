import { useEffect, useRef, useState, type ReactNode } from 'react';
import { buildBodyTree, type TreeNode } from './bodyTree';
import { GOTO_DSOS, GOTO_STARS, gotoFixedName, starName } from '../world/gotoTargets';
import { formatDec, formatRa } from '../world/pointing';
import type { EngineTelemetry, TelemetryValue } from '../core/types';
import { BANDS, TONE_MAPS } from '../experiments/bh-showcase/params';
import { PLACE_PLANES, SANDBOX_PRESET_GROUPS, SANDBOX_PRESET_IDS } from '../experiments/sandbox/params';
import type { Language, TranslateFn } from '../i18n';
import { BODY_RANGES, STAR_INITIAL_MASSES, starAgeRange, type BodySpec, type NumberRange } from '../world/bodies';
import { decodeSceneCode, sceneToText } from '../world/sceneCode';
import { observerRadiusRange, type ObserverBodyKind, type SceneObserver } from '../world/observer';
import { EARTH_MASS, EARTH_RADIUS, JUPITER_MASS, JUPITER_RADIUS, KM, schwarzschildRadius } from '../world/units';
import { ValueSlider } from './CometControls';
import { GAS_GIANT_MIN_MASS } from '../render/sandbox/closeRouting';
import { KP_RANGE } from '../physics/aurora';
import { CME_RANGES, flareClass } from '../physics/spaceWeather';
import { TELESCOPE_RANGES } from '../physics/telescope';
import { LANDSCAPES, DEFAULT_STAND_SITE, STAND_SITE_RANGES } from '../world/standSite';
import { formatNumber } from './format';
import { Checkbox, Panel, SubHeading, ToggleButton } from './primitives';
import { CLASS_ICON, bodyLabel, formatLength, formatMass, readSandboxBodies, type SandboxBodyRow } from './sandboxState';
import { formatDuration } from './TimeControls';
import { clockLagPerDay, hasStrongClocks, lagParts, sortByLag } from './clockRate';
import { msFromParts, partsFromMs, type DateParts } from './dateParts';
import { EPOCH_YEAR_RANGE } from '../world/scene';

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
          {/* 降着円盤・ジェット（ADR 0021 §5）：カメラが近づいてレイトレーサーで描くときに見える */}
          <div className="mt-1 flex flex-wrap gap-1">
            <Checkbox checked={s.disk === 1} onChange={() => set({ disk: s.disk === 1 ? 0 : 1 })} label={t('sandbox.params.disk')} />
            {s.spin > 0 && (
              <Checkbox checked={s.jet === 1} onChange={() => set({ jet: s.jet === 1 ? 0 : 1 })} label={t('sandbox.params.jet')} />
            )}
          </div>
          {s.spin > 0 && s.disk === 1 && (
            <ValueSlider
              label={t('sandbox.params.diskTilt')}
              range={BODY_RANGES.black_hole.diskTiltDeg}
              value={s.diskTiltDeg}
              step={1}
              digits={0}
              format={(v) => `${v}°`}
              onChange={(v) => set({ diskTiltDeg: v })}
            />
          )}
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.diskNote')}</p>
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
          <ValueSlider
            label={t('sandbox.params.spinHz')}
            range={BODY_RANGES.neutron_star.spinHz}
            value={s.spinHz}
            step={0.5}
            digits={1}
            format={(v) => t('sandbox.units.hz', { v })}
            onChange={(v) => set({ spinHz: v })}
          />
          {s.spinHz > 0 && (
            <ValueSlider
              label={t('sandbox.params.magneticTilt')}
              range={BODY_RANGES.neutron_star.magneticTiltDeg}
              value={s.magneticTiltDeg}
              step={1}
              digits={0}
              format={(v) => `${v}°`}
              onChange={(v) => set({ magneticTiltDeg: v })}
            />
          )}
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.pulsarNote')}</p>
        </>
      );
    case 'white_dwarf': {
      // 半径：0 なら質量と半径の関係から（ADR 0024 §2.1）。スライダーを動かすと測定値などを直接入れられる
      const rKm = BODY_RANGES.white_dwarf.radiusKm;
      return (
        <>
          <ValueSlider
            label={t('sandbox.params.mass')}
            range={BODY_RANGES.white_dwarf.mass}
            value={s.mass}
            step={0.01}
            digits={2}
            format={(v) => t('sandbox.units.msun', { v })}
            onChange={(v) => set({ mass: v })}
          />
          <div className="mt-1 flex flex-wrap gap-1">
            <Checkbox checked={s.radiusKm === 0} onChange={() => set({ radiusKm: s.radiusKm === 0 ? Math.round(row.radius / KM) : 0 })} label={t('sandbox.params.wdRadiusFromMass')} />
          </div>
          {s.radiusKm !== 0 && (
            <ValueSlider
              label={t('sandbox.params.radius')}
              range={{ min: rKm.min, max: rKm.max, default: 5000 }}
              value={s.radiusKm}
              step={10}
              digits={0}
              format={(v) => t('sandbox.units.km', { v })}
              onChange={(v) => set({ radiusKm: v })}
            />
          )}
          <ValueSlider
            label={t('sandbox.params.teff')}
            range={BODY_RANGES.white_dwarf.teffK}
            value={s.teffK}
            step={10}
            digits={0}
            log
            format={(v) => t('sandbox.units.kelvin', { v })}
            onChange={(v) => set({ teffK: v })}
          />
        </>
      );
    }
    case 'brown_dwarf':
      return (
        <>
          <ValueSlider
            label={t('sandbox.params.mass')}
            range={scaled(BODY_RANGES.brown_dwarf.mass, JUPITER_MASS)}
            value={s.mass / JUPITER_MASS}
            step={0.1}
            digits={1}
            format={(v) => t('sandbox.units.mjup', { v })}
            onChange={(v) => set({ mass: v * JUPITER_MASS })}
          />
          <ValueSlider
            label={t('sandbox.params.radius')}
            range={scaled(BODY_RANGES.brown_dwarf.radius, JUPITER_RADIUS)}
            value={s.radius / JUPITER_RADIUS}
            step={0.01}
            digits={2}
            format={(v) => t('sandbox.units.rjup', { v })}
            onChange={(v) => set({ radius: v * JUPITER_RADIUS })}
          />
          <ValueSlider
            label={t('sandbox.params.teff')}
            range={BODY_RANGES.brown_dwarf.teffK}
            value={s.teffK}
            step={10}
            digits={0}
            format={(v) => t('sandbox.units.kelvin', { v })}
            onChange={(v) => set({ teffK: v })}
          />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.brownDwarfNote')}</p>
        </>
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
          {/* 扁平・自転・環（ADR 0024 §2.1）：ガス惑星（10 地球質量以上）に近づくと描く */}
          <ValueSlider
            label={t('sandbox.params.flattening')}
            range={BODY_RANGES.planet.flattening}
            value={s.flattening}
            step={0.001}
            digits={3}
            format={(v) => v}
            onChange={(v) => set({ flattening: v })}
          />
          <ValueSlider
            label={t('sandbox.params.rotationHours')}
            range={BODY_RANGES.planet.rotationHours}
            value={s.rotationHours}
            step={0.01}
            digits={2}
            log
            format={(v) => t('sandbox.units.hours', { v })}
            onChange={(v) => set({ rotationHours: v })}
          />
          {/* 自転軸の傾き（ADR 0027 V4）：環の照らされ方・季節 */}
          <ValueSlider
            label={t('sandbox.params.obliquityDeg')}
            range={BODY_RANGES.planet.obliquityDeg}
            value={s.obliquityDeg}
            step={0.1}
            digits={1}
            format={(v) => `${v}°`}
            onChange={(v) => set({ obliquityDeg: v })}
          />
          <div className="mt-1 flex flex-wrap gap-1">
            <Checkbox checked={s.ring === 1} onChange={() => set({ ring: s.ring === 1 ? 0 : 1 })} label={t('sandbox.params.ring')} />
          </div>
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.planetNote')}</p>
        </>
      );
    case 'comet': {
      // 彗星（ADR 0032）：核の半径・全光度の H と n・塵の割合
      const r = BODY_RANGES.comet;
      return (
        <>
          <ValueSlider label={t('sandbox.params.cometRadiusKm')} range={r.radiusKm} value={s.radiusKm} step={0.1} digits={1} log format={(v) => t('sandbox.units.km', { v })} onChange={(v) => set({ radiusKm: v })} />
          <ValueSlider label={t('sandbox.params.cometAbsMag')} range={r.absMag} value={s.absMag} step={0.1} digits={1} format={(v) => v} onChange={(v) => set({ absMag: v })} />
          <ValueSlider label={t('sandbox.params.cometActivityN')} range={r.activityN} value={s.activityN} step={0.1} digits={1} format={(v) => v} onChange={(v) => set({ activityN: v })} />
          <ValueSlider label={t('sandbox.params.cometDust')} range={r.dust} value={s.dust} step={0.01} digits={2} format={(v) => v} onChange={(v) => set({ dust: v })} />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.params.cometNote')}</p>
        </>
      );
    }
    case 'probe':
      return <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('sandbox.params.probeNote')}</p>;
  }
}

/** 名前の欄（ADR 0017 §2.4）。入力中はテレメトリ（10〜15 Hz）で上書きしないよう手元に持つ。天体を選び直すと key で作り直す */
function NameField({ row, t, send }: { row: SandboxBodyRow; t: TranslateFn; send: SendFn }) {
  const [value, setValue] = useState(row.spec.name);
  return (
    <label className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
      {t('sandbox.name')}
      <input
        type="text"
        maxLength={40}
        value={value}
        placeholder={t('sandbox.namePlaceholder')}
        onChange={(e) => {
          setValue(e.target.value);
          send('update', { id: row.id, name: e.target.value });
        }}
        className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs text-slate-100 placeholder:text-slate-600"
      />
    </label>
  );
}

/** 読み込むファイルの大きさの上限 [byte]（天体 32 個のシーン JSON は数十 KB） */
const SCENE_FILE_MAX_BYTES = 1_000_000;

/** シーン JSON の書き出し・読み込み（ADR 0017 §2.5）。ファイルはブラウザの中だけで扱い、外へ送らない */
function SceneFile({ code, error, t, send }: { code: string; error: boolean; t: TranslateFn; send: SendFn }) {
  const input = useRef<HTMLInputElement>(null);
  const exportJson = () => {
    const doc = decodeSceneCode(code);
    if (!doc) return;
    const url = URL.createObjectURL(new Blob([sceneToText(doc)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'astrosandbox-scene.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={false} onClick={exportJson}>
          {t('sandbox.exportJson')}
        </ToggleButton>
        <ToggleButton active={false} onClick={() => input.current?.click()}>
          {t('sandbox.importJson')}
        </ToggleButton>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            if (f.size > SCENE_FILE_MAX_BYTES) {
              send('loadScene', '');
              return;
            }
            f.text().then(
              (text) => send('loadScene', text),
              () => send('loadScene', ''),
            );
          }}
        />
      </div>
      {error && (
        <p role="alert" className="mt-1 text-[11px] leading-snug text-amber-300">
          {t('sandbox.sceneError')}
        </p>
      )}
      <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('sandbox.sceneNote')}</p>
    </>
  );
}

/** 観測者を置く（ADR 0022）：選んだ BH・中性子星のまわりに、止まる・周回・落下の観測者を置き、その目で描く */
const OBSERVER_DEFAULT_RS: Record<SceneObserver['mode'], number> = { hover: 5, orbit: 10, fall: 5 };

function ObserverEditor({ row, s, t, send }: { row: SandboxBodyRow; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const spec = row.spec;
  if (spec.class !== 'black_hole' && spec.class !== 'neutron_star') return null;
  const chi = spec.class === 'black_hole' ? spec.spin : 0;
  const kind: ObserverBodyKind = spec.class === 'neutron_star' ? 'neutron_star' : chi > 0 ? 'kerr' : 'schwarzschild';
  const starRadiusRs = kind === 'neutron_star' ? row.radius / schwarzschildRadius(row.mass) : 0;
  const here = num(s.observerBody) === row.id;
  const mode = here && typeof s.observerMode === 'string' ? s.observerMode : 'free';
  const split = here && s.observerSplit === true;
  const surface = here && s.observerSurface === true;
  const place = (m: SceneObserver['mode'], radiusRs?: number, splitOn = split, surfaceOn = surface) => {
    const range = observerRadiusRange(m, kind, chi, starRadiusRs);
    const r = radiusRs ?? (here && mode !== 'free' ? num(s.observerRadiusRs) : OBSERVER_DEFAULT_RS[m]);
    send('observer', {
      mode: m,
      body: row.id,
      radiusRs: Math.max(range.min, Math.min(range.max, r)),
      split: splitOn ? 1 : 0,
      surface: surfaceOn ? 1 : 0,
    });
  };
  const range = mode !== 'free' ? observerRadiusRange(mode as SceneObserver['mode'], kind, chi, starRadiusRs) : null;
  return (
    <div className="mt-2 border-t border-slate-800 pt-2">
      <div className="text-[11px] text-slate-400">{t('sandbox.observer.title')}</div>
      <div className="mt-1 flex flex-wrap gap-1">
        <ToggleButton active={mode === 'free'} onClick={() => mode !== 'free' && send('observer', 'free')}>
          {t('sandbox.observer.free')}
        </ToggleButton>
        {(['hover', 'orbit', 'fall'] as const).map((m) => (
          <ToggleButton key={m} active={mode === m} onClick={() => place(m)}>
            {t(`sandbox.observer.${m}`)}
          </ToggleButton>
        ))}
      </div>
      {range && (
        <ValueSlider
          label={t('sandbox.observer.radius')}
          range={{ min: range.min, max: Math.min(range.max, 200), default: range.min }}
          value={num(s.observerRadiusRs)}
          step={0.01}
          digits={2}
          log
          format={(v) => `${v} ${t('sandbox.units.rs')}`}
          onChange={(v) => place(mode as SceneObserver['mode'], v)}
        />
      )}
      {mode === 'orbit' && kind === 'schwarzschild' && (
        <div className="mt-1">
          <Checkbox checked={surface} onChange={() => place('orbit', undefined, false, !surface)} label={t('sandbox.observer.surface')} />
        </div>
      )}
      {mode === 'fall' && kind === 'schwarzschild' && (
        <div className="mt-1">
          <Checkbox checked={split} onChange={() => place('fall', undefined, !split)} label={t('sandbox.observer.split')} />
        </div>
      )}
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.observer.note')}</p>
    </div>
  );
}

/** 時計の進みを「1 日に 2.58 ms 遅れる」の形で（ADR 0055 追記 3） */
function lagText(rateMinus1: number, t: TranslateFn): string {
  if (!Number.isFinite(rateMinus1)) return '—';
  const lag = clockLagPerDay(rateMinus1);
  const p = lagParts(lag);
  return t(lag < 0 ? 'sandbox.clock.fast' : 'sandbox.clock.slow', { v: t(`time.units.${p.unit}`, { v: formatNumber(p.value) }) });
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
      <div className="flex items-baseline justify-between gap-3 text-[11px]" title={`dτ/dt − 1 = ${row.rateMinus1.toExponential(3)}`}>
        <span className="text-slate-400">{t('sandbox.derived.rate')}</span>
        <span className="font-mono-num text-slate-100">{lagText(row.rateMinus1, t)}</span>
      </div>
    </div>
  );
}

/** sandbox の操作パネル（右のパネルの「実験」タブ）。状態は telemetry().state から読む */
/** 立てる天体の種類（closeRouting.standKindOf と同じ条件。UI は行の情報から決める） */
function standKind(row: SandboxBodyRow): 'sun' | 'rocky' | null {
  if (row.spec.class === 'star' && row.spec.initialMass === 1 && row.phase === 'ms') return 'sun';
  if (row.spec.class === 'planet' && row.spec.mass < GAS_GIANT_MIN_MASS) return 'rocky';
  // 彗星の核（ADR 0037）
  if (row.spec.class === 'comet') return 'rocky';
  return null;
}

/** 流星（ADR 0030）：いま地球が通っている流星群と ZHR、数の倍率 */
const METEOR_BOOSTS = [1, 10, 100, 1000] as const;
function MeteorPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const info = typeof s.meteorInfo === 'string' ? s.meteorInfo : '';
  if (!info) return null;
  const showers = info
    .split(';')
    .map((x) => x.split(':'))
    .filter((x) => x.length === 2);
  const boost = num(s.meteorBoost) ?? 1;
  return (
    <>
      <div className="mt-2 text-[11px] text-slate-400">{t('sandbox.meteor.title')}</div>
      <ul className="mt-0.5 text-[11px] text-slate-300">
        {showers.map(([id, zhr]) => (
          <li key={id}>{t('sandbox.meteor.row', { name: t(`sandbox.meteor.name.${id}`), zhr })}</li>
        ))}
      </ul>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-slate-400">{t('sandbox.meteor.boost')}</span>
        {METEOR_BOOSTS.map((k) => (
          <ToggleButton key={k} active={boost === k} onClick={() => send('meteorBoost', k)}>
            ×{k}
          </ToggleButton>
        ))}
      </div>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.meteor.note')}</p>
    </>
  );
}

/** 年の表示：天文学の年の数え方の 0 年以前は「紀元前」（0 年 = 紀元前 1 年） */
function yearLabel(y: number, t: TranslateFn): string {
  return y <= 0 ? t('sandbox.date.yearBc', { y: 1 - y, astro: y }) : t('sandbox.date.yearAd', { y });
}

/** 日時の表示（年は紀元前も読めるように自前で組む） */
function formatDate(ms: number, utc: boolean, t: TranslateFn): string {
  const p = partsFromMs(ms, utc);
  const d = new Date(ms);
  const sec = utc ? d.getUTCSeconds() : d.getSeconds();
  const z = (x: number) => String(x).padStart(2, '0');
  return `${yearLabel(p.year, t)} ${z(p.month)}/${z(p.day)} ${z(p.hour)}:${z(p.minute)}:${z(sec)}`;
}

/**
 * 日時（ADR 0040・0055）：時間の制御なので下の再生の帯に置く（ユーザーの要望 2026-12-12）。今の日時のボタンを押すと、
 * 年・月・日の数と時刻を入れる窓が開く（年は紀元前も、天文学の数え方）。日時のないシーンでも、入れるとその日時の太陽系になる
 */
export function DateDock({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const dateMs = num(s.dateMs);
  const has = Number.isFinite(dateMs);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<DateParts | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const shown = edit ?? partsFromMs(has ? dateMs : Date.now(), false);
  const apply = (ms: number) => {
    if (Number.isFinite(ms)) send('solarDate', new Date(ms).toISOString());
    setEdit(null);
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const cls = 'rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none';
  const field = (key: keyof DateParts, min: number, max: number, w: string) => (
    <input
      type="number"
      aria-label={t(`sandbox.date.part.${key}`)}
      title={t(`sandbox.date.part.${key}`)}
      className={`${cls} ${w}`}
      min={min}
      max={max}
      step={1}
      value={shown[key]}
      onChange={(e) => {
        const v = Math.round(Number(e.target.value));
        if (Number.isFinite(v)) setEdit({ ...shown, [key]: v });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') apply(msFromParts(shown, false));
      }}
    />
  );
  const z = (x: number) => String(x).padStart(2, '0');
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        title={t('sandbox.date.title')}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-7 items-center whitespace-nowrap rounded border px-1.5 text-[11px] transition-colors ${
          open ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100' : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100'
        }`}
      >
        {has ? formatDate(dateMs, false, t) : t('sandbox.date.none')} ▾
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t('sandbox.date.title')}
          className="absolute bottom-full left-0 mb-2 w-[20rem] max-w-[90vw] rounded-md border border-slate-700/70 bg-slate-950/95 p-3 text-slate-200 shadow-lg backdrop-blur-sm"
        >
          <SubHeading>{t('sandbox.date.title')}</SubHeading>
          {has && (
            <div className="text-[11px] text-slate-300">
              <div>{t('sandbox.date.local', { date: formatDate(dateMs, false, t) })}</div>
              <div className="text-slate-400">{t('sandbox.date.utc', { date: formatDate(dateMs, true, t) })}</div>
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
            {field('year', EPOCH_YEAR_RANGE.min, EPOCH_YEAR_RANGE.max, 'w-16')}
            <span>{t('sandbox.date.part.yearUnit')}</span>
            {field('month', 1, 12, 'w-10')}
            <span>/</span>
            {field('day', 1, 31, 'w-10')}
            <input
              type="time"
              aria-label={t('sandbox.date.part.time')}
              className={cls}
              value={`${z(shown.hour)}:${z(shown.minute)}`}
              onChange={(e) => {
                const m = /^(\d{2}):(\d{2})/.exec(e.target.value);
                if (m) setEdit({ ...shown, hour: Number(m[1]), minute: Number(m[2]) });
              }}
            />
          </div>
          {shown.year <= 0 && <div className="mt-0.5 text-[11px] text-slate-400">{yearLabel(shown.year, t)}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <ToggleButton active={false} onClick={() => apply(msFromParts(shown, false))}>
              {t('sandbox.date.apply')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => apply(Date.now())}>
              {t('sandbox.date.now')}
            </ToggleButton>
          </div>
          {smallNote(t, 'sandbox.date.note')}
        </div>
      )}
    </div>
  );
}

const smallNote = (t: TranslateFn, key: string) => <p className="mt-1 text-[10px] leading-snug text-slate-500">{t(key)}</p>;

/**
 * 望遠鏡（ADR 0046・0050）：口径・焦点距離・接眼レンズ・見かけ視野・シーイング・中央遮蔽・羽根の幅・正立。倍率・実視野などはテレメトリに
 */
function TelescopePanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const on = s.scopeOn === true;
  const R = TELESCOPE_RANGES;
  // 入り切り・正立は 1／0 で送る
  const set = (key: string, v: number | boolean) => send('telescope', { [key]: typeof v === 'boolean' ? (v ? 1 : 0) : v });
  return (
    <>
      <SubHeading>{t('sandbox.telescope.title')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        <Checkbox checked={on} onChange={() => set('on', !on)} label={t('sandbox.telescope.on')} />
        {on && (
          <Checkbox checked={s.scopeErect === true} onChange={() => set('erect', s.scopeErect !== true)} label={t('sandbox.telescope.erect')} />
        )}
      </div>
      {on && (
        <>
          <ValueSlider label={t('sandbox.telescope.aperture')} range={R.apertureMm} value={s.scopeAperture} step={1} digits={0} log format={(v) => `${v} mm`} onChange={(v) => set('apertureMm', v)} />
          <ValueSlider label={t('sandbox.telescope.focal')} range={R.focalMm} value={s.scopeFocal} step={1} digits={0} log format={(v) => `${v} mm`} onChange={(v) => set('focalMm', v)} />
          <ValueSlider label={t('sandbox.telescope.eyepiece')} range={R.eyepieceMm} value={s.scopeEyepiece} step={0.1} digits={1} log format={(v) => `${v} mm`} onChange={(v) => set('eyepieceMm', v)} />
          <ValueSlider label={t('sandbox.telescope.afov')} range={R.afovDeg} value={s.scopeAfov} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('afovDeg', v)} />
          <ValueSlider label={t('sandbox.telescope.seeing')} range={R.seeingArcsec} value={s.scopeSeeing} step={0.1} digits={1} format={(v) => `${v}″`} onChange={(v) => set('seeingArcsec', v)} />
          <ValueSlider label={t('sandbox.telescope.obstruction')} range={R.obstruction} value={s.scopeObstruction} step={0.01} digits={2} format={(v) => v} onChange={(v) => set('obstruction', v)} />
          <ValueSlider label={t('sandbox.telescope.vane')} range={R.vaneMm} value={s.scopeVane} step={0.1} digits={1} format={(v) => `${v} mm`} onChange={(v) => set('vaneMm', v)} />
        </>
      )}
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.telescope.note')}</p>
    </>
  );
}

/** 宇宙天気（ADR 0048）：フレアと CME を打ち出す。到着・磁気嵐・Kp は時刻から決まり、オーロラの Kp になる */
function SpaceWeatherPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const R = CME_RANGES;
  const set = (key: string, v: number) => send('cmeDraft', { [key]: v });
  return (
    <>
      <SubHeading>{t('sandbox.spaceWeather.title')}</SubHeading>
      <ValueSlider label={t('sandbox.spaceWeather.flare')} range={R.flareFlux} value={s.cmeFlareFlux} step={1e-7} digits={8} log format={(v) => flareClass(Number(v))} onChange={(v) => set('flareFlux', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.speed')} range={R.v0KmS} value={s.cmeV0} step={10} digits={0} format={(v) => `${v} km/s`} onChange={(v) => set('v0KmS', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.bs')} range={R.bsNt} value={s.cmeBs} step={1} digits={0} format={(v) => `${v} nT`} onChange={(v) => set('bsNt', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.halfWidth')} range={R.halfWidthDeg} value={s.cmeHalfWidth} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('halfWidthDeg', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.offset')} range={R.offsetDeg} value={s.cmeOffset} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('offsetDeg', v)} />
      <div className="mt-1 flex flex-wrap gap-1">
        <ToggleButton active={false} onClick={() => send('cmeLaunch', 1)}>
          {t('sandbox.spaceWeather.launch')}
        </ToggleButton>
        {s.cmeOn === true && (
          <ToggleButton active={false} onClick={() => send('cmeClear', 1)}>
            {t('sandbox.spaceWeather.clear')}
          </ToggleButton>
        )}
        {s.flareOn === true && (
          <ToggleButton active={false} onClick={() => send('flareStand', 1)}>
            {t('sandbox.flare.stand')}
          </ToggleButton>
        )}
      </div>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.spaceWeather.note')}</p>
      {s.flareOn === true && <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.flare.note')}</p>}
    </>
  );
}

/**
 * 視点（ADR 0033）：宇宙から見るか、天体の上に立つか。立つときは天体・緯度・経度・高度を選ぶ。
 * 岩石惑星（衛星も同じ種類）と太陽に似た恒星に立てる
 */
/** 重ね描き（名前・線・目盛り）の入り切り。方位・地平座標の線は地表に立つときだけ */
function OverlayPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const here = num(s.standOn) >= 0;
  // 線と名前を分ける（ユーザーの指摘 2026-12-12）。3 つ目は地表に立つときだけ
  const LINES = [
    ['gridAltAz', 'ovGridAltAz', true],
    ['gridEq', 'ovGridEq', false],
    ['orbits', 'ovOrbits', false],
    ['distanceGrid', 'ovDistanceGrid', false],
  ] as const;
  const NAMES = [
    ['compass', 'ovCompass', true],
    ['bodyNames', 'ovBodyNames', false],
    ['constellationNames', 'ovConstellationNames', false],
    ['dsoNames', 'ovDsoNames', false],
  ] as const;
  const boxes = (list: typeof LINES | typeof NAMES) => (
    <div className="flex flex-col gap-0.5">
      {list
        .filter(([, , groundOnly]) => !groundOnly || here)
        .map(([key, tel]) => (
          <Checkbox key={key} checked={s[tel] === true} onChange={() => send('overlay', { [key]: s[tel] !== true ? 1 : 0 })} label={t(`sandbox.overlay.${key}`)} />
        ))}
    </div>
  );
  return (
    <>
      <SubHeading>{t('sandbox.overlay.title')}</SubHeading>
      <div className="grid grid-cols-2 gap-x-2">
        <div>
          <div className="mb-0.5 text-[11px] text-slate-400">{t('sandbox.overlay.lines')}</div>
          {boxes(LINES)}
        </div>
        <div>
          <div className="mb-0.5 text-[11px] text-slate-400">{t('sandbox.overlay.names')}</div>
          {boxes(NAMES)}
        </div>
      </div>
    </>
  );
}

function ViewpointPanel({ rows, s, t, send }: { rows: SandboxBodyRow[]; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const standable = rows.filter((r) => standKind(r) !== null);
  const on = num(s.standOn);
  const here = standable.find((r) => r.id === on);
  const pickDefault = () => {
    // 地球に似た名前・大きさの天体があればそれ、なければ最初の岩石惑星、なければ恒星
    const earth = standable.find((r) => /earth|地球/i.test(r.spec.name ?? ''));
    const rocky = standable.find((r) => standKind(r) === 'rocky');
    return (earth ?? rocky ?? standable[0])?.id;
  };
  const deg = (v: string) => `${v}°`;
  const R = STAND_SITE_RANGES;
  return (
    <>
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={!here} onClick={() => send('standOn', -1)}>
          {t('sandbox.viewpoint.space')}
        </ToggleButton>
        <ToggleButton
          active={!!here}
          onClick={() => {
            const id = here?.id ?? pickDefault();
            if (id !== undefined) send('standOn', id);
          }}
        >
          {t('sandbox.viewpoint.ground')}
        </ToggleButton>
      </div>
      {standable.length === 0 && <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('sandbox.viewpoint.noStandable')}</p>}
      {here && (
        <>
          <label className="mt-2 block text-[11px] text-slate-400">
            {t('sandbox.viewpoint.body')}
            <select
              className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              value={here.id}
              onChange={(e) => send('standOn', Number(e.target.value))}
            >
              {standable.map((r) => (
                <option key={r.id} value={r.id}>
                  {CLASS_ICON[r.spec.class]} {bodyLabel(r.spec, t)}
                </option>
              ))}
            </select>
          </label>
          {standKind(here) === 'sun' && (
            <>
              <ValueSlider label={t('sandbox.viewpoint.lat')} range={{ min: R.latDeg[0], max: R.latDeg[1], default: DEFAULT_STAND_SITE.latDeg }} value={s.siteLat} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLat', v)} />
              <ValueSlider label={t('sandbox.viewpoint.lon')} range={{ min: R.lonDeg[0], max: R.lonDeg[1], default: DEFAULT_STAND_SITE.lonDeg }} value={s.siteLon} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLon', v)} />
            </>
          )}
          {standKind(here) === 'rocky' ? (
            <>
              <ValueSlider label={t('sandbox.viewpoint.lat')} range={{ min: R.latDeg[0], max: R.latDeg[1], default: DEFAULT_STAND_SITE.latDeg }} value={s.siteLat} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLat', v)} />
              <ValueSlider label={t('sandbox.viewpoint.lon')} range={{ min: R.lonDeg[0], max: R.lonDeg[1], default: DEFAULT_STAND_SITE.lonDeg }} value={s.siteLon} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLon', v)} />
              <ValueSlider
                label={t('sandbox.viewpoint.alt')}
                range={{ min: R.altitudeM[0], max: R.altitudeM[1], default: DEFAULT_STAND_SITE.altitudeM }}
                value={s.siteAlt}
                step={1}
                digits={0}
                log
                format={(v) => t('sandbox.viewpoint.meters', { v })}
                onChange={(v) => send('siteAlt', v)}
              />
              {here.spec.class === 'comet' ? (
                <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.viewpoint.nucleusNote')}</p>
              ) : (
                <>
                  {/* 大気のない天体（月など）には風景を置かない（ADR 0034 追記） */}
                  {s.rockyRegime !== 'airless' && (
                    <>
                      <div className="mt-2 text-[11px] text-slate-400">{t('sandbox.landscape.title')}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {LANDSCAPES.map((l) => (
                          <ToggleButton key={l} active={(s.siteLandscape ?? 'plain') === l} onClick={() => send('landscape', l)}>
                            {t(`sandbox.landscape.${l}`)}
                          </ToggleButton>
                        ))}
                      </div>
                    </>
                  )}
                  <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.viewpoint.groundNote')}</p>
                  <MeteorPanel s={s} t={t} send={send} />
                </>
              )}
            </>
          ) : (
            <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.standNote')}</p>
          )}
        </>
      )}
    </>
  );
}

/**
 * 天体の一覧の木（ユーザーの要望 2026-12-12）：親（影響圏の入れ子）の下に種類の組（惑星・準惑星と小惑星・彗星・探査機など）。
 * 衛星は惑星の ▸ で開く。クリックで選び、ダブルクリックでその天体へ寄る（zoomTo）
 */
function BodyTree({ rows, selected, focus, t, send }: { rows: SandboxBodyRow[]; selected: number; focus: number; t: TranslateFn; send: SendFn }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const byId = new Map(rows.map((r) => [r.id, r]));
  const tree = buildBodyTree(rows.map((r) => ({ id: r.id, cls: r.spec.class, mass: r.mass, parentId: r.parentId })));
  const toggle = (id: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // 子孫を含めた ID（組・惑星の入り切り）
  const allIds = (n: TreeNode): number[] => [n.id, ...n.groups.flatMap((g) => g.nodes.flatMap(allIds))];
  const setShown = (ids: number[], on: boolean) => send('hide', { ids: ids.join(','), on: on ? 1 : 0 });
  const hover = (id: number) => send('hover', id);
  const item = (n: TreeNode, depth: number): ReactNode => {
    const r = byId.get(n.id);
    if (!r) return null;
    const kids = n.groups.flatMap((g) => g.nodes);
    // 根の子は組の見出しで、惑星の子（衛星・人工衛星）は ▸ で開く
    const nested = depth > 0 && kids.length > 0;
    const isOpen = open.has(r.id);
    return (
      <li key={r.id}>
        <div className="flex items-center" style={{ paddingLeft: `${depth * 0.6}rem` }} onMouseEnter={() => hover(r.id)} onMouseLeave={() => hover(-1)}>
          <button
            type="button"
            aria-label={nested ? t(isOpen ? 'sandbox.tree.collapse' : 'sandbox.tree.expand') : undefined}
            onClick={() => nested && toggle(r.id)}
            className={`w-4 shrink-0 text-[10px] ${nested ? 'text-slate-400 hover:text-slate-100' : 'text-transparent'}`}
            tabIndex={nested ? 0 : -1}
          >
            {nested ? (isOpen ? '▾' : '▸') : '·'}
          </button>
          <input
            type="checkbox"
            className="mr-1 h-3 w-3 shrink-0 accent-cyan-500"
            checked={!r.hidden}
            aria-label={t('sandbox.tree.show', { name: bodyLabel(r.spec, t) })}
            title={t('sandbox.tree.showHint')}
            onChange={() => setShown(nested ? allIds(n) : [r.id], r.hidden)}
          />
          <button
            type="button"
            title={t('sandbox.tree.dblHint')}
            onClick={() => send('select', r.id)}
            onDoubleClick={() => send('zoomTo', r.id)}
            className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-xs ${
              r.id === selected ? 'bg-cyan-900/50 text-cyan-100' : r.hidden ? 'text-slate-500 hover:bg-slate-800/70' : 'text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <span className="truncate">
              <span className="text-slate-400">{CLASS_ICON[r.spec.class]}</span> {bodyLabel(r.spec, t)}
              {nested && <span className="text-slate-500"> ({kids.length})</span>}
              {r.id === focus && <span className="text-cyan-300"> ◎ {t('sandbox.following')}</span>}
            </span>
            <span className="font-mono-num shrink-0 text-[10px] text-slate-400">{r.spec.class === 'probe' ? '' : formatMass(r.mass, t)}</span>
          </button>
        </div>
        {depth === 0 && n.groups.length > 0 && (
          <div className="ml-2">
            {n.groups.map((g) => (
              <details key={g.key} open={g.key !== 'small' && g.key !== 'comets' && g.key !== 'probes' && g.key !== 'artificial'}>
                <summary className="cursor-pointer select-none py-0.5 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    className="mr-1 h-3 w-3 align-middle accent-cyan-500"
                    checked={g.nodes.some((c) => !byId.get(c.id)?.hidden)}
                    aria-label={t('sandbox.tree.show', { name: t(`sandbox.tree.groups.${g.key}`) })}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => {
                      const ids = g.nodes.flatMap(allIds);
                      setShown(ids, !g.nodes.some((c) => !byId.get(c.id)?.hidden));
                    }}
                  />
                  {t(`sandbox.tree.groups.${g.key}`)} <span className="text-slate-500">({g.nodes.length})</span>
                </summary>
                <ul className="space-y-0.5">{g.nodes.map((c) => item(c, 1))}</ul>
              </details>
            ))}
          </div>
        )}
        {/* 惑星を開くと組の見出し（衛星・人工衛星）ごとに（ADR 0055 追記 5） */}
        {nested && isOpen && (
          <div style={{ paddingLeft: `${depth * 0.6 + 1}rem` }}>
            {n.groups.map((g) => (
              <div key={g.key}>
                <div className="py-0.5 text-[10px] text-slate-500">
                  {t(`sandbox.tree.groups.${g.key}`)} ({g.nodes.length})
                </div>
                <ul className="space-y-0.5">{g.nodes.map((c) => item(c, 0.5))}</ul>
              </div>
            ))}
          </div>
        )}
      </li>
    );
  };
  return <ul className="space-y-0.5">{tree.map((n) => item(n, 0))}</ul>;
}

/** 左のエクスプローラー（ADR 0055 追記 3）：天体の一覧の木 */
export function SandboxExplorer({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const note = (key: string) => <p className="mt-2 text-[11px] leading-snug text-slate-500">{t(key)}</p>;
  return (
    <>
      {rows.length === 0 ? (
        note('sandbox.emptyHint')
      ) : (
        <BodyTree rows={rows} selected={num(s.selectedId)} focus={num(s.focusId)} t={t} send={send} />
      )}
      {note('sandbox.addHint')}
    </>
  );
}

/**
 * 選んだ天体の種類に合う設定（ADR 0055 追記 4、ユーザーの指摘 2026-12-12「太陽の設定なら太陽をクリックしたときに」）：
 * 恒星 → 黒点・コロナ・内部、太陽（地球と太陽のある場面）→ 宇宙天気、近くで見ている岩石惑星 → 雲の量、地球 → オーロラ。
 * 黒点などの入り切りは場面の表示の設定（恒星すべてに効く）だが、置き場所は恒星の欄
 */
function BodySettings({ row, s, t, send }: { row: SandboxBodyRow; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const note = (key: string) => <p className="mt-1 text-[10px] leading-snug text-slate-500">{t(key)}</p>;
  const isStar = row.spec.class === 'star';
  // 雲・オーロラの状態は近くで見ている岩石惑星（closeId）のもの
  const close = num(s.closeId) === row.id;
  const cloudy = close && (s.rockyRegime === 'temperate' || s.rockyRegime === 'icy');
  const aurora = close && s.rockyEarth === true;
  if (!isStar && !cloudy && !aurora) return null;
  return (
    <div className="mt-2 border-t border-slate-800 pt-1">
      {isStar && (
        <>
          <SubHeading>{t('sandbox.starDisplay')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            <Checkbox checked={s.spots !== false} onChange={() => send('spots', s.spots === false)} label={t('sandbox.spots')} />
            <Checkbox checked={s.corona !== false} onChange={() => send('corona', s.corona === false)} label={t('sandbox.corona')} />
            <Checkbox checked={s.starInterior === true} onChange={() => send('starInterior', s.starInterior !== true)} label={t('sandbox.starInterior')} />
          </div>
          {s.starInterior === true && (
            <ValueSlider
              label={t('sandbox.probeRadius')}
              range={{ min: 0, max: 1, default: 0.5 }}
              value={typeof s.probeRadius === 'number' ? s.probeRadius : 0.5}
              step={0.001}
              digits={3}
              format={(v) => v}
              onChange={(v) => send('probeRadius', v)}
            />
          )}
          {note('sandbox.sunNote')}
          {s.swAvailable === true && <SpaceWeatherPanel s={s} t={t} send={send} />}
        </>
      )}
      {cloudy && (
        <>
          <ValueSlider
            label={t('sandbox.cloudAmount')}
            range={{ min: 0, max: 1, default: 0.5 }}
            value={typeof s.cloudAmount === 'number' ? s.cloudAmount : 0.5}
            step={0.01}
            digits={2}
            format={(v) => v}
            onChange={(v) => send('cloudAmount', v)}
          />
          {note('sandbox.cloudAmountNote')}
        </>
      )}
      {aurora && (
        <>
          <SubHeading>{t('sandbox.aurora.title')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            <Checkbox checked={num(s.auroraKp) >= 0} onChange={() => send('auroraKp', num(s.auroraKp) >= 0 ? -1 : KP_RANGE.default)} label={t('sandbox.aurora.on')} />
          </div>
          {num(s.auroraKp) >= 0 && (
            <ValueSlider
              label={t('sandbox.aurora.kp')}
              range={KP_RANGE}
              value={num(s.auroraKp)}
              step={0.1}
              digits={1}
              format={(v) => v}
              onChange={(v) => send('auroraKp', v)}
            />
          )}
          {note('sandbox.aurora.note')}
        </>
      )}
    </div>
  );
}

/**
 * 右のパネルの「天体」タブ（ADR 0055 追記 4）：選んだ天体の中身だけ（インスペクター）。一覧は左のエクスプローラー。
 * 何も選んでいなくて地表・光球に立っていれば、立っている天体
 */
export function SandboxBodiesTab({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;
  const rows = readSandboxBodies(s);
  const selected = num(s.selectedId);
  const focus = num(s.focusId);
  const row = rows.find((r) => r.id === selected) ?? rows.find((r) => r.id === num(s.standOn));

  return (
    <Panel title={t('hud.side.tabs.bodies')}>
      {!row && note('sandbox.selectHint')}
      {row && (
        <div className="mt-1 rounded border border-slate-700/80 p-2">
          <h3 className="text-sm font-semibold text-slate-100">
            {CLASS_ICON[row.spec.class]} {bodyLabel(row.spec, t)}
          </h3>
          <NameField key={row.id} row={row} t={t} send={send} />
          <BodyEditor row={row} t={t} send={send} />
          <ObserverEditor row={row} s={s} t={t} send={send} />
          {/* 光球に立つ（ADR 0025）：太陽に似た恒星だけ */}
          {row.spec.class === 'star' && row.spec.initialMass === 1 && row.phase === 'ms' && (
            <>
              <div className="mt-1 flex flex-wrap gap-1">
                <ToggleButton active={num(s.standOn) === row.id} onClick={() => send('standOn', num(s.standOn) === row.id ? -1 : row.id)}>
                  {t(num(s.standOn) === row.id ? 'sandbox.standOff' : 'sandbox.standOn')}
                </ToggleButton>
              </div>
              <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.standNote')}</p>
            </>
          )}
          {/* 岩石惑星の地表に立つ（ADR 0027 V4） */}
          {row.spec.class === 'planet' && row.spec.mass < GAS_GIANT_MIN_MASS && (
            <>
              <div className="mt-1 flex flex-wrap gap-1">
                <ToggleButton active={num(s.standOn) === row.id} onClick={() => send('standOn', num(s.standOn) === row.id ? -1 : row.id)}>
                  {t(num(s.standOn) === row.id ? 'sandbox.standSurfaceOff' : 'sandbox.standSurfaceOn')}
                </ToggleButton>
              </div>
              <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.standSurfaceNote')}</p>
            </>
          )}
          <BodySettings row={row} s={s} t={t} send={send} />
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

    </Panel>
  );
}

/** 右のパネルの「場面」タブ（ADR 0055 追記 4）：プリセット・重力（計算の決まり）・置く面・シーンのファイル */
export function SandboxSceneTab({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;
  return (
    <Panel title={t('hud.side.tabs.scene')}>
      <SubHeading>{t('hud.presets')}</SubHeading>
      <select
        aria-label={t('hud.presets')}
        className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
        value={typeof s.preset === 'string' && (SANDBOX_PRESET_IDS as readonly string[]).includes(s.preset) ? s.preset : ''}
        onChange={(e) => {
          if (e.target.value !== '') send('preset', e.target.value);
        }}
      >
        <option value="" disabled>
          {t('sandbox.presetCustom')}
        </option>
        {SANDBOX_PRESET_GROUPS.map((g) => (
          <optgroup key={g.id} label={t(`sandbox.presetGroups.${g.id}`)}>
            {g.ids.map((id) => (
              <option key={id} value={id}>
                {t(`sandbox.presets.${id}.title`)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {typeof s.preset === 'string' && s.preset !== '' && note(`sandbox.presets.${s.preset}.desc`)}
      <SubHeading>{t('sandbox.sceneFile')}</SubHeading>
      <SceneFile code={typeof s.sceneCode === 'string' ? s.sceneCode : ''} error={s.sceneError === true} t={t} send={send} />

      <SubHeading>{t('sandbox.gravity')}</SubHeading>
      <Checkbox checked={s.onePN !== false} onChange={() => send('onePN', s.onePN === false)} label={t('sandbox.onePN')} />
      {note('sandbox.onePNNote')}
      <Checkbox checked={s.radiationReaction === true} onChange={() => send('radiationReaction', s.radiationReaction !== true)} label={t('sandbox.radiationReaction')} />
      {note('sandbox.radiationReactionNote')}
      {(s.gwPair === true || s.gwAudio === true) && (
        <>
          <Checkbox checked={s.gwAudio === true} onChange={() => send('gwAudio', s.gwAudio !== true)} label={t('sandbox.gwAudio')} />
          {note('sandbox.gwAudioNote')}
        </>
      )}

      <SubHeading>{t('sandbox.placing')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {PLACE_PLANES.map((p) => (
          <ToggleButton key={p} active={s.plane === p} onClick={() => send('plane', p)}>
            {t(`sandbox.planes.${p}`)}
          </ToggleButton>
        ))}
      </div>
      {note('sandbox.planeNote')}

    </Panel>
  );
}

/** 自動導入（ADR 0056）：目標を選んで向ける。地表・光球に立つときだけ */
function GotoPanel({ rows, s, t, send }: { rows: SandboxBodyRow[]; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const standing = num(s.standOn) >= 0;
  const active = typeof s.gotoTarget === 'string' ? s.gotoTarget : '';
  const [pick, setPick] = useState('');
  const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
  const chosen = pick || active;
  return (
    <>
      <SubHeading>{t('sandbox.goto.title')}</SubHeading>
      {!standing ? (
        <p className="text-[11px] leading-snug text-slate-400">{t('sandbox.goto.spaceNote')}</p>
      ) : (
        <>
          <select
            aria-label={t('sandbox.goto.target')}
            className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            value={chosen}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="" disabled>
              {t('sandbox.goto.none')}
            </option>
            <optgroup label={t('sandbox.goto.groupBodies')}>
              {rows
                .filter((r) => r.id !== num(s.standOn))
                .map((r) => (
                  <option key={r.id} value={`body:${r.id}`}>
                    {CLASS_ICON[r.spec.class]} {bodyLabel(r.spec, t)}
                  </option>
                ))}
            </optgroup>
            <optgroup label={t('sandbox.goto.groupStars')}>
              {GOTO_STARS.map((x) => (
                <option key={x.name} value={`star:${x.name}`}>
                  {starName(x.name, lang)}（{x.mag.toFixed(1)}）
                </option>
              ))}
            </optgroup>
            <optgroup label={t('sandbox.goto.groupDsos')}>
              {GOTO_DSOS.map((x) => (
                <option key={x.id} value={`dso:${x.id}`}>
                  {gotoFixedName({ kind: 'dso', id: x.id }, lang)}
                </option>
              ))}
            </optgroup>
          </select>
          <div className="mt-1 flex flex-wrap gap-1">
            <ToggleButton active={active !== '' && active === chosen} onClick={() => chosen && send('goto', chosen)}>
              {t('sandbox.goto.go')}
            </ToggleButton>
            <ToggleButton active={false} onClick={() => send('goto', 'off')}>
              {t('sandbox.goto.stop')}
            </ToggleButton>
          </div>
          {typeof s.pointAz === 'number' && (
            <p className="font-mono-num mt-1 text-[11px] leading-snug text-slate-300">
              {t('sandbox.goto.readAltAzShort', { az: num(s.pointAz).toFixed(1), alt: num(s.pointAlt).toFixed(1) })}
              <br />
              {t('sandbox.goto.readRaDec', { ra: formatRa((num(s.pointRa) * Math.PI) / 180), dec: formatDec((num(s.pointDec) * Math.PI) / 180) })}
            </p>
          )}
          <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.goto.note')}</p>
        </>
      )}
    </>
  );
}

/** 右のパネルの「視点」タブ：宇宙から見る・地上に立つ（地点・風景・流星）と望遠鏡 */
export function SandboxViewTab({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  return (
    <Panel title={t('hud.side.tabs.view')}>
      <ViewpointPanel rows={rows} s={s} t={t} send={send} />
      <GotoPanel rows={rows} s={s} t={t} send={send} />
      <TelescopePanel s={s} t={t} send={send} />
    </Panel>
  );
}

/** 右のパネルの「表示」タブ（サンドボックスの分）：重ね描き・見やすく・太陽・雲・オーロラ・波長・トーンマップ */
export function SandboxDisplayTab({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const note = (key: string) => <p className="mt-1 text-[11px] leading-snug text-slate-400">{t(key)}</p>;

  return (
    <Panel title={t('experiments.sandbox.displayTitle')}>
      <OverlayPanel s={s} t={t} send={send} />
      <SubHeading>{t('sandbox.display')}</SubHeading>
      <Checkbox checked={s.exaggerate === true} onChange={() => send('exaggerate', s.exaggerate !== true)} label={t('sandbox.exaggerate')} />
      {note('sandbox.exaggerateNote')}
      {/* 波長・トーンマップ・格子（シーンの display、ADR 0021 §7） */}
      <Checkbox checked={s.grid === true} onChange={() => send('grid', s.grid !== true)} label={t('sandbox.gridExact')} />
      {note('sandbox.gridExactNote')}
      <Checkbox checked={s.earthCompare === true} onChange={() => send('earthCompare', s.earthCompare !== true)} label={t('sandbox.earthCompare')} />
      <SubHeading>{t('hud.band')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {BANDS.map((b) => (
          <ToggleButton key={b} active={(s.band ?? 'visible') === b} onClick={() => send('band', b)}>
            {t(`bhShowcase.bands.${b}`)}
          </ToggleButton>
        ))}
      </div>
      <SubHeading>{t('hud.toneMapping')}</SubHeading>
      <div className="flex flex-wrap gap-1">
        {TONE_MAPS.map((m) => (
          <ToggleButton key={m} active={(s.toneMapping ?? 'cinematic') === m} onClick={() => send('toneMapping', m)}>
            {t(`bhShowcase.toneMaps.${m}`)}
          </ToggleButton>
        ))}
      </div>
    </Panel>
  );
}

/**
 * 「天体」タブ：時計の進みの表。強い重力の時計（|dτ/dt − 1| > 10⁻⁶、ブラックホール・中性子星など）があるときだけ出す。
 * 遅れの大きい順（ADR 0055 追記 3、ユーザーの指摘 2026-12-12）
 */
export function SandboxTable({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const all = readSandboxBodies(s);
  const selected = num(s.selectedId);
  if (!hasStrongClocks(all)) return null;
  const rows = sortByLag(all.filter((r) => !r.hidden));
  // 距離の基準（追っている天体、なければいちばん重力の強い天体）。行ごとに違えば「基準まで」とだけ書く
  const refIds = new Set(rows.map((r) => r.refId).filter((x): x is number => x !== null));
  const ref = refIds.size === 1 ? all.find((r) => r.id === [...refIds][0]) : undefined;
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
            <th className="text-right font-normal">{ref ? t('sandbox.table.distanceTo', { name: bodyLabel(ref.spec, t) }) : t('sandbox.table.distance')}</th>
            <th className="text-right font-normal">{t('sandbox.table.lag')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              onClick={() => send('select', r.id)}
              title={`${t('sandbox.table.tau')} ${formatDuration(r.tauS, t)} · dτ/dt − 1 = ${r.rateMinus1.toExponential(3)}`}
              className={`cursor-pointer ${r.id === selected ? 'text-cyan-100' : 'text-slate-200 hover:text-slate-50'}`}
            >
              <td className="text-left">
                <span className="text-slate-400">{CLASS_ICON[r.spec.class]}</span> {bodyLabel(r.spec, t)}
              </td>
              <td className="text-right">{r.refDist !== null ? formatLength(r.refDist, t) : '—'}</td>
              <td className="text-right">{lagText(r.rateMinus1, t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] leading-snug text-slate-500">{t('sandbox.table.note')}</p>
    </section>
  );
}

/** 画面の上：接触で止まった・強い重力の知らせ */
/** 規則で天体が変わった出来事の知らせ（ADR 0044） */
/** TNT 換算のエネルギー（Mt を 3 桁、1 Mt 未満は kt） */
function formatMegatons(mt: number): string {
  if (mt < 1) return `${(mt * 1000).toPrecision(3)} kt`;
  if (mt < 1e4) return `${mt.toPrecision(3)} Mt`;
  const e = Math.floor(Math.log10(mt));
  return `${(mt / 10 ** e).toFixed(2)}×10^${e} Mt`;
}

function EventNotice({ json, t }: { json: string; t: TranslateFn }) {
  let ev: {
    outcome: string;
    rule: string;
    a: SandboxBodyRow['spec'];
    b: SandboxBodyRow['spec'];
    entry?: { v: number; angle: number; mt: number; computed: boolean; burstKm: number | null; ground: boolean };
  };
  try {
    ev = JSON.parse(json);
  } catch {
    return null;
  }
  return (
    <div role="status" className="pointer-events-none rounded border border-sky-400/60 bg-sky-950/80 px-3 py-1.5 text-xs text-sky-100">
      {t(`sandbox.events.${ev.outcome}`, { a: bodyLabel(ev.a, t), b: bodyLabel(ev.b, t) })}
      <span className="ml-1 text-sky-300/80">{t(`sandbox.eventRules.${ev.rule}`)}</span>
      {ev.entry && (
        <div className="mt-0.5 text-sky-200">
          {t('sandbox.eventEntry.base', { v: ev.entry.v.toFixed(1), angle: ev.entry.angle.toFixed(0), e: formatMegatons(ev.entry.mt) })}
          {ev.entry.computed &&
            (ev.entry.ground || ev.entry.burstKm === null
              ? t('sandbox.eventEntry.ground')
              : t('sandbox.eventEntry.airburst', { h: ev.entry.burstKm.toFixed(1) }))}
        </div>
      )}
    </div>
  );
}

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
      {typeof s.eventNotice === 'string' && s.eventNotice !== '' && <EventNotice json={s.eventNotice} t={t} />}
      {s.dragging === true && (
        <div className="pointer-events-none rounded border border-cyan-400/60 bg-cyan-950/70 px-3 py-1 text-[11px] text-cyan-100">
          {t(s.lastIssue === 'insideBody' ? 'sandbox.dragBlocked' : 'sandbox.dragging')}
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

/**
 * 軸のガイド（ADR 0033）：ワールド座標（黄道座標、y = 黄道の北極）の X 赤・Y 緑・Z 青の向きを画面の右上に。
 * 軸の端をクリックするとその軸の側から注視点を見る（− 側は白抜きの丸）。地表に立つとき・観測者に乗るときは出さない
 */
export function AxisGizmo({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  if (s.axisGuide !== true) return null;
  const R = 26;
  const C = 34;
  const axes = [
    { key: 'x', color: '#ef4444', i: 0 },
    { key: 'y', color: '#22c55e', i: 1 },
    { key: 'z', color: '#3b82f6', i: 2 },
  ].flatMap((a) => {
    const x = num(s[`ax${3 * a.i}`]);
    const y = num(s[`ax${3 * a.i + 1}`]);
    const d = num(s[`ax${3 * a.i + 2}`]);
    return [
      { ...a, sign: 1, x: C + R * x, y: C - R * y, d },
      { ...a, sign: -1, x: C - R * x, y: C + R * y, d: -d },
    ];
  });
  // 奥のものから描く
  axes.sort((p, q) => p.d - q.d);
  return (
    <svg
      width={2 * C}
      height={2 * C}
      className="pointer-events-auto rounded-full bg-slate-950/50"
      role="group"
      aria-label={t('sandbox.axisGuide.title')}
    >
      <title>{t('sandbox.axisGuide.title')}</title>
      {axes
        .filter((a) => a.sign > 0)
        .map((a) => (
          <line key={`l${a.key}`} x1={C} y1={C} x2={a.x} y2={a.y} stroke={a.color} strokeWidth={2} opacity={a.d >= 0 ? 1 : 0.55} />
        ))}
      {axes.map((a) => {
        const name = `${a.sign < 0 ? '−' : '+'}${a.key.toUpperCase()}`;
        return (
          <g key={`${a.sign}${a.key}`} className="cursor-pointer" onClick={() => send('viewAxis', a.sign < 0 ? `-${a.key}` : a.key)}>
            <title>{t('sandbox.axisGuide.lookFrom', { axis: name })}</title>
            <circle cx={a.x} cy={a.y} r={a.sign > 0 ? 7 : 5} fill={a.sign > 0 ? a.color : '#0f172a'} stroke={a.color} strokeWidth={1.5} opacity={a.d >= 0 ? 1 : 0.6} />
            {a.sign > 0 && (
              <text x={a.x} y={a.y + 3} textAnchor="middle" fontSize={8} fontWeight={700} fill="#0b1120" className="pointer-events-none select-none">
                {a.key.toUpperCase()}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
