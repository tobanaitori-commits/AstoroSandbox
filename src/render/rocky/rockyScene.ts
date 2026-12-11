import * as THREE from 'three';
import { SKY_BODY_MAX } from '../sandbox/skyBodies';
import { METEOR_MAX } from '../sandbox/meteorView';
import type { PlanetRegime } from '../../physics/planetClimate';
import { skyFragment, skyVertex } from '../sun/sunShaders';
import { atmosphereUniforms, eclipseOnlyUniforms } from '../atmosphere/atmosphereTextures';
import { MAX_OCCLUDERS } from '../atmosphere/atmosphereGlsl';
import { AURORA_TOP_KM } from '../../physics/aurora';
import { REGIME_ATMOSPHERE, regimeHasSurfaceClouds, rockyFragment, rockyRimFragment, rockySurfaceFragment, rockySurfaceVertex, rockyVertex, type SurfacePass } from './rockyShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';
import { earthUniforms, loadEarthImages } from './earthTexture';
import { loadMoonImages, moonUniforms } from './moonTexture';
import { planetMapUniforms, requestPlanetMap } from './planetMapTexture';
import type { PlanetMap } from '../sandbox/closeRouting';
import { CLOUD_SITE_LAT_DEG, standSiteBody } from './cloudAmount';

/**
 * sandbox の岩石惑星の近接描画（ADR 0027 V4）。座標系・単位系は rockyShaders.ts のとおり（惑星の半径 = 1）。
 * 区分ごとのマテリアルは最初に使うときに作る（シェーダーの組み立ては区分ごとに違う）。
 */
export interface RockyBody {
  regime: PlanetRegime;
  /** 光源の向き（惑星の座標系、単位ベクトル） */
  sunDir: readonly [number, number, number];
  /** 自転角 [rad] */
  spin: number;
  /** 直下点の温度 [K]・恒星の有効温度 [K]・希釈係数（放射照度 / σT⋆⁴） */
  substellarK: number;
  starTeffK: number;
  dilution: number;
  /** 恒星の円盤の見かけの半径 [rad] */
  sunAngularRadius: number;
  /** 模様をずらす種（天体の ID から） */
  seed: number;
  /** 大気の行進の歩数 */
  atmoSteps: number;
  /** 地表に立つとき：目の高さ（惑星の半径の単位）。null なら外から見る */
  eyeHeight?: number | null;
  /** 雲の量のスライダー（0〜1、既定 0.5 = 気候のまま） */
  cloudAmount?: number;
  /** 立つ地点の体固定の向き（雲の量のスライダーが効く所、ADR 0033）。既定は北緯 35°・経度 0 */
  site?: readonly [number, number, number];
  /** 惑星の半径 [km]（地表に立つときの雲・大気光の高さの尺度） */
  radiusKm?: number;
  /** 地上の風景（ADR 0034）：0 平原・1 海・2 山頂・3 町 */
  landscape?: number;
  /** 地球の実際の地表の画像を貼るか（closeRouting.isEarthLike） */
  earth?: boolean;
  /** オーロラの Kp（ADR 0047、地球だけ）。null・undefined なら描かない */
  auroraKp?: number | null;
  /** 地表から見上げる流星（ADR 0030）：頭と尾（惑星の座標系、半径の単位）、見かけの等級、速さ [km/s] */
  meteors?: readonly { head: readonly [number, number, number]; tail: readonly [number, number, number]; mag: number; speedKmS: number; point?: { flux: number; front: boolean; dist: number; radius: number; sunRad: number } }[];
  /** 小惑星の大気突入（ADR 0039）：火球の向きと放射照度の比（太陽 = 1）、痕の折れ線（半径の単位）と半幅・明るさ */
  impact?: { flashDir: readonly [number, number, number]; flash: number; trail: readonly (readonly [number, number, number])[]; halfWidth: number; dust: number; glow: number } | null;
  /** 月の地図を貼るか（closeRouting.isMoonLike、ADR 0041） */
  moon?: boolean;
  /** 彗星の核（ADR 0037）：大気なしの地表をアルベド約 0.04 に暗く */
  nucleus?: boolean;
  /** 日食の遮蔽天体（ADR 0029）：中心（惑星の座標系、半径の単位）と半径。最大 MAX_OCCLUDERS 個 */
  occluders?: readonly { pos: readonly [number, number, number]; radius: number }[];
  /** 空の近い天体（ADR 0036）：中心・半径（惑星の座標系、半径の単位）、画像の座標への回転、見え方 */
  skyBodies?: readonly {
    pos: readonly [number, number, number];
    radius: number;
    m: THREE.Matrix3;
    mode: 'earth' | 'moon' | 'lunar' | 'lambert' | PlanetMap;
    albedo: readonly [number, number, number];
    /** 極半径 / 赤道半径・環があるか（地図のある惑星、ADR 0050） */
    oblate?: number;
    ring?: boolean;
    /** その天体から見た恒星の向き（ADR 0051）。ないときは観測者から見た向き */
    sunDir?: readonly [number, number, number];
  }[];
  /** 近接描画の地図（ADR 0050）：火星だけ岩石の描画に貼る */
  map?: PlanetMap | null;
}

