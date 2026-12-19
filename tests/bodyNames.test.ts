import { describe, expect, it } from 'vitest';
import { JA_BODY_NAME_KEYS, displayBodyName } from '../src/i18n/bodyNames';

/** シーン・天体暦のデータにある天体の名前（"name": "…"） */
const DATA = import.meta.glob(['../src/data/scenes/*.json', '../src/data/ephem/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SOLAR = Object.values(import.meta.glob('../src/world/solarSystem.ts', { query: '?raw', import: 'default', eager: true }))[0] as string;

function dataNames(): Set<string> {
  const out = new Set<string>();
  for (const text of Object.values(DATA)) for (const m of text.matchAll(/"name": ?"([^"]+)"/g)) out.add(m[1]);
  return out;
}

describe('天体の名前の日本語（ユーザーの要望 2026-12-12）', () => {
  it('日本語では置き換え、英語ではそのまま', () => {
    expect(displayBodyName('Earth', 'ja')).toBe('地球');
    expect(displayBodyName('Earth', 'en')).toBe('Earth');
    expect(displayBodyName('1P/Halley', 'ja')).toBe('ハレー彗星（1P）');
  });
  it('表にない名前（ユーザーが付けた名前）はそのまま', () => {
    expect(displayBodyName('わたしの惑星', 'ja')).toBe('わたしの惑星');
  });
  it('データにある天体の名前はすべて日本語の表にある', () => {
    const keys = new Set(JA_BODY_NAME_KEYS);
    expect(dataNames().size).toBeGreaterThan(50);
    const missing = [...dataNames()].filter((n) => !keys.has(n));
    expect(missing).toEqual([]);
  });
  it('太陽系のシーン（solarSystem.ts）の名前も表にある', () => {
    const names = [...SOLAR.matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((n) => !JA_BODY_NAME_KEYS.includes(n))).toEqual([]);
  });
  it('すべてのプリセットシーン（src/data/scenes/*.json）に名前のない天体が残っていない', () => {
    const emptyBodies: string[] = [];
    for (const [file, text] of Object.entries(DATA)) {
      if (!file.includes('/data/scenes/')) continue;
      const doc = JSON.parse(text) as { bodies: { id: number; name?: string }[] };
      for (const b of doc.bodies) {
        if (!b.name) emptyBodies.push(`${file}#${b.id}`);
      }
    }
    expect(emptyBodies).toEqual([]);
  });
});
