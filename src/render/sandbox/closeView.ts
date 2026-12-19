/**
 * sandbox の近接描画（ADR 0024）：白色矮星・褐色矮星・ガス惑星を compact-objects と同じシェーダー（CompactScene）で描く。
 *
 * 座標系：天体の中心が原点、長さの単位は天体の赤道半径、軸は sandbox の慣性系と同じ（y が上）。
 * 他の天体と空は ExactView の全天キューブマップ（カメラの位置から、描く天体を除いて描いたもの）を背景にする。
 * 太陽（ADR 0025）は sun-showcase の SunScene。光球に立つ見え方は足元が原点（太陽の中心は (0, −1, 0)、sunLayout.ts）。
 */
import type { PlanetRegime } from '../../physics/planetClimate';
import type { SkyBodyMode } from './skyBodies';
import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import {
  ShaderCompileTracker,
  recommendedShaderConcurrency,
  yieldToPaint,
  type ShaderCompileProgress,
} from '../../core/loadProgress';
import { CompactScene } from '../compact/compactScene';
import { SunScene, type SunFlareRender, type SunSceneView } from '../sun/sunScene';
import { RockyScene } from '../rocky/rockyScene';
import { aureoleSpots } from '../../physics/eclipse';
import { LayerFader, combineLayerStatus, compileTagOf, splitPending, type CompileTag, type DrawableStatus } from '../progressiveLayers';

/** 観測者 obs から見た恒星の向き（恒星は中心から sunDir の向き・距離 distR。0 なら無限遠） */
function observerSunDir(sunDir: readonly [number, number, number], distR: number, obs: THREE.Vector3): [number, number, number] {
  if (!(distR > 0)) return [sunDir[0], sunDir[1], sunDir[2]];
  const x = sunDir[0] * distR - obs.x;
  const y = sunDir[1] * distR - obs.y;
  const z = sunDir[2] * distR - obs.z;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}
import { EYE_HEIGHT } from '../sun/sunLayout';
import { generatePhotonWalk } from '../../physics/photonRandomWalk';
import { WALK_BASE_SEED, WALK_MAX_STEPS, WALK_STEP_R, type SunQuality } from '../../experiments/sun-showcase/params';
import { closeCameraRange, type CloseViewParams, type PrewarmItem } from './closeRouting';
import { withRingAid } from '../../physics/ringSystems';
import type { WeatherKind } from '../rocky/weather';

/** 地表から見上げる空の近い天体（ADR 0036）：中心の位置・半径（立っている天体の半径の単位、慣性系の向き）、自転軸・自転角、見え方 */
export interface CloseSkyBody {
  id: number;
  pos: [number, number, number];
  radius: number;
  spinAxis: readonly [number, number, number] | readonly number[];
  spin: number;
  mode: SkyBodyMode;
  albedo: [number, number, number];
  /** 極半径 / 赤道半径（ADR 0050。ガス惑星の扁平） */
  oblate?: number;
  /** 環を描く（ADR 0050 + 一般化パラメータ） */
  ring?: boolean;
  ringParams?: readonly [number, number, number, number];
  /** その天体から見た恒星の向き（ADR 0051、慣性系の単位ベクトル）。円盤の欠け方を正しく */
  sunDir?: readonly [number, number, number];
}

