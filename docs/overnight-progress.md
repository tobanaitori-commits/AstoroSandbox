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

## 2026-12-10 昼〜（6C）：sandbox を厳密な描画・観測者へ

- やったこと（コミット順、git log を参照）：
  - `c526901` ADR 0020（すべてのプリセットを sandbox から）・SPEC v4.1・作業対象を 6C へ
  - `96e2e0e` プリセット `bh-precession`（nbody の水星型の近点移動、同等性テスト）
  - `2775210` 6C-1：BH に近づくと PG レイトレーサーで厳密に描く（ADR 0021）
  - `236381c` 6C-2 前半：カー・中性子星のレイトレーサーへの振り分け
  - `2a71084` 6C-2 後半：BH の降着円盤・ジェット・円盤の傾き、中性子星の自転とパルサーのビームを天体の属性に（シーンの符号 v2）
  - `9cbd757` プリセット `kerr-high-spin-shadow`・`kerr-relativistic-jet`・`pulsar-lensing`（シーンに視点の方位・仰角・視野角と手動の速さ、同等性テスト）
  - `6c1f21f` 6C-3 前半：シーンの観測者（止まる・周回・落下、ADR 0022）、プリセット `kerr-extreme-time-dilation`・`bh-infall`
  - `2c25403` 観測者のカメラではホイールで視野角
  - `e223f0d` 画面の分割（ホバリングと落下）・プリセット `bh-hover-vs-fall`
  - `37134ea` 惑星の地表に立つ観測者・プリセット `bh-planet-surface`（元の実験とほぼ同じ絵になることをヘッドレスで確認）
  - `32bcb4e` シーンの表示 `display`（波長・トーンマップ・格子）、pulsar-lensing に格子
  - テスト 743 件、`tsc`・`vite build` 通過、`tsc`・`vite build` 通過。ヘッドレス Chrome で各プリセットを確認（SwiftShader ではカーの順行の観測者は元の kerr-bh も黒い）
- 載せ替えの進み（ADR 0020 の 6C の完了条件 14 種のうち）：kerr-bh 3/3、compact 1/4、bh-showcase 3/4（infall・hover-vs-fall・planet-surface）、sun 0/3
- 次にやること：
  1. 6C-3 の残り：BH のまわりの時計（`time-clocks`）。bh-showcase の時計の実装（配置・ビーコン・落下の LUT・表と時空図）を共有のモジュールへ切り出す必要があり、bh-showcase を壊す危険があるので事前 ADR を書いてから
  2. 6C-4：白色矮星・褐色矮星・環のあるガス惑星・恒星の表面と内部（compact 残り 3 種・sun 3 種）
- 未解決の問題：実機での見た目と fps の確認（TODO §6C）

## 2026-12-10 午前（6C-3 の残り：BH のまわりの時計、ADR 0023）

- やったこと：
  - `382aae3` bh-showcase の時計の位置・テトラッド・ビーコンを共有のモジュールへ（`clockBoard.ts`・`src/render/raytracer/clockBeacons.ts`、振る舞いは同じ）
  - シーンの `clocks`（`src/world/sceneClocks.ts`：読み込み・世界線・状態・自動の速さ・時計表のキー）、シーンの符号 `ck`、ExactView のビーコン（`setClocks`）、Hud に時計の表と時空図、プリセット `bh-time-clocks`、同等性テスト
  - テスト 755 件、`tsc`・`vite build` 通過。ヘッドレス Chrome で元の time-clocks と並べ、時計の表の値（静止の時計の見えている時刻 −23.514 分 vs −23.517 分など）・速さ（1 秒で 4.43 分）・ビーコン・格子が揃うことを確認
- 載せ替えの進み：kerr-bh 3/3、compact 1/4、bh-showcase 4/4、sun 0/3
- 次にやること：6C-4（白色矮星・褐色矮星・環のあるガス惑星・恒星の表面と内部）、画面の分割の見出しと境目の線
- 未解決の問題：実機での確認（TODO §6C）

## 2026-12-10 午前（6C-4 前半：近接描画、ADR 0024）

