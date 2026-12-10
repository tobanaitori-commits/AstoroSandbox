import * as THREE from 'three';
import type { ScaleMode } from '../../experiments/stellar-evolution/params';
import type { RemnantKind } from '../../physics/phaseTransitions';
import { R_SUN_PER_AU, type StellarState } from '../../physics/stellarEvolution';
import { billboardVertex, glowFragment } from '../comet/cometShaders';
import { shellFragment, surfaceVertex } from '../supernova/supernovaShaders';
import {
  lensSkyFragment,
  lensSkyVertex,
  markerFragment,
  orbitFragment,
  orbitVertex,
  planetFragment,
  planetVertex,
  starFragment,
} from './stellarShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';

/**
 * stellar-evolution のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。座標系・単位系は stellarShaders.ts のとおり（AU）。
 * 表示は update() に渡す状態だけで決まるので、撮影モードで再現できる。
 *
 * 表示上の約束 [ILLUSTRATIVE]：
 *   - 誇張表示では、0.05 AU より小さい星を R_disp = 0.05 (R/0.05)^0.35 に拡大する（実スケールでは R そのもの）
 *   - 惑星の大きさは誇張（実スケールでは実際の半径。どちらでも位置は輪の印で示す）
 *   - 公転の速さは表示用（年齢の進み方とは無関係）
 *   - 惑星状星雲・超新星の殻の大きさは大幅に縮小
 *   - 重力レンズ：誇張表示では天体の大きさを拡大しても R_s/R（コンパクトさ）を保つように R_s も同じ倍率で拡大する
 *     （表面すれすれの曲がり角 2R_s/R は実際の値のまま）。値は実験側（StellarSceneState.lens）で決める
 */

export interface StellarPlanetView {
  id: string;
  /** 現在の軌道長半径 [AU]（断熱的な広がりを含む） */
  aAU: number;
  /** 表示上の公転の位相 [rad] */
  phase: number;
  /** 飲み込まれた（以後は描かない） */
  engulfed: boolean;
  /** 飲み込まれてからの画面の秒（閃光用。飲み込まれていない・ずっと前なら −1） */
  engulfFlashS: number;
  /** 平衡温度 [K] */
  teqK: number;
  /** 超新星の後に束縛を失って飛び去る距離 [AU]（表示用。束縛されていれば 0） */
  escapeAU: number;
}

export interface StellarSceneState {
  star: StellarState;
  scale: ScaleMode;
  planets: StellarPlanetView[];
  /** 表示時間 [s]（模様の流れ） */
  visualTime: number;
  /** 惑星状星雲の年齢 [年]（AGB の頂点から。それより前は −1）と、中心星が電離できるか（0〜1） */
  nebulaAgeYr: number;
  nebulaIonization: number;
  /** 重力崩壊からの画面の秒（−1：崩壊していない） */
  collapseAgeS: number;
  remnant: RemnantKind;
  flashGain: number;
  /** 重力レンズ（星が原点）：表示上の R_s [AU] と、BH の影の臨界衝突パラメータ b_c [AU]（BH 以外は 0） */
  lens: { rsAU: number; shadowAU: number };
  /** 崩壊後に表面を描く残骸（中性子星）。表示上の半径 [AU] と表面温度 [K]。BH・崩壊前は null */
  remnantBody: { radiusAU: number; tempK: number } | null;
}

interface PlanetStyle {
  albedo: THREE.Color;
  radiusAU: number;
  realRadiusKm: number;
  bands: boolean;
}

const KM_PER_AU = 1.495978707e8;
const PLANET_STYLE: Record<string, PlanetStyle> = {
  mercury: { albedo: new THREE.Color(0.55, 0.52, 0.5), radiusAU: 0.011, realRadiusKm: 2440, bands: false },
  venus: { albedo: new THREE.Color(0.95, 0.85, 0.62), radiusAU: 0.016, realRadiusKm: 6052, bands: false },
  earth: { albedo: new THREE.Color(0.35, 0.5, 0.85), radiusAU: 0.017, realRadiusKm: 6371, bands: false },
  mars: { albedo: new THREE.Color(0.8, 0.42, 0.25), radiusAU: 0.013, realRadiusKm: 3390, bands: false },
  jupiter: { albedo: new THREE.Color(0.85, 0.72, 0.55), radiusAU: 0.05, realRadiusKm: 69911, bands: true },
  test: { albedo: new THREE.Color(0.6, 0.75, 0.6), radiusAU: 0.015, realRadiusKm: 6371, bands: false },
};
const MARKER_COLOR: Record<string, THREE.Color> = {
  test: new THREE.Color(0.35, 1.0, 0.6),
};
const DEFAULT_MARKER = new THREE.Color(0.45, 0.6, 0.85);
const ENGULFED_ORBIT = new THREE.Color(1.0, 0.3, 0.25);
const ORBIT_SEGMENTS = 256;

