/**
 * 実在の星表と深宇宙天体（ADR 0028）。three.js に依存しない部分（符号化・座標系・索引・表示の明るさ）。
 *
 * 出典：
 *   - 星：HYG データベース v4.1（astronexus、CC BY-SA 4.0。ヒッパルコス・イェール輝星星表・グリーゼ星表の統合）。
 *     位置は元期・分点 J2000.0、等級は V、色指数は B−V。
 *   - 深宇宙天体：HYG の dso.csv（CC BY-SA 2.5。NGC/IC の改訂版 HCNGC・メシエ・コールドウェルなど）。大きさは長径・短径 [′]。
 *   - 色指数 → 有効温度：Ballesteros (2012), EPL 97, 34008 の式（黒体の近似、誤差は数 % ）[APPROXIMATION]。
 *   - 赤道座標 → 銀河座標：ESA (1997) Hipparcos Catalogue Vol. 1 §1.5.3 の行列（J2000）[ESTABLISHED]。
 *   - 黄道傾斜角 ε₀ = 23°26′21.406″（IAU 2006、J2000）[ESTABLISHED]。
 *
 * 座標系：
 *   - 赤道座標 J2000：x → 春分点、z → 天の北極、右手系。
 *   - sandbox の座標系：黄道 J2000 で x → 春分点、y → 黄道の北極、z = x × y（sandbox は y が上なので黄道面が xz 面）。
 *   - ほかの実験の座標系：今の天の川の向き（銀河座標への行列 G、演出で選んだもの）から E = Mᵀ G で赤道座標へ。
 *     天の川の位置は今のまま、星と深宇宙天体はその天の川に対して実際の位置に来る。
 *
 * 表示の明るさ [ILLUSTRATIVE の圧縮]：
 *   - 点の星：ピークの明るさ P₀ · 10^(−0.4 γ m)（γ = 0.6）。実際の 10^(−0.4 m) のままでは 6 等星が表示で見えないので、
 *     プラネタリウムのソフトと同じく等級の差を圧縮する。明るさの順序は保つ。
 *   - 広がった天体：平均の面輝度 μ = m + 2.5 log₁₀(面積 [″²]) から、表示 = 0.08 · 10^(−0.4 (μ − 21.5))（圧縮しない）。
 *     0.08 は手続きの天の川の明るさに合わせた値。
 */

export type Vec3 = readonly [number, number, number] | readonly number[];

export interface CatalogStar {
  /** 赤道座標 J2000 の単位ベクトル */
  dir: readonly number[];
  /** 実視等級 V */
  mag: number;
  /** 色指数 B−V */
  bv: number;
}

export type DsoKind = 'galaxy' | 'globular' | 'planetary' | 'emission' | 'reflection' | 'snr';

export interface CatalogDso {
  /** 赤経・赤緯 [deg]（J2000） */
  ra: number;
  dec: number;
  kind: DsoKind;
  /** 実視等級（不明なら表示の目安の等級） */
  mag: number;
  /** 長径・短径 [′] */
  maj: number;
  min: number;
  /** 位置角 [deg]（北から東へ） */
  pa: number;
  name: string;
}

/** 毎フレーム描く明るい星の限界等級（これより暗い星は余白を詰めてセルへ） */
export const BRIGHT_STAR_MAG = 6.5;
/** セルの索引の 1 面あたりの分割数と、隣のセルへ重複して入れる余白（セルの幅の割合） */
export const STAR_CELL_GRID = 64;
export const STAR_CELL_MARGIN = 0.35;
/** 点の星の表示：P₀ と等級の圧縮 γ */
export const STAR_P0 = 8;
export const STAR_MAG_GAMMA = 0.6;
/** 広がった天体の表示：基準の面輝度 [mag/″²] とそのときの表示の値 */
export const SB_REF_MU = 21.5;
export const SB_REF_DISPLAY = 0.08;

/** 黄道傾斜角 J2000 [rad]（IAU 2006） */
export const OBLIQUITY_J2000 = (23 + 26 / 60 + 21.406 / 3600) * (Math.PI / 180);

/** 赤道座標 J2000 → 銀河座標（行優先 3×3。ESA 1997） */
export const GALACTIC_FROM_EQUATORIAL: readonly number[] = [
  -0.0548755604162154, -0.8734370902348850, -0.4838350155487132,
  0.4941094278755837, -0.4448296299600112, 0.7469822444972189,
  -0.8676661490190047, -0.1980763734312015, 0.4559837761750669,
];

