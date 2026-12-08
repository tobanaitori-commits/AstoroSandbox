import type { PerspectiveCamera, WebGLRenderer } from 'three';
import type { OrbitCameraRig } from './cameraRig';

/**
 * 信頼度バッジ（SPEC §3、5 種）。
 *   APPROXIMATION：簡略化した物理近似・補間・未計算物理の代替
 *   ILLUSTRATIVE ：科学的事実や厳密モデルではない、理解を助ける視覚的演出・誇張表現
 */
export type ConfidenceBadge = 'OBSERVED' | 'ESTABLISHED' | 'APPROXIMATION' | 'ILLUSTRATIVE' | 'THEORETICAL';
export const CONFIDENCE_BADGES: readonly ConfidenceBadge[] = ['OBSERVED', 'ESTABLISHED', 'APPROXIMATION', 'ILLUSTRATIVE', 'THEORETICAL'];

export interface BadgeEntry {
  /** i18n キー（例: 'badges.schwarzschildLensing'） */
  elementKey: string;
  badge: ConfidenceBadge;
}

/** 品質プリセット（SPEC §2） */
export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

/** 品質プリセットごとの描画解像度スケール（Ultra は min(devicePixelRatio, 2)） */
export function renderScaleForQuality(q: QualityPreset, devicePixelRatio: number): number {
  switch (q) {
    case 'low':
      return 0.5;
    case 'medium':
      return 0.75;
    case 'high':
      return 1.0;
    case 'ultra':
      return Math.min(devicePixelRatio, 2.0);
  }
}

/** 実験ごとの基準単位（SPEC §7） */
export interface UnitSystemConfig {
  /** 長さの基準単位（例: 'R_s', 'km'） */
  lengthUnit: 'R_s' | 'km' | 'R_sun' | 'AU';
  /** 時間の基準単位（例: 'R_s/c', 's'） */
  timeUnit: 'R_s/c' | 's';
  /** 長さの基準単位 1 あたりの km（表示換算用。R_s の場合は BH 質量に依存するため参照値） */
  kmPerLengthUnit: number;
  /** 説明用 i18n キー */
  descriptionKey: string;
}

/** プリセット（SPEC §6：JSON で定義可能な形） */
export type PresetConfig = Readonly<Record<string, string | number | boolean>>;

/** 授業用設定（SPEC §9.3）。Phase 0 では型のみ。 */
export interface LessonConfig {
  questionKey: string;
  stepKeys: string[];
  observationKeys: string[];
  explanationKey: string;
}

export type TelemetryValue = number | string | boolean;

/** 実験モジュールが HUD に出す値 */
export interface TelemetryFrame {
  /** key は i18n の 'telemetry.<key>' に対応 */
  values: Record<string, TelemetryValue>;
  /** 現在の状態に応じた要素ごとの信頼度バッジ（動的） */
  badges: BadgeEntry[];
  /** UI の操作パネルに反映する実験の状態（表示用の数値ではない。HUD のトグルの選択状態などに使う） */
  state?: Record<string, TelemetryValue>;
}

/** エンジン全体のテレメトリ（Telemetry Store に毎フレーム publish される） */
export interface EngineTelemetry {
  fps: number;
  frameTimeMs: number;
  /** 1 フレーム内の CPU 処理時間（step + 描画コマンド発行）[ms] */
  cpuTimeMs: number;
  renderScale: number;
  drawingBufferWidth: number;
  drawingBufferHeight: number;
  quality: QualityPreset;
  /** 物理ループ（step）の実行レート [Hz] */
  physicsHz: number;
  /** Telemetry Store への書き込みレート [Hz] */
  publishHz: number;
  /** React への通知レート [Hz]（間引き後） */
  reactHz: number;
  experimentId: string | null;
  experiment: TelemetryFrame;
  error: string | null;
  /** WebGL コンテキスト喪失中（webglcontextlost 〜 webglcontextrestored 後の再初期化完了まで）。SPEC §2 */
  contextLost: boolean;
  /** 動的解像度が有効か（SPEC §2：目標 33.3 ms を保つよう renderScale を 0.40x〜品質上限で自動調整） */
  dynamicResolution: boolean;
}

/** UI → Core Engine のコマンド（React state を物理ループから参照しないための唯一の経路） */
export type EngineCommand =
  | { type: 'setQuality'; quality: QualityPreset }
  | { type: 'setDynamicResolution'; enabled: boolean }
  | { type: 'resetCamera' }
  | { type: 'experiment'; name: string; value?: string | number | boolean };

/** 実験モジュールに渡されるエンジンのコンテキスト */
export interface EngineContext {
  renderer: WebGLRenderer;
  /** three.js カメラ。floating origin のため position は常に (0,0,0)。向きと投影のみを持つ。 */
  camera: PerspectiveCamera;
  /** float64 のカメラリグ（ワールド座標は実験の基準単位） */
  cameraRig: OrbitCameraRig;
  quality: QualityPreset;
  renderScale: number;
  /** 描画バッファの実ピクセル数 */
  drawingBufferWidth: number;
  drawingBufferHeight: number;
  /** 実時間の経過秒 */
  elapsedSeconds: number;
}

/** 実験モジュール（SPEC §6 準拠。Phase 0 では render / handleCommand を拡張点として追加） */
export interface ExperimentModule {
  id: string;
  titleKey: string;
  badges: BadgeEntry[];
  unitSystem: UnitSystemConfig;
  load(ctx: EngineContext): Promise<void>;
  setup(ctx: EngineContext, preset?: PresetConfig): void;
  step(ctx: EngineContext, dt: number): void;
  telemetry(): TelemetryFrame;
  dispose(): void;
  lesson?: LessonConfig;
  /** 描画（Core Engine が毎フレーム step の後に呼ぶ） */
  render?(ctx: EngineContext): void;
  /** 実験固有のコマンド処理 */
  handleCommand?(ctx: EngineContext, command: EngineCommand): void;
  /** 品質プリセット・解像度の変更通知 */
  onResize?(ctx: EngineContext): void;
}
