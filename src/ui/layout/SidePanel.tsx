import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { TranslateFn } from '../../i18n';

/**
 * 右の設定のパネル（ADR 0015、電磁界シミュレータの #side と同じ置き方）。
 * - 右端に貼り付け、上にタブ。タブの右端の「▸」で畳み、畳むと右上に「◂」のボタンだけが残る。
 * - 左の端の取っ手で幅を変える（ダブルクリックで既定の幅）。開閉・幅・選んだタブはブラウザに覚えておく。
 * - ツールバーと時間制御の帯は、このパネルがふさぐ幅（occupied）で右の端を決める。
 */

const COLLAPSED_KEY = 'astro-side-collapsed';
const WIDTH_KEY = 'astro-side-width';
const TAB_KEY = 'astro-side-tab';
export const SIDE_WIDTH_DEFAULT = 320;
const SIDE_WIDTH_MIN = 280;
/** 畳んだときに残るボタンの幅 [px]（「◂ パネル」の文字が入る幅、ADR 0057） */
export const SIDE_COLLAPSED_WIDTH = 84;

/**
 * 選ぶ天体が変わったときに右のパネルを開くか（ADR 0057 §10）。prev は前の選択（null は最初の読み込み）、負の数・NaN は選んでいない。
 * 選ぶのをやめたときは畳まない（続けて操作したいときに勝手に閉じないように）
 */
export function shouldOpenOnSelect(prev: number | null, next: number): boolean {
  if (prev === null) return false;
  if (!(next >= 0)) return false;
  return next !== prev;
}

function widthMax(): number {
  return Math.max(SIDE_WIDTH_MIN, Math.min(640, Math.round(window.innerWidth * 0.6)));
}

export function clampSideWidth(w: number): number {
  return Math.round(Math.min(widthMax(), Math.max(SIDE_WIDTH_MIN, w)));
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

export interface SideLayout {
  width: number;
  collapsed: boolean;
  /** 右のパネルが実際にふさいでいる幅 [px] */
  occupied: number;
  setWidth: (w: number, remember: boolean) => void;
  setCollapsed: (c: boolean) => void;
  /** 選んでいるタブ（外から「天体」タブに切り替えられるように、ここに持つ） */
  tabId: string | null;
  setTabId: (id: string) => void;
}

export function useSideLayout(): SideLayout {
  const [width, setW] = useState(() => {
    const v = Number(load(WIDTH_KEY));
    return clampSideWidth(v > 0 ? v : SIDE_WIDTH_DEFAULT);
  });
  // 初めて開いたとき（覚えた値がない）は畳んでおき、3D の画面を広く（ADR 0057 §10）
  const [collapsed, setC] = useState(() => {
    const v = load(COLLAPSED_KEY);
    return v === null ? true : v === '1';
  });
  const [tabId, setT] = useState<string | null>(() => load(TAB_KEY));
  const setTabId = useCallback((id: string) => {
    setT(id);
    save(TAB_KEY, id);
  }, []);
  const setWidth = useCallback((w: number, remember: boolean) => {
    const px = clampSideWidth(w);
    setW(px);
    if (remember) save(WIDTH_KEY, px === SIDE_WIDTH_DEFAULT ? null : String(px));
  }, []);
  const setCollapsed = useCallback((c: boolean) => {
    setC(c);
    save(COLLAPSED_KEY, c ? '1' : '0');
  }, []);
  // 画面を狭めたら上限に収める
  useEffect(() => {
    const onResize = () => setW((w) => clampSideWidth(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return { width, collapsed, occupied: collapsed ? SIDE_COLLAPSED_WIDTH : width, setWidth, setCollapsed, tabId, setTabId };
}

export interface SideTab {
  id: string;
  label: string;
  content: ReactNode;
}

export function SidePanel({ layout, tabs, t }: { layout: SideLayout; tabs: readonly SideTab[]; t: TranslateFn }) {
  const pointer = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const active = tabs.find((x) => x.id === layout.tabId) ?? tabs[0];
  const selectTab = layout.setTabId;

  if (layout.collapsed) {
    return (
      <button
        type="button"
        onClick={() => layout.setCollapsed(false)}
        title={t('hud.side.expand')}
        aria-label={t('hud.side.expand')}
        className="pointer-events-auto absolute right-0 top-0 h-9 rounded-bl-md border-b border-l border-slate-600 bg-slate-900/90 text-sm text-slate-200 hover:border-cyan-400/70 hover:text-white"
        style={{ width: SIDE_COLLAPSED_WIDTH }}
      >
        ◂ {t('hud.side.expandShort')}
      </button>
    );
  }

  return (
    <aside
      aria-label={t('hud.side.label')}
      className="pointer-events-auto absolute bottom-0 right-0 top-0 flex flex-col border-l border-slate-700/70 bg-slate-950/85 shadow-lg backdrop-blur-sm"
      style={{ width: layout.width }}
    >
      {/* 左の端の取っ手：ドラッグで幅を変える、ダブルクリックで既定の幅 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('hud.side.resize')}
        title={t('hud.side.resize')}
        className={`absolute -left-1 bottom-0 top-0 z-10 w-2 cursor-col-resize ${dragging ? 'bg-cyan-400/40' : 'hover:bg-cyan-400/20'}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (e.pointerId === pointer.current) layout.setWidth(window.innerWidth - e.clientX, false);
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== pointer.current) return;
          pointer.current = null;
          setDragging(false);
          layout.setWidth(window.innerWidth - e.clientX, true);
        }}
        onPointerCancel={() => {
          pointer.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => layout.setWidth(SIDE_WIDTH_DEFAULT, true)}
      />
      <div className="flex shrink-0 border-b border-slate-700/70 bg-slate-900/80">
        <div role="tablist" className="flex min-w-0 flex-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === active?.id}
              onClick={() => selectTab(tab.id)}
              className={`h-9 min-w-0 flex-1 whitespace-nowrap border-b-2 border-r border-r-slate-800 px-0.5 text-xs transition-colors last:border-r-0 ${
                tab.id === active?.id
                  ? 'border-cyan-400 bg-cyan-950/30 text-slate-100'
                  : 'border-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => layout.setCollapsed(true)}
          title={t('hud.side.collapse')}
          aria-label={t('hud.side.collapse')}
          className="h-9 w-8 shrink-0 border-l border-slate-700/70 text-xs text-slate-400 hover:text-slate-100"
        >
          ▸
        </button>
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2">
        {active?.content}
      </div>
    </aside>
  );
}
