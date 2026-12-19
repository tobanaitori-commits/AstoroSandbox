/**
 * ニュートリノで見る空（ADR 0089）：WebGL の絵の上に不透明な 2D の canvas を重ね、低い解像度で描いて拡大する。
 *
 * ニュートリノは地面も天体もほぼ素通りするので、隠すものは何もない（地平線の下の太陽もそのまま見える）。
 * 画素の値 = その画素の立体角に入る流束 [個/cm²/s]。源は「一様な円板（星の中心核・惑星の全体）を
 * 検出器の角度分解能（ガウス σ）でぼかしたもの」で、面積で割って全流束を保つ（図示の近似）。
 * 明るさは対数（neutrinoDisplayLevel）で、色は黒 → 紫 → 橙 → 白の疑似カラー。
 *
 * 座標系：方向はサンドボックスの慣性系（y が上、ADR 0016）。角度はラジアン。
 */

import * as THREE from 'three';
import { neutrinoDisplayLevel } from '../../physics/neutrinoSky';

export interface NeutrinoSource {
  /** カメラから源への向き（長さは問わない） */
  dir: readonly number[];
  /** カメラでの流束 [個/cm²/s] */
  flux: number;
  /** 見かけの角半径 [rad]（放射する範囲：星は中心核、惑星は全体） */
  angRadius: number;
}

export interface NeutrinoFrame {
  camera: THREE.PerspectiveCamera;
  sources: readonly NeutrinoSource[];
  /** 立っている天体の地面から来る流束（地平線の下に一様、[個/cm²/s]）。上向きは地表の上 */
  ground: { up: readonly number[]; flux: number } | null;
  /** 検出器のぼけ σ [rad]（0 = 理想） */
  blurSigma: number;
  /** ゲイン（桁） */
  gain: number;
  /**
   * ほかの見え方で使う（ADR 0090 の重力波）：画素の値 → 明るさ 0〜1、明るさ → 色、
   * peak = true なら源の値を面積で割らない（振幅のように、源の値そのものを中心に出す）
   */
  level?: (p: number) => number;
  color?: (v: number) => [number, number, number];
  peak?: boolean;
  /**
   * 全天図（ADR 0090）：向き → 面の明るさ（単位は全天図のまま）。surface = true のとき、画素の値は面の明るさ
   * （背景 + 源の流束を画素の立体角で割ったもの。画素より小さい源は薄まる）
   */
  background?: (d: readonly number[]) => number;
  surface?: boolean;
  /** 地面が遮る見え方（電波・X 線・ガンマ線）：立っている所の上向き。地平線の下は黒（ニュートリノ・重力波は素通りなので渡さない） */
  opaqueGroundUp?: readonly number[];
}

/** 重力波の疑似カラー：黒 → 深い青緑 → 緑 → 白 */
const GW_STOPS: readonly [number, number, number, number][] = [
  [0, 0, 0, 0],
  [0.3, 0, 40, 60],
  [0.6, 20, 150, 120],
  [0.85, 160, 240, 140],
  [1, 250, 255, 235],
];
export function gwColor(v: number): [number, number, number] {
  return rampColor(GW_STOPS, v);
}
function rampColor(stops: readonly [number, number, number, number][], v: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, v));
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
  }
  const l = stops[stops.length - 1];
  return [l[1], l[2], l[3]];
}

/** 疑似カラー（0〜1 → RGB 0〜255）。黒 → 紫 → 赤橙 → 黄 → 白 */
const STOPS: readonly [number, number, number, number][] = [
  [0, 0, 0, 0],
  [0.25, 40, 10, 80],
  [0.5, 150, 30, 90],
  [0.72, 240, 110, 30],
  [0.9, 255, 220, 120],
  [1, 255, 255, 245],
];

export function neutrinoColor(v: number): [number, number, number] {
  return rampColor(STOPS, v);
}

/**
 * 源 1 つが向き d（単位ベクトル）の画素に入れる流束。pixSolid は画素の立体角 [sr]、sigma はぼけ [rad]（画素の大きさ以上にしておく）。
 * 円板 + ガウスの裾の立体角 Ω ≈ πa² + 2πσ² で割り、画素の立体角を掛ける（画素より小さい源でも流束は 1 画素ぶんを超えない）。
 */
export function sourcePixelFlux(s: { unit: readonly number[]; flux: number; angRadius: number }, d: readonly number[], pixSolid: number, sigma: number): number {
  const c = s.unit[0] * d[0] + s.unit[1] * d[1] + s.unit[2] * d[2];
  const theta = Math.acos(Math.max(-1, Math.min(1, c)));
  const a = s.angRadius;
  const k = theta <= a ? 1 : Math.exp(-((theta - a) * (theta - a)) / (2 * sigma * sigma));
  const omega = Math.PI * a * a + 2 * Math.PI * sigma * sigma;
  return s.flux * k * Math.min(1, pixSolid / omega);
}