/** 太陽の近接描画の値（ADR 0025）。mode は SunScene の見え方 */
export interface SunCloseOptions {
  mode: SunSceneView;
  spots: boolean;
  corona: boolean;
  /** 探針の半径 r/R（断面） */
  probe: number;
  quality: SunQuality;
  /** 模様の自転角 [rad] */
  rotation: number;
  /** 光子の酔歩の進んだ歩数 */
  walkHead: number;
  /** フレア（ADR 0049）。site・axis は慣性系の向き（ここで天体の座標系へ回す） */
  flare?: SunFlareRender | null;
  /** 全進化段階・全質量向けの光球パラメータ（省略時は太陽の値） */
  teffK?: number;
  granScale?: number;
  contrast?: number;
  skyGainOverride?: number | null;
  /**
   * 光球に立つ地点（ADR 0083）：日面緯度 [deg]。足元の座標系への回転は spinAxis（地点の上向き）から決まる。
   * 太陽に似た恒星だけ。省略・null なら緯度によらない景色
   */
  site?: { latDeg: number } | null;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** WebGL2 コンテキストが KHR_parallel_shader_compile を使えるか */
export function hasParallelShaderCompile(renderer: THREE.WebGLRenderer): boolean {
  return renderer.extensions.has('KHR_parallel_shader_compile');
}

export class CloseView {
  private readonly compact: CompactScene;
  private sun: SunScene | null = null;
  private rocky: RockyScene | null = null;
  /** compact-objects と同じ near・far（天体の半径の単位） */
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  private readonly tilt = new THREE.Quaternion();
  private readonly tiltInv = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmpSun = new THREE.Vector3();
  private readonly tmpOcc = new THREE.Vector3();
  /**
   * シェーダーを裏でコンパイルする（ADR 0053）：Windows の Chrome（D3D11）では地表の空のシェーダーのコンパイルが CPU で数十秒〜数分かかり、
   * その間ページが固まった。KHR_parallel_shader_compile（three.js の compileAsync）で待たずに進め、できるまでは描かない（shaderPending）
   */
  private readonly shaderTracker = new ShaderCompileTracker<THREE.Material>({
    maxConcurrent: 2,
    yieldBeforeLaunch: () => yieldToPaint(),
  });
  private disposed = false;
  /** 直近の render で、シェーダーのコンパイルを待って描かなかったか */
  shaderPending = false;

  get shaderCompileProgress(): ShaderCompileProgress {
    return this.shaderTracker.progress;
  }

  constructor(
    private readonly noise: THREE.Data3DTexture,
    private readonly blackbody: THREE.DataTexture,
    private readonly encodeLdr: boolean,
  ) {
    // 背景は描くたびに差し替える（それまでは空のキューブ）
    this.compact = new CompactScene(noise, blackbody, new THREE.CubeTexture(), encodeLdr, encodeLdr);
  }

  /** SunScene（最初に太陽を描くときに作る。光子の酔歩は sun-showcase の最初の種と同じ） */
  private sunScene(): SunScene {
    if (!this.sun) {
      this.sun = new SunScene(this.noise, this.blackbody, new THREE.CubeTexture(), this.encodeLdr, this.encodeLdr);
      this.sun.setWalk(generatePhotonWalk(WALK_BASE_SEED, WALK_MAX_STEPS, WALK_STEP_R));
    }
    return this.sun;
  }

