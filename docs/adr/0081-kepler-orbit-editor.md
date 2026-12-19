# ADR 0081: 軌道（形と向き）と軌道上の位置を分離して編集するケプラー軌道エディタ

## ステータス
承認・実装済み（2026-12-14）

## 背景・目的
1. これまで `sandbox` で天体の位置を変える手段は「3D空間でのドラッグ移動（位置だけ変更・速度は不変）」と「円軌道にする」ボタンのみであり、ドラッグで天体を動かすと速度ベクトルがそのまま残るため**軌道の離心率や大きさまで意図せず崩れてしまい**、「特定の軌道を作ってから、その軌道上の好きな位置に天体を置く」「既存の楕円軌道の離心率や傾きだけを調整する」といった操作が困難だった。
2. ユーザーが「軌道の設計」と「軌道上の天体位置（位相）」を直感的に独立して操作できるよう、厳密な2体ケプラー軌道要素 `[ESTABLISHED]` に基づくエディタを設ける。

## 決定
### 1. 純粋物理モジュール `src/physics/keplerOrbit.ts`
- `sandbox` 座標（`+y` が黄道北極、`XZ` 面が黄道基準面、[`world/solarSystem.ts`](../../src/world/solarSystem.ts) の `toSandbox` に一致）と J2000 黄道基準座標を厳密に相互変換する `sandboxToEcl` / `eclToSandbox` ($\det = +1$) を実装。
- 相対位置・相対速度と $\mu = m_{\text{parent}} + m_{\text{body}}$ から接触軌道要素 $(a, e, i, \Omega, \omega, \nu)$・近点距離・遠点距離・公転周期を算出する `stateToOrbitalElements` と、逆変換 `orbitalElementsToState` を実装（近円軌道 $e < 10^{-6}$ や赤道面軌道 $\sin i \approx 0$、逆行軌道 $i > 90^\circ$ の退縮ケースを無跳躍に処理）。

### 2. エンジンコマンドと軌道線の親上書き (`src/experiments/sandbox/index.ts`)
- `orbitParent` コマンドと `orbitParentOverride` マップを追加し、影響圏（`choosePrimaries`）による自動親判定に加えてユーザーが任意の基準中心天体を選べるようにした（3D軌道線の描画および `applySolarDate` の日時再構築 ID 再マップにも対応）。
- `setOrbit` コマンドを追加し、要素 $(a, e, i, \Omega, \omega, \nu)$ から中心天体に対する相対 `(pos, vel)` を厳密計算し、近接・重なり判定（`placementIssue`）を通したうえで `world.setMotion(id, pos, vel, 'orbit:' + id, now)` により位置と速度を原子的かつ Undo 結合対応で更新し、`movedBodyIds` に登録する。
- `telemetry()` に選択中天体の接触軌道要素 `selOrbit*` を出力し、`src/ui/sandboxState.ts` の `readSelectedOrbit` で読み取る。

### 3. UI「軌道と位置」エディタ (`src/ui/SandboxControls.tsx`)
- `SandboxBodiesTab` 内に `OrbitEditor` を配置し、セクションを明確に2分割した：
  1. **軌道（形と向き）**: 中心天体選択、軌道長半径 $a$（対数スライダー + `×0.5` / `×2` / `円軌道にする`）、離心率 $e$（0〜0.95）、軌道傾斜角 $i$（0°〜180°）、昇交点黄経 $\Omega$・近点引数 $\omega$（折りたたみ）、および近点・遠点・公転周期の表示。
  2. **軌道上の位置**: 真近点角 $\nu$ スライダー（0°〜359°）と早送りボタン（`近点 0°`・`90°`・`遠点 180°`・`270°`）。$\nu$ だけを変更しても $(a, e, i, \Omega, \omega)$ を固定したまま軌道線に沿って位置と速度ベクトルだけを滑らかに移動する。

## 検証
- `tests/keplerOrbit.test.ts` にて一般楕円・逆行・赤道面・円軌道の往復一致（$< 10^{-8}$）、vis-viva 保存、$\nu$ スイープ時の軌道不変性、`orbitPolyline` との幾何学的整合、および `solarSystemScene` の地球・火星の接触軌道要素（$a \approx 1.00\,\text{au}, 1.52\,\text{au}$ 等）を検証。
- `npx tsc --noEmit`、`npm run build`、`npm test`、およびプレビューブラウザ上で火星の離心率変更→$\nu$ 移動→中心天体変更→地上モード遷移までコンソール・描画エラー 0 で確認。
