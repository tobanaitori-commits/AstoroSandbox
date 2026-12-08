/**
 * 環の氷粒子の軌道要素（固定シードで決定的に生成。three.js 非依存）。
 * 単位系：長さは惑星の赤道半径 R_p。環の面は y = 0。
 * 軌道：x = a sin φ, z = a cos φ, φ(t) = φ₀ + Ω(a) t（頂点シェーダーで評価, SPEC §12）。
 * 個数の密度は光学的厚みに比例。粒子の大きさは大幅な誇張 [ILLUSTRATIVE]。
 */
import { mulberry32 } from '../../core/timeController';
import { RING_INNER_RP, RING_OUTER_RP, ringOpticalDepth } from '../../physics/compactCatalog';

export const RING_PARTICLE_COUNT = 8000;

/** orbit：1 粒子あたり (a [R_p], φ₀ [rad], 高さ [R_p], 大きさ [R_p]) */
export function buildRingParticles(count = RING_PARTICLE_COUNT, seed = 1859): { orbit: Float32Array } {
  const rnd = mulberry32(seed);
  const orbit = new Float32Array(count * 4);
  const maxTau = 1.6;
  for (let i = 0; i < count; ) {
    const a = RING_INNER_RP + (RING_OUTER_RP - RING_INNER_RP) * rnd();
    // 棄却法（面積 ∝ a と光学的厚み）
    if (rnd() * maxTau * RING_OUTER_RP > ringOpticalDepth(a) * a) continue;
    // Float32 へ丸めても空隙の外へ出ないことを確認する
    const f = Math.fround(a);
    if (f < RING_INNER_RP || f > RING_OUTER_RP || ringOpticalDepth(f) <= 0) continue;
    orbit[4 * i] = f;
    orbit[4 * i + 1] = 2 * Math.PI * rnd();
    orbit[4 * i + 2] = (rnd() - 0.5) * 0.006;
    orbit[4 * i + 3] = 0.0018 + 0.0052 * rnd() ** 3;
    i++;
  }
  return { orbit };
}