export class RockyScene {
  readonly scene = new THREE.Scene();
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uBandTheta: { value: 1 },
    uEncodeLdr: { value: 0 },
    /** TAA のフレーム番号（地表から見上げる雲の標本のずらし） */
    uFrame: { value: 0 },
  };
  readonly pixelAngle = { value: 0.001 };
  readonly sky: { uSkyCube: THREE.IUniform; uSkyCubeLdr: THREE.IUniform; uSkyGain: THREE.IUniform };
  /** 全天背景の球（回転させると表示の向きだけ回る） */
  readonly skyDome: THREE.Mesh;
  private readonly body = {
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uSpin: { value: 0 },
    uSeed: { value: new THREE.Vector3() },
    uAtmoSteps: { value: 12 },
    uTss: { value: 0 },
    uStarT: { value: 5772 },
    uDilution: { value: 0 },
    uSunRadius: { value: 0.00465 },
    uAtSunRadius: { value: 0.00465 },
    uEyeH: { value: 1e-5 },
    uCloudAmount: { value: 0.5 },
    uStandSite: { value: new THREE.Vector3(...standSiteBody(CLOUD_SITE_LAT_DEG)) },
    uRadiusKm: { value: 6371 },
    uLandscape: { value: 0 },
    uNucleus: { value: 0 },
    uOcc: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector4()) },
    uOccN: { value: 0 },
    uSkyB: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector4()) },
    uSkyBM: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Matrix3()) },
    uSkyBAlb: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector4()) },
    uSkyBShape: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector2(1, 0)) },
    uSkyBSun: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector3(1, 0, 0)) },
    uSkyBN: { value: 0 },
    uMetH: { value: Array.from({ length: METEOR_MAX }, () => new THREE.Vector4()) },
    uMetT: { value: Array.from({ length: METEOR_MAX }, () => new THREE.Vector4()) },
    uMetN: { value: 0 },
    uMetP: { value: Array.from({ length: METEOR_MAX }, () => new THREE.Vector4()) },
    uFlash: { value: new THREE.Vector4() },
    uTrailP: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
    uTrailN: { value: 0 },
    uTrailW: { value: new THREE.Vector4() },
    uEarth: { value: 0 },
    // オーロラ（ADR 0047）：Kp（負なら描かない）と惑星の半径 [km]
    uAuroraKp: { value: -1 },
    uAuroraRkm: { value: 6371 },
    ...moonUniforms,
    uMoon: { value: 0 },
    ...earthUniforms,
    ...planetMapUniforms,
    uPlanetMap: { value: 0 },
  };
  private readonly groups = new Map<PlanetRegime, THREE.Group>();
  /** 地表に立つときの全天（区分ごと、最初に使うときに作る） */
  private readonly surfaces = new Map<PlanetRegime, THREE.Group>();
  private surfaceOn = false;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly encodeLdr: boolean;
  private regime: PlanetRegime | null = null;

  constructor(noise: THREE.Data3DTexture, blackbody: THREE.DataTexture, skyCube: THREE.CubeTexture, skyCubeLdr: boolean, encodeLdr: boolean) {
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;
    this.encodeLdr = encodeLdr;
    this.sky = { uSkyCube: { value: skyCube }, uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 }, uSkyGain: { value: 0.6 } };
    // 実在の星表（ADR 0028）。this.sky を広げるマテリアルへ一緒に渡す
    Object.assign(this.sky, skyCatalogUniforms);
    this.skyDome = this.mesh(
      new THREE.SphereGeometry(50, 48, 32),
      this.material(skyVertex, skyFragment, { ...this.sky, uPixelAngle: this.pixelAngle }, { side: THREE.BackSide, depthTest: false, depthWrite: false }),
      this.scene,
      -10,
    );
  }

  private material(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}, extra: THREE.ShaderMaterialParameters = {}) {
    const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...this.shared, ...uniforms }, ...extra });
    this.materials.push(m);
    return m;
  }

  private mesh(geometry: THREE.BufferGeometry, mat: THREE.ShaderMaterial, parent: THREE.Object3D, order = 0) {
    this.geometries.push(geometry);
    const m = new THREE.Mesh(geometry, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    parent.add(m);
    return m;
  }

  private group(regime: PlanetRegime): THREE.Group {
    let g = this.groups.get(regime);
    if (g) return g;
    g = new THREE.Group();
    const atmo = REGIME_ATMOSPHERE[regime];
    // 大気の前計算の表（V3 第 2 段。大気ごとに 1 回）
    const luts = atmo ? atmosphereUniforms(atmo) : eclipseOnlyUniforms();
    this.mesh(new THREE.SphereGeometry(1, 192, 128), this.material(rockyVertex, rockyFragment(regime), { ...this.body, ...luts }), g);
    if (atmo) {
      // 大気の上端を少し外まで覆う殻（加算）。裏面を描くので、カメラが大気の中にいても描ける
      // 地球型はオーロラの発光（高さ 450 km まで）も縁の上に描くので、殻をそこまで広げる
      const top = Math.max(1 + atmo.topM / atmo.planetRadiusM, regime === 'temperate' ? 1 + AURORA_TOP_KM / (atmo.planetRadiusM / 1000) : 0);
      this.mesh(
        new THREE.SphereGeometry(top * 1.002, 128, 96),
        this.material(rockyVertex, rockyRimFragment(regime), { ...this.body, ...luts }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide }),
        g,
        1,
      );
    }
    this.groups.set(regime, g);
    this.scene.add(g);
    return g;
  }

  /**
   * 地表に立つときの全天の球（skyDome と同じく天体の座標系へ回す）。地面・空・雲を別のプログラムにして
   * 並列にコンパイルさせる（ADR 0054）。出力を LDR に符号化するときは雲を後から重ねられないので 1 本
   */
  surfaceDome(regime: PlanetRegime): THREE.Group {
    let grp = this.surfaces.get(regime);
    if (grp) return grp;
    grp = new THREE.Group();
    const atmo = REGIME_ATMOSPHERE[regime];
    const luts = atmo ? atmosphereUniforms(atmo) : eclipseOnlyUniforms();
    const geom = new THREE.SphereGeometry(50, 64, 48);
    const passes: SurfacePass[] = this.encodeLdr ? ['all'] : regimeHasSurfaceClouds(regime) ? ['ground', 'sky', 'clouds'] : ['ground', 'sky'];
    for (const pass of passes) {
      const clouds = pass === 'clouds';
      this.mesh(
        geom,
        this.material(rockySurfaceVertex, rockySurfaceFragment(regime, pass), { ...this.body, ...luts, ...this.sky, uPixelAngle: this.pixelAngle }, {
          side: THREE.BackSide,
          depthTest: false,
          depthWrite: false,
          // 雲：色 = 下の色 × 透過率（雲のアルファ）+ 雲の光。アルファ（TAA の反応マスク）は下のまま
          ...(clouds
            ? {
                transparent: true,
                blending: THREE.CustomBlending,
                blendEquation: THREE.AddEquation,
                blendSrc: THREE.OneFactor,
                blendDst: THREE.SrcAlphaFactor,
                blendSrcAlpha: THREE.ZeroFactor,
                blendDstAlpha: THREE.OneFactor,
              }
            : {}),
        }),
        grp,
        clouds ? -9 : -10,
      );
    }
    this.scene.add(grp);
    this.surfaces.set(regime, grp);
    return grp;
  }

  /**
   * 先にコンパイルするため（ADR 0053）：気候の区分の宇宙から見た面と地表の空の材質を作る。今描いていないものは隠したまま
   */
  prepare(regime: PlanetRegime): void {
    const had = this.groups.has(regime);
    const hadS = this.surfaces.has(regime);
    const g = this.group(regime);
    const s = this.surfaceDome(regime);
    if (!had) g.visible = this.regime === regime && !this.surfaceOn;
    if (!hadS) s.visible = this.regime === regime && this.surfaceOn;
  }

  setBody(b: RockyBody): void {
    const surface = b.eyeHeight != null && b.eyeHeight > 0;
    if (this.regime !== b.regime || this.surfaceOn !== surface) {
      for (const g of this.groups.values()) g.visible = false;
      for (const m of this.surfaces.values()) m.visible = false;
      if (surface) this.surfaceDome(b.regime).visible = true;
      else this.group(b.regime).visible = true;
      this.skyDome.visible = !surface;
      this.regime = b.regime;
      this.surfaceOn = surface;
    }
    if (surface) {
      this.body.uEyeH.value = b.eyeHeight!;
      this.surfaces.get(b.regime)!.quaternion.copy(this.skyDome.quaternion);
    }
    this.body.uSunDir.value.set(b.sunDir[0], b.sunDir[1], b.sunDir[2]);
    this.body.uSpin.value = b.spin;
    // 種から模様のずれ（大きく離すと fBm が別の模様になる）
    const s = b.seed * 12.9898;
    this.body.uSeed.value.set(((Math.sin(s) * 43758.5453) % 1) * 17, ((Math.sin(s * 1.7) * 23421.631) % 1) * 17, ((Math.sin(s * 2.3) * 12345.678) % 1) * 17);
    this.body.uAtmoSteps.value = b.atmoSteps;
    this.body.uCloudAmount.value = b.cloudAmount ?? 0.5;
    const site = b.site ?? standSiteBody(CLOUD_SITE_LAT_DEG);
    this.body.uStandSite.value.set(site[0], site[1], site[2]);
    this.body.uRadiusKm.value = b.radiusKm ?? 6371;
    this.body.uLandscape.value = b.landscape ?? 0;
    this.body.uEarth.value = b.earth ? 1 : 0;
    this.body.uAuroraKp.value = b.earth && b.auroraKp != null ? b.auroraKp : -1;
    this.body.uAuroraRkm.value = b.radiusKm ?? 6371;
    this.body.uNucleus.value = b.nucleus ? 1 : 0;
    if (b.earth || (b.skyBodies ?? []).some((c) => c.mode === 'earth')) void loadEarthImages();
    this.body.uMoon.value = b.moon ? 1 : 0;
    if (b.moon || (b.skyBodies ?? []).some((c) => c.mode === 'moon')) void loadMoonImages();
    this.body.uPlanetMap.value = b.map === 'mars' ? 1 : 0;
    if (b.map === 'mars') requestPlanetMap('mars');
    this.body.uTss.value = b.substellarK;
    this.body.uStarT.value = b.starTeffK;
    this.body.uDilution.value = b.dilution;
    this.body.uSunRadius.value = b.sunAngularRadius;
    this.body.uAtSunRadius.value = b.sunAngularRadius;
    const sb = b.skyBodies ?? [];
    const nb = Math.min(sb.length, SKY_BODY_MAX);
    this.body.uSkyBN.value = nb;
    for (let i = 0; i < nb; i++) {
      const c = sb[i];
      this.body.uSkyB.value[i].set(c.pos[0], c.pos[1], c.pos[2], c.radius);
      this.body.uSkyBM.value[i].copy(c.m);
      const code = { lambert: 0, lunar: 1, earth: 2, moon: 3, mars: 4, jupiter: 5, saturn: 6 }[c.mode];
      this.body.uSkyBAlb.value[i].set(c.albedo[0], c.albedo[1], c.albedo[2], code);
      this.body.uSkyBShape.value[i].set(c.oblate ?? 1, c.ring ? 1 : 0);
      const sd = c.sunDir ?? b.sunDir;
      this.body.uSkyBSun.value[i].set(sd[0], sd[1], sd[2]);
      if (code >= 4) requestPlanetMap(c.mode as PlanetMap);
    }
    const met = b.meteors ?? [];
    const nm = Math.min(met.length, METEOR_MAX);
    this.body.uMetN.value = nm;
    for (let i = 0; i < nm; i++) {
      const m = met[i];
      this.body.uMetH.value[i].set(m.head[0], m.head[1], m.head[2], m.mag);
      this.body.uMetT.value[i].set(m.tail[0], m.tail[1], m.tail[2], m.speedKmS);
      // 点の天体（ADR 0051）：x = 光の量（手前なら負）、y = 距離、z = 半径、w = 恒星の見かけの半径
      const pt = m.point;
      if (pt) this.body.uMetP.value[i].set(pt.front ? -pt.flux : pt.flux, pt.dist, pt.radius, pt.sunRad);
      else this.body.uMetP.value[i].set(0, 0, 0, 0);
    }
    const im = b.impact;
    if (im) {
      this.body.uFlash.value.set(im.flashDir[0], im.flashDir[1], im.flashDir[2], im.flash);
      const nt = Math.min(im.trail.length, 8);
      this.body.uTrailN.value = nt;
      for (let i = 0; i < nt; i++) this.body.uTrailP.value[i].set(im.trail[i][0], im.trail[i][1], im.trail[i][2]);
      this.body.uTrailW.value.set(im.halfWidth, im.dust, im.glow, 0);
    } else {
      this.body.uFlash.value.set(0, 0, 0, 0);
      this.body.uTrailN.value = 0;
    }
    const occ = b.occluders ?? [];
    const n = Math.min(occ.length, MAX_OCCLUDERS);
    for (let i = 0; i < n; i++) this.body.uOcc.value[i].set(occ[i].pos[0], occ[i].pos[1], occ[i].pos[2], occ[i].radius);
    this.body.uOccN.value = n;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
