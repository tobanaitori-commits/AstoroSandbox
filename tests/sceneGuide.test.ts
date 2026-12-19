import { describe, expect, it } from 'vitest';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';
import { SANDBOX_PRESET_IDS } from '../src/experiments/sandbox/params';

/** 左のメニューの「このシーン」（ADR 0088）：どのプリセットにも説明と、2 つ以上の見どころがある */
describe('シーンの説明と見どころ', () => {
  for (const [lang, dict] of [
    ['ja', ja],
    ['en', en],
  ] as const) {
    const presets = (dict as unknown as { sandbox: { presets: Record<string, { title: string; desc: string; look?: string }> } }).sandbox.presets;
    it(`${lang}: すべてのプリセットに題・説明・見どころ`, () => {
      for (const id of SANDBOX_PRESET_IDS) {
        const p = presets[id];
        expect(p, id).toBeDefined();
        expect(p.title.trim(), id).not.toBe('');
        expect(p.desc.trim(), id).not.toBe('');
        const lines = (p.look ?? '').split('\n').filter((x) => x.trim() !== '');
        expect(lines.length, id).toBeGreaterThanOrEqual(2);
      }
    });
  }
  it('日本語と英語で見どころの行の数が同じ', () => {
    const count = (d: unknown, id: string) =>
      ((d as { sandbox: { presets: Record<string, { look: string }> } }).sandbox.presets[id].look ?? '').split('\n').filter((x) => x.trim() !== '').length;
    for (const id of SANDBOX_PRESET_IDS) expect(count(ja, id), id).toBe(count(en, id));
  });
});
