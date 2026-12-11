# ADR 0044：天体同士の相互作用の規則表と「未計算」（Milestone 6D の事前 ADR）

- 状態：採用（2026-12-11、ユーザーの承認で 6D に着手）
- 関連：SPEC §8.3（相転移の規則表）・§11 6D、ADR 0016（ワールドモデル）、ADR 0020（すべてのプリセットを sandbox から）、
  ADR 0032（sandbox の彗星）、ADR 0039（小惑星の大気突入）、ADR 0042（rails）

## 背景

6C までの sandbox は、2 天体の距離が半径の和より小さくなると、その時刻で止めて「未計算」と出していた（`World.contact`）。
6D の完了条件（ADR 0020）は nbody-lab の `binary-bh-gw-chirp`（BH の合体）・`tde-swift-j1644`（潮汐破壊）と、
comet-showcase の 4 種（地球のそばの彗星・地上から見る尾・SL9 の潮汐分裂・チェリャビンスクの空中爆発）を sandbox で再現すること。
どれも「2 天体がある距離に入ったら、天体が別のものに変わる」規則が要る。

## 決めたこと

### 1. 規則はデータ（`src/data/interactionRules.json`）、評価は純粋関数（`src/physics/interactionRules.ts`）

- 行は「種類の組・きっかけ・条件 → 結果」。種類はワールドの `BodyClass`（彗星と小さな天体は `comet`・`planet` の質量で分ける）。
- きっかけは 2 つ：
  - `contact`：距離 ≤ 接触の距離（ふつうは半径の和。BH は §3 の合体の距離・地平面）。
  - `tidal`：距離 ≤ 潮汐の距離（流体ロッシュ限界 r_t = 2.44 R (M/m)^(1/3) [APPROXIMATION]、彗星は潮汐応力 > 引張強度）。接触より先に調べる。
- 結果（outcome）：
  | 結果 | 中身 | バッジ |
  |---|---|---|
  | `merge` | 2 つを 1 つに（質量の和から放射の分を引く、運動量の保存）。BH + BH | [APPROXIMATION]（数値相対論の当てはめ） |
  | `swallow` | 小さい方を消し、大きい方の質量に足す（運動量の保存）。BH に落ちる・恒星に落ちる小天体 | [ESTABLISHED]（保存則） |
  | `tidal_disruption` | 恒星を消し、BH のまわりの破片の流れ（試験粒子）に置き換える。r_t ≤ r_+ なら `swallow` | [APPROXIMATION] |
  | `breakup` | 彗星を破片（彗星の天体いくつか）に分ける（SL9） | [APPROXIMATION] |
  | `atmospheric_entry` | 小天体を消し、立つ天体の上の突入の出来事（ADR 0039 の `impact`）にする | [APPROXIMATION] |
  | `uncomputed` | 今までどおり止めて「未計算」を出す | — |
- **表にない組み合わせは `uncomputed`**（SPEC §8.3、物理として描かない）。中性子星どうしの合体（キロノバ）・恒星どうしの衝突・惑星どうしの衝突などは当面ここ。
- 既存の相転移の表（`phaseTransitions.json`、恒星の一生）は 6F で使うので触らない。`tidal_radius`・`tensile_strength` の行の判定を新しい表へ移す。

### 2. ワールドでの適用

- `World.advanceForward` の刻みの後に、接触に加えて潮汐の距離も調べる。最初に起きた出来事の時刻へ二分法で詰め（今の接触と同じ）、
  規則の結果を適用し、続きを積分する（`uncomputed` だけは今までどおり止める）。
- 適用は「編集」と同じ扱い（天体の差し替え）。元に戻す（EditHistory）の記録には入れず、巻き戻し（スナップショット）で戻す：
  スナップショットに天体の並び（spec）も入れる（今は位置・速度だけ）。時間を戻して出来事の前に戻ると元の天体に戻る。
- 出来事は `World.events`（時刻・種類・天体の id・結果の天体の id）に残し、画面に短い知らせを出す（i18n）。

### 3. BH の合体（`binary-bh-gw-chirp` の載せ替え）

- 重力に 2.5PN の放射反作用（`PostNewtonianGravity` の `radiationReaction`、Peters 1964 と同じ散逸）を選べるようにする（シーンの `gravity.radiationReaction`、既定は切）。
- 合体の距離：nbody-lab と同じ r ≤ 5 G(M₁+M₂)/c²（`BINARY_MERGE_SEPARATION`）[APPROXIMATION]。
- 残る BH：質量 M(1 − 0.048 (4η)²)（nbody-lab と同じ）、スピン χ_f = 2√3 η − 3.871 η² + 4.028 η³（Buonanno, Kidder & Lehner 2008、スピンのない合体）[APPROXIMATION]。
  反跳（キック）は入れない。重力波の波形（四重極の h ∝ η/r と位相）はテレメトリに出す。
- 同等性テスト：同じ質量比・同じ始めの距離（14 GM/c²）から合体までの時間・残りの質量が nbody-lab の BinarySim と一致する。

### 4. 潮汐破壊（`tde-swift-j1644` の載せ替え）

- 恒星が BH の r_t に入ったとき（r_t > r_+）、恒星を消し、破片の流れを作る：tde.ts の `generateDebris`（エネルギーの広がり ΔE、束縛の割合）を
  BH のまわりのケプラー運動の試験粒子として持つ（N 体に入れない、重力を及ぼさない、描画は点）。フォールバックの時間 t_fb と降着率 ∝ t^(−5/3) をテレメトリに。
