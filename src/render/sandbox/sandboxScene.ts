import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { blackbodyLinearRgb } from '../../physics/blackbody';
import { SOLAR_TEFF_K } from '../../physics/stellarEvolution';
import { trailNearFade } from '../../physics/orbitPath';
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
  planetRingVertex,
  planetRingFragment,
  probeFragment,
  debrisVertex,
  debrisFragment,
  gasVertex,
  gasFragment,
  transferDiskVertex,
  transferDiskFragment,
  evoEjectaVertex,
  evoEjectaFragment,
} from './sandboxShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';
import { gridRings } from './distanceGrid';
import { BODY_LOOK, type BodyLook } from './bodyLooks';
import { planetMapUniforms, requestPlanetMap } from '../rocky/planetMapTexture';
import { earthUniforms, loadEarthImages } from '../rocky/earthTexture';
import { moonUniforms, loadMoonImages } from '../rocky/moonTexture';
import { RING_SEGMENTS } from '../../physics/compactCatalog';
import { CometLayer, type CometRenderInput } from './cometLayer';

/**
 * sandbox のラスタ描画（ADR 0016 §2.7）。HdrPostPipeline.sceneTarget へ描く。
 *
 * 座標系：浮動原点（カメラが原点）。長さはカメラの注視距離 S で割った値にする（シーンの大きさによらず深度の精度を保つ）。
 * S の 10³ 倍より遠い天体は、距離を対数的に縮め、半径も同じ割合で縮める（見かけの角度と前後の順は保つ）。
 * 表示は update() に渡す状態だけで決まる。
 */

/** 彗星だけを描くカメラの層（ADR 0059） */
export const COMET_PATCH_LAYER = 5;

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
  /** 軌跡の点に足す位置（衛星は親の見える位置、ADR 0100）。無ければ点はそのまま */
  trailOrigin?: readonly [number, number, number] | null;
  /** 軌道の線（親の天体のまわりの接触軌道、ワールド座標の xyz。ユーザーの要望 2026-12-12）。なければ空 */
  orbit?: readonly number[];
  /** カーソルの下（一覧・画面）：黄色の輪と 3 倍明るい軌道（ユーザーの要望 2026-12-12） */
  highlight?: boolean;
  /**
   * 惑星・衛星・準惑星・小惑星の見た目（ADR 0063）：模様・形・環と、自転軸（ワールドの単位ベクトル）・自転角 [rad]・模様の種。
   * なければ一様の色
   */
  look?: { look: BodyLook; axis: readonly number[]; spin: number; ring: boolean; ringParams?: readonly [number, number, number, number]; seed: number };
  /** 探査機の絵の形（bodyLooks.ts の PROBE_SHAPE）。「見やすく」のときに描く */
  probeShape?: number;
  /**
   * あふれた恒星のロッシュ・ローブの形（ADR 0076）：μ = M_d/(M_d+M_a)、L1 の x（重心が原点、a 単位）、中心から L1 まで [a]、
   * 間隔 a [R☉]、受け取る側 → あふれる側の向き ex と公転の角運動量の向き ez（ワールドの単位ベクトル）。あれば球の代わりにこの形
   */
  roche?: { mu: number; xL1: number; dL1: number; a: number; ex: Float64Vec3; ez: Float64Vec3 };
}

export interface StellarActivityVisual {
  pos: Float64Vec3;
  starRadius: number;
  flashStrength: number;
  windStrength: number;
  nebulaIonization: number;
  nebulaRadius: number;
  phaseTime: number;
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
  /** 近接・厳密描画の背景キューブマップ生成パスか */
  cubePass?: boolean;
  selectedId: number | null;
  /** 位置の目印の輪（BH・時計・小さく見える天体）を描くか。省略時は描く。近接描画の背景（実際の空）では描かない */
  markers?: boolean;
  /** 置く面の格子（中心・法線・目盛りの基準の長さ） */
  grid: { center: Float64Vec3; normal: Float64Vec3; step: number } | null;
  band: number;
  bandTheta: number;
  /**
   * 動く観測者（ADR 0102 追記）：星の静止系に対するカメラの速度の向き（ワールド、単位）・β・γ・1 − β。
   * 全天の背景に光行差とドップラー効果を画素ごとに入れる。省略・null なら止まった観測者
   */
  observerBoost?: { dir: readonly [number, number, number]; beta: number; gamma: number; oneMinusBeta: number } | null;
  /** 彗星のコマと尾（ADR 0032）。核の位置・照らす恒星・形と明るさ */
  comets?: readonly CometRenderInput[];
  /** 潮汐破壊の破片（ADR 0044 §4）：ワールド座標の xyz を並べた配列と個数、BH の位置と近点距離（近いほど熱く描く） */
  debris?: readonly { pos: Float64Array; n: number; host: Float64Vec3; rp: number }[];
  /** 質量移動のガス（ADR 0076）：ワールド座標・色の温度 [K]・ぼかしの大きさ [R☉] と個数 */
  gas?: readonly { pos: Float64Array; temp: Float32Array; size: Float32Array; weight: Float32Array; n: number }[];
  /** 恒星進化の遷移演出（ヘリウム閃光・AGB スーパーウィンド殻・惑星状星雲） */
  stellarActivity?: readonly StellarActivityVisual[];
  /** アニメーション用表示時計 [s] */
  visualTime?: number;
  /**
   * 質量移動の降着円盤（ADR 0076 追記 3）：受け取る側の位置、回る座標系の軸 ex・ez、間隔 a [R☉]、内縁・外縁 [a]、濃さ、
   * ホットスポットの向き [rad]、τ = Ω t、μ、外縁の色の温度 [K]
   */
  transferDisks?: readonly {
    center: Float64Vec3;
    ex: readonly number[];
    ez: readonly number[];
    a: number;
    rIn: number;
    rOut: number;
    fill: number;
    hotspot: number;
    tau: number;
    mu: number;
    tOut: number;
    hotT: number;
  }[];
}

