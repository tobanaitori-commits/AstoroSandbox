/**
 * できたものから描く層（ADR 0093、ユーザーの要望 2026-12-19「雲や大気等を別々にコンパイルして、済んだものから順番に表示へ」）。
 *
 * 近接描画の材質は「層」に分かれる（宇宙から見る面：地面・大気の縁・雲、地表に立つ空：地面・湖面・空・星・雲）。
 * 必須の層（それがないと絵にならない：地面・空など）が全部コンパイルできたら描き始め、任意の層（大気の縁・雲・星）は
 * コンパイルが済むまで隠し、済んだら LAYER_FADE_MS かけて溶け込ませる。撮影（決定的な映像）は今までどおり全部を待つ。
 */

/** 溶け込みの時間 [ms]（雲が「ふっと」出る段差を目立たなくする長さ）[ILLUSTRATIVE] */
export const LAYER_FADE_MS = 1000;

export type LayerCompileStatus = 'ready' | 'compiling' | 'none';
/** 天体の近接描画の準備：全部済み・必須だけ済み（描ける）・コンパイル中・未着手 */
export type DrawableStatus = 'ready' | 'partial' | 'compiling' | 'none';

/** 未コンパイルの材質を、必須の層と任意の層に分ける */
export function splitPending<M>(
  mats: readonly M[],
  isCompiled: (m: M) => boolean,
  isOptional: (m: M) => boolean,
): { requiredMissing: M[]; optionalMissing: M[] } {
  const requiredMissing: M[] = [];
  const optionalMissing: M[] = [];
  for (const m of mats) {
    if (isCompiled(m)) continue;
    (isOptional(m) ? optionalMissing : requiredMissing).push(m);
  }
  return { requiredMissing, optionalMissing };
}

/** 層ごとの状態をまとめる。必須の層が全部済んでいて任意の層が残っていれば 'partial'（描ける） */
export function combineLayerStatus(layers: readonly { optional: boolean; status: LayerCompileStatus }[]): DrawableStatus {
  if (layers.length === 0) return 'none';
  if (layers.every((l) => l.status === 'ready')) return 'ready';
  const required = layers.filter((l) => !l.optional);
  if (required.length > 0 && required.every((l) => l.status === 'ready')) return 'partial';
  return layers.some((l) => l.status === 'compiling' || l.status === 'ready') ? 'compiling' : 'none';
}

/**
 * 任意の層の溶け込み。描く時に隠した層（markHidden）は、次に描けたときから LAYER_FADE_MS かけて 0 → 1。
 * 一度も隠さなかった層（近づく前にコンパイルが済んでいた）はすぐ 1
 */
export class LayerFader<M> {
  private readonly hidden = new Set<M>();
  private readonly start = new Map<M, number>();
  constructor(private readonly fadeMs = LAYER_FADE_MS) {}

  markHidden(m: M): void {
    this.hidden.add(m);
    this.start.delete(m);
  }

  fade(m: M, nowMs: number): number {
    if (this.hidden.delete(m)) this.start.set(m, nowMs);
    const t0 = this.start.get(m);
    if (t0 === undefined) return 1;
    const f = (nowMs - t0) / this.fadeMs;
    if (f >= 1) {
      this.start.delete(m);
      return 1;
    }
    return Math.max(0, f);
  }
}

/**
 * 材質の札（ADR 0093）：どの近接描画の（scene：'rocky'・'sun'・コンパクト天体の見え方）、どの気候の区分の、宇宙から／地表に立つときの、どの層か。
 * 進捗バーの「どの天体の何をコンパイルしているか」と、できたものから描くときの必須／任意に使う
 */
export interface CompileTag {
  scene: string;
  regime?: string | null;
  surface?: boolean;
  /** 地表に立つ空の風景の番号（ADR 0054 追記 2：風景ごとに別のプログラム） */
  land?: number;
  layer: string;
  optional: boolean;
}

/** 任意の層（コンパイルが済むまで隠して描き始められる）：宇宙から見る大気の縁と雲、地表に立つ空の星・雲・オーロラ（ADR 0054 追記 2） */
export const OPTIONAL_LAYERS: ReadonlySet<string> = new Set(['atmo', 'clouds', 'stars', 'aurora']);
export function isOptionalLayer(layer: string): boolean {
  return OPTIONAL_LAYERS.has(layer);
}

/** 材質の札を読む（札のない材質は null） */
export function compileTagOf(m: { userData?: Record<string, unknown> }): CompileTag | null {
  const t = m.userData?.compileTag as CompileTag | undefined;
  return t && typeof t.scene === 'string' && typeof t.layer === 'string' ? t : null;
}

/** 進捗バーへ渡す 1 件：その描き方を使う天体（近い天体が先頭）と札 */
export interface CompileWhat {
  ids: number[];
  scene: string;
  surface: boolean;
  layer: string;
}

/** テレメトリの文字列へ（"id,id:scene:0|1:layer" を ';' でつなぐ） */
export function encodeCompileWhat(list: readonly CompileWhat[]): string {
  return list.map((w) => `${w.ids.join(',')}:${w.scene}:${w.surface ? 1 : 0}:${w.layer}`).join(';');
}

export function decodeCompileWhat(s: string): CompileWhat[] {
  if (!s) return [];
  const out: CompileWhat[] = [];
  for (const part of s.split(';')) {
    const [ids, scene, surface, layer] = part.split(':');
    if (scene === undefined || layer === undefined) continue;
    out.push({
      ids: ids ? ids.split(',').map(Number).filter((n) => Number.isInteger(n)) : [],
      scene,
      surface: surface === '1',
      layer,
    });
  }
  return out;
}
