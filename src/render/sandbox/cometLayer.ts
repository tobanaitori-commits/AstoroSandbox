import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import { AU_KM } from '../../physics/cometImpact';
import { displayFromSurfaceFlux, hgRelative, surfaceFluxPerArcsec2, ION_SCALE_KM, type CometModel, type TailPoint } from '../../physics/cometTail';
import { AU, KM } from '../../world/units';

/**
 * sandbox の彗星の描画（ADR 0032）：コマ（画面に向いた四角、1/ρ の広がり）と尾（曲線に沿った帯）。
 *
 * 座標系：sandboxScene と同じ浮動原点（カメラが原点、長さは注視距離で割り、遠方は対数的に縮める）。
 * 明るさは面輝度を深宇宙天体と同じ換算で表示の値にする（cometTail.displayFromSurfaceFlux）。全天の背景と同じ係数 SKY_GAIN を掛ける。
 * 尾は光学的に薄いので、帯の面輝度 = 線密度 / (√(2π) σ) を、視線と尾のなす角 ψ で 1/sin ψ 倍する（柱の長さ）[APPROXIMATION]。
 * 塵（コマの塵の分と塵の尾）は散乱角でヘニー・グリーンスタイン（g = 0.6）の前方散乱を掛ける。
 * 色（輝度 1 に規格化）：塵 = 恒星の黒体色をわずかに赤く（塵の反射は太陽光よりやや赤い）、イオン尾 = CO⁺ の 420 nm 付近の青、
 * コマのガス = C₂ のスワン帯の緑（どれも観測の色）[ESTABLISHED の色・ILLUSTRATIVE の混ぜ方]。
 */

export interface CometRenderInput {
  /** 核の位置（ワールド、R☉） */
  pos: Float64Vec3;
  /** 照らす恒星の位置（ワールド）と有効温度 */
  starPos: Float64Vec3;
  starTeffK: number;
  model: CometModel;
  /** 世界の時刻 [s]（イオン尾の筋が外へ流れる） */
  timeSec: number;
}

export const MAX_COMETS = 4;
/** sandboxScene の全天背景の係数 uSkyGain と同じ */
const SKY_GAIN = 0.4;
/** 1/sin ψ の上限（尾を真正面から見るとき） */
const MAX_FORESHORTEN = 10;
/** 帯の最小の半幅 [px]（細すぎる帯はちらつくので広げ、明るさを同じ割合で下げる） */
const MIN_HALF_PX = 1.5;
/** イオン尾の筋の外へ流れる速さ [km/s]（観測される尾の構造の動き、数十〜数百 km/s）[APPROXIMATION] */
const ION_FLOW_KMS = 150;

const LUM = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const unitLum = (r: number, g: number, b: number) => {
  const c = new THREE.Color(r, g, b);
  return c.multiplyScalar(1 / Math.max(LUM(c), 1e-9));
};
const ION_COLOR = unitLum(0.22, 0.42, 1.0);
const GAS_COLOR = unitLum(0.45, 1.0, 0.55);

export const cometVertex = /* glsl */ `
in vec3 aAxis;
in float aSide;
in float aHalf;
in vec3 aColor;
in float aS;
out float vSide;
out vec3 vColor;
out float vS;
void main() {
  vSide = aSide;
  vColor = aColor;
  vS = aS;
  vec3 p = position + aAxis * aSide * aHalf;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export function cometTailFragment(header: string): string {
  return /* glsl */ `
