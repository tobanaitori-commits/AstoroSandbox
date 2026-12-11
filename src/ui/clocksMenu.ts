import { useEffect, useRef } from 'react';
import type { CoreEngine } from '../core/engine';
import type { EngineTelemetry, PickInfo, TelemetryValue } from '../core/types';
import { placementIssue } from '../experiments/bh-showcase/clockBoard';
import { CLOCK_KINDS, MAX_CLOCKS, type ClockKind } from '../experiments/bh-showcase/params';
import type { TranslateFn } from '../i18n';
import { holdBrowserMenu, isMenuKey, sharedContextMenu, type MenuItem } from './contextMenu';
import { formatNumber } from './format';

/**
 * bh-showcase の時計の配置の操作（ADR 0014。どの視点でも置ける）：右クリックのメニュー、左クリックの選択、キー操作。
 * 操作感は電磁界シミュレータに合わせる（何もない所の右クリック＝検索欄つきの「ここに置く」、物の右クリック＝その物の操作、
 * Delete・Ctrl+Z／Y・Ctrl+C／V・Space・→・Shift+F10）。画面上の点は実験の pick（光線を逆にたどる）で解釈する。
 */

export type ClockSendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, number | string>>) => void;

export interface ClockMenuContext {
  state: Record<string, TelemetryValue>;
  canUndo: boolean;
  canRedo: boolean;
  canPaste: boolean;
  t: TranslateFn;
  send: ClockSendFn;
  edit: (action: 'undo' | 'redo') => void;
}

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);

function clockCount(state: Record<string, TelemetryValue>): number {
  return Math.min(Math.max(num(state.clocksCount) || 0, 0), MAX_CLOCKS);
}

function clockKindAt(state: Record<string, TelemetryValue>, i: number): ClockKind | null {
  const k = state[`clock${i}Kind`];
  return typeof k === 'string' && (CLOCK_KINDS as readonly string[]).includes(k) ? (k as ClockKind) : null;
}

/** 右クリックのメニューの中身（3D の画面と配置図で共通） */
export function buildClockMenu(c: ClockMenuContext, info: PickInfo): MenuItem[] {
  const { t, send, state } = c;
  const n = clockCount(state);
  const kindLabel = (k: ClockKind) => t(`bhShowcase.clocks.kinds.${k}`);
  const editItems: MenuItem[] = [
    {
      label: t('bhShowcase.menu.undo'),
      action: () => c.edit('undo'),
      disabled: !c.canUndo,
      shortcut: 'Ctrl+Z',
    },
    {
      label: t('bhShowcase.menu.redo'),
      action: () => c.edit('redo'),
      disabled: !c.canRedo,
      shortcut: 'Ctrl+Y',
    },
  ];

  if (info.target?.kind === 'clock') {
    const i = info.target.index;
    const kind = clockKindAt(state, i);
    if (!kind) return editItems;
    const inClocksView = state.view === 'clocks';
    const cameraOn = inClocksView ? num(state.cameraOn) : -1;
    const radius = num(state[`clock${i}Radius`]);
    return [
      {
        header: t('bhShowcase.menu.clockHeader', {
          n: i + 1,
          kind: kindLabel(kind),
          r: formatNumber(radius),
        }),
      },
      cameraOn === i
        ? {
            label: t('bhShowcase.menu.rideBack'),
            action: () => send('cameraOn', -1),
          }
        : {
            label: t('bhShowcase.menu.ride'),
            // 時計に乗るのは「時計を置いて比べる」視点（他の視点では切り替えてから乗る。時計はそのまま続く）
            hint: inClocksView ? undefined : t('bhShowcase.menu.rideSwitchHint'),
            action: () => {
              if (!inClocksView) send('view', 'clocks');
              send('cameraOn', i);
            },
          },
      {
        label: t('bhShowcase.menu.changeKind'),
        children: CLOCK_KINDS.map((k) => ({
          label: kindLabel(k),
          checked: k === kind,
          hint: t(`bhShowcase.clocks.kindShort.${k}`),
          action: () => {
            send('clockSelect', i);
            send('clockKind', k);
          },
        })),
      },
      {
        label: t('bhShowcase.menu.select'),
        action: () => send('clockSelect', i),
        hint: t('bhShowcase.menu.selectHint'),
      },
      'separator',
      {
        label: t('bhShowcase.menu.copy'),
        action: () => send('clockCopy', i),
        shortcut: 'Ctrl+C',
      },
      {
        label: t('bhShowcase.menu.remove'),
        action: () => send('clockRemove', i),
        danger: true,
        shortcut: 'Delete',
      },
      'separator',
      ...editItems,
    ];
  }

  const items: MenuItem[] = [{ search: t('bhShowcase.menu.search') }];
  const p = info.point;
  const nrm = info.normal ?? [0, 1, 0];
  if (p) {
    const r = Math.hypot(p[0], p[1], p[2]);
    const at = {
      x: p[0],
      y: p[1],
      z: p[2],
      nx: nrm[0],
      ny: nrm[1],
      nz: nrm[2],
    };
    items.push({
      header: t('bhShowcase.menu.placeHeader', { r: formatNumber(r) }),
    });
    for (const k of CLOCK_KINDS) {
      const issue = placementIssue(k, r, n);
      items.push({
        label: t('bhShowcase.menu.placeKind', { kind: kindLabel(k) }),
        action: () => send('clockAddAt', { kind: k, ...at }),
        disabled: issue !== null,
        hint: issue ? t(`bhShowcase.menu.issue.${issue}`) : t(`bhShowcase.clocks.kindShort.${k}`),
        keywords: `${k} clock`,
      });
    }
    items.push('separator');
    items.push({
      label: t('bhShowcase.menu.pasteHere'),
      action: () => send('clockPaste', at),
      disabled: !c.canPaste || n >= MAX_CLOCKS,
      shortcut: 'Ctrl+V',
    });
  } else {
    items.push({ header: t(info.reasonKey ?? 'bhShowcase.pick.noPlane') });
    items.push({
      label: t('bhShowcase.menu.addElsewhere'),
      children: CLOCK_KINDS.map((k) => ({
        label: kindLabel(k),
        action: () => send('clockAdd', k),
        disabled: n >= MAX_CLOCKS,
        hint: n >= MAX_CLOCKS ? t('bhShowcase.menu.issue.full') : undefined,
        keywords: `${k} clock`,
      })),
    });
    items.push({
      label: t('bhShowcase.menu.paste'),
      action: () => send('clockPaste'),
      disabled: !c.canPaste || n >= MAX_CLOCKS,
      shortcut: 'Ctrl+V',
    });
  }
  if (state.view === 'clocks' && num(state.cameraOn) >= 0)
    items.push({
      label: t('bhShowcase.menu.rideBack'),
      action: () => send('cameraOn', -1),
    });
  items.push('separator', ...editItems);
  return items;
}

