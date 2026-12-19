import { useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { splitNote } from './note';
import { isSectionOpen, parseSectionPrefs, SECTION_PREFS_KEY, withSection, type SectionPrefs } from './sectionPrefs';
import { levelAtLeast, useUiPrefs, type DetailLevel } from './uiPrefs';

/** HUD 共通の小さな UI 部品（Hud.tsx・CapturePanel.tsx で共有） */

/**
 * 選ばれているかの見た目（ADR 0103 追記）：どちらも半透明のガラス（btn-glass）。選ばれたものは水色を薄く透かして縁と字を光らせる。
 * ツールバー・時間の帯・ToggleButton で同じものを使う
 */
export function choiceStateClass(active: boolean): string {
  return active
    ? 'btn-glass-on font-semibold'
    : 'btn-glass text-slate-300 hover:border-cyan-200/30 hover:text-white hover:brightness-125';
}

export function Panel({
  title,
  children,
  className = '',
  action,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <section
      className={`glass pointer-events-auto rounded-lg p-3 ${className}`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-200">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ToggleButton({
  active,
  onClick,
  children,
  disabled = false,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md border px-2 py-1 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${choiceStateClass(active)}`}
    >
      {children}
    </button>
  );
}

/**
 * 一回の操作のボタン（ADR 0057 §3）：円軌道にする・コピー・打ち出すなど。入り切りの ToggleButton と見た目を分ける
 * （角の丸い塗りのボタン。押しても「選ばれた」状態にはならない）
 */
export function ActionButton({
  onClick,
  children,
  disabled = false,
  title,
}: {
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="btn-glass rounded-md border px-3 py-1 text-xs text-slate-100 transition hover:border-cyan-200/40 hover:text-white hover:brightness-125 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** 危ない操作のボタン（ADR 0057 §3）：削除など。赤い枠。列の右端に離して置く（ml-auto） */
export function DangerButton({ onClick, children, title, disabled = false }: { onClick: () => void; children: ReactNode; title?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className="ml-auto rounded-md disabled:cursor-not-allowed disabled:opacity-40 border border-rose-500/60 bg-rose-950/40 px-3 py-1 text-xs text-rose-200 transition-colors hover:border-rose-400 hover:bg-rose-900/60"
    >
      {children}
    </button>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:mt-0">{children}</h3>;
}

/**
 * 説明の文（ADR 0057 §5）：最初の 1 文だけを出し、続きは「もっと見る」で開く。文字列でない中身はそのまま出す
 */
export function Note({ children, className = 'mt-1' }: { children: ReactNode; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const base = `${className} text-[11px] leading-snug text-slate-400`;
  if (typeof children !== 'string') return <p className={base}>{children}</p>;
  const { head, rest } = splitNote(children);
  return (
    <p className={base}>
      {head}
      {rest !== '' && (
        <>
          {open && <> {rest}</>}{' '}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="whitespace-nowrap text-sky-300/90 underline decoration-dotted underline-offset-2 hover:text-sky-200"
          >
            {t(open ? 'ui.note.less' : 'ui.note.more')}
          </button>
        </>
      )}
    </p>
  );
}

/**
 * 入り切りのチェックボックス（ユーザーの指摘 2026-12-11「表示/非表示はチェックボックスにした方が分かりやすい」）。
 * 選択肢から 1 つを選ぶもの・操作のボタンは ToggleButton のまま
 */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: () => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex cursor-pointer select-none items-center gap-1.5 rounded px-1 py-0.5 text-xs text-slate-200 hover:bg-slate-800/60 ${
        disabled ? 'cursor-not-allowed opacity-40' : ''
      }`}
    >
      <input type="checkbox" className="h-4 w-4 accent-cyan-400" checked={checked} disabled={disabled} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

const sectionStore: { prefs: SectionPrefs | null } = { prefs: null };
function loadSectionPrefs(): SectionPrefs {
  if (sectionStore.prefs) return sectionStore.prefs;
  try {
    sectionStore.prefs = parseSectionPrefs(localStorage.getItem(SECTION_PREFS_KEY));
  } catch {
    sectionStore.prefs = {};
  }
  return sectionStore.prefs;
}
function saveSectionPrefs(prefs: SectionPrefs): void {
  sectionStore.prefs = prefs;
  try {
    localStorage.setItem(SECTION_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 覚えられないだけ
  }
}

/**
 * 区画の左の色の帯（ユーザーの要望 2026-12-18「折り畳める単位で左に色を」）。区画の id の最後の語で色を決め、
 * どのタブでも同じ種類の区画は同じ色にする（基本 = 空色、軌道 = 琥珀、見た目 = 紫、観測地・環境 = 緑系、表示 = 藍など）。
 * Tailwind はクラス名をそのまま探すので、文字列は組み立てずに全部書く
 */
const SECTION_TONE: Readonly<Record<string, string>> = {
  basic: 'border-l-sky-400/80',
  numbers: 'border-l-slate-400/70',
  experiment: 'border-l-slate-400/70',
  orbit: 'border-l-amber-400/80',
  evolution: 'border-l-orange-400/80',
  spin: 'border-l-teal-400/80',
  ring: 'border-l-yellow-300/80',
  atmo: 'border-l-cyan-300/80',
  mag: 'border-l-fuchsia-400/80',
  bhDisk: 'border-l-violet-400/80',
  observer: 'border-l-rose-400/80',
  look: 'border-l-violet-400/80',
  spaceWeather: 'border-l-orange-500/80',
  rlof: 'border-l-rose-400/80',
  scene: 'border-l-sky-400/80',
  site: 'border-l-emerald-400/80',
  env: 'border-l-teal-400/80',
  goto: 'border-l-amber-400/80',
  scope: 'border-l-cyan-400/80',
  overlay: 'border-l-emerald-400/80',
  sky: 'border-l-indigo-400/80',
  aids: 'border-l-sky-400/80',
  band: 'border-l-fuchsia-400/80',
  observe: 'border-l-lime-400/80',
  guide: 'border-l-amber-300/90',
  bodies: 'border-l-sky-400/80',
};
export function sectionTone(id: string): string {
  const key = id.slice(id.lastIndexOf('.') + 1);
  return SECTION_TONE[key] ?? 'border-l-slate-500/70';
}

/**
 * 畳める区画（ADR 0088）：右のパネルの設定を「基本」「軌道」「見た目」などのまとまりに分け、見出しを押して開け閉めする。
 * 開閉は id ごとにブラウザに覚える。summary は畳んだときも見出しの右に出す短い要約（今の値など）
 */
export function Section({
  id,
  title,
  defaultOpen = true,
  summary,
  children,
}: {
  id: string;
  title: ReactNode;
  defaultOpen?: boolean;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => isSectionOpen(loadSectionPrefs(), id, defaultOpen));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    saveSectionPrefs(withSection(loadSectionPrefs(), id, next));
  };
  return (
    <section className={`mt-2 rounded-lg border border-l-4 border-white/[0.07] bg-slate-900/45 first:mt-0 ${sectionTone(id)}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-slate-100 hover:bg-slate-800/60"
      >
        <span className={`inline-block w-3 text-[10px] text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
        <span className="flex-1">{title}</span>
        {summary !== undefined && <span className="truncate text-[11px] font-normal text-slate-400">{summary}</span>}
      </button>
      {open && <div className="border-t border-white/[0.06] px-2 pb-2 pt-1">{children}</div>}
    </section>
  );
}

/**
 * 決まった値から 1 つを選ぶドロップダウン（ユーザーの指摘 2026-12-18「こういうのはドロップダウンで良い」、ADR 0088 追記）：
 * 代表的な質量・進化段階・観測地などのプリセット。今の値がどれにも当たらないとき（value = ''）は placeholder を出す
 */
export function PresetSelect({
  label,
  value,
  options,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="mt-2 block text-[11px] text-slate-400">
      {label}
      <select
        aria-label={label}
        className="mt-0.5 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
        value={value}
        onChange={(e) => {
          if (e.target.value !== '') onChange(e.target.value);
        }}
      >
        <option value="" disabled>
          {placeholder}
        </option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * 隠している設定の案内（ADR 0104 追記 2、ユーザーの指摘 2026-12-20「最小設定にしていると『これだけしか出来ないのか』と離脱されるかも」）：
 * いまの段が min より下のとき、隠した場所に「ここで何ができるか」と、その段へ切り替えるボタンを出す
 */
export function MoreHint({ min, textKey }: { min: DetailLevel; textKey: string }) {
  const { t } = useI18n();
  const { detail, setDetail } = useUiPrefs();
  if (levelAtLeast(detail, min)) return null;
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-dashed border-cyan-300/30 bg-cyan-400/5 px-2.5 py-2">
      <p className="min-w-0 flex-1 text-[11px] leading-snug text-slate-300">
        <span aria-hidden="true">✨ </span>
        {t(textKey)}
      </p>
      <button
        type="button"
        onClick={() => setDetail(min)}
        title={t(`ui.detail.${min}Hint`)}
        className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] transition ${choiceStateClass(false)}`}
      >
        {t('ui.detail.switchTo', { level: t(`ui.detail.${min}`) })}
      </button>
    </div>
  );
}
