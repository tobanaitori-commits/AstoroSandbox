import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

/**
 * かんたん／くわしく（ADR 0057 §13）。「かんたん」では上級者向けの設定を隠す（表示だけで、状態は変えない）。
 * ブラウザに覚え、既定は「かんたん」
 */
export type DetailLevel = 'simple' | 'detailed';
const DETAIL_KEY = 'astro-ui-detail';

export function parseDetail(stored: string | null): DetailLevel {
  return stored === 'detailed' ? 'detailed' : 'simple';
}

function loadDetail(): DetailLevel {
  try {
    return parseDetail(localStorage.getItem(DETAIL_KEY));
  } catch {
    return 'simple';
  }
}

interface UiPrefs {
  detail: DetailLevel;
  setDetail: (d: DetailLevel) => void;
}

const UiPrefsContext = createContext<UiPrefs>({ detail: 'simple', setDetail: () => {} });

export function UiPrefsProvider({ children }: { children: ReactNode }) {
  const [detail, setD] = useState<DetailLevel>(loadDetail);
  const setDetail = useCallback((d: DetailLevel) => {
    setD(d);
    try {
      localStorage.setItem(DETAIL_KEY, d);
    } catch {
      // 覚えられないだけ
    }
  }, []);
  return <UiPrefsContext.Provider value={{ detail, setDetail }}>{children}</UiPrefsContext.Provider>;
}

export function useUiPrefs(): UiPrefs {
  return useContext(UiPrefsContext);
}

/** 「くわしく」のときだけ中身を出す */
export function Advanced({ children }: { children: ReactNode }) {
  return useUiPrefs().detail === 'detailed' ? <>{children}</> : null;
}