  /**
   * 描く。camRel はカメラの位置（天体から、赤道半径の単位）、quaternion・fovDeg・aspect は sandbox のカメラのもの。
   * time は CompactScene の表示時間 [s]、sunDir は光源の向き（天体の座標系）。
   */
  render(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
    o: {
      params: CloseViewParams;
      camRel: Float64Vec3;
      quaternion: THREE.Quaternion;
      fovDeg: number;
      aspect: number;
      heightPx: number;
      time: number;
      band: number;
      bandTheta: number;
      sky: THREE.CubeTexture | null;
      skyLdr: boolean;
      sunDir: readonly [number, number, number];
      /** 照らす恒星までの距離（天体の半径の単位、日食の視差、ADR 0029 追記 2026-12-16）。省略・0 は無限遠 */
      sunDistR?: number;
      jitter: { x: number; y: number } | null;
      viewport?: { width: number; height: number };
      strip?: { y: number; height: number } | null;
      /** 太陽のとき（params.view === 'sun'） */
      sun?: SunCloseOptions;
      /** TAA のフレーム番号（SunScene の粒状斑のゆらぎ） */
      frame?: number;
      /** 「見やすく」の環の補助（細い環を太らせ、淡い環を濃くする、ADR 0095）[ILLUSTRATIVE] */
      ringAid?: boolean;
      /** 撮影：シェーダーのコンパイルを待って必ず描く（ADR 0053）。ふだんは裏でコンパイルし、できるまで描かない */
      blocking?: boolean;
      /** 岩石惑星のとき：模様の種（天体の ID）と大気の行進の歩数、地表に立つときの目の高さ（半径の単位） */
      rocky?: { seed: number; atmoSteps: number; eyeHeight?: number | null; cloudAmount?: number; weather?: WeatherKind; rainClock?: number; site?: readonly [number, number, number]; radiusKm?: number; landscape?: number; auroraKp?: number | null; sunFilter?: number; pointBoost?: boolean };
      /** 日食の遮蔽天体（ADR 0029）：中心（天体から、赤道半径の単位。回す前の向き）と半径 */
      occluders?: readonly { pos: readonly [number, number, number]; radius: number }[];
      /** 空の近い天体（ADR 0036） */
      skyBodies?: readonly CloseSkyBody[];
      /** 小惑星の大気突入（ADR 0039）：火球の向き（観測者から）・痕の点は天体の中心から、赤道半径の単位（回す前の向き） */
      impact?: { flashDir: readonly [number, number, number]; flash: number; trail: readonly (readonly [number, number, number])[]; halfWidth: number; dust: number; glow: number } | null;
      /** 地表から見上げる彗星の画面の解像度のテクスチャ（ADR 0059）。viewProj は天球の向き → クリップ座標 */
      skyPatch?: { texture: THREE.Texture; viewProj: THREE.Matrix4 } | null;
      /** 流星（ADR 0030）：頭と尾は天体の中心から、赤道半径の単位（回す前の向き） */
      meteors?: readonly { head: readonly [number, number, number]; tail: readonly [number, number, number]; mag: number; speedKmS: number; point?: { flux: number; front: boolean; dist: number; radius: number; sunRad: number } }[];
      /** 木星のイオ磁気フットプリントの向き（ワールド単位ベクトル）と強度 */
      auroraSpot?: readonly [number, number, number, number] | null;
      /**
       * 重ねて描く（望遠鏡、ユーザーの要望 2026-12-19）：背景の全天の球を描かず、色を消さずに天体だけを上に描く。
       * 背景（星・ほかの天体）は呼ぶ側がふだんの描画で先に描いておく
       */
      overlay?: boolean;
    },
  ): void {
    const p = o.params;
    // 自転軸の傾き（ADR 0027 V4）：惑星の座標系（自転軸 +y）へカメラ・光源を移し、背景の天球は逆に回して元の向きに保つ
    this.tilt.setFromUnitVectors(Y_AXIS, this.axis.set(p.spinAxis[0], p.spinAxis[1], p.spinAxis[2]));
    const toBody = this.tiltInv.copy(this.tilt).invert();
    const camRel = this.tmp.set(o.camRel[0], o.camRel[1], o.camRel[2]).applyQuaternion(toBody);
    const sunV = this.tmpSun.set(o.sunDir[0], o.sunDir[1], o.sunDir[2]).applyQuaternion(toBody);
    const sunDir: [number, number, number] = [sunV.x, sunV.y, sunV.z];
    let auroraSpot: [number, number, number, number] | null = null;
    if (o.auroraSpot && o.auroraSpot[3] > 0) {
      const sv = this.tmpOcc.set(o.auroraSpot[0], o.auroraSpot[1], o.auroraSpot[2]).applyQuaternion(toBody);
      auroraSpot = [sv.x, sv.y, sv.z, o.auroraSpot[3]];
    }
    let scene: THREE.Scene;
    let shared: { uTime: THREE.IUniform; uBand: THREE.IUniform; uBandTheta: THREE.IUniform };
    let sky: { uSkyCube: THREE.IUniform; uSkyCubeLdr: THREE.IUniform };
    let pixelAngle: { value: number };
    let dome: THREE.Object3D | null = null;
    let bound = 4;
    const cam = this.camera;
    if (p.view === 'sun' && o.sun) {
      const sun = this.sunScene();
      const so = o.sun;
      sun.setView(so.mode);
      sun.setOptions({
        spots: so.spots,
        corona: so.corona,
        probe: so.probe,
        spiculeCount: so.quality.spicules,
        prominenceSteps: so.quality.prominenceSteps,
        rotation: so.rotation,
        teffK: so.teffK,
        granScale: so.granScale,
        contrast: so.contrast,
        skyGainOverride: so.skyGainOverride,
      });
      sun.setWalkHead(so.walkHead);
      // 立つ地点（ADR 0083）：日面の向き（慣性系、自転軸 +y）→ 足元の座標系の回転は toBody そのもの
      if (so.mode === 'photosphere' && so.site) sun.setSite(so.site.latDeg, [toBody.x, toBody.y, toBody.z, toBody.w]);
      else sun.setSite(null, null);
      if (so.flare && so.mode !== 'interior') {
        const a = this.tmpOcc.set(...so.flare.site).applyQuaternion(toBody);
        const site: [number, number, number] = [a.x, a.y, a.z];
        const b = this.tmpOcc.set(...so.flare.axis).applyQuaternion(toBody);
        sun.setFlare({ ...so.flare, site, axis: [b.x, b.y, b.z] });
      } else sun.setFlare(null);
      sun.shared.uFrame.value = o.frame ?? 0;
      ({ scene, shared, sky, pixelAngle } = { scene: sun.scene, shared: sun.shared, sky: sun.sky, pixelAngle: sun.pixelAngle });
      // 光球に立つ：足元が原点、目の高さ EYE_HEIGHT（sun-showcase と同じ near）
      cam.near = so.mode === 'photosphere' ? 2e-4 : 0.05;
    } else if (p.view === 'rocky' && p.rocky) {
      if (!this.rocky) this.rocky = new RockyScene(this.noise, this.blackbody, new THREE.CubeTexture(), this.encodeLdr, this.encodeLdr);
      const r = this.rocky;
      const k = p.rocky;
      const occBody = (o.occluders ?? []).map((c) => {
        const v = this.tmpOcc.set(c.pos[0], c.pos[1], c.pos[2]).applyQuaternion(toBody);
        return { pos: [v.x, v.y, v.z] as [number, number, number], radius: c.radius };
      });
      r.skyDome.quaternion.copy(toBody);
      r.setSkyPatch(o.skyPatch ?? null);
      r.setBody({
        regime: k.climate.regime,
        sunDir,
        spin: k.spin,
        substellarK: k.climate.substellarK,
        starTeffK: k.starTeffK,
        dilution: k.dilution,
        sunAngularRadius: k.sunAngularRadius,
        seed: o.rocky?.seed ?? 0,
        atmoSteps: o.rocky?.atmoSteps ?? 12,
        eyeHeight: o.rocky?.eyeHeight ?? null,
        cloudAmount: o.rocky?.cloudAmount ?? 0.5,
        weather: o.rocky?.weather,
        rainClock: o.rocky?.rainClock,
        site: o.rocky?.site,
        radiusKm: o.rocky?.radiusKm,
        landscape: o.rocky?.landscape,
        earth: k.earth,
        auroraKp: o.rocky?.auroraKp,
        auroraTiltDeg: p.aurora.tiltDeg,
        auroraPalette: p.aurora.palette,
        auroraMode: p.aurora.mode,
        auroraOffset: p.aurora.offset,
        auroraSpot,
        atmo: p.atmo,
        auroraClock: o.time,
        moon: k.moon,
        nucleus: k.nucleus,
        map: p.map,
        ice: p.ice,
        look: p.look,
        selfRing: p.ring,
        selfOblate: p.oblate,
        selfRingParams: withRingAid(p.ringParams, o.ringAid === true),
        sunFilter: o.rocky?.sunFilter ?? 0,
        pointBoost: o.rocky?.pointBoost ?? false,
        occluders: occBody,
        // 光暈を出す光の点（ADR 0029 追記 2026-12-16）：カメラ（観測者）から見えている円盤
        sunDistR: o.sunDistR ?? 0,
        aureole: occBody.length > 0 ? aureoleSpots([camRel.x, camRel.y, camRel.z], observerSunDir(sunDir, o.sunDistR ?? 0, camRel), k.sunAngularRadius, occBody) : [],
        impact: o.impact
          ? (() => {
              const im = o.impact;
              const f = this.tmpOcc.set(im.flashDir[0], im.flashDir[1], im.flashDir[2]).applyQuaternion(toBody);
              const flashDir = [f.x, f.y, f.z] as const;
              const trail = im.trail.map((p) => {
                const v = this.tmpOcc.set(p[0], p[1], p[2]).applyQuaternion(toBody);
                return [v.x, v.y, v.z] as const;
              });
              return { ...im, flashDir, trail };
            })()
          : null,
        meteors: (o.meteors ?? []).map((m) => {
          const h = this.tmpOcc.set(m.head[0], m.head[1], m.head[2]).applyQuaternion(toBody);
          const head = [h.x, h.y, h.z] as const;
          const t = this.tmpOcc.set(m.tail[0], m.tail[1], m.tail[2]).applyQuaternion(toBody);
          return { head, tail: [t.x, t.y, t.z] as const, mag: m.mag, speedKmS: m.speedKmS, point: m.point };
        }),
        skyBodies: (o.skyBodies ?? []).map((c) => {
          const v = this.tmpOcc.set(c.pos[0], c.pos[1], c.pos[2]).applyQuaternion(toBody);
          // 立っている天体の座標系の向き → その天体の画像の座標（傾きを戻し、自転を戻す：rockyShaders の rotY(n, −spin) と同じ）
          const qB = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, new THREE.Vector3(c.spinAxis[0], c.spinAxis[1], c.spinAxis[2])).invert();
          const m4 = new THREE.Matrix4().makeRotationY(-c.spin).multiply(new THREE.Matrix4().makeRotationFromQuaternion(qB)).multiply(new THREE.Matrix4().makeRotationFromQuaternion(this.tilt));
          const sd = c.sunDir ? new THREE.Vector3(c.sunDir[0], c.sunDir[1], c.sunDir[2]).applyQuaternion(toBody) : null;
          return {
            pos: [v.x, v.y, v.z] as const,
            radius: c.radius,
            m: new THREE.Matrix3().setFromMatrix4(m4),
            mode: c.mode,
            albedo: c.albedo,
            oblate: c.oblate,
            ring: c.ring,
            ringParams: c.ringParams ? withRingAid(c.ringParams, o.ringAid === true) : undefined,
            sunDir: sd ? ([sd.x, sd.y, sd.z] as const) : undefined,
          };
        }),
      });
      r.shared.uFrame.value = o.frame ?? 0;
      ({ scene, shared, sky, pixelAngle } = { scene: r.scene, shared: r.shared, sky: r.sky, pixelAngle: r.pixelAngle });
      // 大気の殻（金星で 1.01）の内側まで寄れるように
      cam.near = 0.002;
      dome = r.skyDome;
      bound = 2;
    } else {
      const c = this.compact;
      c.setView(p.view === 'sun' || p.view === 'rocky' ? 'white_dwarf' : p.view);
      // 地球の大きさの線の球（compact-objects）は出さない：sandbox は重ね描きの物差しで比べる（ADR 0108）
      c.setOptions({ earthCompare: false, ringParticles: true });
      c.skyDome.quaternion.copy(toBody);
      c.setBody({
        tempK: p.tempK,
        earthScale: p.earthScale,
        oblate: p.oblate,
        spinRate: p.spinRate,
        ringOmega1: p.ringOmega1,
        ring: p.ring,
        ringParams: withRingAid(p.ringParams, o.ringAid === true),
        sunDir,
        map: p.map,
        ice: p.ice,
        aurora:
          p.aurora.strength > 0
            ? { strength: p.aurora.strength, tiltDeg: p.aurora.tiltDeg, palette: p.aurora.palette, mode: p.aurora.mode, offset: p.aurora.offset, spot: auroraSpot }
            : null,
      });
      ({ scene, shared, sky, pixelAngle } = { scene: c.scene, shared: c.shared, sky: c.sky, pixelAngle: c.pixelAngle });
      cam.near = Math.min(0.05, Math.max(0.0005, (camRel.length() - 1) * 0.2));
      dome = c.skyDome;
    }
    // 遠くから（望遠鏡）：天体のまわりだけを near・far で挟み、全天の球をその間へ広げる。光球に立つときは足元が原点なので変えない
    const range = o.sun?.mode === 'photosphere' ? null : closeCameraRange(camRel.length(), o.sun ? 30 : bound, cam.near);
    cam.far = range?.far ?? 200;
    if (range) cam.near = range.near;
    if (dome) dome.scale.setScalar(range?.domeScale ?? 1);
    const domeWas = dome?.visible ?? false;
    if (dome && o.overlay) dome.visible = false;
    shared.uTime.value = o.time;
    shared.uBand.value = o.band;
    shared.uBandTheta.value = o.bandTheta;
    if (o.sky) sky.uSkyCube.value = o.sky;
    sky.uSkyCubeLdr.value = o.skyLdr ? 1 : 0;
    cam.fov = o.fovDeg;
    cam.aspect = o.aspect;
    if (o.sun?.mode === 'photosphere') cam.position.set(0, EYE_HEIGHT, 0);
    else cam.position.copy(camRel);
    cam.quaternion.copy(toBody).multiply(o.quaternion);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    pixelAngle.value = (2 * Math.tan(THREE.MathUtils.degToRad(o.fovDeg) / 2)) / Math.max(o.heightPx, 1);
    const W = o.viewport?.width ?? target.width;
    const H = o.viewport?.height ?? target.height;
    if (o.jitter) cam.setViewOffset(W, H, (o.jitter.x * W) / 2, (o.jitter.y * H) / 2, W, H);
    renderer.setRenderTarget(target);
    if (o.strip) {
      target.scissor.set(0, o.strip.y, W, o.strip.height);
      target.scissorTest = true;
    } else target.scissorTest = false;
    renderer.clear(!o.overlay, true, false);
    // 撮影（o.blocking）は待って描く（決定的な映像のため）
    // 札のない材質（コンパクト天体・太陽）は描き方の名前で札をつける（進捗バーの「何を」）
    this.tagScene(scene, p.view === 'sun' && o.sun ? 'sun' : p.view === 'rocky' && p.rocky ? 'rocky' : p.view);
    // できたものから描く（ADR 0093）：必須の層が済めば描き、任意の層（大気の縁・雲・星）は済むまで隠して、済んだら溶け込ませる
    const hidden = o.blocking ? null : this.shadersReady(renderer, scene, cam, target);
    this.shaderPending = !o.blocking && hidden === null;
    if (!this.shaderPending) {
      for (const m of hidden ?? []) m.visible = false;
      renderer.render(scene, cam);
      for (const m of hidden ?? []) m.visible = true;
    }
    if (dome) dome.visible = domeWas;
    target.scissorTest = false;
    if (o.jitter) cam.clearViewOffset();
  }

