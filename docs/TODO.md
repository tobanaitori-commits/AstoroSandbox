# AstroSandbox ToDo・残課題リスト

ユーザー・Antigravity・Claude Code で共有する進捗および残課題の一元管理リストです。
仕様の正本は [`SPEC.md`](../SPEC.md)（v3.1）であり、ここにない優先度低下候補は [`docs/backlog.md`](./backlog.md) を参照してください。

---

## 1. 完了済みマイルストーン

- [x] **Phase 0：技術スパイク**（条件付き完了：実機 p95 計測待ち）
  - 合成方式 A / B / C 比較と **方式 B 採択**（[`adr/0001-compositing.md`](./adr/0001-compositing.md)）
  - Floating Origin（`float64`＋カメラ相対 `float32`）＋対数深度バッファ検証（12 km 中性子星と 10 AU 先の 1,000 R☉ 赤色超巨星）
  - `requestAnimationFrame` と React HUD（10〜15Hz 間引き）分離
- [x] **Phase 1 — Milestone 1A：シネマティック描画基盤＋PG 座標 BH＋降着円盤＋惑星地表視点**
  - HDR（`RGBA16F`）＋ TAA（Halton ジッタ＋YCoCg クランプ）＋ 5 段多重ブルーム ＋ トーンマッピング切替（映像 ACES / 科学 Khronos PBR Neutral）＋ 観測波長 LUT（[`adr/0002-pg-raytracer-and-hdr-pipeline.md`](./adr/0002-pg-raytracer-and-hdr-pipeline.md)）
  - Painlevé–Gullstrand 座標レイトレーサー（放射時刻 `T_emit` 参照、観測者 4 元速度）、Page & Thorne (1974) 閉形式のボリューム降着円盤、事前ベイク HDR 天の川キューブマップ
  - 基準プリセット（`10⁸ M☉`, 円盤 `3〜8.5 R_s`, 惑星 `r = 10 R_s`, 傾斜 `10°`）＋ 一人称「惑星の地表から見上げる」視点
  - 5 種信頼度バッジ（`[ILLUSTRATIVE]` 追加）、`WebGL` コンテキスト喪失復帰、GitHub Actions CI（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）
- [x] **Phase 1 — Milestone 1B：地平面貫通・自由落下と内部・画面分割比較・動的解像度・URL 共有**
  - 非規格化 `(E_∞, q)` PG 測地線による地平面通過〜内部描画、特異点手前 `r = 0.12 R_s` 停止、静止解放落下（サイクロイド）テトラッド（[`adr/0004-horizon-interior-split-view-dynamic-resolution.md`](./adr/0004-horizon-interior-split-view-dynamic-resolution.md)）
  - ホバリング vs 自由落下 画面分割比較、`r ≤ 1` 雨滴系自動切替、青方偏移クランプ（`> 1000x`）
  - 動的解像度（目標 `33.3 ms`, 下限 `0.40x`）、JSON プリセット 3 種、URL パーマリンク共有
  - 地表視点の大気シンチレーション（Kasten & Young エアマス・Young 1967 指数則に基づく星の瞬き、`scintillation.ts`）
  - 単体テスト **9 ファイル・141 テスト全 PASS**
- [x] **Phase 1 — Milestone 1C：撮影モード（決定的オフライン描画＋1080p MP4 書き出し）**（実装完了・**実機での書き出し／再生確認待ち**：下記 §4）
  - [x] `TimeController` 2 段構成 `(epoch, offset)`（`10⁹` 年スケールでも ms 分解能維持）＋ 決定的時刻 `t = k / fps`・固定シード（mulberry32）（`src/core/timeController.ts`）
  - [x] `CameraPath` キーフレーム記録・削除・全消去・JSON 往復・Catmull-Rom（非一様ノット）補間・最短角 `yaw`・視点モード切替はステップ（`src/core/cameraPath.ts`）、リアルタイムのパスプレビュー
  - [x] オフライン HDR マルチサンプル蓄積（TAA 不使用、Halton(2,3) ×2/4/8、`RGBA16F` ping-pong を遅延確保）＋ Ultra 以上の高ステップ品質、横帯分割＋WebGL2 フェンス待ち＋マクロタスク・イールドによる Windows TDR 対策
  - [x] WebCodecs `VideoEncoder`（H.264 High→Main→Baseline 自動選択）＋ `mp4-muxer`（MIT, 遅延読み込み）による **1080p（16:9 / 9:16）MP4 書き出し** ＋ 字幕用数値オーバーレイ・HUD 自動非表示・キャンセル・非対応ブラウザ警告（`src/core/captureRecorder.ts`, `captureController.ts`, `src/ui/CapturePanel.tsx`）
  - [x] [`adr/0005-mp4-muxer-and-offline-capture.md`](./adr/0005-mp4-muxer-and-offline-capture.md) 作成、[`lessons/bh-showcase.md`](./lessons/bh-showcase.md) §7 追記
  - 単体テスト **13 ファイル・197 テスト全 PASS**（1C 追加：`timeController` 16・`cameraPath` 17・`captureRecorder` 17・`offlineAccumulation` 6）
  - ※ 1C 完了後から `SPEC §15 ルール 7`（実験完成時の短尺 MP4 書き出し確認）を適用

---

## 2. 進行中 / 次の実装タスク

- [ ] **Phase 2 — Milestone 2A：事前 ADR 0006 ＋ カー時空レイトレーサー＆相対論的ジェット**（実装完了・**実機でのシェーダー／表示／MP4 確認待ち**：下記 §4）
  - [x] 事前 ADR 0006（`M = 1`, 無次元スピン `χ`, Phase 1 `R_s = 1` との境界規約）
  - [x] §10.2 物理・保存量テスト先行（`tests/kerrPhysics.test.ts`）＋ `src/physics/kerr.ts` / `kerrGeodesic.ts`
  - [x] デカルト Kerr–Schild レイトレーサー（`src/render/raytracer/kerrRaytracer.ts`：D 字型シャドウ・フレームドラッギング・歳差・Blandford–Znajek 準拠ジェット）
  - [x] `kerr-bh` 実験モジュール・JSON プリセット 3 種・URL 共有・撮影モード対応、解説 [`lessons/kerr-bh.md`](./lessons/kerr-bh.md)
  - [ ] ブラウザでコンソール／シェーダーエラー 0 の確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **15 ファイル・247 テスト全 PASS**

---

- [ ] **Phase 2 — Milestone 2B：太陽（恒星）看板シーン**（実装完了・**実機でのシェーダー／表示／MP4 確認待ち**：下記 §4）
  - [x] 物理テスト先行（`tests/solarPhysics.test.ts`, `tests/sunParams.test.ts`）＋ `src/physics/solarModel.ts`（SSM 28 点・周縁減光・LUT）/ `photonRandomWalk.ts`
  - [x] WebGL2 太陽描画（`src/render/sun/`：粒状斑・黒点・5 波長・コロナ・プロミネンスのボリューム・スピキュールのインスタンス描画・切欠き断面・光子の軌跡・全天背景）
  - [x] `sun-showcase` 実験モジュール・JSON プリセット 3 種・URL 共有・撮影モード対応、解説 [`lessons/sun-showcase.md`](./lessons/sun-showcase.md)
  - [ ] ブラウザで光球・内部視点ともエラー 0 の確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **17 ファイル・279 テスト全 PASS**

---

- [ ] **Phase 2 — Milestone 2C：コンパクト天体とガス惑星**（実装完了・**実機でのシェーダー／表示／音／MP4 確認待ち**：下記 §4）
  - [x] 物理テスト先行（`tests/compactPhysics.test.ts`, `tests/compactParams.test.ts`）＋ `src/physics/neutronStar.ts` / `compactCatalog.ts` / `src/audio/pulsarAudio.ts`
  - [x] 中性子星レイトレーサー（`src/render/raytracer/neutronStarRaytracer.ts`）と、白色矮星・褐色矮星・ガス惑星＋ケプラーリング（`src/render/compact/`）
  - [x] `compact-objects` 実験モジュール・JSON プリセット 4 種・URL 共有・撮影モード対応、解説 [`lessons/compact-objects.md`](./lessons/compact-objects.md)、[`adr/0007`](./adr/0007-compact-objects-rendering-and-audio.md)
  - [ ] ブラウザで 4 天体ともエラー 0 の確認、パルス音の同期確認、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **19 ファイル・321 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功

---

## 3. Phase 3 以降のロードマップ（SPEC §11）

