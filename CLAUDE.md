# AstroSandbox 開発ルール（Claude Code 用）

仕様の正本は [`SPEC.md`](./SPEC.md)（v4）です。

- **現在の作業対象：[`SPEC.md` §11](./SPEC.md#11-フェーズ別実装計画) の Phase 6 / Milestone 6B の後半（ドラッグ移動・視線に垂直な置く面・シーン JSON のパーマリンク・既存の実験のプリセット化）**。6B の前半は実装済み（`sandbox` 実験、[ADR 0016](./docs/adr/0016-world-model-and-sandbox.md) §3.1）。6A は実装済み（全視点で時計を置ける、[ADR 0014](./docs/adr/0014-placement-interaction-model.md)。実機確認だけ残る）。6C 以降（汎用観測者・相互作用・理論系・恒星の一生 6F）は先回り実装しない。方針は [`SPEC.md` §1.6](./SPEC.md#16-v4-の方針自由配置サンドボックスphase-6-以降)、検証は §10.7。

作業時は [`docs/TODO.md`](./docs/TODO.md) で現在の残課題・引き継ぎ事項を確認し（完了時は更新）、[`SPEC.md` §15](./SPEC.md#15-開発時の作業ルールclaude-code-向け)（テスト先行・数式出典/座標系/単位系の明記・5種信頼度バッジ分離・UI 文字列の `src/i18n/{ja,en}.json` 分離・rAF と React 10〜15Hz 分離・ADR 記録）を遵守してください。
