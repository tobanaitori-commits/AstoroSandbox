import type { PerspectiveCamera, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { CameraKeyframe } from './cameraPath';
import type { OrbitCameraRig } from './cameraRig';
import type { LoadPhase, LoadProgress, LoadProgressCallback, ModuleLoadProgressCallback } from './loadProgress';
import type { RateMode, TimeAction, TimeReference } from './timeControl';

export type { LoadPhase, LoadProgress, LoadProgressCallback, ModuleLoadProgressCallback };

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
  /** 長さの基準単位（例: 'R_s', 'km'）。'r_g' = GM/c²（G = c = M = 1, ADR 0006） */
  lengthUnit: 'R_s' | 'r_g' | 'km' | 'R_sun' | 'AU';
  /** 時間の基準単位（例: 'R_s/c', 's'）。'r_g/c' = GM/c³ */
  timeUnit: 'R_s/c' | 'r_g/c' | 's';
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
  /** 共通の時間制御の状態（Phase 6 / 6A, ADR 0013）。対応する実験だけが返し、HUD は存在するときだけ時間制御パネルを出す */
  time?: TimeTelemetry;
  /** 配置の編集の状態（ADR 0014）。対応する実験だけが返し、HUD は Ctrl+Z などのキーとメニューに使う */
  edit?: EditTelemetry;
}

/** 配置の編集（元に戻す／やり直し・貼り付け）の状態（ADR 0014 §2.3） */
export interface EditTelemetry {
  canUndo: boolean;
  canRedo: boolean;
  canPaste: boolean;
}

/**
 * 画面上の点の解釈（ADR 0014 §2.2、ExperimentModule.pick の戻り値）。
 * 実験が描画と同じ光線をたどって決める。メニューの中身は HUD 側の実験ごとの部品が作る。
 */
export interface PickInfo {
  /** 当たった物（実験ごとの種類と、その種類の中の番号）。なければ null */
  target: { kind: string; index: number } | null;
  /** 置く面上の点（実際の位置、実験の長さの単位）。面と交わらなければ null */
  point: readonly [number, number, number] | null;
  /** 置く面の法線（point があるとき） */
  normal: readonly [number, number, number] | null;
  /** point がないときの理由（i18n キー） */
  reasonKey?: string;
  /** 地上・探査機視点で指した空の向き（J2000 赤経・赤緯、地平 方位・高度 [deg]） */
  sky?: { raDeg: number; decDeg: number; azDeg: number; altDeg: number };
}

/** ドラッグ中の修飾キー（ADR 0017 §2.1） */
export interface DragModifiers {
  shift: boolean;
  ctrl: boolean;
}

/** 共通の時間制御パネルに出す状態（ADR 0013 §1.1） */
export interface TimeTelemetry {
  paused: boolean;
  mode: RateMode;
  log10Rate: number;
  reference: TimeReference;
  /** この実験で選べる基準時計 */
  references: TimeReference[];
  /** 実効速度：1 実秒あたり基準時計が進む秒 */
  referenceSecondsPerRealSecond: number;
  /** 1 フレームの上限で打ち切っている */
  limited: boolean;
  /** 基準時計の現在の進み dτ_ref/dT */
  referenceClockRate: number;
  /** カメラの観測者の説明（i18n キー） */
  cameraClockKey: string;
  /** 巻き戻しに対応しているか */
  rewind: boolean;
  /** 時間を過去へ進めているか（ADR 0033）。省略なら逆向きに進められない実験 */
  reverse?: boolean;
  snapshots: { id: number; labelKey: string; simTimeS: number }[];
  /** 直前に巻き戻した（「ツール操作」表示用） */
  rewound: boolean;
  /** 速さのつまみ（自動／手動）と基準の時計を出すか。省略時は出す。再生だけの実験は false（ADR 0019） */
  rateControl?: boolean;
  /** 「最初から」のボタンを出すか（ADR 0019） */
  replay?: boolean;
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
  /** GPU の種類の推定（ADR 0027 §2.1）と、品質をどこから選んだか（保存した選択／GPU から／いまユーザーが選んだ） */
  gpuClass?: 'discrete' | 'integrated' | 'mobile' | 'software' | 'unknown';
  qualitySource?: 'saved' | 'gpu' | 'user';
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
  /** 自動露出（ADR 0027 V1）と露出補正 [EV] */
  autoExposure?: boolean;
  exposureEv?: number;
  /** 読み込み中の実験が撮影モード（オフライン描画・カメラキーフレーム）に対応しているか（Milestone 1C） */
  captureSupported: boolean;
  /** カメラパスをリアルタイムでプレビュー再生中か */
  pathPreviewing: boolean;
}

/** UI → Core Engine のコマンド（React state を物理ループから参照しないための唯一の経路） */
export type EngineCommand =
  | { type: 'setQuality'; quality: QualityPreset }
  | { type: 'setDynamicResolution'; enabled: boolean }
  /** 自動露出と露出補正 [EV]（ADR 0027 V1、全実験で共有） */
  | { type: 'setAutoExposure'; enabled: boolean; ev: number }
  | { type: 'resetCamera' }
  /** カメラパスのリアルタイム・プレビュー（null で停止） */
  | { type: 'previewCameraPath'; keyframes: readonly CameraKeyframe[] | null }
  | { type: 'experiment'; name: string; value?: string | number | boolean | Readonly<Record<string, string | number | boolean>> }
  /** 共通の時間制御（Phase 6 / 6A）。エンジンは解釈せず実験の handleCommand に渡す */
  | { type: 'time'; action: TimeAction }
  /** 配置の編集の取り消し・やり直し（ADR 0014）。エンジンは解釈せず実験の handleCommand に渡す */
  | { type: 'edit'; action: 'undo' | 'redo' };

