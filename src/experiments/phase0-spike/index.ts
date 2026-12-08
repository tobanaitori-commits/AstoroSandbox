import type {
  EngineCommand,
  EngineContext,
  ExperimentModule,
  PresetConfig,
  TelemetryFrame,
} from '../../core/types';
import { BlackHoleCompositingScene, type CompositingMode } from './bhScene';
import { ScaleScene, type ScaleCameraPreset, type ScaleDisplay } from './scaleScene';

/**
 * Phase 0 技術スパイク実験モジュール。
 * - Mode A / B / C：レイトレーサーとラスタ描画の合成方式比較（R_s = 1 単位）
 * - Mode Scale：floating origin と対数深度バッファの検証（km 単位）
 *
 * UI からのコマンド（EngineCommand type: 'experiment'）:
 *   name = 'spikeMode'     value = 'A' | 'B' | 'C' | 'scale'
 *   name = 'cameraPreset'  value = 'nearNeutronStar' | 'intermediate' | 'nearSupergiant'
 *   name = 'scaleDisplay'  value = 'real' | 'exaggerated'
 *   name = 'showGrid'      value = boolean
 */
export type SpikeMode = CompositingMode | 'scale';

const SPIKE_MODES: readonly SpikeMode[] = ['A', 'B', 'C', 'scale'];
const PRESETS: readonly ScaleCameraPreset[] = ['nearNeutronStar', 'intermediate', 'nearSupergiant'];

class Phase0SpikeExperiment implements ExperimentModule {
  readonly id = 'phase0-spike';
  readonly titleKey = 'experiments.phase0Spike.title';
  readonly badges = [
    { elementKey: 'badges.schwarzschildLensing', badge: 'ESTABLISHED' as const },
    { elementKey: 'badges.radiiRepresentative', badge: 'APPROXIMATION' as const },
  ];
  readonly unitSystem = {
    lengthUnit: 'R_s' as const,
    timeUnit: 'R_s/c' as const,
    kmPerLengthUnit: 29.53, // 参照値：10 M☉ の R_s = 2GM/c² ≈ 29.53 km（表示専用）
    descriptionKey: 'experiments.phase0Spike.units',
  };

  private mode: SpikeMode = 'B';
  private bh: BlackHoleCompositingScene | null = null;
  private scale: ScaleScene | null = null;
  private lastCtx: EngineContext | null = null;

  async load(): Promise<void> {
    // シェーダーはモジュールに同梱（このモジュール自体が動的 import で遅延読み込みされる）
    this.bh = new BlackHoleCompositingScene();
    this.scale = new ScaleScene();
  }

  setup(ctx: EngineContext, preset?: PresetConfig): void {
    const m = preset?.mode;
    if (typeof m === 'string' && (SPIKE_MODES as readonly string[]).includes(m)) this.mode = m as SpikeMode;
    this.activate(ctx);
  }

  step(ctx: EngineContext, dt: number): void {
    this.lastCtx = ctx;
    if (this.mode === 'scale') this.scale?.step(ctx);
    else this.bh?.step(ctx, dt);
  }

  render(ctx: EngineContext): void {
    if (this.mode === 'scale') this.scale?.render(ctx);
    else this.bh?.render(ctx);
  }

  handleCommand(ctx: EngineContext, command: EngineCommand): void {
    if (command.type === 'resetCamera') {
      this.activate(ctx);
      return;
    }
    if (command.type !== 'experiment') return;
    const v = command.value;
    switch (command.name) {
      case 'spikeMode':
        if (typeof v === 'string' && (SPIKE_MODES as readonly string[]).includes(v) && v !== this.mode) {
          const wasScale = this.mode === 'scale';
          this.mode = v as SpikeMode;
          if (this.mode === 'scale' || wasScale) this.activate(ctx);
          else if (this.bh) this.bh.mode = this.mode as CompositingMode;
        }
        break;
      case 'cameraPreset':
        if (this.mode === 'scale' && typeof v === 'string' && (PRESETS as readonly string[]).includes(v)) {
          this.scale?.applyPreset(ctx, v as ScaleCameraPreset);
        }
        break;
      case 'scaleDisplay':
        if (v === 'real' || v === 'exaggerated') this.scale?.setDisplay(ctx, v as ScaleDisplay);
        break;
      case 'showGrid':
        if (typeof v === 'boolean' && this.bh) this.bh.showGrid = v;
        break;
    }
  }

  telemetry(): TelemetryFrame {
    const values: TelemetryFrame['values'] = { spikeMode: this.mode };
    if (this.mode === 'scale' && this.scale && this.lastCtx) {
      Object.assign(values, this.scale.telemetryValues(this.lastCtx), { cameraPreset: this.scale.preset });
      return { values, badges: this.scale.badges() };
    }
    if (this.bh) {
      Object.assign(values, this.bh.telemetryValues());
      return { values, badges: this.bh.badges() };
    }
    return { values, badges: this.badges };
  }

  dispose(): void {
    this.bh?.dispose();
    this.scale?.dispose();
    this.bh = null;
    this.scale = null;
  }

  private activate(ctx: EngineContext): void {
    if (this.mode === 'scale') {
      this.scale?.activate(ctx);
    } else if (this.bh) {
      this.bh.mode = this.mode;
      this.bh.activate(ctx);
    }
  }
}

export default function createPhase0Spike(): ExperimentModule {
  return new Phase0SpikeExperiment();
}
