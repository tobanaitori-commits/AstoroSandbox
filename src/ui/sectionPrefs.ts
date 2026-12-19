/**
 * 右のパネルの折りたたみ（Section）の開閉をブラウザに覚える（ADR 0088）。
 * 表示だけの好みで、シーンの状態は変えない。キーは 'body.orbit' のような区画の名前
 */
export type SectionPrefs = Readonly<Record<string, boolean>>;

export const SECTION_PREFS_KEY = 'astro-ui-sections';

export function parseSectionPrefs(stored: string | null): SectionPrefs {
  if (!stored) return {};
  try {
    const v: unknown = JSON.parse(stored);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'boolean') out[k] = x;
    return out;
  } catch {
    return {};
  }
}

export function isSectionOpen(prefs: SectionPrefs, id: string, defaultOpen: boolean): boolean {
  return prefs[id] ?? defaultOpen;
}

export function withSection(prefs: SectionPrefs, id: string, open: boolean): SectionPrefs {
  return { ...prefs, [id]: open };
}
