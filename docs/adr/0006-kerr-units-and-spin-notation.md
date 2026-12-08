# ADR 0006：カー時空の単位系（`G = c = M = 1`）・無次元スピン `χ`・スピン軸 `+y` の Kerr–Schild 座標

- ステータス：**採択（Accepted）**
- 日付：2026-12-09
- フェーズ：Phase 2 / Milestone 2A（事前 ADR）
- 関連：SPEC §7, §10.1, §10.2, §11 Milestone 2A, §12, §15、ADR 0002（PG レイトレーサー）

## 1. 決定

| 項目 | Phase 1（シュワルツシルト） | **Phase 2A（カー）** |
|---|---|---|
| 対象モジュール | `src/physics/schwarzschild.ts`, `pgGeodesic.ts`, `src/experiments/bh-showcase/` | `src/physics/kerr.ts`, `kerrGeodesic.ts`, `src/render/raytracer/kerrRaytracer.ts`, `src/experiments/kerr-bh/` |
| 単位 | `R_s = 2GM/c² = 1`, `c = 1`（`M = 1/2`） | **`G = c = M = 1`**（長さ `r_g = GM/c² = 1`、`R_s = 2`） |
| 時間単位 | `R_s/c` | **`r_g/c = GM/c³`** |
| `UnitSystemConfig` | `lengthUnit: 'R_s'`, `timeUnit: 'R_s/c'` | **`lengthUnit: 'r_g'`, `timeUnit: 'r_g/c'`**（本 ADR で型に追加） |
| スピン | — | **無次元スピン `χ = a/M = cJ/(GM²) ∈ [0, 0.998]`**（加速度 `a` との衝突を避ける。上限 0.998 は Thorne 1974 の放射トルクによる平衡値） |
| 座標系 | PG デカルト `(T, x, y, z)`、円盤の回転軸 `+y` | **Kerr–Schild デカルト `(t, x, y, z)`（内向き＝未来地平面で正則）、スピン軸 `+y`** |

### 採用理由

1. カー時空の主要文献（Bardeen, Press & Teukolsky 1972；Page & Thorne 1974；James et al. 2015；Visser 2007）はすべて `M = 1` で式を書いている。ISCO の `Z₁, Z₂`、Page & Thorne の `x = √(r/M)` と三次方程式の根 `x₁,₂,₃`、ZAMO の `ω = 2Mar/A` などを **文献の式のまま** 実装・照合でき、`R_s = 1` への換算で生じる「係数 2」の誤り（例：`x = √(2r)` と `√r` の取り違え）を構造的に防げる。
2. Phase 1 の `R_s = 1` モジュールは 197 テストで検証済みなので **書き換えない**（回帰リスクを避ける）。2 つの単位系は「実験モジュール単位」で分離し、境界は次節の規約と換算テストで担保する。

## 2. 両単位系の境界・互換規約

- 同じ BH の長さは `r_M = 2 r_{R_s}`、時間は `t_M = 2 t_{R_s}`（`r_g = R_s/2`）。
- **`χ = 0` の極限で Phase 1 と一致すること** を `tests/kerrPhysics.test.ts` で担保する：
  - 地平面 `r_+ = 2 M = 1 R_s`、ISCO `6 M = 3 R_s`、光子球 `3 M = 1.5 R_s`、影の臨界衝突パラメータ `3√3 M = (3√3/2) R_s`。
  - 円軌道の時計 `√(1 − 3/r_M) = √(1 − 1.5/r_{R_s})`、Page & Thorne 流束 `F_Kerr(r_M, 0) · 8 = pageThorneFluxFactor(r_M / 2)`（`R_s³ = 8M³` の定数倍）。
  - Kerr–Schild 測地線（`χ = 0` で内向き Eddington–Finkelstein）と PG 測地線は空間座標が同一（面積半径のデカルト座標）なので、同じ初期条件の光線の空間軌道・掃引角が一致する。
- UI・テレメトリは **両実験とも実物理単位**（km, 秒, m/s², g）で表示する。カー側の換算は `r_g [km] = GM/c² = schwarzschildRadiusKm(M) / 2`、`r_g/c [s] = GM/c³`。HUD では `[M]` と `[km]` を併記する。
- 定数（`C_SI`, `GM_SUN_SI` 等）は `schwarzschild.ts` のものを再利用し、二重定義しない。