/**
 * 撮影モードの決定的時刻（SPEC §9.2）。EngineContext.capture が存在する間、実験は壁時計ではなく
 * timeSec = frameIndex / fps でのみ状態を進める。
 */
export interface CaptureClock {
  frameIndex: number;
  fps: number;
  /** 映像時刻 [s]（厳密に frameIndex / fps） */
  timeSec: number;
  /** 乱数シード（uint32） */
  seed: number;
}

/** renderOfflineFrame へのオプション（決定的マルチサンプル蓄積, SPEC §9.1） */
export interface OfflineRenderOptions {
  /** 出力解像度 [px]（1080p：1920×1080 または 1080×1920） */
  width: number;
  height: number;
  /** サブピクセル・サンプル数（Halton(2,3) ジッタ） */
  samplesPerFrame: number;
  frameIndex: number;
  /** 固定シードから決めた uFrame のオフセット */
  seedOffset: number;
  /** トーンマップ済み LDR（RGBA8）の出力先。実験はここへ最終フレームを書く。 */
  outTarget: WebGLRenderTarget;
  /** GPU 完了待ち＋マクロタスクへのイールド（Windows TDR 対策。ストリップ・サンプルごとに呼ぶ） */
  yieldToBrowser: () => Promise<void>;
  /** キャンセルされていれば CaptureCancelledError を投げる */
  throwIfCancelled: () => void;
}

/** 字幕用数値オーバーレイ（時刻・固有時間・r・β・dτ/dt・BH 質量など）。key は i18n 'capture.subtitle.<key>' */
export interface CaptureSubtitleData {
  items: { key: string; value: TelemetryValue }[];
  /** 現在のシーンに含まれる信頼度バッジの種類（重複なし） */
  badges: ConfidenceBadge[];
}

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
  /** 実時間の経過秒（撮影中は決定的な映像時刻 k / fps） */
  elapsedSeconds: number;
  /** 撮影モード中のみ設定される決定的時刻（壁時計に依存しない） */
  capture?: CaptureClock;
}

/** 実験モジュール（SPEC §6 準拠。Phase 0 では render / handleCommand を拡張点として追加） */
export interface ExperimentModule {
  id: string;
  titleKey: string;
  badges: BadgeEntry[];
  unitSystem: UnitSystemConfig;
  load(ctx: EngineContext, onProgress?: ModuleLoadProgressCallback): Promise<void>;
  setup(ctx: EngineContext, preset?: PresetConfig): void;
  step(ctx: EngineContext, dt: number): void;
  telemetry(): TelemetryFrame;
  dispose(): void;
  lesson?: LessonConfig;
  /** 描画（Core Engine が毎フレーム step の後に呼ぶ） */
  render?(ctx: EngineContext): void;
  /** 実験固有のコマンド処理 */
  handleCommand?(ctx: EngineContext, command: EngineCommand): void;
  /**
   * 画面上の点（描画の NDC、x・y ∈ [−1, 1]、y は上向き）に何があるか（ADR 0014 §2.2）。右クリックのメニューと左クリックの選択に使う。
   * 未実装の実験では右クリック・クリックで何もしない
   */
  pick?(ndcX: number, ndcY: number): PickInfo | null;
  /**
   * 左ボタンを押したときに、実験が物をつかむか（ADR 0017 §2.1）。true ならその後の動きは視線の回転ではなく dragMove へ、
   * 離したら dragEnd（クリックとしては扱わない）。撮影中は呼ばない。計算は実験の中（rAF 側）で行い、React を通らない
   */
  dragStart?(ndcX: number, ndcY: number, mods: DragModifiers): boolean;
  dragMove?(ndcX: number, ndcY: number, mods: DragModifiers): void;
  dragEnd?(): void;
  /**
   * ホイール（ADR 0031）。ndc はカーソルの位置。true なら実験が処理した（既定の距離のズームはしない）。
   * sandbox：カーソルの位置を中心に寄る・離れる、Ctrl＋ホイールで視野角
   */
  wheel?(ndcX: number, ndcY: number, deltaY: number, mods: DragModifiers): boolean;
  /** 物をつかんでいない左ドラッグで Shift を押しているとき：平行移動（px、右・下が正）。true なら処理した（視線は回さない） */
  pan?(dxPx: number, dyPx: number): boolean;
  /** ドラッグで視線を回す量の倍率（拡大したときに小さく、ADR 0031）。なければ 1 */
  rotateScale?(): number;
  /** 品質プリセット・解像度の変更通知 */
  onResize?(ctx: EngineContext): void;

  // ── 撮影モード（Milestone 1C, SPEC §9.2）。すべて任意：未実装の実験は撮影非対応として扱う ──
  /** 撮影開始：実験の時計を決定的な起点（t = 0）へリセットし、リアルタイム状態を退避する */
  beginCapture?(ctx: EngineContext): void;
  /** 撮影終了（成功・キャンセル・失敗のいずれでも呼ばれる）：退避したリアルタイム状態へ戻す */
  endCapture?(ctx: EngineContext): void;
  /** 決定的マルチサンプル HDR 蓄積でフレームを描き、options.outTarget へトーンマップ済み LDR を書く（step の後に呼ばれる） */
  renderOfflineFrame?(ctx: EngineContext, options: OfflineRenderOptions): Promise<void>;
  /** 現在のカメラリグ＋視点状態をキーフレームとして取得 */
  captureCameraSnapshot?(ctx: EngineContext): CameraKeyframe;
  /** キーフレーム（補間済み）をカメラリグ＋視点状態へ適用 */
  applyCameraKeyframe?(ctx: EngineContext, frame: CameraKeyframe): void;
  /** 字幕用数値オーバーレイの値 */
  subtitleOverlayData?(): CaptureSubtitleData;
}