- 同等性テスト：同じ BH 質量・恒星・近点距離（r_t / 1.5）で、結果（破壊／丸呑み）・t_fb・束縛の割合が nbody-lab の TdeSim と一致する。

### 5. 彗星（comet-showcase 4 種の載せ替え）

- `sl9-tidal-breakup`：木星の r_t（ロッシュ限界）の内側で潮汐応力 > 引張強度なら、SL9 と同じ数の破片（cometImpact.ts の `SL9`）に分け、
  破片は木星に落ちる（`swallow`、落下の痕は描画の属性）。同等性テスト：分裂の有無と時刻、破片の衝突時刻の広がりを cometImpact.ts と比べる。
- `chelyabinsk-airburst`：既存の `asteroid-airburst`（ADR 0039）を同等性テストで確かめ、宇宙から突入を見る視点を足す。
- `earth-orbit-comet`・`surface-comet-tail`：sandbox の彗星（ADR 0032）で、同じ太陽距離・β の尾を作る。同等性テスト：尾の向き（反太陽方向とイオン尾の光行差）・塵の尾の曲がり。

**6D-4 で実装したこと（2026-12-11）**

- 規則 `comet_tidal_breakup`（彗星と、BH・恒星・中性子星・白色矮星・褐色矮星・惑星、きっかけ `tidal`、結果 `breakup`、`tensileStrengthPa` 30・`fragments` 21）。
  分裂する距離は min(流体ロッシュ限界 2.44 (3M/(4πρ_c))^(1/3), 応力が強度に等しい距離 (G M ρ_c R_c²/S)^(1/3))（`src/physics/cometBreakup.ts`、
  cometImpact.ts の `sl9BreakupTimeSec` と同じ判定）。接触の距離より外のときだけ。
- 分裂：同じ体積の破片（半径 R_c/N^(1/3)、21 個なら名前は A〜W）を主天体の向きの直線の上に核の直径の幅で並べ、速度は核と同じ。
  核の中の位置の差が比エネルギーの差になり、列が伸びる（主天体に近い A が最も束縛され先頭）。破片の絶対等級は表面積に比例して H + (5/3) log₁₀ N。
  破片の数は核の半径の下限 0.1 km と天体の数の上限で減らす。
- 破片は**試験粒子**（重力を及ぼさない）で、同じ分裂の破片どうしはぶつからず、再び分裂しない [APPROXIMATION]。
  実際の破片は互いの重力で集まり直す（Asphaug & Benz 1996）が、間隔 数十 m の自己重力は積分の刻みを極端に小さくするので入れない。
  破片の組は World の中だけに持ち、シーンの JSON・共有 URL には残らない（読み込み直すと破片どうしが接触して「未計算」になり得る）。
- プリセット：
  - `sl9-tidal-breakup`（scripts/genSl9Preset.ts）：木星と SL9 の核が放物線で近木点 1.35 R_J へ（3 時間前から、ニュートン重力、太陽なし）。
    近木点の約 34 分前・1.71 R_J で 21 個に分裂。comet-showcase の破片の列の広がり（`spreadRate`、[ILLUSTRATIVE]）は使わず、
    列は物理のとおり数時間では数十 km。1994 年の衝突（2 年の太陽のまわりの軌道）は入れない（§5 の「破片の衝突時刻の広がり」は見送り）。
  - `chelyabinsk-airburst` は既存の `asteroid-airburst` のまま（宇宙から見る視点は足していない）。
  - `comet-earth-orbit`・`comet-surface-tail`（scripts/genCometShowcasePresets.ts）：近日点距離 0.5 au の放物線で近日点の後、日心距離 1 au・0.8 au。
    地球はネオワイズのときの位置、彗星の向き・時刻は見やすく選んだ [ILLUSTRATIVE]。sandbox の塵の β は固定の扇なので、β はプリセットの値で式だけ比べる。
- 同等性テスト（tests/presetEquivalence.test.ts）：SL9 の分裂の時刻（近木点から、10 秒以内）と破片の数、規則の強度 = comet-showcase の sl9StrengthPa。
  チェリャビンスクの突入（爆発の高度・エネルギー・破砕の高度）が comet-showcase の `simulateEntry` と一致。
  2 つの彗星の日心距離・近日点距離・イオン尾の光行差の角・塵の尾（β・τ = 20 r^1.5 日）の長さ（1%）と曲がり（0.2°）。

### 6. 目標シーン：大きな彗星が地球のすぐ近くを通る

- 規則表（彗星が地球のロッシュ限界に入れば `breakup`、破片が大気に入れば `atmospheric_entry`、無理に落とさない）と、
  尾の見かけの長さ・反太陽点への収束（遠近法）・観測する高度（地上〜静止軌道・月、彗星のそば）を 1 つのプリセットに。映像作品の絵柄は写さない。

## 段階

- 6D-1：規則表・評価・ワールドへの適用（`swallow`・`uncomputed`）、出来事の知らせ、巻き戻しで戻る
- 6D-2：2.5PN と BH の合体、`binary-bh-gw-chirp`
- 6D-3：潮汐破壊、`tde-swift-j1644`
- 6D-4：彗星の分裂と突入、comet-showcase 4 種
- 6D-5：目標シーン（大彗星の地球接近）

## 限界

- 接触の判定は球（半径の和）。扁平・自転の形は使わない。
- 規則の境界（ロッシュ限界の係数 2.44、合体の距離、放射されるエネルギー）は近似。境界の近くは結果が変わり得る。
- 破片の流れの粒子は重力を及ぼさない。合体の反跳・重力波の記憶効果は入れない。
