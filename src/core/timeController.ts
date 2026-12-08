/**
 * 時間制御（SPEC §5.2 TimeController, §9.2 撮影モードの決定的時刻）。
 *
 * ■ 2 段構成 (epoch, offset)
 *   float64 の仮数は 53 bit（≈ 9.0×10¹⁵）。10⁹ 年 ≈ 3.16×10¹⁶ s では ulp = 4 s となり、
 *   1 個の float64 に ms 単位の増分を足しても丸め落ちる。そこで
 *     t = epochSeconds + offsetSeconds
 *   と 2 つの float64 に分けて保持し、増分は常に小さな offset 側に加える。
 *   offset が OFFSET_CARRY_QUANTUM（2²⁰ s ≈ 12 日）以上になったら、その整数倍だけを epoch へ繰り上げる。
 *   繰り上げ量は 2 の冪の整数倍なので、epoch < 2⁷³ s（≈ 3×10¹⁴ 年）の範囲では epoch への加算が厳密（丸め誤差なし）。
 *   2 時刻の差は (Δepoch) + (Δoffset) で計算する（近い epoch 同士の差は Sterbenz の補題により厳密）。
 *
 * ■ 決定的モード（撮影）
 *   映像フレーム k の時刻は厳密に t_k = k / fps（壁時計 performance.now() / Date.now() を一切参照しない）。
 *   シミュレーション時刻は「撮影開始時点 (epoch₀, offset₀) ＋ timeScale · k / fps」を毎フレーム起点から再計算し、
 *   フレームごとの加算誤差を蓄積させない。乱数は固定シードの mulberry32。
 *
 * 単位：秒（実験の基準時間単位へは各実験が換算する。例：bh-showcase は R_s/c）。
 */

/** ユリウス年 [s]（IAU：365.25 日 × 86400 s） */
export const JULIAN_YEAR_SECONDS = 365.25 * 86400;

/** offset から epoch へ繰り上げる量子 [s]（2²⁰ s）。2 の冪なので epoch への加算が厳密。 */
export const OFFSET_CARRY_QUANTUM = 2 ** 20;

export interface TimeSnapshot {
  readonly epochSeconds: number;
  readonly offsetSeconds: number;
}

/** a − b [s]（2 段構成のまま差を取る） */
export function differenceSeconds(a: TimeSnapshot, b: TimeSnapshot): number {
  return a.epochSeconds - b.epochSeconds + (a.offsetSeconds - b.offsetSeconds);
}

/**
 * mulberry32（T. Ettinger, パブリックドメイン）。32 bit 状態の高速 PRNG。出力は [0, 1)。
 * 同一シードで完全に同一の数列を返す（決定的描画の固定シード用。暗号用途には使わない）。
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type TimeMode = 'realtime' | 'deterministic';

export class TimeController {
  epochSeconds: number;
  offsetSeconds: number;
  /** 再生速度（シミュレーション秒 / 実秒、または撮影時はシミュレーション秒 / 映像秒） */
  timeScale = 1;

  private _mode: TimeMode = 'realtime';
  private _fps = 30;
  private _seed = 0;
  private _frame = 0;
  private origin: TimeSnapshot = { epochSeconds: 0, offsetSeconds: 0 };
  private rng: () => number = mulberry32(0);

  constructor(epochSeconds = 0, offsetSeconds = 0) {
    this.epochSeconds = epochSeconds;
    this.offsetSeconds = offsetSeconds;
    this.normalize();
  }

  get mode(): TimeMode {
    return this._mode;
  }

  get fps(): number {
    return this._fps;
  }

  get seed(): number {
    return this._seed;
  }

  /** 決定的モードの現在フレーム番号 k */
  get frameIndex(): number {
    return this._frame;
  }

  /** 決定的モードの現在の映像時刻 k / fps [s] */
  get captureTimeSec(): number {
    return this.frameTime(this._frame);
  }

  /** epoch + offset（1 個の float64 へ潰すので表示専用。精度が要る比較には secondsSince を使う） */
  get totalSeconds(): number {
    return this.epochSeconds + this.offsetSeconds;
  }

  snapshot(): TimeSnapshot {
    return { epochSeconds: this.epochSeconds, offsetSeconds: this.offsetSeconds };
  }

  /** 現在時刻 − s [s] */
  secondsSince(s: TimeSnapshot): number {
    return differenceSeconds(this, s);
  }

  setTime(epochSeconds: number, offsetSeconds = 0): void {
    this.epochSeconds = epochSeconds;
    this.offsetSeconds = offsetSeconds;
    this.normalize();
  }

  /** シミュレーション時間を ds [s] 進める（offset 側に加算 → 正規化） */
  addSeconds(ds: number): void {
    if (!Number.isFinite(ds)) return;
    this.offsetSeconds += ds;
    this.normalize();
  }

  /** リアルタイムモード：実時間 dt [s] × timeScale だけ進める（決定的モード中は何もしない） */
  advanceRealtime(dtRealSec: number): void {
    if (this._mode !== 'realtime') return;
    this.addSeconds(dtRealSec * this.timeScale);
  }

  /**
   * 決定的キャプチャモードへ切り替える。現在時刻を撮影の起点にし、フレーム番号を 0、乱数をシードから再初期化する。
   * @param fps  映像のフレームレート（正の有限値）
   * @param seed 乱数シード（uint32 に丸める）
   */
  setDeterministic(fps: number, seed: number): void {
    if (!Number.isFinite(fps) || fps <= 0) throw new RangeError(`invalid fps: ${fps}`);
    this._mode = 'deterministic';
    this._fps = fps;
    this._seed = seed >>> 0;
    this._frame = 0;
    this.origin = this.snapshot();
    this.rng = mulberry32(this._seed);
  }

  setRealtime(): void {
    this._mode = 'realtime';
  }

  /** フレーム k の映像時刻 [s]。厳密に k / fps。 */
  frameTime(k: number): number {
    return k / this._fps;
  }

  /** 決定的モード：フレーム k へ移動（シミュレーション時刻を起点から再計算） */
  setFrame(k: number): void {
    this._frame = Math.max(0, Math.floor(k));
    this.epochSeconds = this.origin.epochSeconds;
    this.offsetSeconds = this.origin.offsetSeconds + this.timeScale * this.frameTime(this._frame);
    this.normalize();
  }

  /** 決定的モード：次のフレームへ進め、新しい映像時刻 k / fps を返す */
  advanceFrame(): number {
    this.setFrame(this._frame + 1);
    return this.captureTimeSec;
  }

  /** 固定シードの乱数 [0, 1) */
  random(): number {
    return this.rng();
  }

  private normalize(): void {
    const o = this.offsetSeconds;
    if (o >= 0 && o < OFFSET_CARRY_QUANTUM) return;
    const carry = Math.floor(o / OFFSET_CARRY_QUANTUM) * OFFSET_CARRY_QUANTUM;
    this.epochSeconds += carry;
    this.offsetSeconds = o - carry;
  }
}
