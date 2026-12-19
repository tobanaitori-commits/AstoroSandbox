# ADR 0087：中性子星どうしの合体（第 1 段階：規則・残骸判定・BH 下限連続化）

- 状態：採用（2026-12-17）
- 関連：[ADR 0044](./0044-interaction-rules.md)（相互作用の規則表）、`src/physics/nsMerger.ts`、`src/data/interactionRules.json`、`src/world/bodies.ts`、`src/world/world.ts`

## 背景

[ADR 0044](./0044-interaction-rules.md) §1 では、中性子星どうしの接触は当面 `uncomputed` としてシミュレーションを停止していた。一方でサンドボックスには 2.5PN 重力波放射反作用・チャープ音・連星中性子星プリセット（`neutron-star-binary`）・質量移動による中性子星の BH 崩壊がすでに実装されており、中性子星どうしを衝突させたときだけ未計算で止まるギャップがあった。

ただし BH どうしの合体と異なり、中性子星どうしの合体は**必ずしも即座にブラックホールになるわけではなく**、残骸質量と状態方程式（EoS）に応じて重い中性子星として残る場合と、超重中性子星を経て遅延崩壊／即座に BH 崩壊する場合がある。また従来の `BODY_RANGES.black_hole.mass.min` が `3 M☉` であったため、典型的な連星中性子星（`1.4 + 1.4 M☉`）の合体残骸（約 `2.72 M☉`）をそのまま BH にすると `3 M☉` へ切り上げられてしまう課題があった。

## 決定（第 1 段階）

1. **物理モデル（`src/physics/nsMerger.ts`、すべて `[APPROXIMATION]`）**
   - 接触判定は既存の半径の和（`R₁ + R₂`）を使う（潮汐変形・動的質量放出による事前接触は入れない）。
   - 重力波放射と放出物による質量欠損を等質量で `3 %` とし、質量比に応じて `(4η)²` で外挿する：`M_f = (m₁ + m₂)(1 − 0.03 (4η)²)`（Bernuzzi et al. 2016; Dietrich et al. 2017; Zappa et al. 2018）。
   - 残骸質量 `M_f` による分岐：
     - `M_f ≤ 2.2 M☉`（`heavy_ns`）：安定な重い中性子星として残る（自転周波数は合体による角運動量保存を模し `min(716 Hz, max(spin1, spin2, 500 Hz))`、半径は `max(1.03 R_s, avg(R₁, R₂))` を上限 `14 km` で抑える）。
     - `2.2 < M_f < 2.9 M☉`（`delayed_bh`）：超重／高質量中性子星（HMNS/SMNS）を経て BH へ崩壊する領域として BH（`spin = remnantSpin(m1, m2)`、Buonanno et al. 2008 近似）に遷移し、`uncertain: true` を立てる。
     - `M_f ≥ 2.9 M☉`（`prompt_bh`）：即座に BH へ崩壊する領域（Bauswein et al. 2013; Köppel et al. 2019）。
     - `2.1 ≤ M_f ≤ 3.3 M☉` の範囲は状態方程式による不確かさ領域（`uncertain: true`）として記録・通知する。
   - 運動量は重心系で保存し、合体反跳（キック）および残骸 BH への降着円盤自動生成は入れない。
2. **BH 最小質量の下限見直し（`src/world/bodies.ts`）**
   - `BODY_RANGES.black_hole.mass.min` を `3 M☉` から `2.2 M☉` へ引き下げ、`BODY_RANGES.neutron_star.mass.max`（`2.2 M☉`）と連続させた。これにより連星中性子星合体や質量移動による降着崩壊の残骸（`2.2〜3.0 M☉`）をそのまま BH として保持できる。
3. **相互作用の規則とワールド適用（`interactionRules.json` / `world.ts`）**
   - `interactionRules.json` に `ns_ns_merge`（`["neutron_star", "neutron_star"]`, `contact` → `merge`）を追加。
   - `World.applyContactRule` で重い方（同質量なら先頭側）の `id` を重心位置・運動量保存速度・残骸パラメータで更新する。BH に相転移した場合は種類が変わるため `name` を空にする（`World.replace` と同じ規約）。
   - `WorldEvent.nsMerger` に結果区分・残骸質量・スピン・不確かさフラグを保持し、時間反転（`advance(-dt)`）および巻き戻し（`restore`）で合体前の 2 個の中性子星へ戻ることをテストで確認した。
4. **サンドボックス側の整合と通知（`sandbox/index.ts` / `SandboxControls.tsx` / i18n）**
   - `world.advance()` により `world.version` が進んだフレームで `syncObserver()`・`syncClocks()` を呼び、特に中性子星表面視点（`observer.surface`）中に BH へ崩壊した場合は自由カメラへ安全に戻す。
   - `EventNotice` に状態方程式の不確かさを含む結果文言を表示し、`ns_ns_merge` が起きたワールドには信頼度バッジ `badges.sbNsMerger`（`[APPROXIMATION]`）を付ける。

## 第 2 段階へ送るもの（今回は実装しない）

- キロノバ（r プロセス放出物の膨張シェルと残光、時間経過による赤化・減光 `[APPROXIMATION]` / `[ILLUSTRATIVE]`）。
- GW170817 型の連星中性子星合体プリセット（2.5PN 放射反作用・チャープ音対応）。
- 遅延崩壊（HMNS）の時間遅れを明示的に経時させるアニメーション（第 1 段階では即時遷移＋不確かさ注記とする）。