## 3. スピン軸 `+y` の Kerr–Schild デカルト座標（符号の確定）

標準形（スピン軸 `+Z`、Visser 2007 式 (30)–(32)；Kerr 1963；MTW §33）：

```
ds² = −dt² + dX² + dY² + dZ² + 2H (l_μ dx^μ)²,   H = M r³/(r⁴ + a² Z²)
l_μ = (1, (rX + aY)/(r² + a²), (rY − aX)/(r² + a²), Z/r)
r⁴ − (R² − a²) r² − a² Z² = 0,   R² = X² + Y² + Z²
```

この形では `∂_φ = −Y∂_X + X∂_Y`（`+Z` 周り右ねじ）に対して `g_tφ = −2H a (X² + Y²)/(r² + a²) < 0`、すなわち **ZAMO 角速度 `ω = −g_tφ/g_φφ > 0`（BH は `+Z` 周りに右ねじ回転）**。

本プロジェクトは Phase 1 と同じく **`+y` を回転軸** にとる。右手系を保つには **巡回置換 `(X, Y, Z) → (z, x, y)`** を使う（`x̂ × ŷ = ẑ` が `Ŷ × Ẑ = X̂` に対応）：

```
r² = ½ [ (R² − χ²) + √((R² − χ²)² + 4 χ² y²) ],   R² = x² + y² + z²
H  = r³ / (r⁴ + χ² y²)
l_μ = (1, (r x − χ z)/(r² + χ²), y / r, (r z + χ x)/(r² + χ²))
g_μν = η_μν + 2H l_μ l_ν,   g^μν = η^μν − 2H l^μ l^ν,   l^μ = η^μν l_ν = (−1, l_x, l_y, l_z)
回転の生成子（+y 周り右ねじ）：ξ_φ = (0, z, 0, −x)
```

> **注意（実装指示との差異）**：Milestone 2A の作業指示に記載の `l_μ = (1, (rx + χz)/(r²+χ²), y/r, (rz − χx)/(r²+χ²))` は置換 `(X, Y, Z) → (x, z, y)` に相当し、これは**左手系の置換**（`X̂ × Ŷ = x̂ × ẑ = −ŷ`）である。この式では `g_tφ = +2Hχ(x² + z²)/(r² + χ²) > 0` となり ZAMO が `−y` 周りに回る（スピンベクトルが `(0, −χ, 0)` になる）。指示の要求「`L_z` 保存と ZAMO 回転方向 `+φ` が一致するようテストで確認」に従って検算した結果、**右手系の巡回置換の式を採用** した。`tests/kerrPhysics.test.ts` で次を確認する：
> - 計量から数値的に求めた `ω = −g(ξ_t, ξ_φ)/g(ξ_φ, ξ_φ)` が解析式 `2χr/A > 0` と一致（`+y` 周り右ねじ ＝ Phase 1 の円盤の回転方向 `ŷ × x` と同じ向き）。
> - 測地線積分で `L = p(ξ_φ) = p_x z − p_z x` が保存し、`L > 0`（順行）の臨界衝突パラメータが小さい側（D 字型の平らな側）になる。

### Boyer–Lindquist 量との対応（カーター定数）

`cos θ = y / r`、`sin²θ = (x² + z²)/(r² + χ²)`。Kerr–Schild の `(t, φ̃)` と BL の `(t, φ)` の差は `r` だけの関数なので `p_θ` は両座標で同じで、

```
p_θ = (cos θ / sin θ)(x p_x + z p_z) − r sin θ p_y
Q   = p_θ² + cos²θ (L² / sin²θ − χ² E²),   K = Q + (L − χE)²   （null 測地線, Carter 1968）
```

## 4. 測地線の数値積分（CPU 参照実装＝GPU と同一式）

