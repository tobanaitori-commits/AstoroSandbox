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
