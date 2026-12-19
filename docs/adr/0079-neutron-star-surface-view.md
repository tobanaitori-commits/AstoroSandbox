# ADR 0079：中性子星の表面に立つ実験（光子球を越えるすり鉢状の地平線）

- 状態：採択・実装済み
- 日付：2026-12-13（ユーザーの要望「中性子星の表面に立った時に世界がどのように見えるかを実験できるようにしたい」）
- 関連：ADR 0021（中性子星の厳密描画）、ADR 0022（sandbox の観測者）、ADR 0078（デュアル懐中時計 HUD）

## 1. 背景

中性子星はシュワルツシルト半径 $R_s$ の 2〜3 倍程度という極めてコンパクトな天体であり、表面に立つと光の曲がりによって星の広大な領域（水平線の向こうや裏側の一部）まで視界に入る。さらに、理論実験として半径を光子球（$1.5\,R_s$）より内側に縮めると、水平に放たれた光すら星へ引き戻され、**見かけの地平線が目の高さより上へせり上がり、自分の地面に囲まれた「すり鉢の底」から頭上の丸い窓に全宇宙が押し込められる**。

既存の `sandbox` には中性子星レイトレーサー（`NeutronStarRaytracer`）と観測者機構（`observer.ts`）が備わっていたが、表面から一人称で周囲を見回す視線基底・近接ステッピング・超コンパクト実験用の半径範囲・専用プリセットがなかった。

## 2. 決定

### 2.1 表面の地平線・脱出円錐・固有重力の物理式（`src/physics/neutronStar.ts`）

シュワルツシルト外部時空（MTW §25.6、Nemiroff, Am. J. Phys. 61, 619 (1993)）に基づき、以下を実装した。

- 脱出円錐の半頂角（天頂から）：$r < 1.5\,R_s$ で $\sin\alpha_{\text{crit}} = \frac{3\sqrt{3}}{2}\frac{\sqrt{1 - R_s/r}}{r/R_s}$、$r \ge 1.5\,R_s$ で $\pi/2$。
- 見かけの地平線の仰角 $\theta_h$：
  - $R < 1.5\,R_s$ かつ $r < 1.5\,R_s$：$\theta_h = \pi/2 - \alpha_{\text{crit}} > 0$（目の高さより上にせり上がる）。
  - $R \ge 1.5\,R_s$：衝突パラメータ比 $b(R)/b(r)$（$b(x) = x/\sqrt{1 - 1/x}$）から $\theta_h = -(\pi/2 - \arcsin(b(R)/b(r))) \le 0$。
- 空の立体角割合：$\frac{1}{2}(1 - \sin\theta_h)$。
- 表面固有重力：$g_{\text{proper}} = \frac{GM}{R^2\sqrt{1 - R_s/R}}$。

### 2.2 理論実験用の半径下限と `[THEORETICAL]` バッジ

- `src/world/bodies.ts` の `BODY_RANGES.neutron_star.radiusKm.min` を `3.1` km へ広げ、`neutronStarMinRadiusKm(massSolar)` でどの質量（1.0〜2.2 $M_\odot$）でも常に $R > 1.03\,R_s$ を保つようにした。
- 光子球（$1.5\,R_s$）より小さい、または現実的な半径（10 km）を下回る中性子星を含む場合、信頼度バッジ `badges.nsUltraCompact`（`[THEORETICAL]`）を付与する。

### 2.3 一人称視線・近接レイトレース・専用プリセット

- `src/world/observer.ts` で `hover` 観測者に `surface: true` を許可し、`clampObserverRadius` が中性子星半径変更に自動追従（`starRadiusRs * 1.001`）するようにした。一人称基底 `nsSurfaceLookBasis` は `pitch = 0` で局所水平面、`pitch > 0` で天頂を向く。
- `src/render/raytracer/neutronStarRaytracer.ts` では、表面・光子球近傍の適応刻み幅、`hitPos` 基準の格子幅、表面視点時の反対半球オレンジ強調、および平坦空間の `0°` 水平基準線を追加した。
- プリセット `ns-surface`（1.8 $M_\odot$, 10.5 km, 表面観測者・格子 ON・デュアル懐中時計自動展開）と、`天体` タブのワンクリックコンパクト度切替ボタン（`2.5 / 1.5 / 1.2 / 1.06 R_s`）を追加した。

## 3. 検証

- `tests/nsSurface.test.ts`：脱出円錐・見かけの地平線仰角・空の割合・弱重力極限・表面重力・半径下限クランプ・一人称視線基底を検証。
- `tests/sceneCatalog.test.ts`・`tests/i18n.test.ts`・`npx tsc --noEmit`・`npm run build`・`vite preview` 実ブラウザ確認でエラー 0 を確認。
