import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import { SOLAR_TEFF_K } from '../../physics/stellarEvolution';
import { MAX_BODIES, type BodyClass } from '../../world/bodies';
import { AU } from '../../world/units';
import { MAX_LENSES, lensSkyFragment, lensSkyVertex } from '../nbody/nbodyShaders';
import {
  MAX_LIGHTS,
  HEADER,
  billboardVertex,
  bodyFragment,
  bodyVertex,
  glowFragment,
  lineFragment,
  lineVertex,
  handleFragment,
  ringFragment,
  debrisVertex,
  debrisFragment,
} from './sandboxShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';
import { gridRings } from './distanceGrid';
import { CometLayer, type CometRenderInput } from './cometLayer';

/**
 * sandbox のラスタ描画（ADR 0016 §2.7）。HdrPostPipeline.sceneTarget へ描く。
 *
 * 座標系：浮動原点（カメラが原点）。長さはカメラの注視距離 S で割った値にする（シーンの大きさによらず深度の精度を保つ）。
 * S の 10³ 倍より遠い天体は、距離を対数的に縮め、半径も同じ割合で縮める（見かけの角度と前後の順は保つ）。
 * 表示は update() に渡す状態だけで決まる。
 */

export interface SandboxRenderBody {
  id: number;
  cls: BodyClass;
  /** ワールド座標（R☉） */
  pos: Float64Vec3;
  /** 実際の半径（R☉） */
  radius: number;
  teffK: number | null;
  /** 軌跡（ワールド座標の xyz を古い順に） */
  trail: readonly number[];
  /** 軌道の線（親の天体のまわりの接触軌道、ワールド座標の xyz。ユーザーの要望 2026-12-12）。なければ空 */
  orbit?: readonly number[];
  /** カーソルの下（一覧・画面）：黄色の輪と 3 倍明るい軌道（ユーザーの要望 2026-12-12） */
  highlight?: boolean;
}

export interface SandboxFrame {
  bodies: readonly SandboxRenderBody[];
  /** カメラの位置（ワールド） */
  camPos: Float64Vec3;
  /** 注視距離（R☉）。描画の長さの単位 */
  scale: number;
  /** 1 画素の角度 [rad] */
  pixelAngle: number;
  /** 見やすく（画面上の最小の大きさを保つ）[ILLUSTRATIVE] */
  exaggerate: boolean;
  /**
   * 見やすくするときの最小の半径 [画素]（既定 MIN_BODY_PX）と、恒星も大きくするか（既定 true）。近接描画の背景のキューブマップ
   * （1 画素 0.18°）に焼くときは、恒星を実際の大きさ・ほかを 1 画素にする：4 画素（0.7°）に広げた太陽が角ばった白いかたまり、
   * 手前の月が黒い四角に見えた（ユーザーの指摘 2026-12-12）
   */
  minBodyPx?: number;
  exaggerateStars?: boolean;
  selectedId: number | null;
  /** 位置の目印の輪（BH・時計・小さく見える天体）を描くか。省略時は描く。近接描画の背景（実際の空）では描かない */
  markers?: boolean;
  /** 置く面の格子（中心・法線・目盛りの基準の長さ） */
  grid: { center: Float64Vec3; normal: Float64Vec3; step: number } | null;
  band: number;
  bandTheta: number;
  /** 彗星のコマと尾（ADR 0032）。核の位置・照らす恒星・形と明るさ */
  comets?: readonly CometRenderInput[];
  /** 潮汐破壊の破片（ADR 0044 §4）：ワールド座標の xyz を並べた配列と個数、BH の位置と近点距離（近いほど熱く描く） */
  debris?: readonly { pos: Float64Array; n: number; host: Float64Vec3; rp: number }[];
}

/** 破片の点の数の上限 */
const DEBRIS_CAPACITY = 12000;

/**
 * 描く天体の枠の上限 = 天体の上限（MAX_BODIES）。前は 32 で、今の太陽系（約 80 個）の 33 個目より後（小惑星・彗星・探査機）が
 * 3D で描かれず、軌道・軌跡・輪も出なかった（ユーザーの指摘 2026-12-12、ADR 0055 追記 5）。枠は要るときに足す（最初は INITIAL_SLOTS）
 */