  /**
   * 近接描画のシェーダーを、近づく前から裏でコンパイルする（ADR 0053 追記 2・ADR 0054 追記 3）。
   * items は優先する順（prewarmPlan：地球の区分 → ほかの岩石惑星 → ガス惑星 → 矮星・太陽）。1 つずつ待機列の後ろへ積むので、前から順に進む。
   * 同時に走らせる本数は compileMeshEntries の上限に従い、近づいた天体の材質（'front'）はいつでも前へ割り込む。
   * 描く先（target）は本番と同じもの（出力の色空間でプログラムが分かれる）。並列コンパイル拡張が無い環境では実行しない。
   * 地表の空は区分と風景ごとのプログラム（ADR 0054 追記 2）。風景を替えたら、新しい風景の分を呼び直してよい（作った・積んだ材質は積み直さない）
   */
  prewarm(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, items: readonly PrewarmItem[]): void {
    if (items.length === 0 || !hasParallelShaderCompile(renderer)) return;
    this.prewarmed = true;
    const cam = new THREE.PerspectiveCamera();
    for (const it of items) {
      let scene: THREE.Scene;
      let root: THREE.Object3D;
      if (it.kind === 'rockySpace' || it.kind === 'rockyStand') {
        if (!this.rocky) this.rocky = new RockyScene(this.noise, this.blackbody, new THREE.CubeTexture(), this.encodeLdr, this.encodeLdr);
        if (it.kind === 'rockySpace') this.rocky.prepareSpace(it.regime);
        else this.rocky.prepareStand(it.regime, it.land);
        scene = this.rocky.scene;
        root = scene;
      } else if (it.kind === 'compact') {
        scene = this.compact.scene;
        root = this.compact.viewRoot(it.view);
        this.tagScene(root, it.view);
      } else {
        const sun = this.sunScene();
        scene = sun.scene;
        root = sun.overviewRoot;
        this.tagScene(root, 'sun');
      }
      // 既に積んだ・済んだ材質は除くので、新しく作られた材質だけが積まれる。
      // 自分が隠れているメッシュ（輪の粒子を切ったときなど）は、コンパイルされないまま済んだことになるので積まない
      const entries = this.collectEntries(root, false, true).filter((e) => e.item.visible);
      this.compileMeshEntries(renderer, scene, cam, target, entries, 'back');
    }
  }
  private prewarmed = false;

