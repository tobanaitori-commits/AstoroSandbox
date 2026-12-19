/**
 * 大陸の西岸沖の層積雲（ADR 0107）。three.js 非依存。
 *
 * 亜熱帯の海の東側（大陸の西岸沖）では、冷たい湧昇流の上に沈降する乾いた空気がかぶさる。
 * そのため低い所に強い逆転層ができ、その下に層積雲が広く張る（雲量は季節平均で 60〜80%）。
 * 主な 5 つの海域を、観測の気候値（Klein & Hartmann 1993, J. Climate 6, 1587 の図と表）の形に合わせて、
 * 緯度・経度のガウスで置く。中心・広がりは丸めた目安 [APPROXIMATION]。季節の変化は入れない。
 *
 * 座標は地球の体固定の向き q（rockyShaders の q = rotY(n, −spin)）で、経度 = atan2(q.x, q.z)、
 * 緯度 = asin(q.y)（earthTexture の earthUv と同じ向き）。地球の画像があるときだけ使う。
 */
export interface ScDeck {
  /** 海域の名前（説明のため） */
  name: string;
  latDeg: number;
  lonDeg: number;
  /** 緯度・経度のガウスの幅 [deg] */
  latW: number;
  lonW: number;
  /** 濃さ（0〜1） */
  strength: number;
}

export const SC_DECKS: readonly ScDeck[] = [
  { name: 'Peru-Chile', latDeg: -18, lonDeg: -86, latW: 10, lonW: 14, strength: 1.0 },
  { name: 'California', latDeg: 27, lonDeg: -128, latW: 7, lonW: 12, strength: 0.9 },
  { name: 'Namibia-Angola', latDeg: -17, lonDeg: 2, latW: 9, lonW: 11, strength: 1.0 },
  { name: 'Canary', latDeg: 24, lonDeg: -24, latW: 6, lonW: 8, strength: 0.6 },
  { name: 'West Australia', latDeg: -28, lonDeg: 104, latW: 6, lonW: 8, strength: 0.55 },
];

/** 層積雲の海域の濃さ（0〜1）：海域ごとのガウスの最大 */
export function stratocumulusDeck(latDeg: number, lonDeg: number): number {
  let v = 0;
  for (const d of SC_DECKS) {
    const dl = ((((lonDeg - d.lonDeg + 180) % 360) + 360) % 360) - 180;
    const g = d.strength * Math.exp(-((dl / d.lonW) ** 2) - (((latDeg - d.latDeg) / d.latW) ** 2));
    if (g > v) v = g;
  }
  return v;
}

const f = (x: number) => x.toFixed(1);

/** GLSL：上と同じ式（q は体固定の単位ベクトル） */
export const GLSL_STRATOCUMULUS = /* glsl */ `
float scDeck(vec3 q) {
  float lat = degrees(asin(clamp(q.y, -1.0, 1.0)));
  float lon = degrees(atan(q.x, q.z));
  float v = 0.0;
  vec3 dk[${SC_DECKS.length}];
  vec3 dw[${SC_DECKS.length}];
${SC_DECKS.map((d, i) => `  dk[${i}] = vec3(${f(d.latDeg)}, ${f(d.lonDeg)}, ${d.strength.toFixed(2)}); dw[${i}] = vec3(${f(d.latW)}, ${f(d.lonW)}, 0.0);`).join('\n')}
  for (int i = 0; i < ${SC_DECKS.length}; i++) {
    float dl = mod(lon - dk[i].y + 180.0, 360.0) - 180.0;
    float a = dl / dw[i].y;
    float b = (lat - dk[i].x) / dw[i].x;
    v = max(v, dk[i].z * exp(-a * a - b * b));
  }
  return v;
}
`;
