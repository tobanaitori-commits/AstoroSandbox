# AstroSandbox 開発ルール（Claude Code 用）

仕様の正本は [`SPEC.md`](./SPEC.md)（v4）です。

- **現在の作業対象：[`SPEC.md` §11](./SPEC.md#11-フェーズ別実装計画) の Phase 6 / Milestone 6D（天体同士の相互作用と「未計算」表示）**。事前 ADR は [ADR 0044](./docs/adr/0044-interaction-rules.md)（規則表・合体・潮汐破壊・彗星の分裂と突入、段階 6D-1〜6D-5）。方針：**すべてのプリセットは `sandbox` のシーンから作る**（[ADR 0020](./docs/adr/0020-all-presets-from-sandbox.md)）。6D の完了条件は nbody-lab の `binary-bh-gw-chirp`・`tde-swift-j1644` と comet-showcase の 4 種を `sandbox` で再現し、同等性テストで元の実験と同じ値が出ることを確かめること。既存の実験は残す。6C までは実装済み（実機確認だけ残る）。6E・6F は先回り実装しない。方針は [`SPEC.md` §1.6](./SPEC.md#16-v4-の方針自由配置サンドボックスphase-6-以降)。

作業時は [`docs/TODO.md`](./docs/TODO.md) で現在の残課題・引き継ぎ事項を確認し（完了時は更新）、[`SPEC.md` §15](./SPEC.md#15-開発時の作業ルールclaude-code-向け)（テスト先行・数式出典/座標系/単位系の明記・5種信頼度バッジ分離・UI 文字列の `src/i18n/{ja,en}.json` 分離・rAF と React 10〜15Hz 分離・ADR 記録）を遵守してください。