/** 振幅のような値：円板の中は源の値そのもの、外はガウスで落ちる（面積で割らない） */
export function sourcePeak(s: { unit: readonly number[]; flux: number; angRadius: number }, d: readonly number[], sigma: number): number {
  const c = s.unit[0] * d[0] + s.unit[1] * d[1] + s.unit[2] * d[2];
  const theta = Math.acos(Math.max(-1, Math.min(1, c)));
  const a = s.angRadius;
  return theta <= a ? s.flux : s.flux * Math.exp(-((theta - a) * (theta - a)) / (2 * sigma * sigma));
}

const BUF_W = 320;

export class NeutrinoView {
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly buf: HTMLCanvasElement;
  private readonly bg: CanvasRenderingContext2D | null;
  private img: ImageData | null = null;

  constructor(parent: HTMLElement | null, after: Element | null = null) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', display: 'none' });
    this.canvas.setAttribute('aria-hidden', 'true');
    // WebGL の canvas のすぐ後ろ（名前などの重ね描きより下）
    if (parent && after && after.parentElement === parent) parent.insertBefore(this.canvas, after.nextSibling);
    else parent?.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d');
    this.buf = document.createElement('canvas');
    this.bg = this.buf.getContext('2d');
  }

  dispose(): void {
    this.canvas.remove();
  }

  hide(): void {
    this.canvas.style.display = 'none';
  }

  draw(f: NeutrinoFrame): void {
    const g = this.g;
    const bg = this.bg;
    if (!g || !bg) return;
    this.canvas.style.display = 'block';
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const H = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const bw = BUF_W;
    const bh = Math.max(1, Math.round((BUF_W * H) / W));
    if (this.buf.width !== bw || this.buf.height !== bh || !this.img) {
      this.buf.width = bw;
      this.buf.height = bh;
      this.img = bg.createImageData(bw, bh);
    }
    const cam = f.camera;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const right = [e[0], e[1], e[2]];
    const up = [e[4], e[5], e[6]];
    const fwd = [-e[8], -e[9], -e[10]];
    const tanY = Math.tan((cam.fov * Math.PI) / 360) / (cam.zoom || 1);
    const tanX = tanY * cam.aspect;
    const pixAng = (2 * Math.atan(tanY)) / bh;
    const pixSolid = pixAng * pixAng;
    // 振幅（peak）の源は点でも 3 画素ほどの丸に（面積で割らないので、細いと見えない）
    const sigma = Math.max(f.blurSigma, pixAng * (f.peak === true ? 1.5 : 0.6));
    const srcs = f.sources
      .filter((s) => s.flux > 0)
      .map((s) => {
        const n = Math.hypot(s.dir[0], s.dir[1], s.dir[2]) || 1;
        return { unit: [s.dir[0] / n, s.dir[1] / n, s.dir[2] / n], flux: s.flux, angRadius: s.angRadius, cosCut: Math.cos(Math.min(Math.PI, s.angRadius + 6 * sigma)) };
      });
    const gUp = f.ground?.up;
    const gFlux = f.ground ? (f.ground.flux / (2 * Math.PI)) * pixSolid : 0;
    const peak = f.peak === true;
    const surface = f.surface === true;
    const bgFn = f.background;
    const opUp = f.opaqueGroundUp;
    const levelOf = f.level ?? ((p: number) => neutrinoDisplayLevel(p, f.gain));
    const colorOf = f.color ?? neutrinoColor;
    const data = this.img.data;
    const d = [0, 0, 0];
    for (let j = 0; j < bh; j++) {
      const y = (1 - (2 * (j + 0.5)) / bh) * tanY;
      for (let i = 0; i < bw; i++) {
        const x = ((2 * (i + 0.5)) / bw - 1) * tanX;
        d[0] = fwd[0] + x * right[0] + y * up[0];
        d[1] = fwd[1] + x * right[1] + y * up[1];
        d[2] = fwd[2] + x * right[2] + y * up[2];
        const n = Math.hypot(d[0], d[1], d[2]);
        d[0] /= n;
        d[1] /= n;
        d[2] /= n;
        let p = 0;
        for (const s of srcs) {
          if (s.unit[0] * d[0] + s.unit[1] * d[1] + s.unit[2] * d[2] < s.cosCut) continue;
          p += peak ? sourcePeak(s, d, sigma) : sourcePixelFlux(s, d, pixSolid, sigma);
        }
        if (surface) p /= pixSolid;
        if (bgFn) p += bgFn(d);
        if (opUp && opUp[0] * d[0] + opUp[1] * d[1] + opUp[2] * d[2] < 0) p = 0;
        if (gUp && gUp[0] * d[0] + gUp[1] * d[1] + gUp[2] * d[2] < 0) p += gFlux;
        const [r, gg, b] = colorOf(levelOf(p));
        const k = (j * bw + i) * 4;
        data[k] = r;
        data[k + 1] = gg;
        data[k + 2] = b;
        data[k + 3] = 255;
      }
    }
    bg.putImageData(this.img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
  }
}
