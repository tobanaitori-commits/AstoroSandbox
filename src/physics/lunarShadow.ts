/**
 * 月の地形の影（ADR 0043）。地表の点から太陽の方向へ大円に沿って標高の地図を調べ、地平線の高さ（仰角の正接）を求める。
 * 球の丸みで遠くの地面は下がる：距離 d の所の地形が見える仰角の正接は (h(d) − h₀ − d²/(2R)) / d（d ≪ R の近似）。
 * 太陽の高さ e が地平線より低ければ影。太陽の円盤の半径の幅でぼかす（半影）。[ESTABLISHED]（幾何）
 * 地図（LOLA 2304×1152、1 画素 約 4.7 km）より細かい地形の影は出ない [APPROXIMATION]。
 * GLSL（src/render/rocky/moonTexture.ts の moonShadow）と同じ手順・同じ定数。
 * 単位：距離・標高は km、角度は rad。
 */

/** 月の平均半径 [km]（IAU） */
export const MOON_RADIUS_KM = 1737.4;
/** 調べる点の数 */
export const SHADOW_STEPS = 24;
/** 最初の点の距離 [km]（地図の 1 画素 約 4.7 km の 2/3） */
export const SHADOW_D0_KM = 3;
/** 最後の点の距離 [km]。高さ 10 km の山が地平線の上に出るのは √(2RH) ≈ 186 km まで */
export const SHADOW_DMAX_KM = 240;
/** 点の間隔の比（等比） */
export const SHADOW_RATIO = (SHADOW_DMAX_KM / SHADOW_D0_KM) ** (1 / (SHADOW_STEPS - 1));

/** 調べる距離の列 [km]。scale は遠くを見るときの縮尺（地図の細かい段を使うとき 2^lod） */
export function shadowDistances(scale = 1): number[] {
  const d: number[] = [];
  for (let i = 0; i < SHADOW_STEPS; i++) d.push(SHADOW_D0_KM * scale * SHADOW_RATIO ** i);
  return d;
}

/** 地平線の仰角の正接：heightAt(d) は太陽の方向へ距離 d [km] の標高 [km]、h0 はその点の標高 [km] */
export function horizonTan(heightAt: (dKm: number) => number, h0: number, scale = 1): number {
  let m = -Infinity;
  for (const d of shadowDistances(scale)) m = Math.max(m, (heightAt(d) - h0 - (d * d) / (2 * MOON_RADIUS_KM)) / d);
  return m;
}

/** 太陽の見えている割合（0..1）：太陽の中心の高さ elev [rad]、地平線の仰角の正接 m、太陽の角半径 sunRadius [rad]。線形のぼかし */
export function sunVisibility(elev: number, m: number, sunRadius: number): number {
  const v = (elev - Math.atan(m)) / (2 * sunRadius) + 0.5;
  return Math.min(1, Math.max(0, v));
}