/** 星の表示半径 [AU]（誇張表示では小さい星を拡大する） */
export function starDisplayRadiusAU(radiusSolar: number, scale: ScaleMode): number {
  const r = radiusSolar / R_SUN_PER_AU;
  if (scale === 'real' || r >= 0.05) return r;
  return 0.05 * Math.pow(r / 0.05, 0.35);
}

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

interface Billboard {
  mesh: THREE.Mesh;
  u: Record<string, THREE.IUniform>;
}

interface PlanetObjects {
  body: THREE.Mesh;
  u: { uAlbedo: THREE.IUniform; uStarColor: THREE.IUniform; uLight: THREE.IUniform; uBands: THREE.IUniform; uGlowHeat: THREE.IUniform };
  marker: Billboard;
  orbit: THREE.LineLoop;
  orbitU: { uColor: THREE.IUniform; uIntensity: THREE.IUniform };
  flash: Billboard;
  style: PlanetStyle;
}

export class StellarScene {
  readonly scene = new THREE.Scene();

  /** 全マテリアルで共有する uniform */
  readonly shared = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uBlackbody: { value: null as THREE.DataTexture | null },
    uTime: { value: 0 },
    uBand: { value: 0 },
    uEncodeLdr: { value: 0 },
  };
  readonly pixelAngle = { value: 0.001 };
  readonly bandTheta = { value: 26000 };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];

  private readonly star: THREE.Mesh;
  private readonly starU = {
    uTempK: { value: 5772 },
    uIntensity: { value: 1.5 },
    uCellScale: { value: 6 },
    uContrast: { value: 0.3 },
  };
  private readonly corona: Billboard;
  private readonly flash: Billboard;
  private readonly neutronStar: Billboard;
  /** 天球の重力レンズ */
  private readonly lensU = { uLens: { value: new THREE.Vector4() }, uShadowB: { value: 0 }, uRimGain: { value: 0.9 } };
  private readonly nebulaOuter: { mesh: THREE.Mesh; u: { uColor: THREE.IUniform; uIntensity: THREE.IUniform } };
  private readonly nebulaInner: { mesh: THREE.Mesh; u: { uColor: THREE.IUniform; uIntensity: THREE.IUniform } };
  private readonly snShell: { mesh: THREE.Mesh; u: { uColor: THREE.IUniform; uIntensity: THREE.IUniform } };
  private readonly planets = new Map<string, PlanetObjects>();
  private readonly starColor = new THREE.Color();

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

    this.mesh(
      new THREE.SphereGeometry(1000, 64, 48),
      this.material(
        lensSkyVertex,
        lensSkyFragment,
        {
          ...this.lensU,
          uSkyCube: { value: skyCube },
          // 実在の星表（ADR 0028）
          ...skyCatalogUniforms,
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uBandTheta: this.bandTheta,
          uSkyGain: { value: 0.32 },
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      -10,
    );

    this.star = this.mesh(
      new THREE.SphereGeometry(1, 96, 64),
      this.material(surfaceVertex, starFragment, { ...this.starU, uBandTheta: this.bandTheta }),
      0,
    );
    this.corona = this.billboard(glowFragment, 0xfff0dd, 0, 4);
    this.flash = this.billboard(glowFragment, 0xe6efff, 3, 6);
    this.neutronStar = this.billboard(glowFragment, 0xbcd4ff, 6, 5);
    this.nebulaOuter = this.shell(new THREE.Color(1.0, 0.3, 0.35));
    this.nebulaInner = this.shell(new THREE.Color(0.25, 0.95, 0.8));
    this.snShell = this.shell(new THREE.Color(0.6, 0.72, 1.0));

    for (const id of Object.keys(PLANET_STYLE)) this.planets.set(id, this.planet(id, PLANET_STYLE[id]));
  }

  update(s: StellarSceneState): void {
    this.shared.uTime.value = s.visualTime;
    const st = s.star;
    const collapsed = s.collapseAgeS >= 0;
    const rDisp = starDisplayRadiusAU(st.radiusSolar, s.scale);

    // ── 重力レンズ ──
    (this.lensU.uLens.value as THREE.Vector4).set(0, 0, 0, s.lens.rsAU);
    this.lensU.uShadowB.value = s.lens.shadowAU;

    // ── 星（崩壊後は中性子星の表面）──
    const body = collapsed ? s.remnantBody : null;
    const bodyR = body ? body.radiusAU : rDisp;
    const bodyT = body ? body.tempK : st.teffK;
    this.star.visible = !collapsed || body !== null;
    this.star.scale.setScalar(Math.max(bodyR, 1e-12));
    this.starU.uTempK.value = bodyT;
    // 表面輝度 ∝ T⁴ の差は大きすぎるので圧縮（露出の演出）[ILLUSTRATIVE]
    // 低温の巨星は露出を抑えて色（橙〜赤）が飛ばないようにする
    this.starU.uIntensity.value = 0.95 * THREE.MathUtils.clamp(Math.pow(bodyT / 5772, 0.9), 0.4, 4);
    // 表面重力が小さい（半径が大きい）ほど少数の大きなセル
    this.starU.uCellScale.value = body ? 12 : THREE.MathUtils.clamp(9 - 2.2 * Math.log10(Math.max(st.radiusSolar, 0.01)), 1.8, 12);
    this.starU.uContrast.value = bodyT < 4500 ? 0.55 : bodyT > 20000 ? 0.12 : 0.3;
    this.setBillboard(this.corona, collapsed ? 0 : 0.35, Math.max(rDisp * 3.2, 0.02));
    this.corona.u.uColor.value.copy(this.starColorFor(st.teffK));

    // ── 惑星状星雲（電離した外層。大きさは縮小表示）──
    const neb = s.nebulaAgeYr >= 0 ? s.nebulaIonization * Math.exp(-s.nebulaAgeYr / 25000) : 0;
    const nebR = 0.8 + 3.5 * Math.sqrt(Math.max(s.nebulaAgeYr, 0) / 20000);
    this.nebulaOuter.mesh.visible = neb > 0.01;
    this.nebulaInner.mesh.visible = neb > 0.01;
    this.nebulaOuter.mesh.scale.setScalar(nebR);
    this.nebulaInner.mesh.scale.setScalar(nebR * 0.72);
    this.nebulaOuter.u.uIntensity.value = 0.9 * neb;
    this.nebulaInner.u.uIntensity.value = 0.7 * neb;

    // ── 重力崩壊・超新星と残骸 ──
    const age = s.collapseAgeS;
    const flash = age < 0 ? 0 : s.flashGain * Math.min(1, age / (s.flashGain < 1 ? 1.2 : 0.35)) * Math.exp(-age / 1.6);
    this.setBillboard(this.flash, 3.5 * flash, 6 + 4 * flash);
    this.snShell.mesh.visible = age > 0;
    if (age > 0) {
      this.snShell.mesh.scale.setScalar(0.3 + 1.4 * age);
      this.snShell.u.uIntensity.value = 1.3 * Math.exp(-age / 6);
    }
    // 中性子星の周りの淡い光（表面は this.star で描く）
    this.setBillboard(this.neutronStar, body ? 0.5 * smooth(0.5, 3, age) : 0, Math.max(6 * bodyR, 1e-9));

    // ── 惑星 ──
    const starColor = this.starColorFor(st.teffK);
    for (const p of s.planets) {
      const o = this.planets.get(p.id);
      if (!o) continue;
      const alive = !p.engulfed;
      const r = p.aAU + p.escapeAU;
      const x = r * Math.cos(p.phase);
      const z = -r * Math.sin(p.phase);
      const size = s.scale === 'real' ? o.style.realRadiusKm / KM_PER_AU : o.style.radiusAU;
      o.body.visible = alive;
      o.body.position.set(x, 0, z);
      o.body.scale.setScalar(size);
      // 受け取る光 ∝ L/a²（圧縮して表示）[ILLUSTRATIVE]
      const flux = st.luminositySolar / Math.max(r * r, 1e-6);
      o.u.uLight.value = collapsed ? 0.02 : THREE.MathUtils.clamp(0.25 + 0.22 * Math.log10(Math.max(flux, 1e-4)), 0.04, 1.6);
      (o.u.uStarColor.value as THREE.Color).copy(starColor);
      o.u.uGlowHeat.value = alive ? 0.6 * smooth(900, 2200, p.teqK) : 0;
      this.setBillboard(o.marker, alive ? 0.6 : 0, Math.max(size * 2.2, 0.03 + 0.012 * r));
      o.marker.u.uCenter.value.set(x, 0, z);
      // 軌道の線（飲み込まれた惑星は赤く薄く、束縛を失ったら消す）
      o.orbit.visible = p.escapeAU <= 0;
      o.orbit.scale.setScalar(p.aAU);
      (o.orbitU.uColor.value as THREE.Color).copy(p.engulfed ? ENGULFED_ORBIT : MARKER_COLOR[p.id] ?? DEFAULT_MARKER);
      o.orbitU.uIntensity.value = p.engulfed ? 0.05 : 0.12;
      // 飲み込まれた瞬間の閃光
      const f = p.engulfFlashS >= 0 ? Math.exp(-p.engulfFlashS / 0.8) * s.flashGain : 0;
      this.setBillboard(o.flash, 1.6 * f, 0.08 + 0.15 * rDisp);
      o.flash.u.uCenter.value.set(x, 0, z);
    }
    for (const [id, o] of this.planets) {
      if (s.planets.some((p) => p.id === id)) continue;
      o.body.visible = false;
      o.marker.mesh.visible = false;
      o.orbit.visible = false;
      o.flash.mesh.visible = false;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  // ───────────────────────────── 部品 ─────────────────────────────

  private starColorFor(teffK: number): THREE.Color {
    // 黒体の色度を CPU で近似せず、色温度に応じた単純な補間（惑星を照らす光の色の目安）[ILLUSTRATIVE]
    const t = THREE.MathUtils.clamp((Math.log10(teffK) - 3.45) / (4.4 - 3.45), 0, 1);
    return this.starColor.setRGB(1.0, 0.55 + 0.42 * t, 0.3 + 0.75 * t);
  }

  private setBillboard(b: Billboard, intensity: number, size: number): void {
    b.u.uIntensity.value = intensity;
    b.u.uSize.value = size;
    b.mesh.visible = intensity > 0;
  }

  private billboard(fragment: string, color: number, core: number, order: number): Billboard {
    const u: Record<string, THREE.IUniform> = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 0.1 },
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0 },
      uCore: { value: core },
      uGains: { value: new THREE.Vector4(0.7, 0.9, 0.9, 0.7) },
    };
    return { u, mesh: this.mesh(new THREE.PlaneGeometry(1, 1), this.additive(billboardVertex, fragment, u), order) };
  }

  private shell(color: THREE.Color): { mesh: THREE.Mesh; u: { uColor: THREE.IUniform; uIntensity: THREE.IUniform } } {
    const u = { uColor: { value: color }, uIntensity: { value: 0 } };
    const mesh = this.mesh(new THREE.SphereGeometry(1, 96, 64), this.additive(surfaceVertex, shellFragment, u, { side: THREE.DoubleSide }), 3);
    mesh.visible = false;
    return { mesh, u };
  }

  private planet(id: string, style: PlanetStyle): PlanetObjects {
    const u = {
      uAlbedo: { value: style.albedo },
      uStarColor: { value: new THREE.Color(1, 1, 1) },
      uLight: { value: 1 },
      uBands: { value: style.bands ? 1 : 0 },
      uGlowHeat: { value: 0 },
    };
    const body = this.mesh(new THREE.SphereGeometry(1, 48, 32), this.material(planetVertex, planetFragment, { ...u, uBandTheta: this.bandTheta }), 1);
    const markerU: Record<string, THREE.IUniform> = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 0.05 },
      uColor: { value: (MARKER_COLOR[id] ?? DEFAULT_MARKER).clone() },
      uIntensity: { value: 0 },
    };
    const marker = { u: markerU, mesh: this.mesh(new THREE.PlaneGeometry(1, 1), this.additive(billboardVertex, markerFragment, markerU), 4) };
    const points: number[] = [];
    for (let i = 0; i < ORBIT_SEGMENTS; i++) {
      const a = (2 * Math.PI * i) / ORBIT_SEGMENTS;
      points.push(Math.cos(a), 0, -Math.sin(a));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.geometries.push(geometry);
    const orbitU = { uColor: { value: DEFAULT_MARKER.clone() }, uIntensity: { value: 0.12 } };
    const orbit = new THREE.LineLoop(geometry, this.additive(orbitVertex, orbitFragment, orbitU));
    orbit.frustumCulled = false;
    orbit.renderOrder = 2;
    this.scene.add(orbit);
    const flash = this.billboard(glowFragment, 0xffb070, 4, 6);
    return { body, u, marker, orbit, orbitU, flash, style };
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

  /** 加算合成（LDR 代替パスはスクリーン合成） */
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

  private mesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, order = 0): THREE.Mesh {
    this.geometries.push(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    this.scene.add(m);
    return m;
  }
}
