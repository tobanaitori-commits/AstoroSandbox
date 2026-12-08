import { describe, expect, it } from 'vitest';
import ja from '../src/i18n/ja.json';
import en from '../src/i18n/en.json';

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** ネストを含む全キーを "a.b.c" 形式で列挙し、葉の値も返す */
function flatten(obj: Json, prefix = ''): Map<string, Json> {
  const out = new Map<string, Json>();
  if (obj !== null && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        out.set(key, '__object__');
        for (const [k2, v2] of flatten(v, key)) out.set(k2, v2);
      } else {
        out.set(key, v);
      }
    }
  }
  return out;
}

describe('i18n dictionaries', () => {
  const jaFlat = flatten(ja as Json);
  const enFlat = flatten(en as Json);

  it('ja.json and en.json have exactly the same (nested) key set', () => {
    const jaKeys = [...jaFlat.keys()].sort();
    const enKeys = [...enFlat.keys()].sort();
    expect(jaKeys).toEqual(enKeys);
  });

  it('keys are structurally consistent (object vs leaf)', () => {
    for (const [k, v] of jaFlat) {
      expect(v === '__object__', k).toBe(enFlat.get(k) === '__object__');
    }
  });

  it('has no empty or non-string leaf values', () => {
    for (const [name, flat] of [
      ['ja', jaFlat],
      ['en', enFlat],
    ] as const) {
      for (const [k, v] of flat) {
        if (v === '__object__') continue;
        expect(typeof v, `${name}:${k}`).toBe('string');
        expect((v as string).trim().length, `${name}:${k}`).toBeGreaterThan(0);
      }
    }
  });

  it('interpolation placeholders match between languages', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const [k, v] of jaFlat) {
      if (v === '__object__') continue;
      expect(ph(v as string), k).toBe(ph(enFlat.get(k) as string));
    }
  });
});
