import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { RULER_REF_IDS } from '../render/sandbox/sizeRuler';
import { ringDefaults } from '../physics/ringSystems';
import { buildBodyTree, type TreeNode } from './bodyTree';
import { GOTO_STARS, gotoFixedName, parseGotoTarget, starName } from '../world/gotoTargets';
import { DSO_TYPE, gotoGroups, parseUpKeys, type DsoType } from '../world/gotoGroups';
import { decDegToDms, dmsToDecDeg, formatDec, formatRa, hmsToRaDeg, jogCurve, jogRaDec, jogSpanDeg, raDecFieldStep, raDegToHms, stepRaDecDeg, type RaDecField } from '../world/pointing';
import type { EngineTelemetry, TelemetryValue } from '../core/types';
import { BANDS } from '../experiments/bh-showcase/params';
import { NU_GAIN_MAX, PLACE_PLANES, SANDBOX_PRESET_GROUPS, SANDBOX_PRESET_IDS, type SandboxPresetId } from '../experiments/sandbox/params';
import type { Language, TranslateFn } from '../i18n';
import { ATMO_DEFAULTS, BODY_RANGES, STAR_MASS_RANGE, neutronStarMinRadiusKm, starAgeRange, type BodySpec, type NumberRange } from '../world/bodies';
import { surfaceApparentHorizonElevationRad } from '../physics/neutronStar';
import { decodeSceneCode, sceneToText } from '../world/sceneCode';
import { observerRadiusRange, type ObserverBodyKind, type SceneObserver } from '../world/observer';
import { EARTH_MASS, EARTH_RADIUS, JUPITER_MASS, JUPITER_RADIUS, KM, schwarzschildRadius } from '../world/units';
import { ValueSlider } from './CometControls';
import { GAS_GIANT_MIN_MASS, defaultPlanetAurora } from '../render/sandbox/closeRouting';
import { KP_RANGE } from '../physics/aurora';
import { SOLAR_ZONE_JUMPS, solarZoneKey } from '../physics/solarSurfaceZones';
import { CME_RANGES, flareClass } from '../physics/spaceWeather';
import { SCOPE_EXPOSURE_EV_RANGE, TELESCOPE_RANGES, formatScopeExposure } from '../physics/telescope';
import { LANDSCAPES, DEFAULT_STAND_SITE, STAND_SITE_RANGES } from '../world/standSite';
import { formatNumber } from './format';
import { bodySwatch, swatchStyle } from './bodySwatch';
import { displayBodyName } from '../i18n/bodyNames';
import { ActionButton, Checkbox, choiceStateClass, DangerButton, MoreHint, Panel, PresetSelect, Section, SubHeading, ToggleButton, Note } from './primitives';
import { Advanced, Level, useLevel } from './uiPrefs';
import { CLASS_ICON, bodyLabel, formatLength, formatMass, readSandboxBodies, readSelectedOrbit, type SandboxBodyRow, type ShaderLayer, type ShaderMark } from './sandboxState';
import { ORBIT_MAX_E, defaultSafeOrbit, type OrbitalElements } from '../physics/keplerOrbit';
import { stellarStateAt, trackForMass, trackMarkers } from '../physics/stellarEvolution';
import { stellarFate } from '../physics/phaseTransitions';
import { formatEvolutionRate, type TransitionEventId } from '../physics/stellarTransition';
import { activeTrackMarker } from '../experiments/stellar-evolution/params';
import { HrDiagram } from './HrDiagram';
import { formatDuration } from './TimeControls';
import { clockLagPerDay, hasStrongClocks, lagParts, sortByLag } from './clockRate';
import {
  fullPartsFromMs,
  jumpToSolarHourMs,
  localSolarHourMinute,
  msFromFullParts,
  partsFromMs,
  updateDateTimePartMs,
  type DateTimeParts,
} from './dateParts';
import { EPOCH_YEAR_RANGE } from '../world/scene';
import { CLOUD_AMOUNT_DEFAULT } from '../render/rocky/cloudAmount';
import { SKY_LOOK_DEFAULT, SKY_LOOK_MODES, SKY_LOOK_RANGES, skyLookModeOf, type SkyLook } from '../render/raytracer/nightLook';

type SendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, string | number>>) => void;

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);
const scaled = (r: NumberRange, k: number): NumberRange => ({ min: r.min / k, max: r.max / k, default: r.default / k });

const STAR_MASS_PRESETS = [0.8, 1, 5, 15, 25] as const;
const FATE_COLOR: Record<string, string> = {
  white_dwarf: 'text-sky-300',
  neutron_star: 'text-violet-300',
  black_hole: 'text-rose-300',
};

function mapAgeForNewMass(oldMass: number, oldAgeYr: number, newMass: number): number {
  const oldTrack = trackForMass(oldMass);
  const newTrack = trackForMass(newMass);
  const oldRange = starAgeRange(oldMass);
  const newRange = starAgeRange(newMass);
  const st = stellarStateAt(oldTrack, oldAgeYr);
  if (st.phase === 'ms') {
    const oldMsEnd = oldTrack.points.find((p) => p.phase !== 'ms')?.ageYr ?? oldRange.max;
    const newMsEnd = newTrack.points.find((p) => p.phase !== 'ms')?.ageYr ?? newRange.max;
    const f = oldMsEnd > oldRange.min ? Math.max(0, Math.min(1, (oldAgeYr - oldRange.min) / (oldMsEnd - oldRange.min))) : 0.45;
    return Math.min(newRange.max, newRange.min + f * (newMsEnd - newRange.min));
  }
  const f = oldRange.max > oldRange.min ? Math.max(0, Math.min(1, (oldAgeYr - oldRange.min) / (oldRange.max - oldRange.min))) : 0;
  return newRange.min + f * (newRange.max - newRange.min);
}

/** 選んだ天体のパラメータ（スライダーを動かすたびに送る。同じ天体の連続した変更は 1 回の「元に戻す」にまとまる） */
/**
 * 近接描画のシェーダーの準備の印（ユーザーの要望 2026-12-19「コンパイルが未完了の天体と完了している天体の見分け」）：
 * 済み ●（緑）・準備中 ●（黄、点滅）・未準備 ○（灰）
 */
const SHADER_MARK_CLASS: Record<Exclude<ShaderMark, ''>, string> = {
  ready: 'text-emerald-400',
  partial: 'text-emerald-300',
  compiling: 'animate-pulse text-amber-300',
  none: 'text-slate-500',
};
function ShaderDot({ mark, t }: { mark: ShaderMark; t: TranslateFn }) {
  if (mark === '') return null;
  const state = t(`sandbox.shaderMark.${mark}`);
  return (
    <span className={`ml-1 text-[9px] ${SHADER_MARK_CLASS[mark]}`} title={t('sandbox.shaderMark.treeTitle', { state })} aria-label={t('sandbox.shaderMark.treeTitle', { state })}>
      {mark === 'none' ? '○' : mark === 'partial' ? '◐' : '●'}
    </span>
  );
}
/**
 * 一覧の木の印：宇宙から見る面（●）と、地表・雲の上に立つときの空（▲、立てる天体だけ）を並べる。
 * 地表の空は別のシェーダーなので、● が緑でも着陸すると「描画の準備中」になることがある（ユーザーの要望 2026-12-19）
 */
function ShaderTreeDots({ row, t }: { row: SandboxBodyRow; t: TranslateFn }) {
  if (row.shaderStand === '') return <ShaderDot mark={row.shader} t={t} />;
  if (row.shader === '') return null;
  const title = t('sandbox.shaderMark.treeTitleBoth', {
    space: t(`sandbox.shaderMark.${row.shader}`),
    stand: t(`sandbox.shaderMark.${row.shaderStand}`),
  });
  return (
    <span className="ml-1 text-[9px]" title={title} aria-label={title}>
      <span className={SHADER_MARK_CLASS[row.shader]}>{row.shader === 'none' ? '○' : row.shader === 'partial' ? '◐' : '●'}</span>
      <span className={SHADER_MARK_CLASS[row.shaderStand]}>{row.shaderStand === 'none' ? '△' : '▲'}</span>
    </span>
  );
}
function ShaderStatusLine({ row, t }: { row: SandboxBodyRow; t: TranslateFn }) {
  if (row.shader === '' && row.shaderStand === '') return null;
  // 層に分かれた描き方は「地面 ● 大気 ● 雲 ○」と層ごとに（ADR 0093）
  const item = (labelKey: string, mark: ShaderMark, layers: readonly ShaderLayer[]) =>
    mark === '' ? null : (
      <span className="inline-flex flex-wrap items-center">
        {t(labelKey)}
        <ShaderDot mark={mark} t={t} />
        <span className={`ml-0.5 ${SHADER_MARK_CLASS[mark]}`}>{t(`sandbox.shaderMark.${mark}`)}</span>
        {layers.length > 0 && (
          <span className="ml-1 text-slate-500">
            （
            {layers.map((l, k) => (
              <span key={l.layer} className="inline-flex items-center">
                {k > 0 && ' '}
                {t(`sandbox.shaderMark.layers.${l.layer}`)}
                <ShaderDot mark={l.mark} t={t} />
              </span>
            ))}
            ）
          </span>
        )}
      </span>
    );
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-slate-400" title={t('sandbox.shaderMark.hint')}>
      <span>{t('sandbox.shaderMark.label')}：</span>
      {item('sandbox.shaderMark.space', row.shader, row.shaderLayers)}
      {item('sandbox.shaderMark.stand', row.shaderStand, row.shaderStandLayers)}
    </div>
  );
}

