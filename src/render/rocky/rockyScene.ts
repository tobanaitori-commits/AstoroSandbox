import * as THREE from 'three';
import { SKY_BODY_MAX } from '../sandbox/skyBodies';
import { METEOR_MAX } from '../sandbox/meteorView';
import type { PlanetRegime } from '../../physics/planetClimate';
import { skyFragment, skyVertex } from '../sun/sunShaders';
import { atmosphereUniforms, cachedAtmosphereUniforms, eclipseOnlyUniforms, ensureUmbraLut } from '../atmosphere/atmosphereTextures';
import { MAX_OCCLUDERS, createAtmosphereParamUniforms, setAtmosphereParamUniforms } from '../atmosphere/atmosphereGlsl';
import { EARTH_ATMOSPHERE, resolveAtmosphereParams } from '../../physics/atmosphereScattering';
import { auroraPoleFromTiltDeg, substormState } from '../../physics/aurora';
import { AUREOLE_SPOTS_MAX } from '../../physics/eclipse';
import { ringFragment, ringVertex } from '../compact/compactShaders';
import { isOptionalLayer, type CompileTag } from '../progressiveLayers';
import { REGIME_ATMOSPHERE, rockyCloudFragment, rockyFragment, rockyRimFragment, rockySpaceSplit, rockySurfaceFragment, rockySurfaceVertex, rockyVertex, surfacePasses, type SurfacePass } from './rockyShaders';

