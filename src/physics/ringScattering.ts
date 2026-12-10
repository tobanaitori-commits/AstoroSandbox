/**
 * 惑星の環の明るさ（ADR 0027 V4）。GLSL 側は src/render/compact/compactShaders.ts の ringFragment（同じ式）。
 *
 * 一様な薄い層（光学的厚さ τ、単一散乱アルベド ϖ、位相関数 P）の単散乱の I/F（Chandrasekhar 1960、Cuzzi et al. 1984）[APPROXIMATION]：
 *   照らされた面（反射）：I/F = ϖP μ₀ / (4(μ + μ₀)) · [1 − exp(−τ(1/μ + 1/μ₀))]
 *   裏面（拡散透過）    ：I/F = ϖP μ₀ / (4(μ − μ₀)) · [exp(−τ/μ) − exp(−τ/μ₀)]（μ = μ₀ では ϖP μ₀ τ / (4μ²) · exp(−τ/μ)）
 * μ・μ₀ は視線・太陽の向きと環の面の法線のなす角の余弦。多重散乱と粒子どうしの影（体積の詰まり）は無視。
 * 粒子は 2 種（Cuzzi et al. 1984 の描像）：
 *   氷の大きな粒（cm〜m）：後方散乱（HG g = −0.3）、ϖ = 0.55
 *   細かい塵（µm）     ：前方散乱（HG g = 0.7）、ϖ = 0.6。光学的に薄い所（C 環・カッシーニの空隙・外縁）に多い
 * g・ϖ・塵の割合は代表値 [APPROXIMATION]。
 */

export const RING_ICE = { g: -0.3, albedo: 0.55 } as const;
export const RING_DUST = { g: 0.7, albedo: 0.6 } as const;

/** ヘニー・グリーンスタインの位相関数（全立体角の平均が 1）。cosTheta は散乱角の余弦 */
export function hgPhase(cosTheta: number, g: number): number {
  return (1 - g * g) / Math.pow(1 + g * g - 2 * g * cosTheta, 1.5);
}

/** 塵の割合（光学的に薄い所ほど多い） */
export function ringDustFraction(tau: number): number {
  return tau < 0.2 ? 0.35 : 0.03;
}

/** ϖP（2 種の粒子の混ざり）。cosPhase は位相角（粒子から見た太陽と観測者のなす角）の余弦 */
export function ringAlbedoPhase(cosPhase: number, dustFraction: number): number {
  const cosTheta = -cosPhase;
  return (1 - dustFraction) * RING_ICE.albedo * hgPhase(cosTheta, RING_ICE.g) + dustFraction * RING_DUST.albedo * hgPhase(cosTheta, RING_DUST.g);
}

/** I/F。lit = 観測者が照らされた面の側にいるか。wP は ϖP */
export function ringIF(tau: number, mu: number, mu0: number, lit: boolean, wP: number): number {
  if (lit) return ((wP * mu0) / (4 * (mu + mu0))) * (1 - Math.exp(-tau * (1 / mu + 1 / mu0)));
  if (Math.abs(mu - mu0) < 1e-5) return ((wP * mu0 * tau) / (4 * mu * mu)) * Math.exp(-tau / mu);
  return ((wP * mu0) / (4 * (mu - mu0))) * (Math.exp(-tau / mu) - Math.exp(-tau / mu0));
}
