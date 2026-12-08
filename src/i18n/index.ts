import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import ja from './ja.json';
import en from './en.json';

export type Language = 'ja' | 'en';
export const LANGUAGES: readonly Language[] = ['ja', 'en'];

type Dict = { [key: string]: string | Dict };
const DICTS: Record<Language, Dict> = { ja: ja as Dict, en: en as Dict };

/** "a.b.c" 形式のキーを辞書から解決し、{name} を置換する。見つからない場合はキーを返す。 */
export function translate(lang: Language, key: string, vars?: Record<string, string | number>): string {
  let node: string | Dict | undefined = DICTS[lang];
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') {
      node = undefined;
      break;
    }
    node = node[part];
  }
  if (typeof node !== 'string') {
    if (import.meta.env?.DEV) console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  if (!vars) return node;
  return node.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;

interface I18nValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: TranslateFn;
}

const I18nContext = createContext<I18nValue | null>(null);

function detectLanguage(): Language {
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ja')) return 'ja';
  return 'en';
}

export function I18nProvider({ children, initial }: { children: ReactNode; initial?: Language }) {
  const [lang, setLangState] = useState<Language>(initial ?? detectLanguage());
  const setLang = useCallback((l: Language) => {
    setLangState(l);
    if (typeof document !== 'undefined') document.documentElement.lang = l;
  }, []);
  const t = useCallback<TranslateFn>((key, vars) => translate(lang, key, vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error('useI18n must be used inside <I18nProvider>');
  return v;
}
