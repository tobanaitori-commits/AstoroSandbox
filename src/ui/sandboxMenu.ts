import { useEffect, useRef } from 'react';
import type { CoreEngine } from '../core/engine';
import type { EngineTelemetry, PickInfo, TelemetryValue } from '../core/types';
import type { TranslateFn } from '../i18n';
import { BODY_CLASSES, MAX_BODIES, type BodyClass } from '../world/bodies';
import { formatDec, formatRa } from '../world/pointing';
import { holdBrowserMenu, isMenuKey, sharedContextMenu, type MenuItem } from './contextMenu';
import { bodyLabel, formatLength, readSandboxBodies, type SandboxBodyRow } from './sandboxState';

/** ダブルクリックとみなす 2 回のクリックの間隔 [ms] */
const DOUBLE_CLICK_MS = 400;

/**
 * sandbox の配置の操作（ADR 0016 §2.6、操作感は ADR 0014 と同じ）：何もない所の右クリック＝検索欄つきの「ここに置く」
 * （種類 × 円軌道／静止）、天体の右クリック＝その天体の操作。左クリックで選ぶ。Delete・Ctrl+C／V・Shift+F10。
 * Ctrl+Z／Y もここで扱う（Space・→ の時間のキーは useClockInteraction の timeKeys が共通で扱う）。F：選んだ天体を追う、Esc：選択を外す。
 */

export type SandboxSendFn = (name: string, value?: string | number | boolean | Readonly<Record<string, number | string>>) => void;

export interface SandboxMenuContext {
  state: Record<string, TelemetryValue>;
  canUndo: boolean;
  canRedo: boolean;
  canPaste: boolean;
  t: TranslateFn;
  send: SandboxSendFn;
  edit: (action: 'undo' | 'redo') => void;
}

const num = (v: TelemetryValue | undefined): number => (typeof v === 'number' ? v : Number.NaN);

/** 置く点の近くでいちばん重力の強い天体（円軌道の相手の表示用。World.dominantBody と同じ m/r²） */
function dominantNear(rows: SandboxBodyRow[], p: readonly number[], positions: Map<number, readonly number[]>): SandboxBodyRow | null {
  let best: SandboxBodyRow | null = null;
  let g = 0;
  for (const r of rows) {
    const q = positions.get(r.id);
    if (!q || !(r.mass > 0)) continue;
    const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
    const gi = d2 > 0 ? r.mass / d2 : Infinity;
    if (gi > g) {
      g = gi;
      best = r;
    }
  }
  return best;
}