  /**
   * 天体の近接描画のシェーダーの準備の状態（ユーザーの要望 2026-12-19「コンパイルが未完了の天体と完了している天体の見分け」）。
   * view は closeViewParams の view、regime は岩石惑星の気候の区分、surface は地表に立つときの空、land はその風景の番号
   */
  shaderStatus(view: string, regime: PlanetRegime | null, surface: boolean, land = 0): DrawableStatus {
    return combineLayerStatus(this.layerStatus(view, regime, surface, land));
  }
  get prewarmDone(): boolean {
    return this.prewarmed;
  }

  private collectEntries(
    scene: THREE.Object3D,
    visibleOnly: boolean,
    onlyUncompiled: boolean,
  ): { item: THREE.Object3D; mat: THREE.Material }[] {
    const entries: { item: THREE.Object3D; mat: THREE.Material }[] = [];
    const visit = (obj: THREE.Object3D) => {
      const m = (obj as THREE.Mesh).material;
      if (!m) return;
      const list = Array.isArray(m) ? m : [m];
      for (const sub of list) {
        if (!onlyUncompiled || !this.shaderTracker.isCompiled(sub)) {
          entries.push({ item: obj, mat: sub });
        }
      }
    };
    if (visibleOnly) scene.traverseVisible(visit);
    else scene.traverse(visit);
    return entries;
  }

