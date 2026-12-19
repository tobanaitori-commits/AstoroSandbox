import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { TranslateFn } from '../../i18n';

/**
 * 左のエクスプローラー（ADR 0055 追記 3、ユーザーの要望 2026-12-12）：天体の一覧の木を常に見えるところに。
 * 右のパネル（SidePanel）は選んだ天体の中身、左は「場面に何があるか」。
 * - 右の端の「◂」で畳み、畳むと左上に「▸」のボタンだけが残る。E キーでも出し入れ。
 * - 右の端の取っ手で幅を変える（ダブルクリックで既定の幅）。開閉・幅はブラウザに覚えておく。
 * - 地表・光球に立つあいだ（autoHide）は畳む（覚えた開閉は変えない。立っているあいだに開けばそのあいだは開いたまま）。
 */

const COLLAPSED_KEY = 'astro-explorer-collapsed';
const WIDTH_KEY = 'astro-explorer-width';
export const EXPLORER_WIDTH_DEFAULT = 220;
const EXPLORER_WIDTH_MIN = 170;
const EXPLORER_WIDTH_MAX = 420;
/** 畳んだときに残るボタンの幅 [px]（「▸ 天体」の文字が入る幅） */
export const EXPLORER_COLLAPSED_WIDTH = 76;

export function clampExplorerWidth(w: number): number {
  return Math.round(Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, w)));
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 覚えられないだけ
  }
}

/** 畳むか：立っているあいだの開閉（override）があればそれ、なければ覚えた開閉か立っているか */
export function explorerCollapsed(saved: boolean, autoHide: boolean, override: boolean | null): boolean {
  return override ?? (saved || autoHide);
}

export interface ExplorerLayout {
  width: number;
  collapsed: boolean;
  /** 左のエクスプローラーが実際にふさいでいる幅 [px]（出さないときは 0） */
  occupied: number;
  setWidth: (w: number, remember: boolean) => void;
  toggle: () => void;
}

/**
 * 立っていて畳む場面でも、シーンを開いた直後はシーンの説明と見どころを読めるよう開く（ADR 0088）。
 * openScene：開いたシーン、sceneKey：いまのシーン。自分で畳んだまま覚えている（saved）ときは開かない
 */
export function sceneOpenOverride(openScene: string | null, sceneKey: string): boolean | null {
  return openScene !== null && sceneKey !== '' && openScene === sceneKey ? false : null;
}

/** enabled：エクスプローラーを出すか（sandbox だけ）。autoHide：地表・光球に立つあいだ畳む。sceneKey：開いたシーン（変わったら一度開く） */
export function useExplorerLayout(enabled: boolean, autoHide: boolean, sceneKey = ''): ExplorerLayout {
  const [width, setW] = useState(() => {
    const v = Number(load(WIDTH_KEY));
    return clampExplorerWidth(v > 0 ? v : EXPLORER_WIDTH_DEFAULT);
  });
  const [saved, setSaved] = useState(() => load(COLLAPSED_KEY) === '1');
  // 立っているあいだだけの開閉（立つ・降りるたびに消す）
  const [override, setOverride] = useState<boolean | null>(null);
  // シーンを開いたら一度開く。地上から宇宙へ出たら、その後は立つたびに畳む決まりに戻す
  const [openScene, setOpenScene] = useState<string | null>(null);
  useEffect(() => {
    setOverride(null);
    if (!autoHide) setOpenScene(null);
  }, [autoHide]);
  useEffect(() => {
    if (sceneKey !== '' && !saved) setOpenScene(sceneKey);
    // saved は読むだけ：シーンが変わったときだけ動かす
  }, [sceneKey]);
  const collapsed = explorerCollapsed(saved, autoHide, override ?? sceneOpenOverride(openScene, sceneKey));
  const setWidth = useCallback((w: number, remember: boolean) => {
    const px = clampExplorerWidth(w);
    setW(px);
    if (remember) save(WIDTH_KEY, px === EXPLORER_WIDTH_DEFAULT ? null : String(px));
  }, []);
  const toggle = useCallback(() => {
    if (autoHide) {
      setOverride(!collapsed);
      return;
    }
    setSaved(!collapsed);
    save(COLLAPSED_KEY, !collapsed ? '1' : null);
  }, [autoHide, collapsed]);
  // E キーで出し入れ（入力中は除く）
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.key === 'e' || e.key === 'E') toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, toggle]);
  return { width, collapsed, occupied: !enabled ? 0 : collapsed ? EXPLORER_COLLAPSED_WIDTH : width, setWidth, toggle };
}

export function Explorer({ layout, title, t, children }: { layout: ExplorerLayout; title: string; t: TranslateFn; children: ReactNode }) {
  const pointer = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  if (layout.collapsed) {
    return (
      <button
        type="button"
        onClick={layout.toggle}
        title={t('hud.explorer.expand')}
        aria-label={t('hud.explorer.expand')}
        className="pointer-events-auto absolute left-0 top-0 h-9 rounded-br-md border-b border-r border-slate-600 bg-slate-900/90 text-sm text-slate-200 hover:border-cyan-400/70 hover:text-white"
        style={{ width: EXPLORER_COLLAPSED_WIDTH }}
      >
        ▸ {t('hud.explorer.expandShort')}
      </button>
    );
  }

  return (
    <aside
      aria-label={t('hud.explorer.label')}
      className="pointer-events-auto absolute bottom-0 left-0 top-0 flex flex-col border-r border-slate-700/70 bg-slate-950/85 shadow-lg backdrop-blur-sm"
      style={{ width: layout.width }}
    >
      {/* 右の端の取っ手：ドラッグで幅を変える、ダブルクリックで既定の幅 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('hud.explorer.resize')}
        title={t('hud.explorer.resize')}
        className={`absolute -right-1 bottom-0 top-0 z-10 w-2 cursor-col-resize ${dragging ? 'bg-cyan-400/40' : 'hover:bg-cyan-400/20'}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (e.pointerId === pointer.current) layout.setWidth(e.clientX, false);
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== pointer.current) return;
          pointer.current = null;
          setDragging(false);
          layout.setWidth(e.clientX, true);
        }}
        onPointerCancel={() => {
          pointer.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => layout.setWidth(EXPLORER_WIDTH_DEFAULT, true)}
      />
      <div className="flex h-8 shrink-0 items-center border-b border-slate-700/70 bg-slate-900/80 pl-2">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-200">{title}</h2>
        <button
          type="button"
          onClick={layout.toggle}
          title={t('hud.explorer.collapse')}
          aria-label={t('hud.explorer.collapse')}
          className="h-8 w-8 shrink-0 border-l border-slate-700/70 text-xs text-slate-400 hover:text-slate-100"
        >
          ◂
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2">{children}</div>
    </aside>
  );
}
