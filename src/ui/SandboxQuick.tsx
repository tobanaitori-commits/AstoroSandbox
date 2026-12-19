import { useEffect, useRef, useState } from 'react';
import type { EngineTelemetry, TelemetryValue } from '../core/types';
import type { TranslateFn } from '../i18n';
import { LANDSCAPES, type Landscape } from '../world/standSite';
import { GotoPanel, SCOPE_PANEL_OPEN_EVENT, defaultStandId, nsStandingBodyId, standKind } from './SandboxControls';
import { CLASS_ICON, bodyLabel, readSandboxBodies } from './sandboxState';
import { openMenuBelow, toolbarButtonClass } from './layout/Toolbar';

/**
 * サンドボックスの画面の上・右下のクイック操作（ADR 0057 §8・9）：
 * - 視点の切り替え（ツールバーの中）：宇宙／地上（▾ で天体選択） と 望遠鏡（▾ で空を選んで覗く・導入、ADR 0091 追記 2）
 * - 表示のボタン（画面の右下）：宇宙（名前・軌道・見やすく・目盛り・時空）と地上（名前・座標線・風景 ▾）で出し分ける。
 *   望遠鏡・導入の操作は上の「望遠鏡」にまとめ、下には表示の入り切りだけを置く（ユーザーの指摘 2026-12-19「散雑な感じ」）
 */

type SendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, string | number>>) => void;
const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);