export function mat3MulVec(m: readonly number[], v: readonly number[]): [number, number, number] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function mat3Mul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out;
}

export function mat3Transpose(m: readonly number[]): number[] {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function raDecToVec(ra: number, dec: number): [number, number, number] {
  const c = Math.cos(dec);
  return [c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec)];
}

/** 実験の座標系 → 赤道座標（G は実験の座標系 → 銀河座標。E = Mᵀ G） */
export function equatorialFromSkyFrame(galacticFromFrame: readonly number[]): number[] {
  return mat3Mul(mat3Transpose(GALACTIC_FROM_EQUATORIAL), galacticFromFrame);
}

/** sandbox の座標系（黄道 J2000、y が黄道の北極）→ 赤道座標 */
export function equatorialFromSandbox(): number[] {
  const c = Math.cos(OBLIQUITY_J2000);
  const s = Math.sin(OBLIQUITY_J2000);
  // sandbox (x, y, z) → 黄道 (X, Y, Z) = (x, −z, y) → 赤道 = Rx(−ε)：(X, cY − sZ, sY + cZ)
  // 列 = sandbox の基底：x → (1, 0, 0)、y → (0, −s, c)、z → (0, −c, −s)
  return [1, 0, 0, 0, -s, -c, 0, c, -s];
}

/** sandbox の座標系 → 銀河座標（天の川を実際の向きに） */
export function galacticFromSandbox(): number[] {
  return mat3Mul(GALACTIC_FROM_EQUATORIAL, equatorialFromSandbox());
}

/** 色指数 B−V → 有効温度 [K]（Ballesteros 2012） */
export function bvToTeff(bv: number): number {
  const b = Math.max(-0.4, Math.min(2.5, bv));
  return 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
}

/** 点の星の表示のピークの明るさ（画素の角幅で正規化、TAA の前の値） */
export function starDisplayPeak(mag: number): number {
  return STAR_P0 * 10 ** (-0.4 * STAR_MAG_GAMMA * mag);
}

/** 広がった天体の平均の面輝度（表示の値）。maj・min は長径・短径 [′] */
export function dsoMeanSurfaceDisplay(mag: number, maj: number, min: number): number {
  const areaArcsec2 = (Math.PI / 4) * maj * min * 3600;
  const mu = mag + 2.5 * Math.log10(Math.max(areaArcsec2, 1));
  return SB_REF_DISPLAY * 10 ** (-0.4 * (mu - SB_REF_MU));
}

// ── 2 進の符号化 ───────────────────────────────────────────
// 頭 16 バイト：'ASK1'、版 1、件数、予約。1 件 10 バイト：int16 の x・y・z（× 32767）、等級 × 100、B−V × 1000（リトルエンディアン）
const MAGIC = 0x314b5341; // 'ASK1'

export function encodeStarCatalog(stars: readonly CatalogStar[]): ArrayBuffer {
  const buf = new ArrayBuffer(16 + stars.length * 10);
  const v = new DataView(buf);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, 1, true);
  v.setUint32(8, stars.length, true);
  let o = 16;
  for (const s of stars) {
    for (let i = 0; i < 3; i++) v.setInt16(o + i * 2, Math.round(s.dir[i] * 32767), true);
    v.setInt16(o + 6, Math.round(Math.max(-3, Math.min(30, s.mag)) * 100), true);
    v.setInt16(o + 8, Math.round(Math.max(-1, Math.min(32, s.bv)) * 1000), true);
    o += 10;
  }
  return buf;
}

export function decodeStarCatalog(buf: ArrayBuffer): CatalogStar[] {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== MAGIC) throw new Error('not a star catalog');
  const n = v.getUint32(8, true);
  const out: CatalogStar[] = new Array(n);
  let o = 16;
  for (let k = 0; k < n; k++) {
    const x = v.getInt16(o, true) / 32767;
    const y = v.getInt16(o + 2, true) / 32767;
    const z = v.getInt16(o + 4, true) / 32767;
    const r = Math.hypot(x, y, z) || 1;
    out[k] = { dir: [x / r, y / r, z / r], mag: v.getInt16(o + 6, true) / 100, bv: v.getInt16(o + 8, true) / 1000 };
    o += 10;
  }
  return out;
}

