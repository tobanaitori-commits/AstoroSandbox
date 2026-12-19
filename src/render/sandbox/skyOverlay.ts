import * as THREE from 'three';
import constellationData from '../../data/constellations.json';
import dsoLabelData from '../../data/dsoLabels.json';
import namedStarData from '../../data/namedStars.json';
import { equatorialFromSandbox } from '../../physics/starCatalog';
import { translate, type Language } from '../../i18n';
import { CONSTELLATION_LINES_EQ, subdivideArc } from './constellationLines';
import { placeAtOffset, placeBeside, refBox, type RulerRef } from './sizeRuler';

/**
 * 空の重ね描き（ADR 0033）：方位（東西南北）・地平座標の線（高度・方位）・赤道座標の線（赤経・赤緯）・天体と星座の名前。
 * トーンマップ・TAA の後の画面に、WebGL の canvas の上に重ねた 2D canvas で毎フレーム描く（文字がにじまず、ドラッグ中もずれない）。
 * 向きはワールド座標（黄道 J2000、y が黄道の北極）の単位ベクトル。カメラは原点にあるので向きをそのまま射影する。
 * 星座の名前の位置は HYG 星表（CC BY-SA 4.0）の星座の欄から作った明るい星の中心（scripts/buildConstellations.ts）。
 */

export interface OverlayOptions {
  compass: boolean;
  gridAltAz: boolean;
  gridEq: boolean;
  bodyNames: boolean;
  constellationNames: boolean;
  /** 星座線（d3-celestial、BSD 3 条項。ADR 0084、ユーザーの要望 2026-12-15） */
  constellationLines: boolean;
  /** 星雲・銀河・星団の名前（メシエ天体と有名な天体、OpenNGC。ユーザーの指摘 2026-12-12） */
  dsoNames: boolean;
  /** 明るい星の名前（広い視野では 1 等星、狭いほど暗い名のある星まで。ユーザーの要望 2026-12-12） */
  starNames: boolean;
  /** 太陽系の天体などの軌道の線（3D の線、sandboxScene。ユーザーの要望 2026-12-12） */
  orbits: boolean;
  /** 距離の目盛りの円（3D の線）と、円ごとの値（「1 au」）。宇宙から見るときだけ（ユーザーの要望 2026-12-12） */
  distanceGrid: boolean;
  /** 視線速度（ADR 0090）：天体ごとに青（近づく）〜赤（遠ざかる）の輪と km/s */
  radialVelocity: boolean;
  /** 磁力線（ADR 0090）：惑星の双極子・恒星のパーカー螺旋・中性子星の双極子 */
  magneticField: boolean;
}

export const DEFAULT_OVERLAY: OverlayOptions = { compass: true, gridAltAz: false, gridEq: false, bodyNames: true, constellationNames: false, constellationLines: false, dsoNames: true, starNames: true, orbits: false, distanceGrid: true, radialVelocity: false, magneticField: false };

export interface OverlayFrame {
  camera: THREE.PerspectiveCamera;
  /** 地表に立つとき：その地点の東・北・上（ワールドの向き）。宇宙から見るときは null */
  local: { east: readonly number[]; north: readonly number[]; up: readonly number[] } | null;
  /** 天体の名前：向き（カメラから）と名前・色 */
  bodies: readonly { dir: readonly number[]; name: string; color: string; highlight?: boolean; radiusPx?: number; rv?: { color: string; text: string } }[];
  /** 磁力線（カメラからの向きの折れ線、隠れた所は切ってある）と色 */
  fieldLines?: readonly { pts: readonly (readonly number[])[]; color: string }[];
  /** そのまま出す文字（距離の目盛りの値など）：向き（カメラから）と文字 */
  marks?: readonly { dir: readonly number[]; text: string }[];
  /** 地表・光球に立つとき：画面の左上の向きの読み（方位・高度・赤経・赤緯・導入の状態）と、導入の目標の印（ADR 0056） */
  /** place：地上で立っている天体と緯度・経度（向きの読みの上に出す） */
  pointing?: { lines: readonly string[]; place?: string; target?: { dir: readonly number[]; label: string } };
  options: OverlayOptions;
  /** 望遠鏡の倒立像（画面の中心のまわりに 180°、後処理で回す）：文字の位置も同じに回す（文字そのものは回さない） */
  flip?: boolean;
  /**
   * 動く観測者（ADR 0102 追記）：星の静止系の向き → 見かけの向き（光行差）。星座線・星座・星・星雲の名前・赤道座標の線に掛け、
   * 光行差で寄って見える星空に合わせる。天体の名前は掛けない（天体の描画も光行差を入れていないので）
   */
  skyDir?: (d: readonly number[]) => readonly number[];
  /** 大きさの物差し（ADR 0108） */
  ruler?: RulerFrame;
}