  private compileMeshEntries(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    cam: THREE.Camera,
    target: THREE.WebGLRenderTarget,
    entries: readonly { item: THREE.Object3D; mat: THREE.Material }[],
    priority: 'front' | 'back',
  ): void {
    if (entries.length === 0) return;
    const parallel = hasParallelShaderCompile(renderer);
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
    const maxConcurrent = recommendedShaderConcurrency(parallel, cores);
    this.shaderTracker.compileEntries(
      entries,
      (obj) => {
        if (this.disposed || renderer.getContext().isContextLost()) {
          return Promise.reject(new Error('context-lost'));
        }
        const prev = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        try {
          return renderer.compileAsync(obj, cam, scene);
        } finally {
          renderer.setRenderTarget(prev);
        }
      },
      { priority, maxConcurrent },
    );
  }

  /**
   * 見えている材質の準備（描く先で色空間プログラムが分かれる）。まだの分は裏でコンパイルを始める。
   * 必須の層がまだなら null（描かない）。描けるなら、このフレームだけ隠す任意の層のメッシュ（ADR 0093）。
   * 済んだ任意の層の溶け込み（uLayerFade）もここで進める
   */
  private shadersReady(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, target: THREE.WebGLRenderTarget): THREE.Object3D[] | null {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const visible = this.collectEntries(scene, true, false);
    for (const e of visible) {
      const u = (e.mat as THREE.ShaderMaterial).uniforms?.uLayerFade;
      if (u && this.shaderTracker.isCompiled(e.mat)) u.value = this.fader.fade(e.mat, now);
    }
    const { requiredMissing, optionalMissing } = splitPending(
      visible,
      (e) => this.shaderTracker.isCompiled(e.mat),
      (e) => compileTagOf(e.mat)?.optional === true,
    );
    if (requiredMissing.length + optionalMissing.length === 0) return [];
    // 必須の層を先に（待機列の先頭へは後に積んだものが来る）
    this.compileMeshEntries(renderer, scene, cam, target, optionalMissing, 'front');
    this.compileMeshEntries(renderer, scene, cam, target, requiredMissing, 'front');
    if (requiredMissing.length > 0) return null;
    for (const e of optionalMissing) this.fader.markHidden(e.mat);
    return optionalMissing.map((e) => e.item);
  }
  private readonly fader = new LayerFader<THREE.Material>();

