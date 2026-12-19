# ADR 0078：画面上のデュアル懐中時計（クロノグラフ）HUD とサブ秒速度対応

- 状態：採択・実装済み
- 日付：2026-12-13（ユーザーの要望「ms・μs・ns 単位で刻める懐中時計を画面上に並べて表示し、時間の進み方の違いを直感的に把握できるようにする」）
- 関連：ADR 0013（時間制御と時計の同時刻規約）、ADR 0022（sandbox の観測者）、ADR 0026（3D ビーコンの懐中時計と計算できる桁 ns・ps の表示）

## 1. 背景

ADR 0026 により、3D 空間内の時計ビーコンは懐中時計の文字盤で描かれ、時計の表でも ns・ps 桁の精密表示が利用できるようになった。
一方で、表の中の小さなアイコンや数値だけでは、特に恒星質量ブラックホール（$10\,M_\odot$ で $r_s/c \approx 98.5\,\mu\text{s}$）や落下・周回観測者の視点において、**「手元の時計と遠方の基準時計の針がどれだけ違う速さで進んでいるか」**を直感的に追うことが難しかった。

また、従来の手動時間速度の下限は $10^{-4}\,\text{s/実秒}$ であり、$\mu\text{s}$ や $\text{ns}$ スケールの文字盤を実時間 10 秒前後の見やすい速さで回すには速度範囲が不足していた。

## 2. 決定

### 2.1 サブ秒（ns・μs・ms）時間速度の拡張

- `src/core/timeControl.ts` の `RATE_LOG10_RANGE` を `[-4, 9]` から `[-9, 9]` へ拡張し、最小 $1\,\text{ns/実秒}$ までスロー再生できるようにする。
- `src/ui/rateUnits.ts` の `RateUnit`・`RATE_UNITS`・`NICE_RATES` に `ns`・`us`・`ms` を追加し、`src/ui/TimeControls.tsx` の `formatDuration` も `ns`・`ps` まで表示できるようにする。

### 2.2 無限遠時計の「光による見え方」（`seenDistantFromInfinity`）

- `src/physics/schwarzschildClocks.ts` に `seenDistantFromInfinity(T, r, r0, uT, uR)` を追加した。
- Painlevé–Gullstrand 座標（$R_s = 1, c = 1$；Hamilton & Lisle, Am. J. Phys. 76, 519 (2008); MTW §25.5 & §31）で内向き動径光の保存量 $v(T, r) = T + r - 2\sqrt{r} + 2\ln(1 + \sqrt{r})$ を用い、
  - 経過時間：$\Delta\tau_{d,\text{seen}} = v(T, r) - (r_0 - 2\sqrt{r_0} + 2\ln(1 + \sqrt{r_0}))$（事象の地平面 $r = 1$ を含め全 $r > 0$ で連続・正則）
  - 瞬間進み比：$d\tau_{d,\text{seen}}/d\tau_{\text{obs}} = u^T + u^r / (1 + \sqrt{1/r})$（`distantClockSeenBy` の $r_d \to \infty$ 極限）
  を求める。これにより、ホバリング時（$d\tau_{d,\text{seen}}/d\tau_{\text{obs}} > 1$、青方偏移で速く見える）と自由落下時（たとえば雨滴が地平面を通過するとき $0.5\times$、赤方偏移で遅く見える）の対比を直接表示できる。

### 2.3 デュアル懐中時計の計算モデルと HUD

- `src/ui/dualWatchModel.ts` に React / three.js 非依存の純粋モデルを実装した。
  - 目盛体系：`ns`（1 周 $1000\,\text{ns}$、サブダイヤル $\text{ps}$）・`us`（1 周 $1000\,\mu\text{s}$、サブダイヤル $\text{ns}$）・`ms`（1 周 $1000\,\text{ms}$、サブダイヤル $\mu\text{s}$）・`s`（1 周 $60\,\text{s}$、サブダイヤル $\text{ms}$、時針付き）・`min`・`h`・`d`。
  - 現在の時間速度に応じて自動スケール選択（`pickAutoDialUnit`）し、1 実秒あたり 4 回転を超える場合は「速さを合わせる」ボタンで対応スケールに適した速度（`suggestedLog10RateForDial`）へ 1 クリックで落とせるようにした。
- `sandbox`・`bh-showcase`・`kerr-bh`・`compact-objects` の `telemetry().state` に共通キー（`watchCoordS`, `watchLocalTauS`, `watchLagS`, `watchRate`, `watchRateMinus1`, `watchSeenDistantS`, `watchSeenDistantRate`, `watchMode`, `watchInsideHorizon`, `watchRadiusRs`, `watchStrong`, `watchScaleS`）を出力する。
  - `sandbox` の自由カメラでは各フレームで微小遅れ `camLagS += dCoordS * camRateMinus1` を別積算し、弱重力場（太陽系など）での `ns` / `ps` の差でも桁落ちが起きないようにした。
- `src/ui/DualPocketWatch.tsx` は `TelemetryStore`（10〜15 Hz 間引き）のみで描画し、独自の `requestAnimationFrame` ループを持たない。また `preciseTime.ts` の不確かさ見積もり（相対 $10^{-14}$）をそのまま適用し、計算精度以下の桁は表示しない。

## 3. 検証

- `tests/dualPocketWatch.test.ts`：`seenDistantFromInfinity` の解析値・`distantClockSeenBy` 大半径極限との一致・数値微分検証、針角度の計算、スケール自動選択、弱重力場遅れフォーマット、テレメトリ抽出を検証。
- `tests/timeInputs.test.ts`：`ns` / `μs` / `ms` 単位の往復変換と `NICE_RATES` を検証。
- `tests/i18n.test.ts`・`npm test`・`npx tsc --noEmit`・`npm run build` の全合格を確認。

## 4. 追記：左側の時計の測定対象を任意の天体／配置時計へ切り替え（2026-12-13）

- 「カメラの現在地」だけでなく、シーン内の任意の天体（惑星・恒星・白色矮星・中性子星の表面、探査機の軌道上、ブラックホール周囲の指定半径）や配置済み時計（`#1..#4`）を左側の懐中時計の測定対象に選べるようにした。
- `src/world/world.ts` に桁落ちなしの `clockRateMinus1(id)` を追加し、`src/world/bodyClock.ts` の `bodySurfaceClockRate` で天体自身の重力の時間遅れ（$\sqrt{1 - R_s/R}$、またはカー BH は ZAMO）と他天体・公転運動による 1PN の遅れ `extRateMinus1` を積で合成する。
- `sandbox`（天体・配置時計・カメラ）と `bh-showcase`（配置時計・カメラ）が `watchTarget` コマンドを処理し、`DualPocketWatch` 内のドロップダウンおよび BH 半径プリセット／スライダーで切り替えられる。