- [x] **Phase 3 事前 ADR**：[`adr/0008-webgl2-vs-webgpu-for-phase3.md`](./adr/0008-webgl2-vs-webgpu-for-phase3.md)（Phase 3 は WebGL2 継続＋CPU `float64`＋`InstancedMesh` を採択、WebGPU compute は v2 以降へ延期）
- [ ] **Phase 3 — Milestone 3A：地球軌道描画・彗星看板シーン・SL9 潮汐分裂・チェリャビンスク大気突入**（実装完了・**実機でのシェーダー／表示／MP4 確認待ち**：下記 §4）
  - [x] 物理テスト先行（`tests/cometPhysics.test.ts`, `tests/cometParams.test.ts`）＋ `src/physics/cometImpact.ts`（イオン/ダスト尾・SL9 21 砕片＋引張応力・チェリャビンスクパンケーキ破砕・自動時間スケール）
  - [x] WebGL2 描画（`src/render/comet/`：地球大陸/海面反射/雲/夜景・彗星双尾・地表見上げ・SL9 木星衝突・チェリャビンスク上空見下ろし＋HDR 閃光）
  - [x] `comet-showcase` 実験モジュール・JSON プリセット 4 種・URL 共有・撮影モード対応、解説 [`lessons/comet-showcase.md`](./lessons/comet-showcase.md)
  - [ ] ブラウザで 4 視点ともエラー 0 の確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **21 ファイル・366 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功
- [ ] **Phase 3 — Milestone 3B：多体系 N 体（1PN/2.5PN・重力波チャープ音）・複数 BH レンズ・TDE**（実装完了・**実機でのシェーダー／表示／音／MP4 確認待ち**：下記 §4）
  - [x] 物理テスト先行（`tests/nbodyPhysics.test.ts`, `tests/nbodyParams.test.ts`）＋ `src/physics/nbodyIntegrators.ts`（4 次吉田／Dormand–Prince を分離、[`adr/0009`](./adr/0009-nbody-integrator-separation.md)）/ `postNewtonian.ts` / `tde.ts` / `src/audio/gwChirpAudio.ts`
  - [x] WebGL2 描画（`src/render/nbody/`：最大 3 BH の弱場レンズ重ね合わせ・連星と重力波格子・近点移動のロゼット・TDE 破片 3,500 個・3 体の軌跡）
  - [x] `nbody-lab` 実験モジュール・JSON プリセット 4 種・URL 共有・撮影モード対応、解説 [`lessons/nbody-lab.md`](./lessons/nbody-lab.md)
  - [ ] ブラウザで 4 シーンともエラー 0 の確認、チャープ音の確認、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **23 ファイル・422 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功
- [ ] **Phase 4 — Milestone 4A：超新星爆発タイムライン（SN 1987A・Ia 型）＋ Core 遅延時刻描画・光エコー**（実装完了・**実機でのシェーダー／表示／MP4 確認待ち**：下記 §4）
  - [x] テスト先行（`tests/retardedTime.test.ts`, `tests/supernovaPhysics.test.ts`, `tests/supernovaParams.test.ts`）＋ `src/core/retardedTime.ts`（Core 共通）/ `src/physics/supernova.ts`
  - [x] WebGL2 描画（`src/render/supernova/`：SN 1987A のニュートリノ球殻・放出物 2,500 個・3 重リングの遅延点灯、Ia 型の降着と爆散、ダスト層の光エコーと遅延時刻の小天体）
  - [x] `supernova-lab` 実験モジュール・JSON プリセット 3 種・URL 共有・撮影モード対応、解説 [`lessons/supernova-lab.md`](./lessons/supernova-lab.md)
  - [ ] ブラウザで 3 シーンともエラー 0 の確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **26 ファイル・462 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功
- [ ] **Phase 4 — Milestone 4B：恒星進化トラック（MIST 準拠＋§8.3 相転移規則表）・HR 図・惑星飲み込み**（実装完了・**実機でのシェーダー／表示／MP4 確認待ち**：下記 §4）
  - [x] テスト先行（`tests/stellarEvolutionPhysics.test.ts`, `tests/stellarParams.test.ts`）＋ `src/physics/stellarEvolution.ts`（4 質量の代表トラック・シュテファン＝ボルツマン・初期–最終質量関係・`a·M = 一定`・平衡温度・飲み込み・瞬間的な質量放出）/ `src/physics/phaseTransitions.ts`（§8.3 の規則表を `src/data/phaseTransitions.json` から評価、境界の不確かさ表示）
  - [x] WebGL2 描画（`src/render/stellar/`：黒体色の星と対流セル、惑星と軌道、惑星状星雲、超新星と残骸、飛び去る惑星）、インタラクティブ HR 図（`src/ui/StellarControls.tsx`：マーカー・線のクリックで移動）
  - [x] `stellar-evolution` 実験モジュール・JSON プリセット 4 種・URL 共有・撮影モード対応、解説 [`lessons/stellar-evolution.md`](./lessons/stellar-evolution.md)、[`adr/0010`](./adr/0010-stellar-tracks-and-transition-rules.md)
  - [x] ヘッドレス Chrome（SwiftShader）でシェーダーのコンパイル・コンソールエラー 0 を確認（主系列・AGB・赤色超巨星の表示）
  - [ ] 実機ブラウザでの表示確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **28 ファイル・504 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功
- [ ] **Phase 5：理論ラボ — 通過可能ワームホール・ワームホール・タイムマシン**（実装完了・**実機での表示／MP4 確認待ち**：下記 §4）
  - [x] テスト先行（`tests/wormholePhysics.test.ts`, `tests/wormholeParams.test.ts`）＋ `src/physics/wormhole.ts`（エリス型・モリス・ソーン型の `r(ℓ)`、光線の求積と RK4 参照、楕円積分の解析解との照合、シェーダ用 LUT、アインシュタイン方程式から逆算したエキゾチック物質）/ `src/physics/wormholeTimeMachine.ts`（双子の時計のずれ・光の到達・時間順序の地平面）
  - [x] WebGL2 描画（`src/render/raytracer/wormholeRaytracer.ts`：CPU の 1 次元 LUT を引くだけのフルスクリーン 1 パス、向こう側の空・天球グリッド）
  - [x] `wormhole-lab` 実験モジュール（喉を眺める・通り抜けて振り返る／タイムマシン）・JSON プリセット 4 種・URL 共有・撮影モード対応、喉の断面図と時空図（`src/ui/WormholeControls.tsx`）、解説 [`lessons/wormhole-lab.md`](./lessons/wormhole-lab.md)、[`adr/0011`](./adr/0011-wormhole-lut-raytracing.md)
  - [x] ヘッドレス Chrome（SwiftShader）でシェーダーのコンパイル・コンソールエラー 0 を確認（A 側・B 側・喉の近く・モリス・ソーン型・長い円筒・タイムマシンのパネル）
  - [ ] 実機ブラウザでの表示確認と、短尺 1080p MP4 書き出し（受け入れ基準）
  - 単体テスト **30 ファイル・540 テスト全 PASS**、`tsc --noEmit` エラー 0、`vite build` 成功

### Phase 6：自由配置サンドボックス（SPEC v4.0 §1.6・§11）

予定していたフェーズの実装はここまでで完了した。次の目標は、プリセットを眺めるだけでなく、ユーザーが天体を自由に配置・パラメータ設定し、
任意の場所・任意の時計から現象を観察できるようにすること。

