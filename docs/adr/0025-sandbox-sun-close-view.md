# ADR 0025：sandbox の太陽の近接描画（全体・光球に立つ・内部の断面）

- 状態：採択・実装済み（6C-4 後半）
- 日付：2026-12-10（自動実装。判断の記録は `docs/overnight-decisions.md`）
- 関連：ADR 0020、ADR 0024（近接描画）、sun-showcase（`src/render/sun/`）

## 1. 背景

sun-showcase の `solar-overview`・`photosphere-halpha`・`solar-interior-walk` を sandbox で再現する。
sun-showcase の描画（`SunScene`）は**太陽そのもの**の模型（標準太陽モデル BS05 の内部、黒点の緯度帯、彩層・コロナ・プロミネンス）で、
他の質量・年齢の恒星にそのまま当てはめられる式ではない。

## 2. 決定

### 2.1 対象の恒星

- 近接描画は**太陽に似た恒星**だけ：初期質量 1 M☉（MIST の線）で主系列（MIST の区分 `ms`）。
  他の恒星はラスタのまま（恒星の一生と一緒に 6F）。主系列のどの年齢でも同じ模型（4.6 Gyr の太陽）で描く [APPROXIMATION]。
- ADR 0024 と同じく、赤道半径の 30 倍以内で入り 40 倍で抜ける。長さの単位は恒星の半径（MIST の値）。

### 2.2 3 つの見え方

| sun-showcase | sandbox |
|---|---|
| `overview`（全体） | 近接描画の既定 |
| `interior`（断面と光子の酔歩） | シーンの `display.starInterior: true`（`display.probeRadius` で探針の半径 r/R） |
| `photosphere`（光球に立つ） | シーンの `standOn: <恒星の ID>`（光球に立つ観測者） |

- `standOn`：恒星の光球に立つ。立つ場所は恒星の +y 側の極（局所の上 = 世界の +y）で、sun-showcase と同じく足元が原点・目の高さ `EYE_HEIGHT`。
  ドラッグは視線の向き、ホイールは視野角（ADR 0022 の観測者と同じ）。他の天体と空は、立つ点からのキューブマップ。
  重力・自転による観測者の運動は描かない（立っているだけ）[ILLUSTRATIVE]。
- 黒点・コロナは `display.spots`・`display.corona`（既定はどちらも表示）。
- 断面は観測できないモデル図なので、sun-showcase と同じく常に可視光の配色。

### 2.3 時間と見た目

- 粒状斑・黒点の模様の自転・光子の酔歩の進みは sun-showcase と同じ演出（表示秒）[ILLUSTRATIVE]。時計は ADR 0024 と同じ step の dt の和。
  光子の酔歩は断面を開いた時（シーンを開いた時）から始まる。
- 露出・ブルーム・周辺減光は sun-showcase の値（太陽の近接描画のときだけ）。

## 3. 同等性テスト

- `solar-overview`：1 M☉ の主系列の恒星、カメラ 3.8 R・仰角 8°・方位 0°・視野角 40°、可視光・映画的、黒点・コロナ。
- `photosphere-halpha`：光球に立つ、Hα、視野角 75°・仰角 4°・方位 0°。
- `solar-interior-walk`：断面・探針 0.713 R、科学的、コロナなし、カメラ 3.6 R・仰角 32°・方位 42°。
- 近接描画の振り分け・SunScene に渡す見え方・波長が同じこと。