  /** 札のない材質に描き方の名前で札をつける（コンパクト天体・太陽は 1 層） */
  private tagScene(scene: THREE.Object3D, kind: string): void {
    scene.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (!m) return;
      for (const sub of Array.isArray(m) ? m : [m]) {
        if (!compileTagOf(sub)) sub.userData.compileTag = { scene: kind, layer: 'body', optional: false } satisfies CompileTag;
      }
    });
  }

  /** いまコンパイル中の材質の札（進捗バーの「どの天体の何を」、ADR 0093） */
  compilingNow(): CompileTag[] {
    const out: CompileTag[] = [];
    for (const m of this.shaderTracker.compilingNow()) {
      const t = compileTagOf(m);
      if (t) out.push(t);
    }
    return out;
  }

  /** 層ごとの準備（天体の印の「地面 ● 大気 ● 雲 ○」） */
  layerStatus(view: string, regime: PlanetRegime | null, surface: boolean, land = 0): { layer: string; optional: boolean; status: 'ready' | 'compiling' | 'none' }[] {
    const mats = this.materialsFor(view, regime, surface, land);
    const byLayer = new Map<string, THREE.Material[]>();
    const optional = new Map<string, boolean>();
    for (const m of mats) {
      const t = compileTagOf(m);
      const layer = t?.layer ?? 'body';
      if (layer === 'background') continue;
      byLayer.set(layer, [...(byLayer.get(layer) ?? []), m]);
      optional.set(layer, t?.optional === true);
    }
    return [...byLayer].map(([layer, ms]) => ({ layer, optional: optional.get(layer)!, status: this.shaderTracker.statusOf(ms) }));
  }

  private materialsFor(view: string, regime: PlanetRegime | null, surface: boolean, land: number): THREE.Material[] {
    if (view === 'rocky') return regime && this.rocky ? this.rocky.materialsOf(regime, surface, land) : [];
    if (view === 'sun') return this.sun ? this.sun.overviewMaterials() : [];
    if (view === 'white_dwarf' || view === 'brown_dwarf' || view === 'gas_giant') return this.compact.materialsOf(view);
    return [];
  }

  dispose(): void {
    this.disposed = true;
    this.shaderTracker.dispose();
    this.compact.dispose();
    this.sun?.dispose();
    this.sun = null;
    this.rocky?.dispose();
    this.rocky = null;
  }
}