export const MAX_SLOTS = MAX_BODIES;
const INITIAL_SLOTS = 32;
const TRAIL_CAPACITY = 1024;
/** 軌道の線の点の数の上限（輪は 256 区間 + 閉じる 1 点） */
export const ORBIT_CAPACITY = 257;
const COMPRESS_FROM = 1e3;
/** 見やすくするときの最小の半径 [px] */
const MIN_BODY_PX = 4;
const PROBE_PX = 5;
/** ◆ のハンドルの半分の大きさ [px] */
const HANDLE_PX = 7;
const GRID_RINGS = 7;
const GRID_SEGMENTS = 128;
const GRID_SPOKES = 12;

const CLASS_COLOR: Partial<Record<BodyClass, THREE.Color>> = {
  black_hole: new THREE.Color(1.0, 0.62, 0.3),
  planet: new THREE.Color(0.55, 0.75, 1.0),
  probe: new THREE.Color(0.35, 0.95, 1.0),
  comet: new THREE.Color(0.6, 0.95, 0.85),
};

/** 軌道の線の色。距離の目盛りの円（0.16, 0.24, 0.34 の青）と重ならない色にする */
const ORBIT_COLOR: Partial<Record<BodyClass, THREE.Color>> = {
  planet: new THREE.Color(0.5, 0.38, 0.18),
  comet: new THREE.Color(0.22, 0.42, 0.28),
  probe: new THREE.Color(0.14, 0.4, 0.42),
  black_hole: new THREE.Color(0.5, 0.3, 0.15),
};

interface Slot {
  body: THREE.Mesh;
  bodyU: Record<string, THREE.IUniform>;
  glow: THREE.Mesh;
  glowU: Record<string, THREE.IUniform>;
  ring: THREE.Mesh;
  ringU: Record<string, THREE.IUniform>;
  trail: THREE.Line;
  trailPos: THREE.BufferAttribute;
  trailFade: THREE.BufferAttribute;
  trailU: Record<string, THREE.IUniform>;
  orbit: THREE.Line;
  orbitPos: THREE.BufferAttribute;
  orbitU: Record<string, THREE.IUniform>;
}

/** 黒体の色（最大の成分を 1 に） */
function chroma(teffK: number): THREE.Color {
  const [r, g, b] = blackbodyLinearRgb(teffK);
  const m = Math.max(r, g, b, 1e-9);
  return new THREE.Color(r / m, g / m, b / m);
}

