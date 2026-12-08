# ADR 0008：Phase 3 における描画基盤の選定（WebGL2 継続 vs WebGPU 移行）

- 日付：2026-12-09
- ステータス：採用（Phase 3 事前判断 / `SPEC.md` §11）

## 1. 背景と課題

`SPEC.md` §11 は Phase 3 着手前に「大規模 GPU パーティクル・N 体計算・TDE（潮汐破壊事象）に向けて WebGPU へ移行するかどうか」を事前 ADR として判断することを求めている。

Phase 3 で追加される主要負荷は次の 2 系統である：
1. **高精度多体系・PN 力学**：適応 Dormand–Prince、4 次吉田シンプレクティック、1PN / 2.5PN 重力波インスパイラル（`N ≈ 2 〜 50` 天体）。
2. **大規模粒子・砕片演出**：彗星のイオン尾・ダスト尾、SL9 潮汐分裂の砕片列、チェリャビンスク大気突入のアブレーション・プラズマ、TDE 破片ストリーム（数千〜約 16,000 粒子）。

## 2. 比較評価

| 観点 | WebGL2 継続（現状維持） | WebGPU へ全面移行 |
|---|---|---|
| **float64 N 体計算** | CPU 上の `Float64Array` (SoA) で `float64` 演算（WGSL の compute は `f32` 前提であり、`SPEC §7` の「物理計算は CPU 上で float64」を維持しやすい） | WGSL compute を使う場合は `f32` または 2-float エミュレーションが必要 |
| **パーティクル描画** | `THREE.InstancedMesh`＋解析的／CPU 更新バッファで 4,000〜16,000 粒子が 60fps 動作（2B のスピキュール 5,000 本、2C の環 8,000 粒子で採用済み） | Storage buffer で 10 万粒子以上が可能だが、Phase 3 の所要粒子数は WebGL2 でも十分収まる |
| **既存アセット互換** | Phase 0〜2 の 6 本の GLSL ES 3.00 シェーダー・レイトレーサー、`HdrPostPipeline`、`SkyCubemap`、横帯 `gl.fenceSync` による Windows TDR 回避・1080p MP4 書き出しがそのまま動く | すべての GLSL ES 3.00 を WGSL へ移植、または 2 系統レンダラー維持の保守負債が発生 |
| **ブラウザ対応** | Chrome / Edge / Firefox / Safari のデスクトップ全体で WebGL2 + WebCodecs（Safari 例外注記あり）が安定稼働 | WebGPU の対応・ヘッドレス／統合 GPU ドライバ挙動に環境差が残る |

## 3. 決定

**Phase 3（および v1.x 完了まで）は WebGL2（`THREE.WebGLRenderer` ＋ GLSL ES 3.00）を継続する。**

WebGPU compute shader への移行は、10 万〜100 万粒子級の流体・SPH 降着円盤／銀河衝突などを扱う **v2 以降（将来の大規模粒子拡張）へ延期**する。

## 4. Phase 3 における設計方針

1. **N 体＋1PN/2.5PN 力学**：CPU の `Float64Array`（SoA）上で `float64` 積分し、カメラ相対 `float32` へ変換して GPU へ渡す（Phase 0 からの Floating Origin 方針を貫徹）。
2. **彗星尾・砕片・TDE 粒子**：4,000〜16,000 個規模の `THREE.InstancedMesh`＋解析的／軌道要素ベースの GPU 頂点シェーダー、または動的 `InstancedBufferAttribute` 更新で描画し、既存の `HdrPostPipeline`（HDR・ACES/科学トーンマップ・5 段ブルーム・TAA・1080p 撮影モード）へ統一合成する。
3. **複数 BH レンズ重ね合わせ近似**：Phase 3 で導入する複数 BH の重力レンズは、軽量な弱場／重ね合わせ近似シェーダー（`[APPROXIMATION]`）として GLSL ES 3.00 で実装する。