- やったこと：
  - `f1b1d94` BH のまわりの時計・プリセット `bh-time-clocks`（bh-showcase 4/4 完了）
  - 天体の属性 v3（白色矮星の半径・温度、褐色矮星の種類、惑星の扁平・自転・環）、シーンの符号 v3（v1・v2 も読める）
  - 近接描画（`src/render/sandbox/closeRouting.ts`・`closeView.ts`）：白色矮星・褐色矮星・ガス惑星に 30 半径まで近づくと compact-objects のシェーダーで描く。`CompactScene.setBody` で値を差し替え（compact-objects の振る舞いは同じ）
  - プリセット `white-dwarf`・`brown-dwarf`・`gas-giant-ring`、同等性テスト。テスト 772 件
  - ヘッドレス Chrome で 3 種とも元の compact-objects とほぼ同じ絵を確認（褐色矮星は最初、表示の時計をページの経過時間にしていて模様がにじんだ → compact-objects と同じ step の dt の和に）
- 載せ替えの進み：kerr-bh 3/3、compact 4/4、bh-showcase 4/4、sun 0/3
- 次にやること：6C-4 後半：sun-showcase 3 種（全体・光球の Hα・内部の光子の酔歩）

## 2026-12-10 昼前（6C-4 後半：太陽の近接描画、ADR 0025）

- やったこと：
  - `ebc34f9` 近接描画（白色矮星・褐色矮星・ガス惑星）と compact-objects の 3 種
  - 太陽の近接描画（`CloseView` に SunScene）、シーンの `display.spots・corona・starInterior・probeRadius` と `standOn`（光球に立つ）、
    sun-showcase の表示の定数を params.ts へ（振る舞いは同じ）、プリセット `solar-overview`・`photosphere-halpha`・`solar-interior-walk`、同等性テスト
  - **不具合の修正**：観測者・光球に立つときの視線が描画で注視点の向きに戻っていた（ADR 0022 の観測者のドラッグも効いていなかった）。
    ヘッドレスで光球に立つ視点を撮って気づいた。修正後は `bh-planet-surface` も元の bh-showcase とさらに近い絵になった
  - テスト 780 件、`tsc`・`vite build` 通過。ヘッドレス Chrome で 3 種とも元の sun-showcase とほぼ同じ絵を確認
- **載せ替えの進み：kerr-bh 3/3、compact 4/4、bh-showcase 4/4、sun 3/3（6C の完了条件の 14 種がそろった）**
- 次にやること：実機確認（TODO §6C の各項目）、画面の分割の見出しと境目の線。6D 以降は先回りしない
- 未解決の問題：実機での見た目・fps

## 2026-12-10 午後（時計を懐中時計に・ns・ps の精密表示、ADR 0026）

- やったこと：
  - レイトレーサーのビーコンを懐中時計の文字盤に（金の縁・白いエナメル・竜頭・3 本の針・目盛・ローマ数字、画素の大きさで詳細度）。針は τ_emit
  - 時計の表・カメラの切り替え・時空図に懐中時計のアイコン（同じ針の規則 `src/ui/pocketWatch.ts`）
  - 時計の表に「精密 ns・ps」（`src/ui/preciseTime.ts`）：計算の不確かさより細かい桁を出さない、Δτ（#1 との差）の列
  - テスト 790 件。ヘッドレス Chrome で近い文字盤（数字まで）と遠い文字盤（簡略）を確認
- 次にやること：映像品質の計画（SPEC への追記・ADR 0027）

## 2026-12-10 午後（映像品質トラック V、ADR 0027・SPEC §9.4）

- やったこと：
  - `81a9a85` 計画（SPEC §9.4・ADR 0027）と V0：GPU の種類から品質の既定、選択の保存
  - `97565bd` V1：自動露出（既定オフ、HUD の表示で）
  - `a7d4bc6` V4-彗星：尾をボリュームのレイマーチに（塵の前方散乱・ストリエ、イオン尾の光行差）
  - `2f2cba1` V3 第 1 段：地球の大気の単散乱（実際の厚さ）、サン・グリント
  - テスト 829 件。ヘッドレスで彗星（地表から・軌道から）と地球を確認
- 次にやること：V4 の残り（降着円盤の模様）、V3 第 2 段
- 未解決の問題：実機の fps・見た目（TODO の V の項目）

## 2026-12-10 夕方（V4-岩石惑星、ADR 0027 §7）