export function ViewSwitch({
  tel,
  t,
  send,
  skyPick = false,
  onToggleSkyPick,
}: {
  tel: EngineTelemetry;
  t: TranslateFn;
  send: SendFn;
  skyPick?: boolean;
  onToggleSkyPick?: () => void;
}) {
  const s = tel.experiment.state ?? {};
  const [gotoOpen, setGotoOpen] = useState(false);
  const scopeBox = useRef<HTMLDivElement>(null);
  // 導入の小窓：外を押す・Esc で閉じる
  useEffect(() => {
    if (!gotoOpen) return;
    const onDown = (e: PointerEvent) => {
      if (scopeBox.current && !scopeBox.current.contains(e.target as Node)) setGotoOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGotoOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [gotoOpen]);
  const rows = readSandboxBodies(s);
  const nsStandId = nsStandingBodyId(s, rows);
  const activeStandId = num(s.standOn) >= 0 ? num(s.standOn) : nsStandId;
  const standing = activeStandId >= 0;
  const landing = num(s.landing) >= 0;
  const standable = rows.filter((r) => standKind(r) !== null);
  const groundId = defaultStandId(rows);
  const standKindNow = typeof s.standKind === 'string' ? s.standKind : '';
  const selectedRow = rows.find((r) => r.id === num(s.selectedId));
  const selectedProbe = !standing && selectedRow?.spec.class === 'probe' ? selectedRow : undefined;
  const selectedNs = !standing && selectedRow?.spec.class === 'neutron_star' ? selectedRow : undefined;
  const targetId = selectedProbe?.id ?? selectedNs?.id ?? groundId;
  const asProbe = standKindNow === 'probe' || !!selectedProbe;
  const scope = s.scopeOn === true;
  const notFound = t('bhShowcase.menu.notFound');
  const gotoActive = typeof s.gotoTarget === 'string' && s.gotoTarget !== '';
  // 導入：のぞいている間は左下の望遠鏡のパネル（「向き」のタブ）に自動導入がある（ADR 0091 追記）。のぞいていなければカメラを向ける小窓
  const openGoto = () => {
    if (scope) {
      setGotoOpen(false);
      window.dispatchEvent(new Event(SCOPE_PANEL_OPEN_EVENT));
    } else setGotoOpen((o) => !o);
  };
  return (
    <>
      <div role="radiogroup" aria-label={t('ui.view.label')} className="flex items-center gap-0.5">
        <button
          type="button"
          role="radio"
          aria-checked={!standing}
          className={toolbarButtonClass(!standing)}
          title={t('ui.view.spaceHint')}
          onClick={() => (standing || landing) && send('standOn', -1)}
        >
          {t('ui.view.space')}
        </button>
        <div className="flex items-center">
          <button
            type="button"
            role="radio"
            aria-checked={standing}
            className={toolbarButtonClass(standing)}
            disabled={!standing && targetId === undefined}
            title={!standing && targetId === undefined ? t('ui.view.noGround') : t(asProbe ? 'ui.view.probeHint' : 'ui.view.groundHint')}
            onClick={() => {
              if (!standing && targetId !== undefined) send('standOn', targetId);
            }}
          >
            {t(asProbe ? 'ui.view.probe' : 'ui.view.ground')}
          </button>
          {standable.length > 1 && (
            <button
              type="button"
              aria-haspopup="menu"
              aria-label={t('ui.view.chooseGround')}
              title={t('ui.view.chooseGround')}
              className={`${toolbarButtonClass(false)} -ml-px px-1.5`}
              onClick={(e) =>
                openMenuBelow(
                  e.currentTarget,
                  [
                    { header: t('ui.view.chooseGround') },
                    ...standable.map((r) => ({
                      label: `${CLASS_ICON[r.spec.class]} ${bodyLabel(r.spec, t)}`,
                      checked: standing && activeStandId === r.id,
                      action: () => send('standOn', r.id),
                    })),
                  ],
                  notFound,
                )
              }
            >
              ▾
            </button>
          )}
        </div>
      </div>
      <div ref={scopeBox} className="relative flex items-center">
        <button
          type="button"
          aria-pressed={scope}
          className={toolbarButtonClass(scope)}
          title={t('ui.view.telescopeHint')}
          onClick={() => send('telescope', { on: scope ? 0 : 1 })}
        >
          {t('ui.view.telescope')}
        </button>
        {/* 望遠鏡の操作：空を選んで覗く（地上でのぞく前）・導入 */}
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={t('ui.view.scopeMenu')}
          title={t('ui.view.scopeMenu')}
          className={`${toolbarButtonClass(skyPick || gotoOpen || gotoActive)} -ml-px px-1.5`}
          onClick={(e) =>
            openMenuBelow(
              e.currentTarget,
              [
                { header: t('ui.view.scopeMenu') },
                ...(standing && !scope && onToggleSkyPick
                  ? [{ label: `🎯 ${t('sandbox.telescope.pickSky')}`, checked: skyPick, hint: t('ui.quick.pickScopeHint'), action: onToggleSkyPick }]
                  : []),
                { label: `🔭 ${t('ui.view.gotoMenu')}`, hint: t('ui.quick.gotoHint'), action: openGoto },
                ...(gotoActive ? [{ label: t('sandbox.goto.stop'), action: () => send('goto', 'off') }] : []),
              ],
              notFound,
            )
          }
        >
          ▾
        </button>
        {gotoOpen && !scope && (
          <div
            role="dialog"
            aria-label={t('sandbox.goto.title')}
            className="absolute left-0 top-full z-30 mt-2 w-72 max-w-[85vw] rounded-md border border-slate-700/70 bg-slate-950/95 p-2.5 text-slate-200 shadow-lg backdrop-blur-sm"
          >
            <GotoPanel rows={rows} s={s} t={t} send={send} compact />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * 「名前」のボタンが入り切りする名前（天体・明るい星・星雲や銀河・星座）。天体の名前だけだと、切っても星や星雲の名前が残った
 * （ユーザーの指摘 2026-12-13）。どれか 1 つでも出ていれば「入」。切るときに出ていた組を覚え、入れるときに戻す（なければ星座以外）
 */
export const NAME_OVERLAYS = [
  ['bodyNames', 'ovBodyNames'],
  ['starNames', 'ovStarNames'],
  ['dsoNames', 'ovDsoNames'],
  ['constellationNames', 'ovConstellationNames'],
] as const;
const DEFAULT_NAMES_ON: ReadonlySet<string> = new Set(['bodyNames', 'starNames', 'dsoNames']);
let namesBeforeOff: ReadonlySet<string> = DEFAULT_NAMES_ON;

export function namesOn(s: Readonly<Record<string, TelemetryValue>>): boolean {
  return NAME_OVERLAYS.some(([, k]) => s[k] === true);
}

/** 「名前」のボタンを押したときに送る overlay の値 */
export function namesToggleValue(s: Readonly<Record<string, TelemetryValue>>): Record<string, number> {
  const on = namesOn(s);
  if (on) namesBeforeOff = new Set(NAME_OVERLAYS.filter(([, k]) => s[k] === true).map(([o]) => o));
  const v: Record<string, number> = {};
  for (const [o] of NAME_OVERLAYS) v[o] = !on && namesBeforeOff.has(o) ? 1 : 0;
  return v;
}

const SPACE_QUICK = [
  { id: 'names', icon: '🏷️', on: namesOn, toggle: (send: SendFn, _on: boolean, s: Readonly<Record<string, TelemetryValue>>) => send('overlay', namesToggleValue(s)) },
  { id: 'orbits', icon: '⭕', on: (s: Readonly<Record<string, TelemetryValue>>) => s.ovOrbits === true, toggle: (send: SendFn, on: boolean) => send('overlay', { orbits: on ? 0 : 1 }) },
  { id: 'exaggerate', icon: '🔍', on: (s: Readonly<Record<string, TelemetryValue>>) => s.exaggerate === true, toggle: (send: SendFn, on: boolean) => send('exaggerate', !on) },
  { id: 'distance', icon: '📏', on: (s: Readonly<Record<string, TelemetryValue>>) => s.ovDistanceGrid === true, toggle: (send: SendFn, on: boolean) => send('overlay', { distanceGrid: on ? 0 : 1 }) },
  { id: 'spacetime', icon: '🕸️', on: (s: Readonly<Record<string, TelemetryValue>>) => s.spacetimeSheet === true, toggle: (send: SendFn, on: boolean) => send('spacetimeSheet', !on) },
] as const;

const LANDSCAPE_ICON: Record<Landscape, string> = {
  horizon: '🌄',
  ocean: '🌊',
  lake: '🏔',
  forest: '🌲',
  city: '🏙',
};

export function QuickToggles({ tel, t, send }: { tel: EngineTelemetry; t: TranslateFn; send: SendFn }) {
  const s = tel.experiment.state ?? {};
  const standing = num(s.standOn) >= 0;
  const [popover, setPopover] = useState<'landscape' | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // 宇宙と地上を切り替えたら、開いている小窓を閉じる
  useEffect(() => {
    setPopover(null);
  }, [standing]);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setPopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [popover]);

  if (!standing) {
    return (
      <div ref={box} className="pointer-events-auto relative flex flex-col items-end">
      <div role="group" aria-label={t('ui.quick.label')} className="flex gap-1 rounded-md bg-slate-950/50 p-0.5 shadow-lg">
        {SPACE_QUICK.map((q) => {
          const on = q.on(s);
          return (
            <button
              key={q.id}
              type="button"
              aria-pressed={on}
              title={t(`ui.quick.${q.id}Hint`)}
              onClick={() => q.toggle(send, on, s)}
              className={toolbarButtonClass(on)}
            >
              <span aria-hidden="true">{q.icon}</span> {t(`ui.quick.${q.id}`)}
            </button>
          );
        })}
      </div>
      </div>
    );
  }

  const nameActive = namesOn(s);
  const gridActive = s.ovGridAltAz === true;
  const isProbeView = s.standKind === 'probe';
  const hasLandscape = s.standKind === 'rocky' && s.rockyRegime !== 'gas' && s.rockyRegime !== 'ice';
  const curLand: Landscape = typeof s.siteLandscape === 'string' && (LANDSCAPES as readonly string[]).includes(s.siteLandscape) ? (s.siteLandscape as Landscape) : 'horizon';

  return (
    <div ref={box} className="pointer-events-auto relative flex flex-col items-end">
      {popover === 'landscape' && hasLandscape && (
        <div
          role="dialog"
          aria-label={t('sandbox.landscape.title')}
          className="absolute bottom-full right-0 mb-2 w-52 rounded-md border border-slate-700/70 bg-slate-950/95 p-1.5 text-slate-200 shadow-lg backdrop-blur-sm"
        >
          <div className="px-1.5 py-0.5 text-[11px] font-semibold text-slate-400">{t('sandbox.landscape.title')}</div>
          <div className="mt-0.5 flex flex-col gap-0.5">
            {LANDSCAPES.map((l) => {
              const active = curLand === l;
              return (
                <button
                  key={l}
                  type="button"
                  onClick={() => {
                    send('landscape', l);
                    setPopover(null);
                  }}
                  className={`flex items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors ${
                    active ? 'bg-cyan-900/50 text-cyan-100' : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <span><span aria-hidden="true">{LANDSCAPE_ICON[l]}</span> {t(`sandbox.landscape.${l}`)}</span>
                  {active && <span aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div role="group" aria-label={t('ui.quick.label')} className="flex gap-1 rounded-md bg-slate-950/50 p-0.5 shadow-lg">
        <button
          type="button"
          aria-pressed={nameActive}
          title={t('ui.quick.namesHint')}
          onClick={() => send('overlay', namesToggleValue(s))}
          className={toolbarButtonClass(nameActive)}
        >
          <span aria-hidden="true">🏷️</span> {t('ui.quick.names')}
        </button>
        {!isProbeView && (
          <button
            type="button"
            aria-pressed={gridActive}
            title={t('ui.quick.gridHint')}
            onClick={() => {
              const next = !gridActive;
              send('overlay', next ? { gridAltAz: 1, compass: 1 } : { gridAltAz: 0 });
            }}
            className={toolbarButtonClass(gridActive)}
          >
            <span aria-hidden="true">🧭</span> {t('ui.quick.grid')}
          </button>
        )}
        {hasLandscape && (
          <button
            type="button"
            aria-expanded={popover === 'landscape'}
            title={t('ui.quick.landscapeHint')}
            onClick={() => setPopover((p) => (p === 'landscape' ? null : 'landscape'))}
            className={toolbarButtonClass(popover === 'landscape')}
          >
            <span aria-hidden="true">{LANDSCAPE_ICON[curLand]}</span> {t(`sandbox.landscape.${curLand}`)} ▾
          </button>
        )}
      </div>
    </div>
  );
}