/** 大きさの物差し（ADR 0108）：比べる天体・模様の横に、同じ距離に置いた物差しを描く */
export interface RulerFrame {
  /** 比べる天体・模様：向き（カメラから）と画面の半径 [CSS px] */
  target: { dir: readonly number[]; radiusPx: number };
  /** 模様と比べるとき：模様を囲む破線の円と、その名前 */
  feature?: { label: string };
  ref: RulerRef;
  /** 物差しの位置での px/km（CSS px） */
  pxPerKm: number;
  /** 物差しの下に出す説明（1 行目：物差しの名前と長さ、2 行目：比べた倍率） */
  lines: readonly string[];
  /** 物差しが画面より大きいときの断り */
  tooBig: string;
  /** ドラッグで動かした位置（天体の中心からのずれ、天体の画面の半径が単位）。null・省略なら自動で横に置く（ADR 0108 追記） */
  offset?: { u: number; v: number } | null;
}

/** 最後に描いた物差しの当たりの箱と、比べた天体・模様の画面の円（device px） */
export interface RulerHit {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 物差しの中心 */
  cx: number;
  cy: number;
  /** 天体・模様の中心と、置き方の単位にした半径 */
  tx: number;
  ty: number;
  tr: number;
}

type V3 = [number, number, number];

/** カーソルの下の天体の円と名前の色（3D の強調の輪 sandboxScene と同じ黄色） */
const HIGHLIGHT_COLOR = '#facc15';

/** 赤道座標（J2000）の向き → sandbox の向き（equatorialFromSandbox の転置） */
const EQ = equatorialFromSandbox();
function sandboxFromEq(e: readonly number[]): V3 {
  return [EQ[0] * e[0] + EQ[3] * e[1] + EQ[6] * e[2], EQ[1] * e[0] + EQ[4] * e[1] + EQ[7] * e[2], EQ[2] * e[0] + EQ[5] * e[1] + EQ[8] * e[2]];
}
/** 星雲・銀河・星団の名前（scripts/buildDsoLabels.py、OpenNGC CC BY-SA 4.0）：[id, 赤経, 赤緯 deg, 等級, 日本語名, 英語名]、明るい順 */
const DSOS = (dsoLabelData as [string, number, number, number, string, string][]).map(([id, ra, dec, mag, ja, en]) => {
  const a = ra * (Math.PI / 180);
  const d = dec * (Math.PI / 180);
  return { id, mag, ja, en, dir: sandboxFromEq([Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]) };
});

/**
 * 星雲・銀河の名前を出す等級の限界：視野が狭いほど暗いものまで（縦の視野 60° で 5 等、6° で 7.5 等、上限 11 等）。
 * 広い視野で 128 個すべてを出すと空が名前で埋まる [ILLUSTRATIVE]
 */
export function dsoLabelMagLimit(fovDeg: number): number {
  return Math.min(11, Math.max(5, 5 + 2.5 * Math.log10(60 / Math.max(fovDeg, 1e-3))));
}

/** 名前の文字：メシエ天体と通称（「M42 オリオン大星雲」）、通称がなければ番号だけ */
export function dsoLabelText(id: string, ja: string, en: string, lang: Language): string {
  const common = lang === 'ja' ? ja || en : en;
  if (!common) return id;
  return id === 'LMC' || id === 'SMC' ? common : `${id} ${common}`;
}

/**
 * 名のある明るい星（namedStars.json：Hipparcos、IAU の固有名。導入の目標と同じ 63 個）。明るい順。
 * 赤経・赤緯は J2000 deg、向きは sandbox（黄道 J2000）の単位ベクトル
 */
export const STAR_LABELS = (namedStarData as [number, number, number, number, string][])
  .map(([, ra, dec, mag, name]) => {
    const a = ra * (Math.PI / 180);
    const d = dec * (Math.PI / 180);
    return { name, mag, dir: sandboxFromEq([Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]) };
  })
  .sort((p, q) => p.mag - q.mag);

/**
 * 星の名前を出す等級の限界：縦の視野 60° 以上で 1.5 等（1 等星とそれより明るい星、約 20 個）、
 * 視野が 1/10 になるごとに 2.5 等暗くまで [ILLUSTRATIVE]
 */
export function starLabelMagLimit(fovDeg: number): number {
  return Math.max(1.5, 1.5 + 2.5 * Math.log10(60 / Math.max(fovDeg, 1e-3)));
}

