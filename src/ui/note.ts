/**
 * 説明を 2 段に（ADR 0057 §5）：最初の 1 文（head）と続き（rest）に分ける。
 * 文の終わりは日本語の「。」か、英語の「. 」（後ろに空白。小数点では切らない）。括弧（（）・()）の中では切らない。
 * 続きがごく短い（4 文字未満）なら分けない（開くほどの中身がない）
 */
export function splitNote(text: string): { head: string; rest: string } {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '（' || c === '(') depth++;
    else if ((c === '）' || c === ')') && depth > 0) depth--;
    else if (depth === 0 && (c === '。' || (c === '.' && /\s/.test(text[i + 1] ?? '')))) {
      const head = text.slice(0, i + 1);
      const rest = text.slice(i + 1).trim();
      if (rest.length < 4) return { head: text, rest: '' };
      return { head, rest };
    }
  }
  return { head: text, rest: '' };
}