- [x] **BH 内部に入って「戻る」体験の方針を決定**：(a) 巻き戻し（ツール操作として明示、6A）＋ (b) カー BH の最大拡張で別の宇宙へ抜ける（`r₋` を越えた後は `[THEORETICAL]`、6E）。非物理的な「神の視点」での出入り (c) は却下。[`adr/0012`](./adr/0012-bh-interior-return-policy.md)
- [x] **`SPEC.md` v4.0**：§1.6 方針、§10.7 時間観測の検証、§11 Phase 6（6A〜6E）を追加。`CLAUDE.md` の作業対象を 6A に更新
- [ ] **Milestone 6A：時間制御基盤と BH の時間観測（`bh-showcase` 上のパイロット）** ← 現在の作業対象（実装完了・**実機での表示／MP4 確認待ち**：下記 §4）
  - [x] 事前 ADR 0013（[`adr/0013`](./adr/0013-time-control-and-clocks.md)：時間制御コマンド・同時刻の約束 PG `T`・時計を `T` の関数で表す・地平面からの距離を変数にした信号の解法・ビーコン描画）
  - [x] §10.7 のテスト先行（`tests/timeObservation.test.ts` 17 件、`tests/timeControl.test.ts` 10 件）＋ `src/physics/schwarzschildClocks.ts` / `src/core/timeControl.ts`
  - [x] Core 共通の時間制御（`EngineCommand` `time`・`TelemetryFrame.time`・`src/ui/TimeControls.tsx`：一時停止・コマ送り・自動／手動の対数速度・基準時計・巻き戻し）。`bh-showcase` の全視点が対応（落下・分割の再生ボタンは共通パネルへ移動）
  - [x] 「時計」視点（静止・静止落下・雨滴・円軌道、最大 4 個＋遠方の観測者）、時計表、カメラを時計に乗せる、プリセット `time-clocks`
  - [x] 落下時計のビーコン描画（`bhPhase1Raytracer.ts`：`T_emit` 参照・黒体 `gT`・明るさの山 ≤ 1.5 Hz・`prefers-reduced-motion` で無効、静止落下は `clockProbeLut.ts` の表）と、中から見た遠方の時計の表示
  - [x] 時空図パネル（内向き EF 座標）、[`lessons/bh-showcase.md`](./lessons/bh-showcase.md) §9、i18n
  - [x] **配置の操作（[`adr/0014`](./adr/0014-placement-interaction-model.md)、電磁界シミュレータと同じ操作感、6B の試作）**：
    右クリックメニュー（`src/ui/contextMenu.ts`：電磁界シミュレータから移植、検索・キー操作・押せない理由）、時計視点の右クリック／クリック／キー
    （`src/ui/clocksMenu.ts`：Delete・Ctrl+Z／Y・Ctrl+C／V・Space・→・Shift+F10）、「ここ」を光線の逆追跡で決める `src/physics/pgRayPick.ts`
    （時計は放射時刻の位置、置く面は赤道面）、配置図（赤道面を真上から、`ClocksPlacementMap`）、元に戻す（`src/core/editHistory.ts`）と
    巻き戻しの分離、途中で置いた時計の解放時刻（`src/experiments/bh-showcase/clockBoard.ts`）、`ExperimentModule.pick`・`EngineCommand` `edit`
  - [x] **全視点で時計を置く**（ADR 0014 §2.5）：俯瞰・惑星の地表・落下・画面分割（左右）でも右クリック／クリック／キーで置ける（時計の状態とビーコンを全視点で更新、`pick` を全視点に、分割は `splitViewportNdc` で左右へ割り当て、地表は地面方向を「置けない」）。視点を切り替えても時計は続く。時計 0 個を許し、プリセットが配置を決める（`time-clocks` だけ既定 3 個、`ClockBoard.reset`）。時計表・配置図・時空図は全視点で出す（カメラを乗せる操作は時計視点、他の視点の「この時計に乗る」は時計視点へ切り替え）。時計視点への案内だけのメニューは廃止
    - ヘッドレス Chrome（5179）：俯瞰 r = 4.35、落下 r = 2.57、地表の空 r = 8.53、分割の右 r = 1.08 に右クリックで置け、視点切り替えで時計が残る。地表の地面方向は「地面の方向には置けません」、分割の左の中央は「BH の影」。地表で Ctrl+Z が効く。コンソールエラー 0（favicon の 404 のみ）
  - [x] **画面の配置を電磁界シミュレータに合わせる**（[`adr/0015`](./adr/0015-hud-layout.md)）：上にツールバー（実験の切り替え ▾・元に戻す／やり直し・＋ 置く ▾・視点を戻す・共有・HUD を隠す、`src/ui/layout/Toolbar.tsx`）、左の列に解説（実験名・単位系・信頼度バッジ）・時計の表・時空図・計測、右に設定のパネル（タブ「実験」「表示」「撮影」、畳める・幅を変えられる・覚える、`src/ui/layout/SidePanel.tsx`）、下に時間制御の帯（再生・コマ送り・自動／手動・速さ、基準の時計と巻き戻しは「詳細 ▾」、`TransportDock`）。ヘッドレス Chrome で bh-showcase・comet-showcase の表示、詳細の窓、パネルの開閉、ツールバーからの実験切り替えを確認
  - [x] comet・nbody・supernova・stellar・wormhole（タイムマシン）の再生ボタンを下の帯へ移した（6B、[`adr/0019`](./adr/0019-playback-only-transport-dock.md)）。速さのつまみ（自動／手動）を各実験へ広げるのは 6C 以降
  - [ ] 3D の投影の中心を左右の窓のあいだへ寄せる（ADR 0015 §2.1、6C で）
  - [ ] 実機確認（エラー 0、統合 GPU Low＋動的解像度 p95 ≤ 33.3 ms、時計 2 個以上の短尺 1080p MP4、右クリックで置く・配置図・Ctrl+Z の操作感）
  - 単体テスト **36 ファイル・601 テスト全 PASS**（`pgRayPick` 7・`clockBoard` 15・`editHistory` 7・`contextMenu` 5 を追加）、`tsc --noEmit` エラー 0、`vite build` 成功
  - ヘッドレス Chrome（SwiftShader）での確認：`time-clocks` の遠方視点・時計に乗る視点・手動速度・開始時点への巻き戻しが描画され、シェーダーとコンソールのエラーは 0（favicon の 404 のみ）。SwiftShader では 1 フレームに数秒かかり、1 フレームの進みには上限があるため、「地平面を越える直前」の自動保存までは到達していない（実機で確認）。なお `hover-vs-fall` の分割視点は SwiftShader 上で全面黒になるが、変更前の HEAD でも同じ（6A による退行ではない。実機で要確認）
  - 6A で見送ったもの（ADR 0013 §1.5）：既存の落下・分割視点の時計視点への統合（6B）、時計の構成のパーマリンク化
- [ ] Milestone 6B：ワールドモデル・シーン JSON・配置 UI・重力計算（事前 ADR：§8.2 `Body` の正式化）。配置 UI は ADR 0014 の操作を天体へ広げ、置く面の選択と ◆ のドラッグ移動を足す
  - [x] 前半（[`adr/0016`](./adr/0016-world-model-and-sandbox.md) §3.1）：`src/world/`（太陽単位・天体の型・シーン JSON・`World`）、`sandbox` 実験（プリセット 4 種、右クリックで 5 種の天体と時計を静止／円軌道で置く、パラメータ編集と導出量、1PN の切り替え、接触で止める、強い重力の知らせ、置く面 xz／xy／yz、見やすく、共通の時間制御と巻き戻し）
  - [ ] 実機での確認：iGPU での fps、右クリックの操作感、ズームの範囲（中性子星の近く〜数千 au）、太陽と地球の自動の速さ（時計の 0.3 au の周期で決まるので地球は約 2 分で 1 周。速すぎ・遅すぎの感触）
  - [x] 後半の 1 回目（[`adr/0017`](./adr/0017-sandbox-drag-scene-link.md)、2026-12-10 夜間）：◆ のドラッグ移動（選んだ天体だけ・Shift で 1 軸・Ctrl で格子の 1/4 に吸い付く・天体の中へは動かない・速度は変えない・1 回のドラッグが 1 回の元に戻す、Core に `ExperimentModule.dragStart/dragMove/dragEnd`）、
    置く面「視線に垂直（選んだ天体を通る）」、天体の名前の欄、シーンのパーマリンク（`?exp=sandbox&scene=…&plane=…&ex=…`、`src/world/sceneCode.ts`：短い形の JSON を base64url、圧縮ライブラリなし）、
    JSON の書き出し・読み込み（ブラウザの中だけ）、プリセット 3 種を追加（三体の 8 の字解・ピタゴラスの三体（nbody-lab から）・太陽系の内側 `[APPROXIMATION]`）。
    元に戻すで「動かした天体」の位置・速度を戻すように `World` の履歴に `restoreMotion` を追加（以前は「円軌道にする」の元に戻すで速度が戻らなかった）
    - テスト：`tests/sceneCode.test.ts` 8・`tests/sandboxDrag.test.ts` 8・`tests/sandboxWorld.test.ts` +6。全 40 ファイル・652 テスト PASS
    - ヘッドレス Chrome：空のシーンに恒星と惑星を置き、惑星を選んでドラッグ（0.41 au → 0.72 au）、Ctrl+Z で戻る、視線に垂直な面、共有 URL（scene=、284 文字）を開き直して同じ天体が出る、新しいプリセット 3 種の表示。コンソールのエラーは favicon の 404 のみ
  - [x] 後半の 2 回目：撮影モード対応（[`adr/0018`](./adr/0018-sandbox-capture.md)、2026-12-10 夜間）：`beginCapture`／`endCapture`／`renderOfflineFrame`／`captureCameraSnapshot`。
    撮影を始めた時点の状態から撮り、終わったら世界の運動・時間制御・軌跡・選択などを戻す（配置と元に戻すの履歴は変えない）。撮影中は一時停止でも進め、接触でも時間制御は止めない。
    映像には ◆ と置く面の格子を描かない。カメラのキーフレームは視点 `sandbox` で向きと距離だけを補間し、注視点は追っている天体に合わせる。字幕は座標時（日）・天体の数・最大の `GM/(rc²)`
    - テスト：`tests/sandboxCapture.test.ts` 7（2 回撮っても同じ映像になる決定性を含む）。全 41 ファイル・659 テスト PASS、`tsc --noEmit` エラー 0
  - [ ] 実機での確認（撮影）：`sandbox` の 16:9 / 9:16 短尺 1080p MP4 の書き出しと再生（SPEC §15 ルール 7）、映像に ◆ と格子が出ないこと、撮影後に元の状態へ戻ること
  - [x] 後半の 3 回目：再生だけの実験を下の帯へ（[`adr/0019`](./adr/0019-playback-only-transport-dock.md)、2026-12-10）。comet・nbody・supernova・stellar・wormhole（タイムマシンの視点だけ）が
    `TelemetryFrame.time` を返し、帯に再生／一時停止・コマ送り・⟲ 最初からを出す（速さのつまみ・基準の時計・巻き戻しは出さない：`TimeTelemetry.rateControl = false`）。右のパネルの再生・最初からのボタンは外した（場面ごとの速さの設定は残す）。
    終わりまで進んだあとの再生は最初から。Space・→ もこれらの実験で効く。sun・compact・kerr は再生ボタンを持たないので対象外。`stellar-evolution` をプリセットなしで開くと telemetry が落ちる隠れた不具合も直した
    - テスト：`tests/playbackDock.test.ts` 23。全 42 ファイル・682 テスト PASS、`tsc --noEmit` エラー 0、`vite build` 成功
    - ヘッドレス Chrome：nbody-lab・supernova-lab・wormhole-lab（タイムマシン）で帯（❚❚・コマ送り・⟲）が出て、右のパネルに再生ボタンがないことを確認
  - [ ] 実機での確認（帯）：5 つの実験で帯の一時停止・コマ送り・最初から、Space・→、nbody のチャープ音が一時停止で止まること
  - [ ] `stellar-evolution` の惑星系のプリセット化：恒星の年齢を進めないサンドボックスでは赤色巨星が惑星を飲み込む場面が出ないので、6F（恒星の一生）でまとめて行う（6B からは外す）
  - [ ] 実機での確認（後半）：ドラッグの操作感（つかめる大きさ・Shift／Ctrl）、名前の欄、JSON の書き出し・読み込み
