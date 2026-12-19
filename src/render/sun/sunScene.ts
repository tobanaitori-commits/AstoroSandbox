import * as THREE from 'three';
import { foldIntoOctant, type PhotonWalk } from '../../physics/photonRandomWalk';
import { SOLAR_EFFECTIVE_TEMP_K, SOLAR_INTERIOR_LUT_SIZE, buildSolarInteriorLut } from '../../physics/solarModel';
import {
  GLOBAL_SPOTS,
  LOCAL_SPOTS,
  PATCH_ANGLE,
  PROMINENCES,
  SURFACE_CATALOG,
  archFromDirs,
  eastNorthAt,
  SPICULE_MAX,
  SPICULE_TILE,
  buildSpicules,
  type ProminenceArch,
} from './sunLayout';
import {
  coronaFragment,
  cutFaceFragment,
  flareArcadeFragment,
  markerFragment,
  photosphereFragment,
  prominenceFragment,
  skyFragment,
  skyVertex,
  spiculeFragment,
  spiculeVertex,
  surfaceVertex,
  walkFragment,
  walkVertex,
} from './sunShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';
import { solarSurfaceZone } from '../../physics/solarSurfaceZones';

/**
 * 太陽シーン（Three.js のラスタ描画。HdrPostPipeline.sceneTarget へ描く）。
 * 座標系・単位系は sunLayout.ts のとおり（長さ R_sun）。
 * すべて自前の ShaderMaterial なので深度は通常の透視深度で一貫する（レンダラーの対数深度チャンクは使わない）。
 */

export type SunSceneView = 'overview' | 'photosphere' | 'interior';

/**
 * フレアの描画の値（ADR 0049）。向きは描画の座標系（closeView が天体の座標系へ回したもの、自転しない）、長さ [R_sun]、時間 [s]
 */
/** 全天背景の明るさの倍率（俯瞰・内部） */
const SKY_GAIN = 0.6;

export interface SunFlareRender {
  site: readonly [number, number, number];
  axis: readonly [number, number, number];
  /** リボンの間隔の半分・長さの半分・始めの間隔の半分・離れる距離 V τ [R_sun] */
  halfSep: number;
  halfLen: number;
  s0: number;
  vt: number;
  tauS: number;
  /** 始まりからの時間 [s] */
  tS: number;
  impulsive: number;
  /** リボンの明るさ・白色光の核のコントラスト（衝撃相を掛けた値）・ループの明るさ */
  ribbonGain: number;
  whiteLight: number;
  arcadeGain: number;
  /** ループのでき方の重み（solarFlare.loopFormationWeight）：極大の時刻と減衰の時間 [s] */
  formPeakS: number;
  formDecayS: number;
  /** δ 型の黒点の半影の角半径 [rad] */
  spotRad: number;
}

/** リボンの幅 [R_sun]（約 2,000 km） */
const RIBBON_WIDTH = 0.0029;
/** リボンの向かい合うずれ（長さの半分に対して） */
const RIBBON_SHEAR = 0.18;
const FAR_SPOT = new THREE.Vector4(0, -1, 0, 1e-4);

/** 極冠フィラメントの列の明るさ（アーチが重なって加算されるので 1 本ずつは暗く） [ILLUSTRATIVE] */
const CROWN_GAIN = 0.55;
/** 立つ地点のまわりに描くプロミネンスの枠の数と、拾う角距離 [rad]（地平線 約 0.18 rad の少し先まで。高いアーチは地平線の上に頭を出す） */
const ARCH_SLOTS = 12;
const ARCH_REACH = 0.3;
/** 黒点を拾う角距離 [rad]（光球の曲面パッチの内） */
const SPOT_REACH = 0.38;

/** 光球視点の太陽中心 */
const LOCAL_CENTER = new THREE.Vector3(0, -1, 0);
/** 断面で軌跡が面と重ならないようにずらす量 [R_sun] */
const WALK_OFFSET = 0.006;

