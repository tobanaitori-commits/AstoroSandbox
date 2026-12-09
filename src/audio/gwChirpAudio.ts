/**
 * 重力波のチャープ音（ソニフィケーション, Milestone 3B）[ILLUSTRATIVE]。
 * 重力波の周波数と振幅を耳で聞ける音に置き換えたもので、宇宙空間で音が聞こえるわけではない。
 * 周波数の対応は可聴域へ写した演出（実際の f_GW の値ではない）。
 *
 *   正弦波（基音）──────────── toneGain ──┐
 *   正弦波（2 倍音） ─ harmonicGain ──────┴→ master → 出力
 *
 * 安全規則（pulsarAudio.ts と同じ）：
 *   - 初期状態は OFF。setEnabled(true) が呼ばれるまで AudioContext を作らない。
 *   - 更新が途切れたら（タブの非表示・描画ループ停止）自動で 0 へ減衰する。
 *   - AudioContext が無い環境では何もしない。
 */

/** インスパイラル開始〜合体の音の高さ [Hz]（対数で対応させる） */
const F_LOW = 55;
const F_MERGE = 440;
/** リングダウンの音の高さ [Hz] と減衰時定数 [s] */
const F_RINGDOWN = 520;
const RINGDOWN_TAU_S = 0.35;
const PEAK_GAIN = 0.35;
const HARMONIC = 0.25;

const ATTACK_S = 0.012;
const WATCHDOG_S = 0.2;
const RELEASE_S = 0.05;

const unit = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/**
 * fGwNorm：f_GW / 合体時の目安周波数（0〜1）、strainNorm：振幅（0〜1）、ringdownAgeS：合体からの実時間 [s]、
 * volume：音量（0〜1, 0 はミュート）。戻り値の gain は 0〜1。
 */
export function gwChirpAudioParams(
  fGwNorm: number,
  strainNorm: number,
  merged: boolean,
  ringdownAgeS: number,
  volume: number,
): { frequencyHz: number; gain: number } {
  const v = unit(volume);
  if (merged) {
    const decay = Number.isFinite(ringdownAgeS) ? Math.exp(-Math.max(ringdownAgeS, 0) / RINGDOWN_TAU_S) : 0;
    return { frequencyHz: F_RINGDOWN, gain: PEAK_GAIN * v * decay };
  }
  return { frequencyHz: F_LOW * (F_MERGE / F_LOW) ** unit(fGwNorm), gain: PEAK_GAIN * v * unit(strainNorm) };
}

function defaultContext(): AudioContext | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  toneGain: GainNode;
  harmonicGain: GainNode;
  tone: OscillatorNode;
  harmonic: OscillatorNode;
}

export class GwChirpAudio {
  private graph: Graph | null = null;
  private on = false;
  private disposed = false;
  private unlockInstalled = false;

  constructor(private readonly createContext: () => AudioContext | null = defaultContext) {}

  get enabled(): boolean {
    return this.on;
  }

  /** ユーザーの明示的な操作でのみ true を渡す。戻り値は実際に有効になったか */
  setEnabled(on: boolean): boolean {
    if (!on) {
      if (this.on) {
        this.silence();
        this.on = false;
        this.removeUnlock();
        void this.graph?.ctx.suspend().catch(() => {});
      }
      return false;
    }
    if (this.disposed) return false;
    try {
      this.graph ??= this.build();
    } catch {
      this.graph = null;
    }
    if (!this.graph) return false;
    this.on = true;
    this.resume();
    this.installUnlock();
    return true;
  }

  /** 毎フレーム呼ぶ（引数は gwChirpAudioParams と同じ） */
  update(fGwNorm: number, strainNorm: number, merged: boolean, ringdownAgeS: number, volume: number): void {
    const g = this.graph;
    if (!this.on || !g) return;
    if (g.ctx.state === 'suspended') this.resume();
    const { frequencyHz, gain } = gwChirpAudioParams(fGwNorm, strainNorm, merged, ringdownAgeS, volume);
    const now = g.ctx.currentTime;
    const drive = (p: AudioParam, value: number) => {
      p.cancelScheduledValues(now);
      p.setTargetAtTime(value, now, ATTACK_S);
      p.setTargetAtTime(0, now + WATCHDOG_S, RELEASE_S);
    };
    drive(g.master.gain, 1);
    drive(g.toneGain.gain, gain);
    drive(g.harmonicGain.gain, gain * HARMONIC);
    g.tone.frequency.setTargetAtTime(frequencyHz, now, ATTACK_S);
    g.harmonic.frequency.setTargetAtTime(2 * frequencyHz, now, ATTACK_S);
  }

  /** 直ちに無音にする */
  silence(): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    for (const p of [g.master.gain, g.toneGain.gain, g.harmonicGain.gain]) {
      p.cancelScheduledValues(0);
      p.setValueAtTime(0, now);
    }
  }

  dispose(): void {
    this.setEnabled(false);
    this.disposed = true;
    const g = this.graph;
    this.graph = null;
    if (!g) return;
    for (const o of [g.tone, g.harmonic]) {
      o.stop();
      o.disconnect();
    }
    g.master.disconnect();
    void g.ctx.close().catch(() => {});
  }

  private build(): Graph | null {
    const ctx = this.createContext();
    if (!ctx) return null;
    const gain = (to: AudioNode) => {
      const n = ctx.createGain();
      n.gain.value = 0;
      n.connect(to);
      return n;
    };
    const oscillator = (frequency: number, to: AudioNode) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = frequency;
      o.connect(to);
      o.start();
      return o;
    };
    const master = gain(ctx.destination);
    const toneGain = gain(master);
    const harmonicGain = gain(master);
    const tone = oscillator(F_LOW, toneGain);
    const harmonic = oscillator(2 * F_LOW, harmonicGain);
    return { ctx, master, toneGain, harmonicGain, tone, harmonic };
  }

  private resume(): void {
    void this.graph?.ctx.resume().catch(() => {});
  }

  /** コマンドは次の描画フレームで処理されるため、操作の直後しか再開を許さないブラウザ向けに次の入力でも再開する */
  private readonly unlock = (): void => {
    if (this.on) this.resume();
  };

  private installUnlock(): void {
    if (this.unlockInstalled || typeof window === 'undefined') return;
    window.addEventListener('pointerup', this.unlock);
    window.addEventListener('keyup', this.unlock);
    this.unlockInstalled = true;
  }

  private removeUnlock(): void {
    if (!this.unlockInstalled) return;
    window.removeEventListener('pointerup', this.unlock);
    window.removeEventListener('keyup', this.unlock);
    this.unlockInstalled = false;
  }
}
