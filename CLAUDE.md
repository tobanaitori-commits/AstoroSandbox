# AstroSandbox 開発ルール（Claude Code 用）

仕様の正本は [`SPEC.md`](./SPEC.md)（v4）です。

- **現在の作業対象：ユーザーの要望の続き（薄明光線・望遠鏡モード第 1・2 段と衛星（ADR 0051）・オーロラ・宇宙天気の鎖・光球から見る太陽フレア・宇宙から地表へ切れ目なく降りる（ADR 0052）・シェーダーのコンパイルの止まりの対策（ADR 0053、初回はまだ約 2 分）は済み。次は IGRF の全係数・CME を宇宙から見る、か限界等級までの星（深い星表の同梱はユーザーの判断））**（順番は [`docs/TODO.md`](./docs/TODO.md) の「ユーザーの要望」）。[`SPEC.md` §11](./SPEC.md#11-フェーズ別実装計画) の Milestone 6D（天体同士の相互作用と「未計算」表示、[ADR 0044](./docs/adr/0044-interaction-rules.md)）は実装済みで、実機確認だけ残る。方針：**すべてのプリセットは `sandbox` のシーンから作る**（[ADR 0020](./docs/adr/0020-all-presets-from-sandbox.md)）。既存の実験は残す。6E・6F は先回り実装しない。方針は [`SPEC.md` §1.6](./SPEC.md#16-v4-の方針自由配置サンドボックスphase-6-以降)。

作業時は [`docs/TODO.md`](./docs/TODO.md) で現在の残課題・引き継ぎ事項を確認し（完了時は更新）、[`SPEC.md` §15](./SPEC.md#15-開発時の作業ルールclaude-code-向け)（テスト先行・数式出典/座標系/単位系の明記・5種信頼度バッジ分離・UI 文字列の `src/i18n/{ja,en}.json` 分離・rAF と React 10〜15Hz 分離・ADR 記録）を遵守してください。
