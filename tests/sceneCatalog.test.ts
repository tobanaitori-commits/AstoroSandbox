import { describe, expect, it } from 'vitest';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';
import { LEGACY_SANDBOX_PRESET_IDS, SANDBOX_PRESET_GROUPS, SANDBOX_PRESET_IDS } from '../src/experiments/sandbox/params';
import { CHALLENGES, EXPERIMENT_IDS, experimentEntries, presetIcon, galleryGroups } from '../src/ui/sceneCatalog';

const get = (dict: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);

describe('シーンのギャラリー（ADR 0057 §11・12）', () => {
  it('すべてのプリセットにアイコンがあり、ギャラリーと互換専用プリセットで重複なく全体を構成する', () => {
    const shown = galleryGroups().flatMap((g) => g.ids);
    const shownSet = new Set(shown);
    expect(shownSet.size).toBe(shown.length);
    for (const id of SANDBOX_PRESET_IDS) {
      expect(presetIcon(id).length, id).toBeGreaterThan(0);
    }
    for (const id of LEGACY_SANDBOX_PRESET_IDS) {
      expect(shownSet.has(id), id).toBe(false);
    }
    const partition = [...shown, ...LEGACY_SANDBOX_PRESET_IDS];
    expect(new Set(partition).size).toBe(SANDBOX_PRESET_IDS.length);
    expect([...partition].sort()).toEqual([...SANDBOX_PRESET_IDS].sort());
    expect(galleryGroups().map((g) => g.id)).toEqual(SANDBOX_PRESET_GROUPS.map((g) => g.id));
  });
  it('実験の並び：サンドボックスが先頭、開発用は最後で「くわしく」のときだけ', () => {
    const all = experimentEntries(true);
    expect(all[0].id).toBe('sandbox');
    expect(all[all.length - 1]).toEqual(expect.objectContaining({ id: 'phase0-spike', kind: 'dev' }));
    expect(all.map((e) => e.id).sort()).toEqual([...EXPERIMENT_IDS].sort());
    expect(experimentEntries(false).some((e) => e.kind === 'dev')).toBe(false);
  });
  it('やってみよう：プリセットが表示一覧に実在し、文言が ja・en にある', () => {
    const shown = new Set(galleryGroups().flatMap((g) => g.ids));
    expect(CHALLENGES.length).toBeGreaterThanOrEqual(6);
    for (const c of CHALLENGES) {
      expect(shown.has(c.preset), c.id).toBe(true);
      for (const dict of [ja, en]) {
        expect(typeof get(dict, `ui.challenges.${c.id}.title`), c.id).toBe('string');
        expect(typeof get(dict, `ui.challenges.${c.id}.hint`), c.id).toBe('string');
      }
    }
  });
  it('実験の名前に開発の段階名（Phase）を出さない', () => {
    for (const dict of [ja, en]) {
      for (const [k, v] of Object.entries(dict.experiments.selector)) expect(v as string, k).not.toMatch(/Phase/);
    }
  });
  it('信頼度バッジは日本語に訳す', () => {
    expect(Object.values(ja.badgeLevels)).toEqual(['観測', '確立', '近似', '演出', '理論']);
  });
});
