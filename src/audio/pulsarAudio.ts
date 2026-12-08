/**
 * パルサーのパルス音（ソニフィケーション, Milestone 2C）[ILLUSTRATIVE]。
 * 電波の強さを耳で聞ける音に置き換えたもので、宇宙空間で音が聞こえるわけではない。
 *
 *   ループ雑音 → 帯域通過フィルタ ─ noiseGain ┐
 *   低い正弦波（ティック音） ──── toneGain ──┴→ master → 出力
 *
 * 音量は pulsarAudioGainFromFlux（描画と同じ瞬間のフラックス）を setTargetAtTime で滑らかに追う
 * （時定数 4 ms。ほかに端末の出力遅延がある）。
 * 安全規則：
 *   - 初期状態は OFF。setEnabled(true) が呼ばれるまで AudioContext を作らない。
 *   - 更新が途切れたら（タブの非表示・描画ループ停止）自動で 0 へ減衰する。
 *   - AudioContext が無い環境では何もしない。
 */
import { mulberry32 } from '../core/timeController';
import { pulsarAudioGainFromFlux } from '../physics/neutronStar';

const ATTACK_S = 0.004;
const WATCHDOG_S = 0.2;
const RELEASE_S = 0.05;
const NOISE_PEAK = 0.45;
const TONE_PEAK = 0.25;
const NOISE_SEED = 1967;

function defaultContext(): AudioContext | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  noiseGain: GainNode;
  toneGain: GainNode;
  sources: (AudioBufferSourceNode | OscillatorNode)[];
}

export class PulsarAudio {
  private graph: Graph | null = null;
  private on = false;
  private disposed = false;
  private unlockInstalled = false;

  constructor(private readonly createContext: () => AudioContext | null = defaultContext) {}

  get enabled(): boolean {
    return this.on;
  }

  /** ユーザーの明示的な操作でのみ呼ぶ。戻り値は実際に有効になったか */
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

  /** 毎フレーム呼ぶ。flux は描画に使ったのと同じ値 */
  update(flux: number, volume: number): void {
    const g = this.graph;
    if (!this.on || !g) return;
    if (g.ctx.state === 'suspended') this.resume();
    const now = g.ctx.currentTime;
    const level = pulsarAudioGainFromFlux(flux, volume);
    const drive = (p: AudioParam, value: number) => {
      p.cancelScheduledValues(now);
      p.setTargetAtTime(value, now, ATTACK_S);
      p.setTargetAtTime(0, now + WATCHDOG_S, RELEASE_S);
    };
    drive(g.master.gain, 1);
    drive(g.noiseGain.gain, level * NOISE_PEAK);
    drive(g.toneGain.gain, level * TONE_PEAK);
  }

  /** 直ちに無音にする */
  silence(): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    for (const p of [g.master.gain, g.noiseGain.gain, g.toneGain.gain]) {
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
    for (const s of g.sources) {
      s.stop();
      s.disconnect();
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
    const master = gain(ctx.destination);
    const noiseGain = gain(master);
    const toneGain = gain(master);

    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rnd = mulberry32(NOISE_SEED);
    for (let i = 0; i < data.length; i++) data[i] = 2 * rnd() - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1600;
    band.Q.value = 0.9;
    noise.connect(band);
    band.connect(noiseGain);

    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.value = 85;
    tone.connect(toneGain);

    noise.start();
    tone.start();
    return { ctx, master, noiseGain, toneGain, sources: [noise, tone] };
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
