/** 操作の説明の 1 項目（キーと説明） */
export interface HintItem {
  keys: string;
  desc: string;
}

/**
 * 操作の説明（i18n の app.controlsHint*）を項目に分ける（ADR 0057 §6）。
 * 項目の区切りは「／」（日本語）か「 / 」（英語）、キーと説明の区切りは最初の「：」か「: 」
 */
export function splitHint(text: string): HintItem[] {
  return text
    .split(/\s*／\s*|\s+\/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      const m = /^(.+?)(?:：|:\s)(.*)$/.exec(s);
      return m ? { keys: m[1].trim(), desc: m[2].trim() } : { keys: s, desc: '' };
    });
}

/** 複数の操作の説明をまとめる：同じキーは 1 つにし、長い（くわしい）説明を残す。並びは最初に出た順 */
export function mergeHints(lists: readonly (readonly HintItem[])[]): HintItem[] {
  const out: HintItem[] = [];
  for (const list of lists) {
    for (const it of list) {
      const i = out.findIndex((x) => x.keys === it.keys);
      if (i < 0) out.push({ ...it });
      else if (it.desc.length > out[i].desc.length) out[i] = { ...it };
    }
  }
  return out;
}