/** 破片の点の数の上限 */
const DEBRIS_CAPACITY = 12000;
/** 質量移動のガスの点の数の上限（2 組まで） */
const GAS_CAPACITY = 2 * 4500;

/**
 * 描く天体の枠の上限 = 天体の上限（MAX_BODIES）。前は 32 で、今の太陽系（約 80 個）の 33 個目より後（小惑星・彗星・探査機）が
 * 3D で描かれず、軌道・軌跡・輪も出なかった（ユーザーの指摘 2026-12-12、ADR 0055 追記 5）。枠は要るときに足す（最初は INITIAL_SLOTS）
 */
export const MAX_SLOTS = MAX_BODIES;
const INITIAL_SLOTS = 32;
const TRAIL_CAPACITY = 1024;
const trailPt: [number, number, number] = [0, 0, 0];
/** 軌道の線の点の数の上限（輪は 256 区間 + 閉じる 1 点） */
export const ORBIT_CAPACITY = 257;
const COMPRESS_FROM = 1e3;
/** 見やすくするときの最小の半径 [px] */
const MIN_BODY_PX = 4;
/** 見やすくするときの惑星・衛星の最小の半径 [px]（ADR 0063：模様が見える大きさ）。半径 2000 km 以上は大きく、ほかは小さく */
const LOOK_STAR_PX = 14;
const LOOK_BODY_PX = 9;
const LOOK_SMALL_PX = 6;
const LOOK_BIG_RADIUS = 2000 / 695700;
const PROBE_PX = 5;
/** 見やすくするときの探査機の絵の半分の大きさ [px] */
const PROBE_SPRITE_PX = 11;
/** 遠い天体も模様が見えるよう、見やすくするときの照らす光の表示の下限（平方根の圧縮の後）[ILLUSTRATIVE] */
const LOOK_LIGHT_FLOOR = 1.0;
/**
 * 見やすくするときの最小の半径 [px]（ADR 0063）。重ね描きの名前の印も同じ大きさを使う（絵の上に丸を重ねない）。
 * 恒星は惑星より大きく、探査機は絵の半分の大きさ、彗星はそのまま
 */
export function exaggeratedRadiusPx(cls: BodyClass, radius: number, teffK: number | null): number {
  if (cls === 'probe') return PROBE_SPRITE_PX;
  if (cls === 'comet') return 0;
  if (cls === 'star') return LOOK_STAR_PX;
  if (cls === 'brown_dwarf') return LOOK_BODY_PX;
  if (teffK !== null || cls !== 'planet') return MIN_BODY_PX;
  return radius >= LOOK_BIG_RADIUS ? LOOK_BODY_PX : LOOK_SMALL_PX;
}
const RING_INNER = RING_SEGMENTS[0].inner;
const RING_OUTER = RING_SEGMENTS[RING_SEGMENTS.length - 1].outer;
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
  /** 土星の環の面と、探査機の絵（ADR 0063） */
  pring: THREE.Mesh;
  pringU: Record<string, THREE.IUniform>;
  probe: THREE.Mesh;
  probeU: Record<string, THREE.IUniform>;
}