export function buildSandboxMenu(c: SandboxMenuContext, info: PickInfo, positions: Map<number, readonly number[]> = new Map()): MenuItem[] {
  const { t, send, state } = c;
  const rows = readSandboxBodies(state);
  const full = rows.length >= MAX_BODIES;
  const standing = num(state.standOn) >= 0;
  const scopeOn = state.scopeOn === true;

  // 地上・探査機視点の空の右クリックメニュー：選んだ座標や天体を望遠鏡で覗く・自動導入する
  if (standing && info.sky) {
    const sky = info.sky;
    const row = info.target?.kind === 'body' ? rows.find((r) => r.id === info.target!.index) : undefined;
    const DEG = Math.PI / 180;
    const coordLabel = `${formatRa(sky.raDeg * DEG)} / ${formatDec(sky.decDeg * DEG)}`;
    const below = state.standKind !== 'probe' && sky.altDeg < -0.5;
    const items: MenuItem[] = [
      { header: row ? `${bodyLabel(row.spec, t)} (${coordLabel})` : coordLabel },
      row
        ? {
            label: scopeOn ? t('sandbox.menu.centerHere') : t('sandbox.menu.peekBodyScope', { name: bodyLabel(row.spec, t) }),
            action: () => send('goto', { target: `body:${row.id}`, instant: 1, scope: 1 }),
          }
        : {
            label: scopeOn ? t('sandbox.menu.centerHere') : t('sandbox.menu.peekCoordScope'),
            action: () => send('pointRaDec', { raDeg: sky.raDeg, decDeg: sky.decDeg, instant: 1, scope: 1 }),
            disabled: below,
          },
    ];
    if (!scopeOn) {
      items.push(
        row
          ? { label: t('sandbox.menu.gotoCoord'), action: () => send('goto', `body:${row.id}`) }
          : {
              label: t('sandbox.menu.gotoCoord'),
              action: () => send('pointRaDec', { raDeg: sky.raDeg, decDeg: sky.decDeg, instant: 0, scope: 0 }),
              disabled: below,
            },
      );
    } else {
      items.push('separator', { label: t('sandbox.menu.closeScope'), action: () => send('telescope', { on: 0 }) });
    }
    return items;
  }

  const editItems: MenuItem[] = [
    { label: t('sandbox.menu.undo'), action: () => c.edit('undo'), disabled: !c.canUndo, shortcut: 'Ctrl+Z' },
    { label: t('sandbox.menu.redo'), action: () => c.edit('redo'), disabled: !c.canRedo, shortcut: 'Ctrl+Y' },
  ];
  const classLabel = (k: BodyClass) => t(`sandbox.classes.${k}`);

  if (info.target?.kind === 'body') {
    const row = rows.find((r) => r.id === info.target!.index);
    if (row) {
      const focus = num(state.focusId);
      return [
        { header: bodyLabel(row.spec, t) },
        { label: t('sandbox.menu.select'), action: () => send('select', row.id) },
        row.id === focus
          ? { label: t('sandbox.menu.unfollow'), action: () => send('focus', -1) }
          : { label: t('sandbox.menu.follow'), action: () => send('focus', row.id), hint: t('sandbox.menu.followHint') },
        { label: t('sandbox.menu.circular'), action: () => send('circular', row.id), hint: t('sandbox.menu.circularHint') },
        // 別の天体に入れ替える（ユーザーの要望 2026-12-12、ADR 0064）：位置・速度はそのまま。質量のある種類は「質量を保つ」も
        {
          label: t('sandbox.menu.replace'),
          hint: t('sandbox.menu.replaceHint'),
          children: BODY_CLASSES.map((k) =>
            k === 'comet' || k === 'probe'
              ? { label: classLabel(k), action: () => send('replace', { id: row.id, class: k, keepMass: 0 }), keywords: `${k} replace` }
              : {
                  label: classLabel(k),
                  keywords: `${k} replace`,
                  children: [
                    { label: t('sandbox.menu.replaceKeepMass'), action: () => send('replace', { id: row.id, class: k, keepMass: 1 }) },
                    { label: t('sandbox.menu.replaceDefault'), action: () => send('replace', { id: row.id, class: k, keepMass: 0 }) },
                  ],
                },
          ),
        },
        'separator',
        { label: t('sandbox.menu.copy'), action: () => send('copy', row.id), shortcut: 'Ctrl+C' },
        { label: t('sandbox.menu.remove'), action: () => send('remove', row.id), danger: true, shortcut: 'Delete' },
        'separator',
        ...editItems,
      ];
    }
  }

  const items: MenuItem[] = [{ search: t('sandbox.menu.search') }];
  const p = info.point;
  if (p) {
    const n = info.normal ?? [0, 1, 0];
    const at = { x: p[0], y: p[1], z: p[2], nx: n[0], ny: n[1], nz: n[2] };
    const dom = dominantNear(rows, p, positions);
    const domPos = dom ? positions.get(dom.id) : undefined;
    const domDist = domPos ? Math.hypot(p[0] - domPos[0], p[1] - domPos[1], p[2] - domPos[2]) : NaN;
    items.push({
      header: dom
        ? t('sandbox.menu.placeHeaderNear', { name: bodyLabel(dom.spec, t), d: formatLength(domDist, t) })
        : t('sandbox.menu.placeHeader'),
    });
    for (const k of BODY_CLASSES) {
      items.push({
        label: t('sandbox.menu.placeKind', { kind: classLabel(k) }),
        disabled: full,
        hint: full ? t('sandbox.menu.issue.tooMany') : undefined,
        children: [
          {
            label: dom ? t('sandbox.menu.motionCircularAround', { name: bodyLabel(dom.spec, t) }) : t('sandbox.menu.motionCircular'),
            action: () => send('add', { class: k, ...at, motion: 'circular' }),
            disabled: !dom,
            keywords: `${k} orbit`,
          },
          {
            label: t('sandbox.menu.motionRest'),
            action: () => send('add', { class: k, ...at, motion: 'rest' }),
            keywords: `${k} rest`,
          },
        ],
      });
    }
    items.push('separator');
    items.push({ label: t('sandbox.menu.pasteHere'), action: () => send('paste', at), disabled: !c.canPaste || full, shortcut: 'Ctrl+V' });
  } else {
    items.push({ header: t(info.reasonKey ?? 'sandbox.pick.edgeOn') });
    items.push({
      label: t('sandbox.menu.addNearCenter'),
      children: BODY_CLASSES.map((k) => ({ label: classLabel(k), action: () => send('addAuto', k), disabled: full, keywords: k })),
    });
  }
  if (num(state.focusId) >= 0) items.push({ label: t('sandbox.menu.unfollow'), action: () => send('focus', -1) });
  items.push('separator', ...editItems);
  return items;
}

/** 入力欄・ボタンにフォーカスがあるときはキー操作を奪わない */
function typingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * sandbox の右クリック・クリック・キー操作を有効にする（enabled：sandbox で撮影中でないとき）。
 * 置く点の近くの天体（円軌道の相手）の表示には、メニューを開いた時点の state の位置 b{i}X/Y/Z [R☉] を使う。
 * テレメトリは 10〜15 Hz で来るので、ハンドラは ref から最新を読む（rAF と React の分離、§15）。
 */