- やったこと：
  - sandbox の岩石惑星（10 M⊕ 未満）の近接描画。気候の区分（宇宙の海岸線・暴走温室・最大温室・溶岩）を `src/physics/planetClimate.ts` に
  - 火星・金星の雲頂より上の大気の係数（塵の色ごとの吸収を足した）
  - テスト 849 件。ヘッドレスで温暖・火星型・金星型・真空（月）・溶岩（55 Cnc e 型）・凍結を確認
- 次にやること：V3 第 2 段（透過率・多重散乱の表）、雲の影

## 2026-12-10 夜（V3 第 2 段、ADR 0027 §8）

- やったこと：
  - 透過率・多重散乱 Ψ_ms・地表の天空照度の表（Hillaire 2020、`src/physics/atmosphereLuts.ts`）。2 流の近似と空の ×2 をやめた
  - comet-showcase の地球・地表から見上げる空（手描きの薄明 → 同じ式）、sandbox の岩石惑星（地球・火星・金星）に適用
  - テスト 860 件。ヘッドレスで軌道の地球・地表の夜空・岩石惑星 4 種を確認
- 次にやること：bh-showcase の地表の空、sky-view の表

## 2026-12-10 夜（V4-岩石惑星の地表に立つ、ADR 0027 §10）

- やったこと：
  - sandbox の「地表に立つ」を岩石惑星へ（北緯 35°・高さ 50 m、実際の自転で昼夜が巡る、自転軸の傾きも）
  - 空は大気の表の単散乱 + 多重散乱、恒星の円盤、星空は空の明るさへの目の順応。地面は外からの描画と同じ陰影の関数
  - テスト 885 件。ヘッドレスで地球（昼・夕日）・火星・月・金星（雲頂）・溶岩惑星を確認
- 次にやること：実機の確認（ユーザー）、地表の空の雲


## 2026-12-10 夜（皆既日食、ADR 0029）

- やったこと：
  - 日食の幾何（円盤の重なり・本影・遮蔽天体の選び出し）とコロナの面輝度（Baumbach 1937）の純関数とテスト
  - 大気の太陽への透過率に日食の見え方を掛ける（単散乱・地表・雲。多重散乱と天空照度は下限 0.3%）
  - 地表の空に月の円盤・コロナ・紅炎・目の順応。地表に立つときは照らす恒星と月をキューブマップに描かない
  - プリセット total-solar-eclipse（N 体計算のまま、506 秒後から 190 秒の皆既）。視野角の下限を 1° に
  - テスト 915 件。ヘッドレスで部分食・皆既の直前・皆既・宇宙から見た月の影を確認
- 次にやること：天球の画像（ESO の天の川 + StarNet2、深宇宙天体の画像、クレジット欄）

## 2026-12-10 夜（天球の画像、ADR 0028 追記）

- やったこと：
  - 天の川を ESO のパノラマ（eso0932a）に。ユーザーの PixInsight の StarNet2 を自動実行して星を除去
  - 深宇宙天体の画像 14 枚（ESO）。埋め込まれた AVM で天球に合わせ、星を除き、アトラスにして毎フレーム描く
  - 右のパネルに「クレジット」タブ（HYG・ESO、画像ごとの出典）
  - テスト 925 件。ヘッドレスで月面の夜空の天の川・オリオン大星雲・カリーナ星雲・干潟星雲と三裂星雲・M33 を確認
- 次にやること：北天の天体の画像、月食・流星群・小惑星の衝突（順番はユーザーと）

## 2026-12-10 夜（北天の天体の画像、ADR 0028 追記 3）

- やったこと：
  - NOIRLab の CC BY 4.0 の画像から、AVM の視野の広さで北天の広い天体 14 枚を選び、同じ手順（投影・StarNet2・背景を引く）でアトラスに追加。計 32 天体
  - クレジット・ライセンスの一覧・テスト（区画の数が GPU の上限以内、どの画像も出典がありライセンスの一覧に載る）
  - テスト 926 件。ヘッドレスで M31・プレアデス・北アメリカ星雲・はくちょう座ループ・馬頭星雲を確認
- 次にやること：月食・流星群・小惑星の衝突（順番はユーザーと）