// ── セルの索引 ───────────────────────────────────────────
/** 立方体の面とセル（GLSL の p1StarCell と同じ割り当て） */
export function cubeFaceCell(d: readonly number[], n: number): number {
  const ax = Math.abs(d[0]);
  const ay = Math.abs(d[1]);
  const az = Math.abs(d[2]);
  let f: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    f = d[0] > 0 ? 0 : 1;
    u = d[2] / ax;
    v = d[1] / ax;
  } else if (ay >= az) {
    f = d[1] > 0 ? 2 : 3;
    u = d[0] / ay;
    v = d[2] / ay;
  } else {
    f = d[2] > 0 ? 4 : 5;
    u = d[0] / az;
    v = d[1] / az;
  }
  const i = Math.min(n - 1, Math.max(0, Math.floor(((u + 1) / 2) * n)));
  const j = Math.min(n - 1, Math.max(0, Math.floor(((v + 1) / 2) * n)));
  return f * n * n + j * n + i;
}

export interface StarCells {
  /** セルごとの (先頭, 件数)。長さ 6N² × 2 */
  cells: Float32Array;
  /** 項目ごとの (x, y, z, 温度と等級を詰めた値)。長さ entries × 4 */
  data: Float32Array;
  entries: number;
}

/** 温度 [K] と等級を 1 つの float へ：floor(T) + (m + 2) / 20（等級の分解能は約 0.07） */
export function packTempMag(teff: number, mag: number): number {
  return Math.floor(teff) + Math.min(0.999, Math.max(0, (mag + 2) / 20));
}

/** 星をセルへ。余白（セルの幅 × margin）の内側に入る隣のセルにも重複して入れる */
export function buildStarCells(stars: readonly CatalogStar[], n: number, margin: number, marginOf?: (s: CatalogStar) => number): StarCells {
  const lists: number[][] = Array.from({ length: 6 * n * n }, () => []);
  const cellAngle = Math.PI / 2 / n;
  stars.forEach((s, k) => {
    const off = (marginOf ? marginOf(s) : margin) * cellAngle;
    const d = s.dir;
    // 接平面の 2 つの向き
    const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const e1 = normalize(cross(a, d));
    const e2 = cross(d, e1);
    const seen = new Set<number>();
    for (const du of [-1, 0, 1])
      for (const dv of [-1, 0, 1]) {
        const p = normalize([d[0] + off * (du * e1[0] + dv * e2[0]), d[1] + off * (du * e1[1] + dv * e2[1]), d[2] + off * (du * e1[2] + dv * e2[2])]);
        const c = cubeFaceCell(p, n);
        if (!seen.has(c)) {
          seen.add(c);
          lists[c].push(k);
        }
      }
  });
  let entries = 0;
  for (const l of lists) entries += l.length;
  const cells = new Float32Array(6 * n * n * 2);
  const data = new Float32Array(Math.max(entries, 1) * 4);
  let o = 0;
  lists.forEach((l, c) => {
    cells[c * 2] = o;
    cells[c * 2 + 1] = l.length;
    for (const k of l) {
      const s = stars[k];
      data[o * 4] = s.dir[0];
      data[o * 4 + 1] = s.dir[1];
      data[o * 4 + 2] = s.dir[2];
      data[o * 4 + 3] = packTempMag(bvToTeff(s.bv), s.mag);
      o++;
    }
  });
  return { cells, data, entries };
}

function cross(a: readonly number[], b: readonly number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: readonly number[]): number[] {
  const r = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / r, v[1] / r, v[2] / r];
}

/**
 * 天の川の画像（eso0932a）の座標の向きの補正（行優先 3×3）：本当の銀河座標の単位ベクトル → 画像の銀河座標（ADR 0074）。
 * 画像の座標は本当の銀河座標から 3.78° 回っていて、M31・カリフォルニア星雲などが写真（正しい位置）から 3〜4° ずれて 2 つに見えた。
 * * 星のある元の画像を星表（V < 6.5）と 10° ごとの区画で照らし合わせ、ずれの測れた 377 区画（外れを除いて 312）に剛体の回転を当てはめた
 * （残りのずれの中央値 0.12°・90% 0.21°、scripts/registerMilkyWay.py）
 */
export const MW_IMAGE_ROTATION: readonly number[] = [0.9979856, 0.0561465, -0.0295333, -0.0556086, 0.9982769, 0.0187304, 0.0305340, -0.0170504, 0.9993883];

/**
 * 天の川の画像（銀河座標の正距円筒図法、中央が銀河中心、銀経は左へ増える）のテクスチャ座標（v は下が 0、three の flipY の向き）。
 * l・b はラジアン（画像の座標。本当の銀河座標からは MW_IMAGE_ROTATION で回す）。シェーダーの p1MwImageUv と同じ式。
 */
