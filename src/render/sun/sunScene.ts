import * as THREE from 'three';
import { foldIntoOctant, type PhotonWalk } from '../../physics/photonRandomWalk';
import { SOLAR_INTERIOR_LUT_SIZE, buildSolarInteriorLut } from '../../physics/solarModel';
import {
  GLOBAL_SPOTS,
  LOCAL_SPOTS,
  PATCH_ANGLE,
  PROMINENCES,
  SPICULE_MAX,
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
  /** δ 型の黒点の半影の角半径 [rad] */
  spotRad: number;
}

/** リボンの幅 [R_sun]（約 2,000 km） */
const RIBBON_WIDTH = 0.0029;
/** リボンの向かい合うずれ（長さの半分に対して） */
const RIBBON_SHEAR = 0.18;
const FAR_SPOT = new THREE.Vector4(0, -1, 0, 1e-4);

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

  private readonly overview = new THREE.Group();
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
    }) =>
      material(surfaceVertex, photosphereFragment, {
        uSunCenter: { value: opts.center.clone() },
        uCellScale: { value: opts.cellScale },
        uFeatureScale: { value: opts.featureScale },
        uRotation: opts.rotate ? this.rotation : { value: 0 },
        uSpots: spotUniform(opts.spots),
        uSpotStrength: this.spotStrength,
        uCut: { value: opts.cut ? 1 : 0 },
        uGranBoost: { value: opts.boost ? 1 : 0 },
        ...this.flareU,
      });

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
      surface({ center: LOCAL_CENTER, cellScale: 260, featureScale: 5, spots: LOCAL_SPOTS, rotate: false, cut: false, boost: true }),
      this.photosphere,
    );
    this.spicules = this.buildSpiculeMesh(material(spiculeVertex, spiculeFragment, {}, { ...additive, side: THREE.DoubleSide }));
    this.photosphere.add(this.spicules);
    for (const arch of PROMINENCES) this.addProminence(arch, material, additive);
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

  private addProminence(
    arch: ProminenceArch,
    material: (v: string, f: string, u: Record<string, THREE.IUniform>, e: THREE.ShaderMaterialParameters) => THREE.ShaderMaterial,
    additive: THREE.ShaderMaterialParameters,
  ): void {
    const margin = 3 * arch.width;
    const min = new THREE.Vector3(-arch.halfSpan - margin, -0.012, -margin);
    const max = new THREE.Vector3(arch.halfSpan + margin, arch.height + margin, margin);
    const g = new THREE.BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z);
    g.translate((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(...arch.tangent),
      new THREE.Vector3(...arch.up),
      new THREE.Vector3(...arch.normal),
    );
    const toLocal = new THREE.Matrix3().setFromMatrix4(basis).transpose();
    basis.setPosition(...arch.origin);
    const mat = material(
      surfaceVertex,
      prominenceFragment,
      {
        uSunCenter: { value: LOCAL_CENTER.clone() },
        uOrigin: { value: new THREE.Vector3(...arch.origin) },
        uToLocal: { value: toLocal },
        uBoxMin: { value: min },
        uBoxMax: { value: max },
        uHalfSpan: { value: arch.halfSpan },
        uHeight: { value: arch.height },
        uWidth: { value: arch.width },
        uSeed: { value: arch.seed },
        uSteps: this.promSteps,
      },
      // 裏面を描くので箱の中にカメラが入っても欠けない。太陽面による遮蔽はシェーダー内で計算する
      { ...additive, side: THREE.BackSide, depthTest: false },
    );
    this.geometries.push(g);
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    m.matrix.copy(basis);
    m.frustumCulled = false;
    m.renderOrder = 2;
    this.photosphere.add(m);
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

  setOptions(o: { spots: boolean; corona: boolean; probe: number; spiculeCount: number; prominenceSteps: number; rotation: number }): void {
    this.spotStrength.value = o.spots ? 1 : 0;
    this.corona.visible = o.corona;
    this.probe.value = o.probe;
    this.spicules.count = Math.min(SPICULE_MAX, Math.max(0, Math.floor(o.spiculeCount)));
    this.promSteps.value = o.prominenceSteps;
    this.arcSteps.value = Math.min(160, Math.max(48, 2 * o.prominenceSteps));
    this.rotation.value = o.rotation;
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
