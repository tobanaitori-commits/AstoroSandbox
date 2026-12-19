/**
 * 天王星・海王星（氷惑星）の雲頂の色と模様の GLSL（ADR 0058）。compact-objects のガス惑星のシェーダー（外から見る）と、
 * 岩石の描画の区分 ice・gas（雲頂に立つ）で共通。p1Fbm（glslPhase1Common）を使う。
 *
 * 入力：体固定の単位ベクトル p（+y が自転の北極、経度は atan(x, z)）と mode（3 天王星・4 海王星・5 ほかの氷惑星）。
 * 出力：線形のアルベド。
 *
 * 出典・信頼度：
 *   - 色：Irwin et al. (2024, MNRAS 527, 11521) の「見た目の色」：天王星はわずかに緑がかった淡い水色、
 *     海王星はそれより少しだけ青い（ボイジャーの強調した濃い青ではない）。幾何アルベド 0.51・0.44 に合う明るさ [APPROXIMATION]
 *   - 天王星：縞はごく淡い。2010 年代以降の北極の明るいフード（ハッブル・JWST）[APPROXIMATION]
 *   - 海王星：中緯度の白いメタンの巻雲の筋、南緯 50〜65° の暗い帯、ボイジャー 2 の大暗斑（1989 年、南緯 22°）と伴う白い雲。
 *     大暗斑は 1994 年には消えていて、暗斑は数年ごとに現れては消える（位置・大きさは [ILLUSTRATIVE]）
 */
export const GLSL_ICE_GIANT = /* glsl */ `
vec3 iceGiantAlbedo(vec3 p, float mode) {
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float lon = atan(p.x, p.z + 1e-7);
  float turb = p1Fbm(vec3(p.x * 3.0, p.y * 12.0, p.z * 3.0) + 1.3, 4) - 0.5;
  float y = lat + 0.03 * turb;
  if (mode < 3.5) {
    // 天王星：淡い水色、ごく淡い縞、北極の明るいフード、まれな明るい雲
    vec3 c = vec3(0.43, 0.68, 0.73) * (1.0 + 0.025 * sin(y * 14.0) + 0.03 * turb);
    c = mix(c, vec3(0.58, 0.8, 0.83), 0.7 * smoothstep(0.8, 1.05, lat));
    float cl = smoothstep(0.78, 0.84, p1Fbm(vec3(p.x * 6.0, p.y * 22.0, p.z * 6.0) + 3.1, 4));
    return mix(c, vec3(0.75, 0.88, 0.9), 0.5 * cl * smoothstep(0.2, 0.6, abs(lat)));
  }
  // 海王星（4）とほかの氷惑星（5）
  vec3 c = vec3(0.3, 0.5, 0.76) * (1.0 + 0.05 * sin(y * 10.0) + 0.05 * turb);
  c *= 1.0 - 0.12 * exp(-pow((lat + 1.0) / 0.12, 2.0));
  float st = p1Fbm(vec3(p.x * 2.0, p.y * 30.0, p.z * 2.0) + 7.3, 4);
  float streak = smoothstep(0.66, 0.74, st) * smoothstep(0.25, 0.45, abs(lat)) * (1.0 - smoothstep(0.85, 1.0, abs(lat)));
  if (mode < 4.5) {
    float dl = mod(lon - 1.2 + 3.14159265, 6.2831853) - 3.14159265;
    vec2 q = vec2(dl * cos(0.38) / 0.13, (lat + 0.38) / 0.07);
    float d2 = dot(q, q);
    c *= 1.0 - 0.35 * exp(-d2 * d2 * 1.2);
    streak = max(streak, exp(-pow(length(q - vec2(0.3, -1.4)) / 0.6, 2.0)));
  }
  return mix(c, vec3(0.85, 0.9, 0.95), 0.75 * streak);
}
`;