// 地表の空のプログラムの描く順と合成（ADR 0054、ADR 0097・0098 で並べ替え）。
// 星（不透明）→ オーロラの空の側（足す）→ 空（色 = 空 + 下 × アルファ）→ 地面 → 湖面 → 風景の形（ビル・木・山並み、不透明で上書き、ADR 0101）
// → オーロラの地面の側（足す）→ 雲。星・空・オーロラ・地面は風景によらない 1 本（区分ごとに材質も 1 つ）。
// 星・オーロラ・空は不透明の列に置く（透明の列は不透明の列の後に描かれ、地面より先に描けない）。three は不透明でも CustomBlending を使う
/** 地表の空の材質の鍵：区分と風景の番号（ADR 0054 追記 2） */
function surfaceKey(regime: PlanetRegime, land: number): string {
  return `${regime}:${land}`;
}
export const SURFACE_PASS_ORDER: Record<SurfacePass, number> = { all: -10, stars: -10.5, aurora: -10.45, sky: -10.4, ground: -10, water: -9.98, features: -9.95, clouds: -9 };
/** オーロラの地面の側（高い所から見下ろす地面の上、ADR 0098）：地面の後 */
export const AURORA_GROUND_ORDER = -9.9;
export const SURFACE_PASS_BLEND: Record<SurfacePass, Partial<THREE.ShaderMaterialParameters>> = {
  all: {},
  ground: {},
  water: {},
  features: {},
  // 星：いちばん先に、空の画素へそのまま書く（アルファは TAA の反応マスク）
  stars: {},
  // オーロラ（ADR 0054 追記 2）：色 = 下の色 + オーロラ。アルファ（反応マスク）は下のまま。空の側は空の前、地面の側は地面の後
  aurora: {
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  },
  // 空：色 = 空の色 + 下（星・オーロラ）× 空のアルファ（順応 × 日食の月・空の天体に隠れない割合）。アルファは下のまま
  sky: {
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  },
  // 雲：色 = 下の色 × 透過率（雲のアルファ）+ 雲の光。アルファ（TAA の反応マスク）は下のまま
  clouds: {
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  },
};
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';
import { earthUniforms, loadEarthImages } from './earthTexture';
import { loadMoonImages, moonUniforms } from './moonTexture';
import { auroraUniforms, setAuroraState } from './auroraGlsl';
import { planetMapUniforms, requestPlanetMap } from './planetMapTexture';
import type { PlanetMap } from '../sandbox/closeRouting';
import type { MoonLook } from '../sandbox/moonLooks';
import { CLOUD_SITE_LAT_DEG, convectionForBody, standSiteBody } from './cloudAmount';
import { WEATHER_DEFAULT, rainExtinctionPerKm, rainStreakStrength, weatherParams, type WeatherKind } from './weather';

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
  /** 天気の選択（ADR 0094、weather.ts）。既定は晴れ */
  weather?: WeatherKind;
  /** 雨の筋の時計 [s]（実時間） */
  rainClock?: number;
  /** 立つ地点の体固定の向き（雲の量のスライダーが効く所、ADR 0033）。既定は北緯 35°・経度 0 */
  site?: readonly [number, number, number];
  /** 惑星の半径 [km]（地表に立つときの雲・大気光の高さの尺度） */
  radiusKm?: number;
  /** 地上の風景（ADR 0034・0068）：0 地平線・1 高原と湖畔・2 森林・3 都市・4 高地天文台・5 水平線（海） */
  landscape?: number;
  /** 地球の実際の地表の画像を貼るか（closeRouting.isEarthLike） */
  earth?: boolean;
  /** オーロラの Kp（ADR 0047）。null・undefined なら描かない */
  auroraKp?: number | null;
  /** オーロラの磁軸の傾き [deg]・パレット (0=地球, 1=H₂/He, 2=CO₂, 3=氷惑星, 4=イオ)・発生形態・オフセット・イオ座標 */
  auroraTiltDeg?: number;
  auroraPalette?: number;
  auroraMode?: number;
  auroraOffset?: readonly [number, number, number];
  auroraSpot?: readonly [number, number, number, number] | null;
  /** 一般化された大気パラメータ（成分コード・気圧倍率・もや倍率） */
  atmo?: { comp: number; pressure: number; haze: number } | null;
  /** オーロラの動きの時計 [s]（描画の時計、サブストームの位相、ADR 0077） */
  auroraClock?: number;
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
  /** 光暈を出す光の点（ADR 0029 追記 2026-12-16、physics/eclipse の aureoleSpots）：向き（惑星の座標系）と重み。空なら太陽の中心 */
  aureole?: readonly (readonly [number, number, number, number])[];
  /** 照らす恒星までの距離（惑星の半径の単位）。日食の視差を点ごとに直す（ADR 0029 追記 2026-12-16）。0 は無限遠 */
  sunDistR?: number;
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
    ringParams?: readonly [number, number, number, number];
    /** その天体から見た恒星の向き（ADR 0051）。ないときは観測者から見た向き */
    sunDir?: readonly [number, number, number];
  }[];
  /** 立っている天体自身の環（土星など、雲頂・地表から見上げたときに空に描く） */
  selfRing?: boolean;
  selfOblate?: number;
  selfRingParams?: readonly [number, number, number, number];
  /** 近接描画の地図（ADR 0050）：火星だけ岩石の描画に貼る */
  map?: PlanetMap | null;
  /** 氷惑星か（ADR 0058、雲頂の色をほかの氷惑星の模様に） */
  ice?: boolean;
  /** 見分けた衛星の色・模様（ADR 0058、moonLooks.ts）。null なら区分の既定の模様 */
  look?: MoonLook | null;
  /** 日食グラス（ADR 0060）：地表に立つとき、透過率 10⁻⁵ のフィルター越しに見る */
  /** 太陽のフィルター（ADR 0060・0089）：0 なし・1 日食グラス（白色光）・2 Hα */
  sunFilter?: number;
  /** 「見やすく」：点の惑星・衛星を大きく明るく描く */
  pointBoost?: boolean;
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
  /** 惑星自身の環（赤道面 y = 0、近接宇宙視点のみ表示。地表視点では sf_selfRing が空に描く） */
  private readonly ring: THREE.Mesh;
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
    uConvect: { value: 0 },
    uOvercast: { value: 0 },
    uOvercastTau: { value: 0 },
    uRainBeta: { value: 0 },
    uRainStreak: { value: 0 },
    uStorm: { value: 0 },
    uRainClock: { value: 0 },
    uStandSite: { value: new THREE.Vector3(...standSiteBody(CLOUD_SITE_LAT_DEG)) },
    uRadiusKm: { value: 6371 },
    uLandscape: { value: 0 },
    uNucleus: { value: 0 },
    uOcc: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector4()) },
    uOccN: { value: 0 },
    uAur: { value: Array.from({ length: AUREOLE_SPOTS_MAX }, () => new THREE.Vector4()) },
    uAurN: { value: 0 },
    uOccSunD: { value: 0 },
    uSkyB: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector4()) },
    uSkyBM: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Matrix3()) },
    uSkyBAlb: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector4()) },
    uSkyBShape: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector2(1, 0)) },
    uSkyBRingParams: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector4(1.235, 2.27, 1, 1)) },
    uSkyBSun: { value: Array.from({ length: SKY_BODY_MAX }, () => new THREE.Vector3(1, 0, 0)) },
    uSkyBN: { value: 0 },
    uSelfRing: { value: 0 },
    uSelfOblate: { value: 1 },
    uSelfRingParams: { value: new THREE.Vector4(1.235, 2.27, 1, 1) },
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
    // 発光の表・サブストーム（ADR 0077）
    ...auroraUniforms,
    ...createAtmosphereParamUniforms(EARTH_ATMOSPHERE),
    uAtTrans: { value: null as unknown as THREE.DataTexture },
    uAtMs: { value: null as unknown as THREE.DataTexture },
    uAtIrr: { value: null as unknown as THREE.DataTexture },
    ...moonUniforms,
    uMoon: { value: 0 },
    ...earthUniforms,
    ...planetMapUniforms,
    uPlanetMap: { value: 0 },
    uGasMap: { value: 0 },
    uSunFilter: { value: 0 },
    uPointBoost: { value: 0 },
    uLookOn: { value: 0 },
    uLookBright: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
    uLookDark: { value: new THREE.Vector3(0.2, 0.2, 0.2) },
    uLookP: { value: new THREE.Vector4() },
    uLookQ: { value: new THREE.Vector4() },
    uLookLine: { value: new THREE.Vector3() },
    uLookCap: { value: new THREE.Vector3(1, 1, 1) },
  };
  private readonly skyPatchU = {
    uSkyPatch: { value: null as THREE.Texture | null },
    uSkyPatchVP: { value: new THREE.Matrix4() },
    uSkyPatchOn: { value: 0 },
  };

  /** 地表から見上げる彗星の画面の解像度のテクスチャ（ADR 0059）。null なら使わない（彗星はキューブマップの側） */
  setSkyPatch(p: { texture: THREE.Texture; viewProj: THREE.Matrix4 } | null): void {
    this.skyPatchU.uSkyPatchOn.value = p ? 1 : 0;
    if (!p) return;
    this.skyPatchU.uSkyPatch.value = p.texture;
    this.skyPatchU.uSkyPatchVP.value.copy(p.viewProj);
  }

  private readonly groups = new Map<PlanetRegime, THREE.Group>();
  /** 地表に立つときの全天（区分ごと、最初に使うときに作る） */
  /** 地表の空は区分と風景ごと（ADR 0054 追記 2）。鍵は surfaceKey */
  private readonly surfaces = new Map<string, THREE.Group>();
  /** 星・空・オーロラの材質（区分ごと、どの風景の地表の空でも使う、ADR 0097・0098）。鍵は「区分:層」 */
  private readonly sharedSurface = new Map<string, THREE.ShaderMaterial[]>();
  /** 今描いている地表の空の風景の番号 */
  private land = 0;
  private surfaceOn = false;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly encodeLdr: boolean;
  private regime: PlanetRegime | null = null;

  constructor(noise: THREE.Data3DTexture, blackbody: THREE.DataTexture, skyCube: THREE.CubeTexture, skyCubeLdr: boolean, encodeLdr: boolean) {
    const defLuts = atmosphereUniforms(EARTH_ATMOSPHERE);
    this.body.uAtTrans.value = defLuts.uAtTrans.value;
    this.body.uAtMs.value = defLuts.uAtMs.value;
    this.body.uAtIrr.value = defLuts.uAtIrr.value;
    this.shared.uNoise.value = noise;
    this.shared.uBlackbody.value = blackbody;
    this.shared.uEncodeLdr.value = encodeLdr ? 1 : 0;
    this.encodeLdr = encodeLdr;
    this.sky = { uSkyCube: { value: skyCube }, uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 }, uSkyGain: { value: 0.6 } };
    // 彗星を画面の解像度で（ADR 0059）。地表の空の材質だけが読む
    Object.assign(this.sky, this.skyPatchU);
    // 実在の星表（ADR 0028）。this.sky を広げるマテリアルへ一緒に渡す
    Object.assign(this.sky, skyCatalogUniforms);
    this.skyDome = this.mesh(
      new THREE.SphereGeometry(50, 48, 32),
      this.material(skyVertex, skyFragment, { ...this.sky, uPixelAngle: this.pixelAngle }, { side: THREE.BackSide, depthTest: false, depthWrite: false }, { layer: 'background' }),
      this.scene,
      -10,
    );
    const ringGeometry = new THREE.RingGeometry(0.5, 1.0, 256, 4);
    ringGeometry.rotateX(-Math.PI / 2);
    this.ring = this.mesh(
      ringGeometry,
      this.material(
        ringVertex,
        ringFragment,
        {
          uOblate: this.body.uSelfOblate,
          uSunDir: this.body.uSunDir,
          uRingParams: this.body.uSelfRingParams,
        },
        { transparent: true, depthWrite: false, side: THREE.DoubleSide },
        { layer: 'ring' },
      ),
      this.scene,
      2,
    );
    this.ring.visible = false;
  }

  /**
   * tag：進捗バーと「できたものから描く」（ADR 0093）のための札。任意の層（optionalLayer）の材質には溶け込みの uLayerFade を持たせる
   */
  private material(
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    extra: THREE.ShaderMaterialParameters = {},
    tag?: Omit<CompileTag, 'scene' | 'optional'>,
  ) {
    const optional = tag ? isOptionalLayer(tag.layer) : false;
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { ...this.shared, ...uniforms, uLayerFade: { value: 1 } },
      ...extra,
    });
    if (tag) m.userData.compileTag = { scene: 'rocky', ...tag, optional } satisfies CompileTag;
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
    // 大気の前計算の表（V3 第 2 段）。大気のある区分は this.body の動的テクスチャ＆パラメータを使う
    const luts = atmo ? {} : eclipseOnlyUniforms();
    // 宇宙から見る面を分ける（ADR 0093）：地面・雲・大気の縁（円盤の上のオーロラも）を別のプログラムにし、済んだものから描く
    const split = rockySpaceSplit(regime, this.encodeLdr);
    const sphere = new THREE.SphereGeometry(1, 192, 128);
    this.mesh(sphere, this.material(rockyVertex, rockyFragment(regime, split), { ...this.body, ...luts }, {}, { layer: 'ground', regime, surface: false }), g);
    if (!split.clouds) {
      // 同じ球をもう一度（深度は同じなので LessEqual で通る）。色 = 下 × アルファ + 雲の光。アルファ（TAA の反応マスク）は下のまま
      this.mesh(
        sphere,
        this.material(
          rockyVertex,
          rockyCloudFragment(regime),
          { ...this.body, ...luts },
          {
            transparent: true,
            depthWrite: false,
            blending: THREE.CustomBlending,
            blendEquation: THREE.AddEquation,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.SrcAlphaFactor,
            blendSrcAlpha: THREE.ZeroFactor,
            blendDstAlpha: THREE.OneFactor,
          },
          { layer: 'clouds', regime, surface: false },
        ),
        g,
        0.5,
      );
    }
    // 大気の上端・オーロラ殻を余裕を持って覆う殻（加算）。大気なし衛星（ガニメデ・エウロパ・イオ、hScale 2.5）も切れない大きさにする
    const top = atmo ? Math.max(1.2, 1 + (atmo.topM / atmo.planetRadiusM) * 1.1) : 1.75;
    this.mesh(
      new THREE.SphereGeometry(top, 128, 96),
      this.material(
        rockyVertex,
        rockyRimFragment(regime, !split.aurora),
        { ...this.body, ...luts },
        // 円盤の上のオーロラも描くときは、殻の奥の面が惑星に隠れないよう深度を見ない（場面には惑星と環しかない）
        { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: split.aurora, side: THREE.BackSide },
        { layer: 'atmo', regime, surface: false },
      ),
      g,
      1,
    );
    this.groups.set(regime, g);
    this.scene.add(g);
    return g;
  }

  /**
   * 地表に立つときの全天の球（skyDome と同じく天体の座標系へ回す）。地面・空・雲を別のプログラムにして
   * 並列にコンパイルさせる（ADR 0054）。出力を LDR に符号化するときは雲を後から重ねられないので 1 本
   */
  surfaceDome(regime: PlanetRegime, land = 0): THREE.Group {
    const key = surfaceKey(regime, land);
    let grp = this.surfaces.get(key);
    if (grp) return grp;
    grp = new THREE.Group();
    const atmo = REGIME_ATMOSPHERE[regime];
    const luts = atmo ? {} : eclipseOnlyUniforms();
    const geom = new THREE.SphereGeometry(50, 64, 48);
    for (const pass of surfacePasses(regime, this.encodeLdr, land)) {
      const make = (l: number) =>
        this.material(rockySurfaceVertex, rockySurfaceFragment(regime, pass, l), { ...this.body, ...luts, ...this.sky, uPixelAngle: this.pixelAngle }, {
          side: THREE.BackSide,
          depthTest: false,
          depthWrite: false,
          ...SURFACE_PASS_BLEND[pass],
        }, { layer: pass, regime, surface: true, land: l });
      // 星・空・オーロラ・地面の材質は区分ごとに 1 つ（風景によらない、ADR 0097・0098・0101）
      if (pass === 'stars' || pass === 'sky' || pass === 'aurora' || pass === 'ground') {
        const key = `${regime}:${pass}`;
        let mats = this.sharedSurface.get(key);
        if (!mats) {
          if (pass === 'aurora') {
            // 同じプログラムを空の側（0）と地面の側（1）の 2 回（同じ源なので three はプログラムを 1 つだけ作る）
            mats = [0, 1].map((side) => {
              const m = make(0);
              m.uniforms.uAuroraSide = { value: side };
              return m;
            });
          } else mats = [make(0)];
          this.sharedSurface.set(key, mats);
        }
        mats.forEach((m, k) => this.mesh(geom, m, grp, pass === 'aurora' && k === 1 ? AURORA_GROUND_ORDER : SURFACE_PASS_ORDER[pass]));
      } else this.mesh(geom, make(land), grp, SURFACE_PASS_ORDER[pass]);
    }
    this.scene.add(grp);
    this.surfaces.set(key, grp);
    return grp;
  }

  /** 気候の区分の宇宙から見た面（surface = false）・地表の空（true）の材質。まだ作っていなければ空（天体ごとの準備の印） */
  materialsOf(regime: PlanetRegime, surface: boolean, land = 0): THREE.Material[] {
    const g = surface ? this.surfaces.get(surfaceKey(regime, land)) : this.groups.get(regime);
    const out: THREE.Material[] = [];
    g?.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) out.push(...(Array.isArray(m) ? m : [m]));
    });
    return out;
  }

  /**
   * 先にコンパイルするため（ADR 0053）：気候の区分の宇宙から見た面と地表の空の材質を作る。今描いていないものは隠したまま
   */
  prepare(regime: PlanetRegime, land = 0): void {
    this.prepareSpace(regime);
    this.prepareStand(regime, land);
  }

  /** 宇宙から見た面の材質だけを作る（今描いていなければ隠したまま） */
  prepareSpace(regime: PlanetRegime): void {
    const had = this.groups.has(regime);
    const g = this.group(regime);
    if (!had) g.visible = this.regime === regime && !this.surfaceOn;
  }

  /** 地表に立つ空の材質だけを作る（ガス惑星の雲の上は宇宙から見た岩石の面を使わないので、こちらだけ、ADR 0054 追記 3） */
  prepareStand(regime: PlanetRegime, land = 0): void {
    const hadS = this.surfaces.has(surfaceKey(regime, land));
    const s = this.surfaceDome(regime, land);
    if (!hadS) s.visible = this.regime === regime && this.surfaceOn && this.land === land;
  }

  setBody(b: RockyBody): void {
    const surface = b.eyeHeight != null && b.eyeHeight > 0;
    const land = Math.round(b.landscape ?? 0);
    if (this.regime !== b.regime || this.surfaceOn !== surface || (surface && this.land !== land)) {
      for (const g of this.groups.values()) g.visible = false;
      for (const m of this.surfaces.values()) m.visible = false;
      if (surface) this.surfaceDome(b.regime, land).visible = true;
      else this.group(b.regime).visible = true;
      this.skyDome.visible = !surface;
      this.regime = b.regime;
      this.surfaceOn = surface;
      this.land = land;
    }
    if (surface) {
      this.body.uEyeH.value = b.eyeHeight!;
      this.surfaces.get(surfaceKey(b.regime, land))!.quaternion.copy(this.skyDome.quaternion);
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
    // 入道雲（ADR 0065 追記）：地球型の空だけ。季節・緯度・地方時から
    // 天気の選択（ADR 0094）：地球型の空だけ（凍結した惑星の雲は層の雲・雨なし）
    const wx = weatherParams(b.regime === 'temperate' ? (b.weather ?? WEATHER_DEFAULT) : WEATHER_DEFAULT);
    this.body.uConvect.value = b.regime === 'temperate' ? Math.max(convectionForBody(b.sunDir, b.spin, site), wx.storm) : 0;
    this.body.uOvercast.value = wx.overcast;
    this.body.uOvercastTau.value = wx.tau;
    this.body.uRainBeta.value = wx.overcast > 0 || wx.rainMmH > 0 ? rainExtinctionPerKm(wx.rainMmH) : 0;
    this.body.uRainStreak.value = rainStreakStrength(wx.rainMmH);
    this.body.uStorm.value = wx.storm;
    this.body.uRainClock.value = b.rainClock ?? 0;
    this.body.uRadiusKm.value = b.radiusKm ?? 6371;
    this.body.uLandscape.value = b.landscape ?? 0;
    const baseAtmo = REGIME_ATMOSPHERE[b.regime];
    if (baseAtmo) {
      const eff = resolveAtmosphereParams(baseAtmo, b.atmo?.comp ?? 0, b.atmo?.pressure ?? 1, b.atmo?.haze ?? 1);
      setAtmosphereParamUniforms(this.body, eff);
      const luts = cachedAtmosphereUniforms(eff);
      this.body.uAtTrans.value = luts.uAtTrans.value;
      this.body.uAtMs.value = luts.uAtMs.value;
      this.body.uAtIrr.value = luts.uAtIrr.value;
      // 月食の影の表は太陽の見かけの半径で変わる（ADR 0086）
      ensureUmbraLut(luts.uAtIrr.value, b.sunAngularRadius);
    }
    this.body.uEarth.value = b.earth ? 1 : 0;
    const auKp = b.auroraKp ?? -1;
    const hasAu = auKp >= 0;
    this.body.uAuroraKp.value = hasAu ? auKp : -1;
    if (!auroraUniforms.uAuroraTable.value || hasAu) setAuroraState(substormState(b.auroraClock ?? 0, Math.max(0, auKp)));
    this.body.uAuroraRkm.value = b.radiusKm ?? 6371;
    const pole = auroraPoleFromTiltDeg(b.auroraTiltDeg ?? 9.2);
    this.body.uAuroraPole.value.set(pole[0], pole[1], pole[2]);
    this.body.uAuroraPalette.value = b.auroraPalette ?? 0;
    this.body.uAuroraMode.value = b.auroraMode ?? 0;
    const off = b.auroraOffset ?? [0, 0, 0];
    this.body.uAuroraOffset.value.set(off[0], off[1], off[2]);
    const sp = b.auroraSpot ?? [0, 0, 1, 0];
    this.body.uAuroraSpot.value.set(sp[0], sp[1], sp[2], sp[3]);
    this.body.uAuroraHScale.value = b.regime === 'gas' || b.regime === 'ice' ? 4.0 : b.regime === 'airless' ? 2.5 : b.regime === 'thin' ? 1.3 : 1.0;
    this.body.uNucleus.value = b.nucleus ? 1 : 0;
    if (b.earth || (b.skyBodies ?? []).some((c) => c.mode === 'earth')) void loadEarthImages();
    this.body.uMoon.value = b.moon ? 1 : 0;
    if (b.moon || (b.skyBodies ?? []).some((c) => c.mode === 'moon')) void loadMoonImages();
    this.body.uPlanetMap.value = b.map === 'mars' ? 1 : 0;
    if (b.map === 'mars') requestPlanetMap('mars');
    // ガス惑星・氷惑星の雲頂（ADR 0058）
    const gasCode = b.map === 'jupiter' ? 1 : b.map === 'saturn' ? 2 : b.map === 'uranus' ? 3 : b.map === 'neptune' ? 4 : b.ice ? 5 : 0;
    this.body.uGasMap.value = gasCode;
    this.body.uSelfRing.value = b.selfRing ? 1 : 0;
    this.body.uSelfOblate.value = b.selfOblate ?? 1;
    const srp = b.selfRingParams ?? [1.235, 2.27, 1, 1];
    this.body.uSelfRingParams.value.set(srp[0], srp[1], srp[2], srp[3]);
    this.ring.visible = Boolean(b.selfRing) && !surface;
    this.body.uSunFilter.value = b.sunFilter ?? 0;
    this.body.uPointBoost.value = b.pointBoost ? 1 : 0;
    if (b.map === 'jupiter' || b.map === 'saturn') requestPlanetMap(b.map);
    const lk = b.look ?? null;
    this.body.uLookOn.value = lk ? 1 : 0;
    if (lk) {
      this.body.uLookBright.value.set(lk.bright[0], lk.bright[1], lk.bright[2]);
      this.body.uLookDark.value.set(lk.dark[0], lk.dark[1], lk.dark[2]);
      this.body.uLookP.value.set(lk.darkFrac, lk.craters, lk.rays, lk.lineae);
      this.body.uLookQ.value.set(lk.volcanic, lk.twoTone, lk.cap, lk.haze);
      this.body.uLookLine.value.set(lk.lineaeColor[0], lk.lineaeColor[1], lk.lineaeColor[2]);
      this.body.uLookCap.value.set(lk.capColor[0], lk.capColor[1], lk.capColor[2]);
    }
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
      // 天王星・海王星は色だけのランベルト球（skyBodyLook も lambert を返す）
      const code = { lambert: 0, lunar: 1, earth: 2, moon: 3, mars: 4, jupiter: 5, saturn: 6, uranus: 0, neptune: 0 }[c.mode];
      this.body.uSkyBAlb.value[i].set(c.albedo[0], c.albedo[1], c.albedo[2], code);
      this.body.uSkyBShape.value[i].set(c.oblate ?? 1, c.ring ? 1 : 0);
      const rp = c.ringParams ?? [1.235, 2.27, 1, 1];
      this.body.uSkyBRingParams.value[i].set(rp[0], rp[1], rp[2], rp[3]);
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
    this.body.uOccSunD.value = b.sunDistR ?? 0;
    const aur = n > 0 ? (b.aureole ?? []) : [];
    const na = Math.min(aur.length, AUREOLE_SPOTS_MAX);
    for (let i = 0; i < na; i++) this.body.uAur.value[i].set(aur[i][0], aur[i][1], aur[i][2], aur[i][3]);
    // 遮蔽があって光の点がない（皆既）ときは −1：光暈なし
    this.body.uAurN.value = n > 0 ? (na > 0 ? na : -1) : 0;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