/** 内部断面用の 1D LUT（RGBA16F, 256×1）。CPU の標準太陽モデル（solarModel.ts）と同じデータ */
export function createSolarInteriorLutTexture(): THREE.DataTexture {
  const f32 = buildSolarInteriorLut();
  const half = new Uint16Array(f32.length);
  for (let i = 0; i < f32.length; i++) half[i] = THREE.DataUtils.toHalfFloat(f32[i]);
  const tex = new THREE.DataTexture(half, SOLAR_INTERIOR_LUT_SIZE, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** 光球視点の曲面パッチ。頂点は float64 で球面上に置いてから float32 にする（足元が原点） */
function buildPatchGeometry(rings = 180, segments = 288): THREE.BufferGeometry {
  const pos = new Float32Array((rings + 1) * (segments + 1) * 3);
  let o = 0;
  for (let i = 0; i <= rings; i++) {
    const th = PATCH_ANGLE * (i / rings) ** 1.6;
    const st = Math.sin(th);
    // cos θ − 1 = −2 sin²(θ/2)（桁落ちなし）
    const y = -2 * Math.sin(th / 2) ** 2;
    for (let j = 0; j <= segments; j++) {
      const ph = (2 * Math.PI * j) / segments;
      pos[o++] = st * Math.cos(ph);
      pos[o++] = y;
      pos[o++] = st * Math.sin(ph);
    }
  }
  const index: number[] = [];
  const row = segments + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * row + j;
      const b = a + row;
      // 外向き（+y）が表面になる巻き順
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

export class SunScene {
  readonly scene = new THREE.Scene();

  /** 全マテリアルで共有する uniform */
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uBandTheta: { value: 1 },
    uEncodeLdr: { value: 0 },
    uFrame: { value: 0 },
  };
  readonly pixelAngle = { value: 0.001 };
  private readonly spotStrength = { value: 1 };
  private readonly rotation = { value: 0 };
  private readonly skyGain = { value: SKY_GAIN };
  private readonly probe = { value: 0.5 };
  private readonly walkHead = { value: 0 };
  private readonly promSteps = { value: 48 };
  private readonly arcSteps = { value: 96 };
  private readonly starTeffK = { value: SOLAR_EFFECTIVE_TEMP_K };
  private readonly starGranScale = { value: 1 };
  private readonly starContrast = { value: 1 };
  /** フレアの uniform（光球の全マテリアルで共有、ADR 0049） */
  private readonly flareU = {
    uFlareOn: { value: 0 },
    uFlareSite: { value: new THREE.Vector3(0, 1, 0) },
    uFlareAxis: { value: new THREE.Vector3(1, 0, 0) },
    uFlareGeom: { value: new THREE.Vector4(0.01, 0.05, RIBBON_WIDTH, 0) },
    uFlareLight: { value: new THREE.Vector4() },
    uFlareSpots: { value: [FAR_SPOT.clone(), FAR_SPOT.clone()] },
  };
  private readonly arcades: { mesh: THREE.Mesh; center: THREE.Vector3; u: Record<string, THREE.IUniform> }[] = [];
  /** 光球視点のプロミネンス：立つ地点のないとき（sun-showcase）の固定の景色と、太陽の表面の目録から近い順に割り当てる枠（ADR 0083） */
  private readonly fixedArches: THREE.Mesh[] = [];
  private readonly slots: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }[] = [];
  private localSpots: { value: THREE.Vector4[] } = { value: [] };
  private readonly holeLocal = { value: 0 };
  private readonly spiculeHeight = { value: 1 };
  /** 足元の座標系 → 日面の向き（光球の模様・黒点）と、スピキュールの東・北・移動（ADR 0083） */
  private readonly siteRot = { value: new THREE.Matrix3() };
  private readonly spic = {
    uSpicEast: { value: new THREE.Vector3(1, 0, 0) },
    uSpicNorth: { value: new THREE.Vector3(0, 0, -1) },
    uSpicShift: { value: new THREE.Vector2(0, 0) },
    uSpicTile: { value: SPICULE_TILE },
  };
  /** 前回の setSite の値（同じなら割り当て直さない） */
  private siteKey = '';

  private readonly overview = new THREE.Group();
  /** 外から見る形の根（裏の先回りコンパイル、ADR 0054 追記 3） */
  get overviewRoot(): THREE.Object3D {
    return this.overview;
  }

  /** 外から見る形（overview）の材質（天体ごとの準備の印、ユーザーの要望 2026-12-19） */
  overviewMaterials(): THREE.Material[] {
    const out: THREE.Material[] = [];
    this.overview.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) out.push(...(Array.isArray(m) ? m : [m]));
    });
    return out;
  }
  private readonly photosphere = new THREE.Group();
  private readonly interior = new THREE.Group();
  private readonly corona: THREE.Mesh;
  private readonly spicules: THREE.InstancedMesh;
  private readonly walkGeometry = new THREE.BufferGeometry();
  private readonly marker: THREE.Mesh;
  private walkPoints: Float32Array = new Float32Array(3);
  /** 全天背景の uniform */
  readonly sky: { uSkyCube: THREE.IUniform; uSkyCubeLdr: THREE.IUniform };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly solarLut = createSolarInteriorLutTexture();

  constructor(
    noise: THREE.Data3DTexture,
    blackbody: THREE.DataTexture,
    skyCube: THREE.CubeTexture,
    skyCubeLdr: boolean,
    encodeLdr: boolean,
  ) {
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;

    const material = (
      vertexShader: string,
      fragmentShader: string,
      uniforms: Record<string, THREE.IUniform> = {},
      extra: THREE.ShaderMaterialParameters = {},
    ) => {
      const m = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: { ...this.shared, ...uniforms },
        ...extra,
      });
      this.materials.push(m);
      return m;
    };
    // 加算合成。LDR 代替パス（c/(1+c) 符号化）では 1 を超えないスクリーン合成で近似する
    const additive: THREE.ShaderMaterialParameters = encodeLdr
      ? {
          transparent: true,
          depthWrite: false,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcColorFactor,
        }
      : { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

    const mesh = (geometry: THREE.BufferGeometry, mat: THREE.ShaderMaterial, parent: THREE.Object3D, order = 0) => {
      this.geometries.push(geometry);
      const m = new THREE.Mesh(geometry, mat);
      m.frustumCulled = false;
      m.renderOrder = order;
      parent.add(m);
      return m;
    };

    // 全天背景（sandbox は自分のキューブマップに差し替える、ADR 0025）
    this.sky = { uSkyCube: { value: skyCube }, uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 } };
    // 実在の星表（ADR 0028）。this.sky を広げるマテリアルへ一緒に渡す
    Object.assign(this.sky, skyCatalogUniforms);
    mesh(
      new THREE.SphereGeometry(50, 48, 32),
      material(
        skyVertex,
        skyFragment,
        {
          ...this.sky,
          uPixelAngle: this.pixelAngle,
          uSkyGain: this.skyGain,
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    const spotUniform = (spots: typeof GLOBAL_SPOTS) => ({ value: spots.map((s) => new THREE.Vector4(...s)) });
    const surface = (opts: {
      center: THREE.Vector3;
      cellScale: number;
      featureScale: number;
      spots: typeof GLOBAL_SPOTS;
      rotate: boolean;
      cut: boolean;
      boost?: boolean;
      local?: boolean;
    }) => {
      const spots = spotUniform(opts.spots);
      if (opts.local) this.localSpots = spots;
      return material(surfaceVertex, photosphereFragment, {
        uSunCenter: { value: opts.center.clone() },
        uCellScale: { value: opts.cellScale },
        uFeatureScale: { value: opts.featureScale },
        uRotation: opts.rotate ? this.rotation : { value: 0 },
        uSpots: spots,
        uHoleLocal: opts.local ? this.holeLocal : { value: -1 },
        uSiteRot: opts.local ? this.siteRot : { value: new THREE.Matrix3() },
        uSpotStrength: this.spotStrength,
        uCut: { value: opts.cut ? 1 : 0 },
        uGranBoost: { value: opts.boost ? 1 : 0 },
        uStarTeffK: this.starTeffK,
        uStarGranScale: this.starGranScale,
        uStarContrast: this.starContrast,
        ...this.flareU,
      });
    };

    // 俯瞰：光球の球とコロナ
    const origin = new THREE.Vector3(0, 0, 0);
    mesh(
      new THREE.SphereGeometry(1, 256, 192),
      surface({ center: origin, cellScale: 45, featureScale: 1, spots: GLOBAL_SPOTS, rotate: true, cut: false }),
      this.overview,
    );
    this.corona = mesh(
      new THREE.SphereGeometry(30, 48, 32),
      material(surfaceVertex, coronaFragment, {}, { ...additive, side: THREE.BackSide, depthTest: false }),
      this.overview,
      1,
    );

    // 光球視点：曲面パッチ・スピキュール・プロミネンス
    mesh(
      buildPatchGeometry(),
      surface({ center: LOCAL_CENTER, cellScale: 260, featureScale: 5, spots: LOCAL_SPOTS, rotate: false, cut: false, boost: true, local: true }),
      this.photosphere,
    );
    this.spicules = this.buildSpiculeMesh(
      material(spiculeVertex, spiculeFragment, { uSpiculeHeight: this.spiculeHeight, ...this.spic }, { ...additive, side: THREE.DoubleSide }),
    );
    this.photosphere.add(this.spicules);
    for (const arch of PROMINENCES) this.fixedArches.push(this.addProminence(material, additive, arch).mesh);
    for (let i = 0; i < ARCH_SLOTS; i++) this.slots.push(this.addProminence(material, additive, null));
    // フレアのループのアーケード（俯瞰と光球視点）
    this.addArcade(origin, this.overview, material, additive);
    this.addArcade(LOCAL_CENTER, this.photosphere, material, additive);

    // 内部：7/8 の外殻、3 枚の断面、光子の軌跡
    mesh(
      new THREE.SphereGeometry(1, 192, 128),
      surface({ center: origin, cellScale: 45, featureScale: 1, spots: GLOBAL_SPOTS, rotate: false, cut: true }),
      this.interior,
    );
    const face = (rx: number, ry: number, shade: number) => {
      const g = new THREE.CircleGeometry(1, 128, 0, Math.PI / 2);
      g.rotateX(rx);
      g.rotateY(ry);
      mesh(
        g,
        material(
          surfaceVertex,
          cutFaceFragment,
          { uSolarLut: { value: this.solarLut }, uProbe: this.probe, uFaceShade: { value: shade } },
          { side: THREE.DoubleSide },
        ),
        this.interior,
      );
    };
    face(0, 0, 1.0); // z = 0 面（x, y ≥ 0）
    face(0, -Math.PI / 2, 0.82); // x = 0 面（y, z ≥ 0）
    face(Math.PI / 2, 0, 0.68); // y = 0 面（x, z ≥ 0）

    this.geometries.push(this.walkGeometry);
    const line = new THREE.Line(
      this.walkGeometry,
      material(walkVertex, walkFragment, { uHead: this.walkHead }, { transparent: true, depthWrite: false }),
    );
    line.frustumCulled = false;
    line.renderOrder = 2;
    this.interior.add(line);
    this.marker = mesh(new THREE.SphereGeometry(0.016, 20, 14), material(surfaceVertex, markerFragment), this.interior, 3);

    this.scene.add(this.overview, this.photosphere, this.interior);
    this.setView('overview');
  }

  private buildSpiculeMesh(mat: THREE.ShaderMaterial): THREE.InstancedMesh {
    const g = new THREE.PlaneGeometry(2, 1, 1, 6);
    g.translate(0, 0.5, 0);
    const a = buildSpicules(SPICULE_MAX);
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(a.base, 3));
    g.setAttribute('aDir', new THREE.InstancedBufferAttribute(a.dir, 3));
    g.setAttribute('aShape', new THREE.InstancedBufferAttribute(a.shape, 4));
    this.geometries.push(g);
    const m = new THREE.InstancedMesh(g, mat, SPICULE_MAX);
    m.frustumCulled = false;
    m.renderOrder = 1;
    return m;
  }

  /** プロミネンスの箱（単位立方体を行列で合わせる）。arch が null なら空の枠（setSite で割り当てる） */
  private addProminence(
    material: (v: string, f: string, u: Record<string, THREE.IUniform>, e: THREE.ShaderMaterialParameters) => THREE.ShaderMaterial,
    additive: THREE.ShaderMaterialParameters,
    arch: ProminenceArch | null,
  ): { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> } {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0.5, 0.5, 0.5);
    const mat = material(
      surfaceVertex,
      prominenceFragment,
      {
        uSunCenter: { value: LOCAL_CENTER.clone() },
        uOrigin: { value: new THREE.Vector3() },
        uToLocal: { value: new THREE.Matrix3() },
        uBoxMin: { value: new THREE.Vector3() },
        uBoxMax: { value: new THREE.Vector3() },
        uHalfSpan: { value: 0.01 },
        uHeight: { value: 0.01 },
        uWidth: { value: 0.001 },
        uSeed: { value: 0 },
        uGain: { value: 0 },
        uSteps: this.promSteps,
      },
      // 裏面を描くので箱の中にカメラが入っても欠けない。太陽面による遮蔽はシェーダー内で計算する
      { ...additive, side: THREE.BackSide, depthTest: false },
    );
    this.geometries.push(g);
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    m.renderOrder = 2;
    m.visible = false;
    this.photosphere.add(m);
    const slot = { mesh: m, u: mat.uniforms };
    if (arch) this.placeArch(slot, arch, 1);
    return slot;
  }

  /** 枠にアーチを置く（座標は光球視点：足元が原点、太陽中心は (0, −1, 0)） */
  private placeArch(slot: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }, arch: ProminenceArch, gain: number): void {
    const margin = 3 * arch.width;
    const min = new THREE.Vector3(-arch.halfSpan - margin, -0.012, -margin);
    const max = new THREE.Vector3(arch.halfSpan + margin, arch.height + margin, margin);
    const size = max.clone().sub(min);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(...arch.tangent),
      new THREE.Vector3(...arch.up),
      new THREE.Vector3(...arch.normal),
    );
    const u = slot.u;
    u.uToLocal.value.setFromMatrix4(basis).transpose();
    u.uOrigin.value.set(...arch.origin);
    u.uBoxMin.value.copy(min);
    u.uBoxMax.value.copy(max);
    u.uHalfSpan.value = arch.halfSpan;
    u.uHeight.value = arch.height;
    u.uWidth.value = arch.width;
    u.uSeed.value = arch.seed;
    u.uGain.value = gain;
    basis.setPosition(...arch.origin);
    slot.mesh.matrix.copy(basis).multiply(new THREE.Matrix4().makeTranslation(min.x, min.y, min.z)).multiply(new THREE.Matrix4().makeScale(size.x, size.y, size.z));
    slot.mesh.matrixWorldNeedsUpdate = true;
    slot.mesh.visible = gain > 0.001;
  }

  /**
   * 光球に立つ地点（ADR 0083）：日面緯度 [deg] と、日面の向き（+y が北極）→ 足元の座標系（+y が鉛直）の回転 [x, y, z, w]。
   * プロミネンスと黒点は太陽の表面の目録（SURFACE_CATALOG）から地点の近くのものを拾うので、地点を動かすと景色の中を流れる。
   * null なら立つ地点によらない固定の景色（sun-showcase）
   */
  setSite(latDeg: number | null, toLocal: readonly [number, number, number, number] | null): void {
    const key = latDeg === null || !toLocal ? 'fixed' : `${toLocal.join(',')}`;
    if (key === this.siteKey) return;
    this.siteKey = key;
    if (latDeg === null || !toLocal) {
      this.holeLocal.value = 0;
      this.spiculeHeight.value = 1;
      for (const m of this.fixedArches) m.visible = true;
      for (const sl of this.slots) sl.mesh.visible = false;
      LOCAL_SPOTS.forEach((sp, i) => this.localSpots.value[i]?.set(sp[0], sp[1], sp[2], sp[3]));
      this.siteRot.value.identity();
      this.spic.uSpicEast.value.set(1, 0, 0);
      this.spic.uSpicNorth.value.set(0, 0, -1);
      this.spic.uSpicShift.value.set(0, 0);
      return;
    }
    const z = solarSurfaceZone(latDeg);
    this.holeLocal.value = z.polarHole;
    this.spiculeHeight.value = z.spiculeHeight;
    for (const m of this.fixedArches) m.visible = false;
    const q = new THREE.Quaternion(toLocal[0], toLocal[1], toLocal[2], toLocal[3]);
    const qInv = q.clone().invert();
    const v = new THREE.Vector3();
    const local = (d: readonly number[]): [number, number, number] => {
      v.set(d[0], d[1], d[2]).applyQuaternion(q);
      return [v.x, v.y, v.z];
    };
    // 光球の模様と黒点は日面の向きで描く（足元の座標系 → 日面の向き）
    this.siteRot.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(qInv));
    // スピキュール：地点の東・北（足元の座標系）と、地点の緯度・経度から決める移動 [rad]
    const siteDir = new THREE.Vector3(0, 1, 0).applyQuaternion(qInv);
    const site: [number, number, number] = [siteDir.x, siteDir.y, siteDir.z];
    const en = eastNorthAt(site);
    this.spic.uSpicEast.value.set(...local(en.east));
    this.spic.uSpicNorth.value.set(...local(en.north));
    const lat = Math.asin(Math.max(-1, Math.min(1, site[1])));
    const lon = Math.atan2(site[0], site[2]);
    this.spic.uSpicShift.value.set(lon * Math.cos(lat), lat);
    // 近い順に拾う（足元からの角距離 = acos(y)）
    const near = SURFACE_CATALOG.arches
      .map((a) => ({ a, up: local(a.dir) }))
      .filter((e) => e.up[1] > Math.cos(ARCH_REACH))
      .sort((x, y) => y.up[1] - x.up[1])
      .slice(0, ARCH_SLOTS);
    this.slots.forEach((sl, i) => {
      const e = near[i];
      if (!e) {
        sl.mesh.visible = false;
        return;
      }
      const { east, north } = eastNorthAt(e.a.dir);
      const c = Math.cos(e.a.heading);
      const s = Math.sin(e.a.heading);
      const along = local([c * east[0] + s * north[0], c * east[1] + s * north[1], c * east[2] + s * north[2]]);
      const arch = archFromDirs(e.up, along, e.a.halfSpan, e.a.height, e.a.width, e.a.seed, e.a.kind);
      this.placeArch(sl, arch, e.a.kind === 'crown' ? CROWN_GAIN : 1);
    });
    const spots = SURFACE_CATALOG.spots
      .map((sp) => ({ sp, up: local(sp.dir) }))
      .filter((e) => e.up[1] > Math.cos(SPOT_REACH))
      .sort((x, y) => y.up[1] - x.up[1]);
    this.localSpots.value.forEach((vec, i) => {
      const e = spots[i];
      // 黒点は日面の向きのまま渡す（光球の模様と同じく uSiteRot で回した座標で比べる）
      if (e) vec.set(e.sp.dir[0], e.sp.dir[1], e.sp.dir[2], e.sp.radius);
      else vec.copy(FAR_SPOT);
    });
  }

  private addArcade(
    center: THREE.Vector3,
    parent: THREE.Group,
    material: (v: string, f: string, u: Record<string, THREE.IUniform>, e: THREE.ShaderMaterialParameters) => THREE.ShaderMaterial,
    additive: THREE.ShaderMaterialParameters,
  ): void {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0.5, 0.5, 0.5);
    this.geometries.push(g);
    const u: Record<string, THREE.IUniform> = {
      uSunCenter: { value: center.clone() },
      uOrigin: { value: new THREE.Vector3() },
      uToLocal: { value: new THREE.Matrix3() },
      uBoxMin: { value: new THREE.Vector3() },
      uBoxMax: { value: new THREE.Vector3() },
      uSteps: this.arcSteps,
      uArc: { value: new THREE.Vector4() },
      uArcShape: { value: new THREE.Vector4() },
      uArcImp: { value: 0 },
      uArcForm: { value: new THREE.Vector2(1, 1) },
    };
    const m = new THREE.Mesh(g, material(surfaceVertex, flareArcadeFragment, u, { ...additive, side: THREE.BackSide, depthTest: false }));
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    m.renderOrder = 2;
    m.visible = false;
    parent.add(m);
    this.arcades.push({ mesh: m, center: center.clone(), u });
  }

  /** フレア（ADR 0049）。null で消す */
  setFlare(fl: SunFlareRender | null): void {
    const U = this.flareU;
    U.uFlareOn.value = fl ? 1 : 0;
    for (const a of this.arcades) a.mesh.visible = !!fl;
    if (!fl) return;
    const site = new THREE.Vector3(...fl.site).normalize();
    const axis = new THREE.Vector3(...fl.axis);
    axis.addScaledVector(site, -axis.dot(site)).normalize();
    const across = new THREE.Vector3().crossVectors(site, axis);
    const shear = RIBBON_SHEAR * fl.halfLen;
    U.uFlareSite.value.copy(site);
    U.uFlareAxis.value.copy(axis);
    U.uFlareGeom.value.set(fl.halfSep, fl.halfLen, RIBBON_WIDTH, shear);
    U.uFlareLight.value.set(fl.ribbonGain, fl.impulsive, fl.whiteLight, 0);
    // δ 型の黒点の対：リボンが行き着く先の両側、中性線に沿って逆向きにずれる
    const reach = fl.s0 + 0.85 * fl.vt + 0.6 * fl.spotRad;
    for (let k = 0; k < 2; k++) {
      const sg = k === 0 ? 1 : -1;
      const p = site.clone().addScaledVector(across, sg * reach).addScaledVector(axis, sg * 0.35 * fl.halfLen).normalize();
      U.uFlareSpots.value[k].set(p.x, p.y, p.z, fl.spotRad);
    }
    // アーケードの箱：x 中性線、y 鉛直、z = x × y（= −across）
    const zA = new THREE.Vector3().crossVectors(axis, site);
    const basis = new THREE.Matrix4().makeBasis(axis, site, zA);
    const toLocal = new THREE.Matrix3().setFromMatrix4(basis).transpose();
    const ex = (1 + 0.15) * fl.halfLen + shear;
    const ez = fl.halfSep + 0.004;
    const min = new THREE.Vector3(-ex, -0.5 * (ex * ex + ez * ez) - 0.001, -ez);
    const max = new THREE.Vector3(ex, 1.3 * fl.halfSep + 0.004, ez);
    const size = max.clone().sub(min);
    for (const a of this.arcades) {
      const origin = a.center.clone().add(site);
      a.u.uOrigin.value.copy(origin);
      a.u.uToLocal.value.copy(toLocal);
      a.u.uBoxMin.value.copy(min);
      a.u.uBoxMax.value.copy(max);
      a.u.uArc.value.set(fl.s0, fl.vt, fl.tauS, fl.tS);
      // ずれの符号：+across 側（z < 0）のリボンが +x へずれる
      a.u.uArcShape.value.set(fl.halfLen, -shear, fl.halfSep, fl.arcadeGain);
      a.u.uArcImp.value = fl.impulsive;
      a.u.uArcForm.value.set(fl.formPeakS, fl.formDecayS);
      const m = basis.clone().setPosition(origin).multiply(new THREE.Matrix4().makeTranslation(min.x, min.y, min.z)).multiply(new THREE.Matrix4().makeScale(size.x, size.y, size.z));
      a.mesh.matrix.copy(m);
      a.mesh.matrixWorldNeedsUpdate = true;
    }
  }

  setView(view: SunSceneView): void {
    // 光球の上に立つと、目（露出）は足元の光球（約 2×10⁷ W m⁻² sr⁻¹）に慣れるので星は見えない。
    // 星の出る黒い空は月面の夜のように冷たく見えた（ユーザーの指摘 2026-12-12）
    this.skyGain.value = view === 'photosphere' ? 0 : SKY_GAIN;
    this.overview.visible = view === 'overview';
    this.photosphere.visible = view === 'photosphere';
    this.interior.visible = view === 'interior';
  }

  setOptions(o: {
    spots: boolean;
    corona: boolean;
    probe: number;
    spiculeCount: number;
    prominenceSteps: number;
    rotation: number;
    teffK?: number;
    granScale?: number;
    contrast?: number;
    skyGainOverride?: number | null;
  }): void {
    this.spotStrength.value = o.spots ? 1 : 0;
    this.corona.visible = o.corona;
    this.probe.value = o.probe;
    this.spicules.count = Math.min(SPICULE_MAX, Math.max(0, Math.floor(o.spiculeCount)));
    this.promSteps.value = o.prominenceSteps;
    this.arcSteps.value = Math.min(160, Math.max(48, 2 * o.prominenceSteps));
    this.rotation.value = o.rotation;
    this.starTeffK.value = o.teffK ?? SOLAR_EFFECTIVE_TEMP_K;
    this.starGranScale.value = o.granScale ?? 1;
    this.starContrast.value = o.contrast ?? 1;
    if (o.skyGainOverride !== undefined && o.skyGainOverride !== null) this.skyGain.value = o.skyGainOverride;
  }

  setWalk(walk: PhotonWalk): void {
    this.walkPoints = foldIntoOctant(walk.points, WALK_OFFSET);
    const n = this.walkPoints.length / 3;
    const index = new Float32Array(n);
    for (let i = 0; i < n; i++) index[i] = i;
    this.walkGeometry.dispose();
    this.walkGeometry.setAttribute('position', new THREE.BufferAttribute(this.walkPoints, 3));
    this.walkGeometry.setAttribute('aIndex', new THREE.BufferAttribute(index, 1));
  }

  /** head：進んだ歩数（小数）。線は直前の頂点まで描き、光子の球は次の頂点へ補間する */
  setWalkHead(head: number): void {
    const n = this.walkPoints.length / 3;
    const h = Math.min(Math.max(head, 0), n - 1);
    const i = Math.floor(h);
    const j = Math.min(i + 1, n - 1);
    const s = h - i;
    this.walkHead.value = h;
    this.walkGeometry.setDrawRange(0, i + 1);
    const p = this.walkPoints;
    this.marker.position.set(
      p[3 * i] + (p[3 * j] - p[3 * i]) * s,
      p[3 * i + 1] + (p[3 * j + 1] - p[3 * i + 1]) * s,
      p[3 * i + 2] + (p[3 * j + 2] - p[3 * i + 2]) * s,
    );
  }

  dispose(): void {
    this.spicules.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.solarLut.dispose();
  }
}