- 状態：位置 `x^i` と **過去向きの共変運動量 `P_μ = −p_μ`**（逆追跡）。`P_t = E`（保存）。`σ = l^μ P_μ = −E + l_i P_i`。
- ハミルトン方程式（`2𝓗 = g^μν P_μ P_ν`）：
  - `dx^i/dλ = P_i − 2Hσ l_i`
  - `dt/dλ = −E + 2Hσ`（逆追跡なので負）
  - `dP_i/dλ = σ² ∂_i H + 2Hσ (∂_i l_j) P_j`
- 勾配は **解析微分**（有限差分は使わない）。`D = r⁴ + χ²y²`, `S = r² + χ²` として
  - `∂r/∂x = H x`, `∂r/∂z = H z`, `∂r/∂y = H y S / r²`
  - `∂H/∂x^i = r²(3χ²y² − r⁴)/D² · ∂_i r − δ_iy · 2χ² r³ y / D²`
  - `(∂_i l_j) P_j = (∂_i r)·A + B_i`、`A = (xP_x + zP_z)/S − 2r(l_x P_x + l_z P_z)/S − y P_y/r²`、`B = ((rP_x + χP_z)/S, P_y/r, (rP_z − χP_x)/S)`
- 解析微分の正しさは「保存量 `E, L, Q（K）` の相対誤差 `< 1e-6`」と「`χ = 0` で PG と一致」のテストで保証する（微分の符号・係数を 1 つでも誤ると保存量が `10⁻³` 以上崩れる）。
- 積分器：RK4（強重力場 `r ≤ 20 M`）、GPU の遠方 `r > 20 M` は RK2（中点法）。刻み `|Δx| ≈ stepScale · max(r − 0.6 r_+, 0.12)`、地平面近傍で縮小。

## 5. 観測者

- **ZAMO**（Bardeen et al. 1972）：`u = (∂_t + ω ∂_φ)/α`。`∂_t`, `∂_φ` はキリングベクトルとして KS と BL で同一なので、KS 座標の計量から数値的に正規化して作る（解析値 `α = √(ΣΔ/A)` とテストで照合）。地平面の外側（エルゴ球内を含む）ならどこにでも存在する。
- **順行円軌道**（赤道面）：`u = u^t (∂_t + Ω ∂_φ)`、`Ω = 1/(r^{3/2} + χ)`、`dτ/dt = 1/u^t`。
- 空間基底は座標軸 `∂_x, ∂_y, ∂_z` を `u` に直交化して Gram–Schmidt で正規直交化（どの回転を選ぶかはカメラの向きの規約で、物理量は変わらない）。
- `kerr-bh` の描画では `kerrAxisymmetricTetrad`（円筒基底の順に直交化してから x, y, z のラベルへ戻す）を使う。座標軸の順だと公転中に基底の向きが方位角によって変わり、視界が揺れるため。

## 6. 影響範囲

- `src/core/types.ts`：`UnitSystemConfig.lengthUnit` に `'r_g'`、`timeUnit` に `'r_g/c'` を追加（既存値は不変）。
- `src/core/cameraPath.ts`：キーフレームの視点モードに `'zamo' | 'prograde'` を追加（既存 4 モードの補間・JSON は不変）。順行軌道の半径は任意フィールド `orbitRadius` として対数空間で補間する。各実験は自分の視点でないキーフレームを無視する。
- Phase 1 のファイル・テストは変更しない。

## 7. 参考文献

- R. P. Kerr, PRL 11, 237 (1963)
- C. W. Misner, K. S. Thorne, J. A. Wheeler, *Gravitation* (1973) §33
- B. Carter, Phys. Rev. 174, 1559 (1968)（カーター定数）
- J. M. Bardeen, W. H. Press, S. A. Teukolsky, ApJ 178, 347 (1972)（ISCO・ZAMO・円軌道）
- D. N. Page, K. S. Thorne, ApJ 191, 499 (1974)（式 (15n) 放射流束）
- K. S. Thorne, ApJ 191, 507 (1974)（`χ_max ≈ 0.998`）
- M. Visser, "The Kerr spacetime: A brief introduction", arXiv:0706.0622 (2007)
- O. James, E. von Tunzelmann, P. Franklin, K. S. Thorne, CQG 32, 065001 (2015)
- E. Teo, Gen. Rel. Grav. 35, 1909 (2003)（球面光子軌道・赤道面光子軌道の `L/E`）
