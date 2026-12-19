import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

/**
 * 出す設定の量：見る・遊ぶ・調べる（ADR 0104、前は ADR 0057 §13 の かんたん／くわしく の 2 段）。
 * - view（見る）：眺める人向け。天体の見出しのカード・いつも使うボタン・シーン・時間・観測方法の選択だけ
 * - play（遊ぶ、既定）：主なつまみ（質量・半径・距離・環の種類・大気の有無など）
 * - study（調べる）：細かい物理のパラメーター・軌道要素の数値・計測値・重力の補正・開発用の実験
 * 隠すのは表示だけで、状態は変えない。ブラウザに覚える
 */
export type DetailLevel = 'view' | 'play' | 'study';
export const DETAIL_LEVELS: readonly DetailLevel[] = ['view', 'play', 'study'];
const DETAIL_KEY = 'astro-ui-detail';

export function parseDetail(stored: string | null): DetailLevel {
  if (stored === 'view' || stored === 'play' || stored === 'study') return stored;
  // 前の 2 段の値の読み替え
  if (stored === 'detailed') return 'study';
  return 'play';
}

/** いまの段 cur で、min の段から出すものを出すか */
export function levelAtLeast(cur: DetailLevel, min: DetailLevel): boolean {
  return DETAIL_LEVELS.indexOf(cur) >= DETAIL_LEVELS.indexOf(min);
}

function loadDetail(): DetailLevel {
  try {
    return parseDetail(localStorage.getItem(DETAIL_KEY));
  } catch {
    return 'play';
  }
}

interface UiPrefs {
  detail: DetailLevel;
  setDetail: (d: DetailLevel) => void;
}

const UiPrefsContext = createContext<UiPrefs>({ detail: 'play', setDetail: () => {} });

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

/** min の段から中身を出す（ADR 0104）。<Level min="play"> は「見る」で隠す、<Level min="study"> は「調べる」だけ */
export function Level({ min, children }: { min: DetailLevel; children: ReactNode }) {
  return levelAtLeast(useUiPrefs().detail, min) ? <>{children}</> : null;
}

/** いまの段で min の段から出すか（条件の中で使う） */
export function useLevel(min: DetailLevel): boolean {
  return levelAtLeast(useUiPrefs().detail, min);
}

/** 「調べる」のときだけ中身を出す（前の「くわしく」） */
export function Advanced({ children }: { children: ReactNode }) {
  return <Level min="study">{children}</Level>;
}
