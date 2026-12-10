# ADR 0023：sandbox の BH のまわりの時計（bh-showcase の時計を共有して使う）

- 状態：採択・実装済み（6C-3 の残り。共有のモジュール `382aae3`、sandbox 側は `src/world/sceneClocks.ts`）
- 日付：2026-12-10（自動実装。判断の記録は `docs/overnight-decisions.md`）
- 関連：ADR 0013・0014（bh-showcase の時計）、ADR 0020（すべてのプリセットを sandbox から）、ADR 0021・0022

## 1. 背景

bh-showcase の `time-clocks`（静止・静止から落下・雨滴の時計をいて座 A* のまわりに置き、遠方の観測者から見る）を sandbox で再現する。
時計の世界線（`schwarzschildClocks.ts`）と配置（`clockBoard.ts`）は three.js に依らない共有のコードだが、
**時計の位置・テトラッド・ビーコンの uniform・落下の表（LUT）の扱いは bh-showcase/index.ts の中にあった**。
sandbox の探査機（N 体の 1PN）では地平面の近くの時計を扱えない（ADR 0022 §1 と同じ理由）。

## 2. 決定

### 2.1 共有のモジュールへ切り出す（bh-showcase の振る舞いは変えない）

- 時計の位置とテトラッド（`placedClockPosition`・`placedClockTetrad`）を `clockBoard.ts` へ。
- ビーコンの uniform を書く処理・表示の定数（半径 0.12 r_s、8000 K）・明るさの山の間隔の選び方を `src/render/raytracer/clockBeacons.ts` へ。
- 時計の並べ方の定数（`FALL_DIR`・`CLOCK_SPACING`）を `bh-showcase/params.ts` へ。
- bh-showcase はこれらを呼ぶだけにする（既存のテストがそのまま通ること）。

### 2.2 sandbox のシーンの `clocks`

```json
"clocks": [{ "kind": "dropFromRest", "body": 1, "radiusRs": 6, "yawDeg": 34.4, "elevationDeg": 25 }]
```

- 種類は bh-showcase と同じ 4 種（static・dropFromRest・raindrop・circular）、最大 4 個、半径の範囲も同じ。
  基準の天体はシュワルツシルトの BH（スピン 0）。最初の時計の天体に揃わない時計は捨てる。
  円軌道の面は xz 面（y が上）を時計の向きに直交化したもの（bh-showcase と同じ）。
- 時計はシーンを開いた時刻に解放する。時計の時刻は `T = (t − t_開いた時) · c / r_s`（PG 座標時）。巻き戻しは世界の時刻から決まる。
- 時計は厳密に描く BH のレイトレーサーにビーコンとして描く（bh-showcase と同じ uniform と LUT）。厳密に描いていないときは描かない。
- 「見えている時刻」の遠方の観測者は、自由なカメラ（静止観測者）の BH からの半径 r_d（bh-showcase の遠方の観測者と同じ動径方向の光の近似）。
  観測者モードでは出さない。
- 時計の表と時空図は bh-showcase と同じ部品（`ClocksTable`・`ClocksSpacetimeDiagram`）を、同じ状態のキーで出す。
- 自動の速さ：落下中の時計があれば bh-showcase と同じ 0.55 · max(r, 0.3)^{3/2} [r_s/c 毎秒]（r は落下中の時計の最小の半径）。
  観測者がいればそちらが優先。
- 時計に乗るカメラ・配置の編集（右クリックで置く）は今回は作らない（観測者モードで同じことの大部分ができる）。シーン JSON で書く。

## 3. 同等性テスト

- `bh-time-clocks`（いて座 A*、時計 3 個、遠方 40 r_s、視野角 22°、格子あり）：時計の種類・半径・向き・同じ T での半径と固有時間・
  遠方の観測者に見えている時刻が bh-showcase の `time-clocks` と同じ。
