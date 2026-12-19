import type { ReactNode } from 'react';
import type { TranslateFn } from '../../i18n';
import { sharedContextMenu, type MenuItem } from '../contextMenu';
import { choiceStateClass } from '../primitives';
import { DETAIL_LEVELS, useUiPrefs } from '../uiPrefs';

/**
 * 3D の画面の上の真ん中のツールバー（ADR 0015、電磁界シミュレータの .toolbar と同じ置き方）。
 * いつも使う操作だけを置く（ADR 0057）：シーン ▾（ギャラリー）、元に戻す／やり直し、＋ 置く（▾）、視点の切り替え（サンドボックス）、
 * 視点を戻す、共有、かんたん／くわしく、⚙ 設定、? 操作、隠す。
 * ＋ 置く の ▾ のメニューは右クリックと同じメニューの部品（contextMenu.ts）をボタンの下に開く。
 */

const BUTTON =
  'flex h-8 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-40';
export const toolbarButtonClass = (active = false) => `${BUTTON} ${choiceStateClass(active)}`;

/** ボタンの真下にメニューを開く */
export function openMenuBelow(button: HTMLElement, items: MenuItem[], notFoundLabel: string): void {
  const r = button.getBoundingClientRect();
  const menu = sharedContextMenu();
  menu.notFoundLabel = notFoundLabel;
  menu.show(r.left, r.bottom + 4, items);
}

export function ToolbarGroup({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div role="group" aria-label={label} className="glass pointer-events-auto flex items-center gap-1 rounded-lg p-1">
      {children}
    </div>
  );
}

export interface ToolbarProps {
  t: TranslateFn;
  /** いまのシーンの名前とアイコン（押すとギャラリーを開く） */
  sceneLabel: string;
  sceneIcon: string;
  onOpenGallery: () => void;
  /** 視点の切り替え（サンドボックスだけ） */
  viewSwitch?: ReactNode;
  /** 元に戻す／やり直し（実験が配置の編集を持つときだけ） */
  edit: { canUndo: boolean; canRedo: boolean; run: (action: 'undo' | 'redo') => void } | null;
  /** ＋ 置く のメニュー（物を置ける実験だけ） */
  addMenu: (() => MenuItem[]) | null;
  onResetCamera: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  /** ⋯ メニュー（共有・撮影・シーン情報・HUD 非表示） */
  moreMenu: () => MenuItem[];
}

export function Toolbar({
  t,
  sceneLabel,
  sceneIcon,
  onOpenGallery,
  viewSwitch,
  edit,
  addMenu,
  onResetCamera,
  onOpenSettings,
  onOpenHelp,
  moreMenu,
}: ToolbarProps) {
  const notFound = t('bhShowcase.menu.notFound');
  return (
    <div role="toolbar" aria-label={t('toolbar.label')} className="pointer-events-none flex flex-wrap items-center justify-center gap-1.5">
      <ToolbarGroup>
        <button type="button" className={toolbarButtonClass()} title={t('toolbar.sceneHint')} aria-haspopup="dialog" onClick={onOpenGallery}>
          <span aria-hidden="true">{sceneIcon}</span>
          <span className="max-w-[13rem] truncate">{sceneLabel}</span> ▾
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
      {viewSwitch && <ToolbarGroup label={t('ui.view.label')}>{viewSwitch}</ToolbarGroup>}
      <DetailSwitch t={t} />
      <ToolbarGroup>
        <button type="button" className={toolbarButtonClass()} title={t('hud.resetCamera')} aria-label={t('hud.resetCamera')} onClick={onResetCamera}>
          ↺
        </button>
        <button type="button" className={toolbarButtonClass()} aria-haspopup="dialog" onClick={onOpenSettings} title={t('ui.settings.title')}>
          {t('ui.settings.button')}
        </button>
        <button type="button" className={toolbarButtonClass()} aria-haspopup="dialog" onClick={onOpenHelp} title={t('ui.help.keyNote')}>
          {t('ui.help.button')}
        </button>
        <button
          type="button"
          className={toolbarButtonClass()}
          aria-haspopup="menu"
          aria-label={t('toolbar.more')}
          title={t('toolbar.moreHint')}
          onClick={(e) => openMenuBelow(e.currentTarget, moreMenu(), notFound)}
        >
          ⋯
        </button>
      </ToolbarGroup>
    </div>
  );
}

/**
 * 出す設定の量の切り替え（ADR 0104）：見る・遊ぶ・調べる をツールバーにいつも出す
 * （前は ⚙ 設定の窓の中だけで、切り替えたことに気づきにくかった）
 */
function DetailSwitch({ t }: { t: TranslateFn }) {
  const { detail, setDetail } = useUiPrefs();
  return (
    <ToolbarGroup label={t('ui.detail.label')}>
      {DETAIL_LEVELS.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={detail === d}
          className={toolbarButtonClass(detail === d)}
          title={t(`ui.detail.${d}Hint`)}
          onClick={() => setDetail(d)}
        >
          {t(`ui.detail.${d}`)}
        </button>
      ))}
    </ToolbarGroup>
  );
}