/** 星座線を sandbox の向きにし、2° ごとに刻んだ折れ線（地平線・画面の後ろで切るため） */
const CONSTELLATION_PATHS: V3[][] = CONSTELLATION_LINES_EQ.flatMap((c) =>
  c.lines.map((line) => {
    const pts: V3[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const seg = subdivideArc(line[i], line[i + 1], 2);
      for (let k = i === 0 ? 0 : 1; k < seg.length; k++) pts.push(sandboxFromEq(seg[k]));
    }
    return pts;
  }),
);

const CONSTELLATIONS = (constellationData as [string, number, number, number][]).map(([abbr, x, y, z]) => ({ abbr, dir: sandboxFromEq([x, y, z]) }));

const DEG = Math.PI / 180;

export class SkyOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly tmp = new THREE.Vector3();
  /** 最後に描いた物差し（つかむ判定、ADR 0108 追記）。描かなかったフレームは null */
  private rulerHit: RulerHit | null = null;

  /**
   * 描画の NDC の点が物差し（形と説明の文字）の上なら、その物差しの当たりの値（device px）と、点の device px を返す。
   * 重ね描きの canvas は WebGL の canvas と同じ大きさ（inset 0）
   */
  rulerAt(ndcX: number, ndcY: number): { hit: RulerHit; px: number; py: number } | null {
    const h = this.rulerHit;
    if (!h) return null;
    const px = ((ndcX + 1) / 2) * this.canvas.width;
    const py = ((1 - ndcY) / 2) * this.canvas.height;
    return px >= h.x0 && px <= h.x1 && py >= h.y0 && py <= h.y1 ? { hit: h, px, py } : null;
  }

  /** 最後に描いた物差しの当たり（描かなかったフレームは null） */
  lastRuler(): RulerHit | null {
    return this.rulerHit;
  }

  /** NDC → この canvas の device px */
  ndcToPx(ndcX: number, ndcY: number): [number, number] {
    return [((ndcX + 1) / 2) * this.canvas.width, ((1 - ndcY) / 2) * this.canvas.height];
  }

  constructor(parent: HTMLElement | null, after: Element | null = null) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    this.canvas.setAttribute('aria-hidden', 'true');
    // WebGL の canvas のすぐ後ろに入れる（HUD より下）。後ろに足すと右のパネルの上に名前が出た（ユーザーの指摘 2026-12-12）
    if (parent && after && after.parentElement === parent) parent.insertBefore(this.canvas, after.nextSibling);
    else parent?.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d');
  }

  dispose(): void {
    this.canvas.remove();
  }

  clear(): void {
    this.g?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  draw(f: OverlayFrame): void {
    const g = this.g;
    if (!g) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const H = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    g.clearRect(0, 0, W, H);
    this.rulerHit = null;
    const o = f.options;
    const sky = f.skyDir ?? ((d: readonly number[]) => d);
    const any = o.compass || o.gridAltAz || o.gridEq || o.bodyNames || o.constellationNames || o.constellationLines || o.dsoNames || o.starNames || o.radialVelocity || (f.fieldLines?.length ?? 0) > 0 || (f.marks?.length ?? 0) > 0 || !!f.pointing || !!f.ruler;
    if (!any) return;
    const cam = f.camera;
    const inv = cam.quaternion.clone().invert();
    const P = cam.projectionMatrix.elements;
    const lang = (document.documentElement.lang === 'en' ? 'en' : 'ja') as Language;
    // 向き → 画面 [px]（後ろは null）
    const proj = (d: readonly number[]): [number, number] | null => {
      const v = this.tmp.set(d[0], d[1], d[2]).applyQuaternion(inv);
      if (v.z > -1e-4) return null;
      const w = -v.z;
      let x = (P[0] * v.x + P[8] * v.z) / w;
      let y = (P[5] * v.y + P[9] * v.z) / w;
      if (f.flip) {
        x = -x;
        y = -y;
      }
      if (Math.abs(x) > 4 || Math.abs(y) > 4) return null;
      return [((x + 1) / 2) * W, ((1 - y) / 2) * H];
    };
    const polyline = (pts: readonly V3[]) => {
      let open = false;
      g.beginPath();
      for (const p of pts) {
        const s = proj(p);
        if (!s) {
          open = false;
          continue;
        }
        if (open) g.lineTo(s[0], s[1]);
        else g.moveTo(s[0], s[1]);
        open = true;
      }
      g.stroke();
    };
    const label = (d: readonly number[], text: string, color: string, size: number, dy = 0, align: CanvasTextAlign = 'center', dx = 0) => {
      const s = proj(d);
      if (!s || s[0] < -50 || s[0] > W + 50 || s[1] < -20 || s[1] > H + 20) return;
      g.font = `${Math.round(size * dpr)}px system-ui, sans-serif`;
      g.textAlign = align;
      g.textBaseline = 'middle';
      g.lineWidth = 3 * dpr;
      g.strokeStyle = 'rgba(0,0,0,0.75)';
      g.strokeText(text, s[0] + dx * dpr, s[1] + dy * dpr);
      g.fillStyle = color;
      g.fillText(text, s[0] + dx * dpr, s[1] + dy * dpr);
    };
    const L = f.local;
    const localDir = (azDeg: number, altDeg: number): V3 => {
      const a = azDeg * DEG;
      const h = altDeg * DEG;
      const e = Math.sin(a) * Math.cos(h);
      const n = Math.cos(a) * Math.cos(h);
      const u = Math.sin(h);
      return [e * L!.east[0] + n * L!.north[0] + u * L!.up[0], e * L!.east[1] + n * L!.north[1] + u * L!.up[1], e * L!.east[2] + n * L!.north[2] + u * L!.up[2]];
    };

    // ── 赤道座標の線（赤経 1 h ごと・赤緯 15° ごと）──
    if (o.gridEq) {
      g.lineWidth = 1 * dpr;
      g.strokeStyle = 'rgba(120,170,255,0.35)';
      const eq = (raH: number, decDeg: number): V3 => {
        const r = raH * 15 * DEG;
        const d = decDeg * DEG;
        return sky(sandboxFromEq([Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)])) as V3;
      };
      for (let dec = -75; dec <= 75; dec += 15) {
        g.strokeStyle = dec === 0 ? 'rgba(140,190,255,0.6)' : 'rgba(120,170,255,0.3)';
        polyline(Array.from({ length: 145 }, (_, k) => eq((k / 144) * 24, dec)));
      }
      g.strokeStyle = 'rgba(120,170,255,0.3)';
      for (let ra = 0; ra < 24; ra += 1) polyline(Array.from({ length: 61 }, (_, k) => eq(ra, -88 + (k / 60) * 176)));
      for (let ra = 0; ra < 24; ra += 2) label(eq(ra, 0), `${ra}h`, 'rgba(160,200,255,0.85)', 10, -8);
    }

    // ── 地平座標の線（高度 10° ごと・方位 15° ごと）──
    if (L && o.gridAltAz) {
      g.lineWidth = 1 * dpr;
      for (let alt = 0; alt < 90; alt += 10) {
        g.strokeStyle = alt === 0 ? 'rgba(255,220,140,0.7)' : 'rgba(255,220,140,0.28)';
        polyline(Array.from({ length: 145 }, (_, k) => localDir((k / 144) * 360, alt)));
      }
      g.strokeStyle = 'rgba(255,220,140,0.28)';
      for (let az = 0; az < 360; az += 15) polyline(Array.from({ length: 31 }, (_, k) => localDir(az, (k / 30) * 89)));
      for (let alt = 10; alt < 90; alt += 10) label(localDir(0, alt), `${alt}°`, 'rgba(255,225,160,0.8)', 10, 0, 'left');
    }

    // ── 方位（地平線の上に）──
    if (L && o.compass) {
      const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      names.forEach((n, i) => {
        const main = i % 2 === 0;
        const text = translate(lang, `sandbox.overlay.dir.${n}`);
        label(localDir(i * 45, 0), text, main ? (n === 'N' ? '#fca5a5' : '#fde68a') : 'rgba(253,230,138,0.75)', main ? 16 : 11, -14);
        // 地平線の目盛り
        const s = proj(localDir(i * 45, 0));
        if (s) {
          g.fillStyle = 'rgba(253,230,138,0.8)';
          g.fillRect(s[0] - 1 * dpr, s[1] - 5 * dpr, 2 * dpr, 5 * dpr);
        }
      });
      label(localDir(0, 90), translate(lang, 'sandbox.overlay.zenith'), 'rgba(253,230,138,0.8)', 11, -12);
    }

    // ── 星座線（地平線の下は切る）──
    if (o.constellationLines) {
      g.lineWidth = 1 * dpr;
      g.strokeStyle = 'rgba(140,175,235,0.5)';
      for (const path of CONSTELLATION_PATHS) {
        if (!L) {
          polyline(f.skyDir ? path.map((p) => sky(p) as V3) : path);
          continue;
        }
        let run: V3[] = [];
        for (const p of path) {
          if (p[0] * L.up[0] + p[1] * L.up[1] + p[2] * L.up[2] < -0.005) {
            if (run.length > 1) polyline(run);
            run = [];
          } else run.push(p);
        }
        if (run.length > 1) polyline(run);
      }
    }

    // ── 星座の名前 ──
    if (o.constellationNames) {
      for (const c of CONSTELLATIONS) {
        // 地平線の下は描かない
        if (L && c.dir[0] * L.up[0] + c.dir[1] * L.up[1] + c.dir[2] * L.up[2] < -0.02) continue;
        label(sky(c.dir), translate(lang, `constellations.${c.abbr}`), 'rgba(186,200,230,0.8)', 11);
      }
    }

    // ── 星雲・銀河・星団の名前（明るい順、視野に応じた等級まで。重なれば明るい方）──
    if (o.dsoNames) {
      const lim = dsoLabelMagLimit(cam.fov);
      const placedD: [number, number][] = [];
      g.strokeStyle = 'rgba(216,180,254,0.75)';
      g.lineWidth = 1 * dpr;
      for (const c of DSOS) {
        if (c.mag > lim) break;
        if (L && c.dir[0] * L.up[0] + c.dir[1] * L.up[1] + c.dir[2] * L.up[2] < -0.02) continue;
        const s = proj(sky(c.dir));
        if (!s || s[0] < 0 || s[0] > W || s[1] < 0 || s[1] > H) continue;
        if (placedD.some((q) => Math.abs(q[0] - s[0]) < 60 * dpr && Math.abs(q[1] - s[1]) < 12 * dpr)) continue;
        placedD.push([s[0], s[1]]);
        // 印は小さな四角（星の点・天体の円と見分ける）
        const r = 4 * dpr;
        g.strokeRect(s[0] - r, s[1] - r, 2 * r, 2 * r);
        label(sky(c.dir), dsoLabelText(c.id, c.ja, c.en, lang), 'rgba(216,180,254,0.85)', 11, 0, 'left', 8);
      }
    }

    // ── 明るい星の名前（明るい順、視野に応じた等級まで。重なれば明るい方。星そのものは空の描画が描くので印は付けない）──
    if (o.starNames) {
      const lim = starLabelMagLimit(cam.fov);
      const placedS: [number, number][] = [];
      for (const c of STAR_LABELS) {
        if (c.mag > lim) break;
        // 星の点は地平線の下では描かれないので、名前も地平線の上だけ
        if (L && c.dir[0] * L.up[0] + c.dir[1] * L.up[1] + c.dir[2] * L.up[2] < 0) continue;
        const s = proj(sky(c.dir));
        if (!s || s[0] < 0 || s[0] > W || s[1] < 0 || s[1] > H) continue;
        if (placedS.some((q) => Math.abs(q[0] - s[0]) < 50 * dpr && Math.abs(q[1] - s[1]) < 12 * dpr)) continue;
        placedS.push([s[0], s[1]]);
        label(sky(c.dir), translate(lang, `stars.${c.name}`), 'rgba(253,244,214,0.9)', c.mag < 0.5 ? 12 : 11, 0, 'left', 7);
      }
    }

    // ── 導入の目標の印（四隅のかぎ）と、左上の向きの読み（ADR 0056）──
    const pt = f.pointing;
    // 目標の印（かぎと名前）は「名前」のボタン（天体・星・星雲・星座の名前）がすべて切れていれば出さない（ユーザーの要望 2026-12-19）
    const targetMark = o.bodyNames || o.starNames || o.dsoNames || o.constellationNames;
    if (pt?.target && targetMark) {
      const s = proj(pt.target.dir);
      if (s && s[0] > -20 && s[0] < W + 20 && s[1] > -20 && s[1] < H + 20) {
        const r = 14 * dpr;
        const k = 6 * dpr;
        g.strokeStyle = 'rgba(134,239,172,0.9)';
        g.lineWidth = 1.5 * dpr;
        g.beginPath();
        for (const [sx, sy] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          g.moveTo(s[0] + sx * r, s[1] + sy * (r - k));
          g.lineTo(s[0] + sx * r, s[1] + sy * r);
          g.lineTo(s[0] + sx * (r - k), s[1] + sy * r);
        }
        g.stroke();
        label(pt.target.dir, pt.target.label, 'rgba(134,239,172,0.95)', 12, 0, 'left', 20);
      }
    }
    if (pt && (pt.lines.length > 0 || pt.place)) {
      g.font = `${Math.round(12 * dpr)}px system-ui, sans-serif`;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      // 立っている天体（ユーザーの要望 2026-12-13：地上ではどの天体にいるかを出す）
      const off = pt.place ? 1 : 0;
      if (pt.place) {
        const x = 14 * dpr;
        const y = 64 * dpr;
        g.lineWidth = 3 * dpr;
        g.strokeStyle = 'rgba(0,0,0,0.75)';
        g.strokeText(pt.place, x, y);
        g.fillStyle = 'rgba(253,230,138,0.95)';
        g.fillText(pt.place, x, y);
      }
      pt.lines.forEach((line, i) => {
        const x = 14 * dpr;
        const y = (64 + (i + off) * 17) * dpr;
        g.lineWidth = 3 * dpr;
        g.strokeStyle = 'rgba(0,0,0,0.75)';
        g.strokeText(line, x, y);
        g.fillStyle = i < 2 ? 'rgba(226,232,240,0.9)' : 'rgba(134,239,172,0.95)';
        g.fillText(line, x, y);
      });
    }

    // ── 距離の目盛りの値（円の手前側、目盛りの線と同じ青）──
    for (const m of f.marks ?? []) label(m.dir, m.text, 'rgba(147,180,220,0.85)', 10, -7);

    // ── 磁力線（ADR 0090）──
    if (f.fieldLines && f.fieldLines.length > 0) {
      g.lineWidth = 1.1 * dpr;
      for (const l of f.fieldLines) {
        g.strokeStyle = l.color;
        polyline(l.pts as readonly V3[]);
      }
    }

    // ── 視線速度（ADR 0090）：名前とは別に、輪と速さ（名前を切っていても出す）──
    if (o.radialVelocity) {
      for (const b of f.bodies) {
        if (!b.rv) continue;
        if (L && b.dir[0] * L.up[0] + b.dir[1] * L.up[1] + b.dir[2] * L.up[2] < -0.02) continue;
        const sp = proj(b.dir);
        if (!sp) continue;
        const rp = b.radiusPx ?? 0;
        // 画面で大きく描いた天体（近くで見る惑星）は輪を描かず、文字だけ下に
        if (rp < 40) {
          g.strokeStyle = b.rv.color;
          g.lineWidth = 2.4 * dpr;
          g.beginPath();
          g.arc(sp[0], sp[1], (Math.max(rp, 5) + 6) * dpr, 0, 2 * Math.PI);
          g.stroke();
        }
        label(b.dir, b.rv.text, b.rv.color, 11, Math.min(Math.max(rp, 5) + 16, 60));
      }
    }

    // ── 天体の名前 ──
    if (o.bodyNames) {
      // 並びの先（重い天体）を優先し、画面で 12 px より近い天体は描かない（遠くから見た地球と月・木星と衛星。近づけば分かれる）
      const placed: [number, number][] = [];
      const near = 12 * dpr;
      for (const b of f.bodies) {
        if (L && b.dir[0] * L.up[0] + b.dir[1] * L.up[1] + b.dir[2] * L.up[2] < -0.02) continue;
        const s = proj(b.dir);
        if (!s) continue;
        if (placed.some((q) => Math.hypot(q[0] - s[0], q[1] - s[1]) < near)) continue;
        placed.push([s[0], s[1]]);
        // カーソルの下の天体（ユーザーの要望 2026-12-12）：黄色の太い円と文字。この円が 3D の強調の輪の上に重なるので、ここでも強調する
        const hl = b.highlight === true;
        const c = hl ? HIGHLIGHT_COLOR : b.color;
        // 画面で 4 画素以上に描いた天体（見やすくの模様・探査機の絵）には丸を重ねない：絵を隠す（ユーザーの指摘 2026-12-12、ADR 0063）。
        // カーソルの下の天体は絵の外に丸を描く
        const rp = b.radiusPx ?? 0;
        const big = rp >= 4;
        if (!big || hl) {
          g.strokeStyle = c;
          g.lineWidth = (hl ? 2.4 : 1.2) * dpr;
          g.beginPath();
          g.arc(s[0], s[1], (big ? rp + 4 : hl ? 9 : 7) * dpr, 0, 2 * Math.PI);
          g.stroke();
        }
        // 文字は円（絵）の右に
        label(b.dir, b.name, c, hl ? 13 : 12, 0, 'left', big ? rp + 6 : hl ? 13 : 11);
      }
    }

    // ── 大きさの物差し（ADR 0108）──
    if (f.ruler) {
      const s = proj(f.ruler.target.dir);
      if (s) this.rulerHit = drawRuler(g, f.ruler, s, dpr, W, H);
    }
  }
}

