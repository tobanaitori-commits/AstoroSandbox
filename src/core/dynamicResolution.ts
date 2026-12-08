/**
 * 動的解像度（SPEC §2：目標フレーム時間を保つためレンダーターゲット倍率を自動調整）。
 *
 * 制御則（ヒステリシス付きの段階制御。React・GPU に依存しない純粋なクラスで、tests/dynamicResolution.test.ts で検証）：
 *   - フレーム時間の指数移動平均 ema（係数 emaAlpha）を追う。
 *   - ema > targetMs が downFrames フレーム連続 → scale を step だけ下げる（下限 minScale = 0.40x）。
 *   - ema < headroom·targetMs が upFrames フレーム連続 → scale を step だけ上げる（上限 = 品質プリセットの maxScale）。
 *   - その間（不感帯）では何もしない。段階変更のたびにカウンタを 0 に戻す（＝変更直後の揺れを抑えるクールダウン）。
 * 上げる側を遅く（upFrames > downFrames）しているのは、解像度を変えると TAA 履歴がリセットされ一時的に画質が落ちるため、
 * 往復（振動）を避けたいから。rAF は垂直同期で頭打ちになるので、目標より速い側の計測はおおよその余裕の指標として使う。
 * 単位：ミリ秒、スケールは devicePixelRatio に対する倍率（renderer.setPixelRatio に渡す値）。
 */
export interface DynamicResolutionOptions {
  /** 目標フレーム時間 [ms]（統合 GPU Low 品質の 30fps 目標 = 33.3 ms） */
  targetMs?: number;
  minScale?: number;
  maxScale?: number;
  step?: number;
  downFrames?: number;
  upFrames?: number;
  /** 復帰を始める余裕の比率（ema < headroom·target） */
  headroom?: number;
  emaAlpha?: number;
}

export class DynamicResolutionController {
  readonly targetMs: number;
  readonly minScale: number;
  private maxScale: number;
  private readonly step: number;
  private readonly downFrames: number;
  private readonly upFrames: number;
  private readonly headroom: number;
  private readonly emaAlpha: number;
  private current: number;
  private ema: number;
  private over = 0;
  private under = 0;

  constructor(o: DynamicResolutionOptions = {}) {
    this.targetMs = o.targetMs ?? 33.3;
    this.minScale = o.minScale ?? 0.4;
    this.maxScale = o.maxScale ?? 1;
    this.step = o.step ?? 0.1;
    this.downFrames = o.downFrames ?? 30;
    this.upFrames = o.upFrames ?? 120;
    this.headroom = o.headroom ?? 0.75;
    this.emaAlpha = o.emaAlpha ?? 0.1;
    this.current = this.maxScale;
    this.ema = this.targetMs * this.headroom;
  }

  get scale(): number {
    return this.current;
  }

  get averageFrameMs(): number {
    return this.ema;
  }

  /** 品質プリセットの上限（renderScaleForQuality）。現在値が上限を超えていれば即座に下げる。 */
  setMaxScale(maxScale: number): void {
    this.maxScale = maxScale;
    if (this.current > maxScale) this.current = maxScale;
    this.over = 0;
    this.under = 0;
  }

  /** 上限に戻して計測をやり直す（ON にした瞬間・品質変更時） */
  reset(): void {
    this.current = this.maxScale;
    this.ema = this.targetMs * this.headroom;
    this.over = 0;
    this.under = 0;
  }

  /** 1 フレームの経過時間 [ms] を入力し、現在のスケールを返す */
  update(frameMs: number): number {
    if (!Number.isFinite(frameMs) || frameMs <= 0) return this.current;
    this.ema += (frameMs - this.ema) * this.emaAlpha;
    const lo = Math.min(this.minScale, this.maxScale);
    if (this.ema > this.targetMs) {
      this.under = 0;
      if (++this.over >= this.downFrames) {
        this.current = round3(Math.max(lo, this.current - this.step));
        this.over = 0;
      }
    } else if (this.ema < this.targetMs * this.headroom) {
      this.over = 0;
      if (++this.under >= this.upFrames) {
        this.current = round3(Math.min(this.maxScale, this.current + this.step));
        this.under = 0;
      }
    } else {
      this.over = 0;
      this.under = 0;
    }
    return this.current;
  }
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