/** 入力欄・ボタンにフォーカスがあるときはキー操作を奪わない（Space はボタンを押すキーでもある） */
function typingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  return e.key === ' ' && (tag === 'BUTTON' || tag === 'A');
}

/**
 * 時計の右クリック・クリック・キー操作を有効にする。
 *   enabled：配置の操作（bh-showcase で撮影中でないとき。どの視点でも）。timeKeys：Space（一時停止）・→（コマ送り）（時間制御に対応した実験で撮影中でないとき）。
 * テレメトリは 10〜15 Hz で来るので、ハンドラは ref から最新を読む（rAF と React の分離、§15）。
 */
export function useClockInteraction(
  engine: CoreEngine | null,
  tel: EngineTelemetry,
  t: TranslateFn,
  enabled: boolean,
  timeKeys: boolean,
): void {
  const ref = useRef({ tel, t, enabled, timeKeys });
  ref.current = { tel, t, enabled, timeKeys };

  useEffect(() => {
    if (!engine) return;
    const send: ClockSendFn = (name, value) => engine.dispatch({ type: 'experiment', name, value });
    const edit = (action: 'undo' | 'redo') => engine.dispatch({ type: 'edit', action });
    const context = (): ClockMenuContext => {
      const { tel: cur, t: tr } = ref.current;
      const e = cur.experiment.edit;
      return {
        state: cur.experiment.state ?? {},
        canUndo: e?.canUndo ?? false,
        canRedo: e?.canRedo ?? false,
        canPaste: e?.canPaste ?? false,
        t: tr,
        send,
        edit,
      };
    };
    const openMenu = (x: number, y: number, info: PickInfo) => {
      const menu = sharedContextMenu();
      menu.notFoundLabel = ref.current.t('bhShowcase.menu.notFound');
      menu.show(x, y, buildClockMenu(context(), info));
    };

    const off = engine.onCanvasPointer((ev) => {
      if (!ref.current.enabled || ev.kind === 'hover' || ev.kind === 'leave') return;
      const info = engine.pick(ev.clientX, ev.clientY);
      if (ev.kind === 'menu') {
        if (info) openMenu(ev.clientX, ev.clientY, info);
      } else if (info?.target?.kind === 'clock') {
        send('clockSelect', info.target.index);
      }
    });

    const onKey = (e: KeyboardEvent) => {
      const cur = ref.current;
      if (e.repeat || typingTarget(e)) return;
      if (cur.timeKeys && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === ' ' || e.key === 'ArrowRight')) {
        e.preventDefault();
        engine.dispatch({
          type: 'time',
          action: { kind: e.key === ' ' ? 'toggle' : 'step' },
        });
        return;
      }
      if (!cur.enabled) return;
      const state = cur.tel.experiment.state ?? {};
      const selected = num(state.selectedClock);
      const n = clockCount(state);
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (isMenuKey(e)) {
        // キーボードで、選んでいる時計のメニュー（時計がなければ画面の中央の点のメニュー）を画面の中央に出す
        e.preventDefault();
        holdBrowserMenu();
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        const info: PickInfo | null =
          n > 0 && selected >= 0
            ? {
                target: { kind: 'clock', index: selected },
                point: null,
                normal: null,
              }
            : engine.pick(cx, cy);
        if (info) openMenu(cx, cy, info);
        return;
      }
      if (ctrl && !e.altKey && (key === 'z' || key === 'y')) {
        e.preventDefault();
        edit(key === 'y' || e.shiftKey ? 'redo' : 'undo');
      } else if (ctrl && !e.altKey && key === 'c') {
        if (n > 0 && selected >= 0 && !window.getSelection()?.toString()) send('clockCopy', selected);
      } else if (ctrl && !e.altKey && key === 'v') {
        e.preventDefault();
        send('clockPaste');
      } else if (!ctrl && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (n > 0 && selected >= 0) {
          e.preventDefault();
          send('clockRemove', selected);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      window.removeEventListener('keydown', onKey);
      sharedContextMenu().close();
    };
  }, [engine]);
}
