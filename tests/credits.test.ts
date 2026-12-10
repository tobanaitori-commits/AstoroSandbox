// アプリ内のクレジット（外部のデータ・画像の出典と使用許諾）
import { describe, expect, it } from 'vitest';
import { DATA_CREDITS } from '../src/data/credits';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';

// public/data/ のファイル（Vite のグロブ。読み込みはしない）
const PUBLIC_FILES = Object.keys(import.meta.glob('../public/data/*', { query: '?url' })).map((k) => k.replace('../public/data/', ''));
const lookup = (dict: unknown, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);

describe('DATA_CREDITS', () => {
  it('同梱したファイルごとに出典・使用許諾・URL があり、ファイルが実在する', () => {
    expect(DATA_CREDITS.length).toBeGreaterThan(0);
    for (const c of DATA_CREDITS) {
      expect(c.attribution.length).toBeGreaterThan(0);
      expect(c.license).toMatch(/^CC|Public Domain/);
      expect(c.url).toMatch(/^https:\/\//);
      for (const f of c.files) expect(PUBLIC_FILES, f).toContain(f);
    }
  });
  it('説明は日英の両方にある', () => {
    for (const c of DATA_CREDITS) {
      expect(typeof lookup(ja, `credits.items.${c.id}`), c.id).toBe('string');
      expect(typeof lookup(en, `credits.items.${c.id}`), c.id).toBe('string');
    }
  });
});

describe('深宇宙天体の画像のアトラス（public/data/dso-atlas.json）', () => {
  it('区画は GPU の上限以内でタイル番号が重ならず、どの画像にも出典がありライセンスの一覧に載っている', async () => {
    const { MAX_DSO_PATCHES } = await import('../src/render/raytracer/skyCatalogGpu');
    const atlas = (await import('../public/data/dso-atlas.json')).default;
    const license = (await import('../public/data/LICENSE-SKY-IMAGES.txt?raw')).default as string;
    expect(atlas.patches.length).toBeLessThanOrEqual(MAX_DSO_PATCHES);
    expect(atlas.patches.length).toBeLessThanOrEqual(atlas.gridX * atlas.gridY);
    expect(new Set(atlas.patches.map((p) => p.tile)).size).toBe(atlas.patches.length);
    for (const p of atlas.patches) {
      expect(p.credit.length, p.eso).toBeGreaterThan(0);
      expect(license, p.eso).toContain(`${p.eso}: ${p.name} — credit: ${p.credit}`);
    }
  });
});
