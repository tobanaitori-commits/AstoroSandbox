# 夜間の自動実装：進捗の記録

各実行の終わりに追記する。目標の順：6B の後半 → 6C → 6D（彗星の目標シーン）→ 6F → 6E。判断の記録は [`overnight-decisions.md`](./overnight-decisions.md)。

## 2026-12-10 01:20 ごろ（1 回目）：6B 後半の 1 回目

- やったこと（[ADR 0017](./adr/0017-sandbox-drag-scene-link.md)）：
  - Core：`ExperimentModule.dragStart/dragMove/dragEnd`（左ボタンで実験が物をつかむ経路。rAF 側で計算）
  - sandbox：◆ のドラッグ移動（Shift で 1 軸・Ctrl で吸い付き・天体の中へは動かない・1 回で 1 つの元に戻す）、置く面「視線に垂直（選んだ天体を通る）」、名前の欄、
    シーンのパーマリンク `scene=`・`plane=`・`ex=`（`src/world/sceneCode.ts`）、JSON の書き出し・読み込み、プリセット 3 種（8 の字解・ピタゴラスの三体・太陽系の内側）
  - `World`：`move()`、名前の長さの上限、元に戻すで動かした天体の運動を戻す `restoreMotion`、`EditHistory.peekUndo/peekRedo`
  - テスト 652 件（+22）、`tsc`・`vite build` 通過。ヘッドレス Chrome で確認（ドラッグ・元に戻す・共有 URL の開き直し・新しいプリセット、エラーは favicon の 404 のみ）
  - ドキュメント：ADR 0017、`docs/lessons/sandbox.md`（新規）、TODO・SPEC §11 6B の状況
- コミット：このあとの `feat(phase6): 6B 後半 …`（git log を参照）
- 次にやること：
  1. 6B の残り：sandbox の撮影モード対応（`beginCapture`／`endCapture`／`renderOfflineFrame`／`captureCameraSnapshot`。nbody-lab の実装を手本に）
  2. 6B の残り：comet・sun・nbody など、共通の時間制御に載っていない実験の再生ボタンを下の帯へ移す（各実験に `TelemetryFrame.time` を出させる）。量が多いので、実験ごとに区切ってよい
  3. 6B を閉じたら 6C（事前 ADR：近くの天体 1 つを厳密に描き、他は全天キューブマップ＋弱場レンズ）
- 未解決の問題：なし（実機での操作感の確認は TODO §6B の「実機での確認」に追記済み）

## 2026-12-10 08:10 ごろ（2・3 回目）：6B 後半の残り

- やったこと：
  - sandbox の撮影モード対応（[ADR 0018](./adr/0018-sandbox-capture.md)、コミット `95165d8`）
  - 再生だけの実験（comet・nbody・supernova・stellar・wormhole のタイムマシン）を下の帯へ（[ADR 0019](./adr/0019-playback-only-transport-dock.md)）。Core に `playbackIntent`・`playbackDt`・`playbackTimeTelemetry`、`TimeTelemetry.rateControl`・`replay`、`TimeAction` の `replay`
  - テスト 682 件（+23）、`tsc`・`vite build` 通過。ヘッドレス Chrome で nbody・supernova・wormhole（タイムマシン）の帯を確認
- 6B の実装はこれで終わり（残りは実機での確認と、6F へ回した stellar-evolution の惑星系のプリセット化）
- 次にやること：6C は `CLAUDE.md` で「先回り実装しない」とされているので、ユーザーの確認を待つ（`CLAUDE.md` の作業対象の更新が必要）
- 未解決の問題：なし
