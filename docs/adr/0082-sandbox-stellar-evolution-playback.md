# ADR 0082: `sandbox` 内での段階別自動時間スケール恒星進化再生・激しい遷移演出・地上空再現

## ステータス
承認・実装済み（2026-12-14）

## 背景・目的
1. `sandbox` において対話型 HR 図で恒星の年齢を変えられるようになったが、通常の `1 h/s` 等の N 体時間再生では恒星進化は進まず、また仮に線形で加速しても主系列（約 100 億年）と変わり目の激しい段階（ヘリウム閃光〜AGB 熱パルス〜惑星状星雲の数万〜数千年）の時間スケールが 10 万倍以上異なるため、段階の境目で何が起きているかを観察できなかった。
2. さらにユーザーは「太陽系のまま、地球の地上（`🏔 地上`）からも赤色巨星化や星雲の輝きを見たい」という要望を持っていた。

## 決定
### 1. 純粋物理・再生モジュール `src/physics/stellarTransition.ts`
- **段階別の自動時間スケール**（`evolutionTimeScaleYrPerSec` / `advanceStellarAge`）：通常の N 体時計とは切り離し、進化トラックの各区間を 3.5〜5 秒程度で通過する年/秒へ自動可変させる（`1 M☉` で主系列の数億年/秒 → ヘリウム閃光で約 22 万年/秒 → 惑星状星雲電離で約 4,000 年/秒）。
- **激しい遷移活動モデル**（`stellarTransitionActivity`）：
  - **ヘリウム閃光**（`rgbTip`〜`heIgnition`）：閃光バースト強度 `flashStrength` を立ち上げ、急収縮と再加熱を際立たせる。
  - **AGB 熱パルス脈動**（`agb` / `post_agb` / 大光度 `rgb`・`rsg`）：複合正弦波による半径脈動 `pulseRadiusFactor`（AGB で最大 ±22%）と光度脈動 `pulseLumFactor` を生成し、宇宙・地上の両方で星の大きさ・照度が脈打つ。
  - **スーパーウィンド＆惑星状星雲電離**：AGB 終端前後の多重ガス放出殻（`windStrength`）と、中心星 $T_{\text{eff}} \in [12,000, 45,000]\text{ K}$ で立ち上がる電離星雲（`nebulaIonization`, `nebulaRadiusSolar \approx 1.1\text{–}3.5\text{ au}`）を定義。

### 2. ワールド軽量更新・断熱軌道膨張 (`src/world/world.ts`)
- 60 fps 再生で Undo 履歴を溢れさせない専用メソッド `World.setStarAge(id, ageYr, adiabatic)` と、再生開始前に 1 ステップだけ全位置・仕様を保存する `World.pushUndoSnapshot()` を追加。
- `adiabatic = true` のときは $a \cdot M_\star = \text{一定}$ に従い恒星直下の非 rail 惑星と衛星群の軌道半径・公転速度を連動拡大させる。

### 3. 3D 放出殻・地球の空への統合と操作 HUD
- [sandboxScene.ts](../../src/render/sandbox/sandboxScene.ts) に `evoFlash`・`evoWindA/B`・`evoNebOuter`（Hα 紅）・`evoNebInner`（[O III] 青緑）を追加し、宇宙視点と地上視点キューブマップ（`renderExactSky`）の双方へ描画。
- [index.ts](../../src/experiments/sandbox/index.ts) の `renderBodies()`・`planetLight()` に脈動を反映し、地球の地上から見た太陽の大きさ・明るさ・空の星雲をリアルタイム連動させた。
- [SandboxControls.tsx](../../src/ui/SandboxControls.tsx) に再生操作パネル（`▶ 進化を再生` / `↺ 最初へ` / `×0.5・×1・×2` / 断熱膨張）と、宇宙・地上のどちらでも操作できる上段イベント＆時間スケールバナー `SandboxBanners` を追加。

## 検証
- `tests/stellarTransition.test.ts` にて段階別時間スケールの減速、遷移イベントの切り替わり、`World.setStarAge` の断熱膨張（$a M_\star$ 保存、月の追従、Undo 復元）を検証。
- `npx tsc --noEmit`、`npm run build`、`npm test`、およびプレビューブラウザ上で宇宙視点と地球の地上視点の双方で太陽進化再生・バナー表示・描画エラー 0 を検証。