/** 物差しを描く（device px）。s は比べる天体・模様の画面の中心。返すのはつかむ判定の箱（描かなければ null） */
function drawRuler(g: CanvasRenderingContext2D, r: RulerFrame, s: [number, number], dpr: number, W: number, H: number): RulerHit | null {
  const tr = Math.max(0, r.target.radiusPx) * dpr;
  const text = (t: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'center') => {
    g.font = `${Math.round(size * dpr)}px system-ui, sans-serif`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.lineWidth = 3 * dpr;
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.strokeText(t, x, y);
    g.fillStyle = color;
    g.fillText(t, x, y);
  };
  // 模様を囲む破線の円と名前
  if (r.feature) {
    g.save();
    g.setLineDash([4 * dpr, 3 * dpr]);
    g.strokeStyle = 'rgba(253,224,71,0.9)';
    g.lineWidth = 1.4 * dpr;
    g.beginPath();
    g.arc(s[0], s[1], Math.max(tr, 6 * dpr), 0, 2 * Math.PI);
    g.stroke();
    g.restore();
    text(r.feature.label, s[0], s[1] - Math.max(tr, 6 * dpr) - 10 * dpr, 'rgba(253,224,71,0.95)', 11);
  }
  const k = r.pxPerKm * dpr;
  const box = refBox(r.ref, k);
  const tiny = Math.max(box.halfW, box.halfH) < 1.5 * dpr;
  const big = box.halfW > 0.45 * W || box.halfH > 0.45 * H;
  const drawBox = tiny ? { halfW: 4 * dpr, halfH: 4 * dpr } : big ? { halfW: 0, halfH: 0 } : box;
  const tc = { x: s[0], y: s[1], r: Math.max(tr, 6 * dpr) };
  const p = r.offset
    ? placeAtOffset(tc, r.offset, drawBox, { W, H }, 8 * dpr)
    : placeBeside(tc, drawBox, { W, H }, Math.max(10 * dpr, 0.2 * Math.max(box.halfW, box.halfH)), 8 * dpr);
  if (big) {
    text(r.tooBig, p.x, p.y, 'rgba(226,232,240,0.95)', 12, p.side === 'right' ? 'left' : p.side === 'left' ? 'right' : 'center');
    return null;
  }
  if (tiny) {
    g.fillStyle = r.ref.color;
    g.beginPath();
    g.arc(p.x, p.y, 1.5 * dpr, 0, 2 * Math.PI);
    g.fill();
    g.strokeStyle = 'rgba(226,232,240,0.8)';
    g.lineWidth = 1 * dpr;
    g.beginPath();
    g.arc(p.x, p.y, 6 * dpr, 0, 2 * Math.PI);
    g.stroke();
  } else {
    // 天体に重ねるとき（横に収まらない）は半透明にして、天体を隠さない（輪郭はそのまま）
    g.save();
    if (p.side === 'over') g.globalAlpha = 0.4;
    drawRulerShape(g, r.ref, p.x, p.y, box, dpr);
    g.restore();
    if (p.side === 'over') {
      g.save();
      g.strokeStyle = 'rgba(226,232,240,0.9)';
      g.lineWidth = 1.4 * dpr;
      g.setLineDash([6 * dpr, 4 * dpr]);
      g.beginPath();
      if (r.ref.shape === 'sphere' || r.ref.shape === 'region' || r.ref.shape === 'ring') g.arc(p.x, p.y, box.halfW, 0, 2 * Math.PI);
      else g.rect(p.x - box.halfW, p.y - box.halfH, 2 * box.halfW, 2 * box.halfH);
      g.stroke();
      g.restore();
    }
  }
  // 説明は物差しの下（画面の下に出れば上）
  const lh = 15 * dpr;
  const hh = Math.max(drawBox.halfH, 6 * dpr);
  let y0 = p.y + hh + 12 * dpr;
  if (y0 + lh * (r.lines.length - 1) > H - 8 * dpr) y0 = p.y - hh - 12 * dpr - lh * (r.lines.length - 1);
  const x0 = Math.max(8 * dpr, Math.min(W - 8 * dpr, p.x));
  const align: CanvasTextAlign = x0 < 120 * dpr ? 'left' : x0 > W - 120 * dpr ? 'right' : 'center';
  const tx = align === 'left' ? 8 * dpr : align === 'right' ? W - 8 * dpr : x0;
  r.lines.forEach((t, i) => text(t, tx, y0 + i * lh, i === 0 ? 'rgba(226,232,240,0.95)' : 'rgba(186,230,253,0.95)', i === 0 ? 12 : 11, align));
  // つかむ判定の箱：形（小さければ 10 px は取る）と説明の文字を合わせた範囲
  g.font = `${Math.round(12 * dpr)}px system-ui, sans-serif`;
  const tw = Math.max(0, ...r.lines.map((t) => g.measureText(t).width));
  const lx0 = align === 'left' ? tx : align === 'right' ? tx - tw : tx - tw / 2;
  const hw = Math.max(drawBox.halfW, 10 * dpr);
  const hh2 = Math.max(drawBox.halfH, 10 * dpr);
  return {
    x0: Math.min(p.x - hw, lx0),
    x1: Math.max(p.x + hw, lx0 + tw),
    y0: Math.min(p.y - hh2, y0 - lh / 2),
    y1: Math.max(p.y + hh2, y0 + lh * (r.lines.length - 0.5)),
    cx: p.x,
    cy: p.y,
    tx: tc.x,
    ty: tc.y,
    tr: tc.r,
  };
}