export class SandboxScene {
  readonly scene = new THREE.Scene();
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uEncodeLdr: { value: 0 },
  };
  private readonly pixelAngle = { value: 0.001 };
  private readonly bandTheta = { value: 26000 };
  private readonly lenses = Array.from({ length: MAX_LENSES }, () => new THREE.Vector4());
  private readonly slots: Slot[] = [];
  private sphere!: THREE.SphereGeometry;
  private quad!: THREE.PlaneGeometry;
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly gridPos: THREE.BufferAttribute;
  private readonly gridFade: THREE.BufferAttribute;
  private readonly grid: THREE.LineSegments;
  /** 選んだ天体の ◆ のハンドル（ドラッグでつかむ所、ADR 0017 §2.2）[ILLUSTRATIVE] */
  private readonly handle: THREE.Mesh;
  private readonly handleU: Record<string, THREE.IUniform>;
  private readonly comets: CometLayer;
  private readonly debris: THREE.Points;
  private readonly debrisPos: THREE.BufferAttribute;
  private readonly debrisHeat: THREE.BufferAttribute;

  constructor(
    noise: THREE.Data3DTexture,
    blackbody: THREE.DataTexture,
    skyCube: THREE.CubeTexture,
    skyCubeLdr: boolean,
    private readonly encodeLdr: boolean,
  ) {
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;

    // 全天背景と BH のレンズ（nbody-lab と同じ弱場の重ね合わせ）
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 48),
      this.material(
        lensSkyVertex,
        lensSkyFragment,
        {
          uSkyCube: { value: skyCube },
          // 実在の星表（ADR 0028）
          ...skyCatalogUniforms,
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uBandTheta: this.bandTheta,
          uSkyGain: { value: 0.4 },
          uBh: { value: this.lenses },
          uRimGain: { value: 0.35 },
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
    );
    this.geometries.push(sky.geometry);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.scene.add(sky);

    // 置く面の格子
    const gridVerts = GRID_RINGS * GRID_SEGMENTS * 2 + GRID_SPOKES * 2;
    this.gridPos = new THREE.BufferAttribute(new Float32Array(3 * gridVerts), 3);
    this.gridFade = new THREE.BufferAttribute(new Float32Array(gridVerts), 1);
    this.gridPos.setUsage(THREE.DynamicDrawUsage);
    this.gridFade.setUsage(THREE.DynamicDrawUsage);
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', this.gridPos);
    gridGeo.setAttribute('aFade', this.gridFade);
    this.geometries.push(gridGeo);
    this.grid = new THREE.LineSegments(
      gridGeo,
      this.additive(lineVertex, lineFragment, { uColor: { value: new THREE.Color(0.16, 0.24, 0.34) } }),
    );
    this.grid.frustumCulled = false;
    this.grid.renderOrder = 1;
    this.scene.add(this.grid);

    const sphere = new THREE.SphereGeometry(1, 64, 40);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometries.push(sphere, quad);
    this.sphere = sphere;
    this.quad = quad;
    for (let i = 0; i < INITIAL_SLOTS; i++) this.addSlot();
    this.handleU = { uCenter: { value: new THREE.Vector3() }, uSize: { value: 1 }, uColor: { value: new THREE.Color(1.5, 1.5, 1.5) } };
    this.handle = new THREE.Mesh(quad, this.additive(billboardVertex, handleFragment, this.handleU, { depthTest: false }));
    this.handle.frustumCulled = false;
    this.handle.renderOrder = 5;
    this.handle.visible = false;
    this.scene.add(this.handle);
    // 彗星（加算。惑星の後ろに隠れるよう深度は見る）
    this.comets = new CometLayer((vs, fs, u, extra) => this.additive(vs, fs, u, extra), HEADER, this.geometries);
    this.scene.add(this.comets.group);
    // 潮汐破壊の破片（星の物質。色は太陽の光球の色、BH に戻ると青白く）[ILLUSTRATIVE]
    this.debrisPos = new THREE.BufferAttribute(new Float32Array(3 * DEBRIS_CAPACITY), 3);
    this.debrisHeat = new THREE.BufferAttribute(new Float32Array(DEBRIS_CAPACITY), 1);
    this.debrisPos.setUsage(THREE.DynamicDrawUsage);
    this.debrisHeat.setUsage(THREE.DynamicDrawUsage);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', this.debrisPos);
    dg.setAttribute('aHeat', this.debrisHeat);
    dg.setDrawRange(0, 0);
    this.geometries.push(dg);
    this.debris = new THREE.Points(
      dg,
      this.additive(debrisVertex, debrisFragment, {
        uSize: { value: 2.0 },
        uColor: { value: chroma(SOLAR_TEFF_K) },
        uHot: { value: chroma(30000) },
        uIntensity: { value: 0.6 },
      }),
    );
    this.debris.frustumCulled = false;
    this.debris.renderOrder = 2;
    this.scene.add(this.debris);
  }

  private updateDebris(s: SandboxFrame): void {
    const tmp = new THREE.Vector3();
    const pos = this.debrisPos.array as Float32Array;
    const heat = this.debrisHeat.array as Float32Array;
    let k = 0;
    for (const d of s.debris ?? []) {
      for (let i = 0; i < d.n && k < DEBRIS_CAPACITY; i++, k++) {
        this.toView(d.pos, s.camPos, s.scale, tmp, 3 * i);
        pos[3 * k] = tmp.x;
        pos[3 * k + 1] = tmp.y;
        pos[3 * k + 2] = tmp.z;
        const r = Math.hypot(d.pos[3 * i] - d.host[0], d.pos[3 * i + 1] - d.host[1], d.pos[3 * i + 2] - d.host[2]);
        heat[k] = Math.min(1, Math.max(0, (3 * d.rp - r) / (2 * d.rp)));
      }
    }
    this.debris.geometry.setDrawRange(0, k);
    this.debrisPos.needsUpdate = true;
    this.debrisHeat.needsUpdate = true;
  }

  /** ワールド座標 → 描画座標（カメラが原点、注視距離で割り、遠方は対数的に縮める）。戻り値の k は半径に掛ける倍率 */
  private toView(p: Float64Vec3 | ArrayLike<number>, camPos: Float64Vec3, scale: number, out: THREE.Vector3, offset = 0): number {
    const x = (p[offset] - camPos[0]) / scale;
    const y = (p[offset + 1] - camPos[1]) / scale;
    const z = (p[offset + 2] - camPos[2]) / scale;
    const d = Math.hypot(x, y, z);
    let k = 1 / scale;
    let f = 1;
    if (d > COMPRESS_FROM) {
      f = (COMPRESS_FROM * (1 + Math.log(d / COMPRESS_FROM) / 4)) / d;
      k *= f;
    }
    out.set(x * f, y * f, z * f);
    return k;
  }

  /** 天体 1 つ分の描く枠（球・光・輪・軌跡・軌道）を足す。シェーダーは枠どうしで同じなので、コンパイルは 1 回 */
  private addSlot(): void {
    const bodyU = {
      uKind: { value: 0 },
      uColor: { value: new THREE.Color() },
      uLightDir: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
      uLightColor: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    };
    const body = new THREE.Mesh(this.sphere, this.material(bodyVertex, bodyFragment, bodyU));
    body.frustumCulled = false;
    body.renderOrder = 0;
    const glowU = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 1 },
      uColor: { value: new THREE.Color() },
      uIntensity: { value: 0 },
    };
    const glow = new THREE.Mesh(this.quad, this.additive(billboardVertex, glowFragment, glowU));
    glow.frustumCulled = false;
    glow.renderOrder = 3;
    const ringU = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 1 },
      uColor: { value: new THREE.Color() },
      uInner: { value: 0.8 },
      uFill: { value: 0 },
    };
    const ring = new THREE.Mesh(this.quad, this.additive(billboardVertex, ringFragment, ringU, { depthTest: false }));
    ring.frustumCulled = false;
    ring.renderOrder = 4;
    const trailPos = new THREE.BufferAttribute(new Float32Array(3 * TRAIL_CAPACITY), 3);
    const trailFade = new THREE.BufferAttribute(new Float32Array(TRAIL_CAPACITY), 1);
    trailPos.setUsage(THREE.DynamicDrawUsage);
    trailFade.setUsage(THREE.DynamicDrawUsage);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', trailPos);
    tg.setAttribute('aFade', trailFade);
    tg.setDrawRange(0, 0);
    this.geometries.push(tg);
    const trailU = { uColor: { value: new THREE.Color() } };
    const trail = new THREE.Line(tg, this.additive(lineVertex, lineFragment, trailU));
    trail.frustumCulled = false;
    trail.renderOrder = 2;
    // 軌道の線：明るさ一定（軌跡より淡い）
    const orbitPos = new THREE.BufferAttribute(new Float32Array(3 * ORBIT_CAPACITY), 3);
    orbitPos.setUsage(THREE.DynamicDrawUsage);
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', orbitPos);
    og.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array(ORBIT_CAPACITY).fill(1), 1));
    og.setDrawRange(0, 0);
    this.geometries.push(og);
    const orbitU = { uColor: { value: new THREE.Color() } };
    const orbit = new THREE.Line(og, this.additive(lineVertex, lineFragment, orbitU));
    orbit.frustumCulled = false;
    orbit.renderOrder = 1;
    this.scene.add(body, glow, ring, trail, orbit);
    this.slots.push({ body, bodyU, glow, glowU, ring, ringU, trail, trailPos, trailFade, trailU, orbit, orbitPos, orbitU });
  }

  update(s: SandboxFrame): void {
    // 天体が枠より多ければ枠を足す（上限 MAX_SLOTS）
    while (this.slots.length < Math.min(MAX_SLOTS, s.bodies.length)) this.addSlot();
    this.updateDebris(s);
    this.pixelAngle.value = s.pixelAngle;
    this.bandTheta.value = s.bandTheta;
    this.shared.uBand.value = s.band;
    const tmp = new THREE.Vector3();

    // 光源（光る天体）：惑星の照明に使う
    const lights = s.bodies
      .filter((b) => b.teffK !== null && b.radius > 0)
      .map((b) => ({ b, L: b.radius * b.radius * (b.teffK! / SOLAR_TEFF_K) ** 4, color: chroma(b.teffK!) }));

    // BH のレンズ：見かけの r_s/d が大きい順に MAX_LENSES 個
    for (const l of this.lenses) l.set(0, 0, 0, 0);
    s.bodies
      .filter((b) => b.cls === 'black_hole')
      .map((b) => ({
        b,
        w: b.radius / Math.max(Math.hypot(b.pos[0] - s.camPos[0], b.pos[1] - s.camPos[1], b.pos[2] - s.camPos[2]), 1e-30),
      }))
      .sort((a, b) => b.w - a.w)
      .slice(0, MAX_LENSES)
      .forEach(({ b }, i) => {
        const k = this.toView(b.pos, s.camPos, s.scale, tmp);
        this.lenses[i].set(tmp.x, tmp.y, tmp.z, b.radius * k);
      });

    this.handle.visible = false;
    this.slots.forEach((slot, i) => {
      const b = s.bodies[i];
      const visible = !!b;
      slot.body.visible = slot.glow.visible = slot.ring.visible = slot.trail.visible = visible;
      const orb = b?.orbit ?? [];
      slot.orbit.visible = orb.length >= 6;
      if (!b) return;
      if (orb.length >= 6) {
        const m = Math.min(ORBIT_CAPACITY, Math.floor(orb.length / 3));
        const op = slot.orbitPos.array as Float32Array;
        for (let q = 0; q < m; q++) {
          this.toView(orb, s.camPos, s.scale, tmp, 3 * q);
          op[3 * q] = tmp.x;
          op[3 * q + 1] = tmp.y;
          op[3 * q + 2] = tmp.z;
        }
        slot.orbitPos.needsUpdate = true;
        slot.orbit.geometry.setDrawRange(0, m);
        const oc = slot.orbitU.uColor.value as THREE.Color;
        // 距離の目盛り（青）と見分けられるよう、軌道は種類ごとの暖かい色で少し明るく（ユーザーの指摘 2026-12-12）
        oc.copy(ORBIT_COLOR[b.cls] ?? ORBIT_COLOR.planet!);
        if (b.highlight) oc.multiplyScalar(3);
      }
      const k = this.toView(b.pos, s.camPos, s.scale, tmp);
      const dist = tmp.length();
      const pxWorld = s.pixelAngle * dist; // 1 画素の大きさ（描画の長さ）
      const rReal = b.radius * k;
      let r = rReal;
      // 彗星の核（数 km）は大きく見せない（コマが目印）
      if (s.exaggerate && b.cls !== 'probe' && b.cls !== 'comet' && (s.exaggerateStars !== false || b.teffK === null)) r = Math.max(r, (s.minBodyPx ?? MIN_BODY_PX) * pxWorld);
      slot.body.position.copy(tmp);
      slot.body.scale.setScalar(Math.max(r, 1e-12));
      slot.body.visible = b.cls !== 'probe' && r > 0.3 * pxWorld;

      const bu = slot.bodyU;
      if (b.cls === 'black_hole') bu.uKind.value = 2;
      else if (b.teffK !== null) {
        bu.uKind.value = 0;
        (bu.uColor.value as THREE.Color).copy(chroma(b.teffK)).multiplyScalar(3);
      } else {
        bu.uKind.value = 1;
        // 岩石惑星（地球の 2 倍未満）は青灰色、それより大きいものは淡い黄褐色、彗星の核は暗い（アルベド約 0.04）[ILLUSTRATIVE]
        (bu.uColor.value as THREE.Color).set(b.cls === 'comet' ? 0x262420 : b.radius < 2 * 0.009158 ? 0x7d93ad : 0xc9b48f);
        const dirs = bu.uLightDir.value as THREE.Vector3[];
        const cols = bu.uLightColor.value as THREE.Vector3[];
        const ranked = lights
          .filter((l) => l.b.id !== b.id)
          .map((l) => {
            const dx = l.b.pos[0] - b.pos[0];
            const dy = l.b.pos[1] - b.pos[1];
            const dz = l.b.pos[2] - b.pos[2];
            const d = Math.hypot(dx, dy, dz);
            return { l, d, dir: [dx / d, dy / d, dz / d], flux: l.L / (d / AU) ** 2 };
          })
          .sort((a, c) => c.flux - a.flux);
        for (let q = 0; q < MAX_LIGHTS; q++) {
          const e = ranked[q];
          if (!e || !(e.d > 0)) {
            cols[q].set(0, 0, 0);
            continue;
          }
          dirs[q].set(e.dir[0], e.dir[1], e.dir[2]);
          const gain = Math.min(4, Math.sqrt(e.flux));
          cols[q].set(e.l.color.r * gain, e.l.color.g * gain, e.l.color.b * gain);
        }
      }

      // 目印の光：光る天体は色の光、時計は水色の点
      const gu = slot.glowU;
      (gu.uCenter.value as THREE.Vector3).copy(tmp);
      if (b.cls === 'probe') {
        gu.uSize.value = PROBE_PX * 2 * pxWorld;
        (gu.uColor.value as THREE.Color).copy(CLASS_COLOR.probe!);
        gu.uIntensity.value = 2.5;
      } else if (b.teffK !== null) {
        gu.uSize.value = Math.max(r * 3, 10 * pxWorld);
        (gu.uColor.value as THREE.Color).copy(chroma(b.teffK));
        gu.uIntensity.value = rReal < 3 * pxWorld ? 2 : 0.6;
      } else {
        gu.uIntensity.value = 0;
      }

      // 輪：選んだ天体は白、BH・時計と（実際の大きさが）小さく見える天体には種類の色の輪（位置の目印。背景の星と見分ける）
      const ru = slot.ringU;
      (ru.uCenter.value as THREE.Vector3).copy(tmp);
      const selected = b.id === s.selectedId;
      if (selected) {
        (this.handleU.uCenter.value as THREE.Vector3).copy(tmp);
        this.handleU.uSize.value = HANDLE_PX * pxWorld;
        this.handle.visible = true;
      }
      const small = rReal < 3 * pxWorld;
      const ringR = Math.max(r * 1.35, (b.cls === 'probe' ? PROBE_PX : MIN_BODY_PX) * pxWorld + 5 * pxWorld);
      ru.uSize.value = ringR;
      ru.uInner.value = 1 - (1.6 * pxWorld) / ringR;
      ru.uFill.value = 0;
      if (selected) (ru.uColor.value as THREE.Color).setRGB(1.4, 1.4, 1.4);
      else if (b.highlight) (ru.uColor.value as THREE.Color).setRGB(1.5, 1.25, 0.35);
      else if (s.markers !== false && (b.cls === 'black_hole' || b.cls === 'probe' || small)) {
        const rc = ru.uColor.value as THREE.Color;
        if (b.teffK !== null && b.cls !== 'probe') rc.copy(chroma(b.teffK));
        else rc.copy(CLASS_COLOR[b.cls] ?? CLASS_COLOR.planet!);
        rc.multiplyScalar(0.7);
      } else slot.ring.visible = false;

      // 軌跡
      const n = Math.min(TRAIL_CAPACITY, Math.floor(b.trail.length / 3));
      const start = Math.floor(b.trail.length / 3) - n;
      const pos = slot.trailPos.array as Float32Array;
      const fade = slot.trailFade.array as Float32Array;
      for (let q = 0; q < n; q++) {
        this.toView(b.trail, s.camPos, s.scale, tmp, 3 * (start + q));
        pos[3 * q] = tmp.x;
        pos[3 * q + 1] = tmp.y;
        pos[3 * q + 2] = tmp.z;
        fade[q] = n > 1 ? 0.15 + 0.85 * (q / (n - 1)) : 1;
      }
      slot.trailPos.needsUpdate = true;
      slot.trailFade.needsUpdate = true;
      slot.trail.geometry.setDrawRange(0, n);
      const tc = slot.trailU.uColor.value as THREE.Color;
      if (b.teffK !== null) tc.copy(chroma(b.teffK)).multiplyScalar(0.35);
      else tc.copy(CLASS_COLOR[b.cls] ?? CLASS_COLOR.planet!).multiplyScalar(0.35);
    });

    this.comets.update(s.comets ?? [], s.camPos, s.pixelAngle);
    this.updateGrid(s);
  }

  private updateGrid(s: SandboxFrame): void {
    const g = s.grid;
    this.grid.visible = !!g;
    if (!g) return;
    const n = g.normal;
    // 面の中の直交する 2 方向
    const a: Float64Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u0: Float64Vec3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const ul = Math.hypot(...u0);
    const u: Float64Vec3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
    const v: Float64Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const pos = this.gridPos.array as Float32Array;
    const fade = this.gridFade.array as Float32Array;
    const tmp = new THREE.Vector3();
    let w = 0;
    const put = (p: Float64Vec3, f: number) => {
      this.toView(p, s.camPos, s.scale, tmp);
      pos[3 * w] = tmp.x;
      pos[3 * w + 1] = tmp.y;
      pos[3 * w + 2] = tmp.z;
      fade[w] = f;
      w++;
    };
    const at = (rad: number, ang: number): Float64Vec3 => {
      const c = Math.cos(ang) * rad;
      const sn = Math.sin(ang) * rad;
      return [g.center[0] + c * u[0] + sn * v[0], g.center[1] + c * u[1] + sn * v[1], g.center[2] + c * u[2] + sn * v[2]];
    };
    // 表示の単位で 1・2・5 × 10^k の目盛りの円（値は重ね描きで出す、distanceGrid.ts）
    const steps = gridRings(g.step, GRID_RINGS).map((r) => r.radius);
    for (let ri = 0; ri < GRID_RINGS; ri++) {
      const rad = steps[ri] ?? 0;
      const f = rad > 0 ? 0.8 * (1 - ri / GRID_RINGS) + 0.2 : 0;
      for (let q = 0; q < GRID_SEGMENTS; q++) {
        put(at(rad, (2 * Math.PI * q) / GRID_SEGMENTS), f);
        put(at(rad, (2 * Math.PI * (q + 1)) / GRID_SEGMENTS), f);
      }
    }
    const outer = steps[steps.length - 1] ?? g.step;
    for (let q = 0; q < GRID_SPOKES; q++) {
      put(at(0, 0), 0.5);
      put(at(outer, (2 * Math.PI * q) / GRID_SPOKES), 0.05);
    }
    this.gridPos.needsUpdate = true;
    this.gridFade.needsUpdate = true;
  }

  dispose(): void {
    this.comets.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private material(
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    extra: THREE.ShaderMaterialParameters = {},
  ): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { ...this.shared, ...uniforms },
      ...extra,
    });
    this.materials.push(m);
    return m;
  }

  private additive(
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    extra: THREE.ShaderMaterialParameters = {},
  ): THREE.ShaderMaterial {
    const blend: THREE.ShaderMaterialParameters = this.encodeLdr
      ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor }
      : { blending: THREE.AdditiveBlending };
    return this.material(vertexShader, fragmentShader, uniforms, { transparent: true, depthWrite: false, ...blend, ...extra });
  }
}