- [x] Milestone 6C：汎用観測者と描画の振り分け（事前 ADR：近くの天体 1 つを厳密に描き、他は全天キューブマップ＋弱場レンズ `[APPROXIMATION]`）（実機確認は残る）
  - 方針（2026-12-10、ユーザー決定、[`adr/0020`](./adr/0020-all-presets-from-sandbox.md)）：**すべてのプリセットは sandbox のシーンから作る。既存の実験は残す。** 載せ替えたプリセットは同等性テストで元の実験と同じ値が出ることを確かめる
  - [x] 6C の事前 ADR（[`adr/0021`](./adr/0021-sandbox-exact-routing.md)：描画の振り分け・キューブマップの空・カメラの観測者、6C-1〜6C-4 の段階）
  - [x] 6C-1：カメラが BH に近い（d ≤ 1000 r_s、離れるのは 1300 r_s）とき、その BH を PG レイトレーサーで厳密に描き、他の天体と空はカメラの位置からの全天キューブマップ（ラスタ、α = 0）をレイトレーサーの空にする（他の天体も BH のレンズで曲がる、無限遠とみなす `[APPROXIMATION]`）。
    カメラは静止した観測者（BH が動いていれば逆向きにブースト）、1.05 r_s より内側は雨滴の観測者。HUD に「カメラの観測者」「厳密に描く BH からの距離」。撮影（横帯）にも対応。
    `src/render/sandbox/exactRouting.ts`（純粋な関数）・`bhExactView.ts`。テスト `tests/sandboxExactRouting.test.ts` 9。ヘッドレス Chrome：10 M☉ の BH から 30 r_s で影・光子リング・恒星のレンズ像を確認
  - [x] 6C-2（前半）：スピンのある BH はカーのレイトレーサー（Kerr–Schild、r_g 単位、カメラは ZAMO、地平面の 1.03 倍より内側は「未計算」で黒）、中性子星は中性子星のレイトレーサー（PG、自転・扁平は無視 `[APPROXIMATION]`、星の内部は未計算）で描く。
    `src/render/sandbox/exactView.ts`（3 種のレイトレーサーを必要なときに作る）。テスト +4（ZAMO の正規直交・ブースト・未計算の境目、種類の振り分け）。ヘッドレス Chrome：χ = 0.95 の BH から 12.5 r_s、中性子星から 6 R_s を確認
  - [x] 6C-2（後半・属性）：BH に降着円盤・円盤の傾き（歳差）・ジェット、中性子星に自転とパルサーのビームを属性として足し、元の実験と同じ式・定数（各 params.ts へ移した）で描く。シーンの符号 v2（v1 も読める）。ADR 0021 §5
  - [x] 6C-2（後半・プリセット）：`kerr-high-spin-shadow`・`kerr-relativistic-jet`・`pulsar-lensing` を sandbox のプリセットに（同等性テスト付き）。シーン JSON に視点の方位角・仰角・視野角と手動の速さを足した。ADR 0021 §6
  - [x] 6C-3（前半）：シーンの観測者（止まる・周回・落下、基準の天体 1 つの時空で厳密、[`adr/0022`](./adr/0022-sandbox-observers.md)）。右のパネルの選んだ BH・中性子星から置ける。プリセット `kerr-extreme-time-dilation`・`bh-infall` を同等性テスト付きで
  - [x] 6C-3：画面の分割（`observer.split`、プリセット `bh-hover-vs-fall`、同等性テスト）
  - [x] 画面の分割の左右の見出し（観測者・半径・固有時間）と境目の線（bh-showcase と同じ文言。青方偏移・必要な加速度・β はまだ出していない）
  - [x] 6C-3：公転する惑星の地表（周回の観測者の `surface`、プリセット `bh-planet-surface`、同等性テスト）
  - [x] シーンの表示 `display`（波長・トーンマップ・格子、ADR 0021 §7）。`pulsar-lensing` に格子
  - [x] 6C-3（残り）：BH のまわりの時計（[ADR 0023](./adr/0023-sandbox-clocks.md)）。bh-showcase の時計の位置・テトラッド・ビーコンを共有のモジュールへ切り出し、シーンの `clocks`（`src/world/sceneClocks.ts`）、厳密な描画のビーコン、時計の表と時空図、プリセット `bh-time-clocks`（同等性テスト）。ヘッドレスで元の time-clocks とほぼ同じ値・絵になることを確認
    - [ ] 見送り：sandbox で時計に乗るカメラ・右クリックで時計を置く・時計の編集（観測者モードで代わりになる。必要なら 6D 以降）
  - [ ] 観測者モードの実機確認：ドラッグで視線・ホイールで視野角が変わること、地平面を越える落下の見え方、kerr の順行の観測者の見た目を kerr-bh と並べて（SwiftShader では両方とも黒い）
  - [ ] 実機確認：kerr の 2 プリセット・パルサーの見た目と fps（kerr-bh・compact-objects と並べて比べる）
  - [ ] 6C-1 の実機確認：BH に寄ったときの fps（キューブマップ 6 面＋レイトレーサー）、境目（1000／1300 r_s）での切り替わり、地平面の内側の見え方（SwiftShader では中心を向くと全面黒。bh-showcase の内側も SwiftShader では黒になるので実機で）、厳密に描くあいだ ◆ と格子が出ないこと
  - [x] nbody `mercury-1pn-precession` → sandbox `bh-precession`（光速は変えず、いて座 A* の質量の BH と 1 M☉ の恒星で同じ無次元の条件 G(M+m)/(ac²) = 1/81・e = 0.5 を作った）。同等性テスト `tests/presetEquivalence.test.ts`：1 周あたりの近点移動が nbody-lab の実測と 1% 以内で一致
  - [x] 載せ替え：`bh-showcase` 4 種（`planet-surface`・`infall-comparison`・`hover-vs-fall`・`time-clocks` → `bh-planet-surface`・`bh-infall`・`bh-hover-vs-fall`・`bh-time-clocks`）
  - [x] 載せ替え：`kerr-bh` 3 種（`high-spin-shadow`・`relativistic-jet`・`extreme-time-dilation`）
  - [x] 載せ替え：`compact-objects` 4 種（`pulsar-lensing`・`white-dwarf`・`brown-dwarf`・`gas-giant-ring`）。白色矮星・褐色矮星・ガス惑星は近接描画（[ADR 0024](./adr/0024-sandbox-close-view.md)：天体の属性 v3・褐色矮星の種類・compact-objects のシェーダーへの振り分け）。ヘッドレスで元の実験とほぼ同じ絵を確認
    - [ ] 実機確認：近接描画の fps、30／40 半径での切り替わり、天体の内側にカメラが入ったときの見え方
  - [x] 載せ替え：`sun-showcase` 3 種（`solar-overview`・`photosphere-halpha`・`solar-interior-walk`）。太陽の近接描画（[ADR 0025](./adr/0025-sandbox-sun-close-view.md)：初期質量 1 M☉ の主系列の恒星を SunScene で、`display.starInterior`・`probeRadius`・`spots`・`corona`、光球に立つ `standOn`）。ヘッドレスで元の実験とほぼ同じ絵を確認
    - [ ] 実機確認：光球に立ったときのドラッグ（視線）・ホイール（視野角）、断面の探針のスライダー、太陽の近接描画の fps
  - [x] **6C の完了条件の 14 種はすべて sandbox のプリセットになり、同等性テストが通った**（実機での見た目・fps の確認は上の各項目）
  - [x] 修正：観測者・光球に立つときの視線（ドラッグ）が描画で注視点の向きに戻っていた（`render`・撮影が `updateCamera` を視線なしで呼んでいた）。step で決めた視線を描画でも使うように
- [x] 時計を懐中時計の文字盤に（金の縁・白いエナメル・3 本の針が τ_emit を指す・近いと目盛とローマ数字）、表と時空図のアイコン、時計の表の「精密 ns・ps」（計算の不確かさより細かい桁を出さない）。bh-showcase と sandbox で共有（[ADR 0026](./adr/0026-pocket-watch-clocks-precise-time.md)）
  - [ ] 実機確認：文字盤の見た目（遠い・近い・レンズの多重像）、内蔵 GPU での fps が変わらないこと、精密表示の桁が一時停止で読めること