export function milkyWayImageUv(l: number, b: number): [number, number] {
  const u = 0.5 - l / (2 * Math.PI);
  return [u - Math.floor(u), 0.5 + b / Math.PI];
}

/**
 * 深宇宙天体の画像のタイル（アトラスの 1 区画）：天体の中心 c を接点にした心射図法（TAN）で、北が上・東が左の正方形。
 * 半分の幅は tanHalf（= tan(半分の角度)）。scripts/buildDsoAtlas.py が同じ規約で画像を投影し直す。
 */
export interface DsoTileBasis {
  c: [number, number, number];
  east: [number, number, number];
  north: [number, number, number];
}

export function dsoTileBasis(raDeg: number, decDeg: number): DsoTileBasis {
  const ra = (raDeg * Math.PI) / 180;
  const dec = (decDeg * Math.PI) / 180;
  const c = raDecToVec(ra, dec);
  const east: [number, number, number] = [-Math.sin(ra), Math.cos(ra), 0];
  const north: [number, number, number] = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  return { c, east, north };
}

/** 赤道座標の向き d がタイルのどこに来るか（u は右が 1、v は上が 1）。後ろ側・外側なら null。シェーダーの p1DsoPatches と同じ式 */
export function dsoTileUv(d: readonly number[], b: DsoTileBasis, tanHalf: number): [number, number] | null {
  const z = d[0] * b.c[0] + d[1] * b.c[1] + d[2] * b.c[2];
  if (z <= 0) return null;
  const xi = (d[0] * b.east[0] + d[1] * b.east[1] + d[2] * b.east[2]) / z;
  const eta = (d[0] * b.north[0] + d[1] * b.north[1] + d[2] * b.north[2]) / z;
  const u = 0.5 - xi / (2 * tanHalf);
  const v = 0.5 + eta / (2 * tanHalf);
  return u < 0 || u > 1 || v < 0 || v > 1 ? null : [u, v];
}

/** 深宇宙天体の画像のアトラスの目録（public/data/dso-atlas.json、scripts/buildDsoAtlas.py） */
export interface DsoAtlasPatch {
  eso: string;
  name: string;
  credit: string;
  ra: number;
  dec: number;
  tanHalf: number;
  /** 区画の番号（scripts/buildDsoAtlas.py の SOURCES の順） */
  tile: number;
  /** アトラスの中の区画の範囲（uv、v は上が 1）：[u0, v0, du, dv] と画素数 */
  rect: [number, number, number, number];
  px: number;
  /** 'keep' は星を残した球状星団（星表の明るい星の所だけ埋めた） */
  stars?: 'remove' | 'keep';
  hide: string[];
  /** 縁の輪（内接円の半径の 0.5〜0.95）の輝度 L / max の 80 百分位。シェーダーが中心から縁へ滑らかに引く（ADR 0072） */
  edge?: number;
  /** 白黒の写真に掛ける色（線形の RGB、輝度で割って使う。ばら星雲の Hα など、ADR 0072） */
  tint?: [number, number, number];
  /** 明るさを合わせる星表の天体と、その円の中の画像の平均（L / max） */
  object: { name: string; mag: number; maj: number; min: number; meanInObject: number } | null;
}

/** 星表の等級が仮の値（HYG の散光星雲の 10 など）とみなす下限 */
const PLACEHOLDER_MAG = 9.95;
/** 拡大して見るときの見やすさ：面輝度に合わせた明るさをさらに 3 倍（[ILLUSTRATIVE]。M33 などの淡い銀河が見えなかった） */
export const DSO_PATCH_VISIBILITY = 3;
/** 星表で合わせられないときの係数・係数の範囲（[ILLUSTRATIVE]） */
export const DSO_PATCH_GAIN_DEFAULT = 1.0;
const DSO_PATCH_GAIN_RANGE = [0.25, 4] as const;

/**
 * 画像（L / max）→ 表示の単位の係数：天体の円の中の平均が、星表の平均の面輝度（dsoMeanSurfaceDisplay）になるように。
 * 画像は見栄えのために強調されているので、合わせるのは平均だけ（模様の濃淡は画像のまま、[ILLUSTRATIVE]）。
 */
export function dsoPatchGain(p: Pick<DsoAtlasPatch, 'object'>): number {
  const o = p.object;
  if (!o || o.mag >= PLACEHOLDER_MAG || !(o.meanInObject > 0)) return DSO_PATCH_GAIN_DEFAULT;
  const g = dsoMeanSurfaceDisplay(o.mag, o.maj, o.min) / o.meanInObject;
  return Math.min(DSO_PATCH_GAIN_RANGE[1], Math.max(DSO_PATCH_GAIN_RANGE[0], g));
}

