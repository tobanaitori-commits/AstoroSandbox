import type { ReactNode } from 'react';
import type { TranslateFn } from '../../i18n';
import { sharedContextMenu, type MenuItem } from '../contextMenu';

/**
 * 3D の画面の上の真ん中のツールバー（ADR 0015、電磁界シミュレータの .toolbar と同じ置き方）。
 * いつも使う操作だけを置く：実験の切り替え（▾）、元に戻す／やり直し、＋ 置く（▾）、視点を戻す、共有、HUD を隠す。
 * ▾ のメニューは右クリックと同じメニューの部品（contextMenu.ts）をボタンの下に開く。
 */

const BUTTON =
  'flex h-7 items-center gap-1 whitespace-nowrap rounded border px-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40';
export const toolbarButtonClass = (active = false) =>
  `${BUTTON} ${
    active
      ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100'
      : 'border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-500 hover:text-slate-100'
  }`;

/** ボタンの真下にメニューを開く */
export function openMenuBelow(button: HTMLElement, items: MenuItem[], notFoundLabel: string): void {
  const r = button.getBoundingClientRect();
  const menu = sharedContextMenu();
  menu.notFoundLabel = notFoundLabel;
  menu.show(r.left, r.bottom + 4, items);
}

export function ToolbarGroup({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div role="group" aria-label={label} className="pointer-events-auto flex items-center gap-1 rounded-md bg-slate-950/40 p-0.5 shadow-lg">
      {children}
    </div>
  );
}

export interface ToolbarProps {
  t: TranslateFn;
  experimentLabel: string;
  experimentMenu: () => MenuItem[];
  /** 元に戻す／やり直し（実験が配置の編集を持つときだけ） */
  edit: { canUndo: boolean; canRedo: boolean; run: (action: 'undo' | 'redo') => void } | null;
  /** ＋ 置く のメニュー（物を置ける実験だけ） */
  addMenu: (() => MenuItem[]) | null;
  onResetCamera: () => void;
  share: ReactNode;
  onHide: () => void;
}

export function Toolbar({ t, experimentLabel, experimentMenu, edit, addMenu, onResetCamera, share, onHide }: ToolbarProps) {
  const notFound = t('bhShowcase.menu.notFound');
  return (
    <div role="toolbar" aria-label={t('toolbar.label')} className="pointer-events-none flex flex-wrap items-center justify-center gap-2">
      <ToolbarGroup>
        <button
          type="button"
          className={toolbarButtonClass()}
          title={t('toolbar.experimentHint')}
          aria-haspopup="menu"
          onClick={(e) => openMenuBelow(e.currentTarget, experimentMenu(), notFound)}
        >
          <span className="max-w-[16rem] truncate">{experimentLabel}</span> ▾
        </button>
      </ToolbarGroup>
      {(edit || addMenu) && (
        <ToolbarGroup>
          {edit && (
            <>
              <button
                type="button"
                className={toolbarButtonClass()}
                disabled={!edit.canUndo}
                onClick={() => edit.run('undo')}
                title={`${t('bhShowcase.menu.undo')} (Ctrl+Z)`}
                aria-label={t('bhShowcase.menu.undo')}
              >
                ↶
              </button>
              <button
                type="button"
                className={toolbarButtonClass()}
                disabled={!edit.canRedo}
                onClick={() => edit.run('redo')}
                title={`${t('bhShowcase.menu.redo')} (Ctrl+Y)`}
                aria-label={t('bhShowcase.menu.redo')}
              >
                ↷
              </button>
            </>
          )}
          {addMenu && (
            <button
              type="button"
              className={toolbarButtonClass()}
              aria-haspopup="menu"
              title={t('toolbar.addHint')}
              onClick={(e) => openMenuBelow(e.currentTarget, addMenu(), notFound)}
            >
              ＋ {t('toolbar.add')} ▾
            </button>
          )}
        </ToolbarGroup>
      )}
      <ToolbarGroup>
        <button type="button" className={toolbarButtonClass()} onClick={onResetCamera}>
          {t('hud.resetCamera')}
        </button>
        {share}
        <button type="button" className={toolbarButtonClass()} onClick={onHide} title={`${t('hud.hideHud')}`}>
          {t('toolbar.hide')}
        </button>
      </ToolbarGroup>
    </div>
  );
}
