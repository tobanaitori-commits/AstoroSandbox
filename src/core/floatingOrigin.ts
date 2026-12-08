/**
 * Floating origin（カメラ相対座標）と対数深度のヘルパー。
 *
 * 方針（SPEC §7）:
 *   - 物理・ワールド座標は CPU 上で float64（JS number）として保持する。
 *   - GPU には「ワールド座標 − カメラ座標」を float64 で計算してから 1 回だけ float32 に丸めた値を渡す。
 *     これにより、誤差はカメラからの距離に比例（相対誤差 ~6e-8）し、カメラ近傍は常に高精度になる。
 *   - 単位は呼び出し側の実験の基準単位に従う（Mode Scale では km、BH 実験では R_s）。
 *
 * 物理定数の出典:
 *   - 天文単位 1 au = 149,597,870,700 m（IAU 2012 Resolution B2, 定義値）
 *   - 公称太陽半径 R☉ = 695,700 km（IAU 2015 Resolution B3, nominal solar radius）
 *   - 中性子星半径 12 km：代表値（NICER による PSR J0030+0451 等の推定 ~12–13 km）。[APPROXIMATION]
 *   - 赤色超巨星半径 1000 R☉：代表値（ベテルギウス等の推定は ~700–1000 R☉ 程度）。[APPROXIMATION]
 */

export type Float64Vec3 = [number, number, number];

export const AU_KM = 149_597_870.7;
export const SOLAR_RADIUS_KM = 695_700;
export const NEUTRON_STAR_RADIUS_KM = 12;
export const RED_SUPERGIANT_RADIUS_KM = 1000 * SOLAR_RADIUS_KM;

export const vec3 = (x: number, y: number, z: number): Float64Vec3 => [x, y, z];
export const vec3Add = (a: Float64Vec3, b: Float64Vec3): Float64Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vec3Sub = (a: Float64Vec3, b: Float64Vec3): Float64Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vec3Scale = (a: Float64Vec3, s: number): Float64Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const vec3Dot = (a: Float64Vec3, b: Float64Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vec3Cross = (a: Float64Vec3, b: Float64Vec3): Float64Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const vec3Length = (a: Float64Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const vec3Distance = (a: Float64Vec3, b: Float64Vec3): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export function vec3Normalize(a: Float64Vec3): Float64Vec3 {
  const l = vec3Length(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/**
 * ワールド座標（float64）→ カメラ相対座標（float32）。
 * 差を float64 で取ってから丸めるのが要点（先に丸めると大座標で桁落ちする）。
 */
export function worldToCameraRelative(
  worldPos: Float64Vec3,
  cameraPos: Float64Vec3,
  out: Float32Array = new Float32Array(3),
): Float32Array {
  out[0] = worldPos[0] - cameraPos[0];
  out[1] = worldPos[1] - cameraPos[1];
  out[2] = worldPos[2] - cameraPos[2];
  return out;
}

/** float32 の ulp（最下位桁の大きさ）。カメラ相対距離 d における量子化幅の目安。 */
export function float32Ulp(x: number): number {
  const a = Math.abs(Math.fround(x));
  if (a === 0) return 2 ** -149;
  const e = Math.floor(Math.log2(a));
  return 2 ** (e - 23);
}

/**
 * three.js の対数深度バッファ係数（WebGLRenderer: logDepthBufFC = 2 / log2(far + 1)）。
 * three.js r175 src/renderers/WebGLRenderer.js / shaders/ShaderChunk/logdepthbuf_fragment.glsl.js 準拠。
 */
export function logDepthBufFC(far: number): number {
  return 2 / Math.log2(far + 1);
}

/**
 * 対数深度 [0, 1]。three.js の gl_FragDepth = log2(vFragDepth) * logDepthBufFC * 0.5,
 * vFragDepth = 1 + w（w = クリップ座標 w = ビュー空間の奥行き −z_view）と同一式。
 * レイトレーサーの gl_FragDepth 出力もこの式を使い、ラスタ描画と深度を整合させる。
 */
export function logarithmicDepth(viewDepth: number, far: number): number {
  if (Number.isNaN(viewDepth)) return 1;
  const w = Math.max(viewDepth, 0);
  const d = Math.log2(1 + w) * logDepthBufFC(far) * 0.5;
  return Math.min(d, 1);
}
