# ADR 0084: 星座線

## ステータス
承認・実装済み（2026-12-15）

## 背景
星座の名前の重ね描きはあったが、星座線（どの星とどの星を結ぶか）のデータがなかった（ユーザーの要望 2026-12-15）。

## 決定
- データは d3-celestial（Olaf Frohn）の `data/constellations.lines.json` を使う。BSD 3 条項で、写しを `public/data/LICENSE-CONSTELLATION-LINES.txt` に置く。IAU の 88 星座（へび座は頭と尾の 2 つで 89 件）。
- `scripts/buildConstellationLines.ts` で J2000 赤道座標の単位ベクトルに変換し、`src/data/constellationLines.json` に置く。頂点は星表（HYG）の星の位置と 0.01° 以内で一致することを確かめた。
- 描き方：空の重ね描き（`skyOverlay.ts` の 2D canvas）に「星座線」の入り切りを足す（既定は切）。大円の弧を 2° ごとに刻み（`constellationLines.ts` の `subdivideArc`）、地表に立つときは地平線の下で切る。
- 設定はシーンの `overlay.constellationLines` に保存する（名前で読み書きするので、前のシーンはそのまま読める）。
- 線の形は慣習の図で、星座の境界（IAU）とは別。

## 検証
- `tests/constellationLines.test.ts`（89 件・単位ベクトル・オリオン座がベテルギウスとリゲルを通る・弧の刻み）。
- ブラウザで地上から、しし座・ふたご座・かに座の線が星を結び、地平線で切れることを確認。