/**
 * 空の向き → 深宇宙天体の画像の区画の索引（ADR 0028 追記 4）。区画が 100 近くになり、画素ごとに全部を調べると重いので、
 * 赤経・赤緯の DSO_INDEX_W × DSO_INDEX_H のマスごとに重なる区画（最大 DSO_INDEX_K 個）を前もって並べる。
 * マスの中のどこかが区画（の外接円と覆いの円の大きい方）に入りうるなら載せる（漏れがない側に倒す）。シェーダーの p1DsoPatches と同じマスの決め方。
 */
export const DSO_INDEX_W = 128;
export const DSO_INDEX_H = 64;
export const DSO_INDEX_K = 8;
/**
 * 区画の覆い（天の川の強調を掛けない所）の半径：区画の半分の幅の倍数（ADR 0072 追記 2）。天の川の画像の同じ天体の写りは
 * キューブマップ（0.18°/画素）でぼけて区画より広がり、区画の外で強調されて四角い塊に見えた。索引もこの半径で載せる
 */
export const DSO_COVER_R = 2.0;

/** 赤道座標の向き d のマス (i, j) */
export function dsoSkyCell(d: readonly number[]): [number, number] {
  let ra = Math.atan2(d[1], d[0]);
  if (ra < 0) ra += 2 * Math.PI;
  const dec = Math.asin(Math.max(-1, Math.min(1, d[2])));
  const i = Math.min(DSO_INDEX_W - 1, Math.floor((ra / (2 * Math.PI)) * DSO_INDEX_W));
  const j = Math.min(DSO_INDEX_H - 1, Math.max(0, Math.floor((dec / Math.PI + 0.5) * DSO_INDEX_H)));
  return [i, j];
}

/**
 * マスごとの区画の番号（0 始まり、空きは −1）。cells の長さは W·H·K（マス (i, j) は (j·W + i)·K から）。
 * overflow は K 個を超えて載せられなかった数（目録のテストで 0 を確かめる）。
 */
export function dsoSkyIndex(patches: readonly Pick<DsoAtlasPatch, 'ra' | 'dec' | 'tanHalf'>[]): { cells: Int16Array; overflow: number } {
  const W = DSO_INDEX_W;
  const H = DSO_INDEX_H;
  const K = DSO_INDEX_K;
  const cells = new Int16Array(W * H * K).fill(-1);
  const toVec = (ra: number, dec: number) => raDecToVec(ra, dec);
  const ang = (a: readonly number[], b: readonly number[]) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const pc = patches.map((p) => ({ c: toVec((p.ra * Math.PI) / 180, (p.dec * Math.PI) / 180), r: Math.atan(p.tanHalf * Math.max(Math.SQRT2, DSO_COVER_R)), t: p.tanHalf }));
  let overflow = 0;
  for (let j = 0; j < H; j++) {
    const dec0 = (j / H - 0.5) * Math.PI;
    const dec1 = ((j + 1) / H - 0.5) * Math.PI;
    for (let i = 0; i < W; i++) {
      const ra0 = (i / W) * 2 * Math.PI;
      const ra1 = ((i + 1) / W) * 2 * Math.PI;
      const cc = toVec((ra0 + ra1) / 2, (dec0 + dec1) / 2);
      // マスの半径：中心から角・辺の中点までの最大の角距離
      let rc = 0;
      for (const [a, b] of [[ra0, dec0], [ra1, dec0], [ra0, dec1], [ra1, dec1], [(ra0 + ra1) / 2, dec0], [(ra0 + ra1) / 2, dec1], [ra0, (dec0 + dec1) / 2], [ra1, (dec0 + dec1) / 2]] as const) {
        rc = Math.max(rc, ang(cc, toVec(a, b)));
      }
      const hits = pc.map((p, k) => ({ k, t: p.t, hit: ang(cc, p.c) <= p.r + rc })).filter((h) => h.hit);
      // あふれたら小さい区画を優先（大きい区画は周りのマスにも載る）
      hits.sort((a, b) => a.t - b.t);
      overflow += Math.max(0, hits.length - K);
      const base = (j * W + i) * K;
      hits.slice(0, K).forEach((h, n) => {
        cells[base + n] = h.k;
      });
    }
  }
  return { cells, overflow };
}
