# ADR 0009：N 体の積分器の分離と選び方（Milestone 3B）

- 状態：採用（実機確認は未実施。`docs/TODO.md` §4）
- 関連：`SPEC.md` §12、`src/physics/nbodyIntegrators.ts`、`src/physics/postNewtonian.ts`

## 1. 決定

状態は SoA の `Float64Array`（`NBodyState`）、力は `ForceModel`（`velocityDependent` / `dissipative` を宣言する）、
積分器は `NBodyIntegrator` として分け、次の 2 クラスを実装する。

| クラス | 刻み | 使える力 |
|---|---|---|
| `Yoshida4Integrator`（4 次シンプレクティック、Yoshida 1990） | 固定 | 位置だけに依存する保存力 |
| `DormandPrince45Integrator`（Dormand & Prince 1980、FSAL） | 適応 | すべて |

`Yoshida4Integrator` は速度依存・散逸の力を渡すと**コンストラクタで例外を投げる**。取り違えを実行前に防ぐため。

## 2. シーンごとの選択

- `binary_bh`（1PN + 2.5PN）：適応に固定。
- `precession`：1PN が ON なら適応に固定。OFF（ニュートン）なら切替可。
- `three_body`（ニュートン）：切替可。誤差 `|ΔE/E₀|` と角運動量誤差を表示して比べる。
- `tde`：積分器を使わず、ケプラー軌道の解析解（普遍変数法）。時刻の列に依らず再現できる。

固定刻みは近接遭遇を解像できない。これを見せるため、3 体には 8 の字解に加えてピタゴラス問題を用意した。

## 3. ポストニュートン項の範囲

- 1PN は Einstein–Infeld–Hoffmann 方程式、2.5PN は 2 体の放射反作用（Damour–Deruelle）を対ごとに適用する。
  3 体以上での 2.5PN の対ごとの和は近似。
- PN 展開は合体付近で破綻するため、連星は間隔 `5 GM/c²` で打ち切り、以後は残った BH 1 個の表示に切り替える。

## 4. 描画

ADR 0008 のとおり WebGL2。重力レンズは測地線積分ではなく、最大 3 個の BH の弱場偏向角の重ね合わせ
（影の半径は単独のシュワルツシルト BH の値）。複数 BH の厳密な時空ではないので `[APPROXIMATION]`。

## 5. 音

ADR 0007 §3 と同じ規則（初期 OFF、ON 操作で初めて `AudioContext` を作る、0.2 秒の見張り、撮影・切替で OFF、
URL・プリセットに含めない）。