/** 物差しの形（中心 x, y、半幅・半高は device px） */
function drawRulerShape(g: CanvasRenderingContext2D, ref: RulerRef, x: number, y: number, box: { halfW: number; halfH: number }, dpr: number): void {
  const R = box.halfW;
  g.save();
  switch (ref.shape) {
    case 'sphere': {
      // 左上から照らした球（色は物差しごと）。地球は海の青に雲の白
      const grad = g.createRadialGradient(x - 0.35 * R, y - 0.35 * R, 0.1 * R, x, y, R);
      const base = ref.color;
      grad.addColorStop(0, ref.id === 'earth' ? '#93c5fd' : ref.id === 'sun' ? '#fef9c3' : '#f5f5f4');
      grad.addColorStop(0.45, base);
      grad.addColorStop(1, ref.id === 'sun' ? '#f97316' : 'rgba(15,23,42,0.95)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, R, 0, 2 * Math.PI);
      g.fill();
      if (ref.id === 'jupiter' && R > 4 * dpr) {
        // 木星の縞
        g.beginPath();
        g.arc(x, y, R, 0, 2 * Math.PI);
        g.clip();
        g.fillStyle = 'rgba(120,72,40,0.45)';
        for (const b of [-0.45, -0.15, 0.2, 0.5]) g.fillRect(x - R, y + b * R, 2 * R, 0.12 * R);
      }
      g.restore();
      g.save();
      g.strokeStyle = 'rgba(226,232,240,0.7)';
      g.lineWidth = 1 * dpr;
      g.beginPath();
      g.arc(x, y, R, 0, 2 * Math.PI);
      g.stroke();
      break;
    }
    case 'region':
    case 'ring': {
      g.setLineDash([5 * dpr, 4 * dpr]);
      g.strokeStyle = ref.color;
      g.lineWidth = 1.6 * dpr;
      if (ref.shape === 'region') {
        g.fillStyle = 'rgba(251,191,36,0.18)';
        g.beginPath();
        g.arc(x, y, R, 0, 2 * Math.PI);
        g.fill();
      }
      g.beginPath();
      g.arc(x, y, R, 0, 2 * Math.PI);
      g.stroke();
      break;
    }
    case 'bar': {
      g.strokeStyle = ref.color;
      g.lineWidth = 2 * dpr;
      g.beginPath();
      g.moveTo(x - R, y);
      g.lineTo(x + R, y);
      g.moveTo(x - R, y - 5 * dpr);
      g.lineTo(x - R, y + 5 * dpr);
      g.moveTo(x + R, y - 5 * dpr);
      g.lineTo(x + R, y + 5 * dpr);
      g.stroke();
      break;
    }
    case 'mountain': {
      // 富士山の姿（裾の広い凹んだ稜線、頂に雪）
      const hW = box.halfW;
      const hH = box.halfH;
      const base = y + hH;
      const top = y - hH;
      const path = () => {
        g.beginPath();
        g.moveTo(x - hW, base);
        g.quadraticCurveTo(x - 0.25 * hW, base - 0.15 * hH, x - 0.04 * hW, top);
        g.lineTo(x + 0.04 * hW, top);
        g.quadraticCurveTo(x + 0.25 * hW, base - 0.15 * hH, x + hW, base);
        g.closePath();
      };
      path();
      g.fillStyle = ref.color;
      g.fill();
      g.clip();
      g.fillStyle = 'rgba(241,245,249,0.95)';
      g.fillRect(x - hW, top, 2 * hW, 0.45 * hH);
      g.restore();
      g.save();
      path();
      g.strokeStyle = 'rgba(226,232,240,0.7)';
      g.lineWidth = 1 * dpr;
      g.stroke();
      break;
    }
    case 'tower': {
      // 塔：細い三角（幅は見えるように最低 2 px）
      const hW = Math.max(box.halfW, 1 * dpr);
      g.fillStyle = ref.color;
      g.beginPath();
      g.moveTo(x - hW, y + box.halfH);
      g.lineTo(x + hW, y + box.halfH);
      g.lineTo(x, y - box.halfH);
      g.closePath();
      g.fill();
      break;
    }
  }
  g.restore();
}
