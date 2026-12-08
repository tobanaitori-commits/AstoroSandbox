/**
 * レイトレーサーとラスタ描画で共有する GLSL（GLSL ES 3.00）。
 * 定数名は three.js の <common> と衝突しないよう AS_ 接頭辞を付ける。
 */

export const GLSL_CONSTANTS = /* glsl */ `
const float AS_PI = 3.14159265358979;
const float AS_TWO_PI = 6.28318530717959;
`;

/**
 * 対数深度：three.js logdepthbuf_fragment と同一式（src/core/floatingOrigin.ts logarithmicDepth と一致）
 *   depth = log2(1 + w) * logDepthBufFC * 0.5,  logDepthBufFC = 2 / log2(far + 1)
 *   w: ビュー空間の奥行き（−z_view）。単位は実験の基準単位。
 */
export const GLSL_LOG_DEPTH = /* glsl */ `
float asLogDepth(float viewDepth, float far) {
  float w = max(viewDepth, 0.0);
  return clamp(log2(1.0 + w) / log2(far + 1.0), 0.0, 1.0);
}
`;

/** 惑星の見た目（演出 [APPROXIMATION]）：縞模様＋固定方向光源のランバート＋大気リム */
export const GLSL_PLANET_SHADING = /* glsl */ `
float asHash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 asPlanetColor(vec3 nWorld, vec3 local, vec3 sunDir, vec3 viewDir) {
  float lat = local.y;
  float band = sin(lat * 14.0 + sin(atan(local.z, local.x) * 3.0 + lat * 5.0) * 0.6);
  vec3 base = mix(vec3(0.55, 0.42, 0.30), vec3(0.85, 0.72, 0.55), 0.5 + 0.5 * band);
  base = mix(base, vec3(0.35, 0.45, 0.65), smoothstep(0.75, 0.95, abs(lat)));
  float lambert = max(dot(nWorld, sunDir), 0.0);
  float rim = pow(1.0 - max(dot(nWorld, -viewDir), 0.0), 3.0);
  return base * (0.04 + 1.1 * lambert) + vec3(0.25, 0.45, 0.9) * rim * 0.35;
}
`;

/** 背景：手続き的な星（実在の星表ではない [APPROXIMATION]）＋天球座標グリッド */
export const GLSL_SKY = /* glsl */ `
float asHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 asStarfield(vec3 d, float pixelAngle) {
  vec3 col = vec3(0.0);
  for (int l = 0; l < 3; l++) {
    float scale = 70.0 * pow(2.3, float(l));
    vec3 p = d * scale;
    vec3 cell = floor(p);
    float h = asHash13(cell + float(l) * 19.17);
    if (h > 0.86) {
      vec3 sp = vec3(asHash13(cell + 1.37), asHash13(cell + 2.71), asHash13(cell + 5.13));
      vec3 f = p - cell;
      float dist = length(f - sp) / scale; // ≒ 角距離 [rad]
      float rad = max(pixelAngle * 0.9, 1e-5);
      float bright = pow((h - 0.86) / 0.14, 3.0) * 2.2 / (1.0 + float(l));
      float temp = asHash13(cell + 9.1);
      vec3 tint = mix(vec3(1.0, 0.72, 0.5), vec3(0.65, 0.8, 1.0), temp);
      col += tint * bright * exp(-(dist * dist) / (rad * rad));
    }
  }
  // 淡い銀河面の帯（演出）
  col += vec3(0.05, 0.045, 0.06) * exp(-d.y * d.y * 18.0);
  return col;
}
vec3 asGrid(vec3 d, float pixelAngle) {
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float lon = atan(d.z, d.x);
  float stepA = AS_PI / 12.0; // 15°
  float dLat = abs(fract(lat / stepA + 0.5) - 0.5) * stepA;
  float dLon = abs(fract(lon / stepA + 0.5) - 0.5) * stepA * cos(lat);
  float w = pixelAngle * 1.2;
  float line = max(1.0 - smoothstep(0.0, w, dLat), 1.0 - smoothstep(0.0, w, dLon));
  float equator = 1.0 - smoothstep(0.0, w * 1.5, abs(lat));
  return vec3(0.15, 0.45, 0.55) * line * 0.35 + vec3(0.6, 0.3, 0.1) * equator * 0.5;
}
`;

/**
 * Mode C：レンズ写像 LUT（src/physics/lensMap.ts と同一アルゴリズム）。
 * テクスチャ：R32F, 幅 = ψ サンプル数, 高さ = s サンプル数（α = π s²）。
 * float テクスチャの線形補間拡張に依存しないよう texelFetch で手動バイリニア補間する。
 */
export const GLSL_LENS_LUT = /* glsl */ `
uniform highp sampler2D uLensLut;
uniform vec2 uLutSize;
uniform float uLensEnabled;
float asLensSampleU(float s, float psi) {
  float x = clamp(psi / AS_PI, 0.0, 1.0) * (uLutSize.x - 1.0);
  float y = clamp(s, 0.0, 1.0) * (uLutSize.y - 1.0);
  int x0 = min(int(floor(x)), int(uLutSize.x) - 2);
  int y0 = min(int(floor(y)), int(uLutSize.y) - 2);
  float fx = x - float(x0);
  float fy = y - float(y0);
  float a = mix(texelFetch(uLensLut, ivec2(x0, y0), 0).r, texelFetch(uLensLut, ivec2(x0 + 1, y0), 0).r, fx);
  float b = mix(texelFetch(uLensLut, ivec2(x0, y0 + 1), 0).r, texelFetch(uLensLut, ivec2(x0 + 1, y0 + 1), 0).r, fx);
  return mix(a, b, fy);
}
// P: 頂点のカメラ相対位置, B: BH 中心のカメラ相対位置（単位 R_s）。
// 主像の方向へ頂点を移す（距離 |P| は保持）。二次像は生成しない。
vec3 asLensDisplace(vec3 P, vec3 B) {
  if (uLensEnabled < 0.5) return P;
  float ro = length(B);
  vec3 n = B / ro;
  vec3 Q = P - B;
  float rs = length(Q);
  if (rs <= 1.0 || ro <= 1.0) return P;
  float psi = acos(clamp(dot(-n, Q / rs), -1.0, 1.0));
  vec3 t = P - dot(P, n) * n;
  float tl = length(t);
  if (tl < 1e-7 * length(P)) {
    t = abs(n.y) < 0.9 ? normalize(cross(n, vec3(0.0, 1.0, 0.0))) : normalize(cross(n, vec3(1.0, 0.0, 0.0)));
  } else {
    t /= tl;
  }
  float target = 1.0 / rs;
  float lo = 0.0;
  float hi = 1.0;
  for (int k = 0; k < 24; k++) {
    float mid = 0.5 * (lo + hi);
    if (asLensSampleU(mid, psi) > target) lo = mid; else hi = mid;
  }
  float s = 0.5 * (lo + hi);
  float alpha = AS_PI * s * s;
  return (cos(alpha) * n + sin(alpha) * t) * length(P);
}
`;
