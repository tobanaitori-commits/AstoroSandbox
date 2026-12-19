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
      expect(c.license).toMatch(/^CC|Public Domain|MIT License|Free use with acknowledgement/);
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
  it('どの区画にも縁の明るさ edge（0〜1）があり、白黒の星雲の写真（ばら星雲）には色がある（ADR 0072）', async () => {
    const atlas = (await import('../public/data/dso-atlas.json')).default as { patches: { eso: string; edge?: number; tint?: number[] }[] };
    for (const p of atlas.patches) {
      expect(typeof p.edge, p.eso).toBe('number');
      expect(p.edge!, p.eso).toBeGreaterThanOrEqual(0);
      expect(p.edge!, p.eso).toBeLessThan(1);
    }
    const rosette = atlas.patches.find((p) => p.eso === 'noao-02190')!;
    expect(rosette.tint?.length).toBe(3);
    expect(rosette.tint![0]).toBeGreaterThan(rosette.tint![1]);
  });
  it('区画は GPU の上限以内でタイル番号が重ならず、どの画像にも出典がありライセンスの一覧に載っている', async () => {
    const { MAX_DSO_PATCHES } = await import('../src/render/raytracer/skyCatalogGpu');
    const atlas = (await import('../public/data/dso-atlas.json')).default;
    const license = (await import('../public/data/LICENSE-SKY-IMAGES.txt?raw')).default as string;
    expect(atlas.patches.length).toBeLessThanOrEqual(MAX_DSO_PATCHES);
    expect(new Set(atlas.patches.map((p) => p.tile)).size).toBe(atlas.patches.length);
    // 区画はアトラスの中にあり、互いに重ならない（画素の単位で）
    const boxes = atlas.patches.map((p) => {
      const [u0, v0, du, dv] = p.rect;
      const x = Math.round(u0 * atlas.width);
      const y = Math.round((1 - v0 - dv) * atlas.height);
      expect(Math.round(du * atlas.width), p.eso).toBe(p.px);
      expect(Math.round(dv * atlas.height), p.eso).toBe(p.px);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + p.px).toBeLessThanOrEqual(atlas.width);
      expect(y + p.px).toBeLessThanOrEqual(atlas.height);
      return { x, y, s: p.px };
    });
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        const A = boxes[a];
        const B = boxes[b];
        const overlap = A.x < B.x + B.s && B.x < A.x + A.s && A.y < B.y + B.s && B.y < A.y + A.s;
        expect(overlap, `${atlas.patches[a].eso} / ${atlas.patches[b].eso}`).toBe(false);
      }
    }
    // 空のマスの索引からあふれない
    const { dsoSkyIndex } = await import('../src/physics/starCatalog');
    expect(dsoSkyIndex(atlas.patches).overflow).toBe(0);
    for (const p of atlas.patches) {
      expect(p.credit.length, p.eso).toBeGreaterThan(0);
      expect(license, p.eso).toContain(`${p.eso}: ${p.name} — credit: ${p.credit}`);
      expect(p.credit, p.eso).not.toMatch(/&amp;|&#/);
    }
  });
});