function BodyEditor({ row, stState, t, send }: { row: SandboxBodyRow; stState: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const s: BodySpec = row.spec;
  const id = row.id;
  const set = (patch: Record<string, number>) => send('update', { id, ...patch });
  // 細かい物理のパラメーターは「調べる」だけ（ADR 0104）
  const study = useLevel('study');
  // 区画に分ける（ADR 0088）：まず「基本の値」、種類によって「円盤とジェット」「進化」「自転と形」などを続ける
  const basic = (children: ReactNode) => (
    <Section id="body.basic" title={t('sandbox.section.basic')}>
      {children}
    </Section>
  );
  switch (s.class) {
    case 'black_hole':
      return (
        <>
          {basic(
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
          <Note>{t('sandbox.params.spinNote')}</Note>
            </>,
          )}
          {/* 降着円盤・ジェット（ADR 0021 §5）：カメラが近づいてレイトレーサーで描くときに見える */}
          <Section id="body.bhDisk" title={t('sandbox.section.bhDisk')}>
          <div className="mt-1 flex flex-wrap gap-1">
            <Checkbox checked={s.disk === 1} onChange={() => set({ disk: s.disk === 1 ? 0 : 1 })} label={t('sandbox.params.disk')} />
            {s.spin > 0 && (
              <Checkbox checked={s.jet === 1} onChange={() => set({ jet: s.jet === 1 ? 0 : 1 })} label={t('sandbox.params.jet')} />
            )}
          </div>
          {s.spin > 0 && s.disk === 1 && study && (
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
          <Note>{t('sandbox.params.diskNote')}</Note>
          </Section>
        </>
      );
    case 'star': {
      const age = starAgeRange(s.initialMass);
      const track = trackForMass(s.initialMass);
      const st = stellarStateAt(track, s.ageYr);
      const fate = stellarFate(s.initialMass);
      const activeMarker = activeTrackMarker(track, s.ageYr, age.max);
      const markers = trackMarkers(track).filter((m) => track.points[m.index].ageYr <= age.max);
      const evoPlayingHere = num(stState.evoBodyId) === row.id && stState.evoPlaying === true;
      const evoSpeed = num(stState.evoSpeed) > 0 ? num(stState.evoSpeed) : 1;
      const evoAdiabatic = stState.evoAdiabatic !== false;
      const setStarMass = (nextMass: number) => {
        const clamped = Math.min(STAR_MASS_RANGE.max, Math.max(STAR_MASS_RANGE.min, Math.round(nextMass * 100) / 100));
        set({ initialMass: clamped, ageYr: mapAgeForNewMass(s.initialMass, s.ageYr, clamped) });
      };
      return (
        <>
          <Section id="body.basic" title={t('sandbox.section.basic')}>
          <ValueSlider
            label={t('sandbox.params.initialMass')}
            range={STAR_MASS_RANGE}
            log
            value={s.initialMass}
            step={0.05}
            digits={2}
            format={(v) => t('sandbox.units.msun', { v })}
            onChange={setStarMass}
          />
          <PresetSelect
            label={t('sandbox.params.massPreset')}
            value={String(STAR_MASS_PRESETS.find((m) => Math.abs(s.initialMass - m) < 0.015) ?? '')}
            options={STAR_MASS_PRESETS.map((m) => ({ value: String(m), label: t('sandbox.units.msun', { v: m }) }))}
            placeholder={t('ui.select.other', { v: t('sandbox.units.msun', { v: formatNumber(Number(s.initialMass.toPrecision(3))) }) })}
            onChange={(v) => setStarMass(Number(v))}
          />
          <HrDiagram
            mass={s.initialMass}
            logL={st.logL}
            logTeff={st.logTeff}
            ageYr={s.ageYr}
            maxAgeYr={age.max}
            caption={t('sandbox.params.hrCaption')}
            t={t}
            onSeekAge={(ageYr) => set({ ageYr })}
            onSelectStage={(_m, ageYr) => set({ ageYr })}
          />
          <p className="mt-1 text-[11px] font-medium text-cyan-200">{t(`stellarEvolution.phases.${st.phase}`)}</p>
          <p className={`mt-0.5 text-[11px] leading-snug ${FATE_COLOR[fate.remnant] ?? 'text-slate-300'}`}>
            {t(`stellarEvolution.fates.${fate.ruleId}`)}
            {fate.uncertain && (
              <span className="ml-1 inline-block rounded border border-amber-400/50 bg-amber-950/60 px-1 py-px text-[10px] text-amber-200">
                {t('stellarEvolution.certainty.uncertain')}
              </span>
            )}
          </p>
          <ValueSlider
            label={t('sandbox.params.age')}
            range={scaled(age, 1e6)}
            value={s.ageYr / 1e6}
            step={Math.max(0.01, (age.max - age.min) / 1e6 / 1000)}
            digits={2}
            format={(v) => t('sandbox.units.myr', { v })}
            onChange={(v) => set({ ageYr: v * 1e6 })}
          />
          <Note>{t('sandbox.params.ageNote')}</Note>
          </Section>
          <Section id="body.evolution" title={t('sandbox.section.evolution')}>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <ToggleButton
              active={evoPlayingHere}
              onClick={() => send('evoPlay', { id: row.id, play: evoPlayingHere ? 0 : 1 })}
            >
              {t(evoPlayingHere ? 'sandbox.evolution.pause' : 'sandbox.evolution.play')}
            </ToggleButton>
            <ActionButton onClick={() => send('evoReset', { id: row.id })}>{t('sandbox.evolution.reset')}</ActionButton>
            {[0.5, 1, 2].map((spd) => (
              <ToggleButton key={spd} active={Math.abs(evoSpeed - spd) < 0.01} onClick={() => send('evoSpeed', spd)}>
                {`×${spd}`}
              </ToggleButton>
            ))}
          </div>
          {(fate.remnant === 'black_hole' || fate.remnant === 'neutron_star') && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              <ActionButton onClick={() => send('evoCollapse', { id: row.id })}>
                {t(fate.remnant === 'black_hole' ? 'sandbox.evolution.collapseToBh' : 'sandbox.evolution.collapseToNs')}
              </ActionButton>
            </div>
          )}
<Advanced>
          <div className="mt-1">
            <Checkbox
              checked={evoAdiabatic}
              onChange={() => send('evoAdiabatic', !evoAdiabatic)}
              label={t('sandbox.evolution.adiabatic')}
            />
          </div>
</Advanced>
          <PresetSelect
            label={t('sandbox.params.stageJump')}
            value={markers.some((m) => m.marker === activeMarker) ? String(activeMarker) : ''}
            options={markers.map((m) => ({ value: String(m.marker), label: t(`stellarEvolution.markers.${m.marker}`) }))}
            placeholder={t('ui.select.between')}
            onChange={(v) => {
              const m = markers.find((x) => String(x.marker) === v);
              if (m) set({ ageYr: track.points[m.index].ageYr });
            }}
          />
          </Section>
        </>
      );
    }
    case 'neutron_star': {
      const minKm = neutronStarMinRadiusKm(s.mass);
      const maxKm = BODY_RANGES.neutron_star.radiusKm.max;
      const rsKm = schwarzschildRadius(s.mass) / KM;
      const rOverRs = rsKm > 0 ? s.radiusKm / rsKm : Number.NaN;
      const insidePhoton = rOverRs < 1.5;
      const nsPresets: readonly [string, number][] = [
        ['normal', 2.5],
        ['photonSphere', 1.5],
        ['bowl', 1.2],
        ['extreme', 1.06],
      ];
      return basic(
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
            range={{ min: minKm, max: maxKm, default: 12 }}
            value={s.radiusKm}
            step={0.05}
            digits={2}
            format={(v) => t('sandbox.units.km', { v })}
            onChange={(v) => set({ radiusKm: v })}
          />
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono-num text-slate-300">
              {t('sandbox.params.nsCompactnessRow', { v: formatNumber(rOverRs) })}
            </span>
            {insidePhoton && (
              <span className="rounded border border-fuchsia-400/60 bg-fuchsia-950/60 px-1 py-px text-[10px] text-fuchsia-200">
                {t('sandbox.params.nsInsidePhotonSphere')}
              </span>
            )}
          </div>
          <PresetSelect
            label={t('sandbox.params.nsPresetLabel')}
            value={nsPresets.find(([, targetRs]) => Math.abs(rOverRs - targetRs) < 0.03)?.[0] ?? ''}
            options={nsPresets.map(([key]) => ({ value: key, label: t(`sandbox.params.nsPresets.${key}`) }))}
            placeholder={t('ui.select.other', { v: `${formatNumber(Number(rOverRs.toPrecision(3)))} R_s` })}
            onChange={(key) => {
              const p = nsPresets.find(([k]) => k === key);
              if (p) set({ radiusKm: Math.min(maxKm, Math.max(minKm, Number((p[1] * rsKm).toFixed(2)))) });
            }}
          />
          {insidePhoton && <Note>{t('sandbox.params.nsUltraCompactNote')}</Note>}
          <ValueSlider
            label={t('sandbox.params.spinHz')}
            range={BODY_RANGES.neutron_star.spinHz}
            value={s.spinHz}
            step={0.5}
            digits={1}
            format={(v) => t('sandbox.units.hz', { v })}
            onChange={(v) => set({ spinHz: v })}
          />
          {s.spinHz > 0 && study && (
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
          <Note>{t('sandbox.params.pulsarNote')}</Note>
        </>
      );
    }
    case 'white_dwarf': {
      // 半径：0 なら質量と半径の関係から（ADR 0024 §2.1）。スライダーを動かすと測定値などを直接入れられる
      const rKm = BODY_RANGES.white_dwarf.radiusKm;
      return basic(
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
          {study && <div className="mt-1 flex flex-wrap gap-1">
            <Checkbox checked={s.radiusKm === 0} onChange={() => set({ radiusKm: s.radiusKm === 0 ? Math.round(row.radius / KM) : 0 })} label={t('sandbox.params.wdRadiusFromMass')} />
          </div>}
          {s.radiusKm !== 0 && study && (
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
      return basic(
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
          <Note>{t('sandbox.params.brownDwarfNote')}</Note>
        </>
      );
    case 'planet':
      return (
        <>
          <Section id="body.basic" title={t('sandbox.section.basic')}>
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
          <Note>{t('sandbox.params.planetNote')}</Note>
          </Section>
          {/* 扁平・自転・環（ADR 0024 §2.1・ADR 0063）：ガス惑星だけでなく岩石惑星の近接・地表描画にも使う */}
          <Section
            id="body.spin"
            title={t('sandbox.section.spinShape')}
            defaultOpen={false}
            summary={t('sandbox.units.hours', { v: formatNumber(Number(s.rotationHours.toPrecision(3))) })}
          >
<Advanced>
          <ValueSlider
            label={t('sandbox.params.flattening')}
            range={BODY_RANGES.planet.flattening}
            value={s.flattening}
            step={0.001}
            digits={3}
            format={(v) => v}
            onChange={(v) => set({ flattening: v })}
          />
</Advanced>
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
<Advanced>
          <ValueSlider
            label={t('sandbox.params.obliquityDeg')}
            range={BODY_RANGES.planet.obliquityDeg}
            value={s.obliquityDeg}
            step={0.1}
            digits={1}
            format={(v) => `${v}°`}
            onChange={(v) => set({ obliquityDeg: v })}
          />
</Advanced>
          </Section>
          <Section id="body.ring" title={t('sandbox.params.ring')} defaultOpen={false} summary={t(`sandbox.params.ringKind${s.ring > 0 ? s.ring : 0}`)}>
          <label className="mt-1 block text-[11px] text-slate-400">
            {t('sandbox.params.ringKind')}
            <select
              className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              value={s.ring > 0 ? s.ring : 0}
              // 種類を替えたら内径・外径・濃さ・氷の割合はその種類の既定値（実際の環の広がり）に戻す（既定値と同じ値は clampSpec が落とす、ADR 0095）
              onChange={(e) => {
                const k = Number(e.target.value);
                const d = ringDefaults(k);
                set({ ring: k, ringInner: d.inner, ringOuter: d.outer, ringOpacity: d.opacity, ringIce: d.ice });
              }}
            >
              {[0, 1, 2, 3, 4].map((k) => (
                <option key={k} value={k}>
                  {t(`sandbox.params.ringKind${k}`)}
                </option>
              ))}
            </select>
          </label>
          {s.ring > 0 && <p className="mt-1 text-[10px] leading-snug text-slate-500">{t(`sandbox.params.ringKindNote${s.ring}`)}</p>}
          {s.ring > 0 && study && (
            <>
              <ValueSlider
                label={t('sandbox.params.ringInner')}
                range={BODY_RANGES.planet.ringInner}
                value={s.ringInner ?? ringDefaults(s.ring).inner}
                step={0.01}
                digits={2}
                format={(v) => `${v} R`}
                onChange={(v) => set({ ringInner: v })}
              />
              <ValueSlider
                label={t('sandbox.params.ringOuter')}
                range={BODY_RANGES.planet.ringOuter}
                value={s.ringOuter ?? ringDefaults(s.ring).outer}
                step={0.01}
                digits={2}
                format={(v) => `${v} R`}
                onChange={(v) => set({ ringOuter: Math.max((s.ringInner ?? ringDefaults(s.ring).inner) + 0.08, v) })}
              />
              <ValueSlider
                label={t('sandbox.params.ringOpacity')}
                range={BODY_RANGES.planet.ringOpacity}
                value={s.ringOpacity ?? ringDefaults(s.ring).opacity}
                step={0.05}
                digits={2}
                format={(v) => `${v}×`}
                onChange={(v) => set({ ringOpacity: v })}
              />
              <ValueSlider
                label={t('sandbox.params.ringIce')}
                range={BODY_RANGES.planet.ringIce}
                value={s.ringIce ?? ringDefaults(s.ring).ice}
                step={0.05}
                digits={2}
                format={(v) => v}
                onChange={(v) => set({ ringIce: v })}
              />
            </>
          )}
          </Section>
          {(() => {
            const au = defaultPlanetAurora(s);
            const atmoP = s.atmoPressure ?? ATMO_DEFAULTS.pressure;
            const atmoC = s.atmoComp ?? ATMO_DEFAULTS.comp;
            const atmoH = s.atmoHaze ?? ATMO_DEFAULTS.haze;
            return (
              <>
                <Section id="body.atmo" title={t('sandbox.params.atmoSection')} defaultOpen={false}>
                <label className="mt-1 block text-[11px] text-slate-400">
                  {t('sandbox.params.atmoComp')}
                  <select
                    className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                    value={atmoC}
                    onChange={(e) => set({ atmoComp: Number(e.target.value) })}
                  >
                    {[0, 1, 2, 3, 4, 5].map((c) => (
                      <option key={c} value={c}>
                        {t(`sandbox.params.atmoComp${c}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <ValueSlider
                  label={t('sandbox.params.atmoPressure')}
                  range={BODY_RANGES.planet.atmoPressure}
                  value={atmoP}
                  step={0.05}
                  digits={2}
                  format={(v) => (Number(v) === 0 ? t('sandbox.params.atmoAirless') : `${v}×`)}
                  onChange={(v) => set({ atmoPressure: v })}
                />
                {atmoP > 0 && study && (
                  <ValueSlider
                    label={t('sandbox.params.atmoHaze')}
                    range={BODY_RANGES.planet.atmoHaze}
                    value={atmoH}
                    step={0.05}
                    digits={2}
                    format={(v) => `${v}×`}
                    onChange={(v) => set({ atmoHaze: v })}
                  />
                )}
                </Section>
                <Section id="body.mag" title={t('sandbox.params.magSection')} defaultOpen={false}>
                {study && <label className="mt-1 block text-[11px] text-slate-400">
                  {t('sandbox.params.magMode')}
                  <select
                    className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                    value={s.magMode ?? 0}
                    onChange={(e) => set({ magMode: Number(e.target.value) })}
                  >
                    {[0, 1, 2, 3, 4].map((m) => (
                      <option key={m} value={m}>
                        {t(`sandbox.params.magMode${m}`)}
                      </option>
                    ))}
                  </select>
                </label>}
                <ValueSlider
                  label={t('sandbox.params.magField')}
                  range={{ min: BODY_RANGES.planet.magField.min, max: BODY_RANGES.planet.magField.max, default: au.strength }}
                  value={au.strength}
                  step={0.1}
                  digits={1}
                  format={(v) => (Number(v) === 0 ? t('sandbox.params.magOff') : v)}
                  onChange={(v) => set({ magField: v })}
                />
                {au.strength > 0 && study && (
                  <ValueSlider
                    label={t('sandbox.params.magTiltDeg')}
                    range={{ min: BODY_RANGES.planet.magTiltDeg.min, max: BODY_RANGES.planet.magTiltDeg.max, default: au.tiltDeg }}
                    value={au.tiltDeg}
                    step={0.5}
                    digits={1}
                    format={(v) => `${v}°`}
                    onChange={(v) => set({ magTiltDeg: v })}
                  />
                )}
                </Section>
              </>
            );
          })()}
        </>
      );
    case 'comet': {
      // 彗星（ADR 0032）：核の半径・全光度の H と n・塵の割合
      const r = BODY_RANGES.comet;
      return basic(
        <>
          <ValueSlider label={t('sandbox.params.cometRadiusKm')} range={r.radiusKm} value={s.radiusKm} step={0.1} digits={1} log format={(v) => t('sandbox.units.km', { v })} onChange={(v) => set({ radiusKm: v })} />
          <Advanced>
          <ValueSlider label={t('sandbox.params.cometAbsMag')} range={r.absMag} value={s.absMag} step={0.1} digits={1} format={(v) => v} onChange={(v) => set({ absMag: v })} />
          <ValueSlider label={t('sandbox.params.cometActivityN')} range={r.activityN} value={s.activityN} step={0.1} digits={1} format={(v) => v} onChange={(v) => set({ activityN: v })} />
          </Advanced>
          <ValueSlider label={t('sandbox.params.cometDust')} range={r.dust} value={s.dust} step={0.01} digits={2} format={(v) => v} onChange={(v) => set({ dust: v })} />
          <Note>{t('sandbox.params.cometNote')}</Note>
          <Advanced>
          <ValueSlider label={t('sandbox.params.cometFragility')} range={r.fragility} value={s.fragility ?? 0} step={0.05} digits={2} format={(v) => v} onChange={(v) => set({ fragility: v })} />
          <Note>{t('sandbox.params.cometFragilityNote')}</Note>
          </Advanced>
        </>
      );
    }
    case 'probe':
      return basic(<Note>{t('sandbox.params.probeNote')}</Note>);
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
        <ActionButton onClick={exportJson}>
          {t('sandbox.exportJson')}
        </ActionButton>
        <ActionButton onClick={() => input.current?.click()}>
          {t('sandbox.importJson')}
        </ActionButton>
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
      <Note>{t('sandbox.sceneNote')}</Note>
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
    <div className="pt-1">
      <div className="flex flex-wrap gap-1">
        <ToggleButton active={mode === 'free'} onClick={() => mode !== 'free' && send('observer', 'free')}>
          {t('sandbox.observer.free')}
        </ToggleButton>
        {(['hover', 'orbit', 'fall'] as const).map((m) => (
          <ToggleButton key={m} active={mode === m} onClick={() => place(m)}>
            {t(`sandbox.observer.${m}`)}
          </ToggleButton>
        ))}
      </div>
      {range && !(kind === 'neutron_star' && mode === 'hover' && surface) && (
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
      {kind === 'neutron_star' && (
        <div className="mt-1">
          <Checkbox
            checked={mode === 'hover' && surface}
            onChange={() => send('standOn', mode === 'hover' && surface ? -1 : row.id)}
            label={t('sandbox.observer.nsSurface')}
          />
        </div>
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
      <Note>{t('sandbox.observer.note')}</Note>
    </div>
  );
}

/**
 * 天体タブの見出しのカードの上半分（ADR 0103 追記 3）：天体の色の球（環のある惑星は環も）・名前・副題・主な数値。
 * 副題は日本語のときは英語の名前と種類、英語のときは種類。数値は質量・半径・表面温度・基準までの距離・公転周期・自転周期・速さ
 * （そのほかの数値は「数値」の区画）
 */
function BodyCardHeader({ row, s, t }: { row: SandboxBodyRow; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn }) {
  const rows = readSandboxBodies(s);
  const ref = rows.find((r) => r.id === row.refId);
  const sw = bodySwatch(row.spec, row.teffK);
  const ja = t('meta.lang') !== 'en';
  const classLabel = t(`sandbox.classes.${row.spec.class}`);
  const enName = row.spec.name !== '' ? displayBodyName(row.spec.name, 'en') : '';
  const subtitle = ja && enName !== '' && enName !== bodyLabel(row.spec, t) ? `${enName} · ${classLabel}` : classLabel;
  const orbit = readSelectedOrbit(s as Record<string, TelemetryValue>);
  const periodS = orbit && orbit.bodyId === row.id && orbit.bound ? orbit.periodS : null;
  const stats: [string, string][] = [];
  if (row.spec.class !== 'probe') {
    stats.push([t('sandbox.derived.mass'), formatMass(row.mass, t)]);
    stats.push([t(row.spec.class === 'black_hole' ? 'sandbox.derived.horizon' : 'sandbox.derived.radius'), formatLength(row.radius, t)]);
  }
  if (row.teffK !== null) stats.push([t('sandbox.derived.teff'), `${formatNumber(Math.round(row.teffK))} K`]);
  if (ref && row.refDist !== null) stats.push([t('sandbox.derived.distanceTo', { name: bodyLabel(ref.spec, t) }), formatLength(row.refDist, t)]);
  if (periodS !== null && Number.isFinite(periodS)) stats.push([t('sandbox.orbit.period'), formatDuration(periodS, t)]);
  if (row.spec.class === 'planet' && row.spec.rotationHours > 0) stats.push([t('sandbox.params.rotationHours'), formatDuration(row.spec.rotationHours * 3600, t)]);
  stats.push([t('sandbox.derived.speed'), t('sandbox.units.kms', { v: formatNumber(Number(row.speedKmS.toPrecision(4))) })]);
  const orb = swatchStyle(sw);
  return (
    <>
      <div className="flex items-center gap-3">
        <div className="relative h-12 w-12 shrink-0" aria-hidden>
          <div className="absolute inset-1 rounded-full" style={orb} />
          {sw.ring && (
            <div
              className="absolute left-1/2 top-1/2 h-3.5 w-[4.25rem] -translate-x-1/2 -translate-y-1/2 -rotate-[18deg] rounded-[50%] border-2"
              style={{ borderColor: `rgb(${sw.rgb[0]} ${sw.rgb[1]} ${sw.rgb[2]} / 0.7)` }}
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-bold leading-tight tracking-wide text-white">
            {row.spec.class === 'probe' ? `${CLASS_ICON.probe} ` : ''}
            {bodyLabel(row.spec, t)}
          </h3>
          <div className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-[0.18em] text-cyan-200/70">{subtitle}</div>
        </div>
      </div>
      <dl className="kv mt-2.5 grid grid-cols-[auto_1fr] text-[11px]">
        {stats.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-slate-400">{label}</dt>
            <dd className="text-right font-mono-num text-slate-100">{value}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
}

/** 時計の進みを「1 日に 2.58 ms 遅れる」の形で（ADR 0055 追記 3） */
function lagText(rateMinus1: number, t: TranslateFn): string {
  if (!Number.isFinite(rateMinus1)) return '—';
  const lag = clockLagPerDay(rateMinus1);
  const p = lagParts(lag);
  return t(lag < 0 ? 'sandbox.clock.fast' : 'sandbox.clock.slow', { v: t(`time.units.${p.unit}`, { v: formatNumber(p.value) }) });
}

function Derived({ row, t }: { row: SandboxBodyRow; t: TranslateFn }) {
  const line = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-slate-400">{label}</span>
      <span className="font-mono-num text-slate-100">{value}</span>
    </div>
  );
  return (
    <Section id="body.numbers" title={t('sandbox.section.numbers')}>
      <div className="space-y-0.5 pt-1">
      {row.luminosity !== null &&
        line(t('sandbox.derived.luminosity'), t('sandbox.units.lsun', { v: formatNumber(Number(row.luminosity.toPrecision(4))) }))}
      {row.phase && line(t('sandbox.derived.phase'), t(`stellarEvolution.phases.${row.phase}`))}
      {line(t('sandbox.derived.tau'), formatDuration(row.tauS, t))}
      <div className="flex items-baseline justify-between gap-3 text-[11px]" title={`dτ/dt − 1 = ${row.rateMinus1.toExponential(3)}`}>
        <span className="text-slate-400">{t('sandbox.derived.rate')}</span>
        <span className="font-mono-num text-slate-100">{lagText(row.rateMinus1, t)}</span>
      </div>
      </div>
    </Section>
  );
}

/** 年数の表示（万年・億年は言語の単位で） */
function formatYears(y: number, t: TranslateFn): string {
  return t('sandbox.rlof.years', { v: formatNumber(Number(y.toPrecision(3))) });
}

/**
 * 連星の質量移動（ADR 0076 追記 4）：長い時間の見通しと早送り。あふれる側・受け取る側を選んだときに出す
 */
function TransferPanel({ s, t, send }: { s: Record<string, TelemetryValue>; t: TranslateFn; send: SendFn }) {
  const status = String(s.rlofStatus ?? '');
  const line = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-slate-400">{label}</span>
      <span className="font-mono-num text-slate-100">{value}</span>
    </div>
  );
  const sci = (v: number) => v.toExponential(1).replace('e', '×10^').replace('^+', '^');
  const result = String(s.rlofResult ?? '');
  return (
    <Section id="body.rlof" title={t('sandbox.rlof.heading')}>
      <div className="space-y-1 pt-1">
      {line(t('sandbox.rlof.periodNow'), t('sandbox.rlof.days', { v: formatNumber(Number(num(s.rlofPeriodDays).toPrecision(4))) }))}
      {status === 'ok' && (
        <>
          {line(t('sandbox.rlof.mdot'), t('sandbox.rlof.msunYr', { v: sci(num(s.rlofMdot)) }))}
          {line(t('sandbox.rlof.toEnd'), num(s.rlofYearsToEnd) > 0 ? formatYears(num(s.rlofYearsToEnd), t) : t('sandbox.rlof.notInTrack'))}
          {line(t('sandbox.rlof.finalDonor'), formatMass(num(s.rlofFinalDonor), t))}
          {line(t('sandbox.rlof.finalAccretor'), formatMass(num(s.rlofFinalAccretor), t))}
          {line(t('sandbox.rlof.finalPeriod'), t('sandbox.rlof.days', { v: formatNumber(Number(num(s.rlofFinalPeriodDays).toPrecision(3))) }))}
          <div className="mt-1 flex flex-wrap gap-1">
            {[1e5, 1e6, 1e7].map((y) => (
              <ActionButton key={y} onClick={() => send('rlofForward', y)} title="Ctrl+Z">
                {t('sandbox.rlof.forward', { v: formatYears(y, t) })}
              </ActionButton>
            ))}
            <ActionButton onClick={() => send('rlofForward', -1)} title="Ctrl+Z">
              {t('sandbox.rlof.forwardEnd')}
            </ActionButton>
          </div>
          <Note>{t('sandbox.rlof.note')}</Note>
        </>
      )}
      {status === 'unstable' && <Note>{t('sandbox.rlof.unstableNote')}</Note>}
      {status === 'unsupported' && <Note>{t('sandbox.rlof.unsupportedNote')}</Note>}
      {result && result !== 'unstable' && result !== 'unsupported' && result !== 'invalid' && (
        <Note>{t(`sandbox.rlof.result.${result}`, { v: formatYears(num(s.rlofYears), t) })}</Note>
      )}
      </div>
    </Section>
  );
}

/** sandbox の操作パネル（右のパネルの「実験」タブ）。状態は telemetry().state から読む */
/** 立てる天体・視点の種類（closeRouting.standKindOf + UI 上の中性子星表面切り替え） */
export function standKind(row: SandboxBodyRow): 'sun' | 'rocky' | 'probe' | 'neutron_star' | null {
  if (row.spec.class === 'star') return 'sun';
  // ガス惑星・氷惑星も雲頂（1 bar）に浮かぶ（ADR 0058）
  if (row.spec.class === 'planet') return 'rocky';
  // 彗星の核（ADR 0037）
  if (row.spec.class === 'comet') return 'rocky';
  if (row.spec.class === 'probe') return 'probe';
  if (row.spec.class === 'neutron_star') return 'neutron_star';
  return null;
}

/** 中性子星の表面（hover + surface）に立っているとき、その天体 ID を返す（そうでなければ -1） */
export function nsStandingBodyId(s: Readonly<Record<string, TelemetryValue>>, rows: readonly SandboxBodyRow[]): number {
  if (s.observerMode !== 'hover' || s.observerSurface !== true) return -1;
  const id = num(s.observerBody);
  return rows.some((r) => r.id === id && r.spec.class === 'neutron_star') ? id : -1;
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
      <Note>{t('sandbox.meteor.note')}</Note>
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

type DateTimePartKey = keyof DateTimeParts;

/**
 * 日時の時計の文字の大きさ（ADR 0103 追記 2「日時を大きく見せる」）：時刻を主役に大きく、年月日はその次、秒は控えめに
 */
const DATE_PART_SIZE: Readonly<Record<DateTimePartKey, string>> = {
  year: 'text-[15px] text-slate-200',
  month: 'text-[15px] text-slate-200',
  day: 'text-[15px] text-slate-200',
  hour: 'text-[22px] text-white',
  minute: 'text-[22px] text-white',
  second: 'text-[15px] text-cyan-200/80',
};

const formatFullPartValue = (key: DateTimePartKey, v: number): string =>
  key === 'year' ? String(v) : String(v).padStart(2, '0');

/**
 * 日時（ADR 0040・0055）：時間の制御なので下の再生の帯に置く。
 * 日時のあるシーンではステラショット風のコンパクトな時計（YYYY/MM/DD HH:MM:SS）を帯に置き、
 * 各桁のホバー／フォーカスで出る ▲▼・ホイール・↑↓・手入力でそのまま変えられる。横の「▾」で現地太陽時・UTC・時間帯ジャンプの窓を開く。
 * 日時のないシーンではボタンを押した窓の中で日時を入れて適用する。
 */
export function DateDock({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const dateMs = num(s.dateMs);
  const has = Number.isFinite(dateMs);
  const standing = num(s.standOn) >= 0;
  const siteLon = typeof s.siteLon === 'number' && Number.isFinite(s.siteLon) ? s.siteLon : 0;
  const solarHM = standing && has ? localSolarHourMinute(dateMs, siteLon) : null;
  const [open, setOpen] = useState(false);
  const [frozen, setFrozen] = useState<DateTimeParts | null>(null);
  const [editing, setEditing] = useState<{ key: DateTimePartKey; text: string } | null>(null);
  const [, setStepTick] = useState(0);
  const frozenRef = useRef<DateTimeParts | null>(null);
  const editingRef = useRef<{ key: DateTimePartKey; text: string } | null>(null);
  const pendingRef = useRef<{ baseDateMs: number; parts: DateTimeParts; at: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    pendingRef.current = null;
  }, [dateMs]);

  const setFrozenState = (next: DateTimeParts | null) => {
    frozenRef.current = next;
    setFrozen(next);
  };
  const setEditingState = (next: { key: DateTimePartKey; text: string } | null) => {
    editingRef.current = next;
    setEditing(next);
  };

  const liveParts = fullPartsFromMs(has ? dateMs : Date.now(), false);
  const activePending =
    pendingRef.current && pendingRef.current.baseDateMs === dateMs && Date.now() - pendingRef.current.at < 500
      ? pendingRef.current.parts
      : null;
  const shown = frozen ?? activePending ?? liveParts;

  const applyFromInline = (
    ms: number,
    nextParts: DateTimeParts,
    keepEditing?: { key: DateTimePartKey; text: string } | null,
  ) => {
    if (Number.isFinite(ms)) send('solarDate', new Date(ms).toISOString());
    pendingRef.current = null;
    setFrozenState(nextParts);
    setEditingState(keepEditing ?? null);
  };
  const applyExternal = (ms: number) => {
    if (Number.isFinite(ms)) send('solarDate', new Date(ms).toISOString());
    pendingRef.current = null;
    setFrozenState(null);
    setEditingState(null);
  };
  const jumpHour = (h: number) => {
    const base = has ? dateMs : Date.now();
    applyExternal(jumpToSolarHourMs(base, h, standing ? siteLon : null));
  };
  const shiftHours = (dh: number) => {
    const base = has ? dateMs : Date.now();
    applyExternal(base + dh * 3_600_000);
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

  const stepPart = (key: DateTimePartKey, delta: number, autoApply: boolean) => {
    const pending =
      pendingRef.current && pendingRef.current.baseDateMs === dateMs && Date.now() - pendingRef.current.at < 500
        ? pendingRef.current.parts
        : null;
    const base = frozenRef.current ?? pending ?? liveParts;
    const res = updateDateTimePartMs(base, key, base[key] + delta, false, EPOCH_YEAR_RANGE);
    if (!res) return;
    if (!autoApply) {
      setFrozenState(res.parts);
      if (editingRef.current?.key === key) {
        setEditingState({ key, text: formatFullPartValue(key, res.parts[key]) });
      }
      return;
    }
    send('solarDate', new Date(res.ms).toISOString());
    if (frozenRef.current !== null) {
      pendingRef.current = null;
      setFrozenState(res.parts);
      if (editingRef.current?.key === key) {
        setEditingState({ key, text: formatFullPartValue(key, res.parts[key]) });
      }
    } else {
      pendingRef.current = { baseDateMs: dateMs, parts: res.parts, at: Date.now() };
      setStepTick((n) => n + 1);
    }
  };

  const commitCurrent = (key: DateTimePartKey, autoApply: boolean) => {
    const curEdit = editingRef.current;
    if (!curEdit || curEdit.key !== key) return;
    const curParts = frozenRef.current ?? liveParts;
    const raw = curEdit.text.trim();
    if (raw !== '' && raw !== '-') {
      const v = Math.round(Number(raw));
      const res = updateDateTimePartMs(curParts, key, v, false, EPOCH_YEAR_RANGE);
      if (res) {
        if (autoApply) {
          if (res.ms !== msFromFullParts(curParts, false)) {
            applyFromInline(res.ms, res.parts, null);
          } else {
            setEditingState(null);
          }
        } else {
          setFrozenState(res.parts);
          setEditingState(null);
        }
        return;
      }
    }
    setEditingState(null);
  };

  const stepperBtnCls =
    'pointer-events-none absolute left-1/2 z-20 flex h-4 min-w-full -translate-x-1/2 items-center justify-center border border-cyan-500/60 bg-slate-900/95 px-1 text-[9px] leading-none text-cyan-300 opacity-0 shadow transition-opacity hover:bg-cyan-500/30 hover:text-white group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100';

  const segment = (key: DateTimePartKey, autoApply: boolean, titleOverride?: string) => {
    const inputValue = editing?.key === key ? editing.text : formatFullPartValue(key, shown[key]);
    const partLabel = t(`sandbox.date.part.${key}`);
    return (
      <span className="group relative inline-flex items-center">
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${partLabel} +1`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => stepPart(key, 1, autoApply)}
          className={`${stepperBtnCls} bottom-full rounded-t border-b-0`}
        >
          ▲
        </button>
        <input
          type="text"
          inputMode="numeric"
          aria-label={partLabel}
          title={titleOverride ?? partLabel}
          style={{ width: key === 'year' ? `${Math.max(4, inputValue.length)}ch` : '2ch' }}
          className={`box-content rounded-sm bg-transparent px-[1px] py-0.5 text-center font-mono-num font-semibold leading-none transition-colors selection:bg-cyan-500/40 hover:bg-cyan-500/20 hover:text-cyan-200 focus:bg-cyan-500/25 focus:text-cyan-100 focus:outline-none ${DATE_PART_SIZE[key]}`}
          value={inputValue}
          onFocus={(e) => {
            const base = frozenRef.current ?? shown;
            if (frozenRef.current === null) setFrozenState(base);
            setEditingState({ key, text: formatFullPartValue(key, base[key]) });
            e.currentTarget.select();
          }}
          onWheel={(e) => {
            e.stopPropagation();
            if (e.deltaY !== 0) stepPart(key, e.deltaY < 0 ? 1 : -1, autoApply);
          }}
          onChange={(e) => {
            const raw = e.target.value;
            const pattern = key === 'year' ? /^-?\d{0,5}$/ : /^\d{0,2}$/;
            if (!pattern.test(raw)) return;
            const curParts = frozenRef.current ?? shown;
            if (raw === '' || raw === '-') {
              setEditingState({ key, text: raw });
              return;
            }
            const v = Number(raw);
            if (!Number.isFinite(v)) return;
            if ((key === 'month' || key === 'day') && raw === '0') {
              setEditingState({ key, text: raw });
              return;
            }
            const res = updateDateTimePartMs(curParts, key, v, false, EPOCH_YEAR_RANGE);
            if (!autoApply) {
              if (key === 'year') {
                setEditingState({ key, text: raw });
                if (res && raw.replace(/^-/, '').length >= 4) setFrozenState(res.parts);
              } else if (res) {
                setFrozenState(res.parts);
                setEditingState({ key, text: res.rolled ? formatFullPartValue(key, res.parts[key]) : raw });
              } else {
                setEditingState({ key, text: raw });
              }
              return;
            }
            if (key === 'year') {
              if (res !== null && raw.replace(/^-/, '').length >= 4) {
                applyFromInline(res.ms, res.parts, { key, text: raw });
              } else {
                setEditingState({ key, text: raw });
              }
            } else if (res !== null) {
              const nextText = res.rolled ? formatFullPartValue(key, res.parts[key]) : raw;
              applyFromInline(res.ms, res.parts, { key, text: nextText });
            } else {
              setEditingState({ key, text: raw });
            }
          }}
          onBlur={() => commitCurrent(key, autoApply)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepPart(key, 1, autoApply);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepPart(key, -1, autoApply);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              commitCurrent(key, autoApply);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setEditingState(null);
              setFrozenState(null);
              e.currentTarget.blur();
            }
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${partLabel} -1`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => stepPart(key, -1, autoApply)}
          className={`${stepperBtnCls} top-full rounded-b border-t-0`}
        >
          ▼
        </button>
      </span>
    );
  };

  const clockRow = (autoApply: boolean) => (
    <>
      {segment('year', autoApply, shown.year <= 0 ? yearLabel(shown.year, t) : t('sandbox.date.part.year'))}
      <span className="select-none text-slate-500">/</span>
      {segment('month', autoApply)}
      <span className="select-none text-slate-500">/</span>
      {segment('day', autoApply)}
      <span className="w-2.5" aria-hidden />
      {segment('hour', autoApply)}
      <span className="select-none text-[22px] text-cyan-300/70">:</span>
      {segment('minute', autoApply)}
      <span className="select-none text-slate-500">:</span>
      {segment('second', autoApply)}
    </>
  );

  const z = (x: number) => String(x).padStart(2, '0');
  const TIME_JUMPS = [
    { key: 'morning', hour: 6 },
    { key: 'noon', hour: 12 },
    { key: 'evening', hour: 18 },
    { key: 'night', hour: 21 },
    { key: 'midnight', hour: 0 },
  ] as const;

  return (
    <div ref={box} className="relative">
      {has ? (
        <div className="flex items-center gap-1">
          <div
            className="readout flex h-10 items-baseline rounded-md border px-2.5 pt-2.5 font-mono-num text-[15px] font-semibold leading-none text-slate-100 focus-within:border-cyan-300/60"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setEditingState(null);
                setFrozenState(null);
              }
            }}
          >
            {clockRow(true)}
          </div>
          <button
            type="button"
            aria-expanded={open}
            aria-label={t('sandbox.date.details')}
            title={t('sandbox.date.details')}
            onClick={() => setOpen((o) => !o)}
            className={`flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs transition ${choiceStateClass(open)}`}
          >
            ▾
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          title={t('sandbox.date.title')}
          onClick={() => setOpen((o) => !o)}
          className={`flex h-7 items-center whitespace-nowrap rounded-md border px-1.5 text-[11px] transition ${choiceStateClass(open)}`}
        >
          {t('sandbox.date.none')} ▾
        </button>
      )}
      {open && (
        <div
          role="dialog"
          aria-label={t('sandbox.date.title')}
          className="glass absolute bottom-full left-0 mb-2 w-[22rem] max-w-[90vw] rounded-lg p-3 text-slate-200"
        >
          <SubHeading>{t('sandbox.date.title')}</SubHeading>
          {has && (
            <div className="text-[11px] text-slate-300">
              <div>{t('sandbox.date.local', { date: formatDate(dateMs, false, t) })}</div>
              <div className="text-slate-400">{t('sandbox.date.utc', { date: formatDate(dateMs, true, t) })}</div>
              {solarHM && (
                <div className="text-cyan-200">
                  {t('sandbox.date.solarTime', { time: `${z(solarHM.hour)}:${z(solarHM.minute)}` })}
                </div>
              )}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <ActionButton onClick={() => shiftHours(-1)}>-1h</ActionButton>
            {TIME_JUMPS.map((j) => (
              <ActionButton key={j.key} onClick={() => jumpHour(j.hour)}>
                {t(`sandbox.date.jump.${j.key}`)}
              </ActionButton>
            ))}
            <ActionButton onClick={() => shiftHours(1)}>+1h</ActionButton>
          </div>
          {!has && (
            <div
              className="mt-2 inline-flex h-7 items-center rounded border border-slate-600 bg-slate-900 px-2 font-mono-num text-[13px] font-semibold leading-none text-slate-100 focus-within:border-cyan-400/80"
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setEditingState(null);
                }
              }}
            >
              {clockRow(false)}
            </div>
          )}
          {shown.year <= 0 && <div className="mt-1 text-[11px] text-slate-400">{yearLabel(shown.year, t)}</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {!has && (
              <ActionButton onClick={() => applyExternal(msFromFullParts(shown, false))}>
                {t('sandbox.date.apply')}
              </ActionButton>
            )}
            <ActionButton onClick={() => applyExternal(Date.now())}>
              {t('sandbox.date.now')}
            </ActionButton>
          </div>
          {smallNote(t, 'sandbox.date.note')}
        </div>
      )}
    </div>
  );
}

const smallNote = (t: TranslateFn, key: string) => <Note>{t(key)}</Note>;

/**
 * ホイールを回した段数を受け取る（ADR 0091）。React の onWheel は受け身（passive）でページのスクロールを止められないので、
 * 要素に直接つなぐ。トラックパッドの細かい量は 50 px ごとに 1 段にまとめる
 */
function useWheelSteps<T extends HTMLElement>(onSteps: (steps: number) => void) {
  const ref = useRef<T | null>(null);
  const cb = useRef(onSteps);
  cb.current = onSteps;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let acc = 0;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaMode !== 0) {
        const n = -Math.sign(e.deltaY);
        if (n !== 0) cb.current(n);
        return;
      }
      acc -= e.deltaY;
      const n = Math.trunc(acc / 50);
      if (n !== 0) {
        acc -= n * 50;
        cb.current(n);
      }
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);
  return ref;
}

/**
 * 微動のスライダー（ADR 0091）：真ん中が今の向き。つかんだときの向きから左右に実視野の 2 倍まで（3 乗の曲線で真ん中ほど細かく）動かし、離すと真ん中へ戻る（向きはそのまま）。
 * ホイールでは選んだ刻みずつ動く
 */
function JogSlider({
  label,
  spanDeg,
  wheelStepDeg,
  onJog,
  onRelease,
  onWheelSteps,
}: {
  label: string;
  spanDeg: number;
  wheelStepDeg: number;
  onJog: (offDeg: number) => void;
  onRelease: () => void;
  onWheelSteps: (deg: number) => void;
}) {
  const [v, setV] = useState(0);
  const ref = useWheelSteps<HTMLInputElement>((n) => onWheelSteps(n * wheelStepDeg));
  const release = () => {
    setV(0);
    onRelease();
  };
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <span className="w-8 shrink-0 text-slate-400">{label}</span>
      <input
        ref={ref}
        type="range"
        min={-1}
        max={1}
        step={0.002}
        value={v}
        aria-label={label}
        onChange={(e) => {
          const x = Number(e.target.value);
          setV(x);
          onJog(jogCurve(x) * spanDeg);
        }}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={() => v !== 0 && release()}
        className="w-full accent-cyan-400"
      />
    </div>
  );
}

/** 入力欄（ホイールでその欄の 1 単位ずつ動く、ADR 0091） */
function RaDecWheelInput({
  className,
  label,
  value,
  onWheelSteps,
  onFocus,
  onChange,
  onKeyDown,
}: {
  className: string;
  label: string;
  value: string;
  onWheelSteps: (n: number) => void;
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => void;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const ref = useWheelSteps<HTMLInputElement>(onWheelSteps);
  return (
    <input ref={ref} type="text" inputMode="numeric" aria-label={label} title={label} className={className} value={value} onFocus={onFocus} onChange={onChange} onKeyDown={onKeyDown} />
  );
}

type RaDecDraft = {
  raH: string;
  raM: string;
  raS: string;
  decSign: 1 | -1;
  decD: string;
  decM: string;
  decS: string;
};

/** パネル内でさらに畳める小見出し（赤経・赤緯、光学系など） */
function SubDisclosure({
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mt-2 border-t border-slate-800/80 pt-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 rounded py-0.5 text-left text-[11px] font-semibold text-slate-300 hover:text-slate-100"
      >
        <span className={`inline-block w-2.5 text-[9px] text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
        <span className="flex-1">{title}</span>
        {summary !== undefined && <span className="font-mono-num text-[11px] font-normal text-slate-400">{summary}</span>}
      </button>
      {open && <div className="pt-1">{children}</div>}
    </div>
  );
}

/**
 * 赤経・赤緯（J2000）の直接入力と赤道座標微動パッド（望遠鏡モード・地上自動導入共通）。
 * 入力中はテレメトリの更新で上書きせず、微動・送信ボタンで `pointRaDec` を送る。
 */
/** 微動の十字のボタン（赤経 ±・赤緯 ± を上の刻みだけ） */
function NudgeButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center rounded border border-slate-700 bg-slate-900 text-[10px] text-cyan-200 hover:border-cyan-400 hover:text-white active:bg-cyan-900/60"
    >
      {children}
    </button>
  );
}

/** 浮いた望遠鏡のパネルの小見出し（目標・今の向き・微動・露出・光学系） */
function ScopeSubhead({ children, divider = false, right }: { children: ReactNode; divider?: boolean; right?: ReactNode }) {
  return (
    <div className={`mb-1 flex items-center justify-between gap-2 ${divider ? 'mt-2 border-t border-cyan-500/30 pt-1.5' : ''}`}>
      <h4 className="text-[10px] font-semibold tracking-wide text-cyan-300/80">{children}</h4>
      {right}
    </div>
  );
}

function RaDecControls({
  s,
  tel,
  t,
  send,
  compact = false,
  borderless = false,
}: {
  s: Readonly<Record<string, TelemetryValue>>;
  tel?: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  compact?: boolean;
  borderless?: boolean;
}) {
  const hasRaDec = typeof s.pointRa === 'number' && typeof s.pointDec === 'number';
  const raDeg = hasRaDec ? num(s.pointRa) : 0;
  const decDeg = hasRaDec ? num(s.pointDec) : 0;
  const scopeOn = s.scopeOn === true;
  const tfovArcmin = typeof tel?.experiment.values.sbScopeTfovArcmin === 'number' ? tel.experiment.values.sbScopeTfovArcmin : 30;
  const [stepKey, setStepKey] = useState<'fine' | 'auto' | '1m' | '10m' | '1d'>('fine');
  const [draft, setDraft] = useState<RaDecDraft | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  // 送ったばかりの向き：テレメトリ（10〜15 Hz）が追いつく前に続けて回したホイールの段を落とさないよう、0.6 秒はこちらを基準に
  const sentRef = useRef<{ raDeg: number; decDeg: number; at: number } | null>(null);
  // 微動のスライダーをつかんだときの向き
  const jogAnchor = useRef<{ raDeg: number; decDeg: number } | null>(null);

  if (!hasRaDec) return null;

  const hms = raDegToHms(raDeg);
  const dms = decDegToDms(decDeg);
  const shown: RaDecDraft = draft ?? {
    raH: String(hms.h),
    raM: String(hms.m).padStart(2, '0'),
    raS: String(hms.s).padStart(2, '0'),
    decSign: dms.sign,
    decD: String(dms.d),
    decM: String(dms.m).padStart(2, '0'),
    decS: String(dms.s).padStart(2, '0'),
  };

  const stepDeg =
    stepKey === 'fine'
      ? Math.max(0.1 / 3600, (tfovArcmin / 60) * 0.05)
      : stepKey === 'auto'
        ? Math.max(1 / 3600, (tfovArcmin / 60) * 0.25)
        : stepKey === '1m' ? 1 / 60 : stepKey === '10m' ? 10 / 60 : 1;

  const ensureDraft = (): RaDecDraft => draft ?? shown;
  const updateField = (patch: Partial<RaDecDraft>) => {
    setDraft({ ...ensureDraft(), ...patch });
  };
  const commit = (scope: boolean, instant: boolean) => {
    const cur = ensureDraft();
    const rh = Number(cur.raH);
    const rm = Number(cur.raM);
    const rs = Number(cur.raS);
    const dd = Number(cur.decD);
    const dm = Number(cur.decM);
    const ds = Number(cur.decS);
    if (![rh, rm, rs, dd, dm, ds].every(Number.isFinite)) return;
    const nextRa = hmsToRaDeg(rh, rm, rs);
    const nextDec = dmsToDecDeg(cur.decSign, dd, dm, ds);
    setDraft(null);
    send('pointRaDec', { raDeg: nextRa, decDeg: nextDec, instant: instant ? 1 : 0, scope: scope ? 1 : 0 });
  };
  const base = () => {
    const r = sentRef.current;
    return r && performance.now() - r.at < 600 ? r : { raDeg, decDeg };
  };
  const go = (next: { raDeg: number; decDeg: number }) => {
    sentRef.current = { ...next, at: performance.now() };
    setDraft(null);
    send('pointRaDec', { raDeg: next.raDeg, decDeg: next.decDeg, instant: 1, scope: scopeOn ? 1 : 0 });
  };
  const nudge = (dSkyRaDeg: number, dDecDeg: number) => go(jogRaDec(base(), dSkyRaDeg, dDecDeg));
  const wheelField = (field: RaDecField, n: number) => {
    const st = raDecFieldStep(field);
    const b = base();
    go(stepRaDecDeg(b.raDeg, b.decDeg, st.dRaDeg * n, st.dDecDeg * n));
  };
  const jog = (dSkyRaDeg: number, dDecDeg: number) => {
    if (!jogAnchor.current) jogAnchor.current = base();
    go(jogRaDec(jogAnchor.current, dSkyRaDeg, dDecDeg));
  };
  const jogEnd = () => {
    jogAnchor.current = null;
  };
  const spanDeg = jogSpanDeg(tfovArcmin);

  const inCls =
    'rounded border border-slate-700 bg-slate-900/90 px-1 py-0.5 text-center font-mono-num text-[11px] text-slate-100 focus:border-cyan-400 focus:outline-none';
  const numField = (val: string, field: RaDecField, w: string, label: string) => (
    <RaDecWheelInput
      label={label}
      className={`${inCls} ${w}`}
      value={val}
      onWheelSteps={(n) => wheelField(field, n)}
      onFocus={(e) => {
        if (!draft) setDraft(shown);
        e.currentTarget.select();
      }}
      onChange={(e) => {
        if (/^\d{0,2}$/.test(e.target.value)) updateField({ [field]: e.target.value } as Partial<RaDecDraft>);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(scopeOn, scopeOn);
        } else if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );

  const STEPS: readonly { key: 'fine' | 'auto' | '1m' | '10m' | '1d'; label: string }[] = [
    { key: 'fine', label: t('sandbox.telescope.stepFine') },
    { key: 'auto', label: t('sandbox.telescope.stepAuto') },
    { key: '1m', label: '1′' },
    { key: '10m', label: '10′' },
    { key: '1d', label: '1°' },
  ];

  return (
    <div className={borderless ? 'pt-0.5' : compact ? '' : 'mt-1.5 border-t border-slate-800 pt-1.5'}>
      {compact && <ScopeSubhead divider>{t('sandbox.telescope.section.pointing')}</ScopeSubhead>}
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-300">
        <span className="w-8 shrink-0 text-slate-400">{t('sandbox.telescope.ra')}</span>
        {numField(shown.raH, 'raH', 'w-7', `${t('sandbox.telescope.ra')} h`)}
        <span className="text-slate-500">h</span>
        {numField(shown.raM, 'raM', 'w-7', `${t('sandbox.telescope.ra')} m`)}
        <span className="text-slate-500">m</span>
        {numField(shown.raS, 'raS', 'w-7', `${t('sandbox.telescope.ra')} s`)}
        <span className="text-slate-500">s</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-slate-300">
        <span className="w-8 shrink-0 text-slate-400">{t('sandbox.telescope.dec')}</span>
        <button
          type="button"
          aria-label={`${t('sandbox.telescope.dec')} ±`}
          onClick={() => updateField({ decSign: shown.decSign === 1 ? -1 : 1 })}
          className="h-5 w-5 rounded border border-slate-700 bg-slate-900 font-mono-num text-[11px] text-cyan-200 hover:border-cyan-400"
        >
          {shown.decSign === 1 ? '+' : '−'}
        </button>
        {numField(shown.decD, 'decD', 'w-7', `${t('sandbox.telescope.dec')} d`)}
        <span className="text-slate-500">°</span>
        {numField(shown.decM, 'decM', 'w-7', `${t('sandbox.telescope.dec')} m`)}
        <span className="text-slate-500">′</span>
        {numField(shown.decS, 'decS', 'w-7', `${t('sandbox.telescope.dec')} s`)}
        <span className="text-slate-500">″</span>
      </div>
      {/* 入力欄を書き換えたときだけ押せる（Enter でも同じ） */}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <ActionButton onClick={() => commit(scopeOn, scopeOn)} disabled={draft === null}>
          {t('sandbox.telescope.moveNow')}
        </ActionButton>
      </div>
      {(scopeOn || compact) && (
        <div className="mt-1.5">
          <ScopeSubhead
            divider={compact}
            right={
              <button
                type="button"
                aria-expanded={helpOpen}
                aria-label={t('sandbox.telescope.jogHelp')}
                title={t('sandbox.telescope.jogHelp')}
                onClick={() => setHelpOpen((o) => !o)}
                className={`h-4 w-4 rounded-full border text-[10px] leading-none ${helpOpen ? 'border-cyan-400 text-cyan-100' : 'border-slate-600 text-slate-400 hover:text-slate-100'}`}
              >
                ?
              </button>
            }
          >
            {t('sandbox.telescope.section.jog')}
          </ScopeSubhead>
          <div className="flex flex-wrap items-center gap-1">
            {STEPS.map((st) => (
              <ToggleButton key={st.key} active={stepKey === st.key} onClick={() => setStepKey(st.key)}>
                {st.label}
              </ToggleButton>
            ))}
          </div>
          {/* 十字のボタン（1 回押すと上の刻みだけ動く）と、つかんで動かすスライダー（離すと真ん中へ戻る） */}
          <div className="mt-1.5 flex items-center gap-2">
            <div className="grid shrink-0 grid-cols-3 gap-0.5">
              <span />
              <NudgeButton label={`${t('sandbox.telescope.dec')} +`} onClick={() => nudge(0, stepDeg)}>▲</NudgeButton>
              <span />
              <NudgeButton label={`${t('sandbox.telescope.ra')} −`} onClick={() => nudge(-stepDeg, 0)}>◀</NudgeButton>
              <span className="flex h-6 w-6 items-center justify-center text-[9px] text-slate-600" aria-hidden="true">
                ✛
              </span>
              <NudgeButton label={`${t('sandbox.telescope.ra')} +`} onClick={() => nudge(stepDeg, 0)}>▶</NudgeButton>
              <span />
              <NudgeButton label={`${t('sandbox.telescope.dec')} −`} onClick={() => nudge(0, -stepDeg)}>▼</NudgeButton>
              <span />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <JogSlider label={t('sandbox.telescope.ra')} spanDeg={spanDeg} wheelStepDeg={stepDeg} onJog={(d) => jog(d, 0)} onRelease={jogEnd} onWheelSteps={(d) => nudge(d, 0)} />
              <JogSlider label={t('sandbox.telescope.dec')} spanDeg={spanDeg} wheelStepDeg={stepDeg} onJog={(d) => jog(0, d)} onRelease={jogEnd} onWheelSteps={(d) => nudge(0, d)} />
            </div>
          </div>
          {helpOpen && <p className="mt-1.5 text-[10px] leading-snug text-slate-400">{t('sandbox.telescope.raDecWheelHint')}</p>}
        </div>
      )}
    </div>
  );
}

function ScopeExposureControl({
  ev,
  t,
  onChange,
  compact = false,
  bare = false,
}: {
  ev: number;
  t: TranslateFn;
  onChange: (ev: number) => void;
  compact?: boolean;
  /** 見出しの下に置くとき：枠も「露出」の行も付けない（値は見出しの右に） */
  bare?: boolean;
}) {
  const PRESETS = [
    { key: 'expPlanet', ev: -2.5 },
    { key: 'expNormal', ev: 0 },
    { key: 'expNebula', ev: 2.0 },
  ] as const;
  return (
    <div className={bare ? '' : compact ? 'mt-1.5 border-t border-cyan-500/30 pt-1.5' : 'mt-2'}>
      {!bare && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300">{t('sandbox.telescope.exposure')}</span>
          <span className="font-mono-num text-cyan-200">{formatScopeExposure(ev)}</span>
        </div>
      )}
      <input
        type="range"
        min={SCOPE_EXPOSURE_EV_RANGE.min}
        max={SCOPE_EXPOSURE_EV_RANGE.max}
        step={0.1}
        value={ev}
        aria-label={t('sandbox.telescope.exposure')}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full accent-cyan-400"
      />
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {PRESETS.map((p) => (
          <ToggleButton key={p.key} active={Math.abs(ev - p.ev) < 0.05} onClick={() => onChange(p.ev)}>
            {t(`sandbox.telescope.${p.key}`)}
          </ToggleButton>
        ))}
      </div>
    </div>
  );
}

/** 望遠鏡の現在の倍率・実視野・口径を短く表示（ミニ HUD とパネル共通。フローティング時は露光や赤経・赤緯の調整も開ける） */
/** 浮いた望遠鏡のパネルの「向き」のタブを開く合図（ツールバーの「導入」から） */
export const SCOPE_PANEL_OPEN_EVENT = 'astro:scope-panel-open';

/** 経過時間 [s] を年（1 年未満は日）で（ADR 0102） */
function tripDuration(sec: number, t: TranslateFn): string {
  const yr = sec / (365.25 * 86400);
  if (Math.abs(yr) < 1) return t('sandbox.trip.days', { v: (sec / 86400).toFixed(1) });
  return t('sandbox.trip.years', { v: yr.toFixed(3) });
}

/** ドップラー因子 D の表示（大きい値は桁を丸める） */
function dopText(d: number): string {
  if (d >= 100) return Math.round(d).toLocaleString();
  if (d >= 1) return d.toFixed(2);
  return d < 0.01 ? d.toExponential(1) : d.toFixed(3);
}

/** 宇宙船の往復（ウラシマ効果、ADR 0102）：地球と船の時計・差・速さ・距離。往復の宇宙船があるときだけ */
export function TripCard({ tel, t }: { tel: EngineTelemetry; t: TranslateFn }) {
  const v = tel.experiment.values;
  const num = (k: string) => (typeof v[k] === 'number' && Number.isFinite(v[k] as number) ? (v[k] as number) : null);
  const earth = num('sbTripEarthS');
  const ship = num('sbTripShipS');
  const lag = num('sbTripLagS');
  const beta = num('sbTripBeta');
  const gamma = num('sbTripGamma');
  const dist = num('sbTripDistLy');
  const phase = typeof v.sbTripPhase === 'string' ? v.sbTripPhase : null;
  if (earth === null || ship === null || lag === null || beta === null || gamma === null || dist === null || !phase) return null;
  const betaMax = num('sbTripBetaMax') ?? 1;
  const cap = betaMax < 1 ? t('sandbox.trip.cap', { beta: String(betaMax) }) : '';
  const gammaText = gamma >= 100 ? Math.round(gamma).toLocaleString() : gamma.toFixed(3);
  // β が 1 に近いときは 9 の並びが分かる桁まで
  const betaText = beta > 0.999 ? beta.toFixed(Math.min(12, 3 + Math.ceil(-Math.log10(Math.max(1e-12, 1 - beta))))) : beta.toFixed(4);
  const row = (label: string, value: string, strong = false) => (
    <div className="flex justify-between gap-4">
      <span className="text-slate-400">{label}</span>
      <span className={strong ? 'font-semibold text-amber-200' : 'text-slate-100'}>{value}</span>
    </div>
  );
  return (
    <div className="pointer-events-none w-72 rounded-md border border-amber-400/50 bg-slate-950/85 px-2.5 py-1.5 font-mono-num text-[11px] text-slate-100 shadow-lg backdrop-blur-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-amber-100">
          <span aria-hidden="true">🚀</span>
          {t('sandbox.trip.title')}
        </span>
        <span className="text-[10px] text-amber-300">{t(`sandbox.trip.phase.${phase}`)}</span>
      </div>
      <div className="mt-0.5 text-[10px] text-slate-400">
        {t('sandbox.trip.target', { ly: (num('sbTripTargetLy') ?? 0).toFixed(2), g: String(num('sbTripAccelG') ?? 1), cap })}
      </div>
      <div className="mt-1 space-y-0.5">
        {row(t('sandbox.trip.earthClock'), tripDuration(earth, t))}
        {row(t('sandbox.trip.shipClock'), tripDuration(ship, t))}
        {row(t('sandbox.trip.gap'), tripDuration(lag, t), true)}
        {row(t('sandbox.trip.speed'), `β ${betaText} · γ ${gammaText}`)}
        {row(t('sandbox.trip.distance'), t('sandbox.trip.ly', { v: dist.toFixed(3) }))}
        {beta > 0 &&
          row(
            t('sandbox.trip.doppler'),
            t('sandbox.trip.dopplerValue', { front: dopText(num('sbTripDFront') ?? 1), back: dopText(num('sbTripDBack') ?? 1) }),
          )}
      </div>
      <div className="mt-1 text-[10px] text-slate-400">
        {t('sandbox.trip.plan', { earth: (num('sbTripPlanEarthYr') ?? 0).toFixed(2), ship: (num('sbTripPlanShipYr') ?? 0).toFixed(2) })}
      </div>
      <div className="mt-0.5 text-[10px] leading-snug text-slate-500">{t('sandbox.trip.note')}</div>
    </div>
  );
}

export function TelescopeBadge({
  tel,
  t,
  send,
  floating = false,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send?: SendFn;
  floating?: boolean;
}) {
  const s = tel.experiment.state ?? {};
  const [adjOpen, setAdjOpen] = useState(true);
  // 浮いたパネルのタブ（ADR 0091）：向き・見え方（露出・太陽フィルター・光学系、ADR 0091 追記 2）。のぞいている間の操作はここにまとめる
  const [tab, setTab] = useState<'point' | 'look'>('point');
  // 下のツールバーの「導入」（のぞいている間）は、このパネルの「向き」のタブを開く（ADR 0091 追記）
  useEffect(() => {
    if (!floating) return;
    const open = () => {
      setAdjOpen(true);
      setTab('point');
    };
    window.addEventListener(SCOPE_PANEL_OPEN_EVENT, open);
    return () => window.removeEventListener(SCOPE_PANEL_OPEN_EVENT, open);
  }, [floating]);
  if (s.scopeOn !== true) return null;
  const v = tel.experiment.values;
  const mag = typeof v.sbScopeMag === 'number' ? v.sbScopeMag : null;
  const tfovArcmin = typeof v.sbScopeTfovArcmin === 'number' ? v.sbScopeTfovArcmin : null;
  const ap = typeof s.scopeAperture === 'number' ? Math.round(s.scopeAperture) : null;
  const exposureEv = typeof s.scopeExposureEv === 'number' && Number.isFinite(s.scopeExposureEv) ? s.scopeExposureEv : 0;
  if (mag === null || tfovArcmin === null) return null;
  const fovText = tfovArcmin >= 60 ? `${(tfovArcmin / 60).toFixed(2)}°` : `${tfovArcmin.toFixed(1)}′`;
  // 宇宙でも赤経・赤緯で向けられる（ADR 0089）
  const canAdjust = floating && !!send;
  return (
    <div
      className={
        floating
          ? `${canAdjust || send ? 'pointer-events-auto' : 'pointer-events-none'} rounded-md border border-cyan-400/50 bg-slate-950/85 px-2.5 py-1.5 font-mono-num text-[11px] text-cyan-100 shadow-lg backdrop-blur-sm`
          : 'mt-1 rounded border border-cyan-500/40 bg-cyan-950/30 px-2 py-1 font-mono-num text-[11px] text-cyan-100'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true">🔭</span>
          <span>
            {t('sandbox.telescope.summary', {
              mag: mag >= 100 ? Math.round(mag) : mag.toFixed(1),
              fov: fovText,
              ap: ap ?? '—',
            })}
          </span>
        </span>
        {canAdjust && (
          <button
            type="button"
            aria-expanded={adjOpen}
            onClick={() => setAdjOpen((o) => !o)}
            className="rounded border border-cyan-500/40 bg-cyan-950/40 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:border-cyan-400 hover:text-white"
          >
            {t('sandbox.telescope.panelToggle')} {adjOpen ? '▾' : '▸'}
          </button>
        )}
      </div>
      {canAdjust && adjOpen && (
        <div className="w-64">
          <div role="tablist" className="mt-1.5 flex gap-1 border-b border-cyan-500/30 pb-1.5">
            {(['point', 'look'] as const).map((k) => (
              <ToggleButton key={k} active={tab === k} onClick={() => setTab(k)}>
                {t(`sandbox.telescope.tab.${k}`)}
              </ToggleButton>
            ))}
          </div>
          {/* 向き：自動導入（目標を選んで向ける）と赤経・赤緯の入力・微動（ADR 0091 追記：自動導入は望遠鏡と一体） */}
          {tab === 'point' && (
            <div className="mt-1.5 font-sans">
              <GotoPanel rows={readSandboxBodies(s)} s={s} t={t} send={send} compact />
              <RaDecControls s={s} tel={tel} t={t} send={send} compact />
            </div>
          )}
          {/* 見え方：よく触る露出・太陽フィルターを上に、光学系をその下に（倍率を上げて暗くなったら露出を上げる、を 1 か所で） */}
          {tab === 'look' && (
            <div className="mt-1.5 font-sans">
              <ScopeSubhead right={<span className="font-mono-num text-[11px] text-cyan-200">{formatScopeExposure(exposureEv)}</span>}>
                {t('sandbox.telescope.exposure')}
              </ScopeSubhead>
              <ScopeExposureControl ev={exposureEv} t={t} onChange={(ev) => send('telescope', { exposureEv: ev })} bare />
              <SunFilterChooser s={s} t={t} send={send} compact />
              <ScopeSubhead divider>{t('sandbox.telescope.tab.optics')}</ScopeSubhead>
              <ScopeOpticsControls s={s} t={t} send={send} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 光学系（口径・焦点距離・接眼レンズ・正立）。浮いたパネルの「光学系」タブと、のぞく前の右のパネルで共通（ADR 0091） */
function ScopeOpticsControls({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const R = TELESCOPE_RANGES;
  const set = (key: string, v: number | boolean) => send('telescope', { [key]: typeof v === 'boolean' ? (v ? 1 : 0) : v });
  return (
    <div className="mt-1 font-sans">
      <ValueSlider label={t('sandbox.telescope.aperture')} range={R.apertureMm} value={s.scopeAperture} step={1} digits={0} log format={(v) => `${v} mm`} onChange={(v) => set('apertureMm', v)} />
      <ValueSlider label={t('sandbox.telescope.focal')} range={R.focalMm} value={s.scopeFocal} step={1} digits={0} log format={(v) => `${v} mm`} onChange={(v) => set('focalMm', v)} />
      <ValueSlider label={t('sandbox.telescope.eyepiece')} range={R.eyepieceMm} value={s.scopeEyepiece} step={0.1} digits={1} log format={(v) => `${v} mm`} onChange={(v) => set('eyepieceMm', v)} />
      {s.scopeOn === true && (
        <Checkbox checked={s.scopeErect === true} onChange={() => set('erect', s.scopeErect !== true)} label={t('sandbox.telescope.erect')} />
      )}
    </div>
  );
}

/**
 * 望遠鏡（ADR 0046・0050）：口径・焦点距離・接眼レンズ・見かけ視野・シーイング・中央遮蔽・羽根の幅・正立。倍率・実視野などはテレメトリに
 */
function TelescopePanel({
  rows,
  tel,
  s,
  t,
  send,
  skyPick = false,
  onToggleSkyPick,
}: {
  rows: SandboxBodyRow[];
  tel: EngineTelemetry;
  s: Readonly<Record<string, TelemetryValue>>;
  t: TranslateFn;
  send: SendFn;
  skyPick?: boolean;
  onToggleSkyPick?: () => void;
}) {
  const on = s.scopeOn === true;
  const standing = num(s.standOn) >= 0;
  const [opticsOpen, setOpticsOpen] = useState(false);
  const R = TELESCOPE_RANGES;
  // 入り切り・正立は 1／0 で送る
  const set = (key: string, v: number | boolean) => send('telescope', { [key]: typeof v === 'boolean' ? (v ? 1 : 0) : v });
  const ap = typeof s.scopeAperture === 'number' && Number.isFinite(s.scopeAperture) ? s.scopeAperture : R.apertureMm.default;
  const fl = typeof s.scopeFocal === 'number' && Number.isFinite(s.scopeFocal) ? s.scopeFocal : R.focalMm.default;
  const ep = typeof s.scopeEyepiece === 'number' && Number.isFinite(s.scopeEyepiece) ? s.scopeEyepiece : R.eyepieceMm.default;
  const mag = fl / Math.max(ep, 0.1);
  const opticsSummary = `${Math.round(ap)} mm · ${mag >= 100 ? Math.round(mag) : mag.toFixed(1)}×`;
  // 細かい設定は「くわしく」だけ（ADR 0057 §13）
  const advancedOptics = (
    <Advanced>
      <ValueSlider label={t('sandbox.telescope.afov')} range={R.afovDeg} value={s.scopeAfov} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('afovDeg', v)} />
      <ValueSlider label={t('sandbox.telescope.seeing')} range={R.seeingArcsec} value={s.scopeSeeing} step={0.1} digits={1} format={(v) => `${v}″`} onChange={(v) => set('seeingArcsec', v)} />
      <ValueSlider label={t('sandbox.telescope.obstruction')} range={R.obstruction} value={s.scopeObstruction} step={0.01} digits={2} format={(v) => v} onChange={(v) => set('obstruction', v)} />
      <ValueSlider label={t('sandbox.telescope.vane')} range={R.vaneMm} value={s.scopeVane} step={0.1} digits={1} format={(v) => `${v} mm`} onChange={(v) => set('vaneMm', v)} />
    </Advanced>
  );
  return (
    // 望遠鏡と自動導入を 1 つの欄に（ADR 0091 追記）。のぞいていないときの「向ける」はカメラを向ける
    <Section id="view.scope" title={t('sandbox.telescope.groupTitle')} summary={t(on ? 'sandbox.section.on' : 'sandbox.section.off')}>
      <div className="flex flex-wrap items-center gap-1">
        <Checkbox checked={on} onChange={() => set('on', !on)} label={t('sandbox.telescope.on')} />
        {!on && standing && onToggleSkyPick && (
          <ToggleButton active={skyPick} onClick={onToggleSkyPick}>
            🎯 {t('sandbox.telescope.pickSky')}
          </ToggleButton>
        )}
      </div>
      {/* のぞいている間の操作（向き・露光・フィルター・口径など）は左下の浮いたパネルにまとめた（ADR 0091）。ここは入り切りと、のぞく前の準備と細かい設定 */}
      {on && (
        <>
          <TelescopeBadge tel={tel} t={t} />
          <Note>{t('sandbox.telescope.panelMovedNote')}</Note>
          {advancedOptics}
        </>
      )}
      {!on && (
        <>
          <div className="mt-1.5 border-t border-slate-800/80 pt-1.5">
            <h4 className="mb-1 text-[11px] font-semibold text-slate-400">{t('sandbox.goto.title')}</h4>
            <GotoPanel rows={rows} s={s} tel={tel} t={t} send={send} embedded />
          </div>
          <SubDisclosure title={t('sandbox.telescope.tab.optics')} summary={opticsSummary} open={opticsOpen} onToggle={() => setOpticsOpen((o) => !o)}>
            <ScopeOpticsControls s={s} t={t} send={send} />
            {advancedOptics}
            <Note>{t('sandbox.telescope.note')}</Note>
          </SubDisclosure>
        </>
      )}
    </Section>
  );
}

/** 太陽のフィルター（ADR 0060・0089）：なし・日食グラス（白色光）・Hα。環境の欄・望遠鏡の欄・望遠鏡の浮いたパネルで共通 */
const SUN_FILTERS = ['none', 'glasses', 'ha'] as const;
function SunFilterChooser({ s, t, send, compact = false }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn; compact?: boolean }) {
  const cur = typeof s.sunFilterKind === 'string' ? s.sunFilterKind : s.sunFilter === true ? 'glasses' : 'none';
  return (
    <div className={compact ? 'mt-1.5 flex flex-wrap items-center gap-1' : 'mt-2'}>
      <span className={compact ? 'mr-1 text-[11px] text-cyan-200/80' : 'mb-0.5 block text-[11px] text-slate-400'}>{t('sandbox.sunFilterTitle')}</span>
      <div className="flex flex-wrap gap-1">
        {SUN_FILTERS.map((k) => (
          <ToggleButton key={k} active={cur === k} onClick={() => send('sunFilter', k)}>
            {t(`sandbox.sunFilterKind.${k}`)}
          </ToggleButton>
        ))}
      </div>
    </div>
  );
}

/** 宇宙天気（ADR 0048）：フレアと CME を打ち出す。到着・磁気嵐・Kp は時刻から決まり、オーロラの Kp になる */
function SpaceWeatherPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const R = CME_RANGES;
  const set = (key: string, v: number) => send('cmeDraft', { [key]: v });
  return (
    <Section id="body.spaceWeather" title={t('sandbox.spaceWeather.title')} defaultOpen={false}>
      <ValueSlider label={t('sandbox.spaceWeather.flare')} range={R.flareFlux} value={s.cmeFlareFlux} step={1e-7} digits={8} log format={(v) => flareClass(Number(v))} onChange={(v) => set('flareFlux', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.speed')} range={R.v0KmS} value={s.cmeV0} step={10} digits={0} format={(v) => `${v} km/s`} onChange={(v) => set('v0KmS', v)} />
      <Advanced>
      <ValueSlider label={t('sandbox.spaceWeather.bs')} range={R.bsNt} value={s.cmeBs} step={1} digits={0} format={(v) => `${v} nT`} onChange={(v) => set('bsNt', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.halfWidth')} range={R.halfWidthDeg} value={s.cmeHalfWidth} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('halfWidthDeg', v)} />
      <ValueSlider label={t('sandbox.spaceWeather.offset')} range={R.offsetDeg} value={s.cmeOffset} step={1} digits={0} format={(v) => `${v}°`} onChange={(v) => set('offsetDeg', v)} />
      </Advanced>
      <div className="mt-1 flex flex-wrap gap-1">
        <ActionButton onClick={() => send('cmeLaunch', 1)}>
          {t('sandbox.spaceWeather.launch')}
        </ActionButton>
        {s.cmeOn === true && (
          <ActionButton onClick={() => send('cmeClear', 1)}>
            {t('sandbox.spaceWeather.clear')}
          </ActionButton>
        )}
        {s.flareOn === true && (
          <ActionButton onClick={() => send('flareStand', 1)}>
            {t('sandbox.flare.stand')}
          </ActionButton>
        )}
      </div>
      <Note>{t('sandbox.spaceWeather.note')}</Note>
      {s.flareOn === true && <Note>{t('sandbox.flare.note')}</Note>}
    </Section>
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
    ['constellationLines', 'ovConstellationLines', false],
    ['orbits', 'ovOrbits', false],
    ['distanceGrid', 'ovDistanceGrid', false],
    ['magneticField', 'ovMagneticField', false],
  ] as const;
  const NAMES = [
    ['compass', 'ovCompass', true],
    ['bodyNames', 'ovBodyNames', false],
    ['constellationNames', 'ovConstellationNames', false],
    ['starNames', 'ovStarNames', false],
    ['dsoNames', 'ovDsoNames', false],
    ['radialVelocity', 'ovRadialVelocity', false],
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
    <Section id="display.overlay" title={t('sandbox.overlay.title')}>
      <div className="grid grid-cols-2 gap-x-2 pt-1">
        <div>
          <div className="mb-0.5 text-[11px] text-slate-400">{t('sandbox.overlay.lines')}</div>
          {boxes(LINES)}
        </div>
        <div>
          <div className="mb-0.5 text-[11px] text-slate-400">{t('sandbox.overlay.names')}</div>
          {boxes(NAMES)}
        </div>
      </div>
    </Section>
  );
}

/** 地上に立つときの既定の天体：地球に似た名前があればそれ、なければ最初の岩石惑星、なければ恒星（ツールバーの視点の切り替えと共通） */
export function defaultStandId(rows: readonly SandboxBodyRow[]): number | undefined {
  const standable = rows.filter((r) => standKind(r) !== null);
  const earth = standable.find((r) => /earth|地球/i.test(r.spec.name ?? ''));
  const rocky = standable.find((r) => standKind(r) === 'rocky');
  return (earth ?? rocky ?? standable[0])?.id;
}

const SITE_PRESETS = [
  { key: 'tokyo', lat: 35.68, lon: 139.77, alt: 50, landscape: 'city' },
  { key: 'maunaKea', lat: 19.82, lon: -155.47, alt: 4205, landscape: 'horizon' },
  { key: 'atacama', lat: -23.02, lon: -67.75, alt: 5000, landscape: 'horizon' },
  { key: 'tromso', lat: 69.65, lon: 18.96, alt: 50, landscape: 'lake' },
  { key: 'greenwich', lat: 51.48, lon: 0.0, alt: 50, landscape: 'city' },
] as const;

function ViewpointPanel({ rows, s, t, send }: { rows: SandboxBodyRow[]; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const standable = rows.filter((r) => standKind(r) !== null);
  const nsStandId = nsStandingBodyId(s, rows);
  const on = num(s.standOn) >= 0 ? num(s.standOn) : nsStandId;
  const here = standable.find((r) => r.id === on);
  const pickDefault = () => defaultStandId(rows);
  const deg = (v: string) => `${v}°`;
  const R = STAND_SITE_RANGES;
  // 緯度・経度のつまみは「遊ぶ」から（観測地を自由に動かすのは主な遊び方。ユーザーの指摘 2026-12-20、ADR 0104 追記 3）。
  // 「見る」は地名・緯度の帯の選択だけ。地名の選択がない天体（地球以外の岩石惑星）では「見る」でも出す
  const play = useLevel('play');
  const showLatLon = play || (here !== undefined && standKind(here) === 'rocky' && s.rockyEarth !== true);
  return (
    <>
      {/* 宇宙／地上の切り替えはツールバー（ADR 0057 §9）。ここはそのときの視点の詳しい設定 */}
      {!here && standable.length > 0 && (
        <div className="mt-2 border-t border-slate-800 pt-2">
          <div className="flex flex-wrap items-center gap-1">
            <Note className="mt-0">{t('ui.view.spaceNote')}</Note>
            <ActionButton
              onClick={() => {
                const id = pickDefault();
                if (id !== undefined) send('standOn', id);
              }}
            >
              {t('ui.view.ground')}
            </ActionButton>
          </div>
        </div>
      )}
      {standable.length === 0 && <Note>{t('sandbox.viewpoint.noStandable')}</Note>}
      {here && (
        <Section id="view.site" title={t('sandbox.viewpoint.locationTitle')} summary={`${CLASS_ICON[here.spec.class]} ${bodyLabel(here.spec, t)}`}>
          <label className="mt-1 block text-[11px] text-slate-400">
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
          {standKind(here) === 'rocky' && s.rockyEarth === true && (
            <PresetSelect
              label={t('sandbox.viewpoint.sitePresets')}
              value={SITE_PRESETS.find((p) => Math.abs(num(s.siteLat) - p.lat) < 0.05 && Math.abs(num(s.siteLon) - p.lon) < 0.05)?.key ?? ''}
              options={SITE_PRESETS.map((p) => ({ value: p.key, label: t(`sandbox.viewpoint.preset.${p.key}`) }))}
              placeholder={t('ui.select.choose')}
              onChange={(key) => {
                const p = SITE_PRESETS.find((x) => x.key === key);
                if (!p) return;
                send('siteLat', p.lat);
                send('siteLon', p.lon);
                send('siteAlt', p.alt);
                send('landscape', p.landscape);
              }}
            />
          )}
          {standKind(here) === 'sun' && (
            <>
              {showLatLon && (
                <>
              <ValueSlider label={t('sandbox.viewpoint.lat')} range={{ min: R.latDeg[0], max: R.latDeg[1], default: DEFAULT_STAND_SITE.latDeg }} value={s.siteLat} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLat', v)} />
              <ValueSlider label={t('sandbox.viewpoint.lon')} range={{ min: R.lonDeg[0], max: R.lonDeg[1], default: DEFAULT_STAND_SITE.lonDeg }} value={s.siteLon} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLon', v)} />
                </>
              )}
              {/* 立つ緯度の帯（ADR 0083）：黒点・プロミネンス・コロナホールの現れ方が変わる */}
              <PresetSelect
                label={t('sandbox.viewpoint.sunZoneSelect')}
                value={SOLAR_ZONE_JUMPS.some((j) => j.key === solarZoneKey(num(s.siteLat))) ? solarZoneKey(num(s.siteLat)) : ''}
                options={SOLAR_ZONE_JUMPS.map((j) => ({ value: j.key, label: t(`sandbox.viewpoint.sunZoneJump.${j.key}`) }))}
                placeholder={t(`sandbox.viewpoint.sunZoneJump.${solarZoneKey(num(s.siteLat))}`)}
                onChange={(key) => {
                  const j = SOLAR_ZONE_JUMPS.find((x) => x.key === key);
                  if (j) send('siteLat', Math.sign(num(s.siteLat) || 1) * j.latDeg);
                }}
              />
              <p className="mt-1 text-[11px] leading-snug text-amber-200">{t(`sandbox.viewpoint.sunZone.${solarZoneKey(num(s.siteLat))}`)}</p>
            </>
          )}
          {standKind(here) === 'rocky' ? (
            <>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <ActionButton onClick={() => send('jumpSite', 'day')}>{t('sandbox.viewpoint.jumpDay')}</ActionButton>
                {s.auroraAvailable === true && (s.rockyEarth === true || num(s.standMagField) > 0) && (
                  <ActionButton onClick={() => send('jumpSite', 'aurora')}>{t('sandbox.viewpoint.jumpAurora')}</ActionButton>
                )}
              </div>
              {showLatLon && (
                <>
              <ValueSlider label={t('sandbox.viewpoint.lat')} range={{ min: R.latDeg[0], max: R.latDeg[1], default: DEFAULT_STAND_SITE.latDeg }} value={s.siteLat} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLat', v)} />
              <ValueSlider label={t('sandbox.viewpoint.lon')} range={{ min: R.lonDeg[0], max: R.lonDeg[1], default: DEFAULT_STAND_SITE.lonDeg }} value={s.siteLon} step={0.1} digits={1} format={deg} onChange={(v) => send('siteLon', v)} />
                </>
              )}
              <ValueSlider
                label={t('sandbox.viewpoint.alt')}
                range={{ min: R.altitudeM[0], max: R.altitudeM[1], default: DEFAULT_STAND_SITE.altitudeM }}
                value={s.siteAlt}
                step={1}
                digits={0}
                log
                format={(v) => (Number(v) >= 10000 ? t('sandbox.viewpoint.km', { v: Math.round(Number(v) / 100) / 10 }) : t('sandbox.viewpoint.meters', { v }))}
                onChange={(v) => send('siteAlt', v)}
              />
              <Note>{t('sandbox.viewpoint.altLiftHint')}</Note>
              {here.spec.class === 'comet' && <Note>{t('sandbox.viewpoint.nucleusNote')}</Note>}
            </>
          ) : standKind(here) === 'probe' ? (
            <>
              {(() => {
                const earth = rows.find((r) => r.spec.class === 'planet' && /earth|地球/i.test(r.spec.name ?? ''));
                return earth ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <ActionButton onClick={() => send('goto', `body:${earth.id}`)}>{t('sandbox.viewpoint.aimEarth')}</ActionButton>
                  </div>
                ) : null;
              })()}
              <Note>{t('sandbox.viewpoint.probeViewNote')}</Note>
            </>
          ) : standKind(here) === 'neutron_star' ? (
            <>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <ActionButton onClick={() => send('standOn', -1)}>{t('ui.view.space')}</ActionButton>
              </div>
              <Note>{t('sandbox.viewpoint.nsStandingNote')}</Note>
            </>
          ) : (
            <Note>{t('sandbox.standNote')}</Note>
          )}
        </Section>
      )}
      {/* 風景・光害・雲・オーロラ・日食グラス・流星は別の区画（ADR 0088） */}
      {here && standKind(here) === 'rocky' && here.spec.class !== 'comet' && <EnvironmentPanel s={s} t={t} send={send} />}
    </>
  );
}

/** 地上観測時の風景・光害・雲・オーロラ・日食グラス・流星群（1 タブに集約） */
function EnvironmentPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const hasLandscape = s.standKind === 'rocky' && s.rockyRegime !== 'gas' && s.rockyRegime !== 'ice';
  const cloudy = s.rockyRegime === 'temperate' || s.rockyRegime === 'icy';
  const aurora = s.auroraAvailable === true;
  const lp = or(s.lightPollution, 0);
  const magStrength = or(s.standMagField, 0);
  return (
    <Section id="view.env" title={t('sandbox.viewpoint.envTitle')}>
      {hasLandscape && (
        <>
          <div className="pt-1 text-[11px] text-slate-400">{t('sandbox.landscape.title')}</div>
          <div className="mt-0.5 mb-1 flex flex-wrap gap-1">
            {LANDSCAPES.map((l) => (
              <ToggleButton key={l} active={(s.siteLandscape ?? 'horizon') === l} onClick={() => send('landscape', l)}>
                {t(`sandbox.landscape.${l}`)}
              </ToggleButton>
            ))}
          </div>
          <Note>{t(`sandbox.landscape.note.${typeof s.siteLandscape === 'string' ? s.siteLandscape : 'horizon'}`)}</Note>
          <ValueSlider
            label={t('sandbox.skyLook.lightPollution')}
            range={{ min: 0, max: 1, default: 0 }}
            value={lp}
            step={0.01}
            digits={2}
            format={(v) => v}
            onChange={(v) => send('lightPollution', v)}
          />
        </>
      )}
      {cloudy && (
        <ValueSlider
          label={t('sandbox.cloudAmount')}
          range={{ min: 0, max: 1, default: CLOUD_AMOUNT_DEFAULT }}
          value={typeof s.cloudAmount === 'number' ? s.cloudAmount : CLOUD_AMOUNT_DEFAULT}
          step={0.01}
          digits={2}
          format={(v) => v}
          onChange={(v) => send('cloudAmount', v)}
        />
      )}
      {aurora && (
        <div className="mt-1">
          {s.rockyEarth === true ? (
            <>
              <div className="flex flex-wrap gap-1">
                <Checkbox checked={num(s.auroraKp) >= 0} onChange={() => send('auroraKp', num(s.auroraKp) >= 0 ? -1 : KP_RANGE.default)} label={t('sandbox.aurora.on')} />
                {num(s.auroraKp) >= 0 && <ActionButton onClick={() => send('jumpSite', 'aurora')}>{t('sandbox.viewpoint.jumpAurora')}</ActionButton>}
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
            </>
          ) : (
            <>
              <ValueSlider
                label={t('sandbox.params.magField')}
                range={{ min: 0, max: 10, default: 3 }}
                value={magStrength}
                step={0.1}
                digits={1}
                format={(v) => (Number(v) === 0 ? t('sandbox.params.magNone') : v)}
                onChange={(v) => {
                  const id = num(s.standOn);
                  if (Number.isFinite(id) && id >= 0) send('update', { id, magField: v });
                }}
              />
              {magStrength > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  <ActionButton onClick={() => send('jumpSite', 'aurora')}>{t('sandbox.viewpoint.jumpAurora')}</ActionButton>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <SunFilterChooser s={s} t={t} send={send} />
      <Note>{t(s.sunFilterKind === 'ha' ? 'sandbox.sunFilterHaNote' : 'sandbox.sunFilterNote')}</Note>
      <MeteorPanel s={s} t={t} send={send} />
    </Section>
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
              <ShaderTreeDots row={r} t={t} />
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

/** 左のエクスプローラー（ADR 0055 追記 3）：天体の一覧の木（8 天体超で検索欄を出す） */
/**
 * 左のメニューの「このシーン」（ADR 0088、電磁界シミュレータのシーンの説明と【見どころ】に合わせる）：
 * 最後に開いたプリセットの題・説明と、見てほしいところの箇条書き。天体を動かした後も出し、「変えています」と添える
 */
export function SceneGuide({ s, t }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn }) {
  const raw = typeof s.guidePreset === 'string' ? s.guidePreset : '';
  const id = (SANDBOX_PRESET_IDS as readonly string[]).includes(raw) ? (raw as SandboxPresetId) : null;
  if (!id) {
    return (
      <Section id="explorer.guide" title={t('sandbox.guide.title')}>
        <p className="pt-1 text-[11px] leading-relaxed text-slate-300">{t('sandbox.guide.custom')}</p>
      </Section>
    );
  }
  const edited = s.preset !== id;
  const look = t(`sandbox.presets.${id}.look`)
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x !== '');
  return (
    <Section id="explorer.guide" title={t('sandbox.guide.title')}>
      <p className="pt-1 text-xs font-semibold leading-snug text-slate-100">{t(`sandbox.presets.${id}.title`)}</p>
      {edited && <p className="mt-0.5 text-[10px] text-amber-300/90">{t('sandbox.guide.edited')}</p>}
      <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{t(`sandbox.presets.${id}.desc`)}</p>
      {look.length > 0 && (
        <>
          <div className="mt-2 text-[11px] font-semibold text-amber-200">{t('sandbox.guide.look')}</div>
          <ul className="mt-0.5 list-disc space-y-1 pl-4 text-[11px] leading-snug text-slate-200 marker:text-amber-300/80">
            {look.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

export function SandboxExplorer({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const selected = num(s.selectedId);
  const focus = num(s.focusId);
  const [query, setQuery] = useState('');
  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? rows.filter((r) => bodyLabel(r.spec, t).toLowerCase().includes(trimmed))
    : null;
  const note = (key: string) => <Note className="mt-2">{t(key)}</Note>;
  return (
    <>
      <SceneGuide s={s} t={t} />
      <Section id="explorer.bodies" title={t('sandbox.guide.bodies')} summary={String(rows.length)}>
      <div className="pt-1">
      {rows.length > 8 && (
        <div className="mb-1.5 flex items-center gap-1">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sandbox.tree.filterPlaceholder')}
            aria-label={t('sandbox.tree.filterPlaceholder')}
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('ui.gallery.close')}
              className="h-6 w-6 shrink-0 rounded border border-slate-700 text-xs text-slate-400 hover:text-slate-100"
            >
              ×
            </button>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        note('sandbox.emptyHint')
      ) : filtered ? (
        filtered.length === 0 ? (
          <p className="text-[11px] text-slate-400">{t('bhShowcase.menu.notFound')}</p>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((r) => (
              <li key={r.id} className="flex items-center">
                <input
                  type="checkbox"
                  className="mr-1.5 h-3 w-3 shrink-0 accent-cyan-500"
                  checked={!r.hidden}
                  aria-label={t('sandbox.tree.show', { name: bodyLabel(r.spec, t) })}
                  onChange={() => send('hide', { ids: String(r.id), on: r.hidden ? 1 : 0 })}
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
                    <ShaderTreeDots row={r} t={t} />
                    {r.id === focus && <span className="text-cyan-300"> ◎</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <BodyTree rows={rows} selected={selected} focus={focus} t={t} send={send} />
      )}
      {note('ui.help.explorerNote')}
      </div>
      </Section>
    </>
  );
}

/**
 * 選んだ天体の種類に合う設定（ADR 0055 追記 4、ユーザーの指摘 2026-12-12「太陽の設定なら太陽をクリックしたときに」）：
 * 恒星 → 黒点・コロナ・内部、太陽（地球と太陽のある場面）→ 宇宙天気、近くで見ている岩石惑星 → 雲の量、地球 → オーロラ。
 * 黒点などの入り切りは場面の表示の設定（恒星すべてに効く）だが、置き場所は恒星の欄
 */
function BodySettings({ row, s, t, send }: { row: SandboxBodyRow; s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const note = (key: string) => <Note>{t(key)}</Note>;
  const isStar = row.spec.class === 'star';
  const isSunLikeMs = row.spec.class === 'star' && row.spec.initialMass === 1 && row.phase === 'ms';
  // 雲・オーロラの状態は近くで見ている岩石惑星（closeId）のもの
  // 立っている天体の雲・オーロラは「観測」タブの環境にあるので、ここには重ねて出さない（ADR 0088）
  const close = num(s.closeId) === row.id && num(s.standOn) !== row.id;
  const cloudy = close && (s.rockyRegime === 'temperate' || s.rockyRegime === 'icy');
  const aurora = close && s.rockyEarth === true;
  if (!isStar && !cloudy && !aurora) return null;
  return (
    <Section id="body.look" title={t('sandbox.section.look')}>
      {isStar && (
        <>
          <div className="flex flex-wrap gap-1">
            <Checkbox checked={s.spots !== false} onChange={() => send('spots', s.spots === false)} label={t('sandbox.spots')} />
            <Checkbox checked={s.corona !== false} onChange={() => send('corona', s.corona === false)} label={t('sandbox.corona')} />
            {isSunLikeMs && (
              <Checkbox checked={s.starInterior === true} onChange={() => send('starInterior', s.starInterior !== true)} label={t('sandbox.starInterior')} />
            )}
          </div>
          {isSunLikeMs && s.starInterior === true && (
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
          {isSunLikeMs && note('sandbox.sunNote')}
        </>
      )}
      {cloudy && (
        <>
          <ValueSlider
            label={t('sandbox.cloudAmount')}
            range={{ min: 0, max: 1, default: CLOUD_AMOUNT_DEFAULT }}
            value={typeof s.cloudAmount === 'number' ? s.cloudAmount : CLOUD_AMOUNT_DEFAULT}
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
    </Section>
  );
}

/**
 * 選んだ天体の「軌道（形と向き）」と「軌道上の位置（真近点角 ν）」を分けて編集する（ADR 0081）
 */
function OrbitEditor({
  row,
  rows,
  s,
  t,
  send,
}: {
  row: SandboxBodyRow;
  rows: readonly SandboxBodyRow[];
  s: Readonly<Record<string, TelemetryValue>>;
  t: TranslateFn;
  send: SendFn;
}) {
  const orb = readSelectedOrbit(s);
  const activeOrb = orb && orb.bodyId === row.id ? orb : null;
  const candidates = rows
    .filter((r) => r.id !== row.id && r.mass > 0)
    .sort((a, b) => b.mass - a.mass || a.id - b.id);
  const parentId = activeOrb?.parentId ?? row.parentId;
  const parent = candidates.find((c) => c.id === parentId) ?? null;

  // e = 0 や i = 0° で不定になる向き（Ω・ω）と対数スライダー範囲を操作中に保持する
  const stickyRef = useRef<{
    key: string;
    omegaDeg: number;
    argpDeg: number;
    aMin: number;
    aMax: number;
  }>({ key: '', omegaDeg: 0, argpDeg: 0, aMin: 1, aMax: 1000 });

  if (candidates.length === 0) return null;

  const minSafeR = parent ? Math.max(1.25 * (parent.radius + row.radius), 1e-6) : 1;
  const bound = activeOrb?.bound === true;
  const rawDist = activeOrb && Number.isFinite(activeOrb.dist) && activeOrb.dist > 0 ? activeOrb.dist : (row.refDist ?? minSafeR * 4);
  const safeBase = defaultSafeOrbit([rawDist, 0, 0], minSafeR * 2);
  const curE = bound && Number.isFinite(activeOrb.e) ? Math.min(ORBIT_MAX_E, Math.max(0, activeOrb.e)) : 0;
  const curA = bound && Number.isFinite(activeOrb.a) && activeOrb.a > 0 ? activeOrb.a : safeBase.a;
  const curInc = bound && Number.isFinite(activeOrb.incDeg) ? Math.max(0, Math.min(180, activeOrb.incDeg)) : 0;
  const curNu = activeOrb?.valid && Number.isFinite(activeOrb.nuDeg) ? activeOrb.nuDeg : 0;

  const pairKey = `${row.id}:${parent?.id ?? -1}`;
  if (stickyRef.current.key !== pairKey) {
    const baseOmega = bound && Number.isFinite(activeOrb.omegaDeg) ? activeOrb.omegaDeg : 0;
    const baseArgp = bound && Number.isFinite(activeOrb.argpDeg) ? activeOrb.argpDeg : 0;
    const initMin = Math.max(minSafeR, 1e-6);
    const initMax = Math.max(curA * 8, initMin * 1000);
    stickyRef.current = { key: pairKey, omegaDeg: baseOmega, argpDeg: baseArgp, aMin: initMin, aMax: initMax };
  } else {
    if (bound && curInc > 0.05 && curInc < 179.95 && Number.isFinite(activeOrb.omegaDeg)) {
      stickyRef.current.omegaDeg = activeOrb.omegaDeg;
    }
    if (bound && curE > 1e-3 && Number.isFinite(activeOrb.argpDeg)) {
      stickyRef.current.argpDeg = activeOrb.argpDeg;
    }
    if (curA > stickyRef.current.aMax) stickyRef.current.aMax = curA * 2;
  }

  const curOmega = stickyRef.current.omegaDeg;
  const curArgp = stickyRef.current.argpDeg;
  const minAForE = minSafeR / Math.max(1 - curE, 0.05);
  const aMin = Math.min(Math.max(stickyRef.current.aMin, minAForE), curA);
  const aMax = Math.max(stickyRef.current.aMax, aMin * 2, curA);

  const applyOrbit = (patch: Partial<OrbitalElements>) => {
    if (!parent) return;
    const nextE = Math.min(ORBIT_MAX_E, Math.max(0, patch.e ?? curE));
    const nextMinA = minSafeR / Math.max(1 - nextE, 0.05);
    const nextA = Math.max(patch.a ?? curA, nextMinA);
    const nextInc = Math.min(180, Math.max(0, patch.incDeg ?? curInc));
    const nextOmega = patch.omegaDeg ?? curOmega;
    const nextArgp = patch.argpDeg ?? curArgp;
    const nextNu = patch.nuDeg ?? curNu;
    stickyRef.current.omegaDeg = nextOmega;
    stickyRef.current.argpDeg = nextArgp;
    if (nextA < stickyRef.current.aMin) stickyRef.current.aMin = nextA;
    if (nextA > stickyRef.current.aMax) stickyRef.current.aMax = nextA * 2;
    send('setOrbit', {
      id: row.id,
      parentId: parent.id,
      a: nextA,
      e: nextE,
      incDeg: nextInc,
      omegaDeg: nextOmega,
      argpDeg: nextArgp,
      nuDeg: nextNu,
    });
  };

  const peri = bound && activeOrb ? activeOrb.periapsis : curA * (1 - curE);
  const apo = bound && activeOrb ? activeOrb.apoapsis : curA * (1 + curE);
  const periodS = bound && activeOrb ? activeOrb.periodS : null;

  return (
    <Section
      id="body.orbit"
      title={t('sandbox.orbit.heading')}
      summary={parent ? (bound ? t('sandbox.section.orbitSummary', { name: bodyLabel(parent.spec, t), e: curE.toFixed(2) }) : t('sandbox.section.unbound')) : undefined}
    >

      <div className="mt-1 text-[11px] font-semibold text-slate-300">{t('sandbox.orbit.shapeHeading')}</div>
      <label className="mt-1 block text-[11px] text-slate-400">
        {t('sandbox.orbit.parent')}
        <select
          aria-label={t('sandbox.orbit.parent')}
          className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          value={parent ? parent.id : -1}
          onChange={(e) => send('orbitParent', { id: row.id, parentId: Number(e.target.value) })}
        >
          <option value={-1}>{t('sandbox.orbit.noParent')}</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {CLASS_ICON[c.spec.class]} {bodyLabel(c.spec, t)}
            </option>
          ))}
        </select>
      </label>

      {parent && (
        <>
          {!bound && (
            <div className="mt-1.5 flex items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-950/30 px-2 py-1">
              <p className="text-[11px] text-amber-200">{t('sandbox.orbit.unbound')}</p>
              <ActionButton onClick={() => applyOrbit({ a: curA, e: 0, incDeg: 0, nuDeg: curNu })}>
                {t('sandbox.orbit.makeCircular')}
              </ActionButton>
            </div>
          )}

          <ValueSlider
            label={t('sandbox.orbit.semiMajorAxis')}
            range={{ min: aMin, max: aMax, default: curA }}
            value={curA}
            step={0.01}
            digits={6}
            log
            format={(v) => formatLength(Number(v), t)}
            onChange={(v) => applyOrbit({ a: v })}
          />

          {/* 離心率・傾斜角・向き・近点と遠点は「調べる」だけ（ADR 0104） */}
          <Advanced>
          <ValueSlider
            label={t('sandbox.orbit.eccentricity')}
            range={{ min: 0, max: ORBIT_MAX_E, default: 0 }}
            value={curE}
            step={0.01}
            digits={2}
            format={(v) => v}
            onChange={(v) => applyOrbit({ e: v })}
          />

          <ValueSlider
            label={t('sandbox.orbit.inclination')}
            range={{ min: 0, max: 180, default: 0 }}
            value={curInc}
            step={0.5}
            digits={1}
            format={(v) => `${v}°`}
            onChange={(v) => applyOrbit({ incDeg: v })}
          />

          <details className="mt-1.5 text-[11px] text-slate-300">
            <summary className="cursor-pointer select-none text-slate-400 hover:text-slate-200">
              {t('sandbox.orbit.orientationSummary')}
            </summary>
            <div className="mt-1">
              <ValueSlider
                label={t('sandbox.orbit.omega')}
                range={{ min: 0, max: 359, default: 0 }}
                value={curOmega}
                step={1}
                digits={0}
                format={(v) => `${v}°`}
                onChange={(v) => applyOrbit({ omegaDeg: v })}
              />
              <ValueSlider
                label={t('sandbox.orbit.argp')}
                range={{ min: 0, max: 359, default: 0 }}
                value={curArgp}
                step={1}
                digits={0}
                format={(v) => `${v}°`}
                onChange={(v) => applyOrbit({ argpDeg: v })}
              />
            </div>
          </details>

          <dl className="kv mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
            <dt className="text-slate-400">{t('sandbox.orbit.periapsis')}</dt>
            <dd className="text-right font-mono-num text-slate-200">{formatLength(peri, t)}</dd>
            <dt className="text-slate-400">{t('sandbox.orbit.apoapsis')}</dt>
            <dd className="text-right font-mono-num text-slate-200">{apo !== null ? formatLength(apo, t) : '—'}</dd>
            <dt className="text-slate-400">{t('sandbox.orbit.period')}</dt>
            <dd className="text-right font-mono-num text-slate-200">
              {periodS !== null && Number.isFinite(periodS) ? formatDuration(periodS, t) : '—'}
            </dd>
          </dl>
          </Advanced>

          <div className="mt-2 border-t border-slate-700/70 pt-1.5">
            <div className="text-[11px] font-semibold text-slate-300">{t('sandbox.orbit.posHeading')}</div>
            <ValueSlider
              label={t('sandbox.orbit.trueAnomaly')}
              range={{ min: 0, max: 359, default: 0 }}
              value={curNu}
              step={1}
              digits={0}
              format={(v) => `${v}°`}
              onChange={(v) => applyOrbit({ nuDeg: v })}
            />
            <div className="mt-1 flex flex-wrap gap-1">
              {[
                [0, 'posPeri'],
                [90, 'pos90'],
                [180, 'posApo'],
                [270, 'pos270'],
              ].map(([deg, key]) => (
                <ToggleButton key={key} active={bound && Math.abs(curNu - Number(deg)) < 1} onClick={() => applyOrbit({ nuDeg: Number(deg) })}>
                  {t(`sandbox.orbit.${key}`)}
                </ToggleButton>
              ))}
            </div>
            <Note>{t('sandbox.orbit.posNote')}</Note>
          </div>
        </>
      )}
    </Section>
  );
}

/**
 * 右のパネルの「天体」タブ（ADR 0055 追記 4）：選んだ天体の中身だけ（インスペクター）。一覧は左のエクスプローラー。
 * 何も選んでいなくて地表・光球に立っていれば、立っている天体
 */
export function SandboxBodiesTab({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const note = (key: string) => <Note>{t(key)}</Note>;
  const rows = readSandboxBodies(s);
  const selected = num(s.selectedId);
  const focus = num(s.focusId);
  const row = rows.find((r) => r.id === selected) ?? rows.find((r) => r.id === num(s.standOn)) ?? rows.find((r) => r.id === num(s.observerBody));
  if (!row) {
    return <Panel title={t('hud.side.tabs.bodies')}>{note('sandbox.selectHint')}</Panel>;
  }
  const cls = row.spec.class;
  const standingHere = num(s.standOn) === row.id;
  // 立つ・降りるの言葉（恒星は光球、ガス惑星は雲の上、岩石惑星は地表、探査機はその目）
  const standKey =
    cls === 'star'
      ? ['sandbox.standOn', 'sandbox.standOff', 'sandbox.standNote']
      : cls === 'planet'
        ? row.spec.mass >= GAS_GIANT_MIN_MASS
          ? ['sandbox.standCloudOn', 'sandbox.standCloudOff', 'sandbox.standCloudNote']
          : ['sandbox.standSurfaceOn', 'sandbox.standSurfaceOff', 'sandbox.standSurfaceNote']
        : cls === 'probe'
          ? ['sandbox.standProbeOn', 'sandbox.standProbeOff', 'sandbox.viewpoint.probeViewNote']
          : null;
  const hasObserver = cls === 'black_hole' || cls === 'neutron_star';
  const duplicate = () => {
    send('copy', row.id);
    send('paste');
  };

  return (
    <Panel title={t('hud.side.tabs.bodies')}>
      {/* 見出しのカード（ADR 0103 追記 3）：天体の絵・名前・主な数値と、いつも使う操作（ADR 0088）。ボタンには何が起きるかを title で添える */}
      <div className="relative overflow-hidden rounded-lg border border-white/10 bg-gradient-to-b from-slate-800/50 to-slate-950/40 p-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
        <BodyCardHeader row={row} s={s} t={t} />
        <div className="my-2 h-px bg-gradient-to-r from-transparent via-cyan-200/20 to-transparent" aria-hidden />
        <NameField key={row.id} row={row} t={t} send={send} />
        <ShaderStatusLine row={row} t={t} />
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span title={t('sandbox.inspector.followHint')}>
            <Checkbox checked={row.id === focus} onChange={() => send('focus', row.id === focus ? -1 : row.id)} label={t('sandbox.inspector.follow')} />
          </span>
          {standKey && (
            <span title={t(standKey[2])}>
              <ToggleButton active={standingHere} onClick={() => send('standOn', standingHere ? -1 : row.id)}>
                {t(standingHere ? standKey[1] : standKey[0])}
              </ToggleButton>
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <ActionButton onClick={duplicate} title={t('sandbox.inspector.duplicateHint')}>
            {t('sandbox.inspector.duplicate')}
          </ActionButton>
          {/* 危ない操作は右端に離す（ADR 0057 §3）。Ctrl+Z で戻せる */}
          <DangerButton onClick={() => send('remove', row.id)} title={t('sandbox.inspector.removeHint')}>
            {t('sandbox.inspector.remove')}
          </DangerButton>
        </div>
      </div>

      {/* 「見る」は見出しのカードだけ、つまみは「遊ぶ」から（ADR 0104） */}
      <Level min="play">
      <div className="mt-2">
        <BodyEditor row={row} stState={s} t={t} send={send} />
        {hasObserver && (
          <Section id="body.observer" title={t('sandbox.observer.title')}>
            <ObserverEditor row={row} s={s} t={t} send={send} />
          </Section>
        )}
        <BodySettings row={row} s={s} t={t} send={send} />
        {cls === 'star' && s.swAvailable === true && <SpaceWeatherPanel s={s} t={t} send={send} />}
        <OrbitEditor row={row} rows={rows} s={s} t={t} send={send} />
        <Advanced>
          {(row.id === num(s.rlofDonor) || row.id === num(s.rlofAccretor)) && <TransferPanel s={s} t={t} send={send} />}
          <Derived row={row} t={t} />
        </Advanced>
        <MoreHint min="study" textKey="ui.detail.more.bodyStudy" />
      </div>
      </Level>
      <MoreHint min="play" textKey="ui.detail.more.body" />
    </Panel>
  );
}

function SceneControlsContent({ s, t, send, onOpenGallery }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn; onOpenGallery?: () => void }) {
  const note = (key: string) => <Note>{t(key)}</Note>;
  const known = typeof s.preset === 'string' && (SANDBOX_PRESET_IDS as readonly string[]).includes(s.preset);
  const cur = known ? (s.preset as SandboxPresetId) : '';
  const isLegacy = cur !== '' && !SANDBOX_PRESET_GROUPS.some((g) => g.ids.includes(cur));
  return (
    <>
      {/* シーンの説明と見どころは左の「このシーン」（ADR 0088）。ここは選び直しと詳しい設定 */}
      {onOpenGallery && (
        <div className="pt-1">
          <ActionButton onClick={onOpenGallery}>{t('ui.scene.choose')}</ActionButton>
        </div>
      )}
      <Advanced>
        <SubHeading>{t('hud.presets')}</SubHeading>
        <select
          aria-label={t('hud.presets')}
          className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          value={cur}
          onChange={(e) => {
            if (e.target.value !== '') send('preset', e.target.value);
          }}
        >
          <option value="" disabled>
            {t('sandbox.presetCustom')}
          </option>
          {isLegacy && (
            <option value={cur}>
              {t(`sandbox.presets.${cur}.title`)}
            </option>
          )}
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
        <div className="mt-3 border-t border-slate-800 pt-1 text-[11px] font-semibold text-slate-300">{t('ui.scene.advanced')}</div>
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
      </Advanced>
    </>
  );
}

/** 右のパネルの「場面」タブ（ADR 0055 追記 4）：プリセット・重力（計算の決まり）・置く面・シーンのファイル */
export function SandboxSceneTab({ tel, t, send, onOpenGallery }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn; onOpenGallery: () => void }) {
  const s = tel.experiment.state ?? {};
  return (
    <Panel title={t('hud.side.tabs.scene')}>
      <SceneControlsContent s={s} t={t} send={send} onOpenGallery={onOpenGallery} />
    </Panel>
  );
}

/** 自動導入（ADR 0056）：目標を選んで向ける。地表・光球に立つときだけ */
/** 導入の目標の表示名：天体は種類の印と名前、星は名前と等級、深宇宙天体は種類の印と名前 */
function gotoItemLabel(key: string, byId: ReadonlyMap<number, SandboxBodyRow>, lang: Language, t: TranslateFn): string {
  const target = parseGotoTarget(key);
  if (!target) return key;
  if (target.kind === 'body') {
    const r = byId.get(target.id);
    return r ? `${CLASS_ICON[r.spec.class]} ${bodyLabel(r.spec, t)}` : key;
  }
  if (target.kind === 'star') {
    const st = GOTO_STARS.find((x) => x.name === target.name);
    return `${starName(target.name, lang)}（${st ? st.mag.toFixed(1) : ''}）`;
  }
  if (target.kind === 'radec') return `🎯 ${gotoFixedName(target, lang)}`;
  return `${DSO_ICON[DSO_TYPE[target.id] ?? 'emission']} ${gotoFixedName(target, lang)}`;
}

const DSO_ICON: Record<DsoType, string> = { galaxy: '🌀', globular: '✺', open: '✨', emission: '☁', reflection: '☁', planetary: '◎', snr: '💥', dark: '◼', asterism: '✨' };

const GOTO_POPULAR_NAMES = [/earth|地球/i, /moon|月/i, /sun|太陽/i, /jupiter|木星/i, /saturn|土星/i, /mars|火星/i, /M42/i, /M31/i, /Sirius|シリウス/i] as const;

export function GotoPanel({
  rows,
  s,
  tel,
  t,
  send,
  compact = false,
  embedded = false,
}: {
  rows: SandboxBodyRow[];
  s: Readonly<Record<string, TelemetryValue>>;
  tel?: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  compact?: boolean;
  /** 望遠鏡の欄の中に入れるとき（見出しの欄を作らない、ADR 0091 追記） */
  embedded?: boolean;
}) {
  const standing = num(s.standOn) >= 0;
  const active = typeof s.gotoTarget === 'string' ? s.gotoTarget : '';
  const [query, setQuery] = useState('');
  const [raDecOpen, setRaDecOpen] = useState(false);
  const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
  // ニュートリノで見るときは地面を素通りするので、地平線の下も選べる（ADR 0089）
  const up = s.observeMode === 'neutrino' || s.observeMode === 'gw' ? null : parseUpKeys(typeof s.gotoUp === 'string' ? s.gotoUp : null);
  const groups = gotoGroups(
    rows.map((r) => ({ id: r.id, cls: r.spec.class, mass: r.mass, parentId: r.parentId })),
    standing ? num(s.standOn) : null,
    up,
    active,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const allEntries = groups.flatMap((g) => g.items.map((key) => ({ key, label: gotoItemLabel(key, byId, lang, t), visible: up === null || up.has(key) })));
  const trimmed = query.trim().toLowerCase();
  const matches = trimmed ? allEntries.filter((e) => e.label.toLowerCase().includes(trimmed)) : [];
  const quickChips = !trimmed
    ? GOTO_POPULAR_NAMES.map((re) => allEntries.find((e) => re.test(e.label))).filter((x): x is NonNullable<typeof x> => !!x).slice(0, 6)
    : [];
  const slewing = active !== '';
  // 宇宙でも使える（ADR 0089。前は地表・光球に立つときだけ、ADR 0057 §9）
  const body = (
        <>
          {compact && <ScopeSubhead>{t('sandbox.telescope.section.target')}</ScopeSubhead>}
          <div className="flex items-center gap-1">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('sandbox.goto.searchPlaceholder')}
              aria-label={t('sandbox.goto.searchPlaceholder')}
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('ui.gallery.close')}
                className="h-6 w-6 shrink-0 rounded border border-slate-700 text-xs text-slate-400 hover:text-slate-100"
              >
                ×
              </button>
            )}
            {slewing && (
              <ActionButton onClick={() => send('goto', 'off')}>
                {t('sandbox.goto.stop')}
              </ActionButton>
            )}
          </div>
          {trimmed ? (
            matches.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-400">{t('bhShowcase.menu.notFound')}</p>
            ) : (
              <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto rounded border border-slate-800 bg-slate-900/60 p-1">
                {matches.slice(0, 30).map((m) => (
                  <li key={m.key}>
                    <button
                      type="button"
                      onClick={() => send('goto', m.key)}
                      className={`w-full rounded px-2 py-0.5 text-left text-xs transition-colors ${
                        active === m.key ? 'bg-cyan-900/60 text-cyan-100' : 'text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {m.label}
                      {!m.visible ? ` ${t('sandbox.goto.belowMark')}` : ''}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <>
              {quickChips.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {quickChips.map((c) => (
                    <ToggleButton key={c.key} active={active === c.key} onClick={() => send('goto', c.key)}>
                      {c.label}
                    </ToggleButton>
                  ))}
                </div>
              )}
              <select
                aria-label={t('sandbox.goto.target')}
                className="mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                value={active}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v) send('goto', v);
                }}
              >
                <option value="" disabled>
                  {t('sandbox.goto.none')}
                </option>
                {/* 分類ごと、地平線の下は外す（ADR 0061） */}
                {groups.map((g) => (
                  <optgroup key={g.key} label={`${t(`sandbox.goto.group.${g.key}`)}（${g.items.length}）`}>
                    {g.items.map((key) => (
                      <option key={key} value={key}>
                        {gotoItemLabel(key, byId, lang, t)}
                        {up !== null && !up.has(key) ? ` ${t('sandbox.goto.belowMark')}` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </>
          )}
          {!compact && typeof s.pointRa === 'number' && (
            <p className="font-mono-num mt-1 text-[11px] leading-snug text-slate-300">
              {typeof s.pointAz === 'number' && (
                <>
                  {t('sandbox.goto.readAltAzShort', { az: num(s.pointAz).toFixed(1), alt: num(s.pointAlt).toFixed(1) })}
                  <br />
                </>
              )}
              {t('sandbox.goto.readRaDec', { ra: formatRa((num(s.pointRa) * Math.PI) / 180), dec: formatDec((num(s.pointDec) * Math.PI) / 180) })}
            </p>
          )}
          {!compact && !embedded && !standing && <Note>{t('sandbox.goto.spaceNote')}</Note>}
          {/* 望遠鏡をのぞいている間は左下の浮いたパネル（向きのタブ）で合わせる（ADR 0091） */}
          {!compact && s.scopeOn !== true && typeof s.pointRa === 'number' && typeof s.pointDec === 'number' && (
            <SubDisclosure title={t('sandbox.telescope.raDecToggle')} open={raDecOpen} onToggle={() => setRaDecOpen((o) => !o)}>
              <RaDecControls s={s} tel={tel} t={t} send={send} borderless />
            </SubDisclosure>
          )}
          {!compact && up !== null && <Note>{t('sandbox.goto.horizonNote')}</Note>}
          {!compact && !embedded && <Note>{t('sandbox.goto.note')}</Note>}
        </>
  );
  return compact || embedded ? (
    body
  ) : (
    <Section id="view.goto" title={t('sandbox.goto.title')}>
      <div className="pt-1">{body}</div>
    </Section>
  );
}

/** 右のパネルの「観測・環境 / シーン・視点」統合タブ：地上時は場所・風景・光害・雲・オーロラ・自動導入・望遠鏡を 1 タブに集約 */
export function SandboxViewTab({
  tel,
  t,
  send,
  onOpenGallery,
  skyPick = false,
  onToggleSkyPick,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  onOpenGallery?: () => void;
  skyPick?: boolean;
  onToggleSkyPick?: () => void;
}) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const standing = num(s.standOn) >= 0;
  return (
    <Panel title={t(standing ? 'hud.side.tabs.observe' : 'hud.side.tabs.sceneView')}>
      {!standing && (
        <Section
          id="view.scene"
          title={t('ui.scene.current')}
          summary={typeof s.preset === 'string' && (SANDBOX_PRESET_IDS as readonly string[]).includes(s.preset) ? t(`sandbox.presets.${s.preset}.title`) : t('sandbox.presetCustom')}
        >
          <SceneControlsContent s={s} t={t} send={send} onOpenGallery={onOpenGallery} />
        </Section>
      )}
      <ViewpointPanel rows={rows} s={s} t={t} send={send} />
      <TelescopePanel rows={rows} tel={tel} s={s} t={t} send={send} skyPick={skyPick} onToggleSkyPick={onToggleSkyPick} />
    </Panel>
  );
}

/** 星空の見え方の調整（skyTune.ts、ユーザーの要望 2026-12-12）：肉眼／写真のような の切り替えと、4 つのつまみ */
const or = (v: TelemetryValue | undefined, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * 空と地上の見え方（ADR 0062・0066・0067）：表示モード（肉眼リアル・星景写真・観測ガイド）と、
 * 星空の調整・地上と大気の調整のスライダー。スライダー 1 本がシェーダーの値 1 つに対応する（nightLook.ts の表）
 */
function SkyLookPanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const D = SKY_LOOK_DEFAULT;
  const cur: SkyLook = {
    starMag: or(s.lookStarMag, D.starMag),
    starGlow: or(s.lookStarGlow, D.starGlow),
    spikes: or(s.lookSpikes, D.spikes),
    mwStrength: or(s.lookMwStrength, D.mwStrength),
    mwLift: or(s.lookMwLift, D.mwLift),
    mwSaturation: or(s.lookMwSaturation, D.mwSaturation),
    mwWarmth: or(s.lookMwWarmth, D.mwWarmth),
    nebulaGlow: or(s.lookNebulaGlow, D.nebulaGlow),
    skyBlue: or(s.lookSkyBlue, D.skyBlue),
    mountains: or(s.lookMountains, D.mountains),
    groundLight: or(s.lookGroundLight, D.groundLight),
    water: or(s.lookWater, D.water),
    fog: or(s.lookFog, D.fog),
  };
  const mode = skyLookModeOf(cur);
  const R = SKY_LOOK_RANGES;
  const slider = (k: keyof SkyLook, format: (v: string) => string = (v) => `×${v}`, step = 0.05) => (
    <ValueSlider
      key={k}
      label={t(`sandbox.skyLook.${k}`)}
      range={{ min: R[k][0], max: R[k][1], default: D[k] }}
      value={cur[k]}
      step={step}
      digits={k === 'starMag' ? 1 : 2}
      format={format}
      onChange={(v) => send('skyLook', { [k]: v })}
    />
  );
  const standing = num(s.standOn) >= 0;
  return (
    <Section id="display.sky" title={t('sandbox.skyLook.title')} summary={mode ? t(`sandbox.skyLook.mode.${mode}`) : undefined}>
      <div className="flex flex-wrap gap-1 pt-1">
        {SKY_LOOK_MODES.map((m) => (
          <ToggleButton key={m} active={mode === m} onClick={() => send('skyLook', m)}>
            {t(`sandbox.skyLook.mode.${m}`)}
          </ToggleButton>
        ))}
      </div>
      <Note>{t(mode ? `sandbox.skyLook.modeNote.${mode}` : 'sandbox.skyLook.modeNote.custom')}</Note>
      <details className="mt-2 rounded border border-slate-800/80 bg-slate-900/40 px-2 py-1">
        <summary className="cursor-pointer select-none py-0.5 text-[11px] font-medium text-slate-300">
          {t('sandbox.skyLook.fineTune')}
        </summary>
        <div className="pb-1 pt-1">
          <SubHeading>{t('sandbox.skyLook.starsTitle')}</SubHeading>
          {slider('starMag', (v) => t('sandbox.skyTune.magUnit', { v: Number(v) > 0 ? `+${v}` : v }), 0.1)}
          {slider('starGlow')}
          {slider('spikes')}
          {slider('mwStrength')}
          {slider('mwLift')}
          {slider('mwSaturation')}
          {slider('mwWarmth')}
          {slider('nebulaGlow')}
          {standing && (
            <>
              <SubHeading>{t('sandbox.skyLook.groundTitle')}</SubHeading>
              {slider('skyBlue')}
              {slider('mountains')}
              {slider('groundLight')}
              {slider('water')}
              {slider('fog')}
            </>
          )}
          <Note>{t('sandbox.skyLook.note')}</Note>
        </div>
      </details>
    </Section>
  );
}

/** 右のパネルの「表示」タブ（サンドボックスの分）：重ね描き・見やすく・波長（トーンマップは ⚙ 設定へ、ADR 0057 §7） */
export function SandboxDisplayTab({
  tel,
  t,
  send,
  pocketWatch,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  pocketWatch?: { open: boolean; toggle: () => void };
}) {
  const s = tel.experiment.state ?? {};
  const note = (key: string) => <Note>{t(key)}</Note>;

  return (
    <Panel title={t('experiments.sandbox.displayTitle')}>
      <OverlayPanel s={s} t={t} send={send} />
      {/* 「見る」は重ね描きと観測方法だけ（ADR 0104） */}
      <Level min="play">
      <SkyLookPanel s={s} t={t} send={send} />
      <Section id="display.aids" title={t('sandbox.section.aids')}>
      {pocketWatch && (
        <Checkbox checked={pocketWatch.open} onChange={pocketWatch.toggle} label={t('sandbox.displayPocketWatch')} />
      )}
      <Checkbox checked={s.exaggerate === true} onChange={() => send('exaggerate', s.exaggerate !== true)} label={t('sandbox.exaggerate')} />
      {note('sandbox.exaggerateNote')}
      <Checkbox checked={s.spacetimeSheet === true} onChange={() => send('spacetimeSheet', s.spacetimeSheet !== true)} label={t('sandbox.displaySpacetime')} />
      {s.spacetimeSheet === true && (
        <div className="mb-1.5 ml-4 rounded border border-slate-800/80 bg-slate-900/40 px-2 py-1.5">
          <Advanced>
            <Checkbox checked={s.spacetimeRays !== false} onChange={() => send('spacetimeRays', s.spacetimeRays === false)} label={t('sandbox.displaySpacetimeRays')} />
          </Advanced>
          <div className="mt-1.5">
            <div className="h-1.5 w-full rounded bg-gradient-to-r from-sky-400 via-teal-400 via-60% to-rose-500" />
            <div className="mt-0.5 flex justify-between text-[10px] text-slate-400">
              <span>{t('sandbox.spacetimeLegendFast')}</span>
              <span>{t('sandbox.spacetimeLegendSlow')}</span>
            </div>
          </div>
          <Note className="mt-1">
            {t(s.spacetimeMode === 'exact_flamm' ? 'sandbox.spacetimeModeFlamm' : 'sandbox.spacetimeModeMulti')}
          </Note>
        </div>
      )}
      {/* 波長・トーンマップ・格子（シーンの display、ADR 0021 §7） */}
      <Advanced>
        <Checkbox checked={s.grid === true} onChange={() => send('grid', s.grid !== true)} label={t('sandbox.gridExact')} />
        {note('sandbox.gridExactNote')}
      </Advanced>
      {/* 大きさの物差し（ADR 0108）：天体や模様の横に、同じ距離に置いた地球・月・富士山などを並べる */}
      <Checkbox checked={s.sizeRuler === true} onChange={() => send('sizeRuler', s.sizeRuler !== true)} label={t('sandbox.ruler.toggle')} />
      {s.sizeRuler === true && (
        <div className="mb-1.5 ml-4 space-y-1">
          <label className="block text-[11px] text-slate-400">
            {t('sandbox.ruler.refLabel')}
            <select
              className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              value={typeof s.sizeRulerRef === 'string' ? s.sizeRulerRef : 'auto'}
              onChange={(e) => send('sizeRulerRef', e.target.value)}
            >
              <option value="auto">{t('sandbox.ruler.auto')}</option>
              {RULER_REF_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(`sandbox.ruler.name.${id}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] text-slate-400">
            {t('sandbox.ruler.atLabel')}
            <select
              className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              value={s.sizeRulerAt === 'feature' ? 'feature' : 'body'}
              onChange={(e) => send('sizeRulerAt', e.target.value)}
            >
              <option value="body">{t('sandbox.ruler.atBody')}</option>
              <option value="feature">{t('sandbox.ruler.atFeature')}</option>
            </select>
          </label>
          {s.sizeRulerMoved === true && (
            <ActionButton onClick={() => send('sizeRulerReset', true)}>{t('sandbox.ruler.reset')}</ActionButton>
          )}
          {note('sandbox.ruler.note')}
        </div>
      )}
      </Section>
      </Level>
      <MoreHint min="play" textKey="ui.detail.more.display" />
      <ObservePanel s={s} t={t} send={send} />
    </Panel>
  );
}

/** ν の流束などの数を短く（有効数字 2 桁の指数表記） */
function formatNuNumber(x: number): string {
  if (!(x > 0)) return '0';
  const e = Math.floor(Math.log10(x));
  if (e >= -2 && e <= 3) return x.toPrecision(2);
  const m = x / 10 ** e;
  return `${m.toFixed(1)}×10${String(e).replace(/-/g, '⁻').replace(/\d/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])}`;
}

/**
 * 観測方法（ADR 0089）：光かニュートリノか。ニュートリノのときはゲイン・検出器のぼけ・ここでの流束といちばん強い源
 */
/** 観測方法（ADR 0089・0090） */
const OBSERVE_MODES = ['light', 'neutrino', 'gw', 'radio', 'xray', 'gamma'] as const;
const num0 = (v: TelemetryValue | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function ObservePanel({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const mode = typeof s.observeMode === 'string' && (OBSERVE_MODES as readonly string[]).includes(s.observeMode) ? (s.observeMode as (typeof OBSERVE_MODES)[number]) : 'light';
  const gain = num0(s.nuGain);
  const flux = num0(s.nuFlux);
  const rel = num0(s.nuFluxRel);
  const top = typeof s.nuTop === 'string' ? s.nuTop : '';
  const share = num0(s.nuTopShare);
  // 観測波長（計算で描く光）と、全天図・光以外を 1 つの欄に（ユーザーの指摘 2026-12-19：2 つの欄は紛らわしい）。押せるのはいつも 1 つ
  const band = typeof s.band === 'string' ? s.band : 'visible';
  const summary = mode === 'light' ? t(`bhShowcase.bands.${band}`) : t(`sandbox.observe.${mode}`);
  // ドロップダウン 1 つ（グループ見出し付き、ユーザーの要望 2026-12-19）。値は band:<波長> か mode:<観測方法>
  const value = mode === 'light' ? `band:${band}` : `mode:${mode}`;
  const choose = (v: string) => {
    const [kind, key] = v.split(':');
    if (kind === 'band') {
      if (mode !== 'light') send('observeMode', 'light');
      send('band', key);
    } else send('observeMode', key);
  };
  return (
    <Section id="display.observe" title={t('sandbox.observe.title')} summary={summary}>
      <select
        aria-label={t('sandbox.observe.title')}
        value={value}
        onChange={(e) => choose(e.target.value)}
        className="mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
      >
        <optgroup label={t('sandbox.observe.rowLight')}>
          {BANDS.map((b) => (
            <option key={b} value={`band:${b}`}>
              {t(`bhShowcase.bands.${b}`)}
            </option>
          ))}
        </optgroup>
        <optgroup label={t('sandbox.observe.rowMaps')}>
          {(['radio', 'xray', 'gamma'] as const).map((m) => (
            <option key={m} value={`mode:${m}`}>
              {t(`sandbox.observe.${m}`)}
            </option>
          ))}
        </optgroup>
        <optgroup label={t('sandbox.observe.rowOther')}>
          {(['neutrino', 'gw'] as const).map((m) => (
            <option key={m} value={`mode:${m}`}>
              {t(`sandbox.observe.${m}`)}
            </option>
          ))}
        </optgroup>
      </select>
      {mode === 'neutrino' && (
        <>
          <Note>{t('sandbox.observe.note')}</Note>
          <Advanced>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-300">{t('sandbox.observe.gain')}</span>
            <span className="font-mono-num text-lime-200">{t('sandbox.observe.gainValue', { v: gain.toFixed(0) })}</span>
          </div>
          <input
            type="range"
            min={0}
            max={NU_GAIN_MAX}
            step={1}
            value={gain}
            aria-label={t('sandbox.observe.gain')}
            onChange={(e) => send('nuGain', Number(e.target.value))}
            className="mt-1 w-full accent-lime-400"
          />
          <Note>{t('sandbox.observe.gainNote')}</Note>
          <Checkbox checked={s.nuDetector === true} onChange={() => send('nuDetector', s.nuDetector !== true)} label={t('sandbox.observe.detector')} />
          </Advanced>
          <dl className="kv mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
            <dt className="text-slate-400">{t('sandbox.observe.flux')}</dt>
            <dd className="font-mono-num text-right text-slate-200">{t('sandbox.observe.fluxValue', { v: formatNuNumber(flux), r: formatNuNumber(rel) })}</dd>
            {top !== '' && (
              <>
                <dt className="text-slate-400">{t('sandbox.observe.top')}</dt>
                <dd className="text-right text-slate-200">{t('sandbox.observe.topValue', { name: top, p: (share * 100).toFixed(share > 0.999 ? 2 : 0) })}</dd>
              </>
            )}
          </dl>
          <Note>{t('sandbox.observe.supernovaNote')}</Note>
        </>
      )}
      {mode === 'gw' && <GwObserve s={s} t={t} send={send} />}
      {(mode === 'radio' || mode === 'xray' || mode === 'gamma') && (
        <>
          <Note>{t(`sandbox.observe.${mode}Note`)}</Note>
          {s.mapReady !== true && <Note>{t('sandbox.observe.mapLoading')}</Note>}
          <Advanced>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-300">{t('sandbox.observe.mapGain')}</span>
            <span className="font-mono-num text-lime-200">{t('sandbox.observe.gainValue', { v: num0(s.mapGain).toFixed(1) })}</span>
          </div>
          <input
            type="range"
            min={-1}
            max={3}
            step={0.1}
            value={num0(s.mapGain)}
            aria-label={t('sandbox.observe.mapGain')}
            onChange={(e) => send('mapGain', Number(e.target.value))}
            className="mt-1 w-full accent-lime-400"
          />
          </Advanced>
          <Note>{t(`sandbox.observe.${mode}Credit`)}</Note>
        </>
      )}
    </Section>
  );
}

/** 重力波で見る（ADR 0090）：ゲイン・検出器網のぼけ・いちばん強い組の振幅と周波数・帯域・近接場 */
function GwObserve({ s, t, send }: { s: Readonly<Record<string, TelemetryValue>>; t: TranslateFn; send: SendFn }) {
  const gain = num0(s.gwGain);
  const h = num0(s.gwH);
  const f = num0(s.gwF);
  const top = typeof s.gwTop === 'string' ? s.gwTop : '';
  const band = typeof s.gwBand === 'string' ? s.gwBand : 'none';
  return (
    <>
      <Note>{t('sandbox.observe.gwNote')}</Note>
      <Advanced>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-300">{t('sandbox.observe.gain')}</span>
        <span className="font-mono-num text-lime-200">{t('sandbox.observe.gainValue', { v: gain.toFixed(0) })}</span>
      </div>
      <input
        type="range"
        min={0}
        max={NU_GAIN_MAX}
        step={1}
        value={gain}
        aria-label={t('sandbox.observe.gain')}
        onChange={(e) => send('gwGain', Number(e.target.value))}
        className="mt-1 w-full accent-lime-400"
      />
      <Note>{t('sandbox.observe.gwGainNote')}</Note>
      <Checkbox checked={s.gwDetector === true} onChange={() => send('gwDetector', s.gwDetector !== true)} label={t('sandbox.observe.gwDetector')} />
      </Advanced>
      {top !== '' ? (
        <dl className="kv mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
          <dt className="text-slate-400">{t('sandbox.observe.gwTop')}</dt>
          <dd className="text-right text-slate-200">{top}</dd>
          <dt className="text-slate-400">{t('sandbox.observe.gwH')}</dt>
          <dd className="font-mono-num text-right text-slate-200">{formatNuNumber(h)}</dd>
          <dt className="text-slate-400">{t('sandbox.observe.gwF')}</dt>
          <dd className="font-mono-num text-right text-slate-200">{formatNuNumber(f)} Hz</dd>
          <dt className="text-slate-400">{t('sandbox.observe.gwBand')}</dt>
          <dd className="text-right text-slate-200">{t(`sandbox.observe.gwBands.${band}`)}</dd>
        </dl>
      ) : (
        <Note>{t('sandbox.observe.gwNone')}</Note>
      )}
      {s.gwNear === true && <Note>{t('sandbox.observe.gwNear')}</Note>}
    </>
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
      <Note>{t('sandbox.table.note')}</Note>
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
    nsMerger?: { remnantClass: 'black_hole' | 'neutron_star'; regime: 'heavy_ns' | 'delayed_bh' | 'prompt_bh'; massSolar: number; spin: number; uncertain: boolean };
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
      {ev.nsMerger && (
        <div className="mt-0.5 text-sky-200">
          {t(`sandbox.eventNsMerger.${ev.nsMerger.regime}`, {
            m: ev.nsMerger.massSolar.toFixed(2),
            chi: ev.nsMerger.spin.toFixed(2),
          })}
        </div>
      )}
    </div>
  );
}

const EVO_EVENT_STYLE: Record<TransitionEventId, string> = {
  steady_ms: 'border-cyan-400/60 bg-slate-950/85 text-cyan-100',
  shell_ignition: 'border-amber-400/70 bg-amber-950/80 text-amber-100',
  rgb_expansion: 'border-orange-400/70 bg-orange-950/80 text-orange-100',
  helium_flash: 'border-yellow-300/80 bg-yellow-950/85 text-yellow-100',
  core_helium: 'border-sky-400/70 bg-sky-950/80 text-sky-100',
  agb_thermal_pulses: 'border-rose-400/75 bg-rose-950/80 text-rose-100',
  nebula_ionization: 'border-emerald-400/75 bg-emerald-950/80 text-emerald-100',
  white_dwarf_cooling: 'border-sky-400/70 bg-sky-950/80 text-sky-100',
  rsg_shell_burning: 'border-red-400/75 bg-red-950/80 text-red-100',
  supernova_ns: 'border-fuchsia-400/80 bg-fuchsia-950/85 text-fuchsia-100',
  core_collapse_bh: 'border-purple-400/85 bg-purple-950/85 text-purple-100',
};

export function SandboxBanners({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const rows = readSandboxBodies(s);
  const name = (id: number) => {
    const r = rows.find((x) => x.id === id);
    return r ? bodyLabel(r.spec, t) : '?';
  };
  const evoId = num(s.evoBodyId);
  const evoEvent = (typeof s.evoEvent === 'string' && s.evoEvent in EVO_EVENT_STYLE ? s.evoEvent : 'steady_ms') as TransitionEventId;
  const evoPlaying = s.evoPlaying === true;
  const evoSpeed = num(s.evoSpeed) > 0 ? num(s.evoSpeed) : 1;
  const evoRate = num(s.evoRateYrPerSec);
  const evoAge = num(s.evoAgeYr);
  const lang = t('meta.lang') === 'en' ? 'en' : 'ja';
  const ageText =
    Number.isFinite(evoAge) && evoAge >= 0
      ? t('sandbox.units.myr', { v: (evoAge / 1e6).toFixed(2) })
      : '—';
  const nsId = nsStandingBodyId(s, rows);
  const nsRow = nsId >= 0 ? rows.find((r) => r.id === nsId) : undefined;
  const nsSpec = nsRow?.spec.class === 'neutron_star' ? nsRow.spec : null;
  const nsRsKm = nsSpec ? schwarzschildRadius(nsSpec.mass) / KM : 0;
  const nsROverRs = nsSpec && nsRsKm > 0 ? nsSpec.radiusKm / nsRsKm : Number.NaN;
  const nsElevRad = Number.isFinite(nsROverRs) && nsROverRs > 1 ? surfaceApparentHorizonElevationRad(nsROverRs, nsROverRs * 1.001) : Number.NaN;
  const nsElevDeg = Number.isFinite(nsElevRad) ? (nsElevRad * 180) / Math.PI : 0;
  const nsMinKm = nsSpec ? neutronStarMinRadiusKm(nsSpec.mass) : BODY_RANGES.neutron_star.radiusKm.min;
  const nsMaxKm = BODY_RANGES.neutron_star.radiusKm.max;
  const nsPresets: readonly [string, number][] = [
    ['normal', 2.5],
    ['photonSphere', 1.5],
    ['bowl', 1.2],
    ['extreme', 1.06],
  ];
  return (
    <>
      {nsSpec && (
        <div
          role="status"
          className="pointer-events-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 rounded border border-fuchsia-400/75 bg-slate-950/85 px-3 py-1.5 text-xs text-slate-100 shadow-lg backdrop-blur-sm"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-fuchsia-200">{t('sandbox.nsSurfaceBanner.label')}</span>
              <span className="font-mono-num rounded bg-black/40 px-1.5 py-0.5 text-[11px]">
                {t('sandbox.params.nsCompactnessRow', { v: formatNumber(nsROverRs) })}
              </span>
              <span className={`text-[11px] font-medium ${nsROverRs < 1.5 ? 'text-amber-200' : 'text-cyan-200'}`}>
                {nsROverRs < 1.5
                  ? t('sandbox.nsSurfaceBanner.bowl', { deg: Math.abs(nsElevDeg).toFixed(1) })
                  : t('sandbox.nsSurfaceBanner.flat', { deg: nsElevDeg.toFixed(1) })}
              </span>
            </div>
            {/* 半径の 4 択（星そのものを変える）と、表示の入り切り（経緯線）を段で分ける */}
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[11px] text-slate-400">{t('sandbox.nsSurfaceBanner.radiusLabel')}</span>
              {nsPresets.map(([key, targetRs]) => {
                const targetKm = Math.min(nsMaxKm, Math.max(nsMinKm, Number((targetRs * nsRsKm).toFixed(2))));
                const active = Math.abs(nsROverRs - targetRs) < 0.03;
                return (
                  <ToggleButton
                    key={key}
                    active={active}
                    onClick={() => send('update', { id: nsId, radiusKm: targetKm })}
                  >
                    {t(`sandbox.params.nsPresets.${key}`)}
                  </ToggleButton>
                );
              })}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/70 pt-1">
              <Checkbox
                checked={s.grid === true}
                onChange={() => send('grid', s.grid !== true)}
                label={t('sandbox.nsSurfaceBanner.gridToggle')}
              />
              <ActionButton onClick={() => send('standOn', -1)}>
                {t('sandbox.nsSurfaceBanner.exit')}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
      {evoId >= 0 && (
        <div
          role="status"
          className={`pointer-events-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 rounded border px-3 py-1.5 text-xs shadow-lg backdrop-blur-sm ${EVO_EVENT_STYLE[evoEvent]}`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{name(evoId)}</span>
              <span className="rounded bg-black/30 px-1.5 py-0.5 text-[11px] font-semibold">
                {t(`sandbox.evolution.events.${evoEvent}.title`)}
              </span>
              <span className="font-mono-num text-[11px] opacity-90">
                {t('sandbox.evolution.timeScale')}: {formatEvolutionRate(evoRate, lang)} · {ageText}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug opacity-90">
              {t(`sandbox.evolution.events.${evoEvent}.desc`)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {evoEvent === 'core_collapse_bh' || evoEvent === 'supernova_ns' ? (
              <>
                <ActionButton onClick={() => send('zoomTo', evoId)}>{t('sandbox.evolution.zoomRemnant')}</ActionButton>
                <ActionButton onClick={() => send('evoReset', { id: evoId })}>{t('sandbox.evolution.restoreStar')}</ActionButton>
              </>
            ) : (
              <>
                <ToggleButton active={evoPlaying} onClick={() => send('evoPlay', { id: evoId, play: evoPlaying ? 0 : 1 })}>
                  {t(evoPlaying ? 'sandbox.evolution.pause' : 'sandbox.evolution.play')}
                </ToggleButton>
                {[0.5, 1, 2].map((spd) => (
                  <ToggleButton key={spd} active={Math.abs(evoSpeed - spd) < 0.01} onClick={() => send('evoSpeed', spd)}>
                    {`×${spd}`}
                  </ToggleButton>
                ))}
                <ActionButton onClick={() => send('evoReset', { id: evoId })}>{t('sandbox.evolution.reset')}</ActionButton>
              </>
            )}
            <button
              type="button"
              onClick={() => send('evoStop')}
              aria-label={t('sandbox.evolution.close')}
              title={t('sandbox.evolution.close')}
              className="ml-0.5 h-6 w-6 rounded text-slate-300 hover:bg-black/30 hover:text-white"
            >
              ×
            </button>
          </div>
        </div>
      )}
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
