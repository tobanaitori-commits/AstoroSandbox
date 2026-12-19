/**
 * 大きさの物差し（ADR 0108）：天体や模様（黒点・大赤斑・プロミネンス）の横に、知っている物（地球・月・富士山など）を
 * 同じ距離に置いたときの大きさで並べて描く。three.js 非依存の計算だけ（描くのは skyOverlay、組み立ては sandbox）。
 *
 * 単位：長さは km。画面の値は px。向きは右手系の単位ベクトル。
 * 出典：
 *   - 半径：地球 6,371 km（IUGG 平均半径）、月 1,737.4 km、木星 69,911 km（平均半径）、太陽 695,700 km（IAU 2015 B3 の公称値）
 *   - 1 au = 149,597,870.7 km（IAU 2012 B2）
 *   - 東京スカイツリー 634 m、富士山 3,776 m（国土地理院）、富士山の裾の広がり 約 35 km（東西）
 *   - 東京 23 区の面積 627.5 km²（国土地理院 全国都道府県市区町村別面積調）→ 同じ面積の円の直径 28.3 km
 *   - 東京〜大阪の直線距離 約 400 km、日本列島（北海道の北端〜沖縄の南西の端）約 3,000 km
 *   - 大赤斑：木星の地図（Cassini PIA07782、2000 年 12 月）の中の位置と大きさを画像から読んだもの（東西 約 22,000 km）。
 *     いまの大赤斑はもっと小さい（2020 年代で東西 約 14,000 km）。地図の経度は自転の位相を合わせていない [ILLUSTRATIVE]
 * 並べ方そのものは図示 [ILLUSTRATIVE]：物差しは天体と同じ距離にあるとして、画面の上の大きさを小角近似で合わせる。
 */

export type RulerShape = 'sphere' | 'tower' | 'mountain' | 'bar' | 'region' | 'ring';
export type RulerRefId = 'skytree' | 'fuji' | 'tokyo' | 'tokyoOsaka' | 'japan' | 'moon' | 'earth' | 'jupiter' | 'sun' | 'earthOrbit';

export interface RulerRef {
  id: RulerRefId;
  shape: RulerShape;
  /** 比べる長さ [km]：球・区域・輪は直径、塔・山は高さ、棒は長さ */
  lengthKm: number;
  /** 塔・山の幅（裾）[km] */
  widthKm?: number;
  /** 描く色（CSS） */
  color: string;
}

const AU_KM = 149_597_870.7;

/** 物差し（小さい順） */
export const RULER_REFS: readonly RulerRef[] = [
  { id: 'skytree', shape: 'tower', lengthKm: 0.634, widthKm: 0.068, color: '#cbd5e1' },
  { id: 'fuji', shape: 'mountain', lengthKm: 3.776, widthKm: 35, color: '#64748b' },
  { id: 'tokyo', shape: 'region', lengthKm: 2 * Math.sqrt(627.5 / Math.PI), color: '#fbbf24' },
  { id: 'tokyoOsaka', shape: 'bar', lengthKm: 400, color: '#fbbf24' },
  { id: 'japan', shape: 'bar', lengthKm: 3000, color: '#f59e0b' },
  { id: 'moon', shape: 'sphere', lengthKm: 2 * 1737.4, color: '#a8a29e' },
  { id: 'earth', shape: 'sphere', lengthKm: 2 * 6371, color: '#3b82f6' },
  { id: 'jupiter', shape: 'sphere', lengthKm: 2 * 69911, color: '#d6b38a' },
  { id: 'sun', shape: 'sphere', lengthKm: 2 * 695700, color: '#fbbf24' },
  { id: 'earthOrbit', shape: 'ring', lengthKm: 2 * AU_KM, color: '#60a5fa' },
];

export const RULER_REF_IDS: readonly RulerRefId[] = RULER_REFS.map((r) => r.id);

export function refById(id: RulerRefId): RulerRef {
  return RULER_REFS.find((r) => r.id === id) ?? RULER_REFS[6];
}

/** 選ぶときの物差しの大きさ [km]：塔・山は高さ、ほかは半分（半径・半分の長さ）。天体の半径と比べる */
export function refScaleKm(r: RulerRef): number {
  return r.shape === 'tower' || r.shape === 'mountain' ? r.lengthKm : r.lengthKm / 2;
}

/**
 * 天体（または模様）の半径 [km] に合う物差し：大きさが半径の 1.5 倍までのうちいちばん大きいもの。
 * 天体そのもの（大きさが 5 % 以内の球。木星に木星を並べない。赤道半径と平均半径の差 2 % も含む）は除く。どれも大きすぎればいちばん小さいもの
 */
export function chooseRulerRef(radiusKm: number): RulerRef {
  let best: RulerRef | null = null;
  for (const r of RULER_REFS) {
    const s = refScaleKm(r);
    if (r.shape === 'sphere' && Math.abs(s / radiusKm - 1) < 0.05) continue;
    if (s <= 1.5 * radiusKm) best = r;
  }
  return best ?? RULER_REFS[0];
}

/** 比べる長さ lengthKm（直径・高さなど）が物差しの長さの何倍か */
export function rulerRatio(lengthKm: number, r: RulerRef): number {
  return lengthKm / r.lengthKm;
}

/** 物差しを描く大きさ [px]：px/km を掛けた半幅・半高 */
export function refBox(r: RulerRef, pxPerKm: number): { halfW: number; halfH: number } {
  const L = r.lengthKm * pxPerKm;
  switch (r.shape) {
    case 'tower':
    case 'mountain':
      return { halfW: ((r.widthKm ?? 0) * pxPerKm) / 2, halfH: L / 2 };
    case 'bar':
      return { halfW: L / 2, halfH: 4 };
    default:
      return { halfW: L / 2, halfH: L / 2 };
  }
}