- [ ] **映像品質トラック V（SPEC §9.4、[ADR 0027](./adr/0027-visual-quality-track.md)）**：科学的な正しさを保って映画に近い映像へ。単体 GPU では品質を上げる
  - [x] V0：GPU の種類から品質の既定（単体 → High、内蔵 → Medium、携帯・ソフトウェア → Low）、選んだ品質の保存
  - [x] V1：自動露出（GPU だけの測光と順応、EV 補正、既定オフ・HUD の表示で入れる）
  - [x] V4-彗星：尾をボリュームのレイマーチに（塵：シンダイン格子からの柱密度の表＋前方散乱、イオン：光行差の軸の筋）
  - [x] V3 第 1 段：大気の単散乱（comet-showcase の地球、実際の厚さ、2 流の近似）、サン・グリント（Cox & Munk）
  - [x] V3 第 2 段：Hillaire の透過率・多重散乱・天空照度の表（ADR 0027 §8）。comet-showcase の地球・地表から見上げる空、sandbox の岩石惑星に適用
  - [x] bh-showcase・sandbox の地表から見上げる空を表の式に（ADR 0027 §8）
  - [x] 太陽の円盤による昼夜の境のぼかし（ADR 0027 §8）
  - [ ] V3 の残り：sky-view の表で高速化（実機の fps を見てから）
  - [ ] 実機：bh-showcase の地表視点の fps（空の 12 歩の散乱が増えた）
  - [ ] 実機：表の前計算（大気ごとに約 0.2 秒）で初めて近づくときに引っかからないか
  - [ ] V2：ボリュームの部品を共有の GLSL へ切り出す（星雲・超新星残骸で使うとき）
  - [x] 降着円盤のケプラー回転で流れる模様は既にある（フローマップの 2 位相、Page–Thorne、一般相対論の g）
  - [x] V4-岩石惑星：sandbox の岩石惑星の近接描画（気候の区分：宇宙の海岸線・暴走温室・溶岩、地球・火星・金星の大気、真空の天体のクレーターと衝効果、ADR 0027 §7）
  - [ ] 実機：岩石惑星の近接描画の fps と見た目（温暖・火星型・金星型・真空・溶岩・凍結）
  - [x] 雲の影（地球型の岩石惑星・comet-showcase の地球。輪の影はガス惑星で実装済み）
  - [x] SN 1987A のリングの色を輝線の比から（ADR 0027 §9）。時期ごとの比・X 線で光る段階は 6F
  - [x] 彗星のコマの緑（C₂ スワンバンド）、環の前方散乱（薄い層の単散乱・氷と塵の 2 種、ADR 0027 §9）
  - [x] sandbox の惑星に自転軸の傾き（obliquityDeg、符号 v4、ADR 0027 §9）。軸の方位（+x 以外）は未対応
  - [ ] 実機：傾いた惑星の近接描画（環の照らされ方・背景の天球がずれないこと・地表に立つ観測者との組み合わせ）
  - [x] V4 の残り：岩石惑星の地表に立つ見え方（北緯 35°・高さ 50 m、空は大気の表、星は目の順応、ADR 0027 §10）
  - [ ] 実機：岩石惑星の地表に立つ（fps・日の出の色・丘のシルエットのちらつき・自転で昼夜が巡る速さ）
  - [x] 修正：近接描画の背景に位置の目印の輪が焼き込まれ、太陽のまわりの輪に見えた（ユーザーの指摘）
  - [x] 地表から見上げる雲を積雲のボリュームのレイマーチに（ユーザーの指摘：散り散り・立体感がない。ADR 0027 §10）
  - [ ] 実機：積雲のボリュームの fps（内蔵 GPU の Medium で 24 標本 × 影 3 歩）と、TAA で粒状の雑音が消えるか
  - [x] 実在の星表（HYG v4.1、11.9 万個）と深宇宙天体（592 個）を天球に（ADR 0028）。sandbox は黄道 J2000、自転軸の傾きの向きを天の北極側へ
  - [ ] 実機：星表の読み込み（1.2 MB）・毎フレームの明るい星の参照の fps、星座の見え方、深宇宙天体（アンドロメダ銀河・オリオン大星雲・大小マゼラン雲）
  - [ ] 6D：日時・場所の指定で星空を正確に（恒星時・歳差・章動・固有運動・大気差、天体暦）。ADR 0028 §2.4
  - [x] 皆既日食（ADR 0029、ユーザーの承認で 6D から前倒し）：日食の幾何・大気の本影と半影・月の円盤・コロナ（Baumbach）・紅炎・目の順応、プリセット total-solar-eclipse、視野角の下限 1°
  - [ ] 実機：日食のプリセットの fps、コロナ・ダイヤモンドリングの見え方、地平線の夕焼けのような輪、宇宙から見た月の影
  - [ ] 月食・流星群・小惑星の衝突（ユーザーの要望。順番は相談）
  - [x] 天の川を ESO のパノラマ（StarNet2 で星を除去）に。右のパネルに「クレジット」タブ（HYG・ESO）。ADR 0028 追記
  - [x] 深宇宙天体の画像 14 枚（ESO、AVM で天球に合わせ StarNet2 で星を除去）を毎フレーム描く。ADR 0028 追記 2
  - [x] ESA/Hubble の 4 枚（M51・M104・かに星雲・環状星雲）を追加、アトラスを 512 px × 8×4 に（GPU 約 45 MB）
  - [x] 広い北天の天体の画像：NOIRLab の 14 枚（M31・プレアデス・バラ・馬頭・北アメリカ・カリフォルニア・M81/82・はくちょう座ループ・魔女の横顔・IC 1396・三日月・コーン・バブル・M101）。区画は上限の 32
  - [x] メシエ天体の網羅（散開星団などを除く 81 天体、計 93 区画、区画の大きさは天体ごと、空のマスの索引。ADR 0028 追記 4）
  - [ ] 実機：93 区画の fps（マスごとに最大 8 区画を調べる）とアトラス 4096×2688 のメモリ（内蔵 GPU）、おとめ座銀河団・球状星団の見え方