const Y_UP = new THREE.Vector3(0, 1, 0);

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
    uCubePass: { value: 0 },
  };
  private readonly pixelAngle = { value: 0.001 };
  private readonly bandTheta = { value: 26000 };
  private readonly lenses = Array.from({ length: MAX_LENSES }, () => new THREE.Vector4());
  /** 動く観測者の全天の背景（ADR 0102 追記）：(向き, β)・(γ, 1 − β) */
  private readonly obsBoost = { value: new THREE.Vector4(1, 0, 0, 0) };
  private readonly obsBoost2 = { value: new THREE.Vector2(1, 1) };
  private readonly slots: Slot[] = [];
  private sphere!: THREE.SphereGeometry;
  private quad!: THREE.PlaneGeometry;
  private ringGeo!: THREE.BufferGeometry;
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpM4 = new THREE.Matrix4();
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
  private readonly gas: THREE.Points;
  private readonly gasPos: THREE.BufferAttribute;
  private readonly gasColor: THREE.BufferAttribute;
  private readonly gasSize: THREE.BufferAttribute;
  private readonly gasWeight: THREE.BufferAttribute;
  private readonly tDisks: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }[] = [];
  private readonly evoFlash: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> };
  private readonly evoWindA: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> };
  private readonly evoWindB: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> };
  private readonly evoNebOuter: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> };
  private readonly evoNebInner: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> };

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
          uObsBoost: this.obsBoost,
          uObsBoost2: this.obsBoost2,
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
    // 環の面：xz 面（y が自転軸）、半径 [0.5, 1.0] を頂点シェーダーで uRingParams.xy に写す
    const ringGeo = new THREE.RingGeometry(0.5, 1.0, 128, 1).rotateX(-Math.PI / 2);
    this.geometries.push(sphere, quad, ringGeo);
    this.sphere = sphere;
    this.quad = quad;
    this.ringGeo = ringGeo;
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
    this.comets.group.traverse((o) => o.layers.enable(COMET_PATCH_LAYER));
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
    // 質量移動のガス（ADR 0076）：ワールドの大きさのぼかした点、温度の色 [ILLUSTRATIVE]
    this.gasPos = new THREE.BufferAttribute(new Float32Array(3 * GAS_CAPACITY), 3);
    this.gasColor = new THREE.BufferAttribute(new Float32Array(3 * GAS_CAPACITY), 3);
    this.gasSize = new THREE.BufferAttribute(new Float32Array(GAS_CAPACITY), 1);
    this.gasWeight = new THREE.BufferAttribute(new Float32Array(GAS_CAPACITY), 1);
    for (const a of [this.gasPos, this.gasColor, this.gasSize, this.gasWeight]) a.setUsage(THREE.DynamicDrawUsage);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', this.gasPos);
    gg.setAttribute('aColor', this.gasColor);
    gg.setAttribute('aSize', this.gasSize);
    gg.setAttribute('aWeight', this.gasWeight);
    gg.setDrawRange(0, 0);
    this.geometries.push(gg);
    this.gas = new THREE.Points(gg, this.additive(gasVertex, gasFragment, { uIntensity: { value: 0.35 }, uPixelAngle: this.pixelAngle }));
    this.gas.frustumCulled = false;
    this.gas.renderOrder = 2;
    this.scene.add(this.gas);
    // 降着円盤の面（2 組まで、ADR 0076 追記 3）。両面・加算
    const dq = new THREE.PlaneGeometry(2, 2, 1, 1);
    this.geometries.push(dq);
    for (let i = 0; i < 2; i++) {
      const u: Record<string, THREE.IUniform> = {
        uExtent: { value: 1 },
        uRIn: { value: 0.01 },
        uROut: { value: 0.3 },
        uMu: { value: 0.5 },
        uTau: { value: 0 },
        uFill: { value: 0 },
        uHotspot: { value: 0 },
        uTOut: { value: 5500 },
        uHotT: { value: 14000 },
        uBright: { value: 0.5 },
      };
      const mesh = new THREE.Mesh(dq, this.additive(transferDiskVertex, transferDiskFragment, u, { side: THREE.DoubleSide }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.tDisks.push({ mesh, u });
    }
    // 恒星進化の変わり目（ヘリウム閃光・スーパーウィンド放出殻・惑星状星雲）の重ね描き
    const flashU: Record<string, THREE.IUniform> = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 1 },
      uColor: { value: new THREE.Color(1.0, 0.94, 0.78) },
      uIntensity: { value: 0 },
    };
    const flashMesh = new THREE.Mesh(quad, this.additive(billboardVertex, glowFragment, flashU, { depthTest: false }));
    flashMesh.frustumCulled = false;
    flashMesh.renderOrder = 4;
    flashMesh.visible = false;
    this.scene.add(flashMesh);
    this.evoFlash = { mesh: flashMesh, u: flashU };

    const ejectaSphere = new THREE.SphereGeometry(1, 64, 40);
    this.geometries.push(ejectaSphere);
    const makeShell = (colorHex: number, mode: number, seed: number, order: number) => {
      const u: Record<string, THREE.IUniform> = {
        uColor: { value: new THREE.Color(colorHex) },
        uIntensity: { value: 0 },
        uMode: { value: mode },
        uSeed: { value: seed },
      };
      const mesh = new THREE.Mesh(ejectaSphere, this.additive(evoEjectaVertex, evoEjectaFragment, u, { side: THREE.DoubleSide }));
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.visible = false;
      this.scene.add(mesh);
      return { mesh, u };
    };
    this.evoWindA = makeShell(0xd97338, 0, 1.3, 3);
    this.evoWindB = makeShell(0xb84a28, 0, 4.7, 3);
    this.evoNebOuter = makeShell(0xff3858, 1, 2.1, 3);
    this.evoNebInner = makeShell(0x28f0c8, 1, 5.9, 3);
  }

  /** 温度の色（100 K 刻みで使い回す） */
  private readonly tempColors = new Map<number, THREE.Color>();

  private updateStellarActivity(s: SandboxFrame): void {
    const a = s.stellarActivity?.[0];
    if (!a) {
      this.evoFlash.mesh.visible = false;
      this.evoWindA.mesh.visible = false;
      this.evoWindB.mesh.visible = false;
      this.evoNebOuter.mesh.visible = false;
      this.evoNebInner.mesh.visible = false;
      return;
    }
    this.shared.uTime.value = a.phaseTime;
    const tmp = new THREE.Vector3();
    const k = this.toView(a.pos, s.camPos, s.scale, tmp);
    const starR = Math.max(a.starRadius * k, 1e-4);

    if (a.flashStrength > 0.01) {
      this.evoFlash.mesh.visible = true;
      (this.evoFlash.u.uCenter.value as THREE.Vector3).copy(tmp);
      this.evoFlash.u.uSize.value = Math.min(200, Math.max(starR * (2.6 + 2.2 * a.flashStrength), 12 * s.pixelAngle * Math.max(tmp.length(), 1e-3)));
      this.evoFlash.u.uIntensity.value = 3.2 * a.flashStrength;
    } else {
      this.evoFlash.mesh.visible = false;
    }

    const setupWind = (slot: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }, phaseOffset: number, rotSpeed: number) => {
      if (a.windStrength <= 0.01) {
        slot.mesh.visible = false;
        return;
      }
      const cyc = (a.phaseTime * 0.22 + phaseOffset) % 1;
      const fade = Math.sin(cyc * Math.PI);
      const r = Math.min(400, Math.max(starR * (1.28 + 3.4 * cyc), a.nebulaRadius * k * (0.3 + 0.55 * cyc)));
      slot.mesh.visible = fade > 0.02;
      slot.mesh.position.copy(tmp);
      slot.mesh.rotation.set(0.25 * Math.sin(phaseOffset * 6 + a.phaseTime * 0.12), a.phaseTime * rotSpeed + phaseOffset * 4, 0.18);
      slot.mesh.scale.setScalar(Math.max(r, 1e-6));
      slot.u.uIntensity.value = 0.38 * a.windStrength * fade;
    };
    setupWind(this.evoWindA, 0, 0.07);
    setupWind(this.evoWindB, 0.5, -0.05);

    if (a.nebulaIonization > 0.01) {
      const rOut = Math.min(400, Math.max(a.nebulaRadius * k, starR * 2.5));
      this.evoNebOuter.mesh.visible = true;
      this.evoNebOuter.mesh.position.copy(tmp);
      this.evoNebOuter.mesh.rotation.set(0.22, a.phaseTime * 0.02, 0.28);
      this.evoNebOuter.mesh.scale.setScalar(Math.max(rOut, 1e-6));
      this.evoNebOuter.u.uIntensity.value = 0.85 * a.nebulaIonization;

      this.evoNebInner.mesh.visible = true;
      this.evoNebInner.mesh.position.copy(tmp);
      this.evoNebInner.mesh.rotation.set(0.22, -a.phaseTime * 0.03, 0.28);
      this.evoNebInner.mesh.scale.setScalar(Math.max(rOut * 0.78, 1e-6));
      this.evoNebInner.u.uIntensity.value = 0.68 * a.nebulaIonization;
    } else {
      this.evoNebOuter.mesh.visible = false;
      this.evoNebInner.mesh.visible = false;
    }
  }

  private updateGas(s: SandboxFrame): void {
    const tmp = new THREE.Vector3();
    const pos = this.gasPos.array as Float32Array;
    const col = this.gasColor.array as Float32Array;
    const size = this.gasSize.array as Float32Array;
    let k = 0;
    for (const g of s.gas ?? []) {
      for (let i = 0; i < g.n && k < GAS_CAPACITY; i++, k++) {
        const f = this.toView(g.pos, s.camPos, s.scale, tmp, 3 * i);
        pos[3 * k] = tmp.x;
        pos[3 * k + 1] = tmp.y;
        pos[3 * k + 2] = tmp.z;
        size[k] = g.size[i] * f;
        (this.gasWeight.array as Float32Array)[k] = g.weight[i];
        const key = Math.round(g.temp[i] / 100);
        let c = this.tempColors.get(key);
        if (!c) {
          c = chroma(key * 100);
          this.tempColors.set(key, c);
        }
        col[3 * k] = c.r;
        col[3 * k + 1] = c.g;
        col[3 * k + 2] = c.b;
      }
    }
    this.gas.geometry.setDrawRange(0, k);
    this.gasPos.needsUpdate = true;
    this.gasColor.needsUpdate = true;
    this.gasSize.needsUpdate = true;
    this.gasWeight.needsUpdate = true;
    // 降着円盤の面：位置は受け取る側、向きは回る座標系の軸、拡大縮小は a
    const xa = new THREE.Vector3();
    const za = new THREE.Vector3();
    const ya = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    this.tDisks.forEach((d, i) => {
      const td = s.transferDisks?.[i];
      d.mesh.visible = !!td;
      if (!td) return;
      const f = this.toView(td.center, s.camPos, s.scale, tmp);
      d.mesh.position.copy(tmp);
      xa.set(td.ex[0], td.ex[1], td.ex[2]);
      za.set(td.ez[0], td.ez[1], td.ez[2]);
      ya.crossVectors(za, xa);
      basis.makeBasis(xa, ya, za);
      d.mesh.quaternion.setFromRotationMatrix(basis);
      d.mesh.scale.setScalar(td.a * f);
      d.u.uExtent.value = td.rOut * 1.1;
      d.u.uRIn.value = td.rIn;
      d.u.uROut.value = td.rOut;
      d.u.uMu.value = td.mu;
      d.u.uTau.value = td.tau % (2 * Math.PI * 1000);
      d.u.uFill.value = td.fill;
      d.u.uHotspot.value = td.hotspot;
      d.u.uTOut.value = td.tOut;
      d.u.uHotT.value = td.hotT;
    });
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
      uStarParams: { value: new THREE.Vector4(5772, 6, 0.25, 1.35) },
      uLightDir: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
      uLightColor: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
      // 見た目（ADR 0063）
      uLookMode: { value: 0 },
      uAlbGain: { value: 1 },
      uSeed: { value: new THREE.Vector3() },
      uLookBright: { value: new THREE.Vector3() },
      uLookDark: { value: new THREE.Vector3() },
      uLookP: { value: new THREE.Vector4() },
      uLookQ: { value: new THREE.Vector4() },
      uLookLine: { value: new THREE.Vector3() },
      uLookCap: { value: new THREE.Vector3() },
      uSpot: { value: new THREE.Vector4() },
      uSpotColor: { value: new THREE.Vector3() },
      uRingOn: { value: 0 },
      uRingParams: { value: new THREE.Vector4(RING_INNER, RING_OUTER, 1, 1) },
      uToBody: { value: new THREE.Matrix3() },
      uShape: { value: new THREE.Vector3(1, 1, 1) },
      uRoche: { value: new THREE.Vector4() },
      uRocheX: { value: new THREE.Vector3(1, 0, 0) },
      uRocheZ: { value: new THREE.Vector3(0, 1, 0) },
      ...planetMapUniforms,
      ...earthUniforms,
      ...moonUniforms,
      uEarth: { value: 0 },
      uMoon: { value: 0 },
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
    // 土星の環（ADR 0063）：本体の深度で隠れる。半透明
    const pringU = {
      uLightDir0: { value: new THREE.Vector3() },
      uLightColor0: { value: new THREE.Vector3() },
      uToBody: { value: new THREE.Matrix3() },
      uOblate: { value: 1 },
      uAlbGain: { value: 1 },
      uRingParams: { value: new THREE.Vector4(RING_INNER, RING_OUTER, 1, 1) },
    };
    const pring = new THREE.Mesh(
      this.ringGeo,
      this.material(planetRingVertex, planetRingFragment, pringU, { transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    pring.frustumCulled = false;
    pring.renderOrder = 1;
    pring.visible = false;
    // 探査機の絵（ADR 0063）
    const probeU = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 1 },
      uProbeShape: { value: 1 },
      uLight: { value: new THREE.Vector3(1, 1, 1) },
    };
    const probe = new THREE.Mesh(this.quad, this.material(billboardVertex, probeFragment, probeU, { transparent: true, depthWrite: false }));
    probe.frustumCulled = false;
    probe.renderOrder = 3;
    probe.visible = false;
    this.scene.add(body, glow, ring, trail, orbit, pring, probe);
    this.slots.push({ body, bodyU, glow, glowU, ring, ringU, trail, trailPos, trailFade, trailU, orbit, orbitPos, orbitU, pring, pringU, probe, probeU });
  }

  update(s: SandboxFrame): void {
    // 天体が枠より多ければ枠を足す（上限 MAX_SLOTS）
    while (this.slots.length < Math.min(MAX_SLOTS, s.bodies.length)) this.addSlot();
    if (s.visualTime !== undefined) this.shared.uTime.value = s.visualTime;
    this.updateDebris(s);
    this.updateGas(s);
    this.updateStellarActivity(s);
    this.pixelAngle.value = s.pixelAngle;
    this.bandTheta.value = s.bandTheta;
    const ob = s.cubePass ? null : (s.observerBoost ?? null);
    if (ob && ob.beta > 0) {
      this.obsBoost.value.set(ob.dir[0], ob.dir[1], ob.dir[2], ob.beta);
      this.obsBoost2.value.set(ob.gamma, ob.oneMinusBeta);
    } else {
      this.obsBoost.value.set(1, 0, 0, 0);
      this.obsBoost2.value.set(1, 1);
    }
    this.shared.uBand.value = s.band;
    this.shared.uCubePass.value = s.cubePass ? 1 : 0;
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
      slot.pring.visible = slot.probe.visible = false;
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
      let k = this.toView(b.pos, s.camPos, s.scale, tmp);
      let dist = tmp.length();
      const pxWorld = s.pixelAngle * dist; // 1 画素の大きさ（描画の長さ）
      const rReal = b.radius * k;
      let r = rReal;
      // 彗星の核（数 km）は大きく見せない（コマが目印）
      // 模様のある天体は模様が見える大きさに（ADR 0063）。恒星は惑星より大きくする。キューブマップに焼くとき（minBodyPx を渡す）はその値
      const lookPx =
        b.cls === 'star'
          ? LOOK_STAR_PX
          : b.cls === 'brown_dwarf'
            ? LOOK_BODY_PX
            : b.look && b.teffK === null
              ? b.radius >= LOOK_BIG_RADIUS
                ? LOOK_BODY_PX
                : LOOK_SMALL_PX
              : MIN_BODY_PX;
      if (s.exaggerate && b.cls !== 'probe' && b.cls !== 'comet' && (s.exaggerateStars !== false || b.teffK === null)) {
        let rFloor = (s.minBodyPx ?? lookPx) * pxWorld;
        if (!s.cubePass && dist > 0) rFloor = Math.min(rFloor, dist * 0.55);
        r = Math.max(rReal, rFloor);
      }
      // 衛星や準惑星への接近時に近接クリップ面（NEAR=1e-3）で前半分が欠けないよう、カメラからの見かけの角度を保ったまま押し出す
      if (!b.roche && dist > 0 && dist < 0.025) {
        const push = 0.025 / dist;
        tmp.multiplyScalar(push);
        r *= push;
        dist = 0.025;
      }
      const exaggerated = r > rReal * 1.0001;
      slot.body.position.copy(tmp);
      const lk = b.look;
      const shp = lk?.look.shape ?? [1, 1, 1];
      slot.body.scale.set(Math.max(r, 1e-12) * shp[0], Math.max(r, 1e-12) * shp[1], Math.max(r, 1e-12) * shp[2]);
      if (lk) {
        // 自転軸へ +y を向け、自転角だけ y まわりに回す（rockyShaders の q = rotY(n, −spin) と同じ向き）
        this.tmpQ.setFromUnitVectors(Y_UP, this.tmpV.set(lk.axis[0], lk.axis[1], lk.axis[2]));
        slot.body.quaternion.copy(this.tmpQ).multiply(this.tmpQ2.setFromAxisAngle(Y_UP, lk.spin));
      } else slot.body.quaternion.identity();
      slot.body.visible = b.cls !== 'probe' && r > 0.3 * pxWorld;

      const bu = slot.bodyU;
      // あふれた恒星はロッシュ・ローブの形（メッシュの拡大縮小を間隔 a に、形は頂点シェーダーで）
      const ro = b.roche;
      (bu.uRoche.value as THREE.Vector4).set(ro ? 1 : 0, ro?.mu ?? 0, ro?.xL1 ?? 0, ro?.dL1 ?? 0);
      if (ro) {
        (bu.uRocheX.value as THREE.Vector3).set(ro.ex[0], ro.ex[1], ro.ex[2]);
        (bu.uRocheZ.value as THREE.Vector3).set(ro.ez[0], ro.ez[1], ro.ez[2]);
        slot.body.scale.setScalar(ro.a * k);
        slot.body.quaternion.identity();
        slot.body.visible = true;
      }
      (bu.uShape.value as THREE.Vector3).set(shp[0], shp[1], shp[2]);
      bu.uLookMode.value = 0;
      bu.uAlbGain.value = 1;
      bu.uRingOn.value = 0;
      (bu.uSpot.value as THREE.Vector4).set(0, 0, 0, 0);
      if (b.cls === 'black_hole') bu.uKind.value = 2;
      else if (b.teffK !== null) {
        bu.uKind.value = 0;
        const T = b.teffK;
        const rSolar = Math.max(b.radius, 0.01);
        const cellScale = Math.min(12, Math.max(1.8, 9 - 2.4 * Math.log10(rSolar)));
        const contrast = T < 4600 ? 0.58 : T < 7000 ? 0.26 : 0.08;
        const intensity = T < 4600 ? 0.95 + 0.35 * Math.max(0, (T - 2600) / 2000) : Math.min(2.6, 1.35 * (T / SOLAR_TEFF_K) ** 0.5);
        (bu.uStarParams.value as THREE.Vector4).set(T, cellScale, contrast, intensity);
        (bu.uColor.value as THREE.Color).copy(chroma(T));
      } else {
        bu.uKind.value = 1;
        // 岩石惑星（地球の 2 倍未満）は青灰色、それより大きいものは淡い黄褐色、彗星の核は暗い（アルベド約 0.04）[ILLUSTRATIVE]
        (bu.uColor.value as THREE.Color).set(b.cls === 'comet' ? 0x262420 : b.radius < 2 * 0.009158 ? 0x7d93ad : 0xc9b48f);
        if (lk) this.applyLook(slot, lk);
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
          let gain = Math.min(4, Math.sqrt(e.flux));
          // 見やすく大きく描く天体は、遠くても模様が見えるよう下限を付ける（いちばん明るい光だけ）
          if (q === 0 && lk && exaggerated) gain = Math.max(gain, LOOK_LIGHT_FLOOR);
          cols[q].set(e.l.color.r * gain, e.l.color.g * gain, e.l.color.b * gain);
        }
        // 土星の環：本体と同じ位置・向き（自転は除く）・大きさ
        if (lk?.ring && slot.body.visible) {
          const pu = slot.pringU;
          slot.pring.visible = true;
          slot.pring.position.copy(tmp);
          slot.pring.quaternion.copy(this.tmpQ);
          slot.pring.scale.setScalar(Math.max(r, 1e-12));
          (pu.uLightDir0.value as THREE.Vector3).copy(dirs[0]);
          (pu.uLightColor0.value as THREE.Vector3).copy(cols[0]);
          (pu.uToBody.value as THREE.Matrix3).copy(bu.uToBody.value as THREE.Matrix3);
          pu.uOblate.value = shp[1];
          pu.uAlbGain.value = bu.uAlbGain.value;
          (pu.uRingParams.value as THREE.Vector4).copy(bu.uRingParams.value as THREE.Vector4);
        }
      }

      // 目印の光：光る天体は色の光、時計は水色の点
      const gu = slot.glowU;
      (gu.uCenter.value as THREE.Vector3).copy(tmp);
      // 探査機の絵（ADR 0063）：見やすくするとき。照らす光は一番明るい恒星の平方根の圧縮（下限付き）
      const sprite = b.cls === 'probe' && s.exaggerate && s.markers !== false && b.probeShape !== undefined;
      if (sprite) {
        const pu = slot.probeU;
        slot.probe.visible = true;
        (pu.uCenter.value as THREE.Vector3).copy(tmp);
        pu.uSize.value = PROBE_SPRITE_PX * pxWorld;
        pu.uProbeShape.value = b.probeShape!;
        let best = 0;
        let col: THREE.Color | null = null;
        for (const l of lights) {
          const d = Math.hypot(l.b.pos[0] - b.pos[0], l.b.pos[1] - b.pos[1], l.b.pos[2] - b.pos[2]);
          const f = l.L / (d / AU) ** 2;
          if (f > best) {
            best = f;
            col = l.color;
          }
        }
        const g = Math.max(Math.min(2, Math.sqrt(best)), 0.45);
        (pu.uLight.value as THREE.Vector3).set((col?.r ?? 1) * g, (col?.g ?? 1) * g, (col?.b ?? 1) * g);
      }
      if (b.cls === 'probe' && sprite) {
        gu.uIntensity.value = 0;
      } else if (b.cls === 'probe') {
        gu.uSize.value = PROBE_PX * 2 * pxWorld;
        (gu.uColor.value as THREE.Color).copy(CLASS_COLOR.probe!);
        gu.uIntensity.value = 2.5;
      } else if (b.teffK !== null) {
        const starEnlarged = b.cls === 'star' && exaggerated;
        gu.uSize.value = Math.max(r * (starEnlarged ? 2.5 : 3), 10 * pxWorld);
        (gu.uColor.value as THREE.Color).copy(chroma(b.teffK));
        gu.uIntensity.value = starEnlarged ? 0.75 : rReal < 3 * pxWorld ? 2 : rReal >= 8 * pxWorld ? 0.25 : 0.6;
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
      // 模様を見やすく描いた天体・大きく描いた恒星・探査機の絵には目印の輪を付けない（絵そのものが目印。ユーザーの指摘 2026-12-12）
      const small = rReal < 3 * pxWorld && !((lk || b.cls === 'star' || b.cls === 'brown_dwarf') && exaggerated) && !sprite;
      const ringR = Math.max(r * 1.35, (b.cls === 'probe' ? PROBE_PX : MIN_BODY_PX) * pxWorld + 5 * pxWorld);
      ru.uSize.value = ringR;
      ru.uInner.value = 1 - (1.6 * pxWorld) / ringR;
      ru.uFill.value = 0;
      if (selected) (ru.uColor.value as THREE.Color).setRGB(1.4, 1.4, 1.4);
      else if (b.highlight) (ru.uColor.value as THREE.Color).setRGB(1.5, 1.25, 0.35);
      else if (s.markers !== false && (b.cls === 'black_hole' || (b.cls === 'probe' && !sprite) || small)) {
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
      const to = b.trailOrigin;
      // 近づいたら消す（ADR 0100 追記）：広がり R（最新の点からいちばん遠い点まで）と、カメラからいちばん近い点までの距離 D
      const kl = 3 * (start + n - 1);
      const lx = b.trail[kl] + (to ? to[0] : 0), ly = b.trail[kl + 1] + (to ? to[1] : 0), lz = b.trail[kl + 2] + (to ? to[2] : 0);
      let extent = 0;
      let nearest = Infinity;
      for (let q = 0; q < n; q++) {
        const k = 3 * (start + q);
        trailPt[0] = b.trail[k] + (to ? to[0] : 0);
        trailPt[1] = b.trail[k + 1] + (to ? to[1] : 0);
        trailPt[2] = b.trail[k + 2] + (to ? to[2] : 0);
        extent = Math.max(extent, Math.hypot(trailPt[0] - lx, trailPt[1] - ly, trailPt[2] - lz));
        nearest = Math.min(nearest, Math.hypot(trailPt[0] - s.camPos[0], trailPt[1] - s.camPos[1], trailPt[2] - s.camPos[2]));
        this.toView(trailPt, s.camPos, s.scale, tmp);
        pos[3 * q] = tmp.x;
        pos[3 * q + 1] = tmp.y;
        pos[3 * q + 2] = tmp.z;
        fade[q] = n > 1 ? 0.15 + 0.85 * (q / (n - 1)) : 1;
      }
      slot.trailPos.needsUpdate = true;
      slot.trailFade.needsUpdate = true;
      const near = n > 1 ? trailNearFade(extent, nearest) : 1;
      slot.trail.geometry.setDrawRange(0, near > 0 ? n : 0);
      const tc = slot.trailU.uColor.value as THREE.Color;
      if (b.teffK !== null) tc.copy(chroma(b.teffK)).multiplyScalar(0.35 * near);
      else tc.copy(CLASS_COLOR[b.cls] ?? CLASS_COLOR.planet!).multiplyScalar(0.35 * near);
    });

    this.comets.update(s.comets ?? [], s.camPos, s.pixelAngle);
    this.updateGrid(s);
  }

  /** キューブマップに彗星を焼くか（地上で画面の解像度で描くときは焼かない、ADR 0059） */
  setCometsVisible(v: boolean): void {
    this.comets.group.visible = v;
  }

  /**
   * 彗星だけを画面の解像度のテクスチャに描く（ADR 0059）。camera は観測者を原点にしたワールドの向き（layers は COMET_PATCH_LAYER だけ）。
   * 透明の黒に加算で描くので、使う側は空の放射輝度に足すだけでよい
   */
  renderCometPatch(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, camera: THREE.Camera, comets: readonly CometRenderInput[], camPos: Float64Vec3, pixelAngle: number): void {
    this.comets.update(comets, camPos, pixelAngle);
    const prevTarget = renderer.getRenderTarget();
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();
    const vis = this.comets.group.visible;
    this.comets.group.visible = true;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    this.comets.group.visible = vis;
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

  /** 見た目の uniform（ADR 0063）。体固定への回転はメッシュの回転の逆（環の影・環の面で使う） */
  private applyLook(slot: Slot, lk: NonNullable<SandboxRenderBody['look']>): void {
    const bu = slot.bodyU;
    const L = lk.look;
    bu.uLookMode.value = L.mode;
    (bu.uColor.value as THREE.Color).setRGB(L.albedo[0], L.albedo[1], L.albedo[2]);
    // 暗い天体も模様が見えるよう、平均の輝度 0.6 に (0.6/p)^0.6 で寄せる（1〜5 倍。ユーザーの指摘 2026-12-12：もう少し明るく）[ILLUSTRATIVE]
    const lum = 0.2126 * L.albedo[0] + 0.7152 * L.albedo[1] + 0.0722 * L.albedo[2];
    bu.uAlbGain.value = Math.min(5, Math.max(1, (0.6 / Math.max(lum, 0.02)) ** 0.6));
    (bu.uSeed.value as THREE.Vector3).set((lk.seed * 0.137) % 1, (lk.seed * 0.291) % 1, (lk.seed * 0.533) % 1);
    const m = L.look;
    if (m) {
      (bu.uLookBright.value as THREE.Vector3).set(...m.bright);
      (bu.uLookDark.value as THREE.Vector3).set(...m.dark);
      (bu.uLookP.value as THREE.Vector4).set(m.darkFrac, m.craters, m.rays, m.lineae);
      (bu.uLookQ.value as THREE.Vector4).set(m.volcanic, m.twoTone, m.cap, m.haze);
      (bu.uLookLine.value as THREE.Vector3).set(...m.lineaeColor);
      (bu.uLookCap.value as THREE.Vector3).set(...m.capColor);
    }
    const sp = L.spot;
    if (sp) {
      const la = (sp.latDeg * Math.PI) / 180;
      const lo = (sp.lonDeg * Math.PI) / 180;
      (bu.uSpot.value as THREE.Vector4).set(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo), Math.cos((sp.radiusDeg * Math.PI) / 180));
      (bu.uSpotColor.value as THREE.Vector3).set(...sp.color);
    }
    bu.uRingOn.value = lk.ring ? 1 : 0;
    const rp = lk.ringParams ?? [RING_INNER, RING_OUTER, 1, 1];
    (bu.uRingParams.value as THREE.Vector4).set(rp[0], rp[1], rp[2], rp[3]);
    // ワールド → 体固定（自転を除いた傾きの逆）：環は自転しても同じなので、傾きだけで足りる
    (bu.uToBody.value as THREE.Matrix3).setFromMatrix4(this.tmpM4.makeRotationFromQuaternion(this.tmpQ).invert());
    // 地図・画像を読み始める（それぞれ 1 回だけ）
    if (L.mode === BODY_LOOK.mars) requestPlanetMap('mars');
    else if (L.mode === BODY_LOOK.jupiter) requestPlanetMap('jupiter');
    else if (L.mode === BODY_LOOK.saturn) requestPlanetMap('saturn');
    else if (L.mode === BODY_LOOK.earth) void loadEarthImages();
    else if (L.mode === BODY_LOOK.moon) void loadMoonImages();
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
