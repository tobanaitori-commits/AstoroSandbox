import type { ReactNode } from 'react';

/** HUD 共通の小さな UI 部品（Hud.tsx・CapturePanel.tsx で共有） */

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
      className={`pointer-events-auto rounded-md border border-slate-700/70 bg-slate-950/80 p-3 shadow-lg backdrop-blur-sm ${className}`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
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
      className={`rounded border px-2 py-1 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-cyan-400/80 bg-cyan-900/50 text-cyan-100'
          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100'
      }`}
    >
      {children}
    </button>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-slate-500 first:mt-0">{children}</h3>;
}