- ユーザーの要望（2026-12-10 夜、順番：メシエ → UI → 雲 → 流星群 → 月食 → 小惑星）
  - [x] プリセットをボタンの列からドロップダウン（分類つき）に（ADR 0031）
  - [x] ズームの操作：Ctrl＋ホイールで視野角（背景も拡大）、カーソルの位置を中心にズーム、Shift＋ドラッグで平行移動（ADR 0031）
  - [ ] 実機：カーソルへのズーム・Ctrl＋ホイール・Shift＋ドラッグの操作感、トラックパッドのピンチ（視野角になる）
  - [x] 拡大したとき（視野角が狭い）のドラッグの回転を小さく（(視野角/40°)^1.5、ADR 0031 §6）
  - [ ] 提案中：皆既の前後の影の帯（shadow bands）。コロナは数分では揺らがない（物理）ので揺らさない
  - [x] 雲の量のスライダー（display.cloudAmount）、ずらしを interleaved gradient noise に、曇り空の雲底を two-stream の拡散光で明るい灰色に（ADR 0027 追記）
  - [ ] 実機：雲のザラザラが消えたか（TAA で平均されるか、時間を速くしたとき）、曇り空の明るさ、雲の歩数が増えた分の fps
  - [x] 皆既日食の影がぼやけすぎ（ユーザーの指摘）→ 太陽の周縁減光（u = 0.6）を入れた見えている明るさ（limbDarkenedVisibility、GLSL も同じ積分）。皆既の近くで残る細い縁が暗いので影の芯が締まる（ADR 0029 追記）
  - [x] 宇宙から見た地球が安っぽい・雲がない（ユーザーの指摘）→ 地球と同じ質量・半径で温暖な惑星には NASA Blue Marble（2004 年 7 月）を貼る。雲の量のスライダーは観測地のまわり（約 1,500 km）だけ、緯度ごとの雲の多さ（熱帯収束帯・亜熱帯の晴れ・中緯度）と砂漠の晴れ、雲頂のむら（ADR 0027 追記）
  - [ ] 実機：Blue Marble（4096×2048、約 0.8 MB）の読み込みと見え方、ユーザーの画面に出た格子状の模様が消えたか（ヘッドレスでは再現しない。動的解像度・TAA との関係を確認）、日食の影の芯
  - [x] 彗星をサンドボックスへ（ADR 0032）：画面全体のレイマーチ（塵の尾の面の表・イオン尾の筋・コマ）、百武・ネオワイズのプリセット、イオン尾のギザギザを直した
  - [x] 視点パネル（宇宙から見る／地上に立つ、立つ天体・緯度・経度・高度）、時間の逆戻し、軸のガイド、方位・経緯線・天体と星座の名前の ON/OFF、星の瞬き、夜の暗順応と大気光、広角で星が消える／玉になる問題（ADR 0033）
  - [ ] 実機：彗星のレイマーチの fps（内蔵 GPU）、地上から見た尾の明るさ、星の瞬きの強さ、視野角 120° の星、重ね書きの文字の重なり、軸のガイドのクリック
  - [x] 大彗星の例のプリセット comet-great-fictional（架空、H = 2・核 12 km・Δ 0.12 au・近日点 0.45 au の放物線、7 月の夜の北西の空）
  - [ ] 百武彗星の塵を 0.35 に、Na の黄色の尾。実機：大彗星のコマの明るさ・尾の長さ
  - [x] 地上の風景（平原・海・山頂・町、ADR 0034）：海面の反射ときらめき（Cox & Munk）、山並みと雪線、建物・窓・光害
  - [ ] 実機：海の波・きらめきの見え方と fps（反射の散乱の積分が 1 回増える）、山並みの大気遠近法、町の光害の明るさと星の消え方
  - [x] 彗星を海に映す（キューブマップの反射、ADR 0034）、太陽に立つときの緯度経度（ADR 0036 追記）
  - [x] ダブルクリックで天体を拡大 → 地表の点をダブルクリックでそこに降りる（ADR 0035）
  - [x] 空の近い天体を画素ごとに（月から見た地球：Blue Marble・満ち欠け・地球照の地面、ADR 0036）
  - [ ] 実機：ダブルクリックの操作感（選択中の天体のダブルクリック、つかむ操作との区別）、降りるアニメーションの途中の近接描画の切り替え、月から見た地球の雲の見え方、地球照の地面の明るさ
  - [x] 彗星の核に立つ（ADR 0037）：大気なしの暗い地表（アルベド 約 0.05）、コマの中から見た空（柱密度 θ / sin θ、昼の尺度に直す）
  - [ ] 実機：大彗星の核に立ったときの空と地面の明るさ（昼側・夜側）、ダブルクリックで核に降りる。コマの光の中で星を消す（目の順応）か検討。核の不規則な形・ジェット
  - [x] 重ね書きの設定のシーンへの保存（ADR 0033 追記。雲の量・風景が保存されない不具合も直した）
  - [x] 地球の夜側の街の明かり（NASA Black Marble 2016）・月の地図（USGS の Clementine 750 nm・LOLA の地形）（ADR 0041）
  - [ ] 実機：夜の地球の街の明かりの明るさ、月の見え方、画像の読み込み時間。地上の光害を Black Marble から決める
  - [x] 軌道のデータで動く天体 rails（ADR 0042）：惑星の衛星 19・探査機 22・人工衛星 4（ISS・ハッブル・天宮・ひまわり 9 号）、準惑星 8・小惑星 19・彗星 20 を日時の太陽系に。日時のパネルで組の入り切り
  - [x] 光の速さの補正（ADR 0042）：光時間（見える位置 x − vτ）・光行差（観測者の速度でカメラを β⊥ 傾ける）
  - [x] 見かけの等級（ADR 0042 追記）：「見やすく」を切ると、地表から見た惑星・小天体・人工衛星を星と同じ尺度の点で（人工衛星は地球の影で消える）
  - [x] 部分日食でコロナが見えていた：太陽のまわりの光暈（K E/θ²）を地上の空に足した。皆既日食のプリセットは雲なし（ADR 0042 追記）
  - [ ] 実機：日時の太陽系（約 110 天体）の fps、探査機・衛星の名前の重なり、ISS の通過（夕方・明け方だけ光る）、部分日食の空の明るさ・ダイヤモンドリングの頃にコロナが現れる見え方、光暈が普段の昼の空で強すぎないか
  - [ ] 人工衛星のデータの更新（scripts/buildArtificial.ts を作った日の前後 45 日だけ）。長い期間は TLE の履歴（CelesTrak）を検討
  - [ ] 探査機の惑星・小惑星を回る時期（カッシーニの土星、ジュノーの木星、ドーンのベスタ／セレス、MESSENGER の水星）：親を惑星にした表
  - [x] 月のクレーターの落ちる影（ADR 0043）：LOLA の標高の地図を同梱し、太陽の方向へ地平線の高さを調べる（球の丸みも）。傾きの画像は標高の差に置き換え
  - [ ] 実機：月の影の fps（月の画素ごとに 29 回の読み）、望遠鏡の倍率での見え方。高解像度の区画（地図の 4.7 km より細かい所）
  - [ ] 宇宙から見た点の天体の見かけの等級（いまは地表から見たときだけ）
  - [x] 月食（ADR 0038）：立っている惑星の影（恒星の円盤の重なり＋大気で屈折した赤い光）、プリセット total-lunar-eclipse
  - [ ] 実機：皆既中の月の色と明るさ（輝度の 0.25 乗の圧縮）、半影の見え方、時刻を進めたときの影の動き。月の円盤の模様（海・高地）
  - [x] 流星群（ADR 0030）：母天体の軌道から放射点・速さ・ZHR（ペルセウス座・ふたご座・しし座・散在流星）、地表の空に流す、数の倍率、プリセット meteor-geminids、TAA の反応マスク
  - [ ] 実機：流星の明るさ・線の太さ（反応マスクの効き）、×10 の見え方、fps。永続流星痕・火球
  - [x] 小惑星の大気突入を地表から（ADR 0039）：大火球・空中爆発（simulateEntry と発光効率）、町を照らす光、煙の痕、プリセット asteroid-airburst
  - [ ] 実機：火球の明るさ・白飛び・地面の照らされ方、痕の見え方。衝撃波の到着（約 2 分後）の表示、地面に届く衝突（クレーター）
  - [x] 流星群の出現数を地球と流星体の帯（母天体の軌道）との距離から（ADR 0030 追記。日付だけで出ていたのを改めた）
  - [x] 日時を指定した太陽系（ADR 0040）：Astronomy Engine で太陽・8 惑星・月・ガリレオ衛星・冥王星、自転軸の黄経 poleLonDeg、グリニッジ恒星時・IAU の自転角、シーンの日時 epoch、右のパネルの「日時」、プリセット solar-system
  - [ ] 実機：地球に立って実際の空（星図アプリなど）と比べる、日時の入力の使い勝手、15 天体の fps。土星の衛星・小惑星、月・火星の地表の地図
  - 回答済み：皆既日食のコロナが動かないのは数分では実際に変わらないため（流線は数時間〜数日で変わる）
  - [ ] 実機：深宇宙天体の画像の明るさ（見やすさ 3 倍）・区画の数 18 のループの fps（BH のレイトレースでも毎画素）
  - [ ] 実機：天の川の画像の明るさ（係数 0.55）、キューブマップ 512 px/面での解像感（高品質で 1024 にするか）
  - [x] 岩石惑星の地表の空に雲（地球型・凍結、ADR 0027 §10）
  - [x] 雲の縁の前方散乱（ADR 0027 §10）
  - [x] 溶岩の地表の近景（近くだけ細かい尺度の割れ目・対流のむら、ADR 0027 §10）
  - [ ] 実機：溶岩惑星の昼夜の境（1400〜2000 K の帯）に立ったときの割れ目の見え方
  - [ ] 実機確認：単体 GPU で High が選ばれること、自動露出の順応の見え方、彗星の尾・地球の大気の fps（内蔵 GPU の Medium で 30 fps 前後か）