export function useSandboxInteraction(
  engine: CoreEngine | null,
  tel: EngineTelemetry,
  t: TranslateFn,
  enabled: boolean,
  skyPick?: { active: boolean; onDone: () => void },
): void {
  const ref = useRef({ tel, t, enabled, skyPick });
  ref.current = { tel, t, enabled, skyPick };

  useEffect(() => {
    if (!engine) return;
    const send: SandboxSendFn = (name, value) => engine.dispatch({ type: 'experiment', name, value });
    const edit = (action: 'undo' | 'redo') => engine.dispatch({ type: 'edit', action });
    const context = (): SandboxMenuContext => {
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
    const positions = (): Map<number, readonly number[]> => {
      const s = ref.current.tel.experiment.state ?? {};
      const m = new Map<number, readonly number[]>();
      const n = num(s.bodiesCount) || 0;
      for (let i = 0; i < n; i++) {
        const p = [num(s[`b${i}X`]), num(s[`b${i}Y`]), num(s[`b${i}Z`])];
        if (p.every(Number.isFinite)) m.set(num(s[`b${i}Id`]), p);
      }
      return m;
    };
    const openMenu = (x: number, y: number, info: PickInfo) => {
      const menu = sharedContextMenu();
      menu.notFoundLabel = ref.current.t('sandbox.menu.notFound');
      menu.show(x, y, buildSandboxMenu(context(), info, positions()));
    };

    // ダブルクリック（同じ天体を 400 ms 以内に 2 回）でその天体に降りる（ADR 0035）
    let lastClick: { id: number; at: number } | null = null;
    let hovered = -1;
    const off = engine.onCanvasPointer((ev) => {
      if (!ref.current.enabled) return;
      if (ev.kind === 'leave') {
        if (hovered !== -1) send('hover', (hovered = -1));
        return;
      }
      const info = engine.pick(ev.clientX, ev.clientY);
      if (ev.kind === 'hover') {
        // カーソルの下の天体を強調（ユーザーの要望 2026-12-12）。変わったときだけ送る
        const id = info?.target?.kind === 'body' ? info.target.index : -1;
        if (id !== hovered) send('hover', (hovered = id));
        return;
      }
      if (ev.kind === 'menu') {
        if (info) openMenu(ev.clientX, ev.clientY, info);
      } else {
        const cur = ref.current;
        if (cur.skyPick?.active) {
          if (info?.target?.kind === 'body') {
            send('goto', { target: `body:${info.target.index}`, instant: 1, scope: 1 });
            cur.skyPick.onDone();
          } else if (info?.sky && (cur.tel.experiment.state?.standKind === 'probe' || info.sky.altDeg >= -0.5)) {
            send('pointRaDec', { raDeg: info.sky.raDeg, decDeg: info.sky.decDeg, instant: 1, scope: 1 });
            cur.skyPick.onDone();
          }
          return;
        }
        const id = info?.target?.kind === 'body' ? info.target.index : -1;
        const now = performance.now();
        if (id >= 0 && lastClick && lastClick.id === id && now - lastClick.at < DOUBLE_CLICK_MS) {
          lastClick = null;
          send('land', id);
          return;
        }
        lastClick = id >= 0 ? { id, at: now } : null;
        send('select', id);
      }
    });

    const onKey = (e: KeyboardEvent) => {
      const cur = ref.current;
      if (!cur.enabled || typingTarget(e)) return;
      const state = cur.tel.experiment.state ?? {};
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && cur.skyPick?.active) {
        e.preventDefault();
        cur.skyPick.onDone();
        return;
      }
      if ((e.key === 'PageUp' || e.key === 'PageDown') && !ctrl && !e.altKey && num(state.standOn) >= 0) {
        e.preventDefault();
        send('siteAltStep', e.key === 'PageUp' ? 1 : -1);
        return;
      }
      if (e.repeat) return;
      const selected = num(state.selectedId);
      const key = e.key.toLowerCase();
      if (isMenuKey(e)) {
        e.preventDefault();
        holdBrowserMenu();
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        const info: PickInfo | null =
          selected >= 0 ? { target: { kind: 'body', index: selected }, point: null, normal: null } : engine.pick(cx, cy);
        if (info) openMenu(cx, cy, info);
        return;
      }
      if (ctrl && !e.altKey && (key === 'z' || key === 'y')) {
        e.preventDefault();
        edit(key === 'y' || e.shiftKey ? 'redo' : 'undo');
      } else if (ctrl && !e.altKey && key === 'c') {
        if (selected >= 0 && !window.getSelection()?.toString()) send('copy', selected);
      } else if (ctrl && !e.altKey && key === 'v') {
        e.preventDefault();
        send('paste');
      } else if (!ctrl && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (selected >= 0) {
          e.preventDefault();
          send('remove', selected);
        }
      } else if (!ctrl && !e.altKey && key === 'f' && selected >= 0) {
        send('focus', num(state.focusId) === selected ? -1 : selected);
      } else if (e.key === 'Escape' && selected >= 0) {
        send('select', -1);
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
