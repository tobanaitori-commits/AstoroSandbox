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
  private readonly probe = { value: 0.5 };
  private readonly walkHead = { value: 0 };
  private readonly promSteps = { value: 48 };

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
          uSkyGain: { value: 0.6 },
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
    }) =>
      material(surfaceVertex, photosphereFragment, {
        uSunCenter: { value: opts.center.clone() },
        uCellScale: { value: opts.cellScale },
        uFeatureScale: { value: opts.featureScale },
        uRotation: opts.rotate ? this.rotation : { value: 0 },
        uSpots: spotUniform(opts.spots),
        uSpotStrength: this.spotStrength,
        uCut: { value: opts.cut ? 1 : 0 },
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
      surface({ center: LOCAL_CENTER, cellScale: 260, featureScale: 5, spots: LOCAL_SPOTS, rotate: false, cut: false }),
      this.photosphere,
    );
    this.spicules = this.buildSpiculeMesh(material(spiculeVertex, spiculeFragment, {}, { ...additive, side: THREE.DoubleSide }));
    this.photosphere.add(this.spicules);
    for (const arch of PROMINENCES) this.addProminence(arch, material, additive);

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

  setView(view: SunSceneView): void {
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