- [ ] Milestone 6D：天体同士の相互作用と「未計算」表示。目標シーン：大きな彗星が地球のすぐ近くを通ったら学術的にどう見えるか。空いっぱいに広がる尾（遠近法で反太陽点へ収束）を物理から再現し、色は観測どおり、分裂・落下は軌道計算しだい（無理に落とさない）。観測する場所は地上の任意の地点・時刻から上空の高度（10 km〜静止軌道・月）・彗星のそばまで選べる（6C の汎用観測者）。SPEC §11 6D
  - [x] 6D の事前 ADR（[`adr/0044`](./adr/0044-interaction-rules.md)：規則表・合体・潮汐破壊・彗星の分裂と突入）← 現在の作業対象
  - [x] 6D-1：規則表（`src/data/interactionRules.json`・`physics/interactionRules.ts`）・ワールドへの適用（swallow・uncomputed）、出来事の知らせ（8 秒）、時間を戻す・巻き戻しで元の天体に戻る
    - [ ] 実機：恒星・BH・惑星に落とす操作で知らせが読めるか、時間を戻して戻るか
  - [x] 6D-2：2.5PN の放射反作用（シーンの `gravity.radiationReaction`、時間を戻すときは符号を反転）、BH の合体（5 GM/c²、残りの質量・スピン、`physics/bhMerger.ts`）、
    プリセット `bh-gw-chirp`（`scripts/genGwChirpPreset.ts`）。同等性テスト：合体までの時間が BinarySim と 2 GM/c³ 以内・残りの質量が一致。重力波のテレメトリ（f_GW・h・合体までの時間）
    - [x] チャープ音（nbody-lab の GwChirpAudio、重力のパネルで入り切り）。[ ] 重力波の波形の帯（nbody-lab は 3D の波の面）は未
    - [ ] 実機：合体の前後の見た目（2 つの BH の厳密描画の切り替わり）、fps
  - [x] 6D-3：潮汐破壊（規則 `bh_tidal_disruption`、r_t > r_+ のとき r_t で恒星を破片の流れに、`world/tdeStream.ts`：ケプラーの試験粒子 3,000 個・Δε・t_fb・降着率）、
    プリセット `bh-tde`（`scripts/genTdePreset.ts`）。同等性テスト：結果・近点・t_fb・束縛の割合が TdeSim と一致、10⁹ M☉ は丸呑み。
    bh-precession の恒星は近点で潮汐破壊されるので 1 M☉ の白色矮星に替えた（以前の注記は係数 2.44 を落としていた）
    - [ ] 降着の光（t_fb の後に BH のまわりが明るくなる）、共有 URL に破片の流れを入れる（今は時刻 0 の天体だけ）
    - [ ] 実機：破片の点の見え方・数か月後の流れの形、fps
  - [x] 6D-4：彗星の潮汐分裂（規則 `comet_tidal_breakup`、min(ロッシュ限界, 応力 = 強度 30 Pa の距離) で同じ体積の 21 個に、`physics/cometBreakup.ts`。
    破片は試験粒子で、同じ分裂の破片どうしはぶつからない）、プリセット `sl9-tidal-breakup`・`comet-earth-orbit`・`comet-surface-tail`
    （`scripts/genSl9Preset.ts`・`scripts/genCometShowcasePresets.ts`）、チェリャビンスクは既存の `asteroid-airburst`。
    同等性テスト：SL9 の分裂の時刻・破片の数、突入の高度・エネルギー、彗星の日心距離・近日点距離・イオン尾の光行差・塵の尾の長さと曲がり
    - [ ] SL9 の 1994 年の衝突（太陽のまわりの 2 年の軌道を探す）、破片が惑星の大気に入ったときの `atmospheric_entry`（今は吸い込み）、宇宙から突入を見る視点
    - [ ] 破片の組を共有 URL・JSON に残す（今は読み込み直すと破片どうしの接触が未計算になり得る）
    - [ ] 実機：3 つのプリセットの見た目（SL9 は太陽なしで木星の明るさ、地球軌道の彗星の尾）、fps
  - [x] 6D-5：大気突入（規則 `planet_atmospheric_entry`、大気のない惑星は吸い込み、知らせに速さ・角度・エネルギー・地球に似た大気なら爆発の高度）、
    尾の見かけのテレメトリ（長さ・反太陽点への収束、`physics/tailPerspective.ts`）、目標シーン `comet-great-close`（地球から 0.0151 au = レクセル彗星の距離）
    - [ ] N 体の大気突入から火球・衝突の痕を描く（今は知らせだけ。地表の場面は asteroid-airburst）
    - [ ] 彗星のコマ・尾を描く数の上限 MAX_COMETS = 4（分裂の破片 21 個のうち 4 個だけ）を、近い・明るい順に選ぶ
    - [ ] 実機：comet-great-close の見た目（コマの大きさ・尾の収束）・fps、静止軌道や月の高さから見たとき
- [x] **Milestone 6D の実装は完了**（2026-12-11）。完了条件の同等性テスト：bh-gw-chirp・bh-tde（nbody-lab）、sl9-tidal-breakup・asteroid-airburst・
  comet-earth-orbit・comet-surface-tail（comet-showcase）。残りは実機確認
- ユーザーの要望（2026-12-11 昼、6D を終えてから）：
  - [x] 薄明光線・反薄明光線（ADR 0045：空の単散乱を雲の影の分だけ引く。反太陽点への収束は同じ積分から）
    - [ ] 山の影の光線（風景の山並みは方位の輪郭だけ）、70 km より遠い雲の影、影の中の多重散乱の弱まり
    - [ ] 実機：太陽の高度・雲の量ごとの見え方（筋が淡すぎないか）、fps（空の画素ごとに雲の密度を最大 96 回）
  - [ ] 望遠鏡モード（口径・倍率・シーイング・エアリーディスク・視野の円 → 惑星の地図 → 月の高解像度の区画）
  - [ ] オーロラ（Kp からオーロラの帯、高さで色 557.7/630/427.8 nm、カーテンの形は演出）。Kp の記録（GFZ、CC BY 4.0）を同梱するかはユーザーの判断
  - [ ] 地球の磁場（IGRF）・太陽フレア（GOES の X 線の記録）・CME の伝播（抵抗のモデル、Vršnak et al. 2013）・磁気嵐（Burton の式で Dst）→ オーロラの帯の広がり。
    すべて経験式の鎖 [APPROXIMATION]、磁気圏の MHD はしない（ユーザーの提案、docs/backlog.md の「CME と惑星オーロラ」）
- [ ] Milestone 6E：理論系の自由配置（ADR 0012 (b)・ワームホールの自由配置）
- [ ] Milestone 6F：恒星の一生を通しで見る（ガス雲 → 原始星 → 主系列 → 赤色超巨星 → 重力崩壊 → 超新星／直接崩壊 → 中性子星・BH）。6B・6C・6D が前提。20〜40 M☉ のトラック追加、残骸の写像の不確かさ表示、段階ごとの自動速度と対数の時間軸（SPEC §11 6F）

---

## 4. 未完了の横断的残課題・負債リスト