${header}
uniform float uIonPhase;
in float vSide;
in vec3 vColor;
in float vS;
float h11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = h11(i.x + 57.0 * i.y);
  float b = h11(i.x + 1.0 + 57.0 * i.y);
  float c = h11(i.x + 57.0 * (i.y + 1.0));
  float d = h11(i.x + 1.0 + 57.0 * (i.y + 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
  // 帯の断面はガウス（半幅 = 3σ）
  float g = exp(-4.5 * vSide * vSide);
  float m = 1.0;
  if (vS >= 0.0) {
    // イオン尾の筋（磁力線に沿った細い線）と、外へ流れる濃淡 [APPROXIMATION]
    float rays = vnoise(vec2(vSide * 7.0, 0.7 * vS - 0.3 * uIonPhase));
    float knots = vnoise(vec2(vSide * 2.0 + 13.0, 3.0 * (vS - uIonPhase)));
    m = 0.45 + 0.75 * rays * (0.6 + 0.8 * knots);
  }
  fragColor = sbOutput(vColor * g * m, 1.0);
}
`;
}

export function comaFragment(header: string): string {
  return /* glsl */ `
${header}
uniform vec3 uColor;
// uAmp：ρ = R のときの 1/x の係数（表示の値）、uPxFrac：1 画素 / R
uniform float uAmp;
uniform float uPxFrac;
in vec2 vUv;
void main() {
  float x = length(vUv) * 3.0;
  if (x >= 3.0) discard;
  float s = uAmp / max(x, uPxFrac) * exp(-x * x);
  fragColor = sbOutput(uColor * s, 1.0);
}
`;
}

interface CometSlot {
  coma: THREE.Mesh;
  comaU: { uCenter: { value: THREE.Vector3 }; uSize: { value: number }; uColor: { value: THREE.Color }; uAmp: { value: number }; uPxFrac: { value: number } };
  tail: THREE.Mesh;
  tailU: { uIonPhase: { value: number } };
  attrs: Record<'position' | 'aAxis' | 'aColor', THREE.BufferAttribute> & Record<'aSide' | 'aHalf' | 'aS', THREE.BufferAttribute>;
  capacity: number;
}

type ToView = (p: readonly number[], out: THREE.Vector3) => number;

/** 曲線ごとの点の数の上限（cometTail の DUST_SAMPLES・ION_SAMPLES より多く） */
const MAX_POINTS_PER_CURVE = 40;
const MAX_CURVES = 8;

export class CometLayer {
  readonly group = new THREE.Group();
  private readonly slots: CometSlot[] = [];

  constructor(
    make: (vs: string, fs: string, u: Record<string, THREE.IUniform>, extra?: THREE.ShaderMaterialParameters) => THREE.ShaderMaterial,
    billboardVertex: string,
    header: string,
    quad: THREE.BufferGeometry,
    geometries: THREE.BufferGeometry[],
  ) {
    const vertsPerCurve = MAX_POINTS_PER_CURVE * 2;
    const capacity = MAX_CURVES * vertsPerCurve;
    const index: number[] = [];
    for (let c = 0; c < MAX_CURVES; c++) {
      for (let k = 0; k < MAX_POINTS_PER_CURVE - 1; k++) {
        const a = c * vertsPerCurve + 2 * k;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    for (let i = 0; i < MAX_COMETS; i++) {
      const comaU = {
        uCenter: { value: new THREE.Vector3() },
        uSize: { value: 1 },
        uColor: { value: new THREE.Color() },
        uAmp: { value: 0 },
        uPxFrac: { value: 0.01 },
      };
      const coma = new THREE.Mesh(quad, make(billboardVertex, comaFragment(header), comaU));
      coma.frustumCulled = false;
      coma.renderOrder = 3;
      const geo = new THREE.BufferGeometry();
      const mk = (n: number) => {
        const a = new THREE.BufferAttribute(new Float32Array(capacity * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        return a;
      };
      const attrs = { position: mk(3), aAxis: mk(3), aColor: mk(3), aSide: mk(1), aHalf: mk(1), aS: mk(1) };
      for (const [k, a] of Object.entries(attrs)) geo.setAttribute(k, a);
      geo.setIndex(index);
      geo.setDrawRange(0, 0);
      geometries.push(geo);
      const tailU = { uIonPhase: { value: 0 } };
      // 帯の三角形の向きは視線によって変わるので両面とも描く
      const tail = new THREE.Mesh(geo, make(cometVertex, cometTailFragment(header), tailU, { side: THREE.DoubleSide }));
      tail.frustumCulled = false;
      tail.renderOrder = 2;
      this.group.add(tail, coma);
      this.slots.push({ coma, comaU, tail, tailU, attrs, capacity });
    }
  }

  update(comets: readonly CometRenderInput[], camPos: Float64Vec3, pixelAngle: number, toView: ToView): void {
    const tmp = new THREE.Vector3();
    this.slots.forEach((slot, i) => {
      const c = comets[i];
      slot.coma.visible = slot.tail.visible = !!c;
      if (!c) return;
      const m = c.model;
      const [br, bg, bb] = blackbodyLinearRgb(c.starTeffK);
      const dustColor = unitLum(br, bg * 0.97, bb * 0.88);

      // ── コマ ──
      const kc = toView(c.pos, tmp);
      const centerView = tmp.clone();
      const distView = centerView.length();
      const pxView = pixelAngle * distView;
      const Rview = m.comaRadiusKm * KM * kc;
      const cosScatterHead = scatterCos(c.starPos, c.pos, camPos);
      const phase = hgRelative(cosScatterHead);
      const fluxEff = m.headFlux1Au * ((1 - m.dust) + m.dust * phase);
      const Rkm = m.comaRadiusKm;
      // ρ = R での 1/x の係数：F / (π^1.5 R²) [光度/km²] を表示の値に
      let amp = displayFromSurfaceFlux(surfaceFluxPerArcsec2(fluxEff / (Math.PI ** 1.5 * Rkm * Rkm))) * SKY_GAIN;
      let Rdraw = Rview;
      if (Rdraw < 2 * pxView) {
        // 2 画素より小さいコマは 2 画素に広げ、全体の明るさを保つ（形が同じなら光度 ∝ amp R²）
        amp *= (Rview / (2 * pxView)) ** 2;
        Rdraw = 2 * pxView;
      }
      slot.comaU.uCenter.value.copy(centerView);
      slot.comaU.uSize.value = 3 * Rdraw;
      slot.comaU.uAmp.value = amp;
      slot.comaU.uPxFrac.value = Math.min(1, pxView / Math.max(Rdraw, 1e-30));
      const comaColor = GAS_COLOR.clone().multiplyScalar((1 - m.dust) / Math.max(1 - m.dust + m.dust * phase, 1e-9))
        .add(dustColor.clone().multiplyScalar((m.dust * phase) / Math.max(1 - m.dust + m.dust * phase, 1e-9)));
      slot.comaU.uColor.value.copy(comaColor);

      // ── 尾 ──
      const curves: { pts: TailPoint[]; dust: boolean }[] = [...m.dustCurves.map((d) => ({ pts: d.points, dust: true })), { pts: m.ion.points, dust: false }];
      const A = slot.attrs;
      const pos = A.position.array as Float32Array;
      const axis = A.aAxis.array as Float32Array;
      const col = A.aColor.array as Float32Array;
      const side = A.aSide.array as Float32Array;
      const half = A.aHalf.array as Float32Array;
      const sArr = A.aS.array as Float32Array;
      side.fill(0);
      half.fill(0);
      col.fill(0);
      let maxCurve = 0;
      curves.slice(0, MAX_CURVES).forEach((cv, ci) => {
        const n = Math.min(cv.pts.length, MAX_POINTS_PER_CURVE);
        maxCurve = ci + 1;
        const world = cv.pts.slice(0, n).map((p) => [c.pos[0] + p.offsetAu[0] * AU, c.pos[1] + p.offsetAu[1] * AU, c.pos[2] + p.offsetAu[2] * AU]);
        for (let k = 0; k < n; k++) {
          const p = cv.pts[k];
          const a = world[Math.max(k - 1, 0)];
          const b = world[Math.min(k + 1, n - 1)];
          const tvec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const segKm = (Math.hypot(...tvec) / KM) / (k === 0 || k === n - 1 ? 1 : 2);
          const tl = Math.hypot(...tvec) || 1;
          const t = tvec.map((x) => x / tl);
          const w = world[k];
          const eRaw = [w[0] - camPos[0], w[1] - camPos[1], w[2] - camPos[2]];
          const el = Math.hypot(...eRaw) || 1;
          const e = eRaw.map((x) => x / el);
          const ax = [t[1] * e[2] - t[2] * e[1], t[2] * e[0] - t[0] * e[2], t[0] * e[1] - t[1] * e[0]];
          const sinPsi = Math.hypot(...ax);
          const axn = sinPsi > 1e-6 ? ax.map((x) => x / sinPsi) : perpendicular(e);
          const kv = toView(w, tmp);
          const pxV = pixelAngle * tmp.length();
          const sigmaView = p.sigmaKm * KM * kv;
          let h = 3 * sigmaView;
          let gain = 1;
          if (h < MIN_HALF_PX * pxV) {
            gain = h / (MIN_HALF_PX * pxV);
            h = MIN_HALF_PX * pxV;
          }
          // 面輝度：線密度 / (√(2π) σ) / sin ψ
          const lambda = segKm > 0 ? p.flux / segKm : 0;
          const column = lambda / (Math.sqrt(2 * Math.PI) * p.sigmaKm) / Math.max(sinPsi, 1 / MAX_FORESHORTEN);
          let disp = displayFromSurfaceFlux(surfaceFluxPerArcsec2(column)) * SKY_GAIN * gain;
          if (cv.dust) disp *= hgRelative(scatterCos(c.starPos, w, camPos));
          // 核の近くの点はコマに埋もれるので端を消す（帯の始まりの四角い角を出さない）
          const startFade = Math.min(1, (p.sKm / Math.max(m.comaRadiusKm, 1)) * 0.7);
          disp *= startFade;
          const color = cv.dust ? dustColor : ION_COLOR;
          for (let sd = 0; sd < 2; sd++) {
            const v = (ci * MAX_POINTS_PER_CURVE + k) * 2 + sd;
            pos.set([tmp.x, tmp.y, tmp.z], 3 * v);
            axis.set(axn, 3 * v);
            col.set([color.r * disp, color.g * disp, color.b * disp], 3 * v);
            side[v] = sd === 0 ? -1 : 1;
            half[v] = h;
            sArr[v] = cv.dust ? -1 : p.sKm / ION_SCALE_KM;
          }
        }
        // 使わない点は前の点に重ねて幅 0（三角形がつぶれる）
        for (let k = n; k < MAX_POINTS_PER_CURVE; k++) {
          for (let sd = 0; sd < 2; sd++) {
            const v = (ci * MAX_POINTS_PER_CURVE + k) * 2 + sd;
            const last = (ci * MAX_POINTS_PER_CURVE + n - 1) * 2 + sd;
            pos.copyWithin(3 * v, 3 * last, 3 * last + 3);
            half[v] = 0;
          }
        }
      });
      for (const a of Object.values(A)) a.needsUpdate = true;
      slot.tail.geometry.setDrawRange(0, maxCurve * (MAX_POINTS_PER_CURVE - 1) * 6);
      slot.tailU.uIonPhase.value = (ION_FLOW_KMS * c.timeSec) / ION_SCALE_KM;
    });
  }
}

/** 散乱角の余弦：恒星 → 点（入射）と 点 → カメラ（散乱）の内積。1 で前方散乱 */
function scatterCos(star: readonly number[], p: readonly number[], cam: readonly number[]): number {
  const i = [p[0] - star[0], p[1] - star[1], p[2] - star[2]];
  const o = [cam[0] - p[0], cam[1] - p[1], cam[2] - p[2]];
  const li = Math.hypot(...i) || 1;
  const lo = Math.hypot(...o) || 1;
  return (i[0] * o[0] + i[1] * o[1] + i[2] * o[2]) / (li * lo);
}

function perpendicular(e: number[]): number[] {
  const a = Math.abs(e[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const c = [e[1] * a[2] - e[2] * a[1], e[2] * a[0] - e[0] * a[2], e[0] * a[1] - e[1] * a[0]];
  const l = Math.hypot(...c);
  return c.map((x) => x / l);
}

export { AU_KM };