export type RulerSide = 'left' | 'right' | 'below' | 'above' | 'over';

/**
 * 物差しの中心を、天体（画面の円 x, y, r）の横に置く：左（名前は右に出るので）→ 右 → 下 → 上 の順に、画面に収まる所。
 * どこも収まらないときは天体と同じ中心に重ねる（画面に収まるようにずらす。描く側は半透明にして天体を隠さない）
 */
export function placeBeside(
  target: { x: number; y: number; r: number },
  box: { halfW: number; halfH: number },
  view: { W: number; H: number },
  gap: number,
  margin = 8,
): { x: number; y: number; side: RulerSide } {
  const fits = (x: number, y: number) => x - box.halfW >= margin && x + box.halfW <= view.W - margin && y - box.halfH >= margin && y + box.halfH <= view.H - margin;
  const cands: [number, number, RulerSide][] = [
    [target.x - target.r - gap - box.halfW, target.y, 'left'],
    [target.x + target.r + gap + box.halfW, target.y, 'right'],
    [target.x, target.y + target.r + gap + box.halfH, 'below'],
    [target.x, target.y - target.r - gap - box.halfH, 'above'],
  ];
  for (const [x, y, side] of cands) if (fits(x, y)) return { x, y, side };
  const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  return {
    x: clamp(target.x, box.halfW + margin, view.W - box.halfW - margin),
    y: clamp(target.y, box.halfH + margin, view.H - box.halfH - margin),
    side: 'over',
  };
}

/**
 * 動かした物差しの位置（ADR 0108 追記）：天体の中心からのずれ offset を天体の画面の半径 r を単位に持ち、拡大・縮小しても同じ側に付いてくる。
 * 画面に収まるようにずらす。天体の円と重なるときは over（描く側は半透明）
 */
export function placeAtOffset(
  target: { x: number; y: number; r: number },
  offset: { u: number; v: number },
  box: { halfW: number; halfH: number },
  view: { W: number; H: number },
  margin = 8,
): { x: number; y: number; side: RulerSide | 'moved' } {
  const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  const x = clamp(target.x + offset.u * target.r, box.halfW + margin, view.W - box.halfW - margin);
  const y = clamp(target.y + offset.v * target.r, box.halfH + margin, view.H - box.halfH - margin);
  const overlap = Math.hypot(x - target.x, y - target.y) < target.r + 0.5 * Math.max(box.halfW, box.halfH);
  return { x, y, side: overlap ? 'over' : 'moved' };
}

/** 置いた位置（画面の px）→ 天体の画面の半径を単位にしたずれ */
export function offsetFromPosition(target: { x: number; y: number; r: number }, x: number, y: number): { u: number; v: number } {
  const r = Math.max(target.r, 1e-6);
  return { u: (x - target.x) / r, v: (y - target.y) / r };
}

type V3 = [number, number, number];

/**
 * 黒点（sunLayout の GLOBAL_SPOTS、自転する模様の系）→ 天体の系（自転軸 +y）の向き。
 * 太陽のシェーダー（sunShaders.ts）は q = (cr n.x − sr n.z, n.y, sr n.x + cr n.z)（cr = cos rot）で模様を引くので、その逆
 */
export function spotBodyDir(q: readonly number[], rot: number): V3 {
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  return [cr * q[0] + sr * q[2], q[1], -sr * q[0] + cr * q[2]];
}

/** 大赤斑の地図の位置（PIA07782 の画像から読んだ中心：惑星中心の経度・緯度 [deg]）と大きさ [km] */
export const GRS_MAP_LON_DEG = -49.4;
export const GRS_LAT_DEG = -19.9;
export const GRS_WIDTH_KM = 22_000;
export const GRS_HEIGHT_KM = 12_000;

/**
 * 大赤斑の中心（天体の系、自転軸 +y、赤道半径 1）。angle は地図の自転の角（closeRouting の spinRate × displayTime）、
 * oblate は極半径 / 赤道半径。木星のシェーダー（compactShaders.ts）の sa = −angle、q = (c.x cos sa + c.z sin sa, c.y, −c.x sin sa + c.z cos sa) の逆。
 * 扁平は c の y を oblate 倍して表面のおおよその点にする [APPROXIMATION]
 */
export function grsBodyDir(angle: number, oblate: number): V3 {
  const lo = (GRS_MAP_LON_DEG * Math.PI) / 180;
  const la = (GRS_LAT_DEG * Math.PI) / 180;
  const q: V3 = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  const sa = -angle;
  const c = Math.cos(sa);
  const s = Math.sin(sa);
  return [q[0] * c - q[2] * s, q[1] * oblate, q[0] * s + q[2] * c];
}

/** 長さ [km] の表示：1 km 未満は m、ほかは有効数字 3 桁（言語の桁区切り） */
export function formatRulerKm(km: number, lang: 'ja' | 'en'): string {
  const loc = lang === 'ja' ? 'ja-JP' : 'en-US';
  if (km < 1) return `${Math.round(km * 1000).toLocaleString(loc)} m`;
  return `${Number(km.toPrecision(3)).toLocaleString(loc)} km`;
}

/** 倍率の表示：100 以上は有効数字 3 桁、10 以上は整数、1 以上は小数 1 桁、1 未満は有効数字 2 桁 */
export function formatRulerRatio(x: number, lang: 'ja' | 'en'): string {
  const loc = lang === 'ja' ? 'ja-JP' : 'en-US';
  if (x >= 100) return Number(x.toPrecision(3)).toLocaleString(loc);
  if (x >= 10) return Math.round(x).toString();
  if (x >= 1) return x.toFixed(1);
  return Number(x.toPrecision(2)).toString();
}