| 優先度 | 項目 | 詳細・参照 | 状態 |
|---|---|---|---|
| **高** | **実機ネイティブブラウザでの p95 フレーム時間計測** | これまで内蔵 WebView 上の仮想描画でのみ計測済み。開発者の実機（単体 GPU / 統合 GPU）で Phase 0 方式 B（60fps 目標）および Phase 1A/1B（統合 GPU Low `p95 ≤ 33.3 ms`）を実測し、[`adr/0001`](./adr/0001-compositing.md) §6.2 と [`adr/0004`](./adr/0004-horizon-interior-split-view-dynamic-resolution.md) §6 に記入する。 | 未計測（ユーザー実機確認待ち） |
| **中** | **BH レイトレーサー系の統合 GPU 向け高速化** | 2026-12-09 実機（単体 GPU なし）で BH 系（`bh-showcase` / `kerr-bh` / `compact-objects`）が既定設定で 10fps 未満、Low＋動的解像度 ON で 20fps 以上。候補（効果の大きい順）：① レイトレースのみ 1/2〜1/4 解像度で行い、既存 TAA＋エッジ保存アップサンプルで復元（2〜4 倍見込み、動作中は若干ぼやける）② カメラ・時間が静止中は再描画を止めるか蓄積（ノイズ低減）に回す ③ 円盤に当たらない光線をレンズ写像 LUT（[`lensLutTexture.ts`](../src/render/raytracer/lensLutTexture.ts)、Phase 0 Mode C）で代替（シュヴァルツシルト・外部観測者のみ。信頼度バッジの整理が必要）④ 弱い GPU を検出したら Low＋動的解像度 ON を既定にする。採用時は ADR を作成する。 | 未着手（候補記録のみ） |
| **中** | **Hipparcos 星表カタログ＋DNGR ray differential 導入** | [`adr/0003-star-catalog-and-ray-differential.md`](./adr/0003-star-catalog-and-ray-differential.md) に基づき 1C 以降で導入。`[OBSERVED]` 星表・ESA クレジット表記・空間索引の実装が必要。 | 1C 以降へ延期中 |
| **中** | **バンドルチャンクの 500 kB 警告解消** | `vite build` でメインバンドル `index.js`（Three.js 等を含む）が `~942 kB`（3B 後。`mp4-muxer` は別チャンク 31 kB に遅延読み込み済み）となり Vite が警告を出している。`vite.config.ts` の `manualChunks` で `three` / `react` を分割する（後続で整理可）。 | 未着手（動作支障なし） |
| **中** | **参照画像比較手順（`docs/verification.md`）と Playwright 画像回帰テスト** | `SPEC §10.6`：EHT / James et al. (2015) / NASA SVS 等との目視比較手順の文書化、および Phase 1B 以降の画像回帰テスト整備。 | 未着手 |
| **高** | **撮影モードの実機確認（1C 受け入れ基準）** | 16:9 / 9:16 の 1080p MP4 が実機ブラウザで書き出せて再生できること。Vitest はエンコーダのモックによる契約テストのみ。あわせて 1 帯（240 行）あたりの GPU 時間を計測し、統合 GPU で TDR 余裕があるか確認（必要なら帯の行数を自動調整）。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`kerr-bh` の実機確認（2A 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。3 プリセットでコンソール／シェーダーエラー 0、影の向き（順行側が平ら）、ジェットの明るさと色、円盤の明るさ・露出、歳差を目視確認し、必要なら演出係数（`JET_EMISSION`・表示温度・露出）を調整。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間と 1 帯（120 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`sun-showcase` の実機確認（2B 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。3 プリセット×5 波長でコンソール／シェーダーエラー 0、粒状斑・黒点・コロナの明るさと露出、プロミネンス／スピキュールの見え方（加算の白飛び）、断面の向きと等温線・プローブ弧、光子の軌跡の視認性を目視確認し、必要なら演出係数を調整。光球・内部視点の 16:9 / 9:16 短尺 1080p MP4 を書き出して再生し、p95 フレーム時間（粒状斑は 1 画素 27 セル評価で重い可能性）と 1 帯（180 行）の GPU 時間を記録する。LDR フォールバック（スクリーン合成）は未確認。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`compact-objects` の実機確認（2C 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。4 プリセット×5 波長でコンソール／シェーダーエラー 0、中性子星の裏側のグリッド・表面交差の縁・ビームと露出、白色矮星／褐色矮星の明るさ、環の影・空隙・粒子の見え方を目視確認し、必要なら演出係数を調整。パルス音が初期 OFF で、ON 時にビームの明滅と同期し、天体切替・撮影開始で止まることを確認（Safari 系の自動再生制限も）。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間と 1 帯（中性子星 120 行・他 180 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`comet-showcase` の実機確認（3A 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。4 プリセット×5 波長でコンソール／シェーダーエラー 0、地球夜景と大気リム・彗星双尾（軌道／地表）・SL9 の 21 砕片と衝突痕・チェリャビンスクの自動時間スケール切替と空中爆発閃光の露出を目視確認する。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、1 帯（180 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`nbody-lab` の実機確認（3B 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。4 プリセット×5 波長でコンソール／シェーダーエラー 0、複数 BH の影とレンズ像、重力波の格子・合体閃光の露出、ロゼットと軌跡の視認性、TDE の破片・Hills 質量をまたいだ呑み込み・ジェットを目視確認し、必要なら演出係数を調整。チャープ音が初期 OFF で、ON 時に合体まで高くなり、シーン切替・プリセット・撮影開始で止まることを確認（Safari 系の自動再生制限も）。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間（TDE は破片ごとのケプラー解を CPU で毎フレーム計算）と 1 帯（180 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`supernova-lab` の実機確認（4A 受け入れ基準）** | GLSL は一度もコンパイル・表示していない。3 プリセット×5 波長でコンソール／シェーダーエラー 0、ニュートリノ球殻と 11 事象グラフの同期、表面突破の閃光の露出（`prefers-reduced-motion` でも確認）、放出物 2,500 個の白飛び、リングが手前から奥へ点灯すること（「地球から見る」）、Ia 型で中心に何も残らないことと伴星の見え方、光エコーの輪と小天体の「いまの位置／見かけの位置」を目視確認し、必要なら演出係数を調整。段階ジャンプと手動倍率の操作も確認する。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間と 1 帯（180 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`stellar-evolution` の実機確認（4B 受け入れ基準）** | ヘッドレス Chrome（SwiftShader）ではシェーダーのコンパイルとコンソールエラー 0 を確認済み（主系列・AGB・赤色超巨星）。実機で 4 プリセット×5 波長の見え方、惑星状星雲（中心星が高温になった後）・超新星の閃光（`prefers-reduced-motion` でも）・中性子星／BH の残骸・飛び去る惑星、実スケール表示、HR 図のクリック移動、試しの惑星のスライダーを確認し、必要なら演出係数（星の露出 `T^0.9`、天球の明るさ `0.32`、星雲の大きさ）を調整。カメラは星の表示半径の 1.3 倍より内側に入れない（星がふくらむと押し出される）ようにしたので、AGB での押し出しの感触と「星に近づく」「ブラックホールに近づく」を確認。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間と 1 帯（180 行）の GPU 時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`wormhole-lab` の実機確認（Phase 5 受け入れ基準）** | ヘッドレス Chrome（SwiftShader）ではシェーダーのコンパイルとコンソールエラー 0、4 プリセットの表示とタイムマシンのパネルを確認済み。実機で「喉を通り抜ける」（通り抜け中は LUT を毎フレーム作り直す：4〜9 ms／回。重ければ量子化の刻み `0.004` を粗くする）・振り返り・向こう側への切替、グリッド、時空図の再生とスライダーを確認し、向こう側の空の星雲・恒星の明るさ（演出係数）を調整。16:9 / 9:16 の短尺 1080p MP4 を書き出して再生し、p95 フレーム時間を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **`bh-showcase` 時計視点・時間制御の実機確認（6A 受け入れ基準）** | 実機で「時計」視点（遠方の観測者・各時計に乗る）、ビーコンの大きさ・明るさ・明るさの山（演出係数 `PROBE_DISPLAY_RADIUS 0.12`・`uProbeEmission 3`）、時間制御パネル（手動速度・基準時計・上限表示・巻き戻し）、時空図を確認。ビーコン 4 個を含む統合 GPU Low＋動的解像度の p95 フレーム時間（1 ステップあたり最大 4 個の交差判定と静止落下の表の参照が増える）と、時計 2 個以上の 16:9 / 9:16 短尺 1080p MP4 を記録する。 | 未確認（ユーザー実機確認待ち） |
| **高** | **恒星進化トラックの MIST 原典照合** | `src/data/stellarTracks.json` は MIST v1.2（`[Fe/H] = 0`, `v/v_crit = 0.4`）を参考に丸めて書き起こした代表値（作業環境で原典ファイルを取得できなかった）。EEP ファイルと照合して差し替え、MIST のクレジットを入れる（SPEC §16）。初期–最終質量関係（Cummings et al. 2018）の係数、相転移の境界値（`22 M☉` とその幅など）も文献で確認する。[`adr/0010`](./adr/0010-stellar-tracks-and-transition-rules.md) §4。 | 未照合 |
| **低** | **`stellar-evolution` の重力レンズの強場化** | 現在は弱場の式 `(R_s/b)(1 + cos θ)` で背景の星空だけを曲げる（中性子星・BH の近くでは過小評価、星・惑星・殻のメッシュは曲げない）。ヘッドレス Chrome で BH の影・光子リング・中性子星周りの歪みは確認済み。厳密化するなら `bh-showcase` のレンズ写像 LUT（`lensLutTexture.ts`）の流用を検討。中性子星の裏側の表面が見える効果（`compact-objects` の中性子星レイトレーサー）も未対応。 | 改善候補 |
| **低** | **惑星の飲み込みに潮汐による軌道の縮みを入れるか** | 現在は `R★ ≥ a` だけで判定し、地球は AGB の頂点で `R★/a ≈ 0.87` で残る。潮汐を入れると飲み込まれる研究（Schröder & Smith 2008）がある。解説には明記済み。 | 仕様判断待ち |
| **高** | **カミオカンデ II 事象表と SN 1987A 諸元の原典照合** | `src/physics/supernova.ts` の 11 事象の時刻・エネルギーは書き起こした値で、作業環境で原典（Hirata et al. 1987, PRL 58, 1490）と照合できなかった。`[OBSERVED]` 表示のため公開前に照合する。IMB・Baksan の事象数、リング諸元も同様。 | 未照合 |
| **低** | **SPEC / 指示文の表記の確認（4A）** | ① Ia 型の極大光度は約 `10⁴³ erg/s = 10³⁶ W`（指示の「`~10⁴³ W`」は単位の取り違えとみなし `10³⁶ W` で実装）。② `ρ(t) = √(2ctd + (ct)²)` はダスト層が星の**手前**（観測者側）の場合の式（指示の「後方」ではなく手前で実装）。 | 実装済み・仕様側の確認待ち |
| **中** | **TDE のエネルギー幅と潮汐半径の係数の見直し** | `SPEC` の指定どおり `Δε ∝ r_p⁻²` と `r_t` の係数 `2.44` を使うため、`10⁶ M☉` の戻り時間が数百日になる（係数 1 の文献値は約 41 日）。相対論的な捕獲（`r_p ≲ 4GM/c²`）も未考慮。仕様側で採用値を決める。[`lessons/nbody-lab.md`](./lessons/nbody-lab.md) §3。 | 仕様判断待ち |
| **低** | **`capture.unsupportedExperiment` の案内文更新** | 対応実験を一部しか挙げていない（`comet-showcase` の `uBandTheta` 未設定は修正済み）。 | 未修正 |
| **高** | **標準太陽モデル表の原典照合** | `solarModel.ts` の表は BS05(OP) / Model S の代表値を丸めて書き起こした近似値（作業環境で公開ファイルを取得できなかった）。`bs05op.dat` 等と照合して差し替え、出典の記述を更新する。可視光以外の周縁減光係数と平均自由行程も同様に原典で確認する。 | 未照合 |
| **低** | **`mp4-muxer` → `mediabunny` 移行の将来再評価** | `npm install mp4-muxer` 時に非推奨通知（`superseded by Mediabunny`）あり。1C では MIT ライセンス・軽量性の面で `mp4-muxer` を使う方針だが、将来音声（Web Audio ソニフィケーション）も MP4 へ混載したくなった際に再評価する。 | ADR 0005 §1 に記録済み |
| **低** | **撮影モードの拡張** | 4K、被写界深度・モーションブラー、音声トラック、2 次元タイル分割、カメラパスの JSON ファイル保存／読み込み UI（`serializeCameraPath` / `parseCameraPath` は実装済み）。 | 後続フェーズ |
| **低** | **公開前ライセンス・名称・アクセシビリティ総点検** | `SPEC §16`：`LICENSE` ファイル配置（MIT 等）、使用データのクレジット、`AstroSandbox` 名称・パッケージ重複確認、WCAG 2.3.1 点滅配慮／`prefers-reduced-motion` の最終点検。 | 公開前チェック |
