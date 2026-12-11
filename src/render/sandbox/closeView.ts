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
import { CompactScene } from '../compact/compactScene';
import { SunScene, type SunFlareRender, type SunSceneView } from '../sun/sunScene';
import { RockyScene } from '../rocky/rockyScene';
import { EYE_HEIGHT } from '../sun/sunLayout';
import { generatePhotonWalk } from '../../physics/photonRandomWalk';
import { WALK_BASE_SEED, WALK_MAX_STEPS, WALK_STEP_R, type SunQuality } from '../../experiments/sun-showcase/params';
import type { CloseViewParams } from './closeRouting';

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
  /** 土星の環を描く（ADR 0050） */
  ring?: boolean;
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
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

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
  private readonly compiled = new WeakSet<THREE.Material>();
  private readonly compiling = new Set<THREE.Object3D>();
  /** 直近の render で、シェーダーのコンパイルを待って描かなかったか */
  shaderPending = false;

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
      earthCompare: boolean;
      jitter: { x: number; y: number } | null;
      viewport?: { width: number; height: number };
      strip?: { y: number; height: number } | null;
      /** 太陽のとき（params.view === 'sun'） */
      sun?: SunCloseOptions;
      /** TAA のフレーム番号（SunScene の粒状斑のゆらぎ） */
      frame?: number;
      /** 撮影：シェーダーのコンパイルを待って必ず描く（ADR 0053）。ふだんは裏でコンパイルし、できるまで描かない */
      blocking?: boolean;
      /** 岩石惑星のとき：模様の種（天体の ID）と大気の行進の歩数、地表に立つときの目の高さ（半径の単位） */
      rocky?: { seed: number; atmoSteps: number; eyeHeight?: number | null; cloudAmount?: number; site?: readonly [number, number, number]; radiusKm?: number; landscape?: number; auroraKp?: number | null };
      /** 日食の遮蔽天体（ADR 0029）：中心（天体から、赤道半径の単位。回す前の向き）と半径 */
      occluders?: readonly { pos: readonly [number, number, number]; radius: number }[];
      /** 空の近い天体（ADR 0036） */
      skyBodies?: readonly CloseSkyBody[];
      /** 小惑星の大気突入（ADR 0039）：火球の向き（観測者から）・痕の点は天体の中心から、赤道半径の単位（回す前の向き） */
      impact?: { flashDir: readonly [number, number, number]; flash: number; trail: readonly (readonly [number, number, number])[]; halfWidth: number; dust: number; glow: number } | null;
      /** 流星（ADR 0030）：頭と尾は天体の中心から、赤道半径の単位（回す前の向き） */
      meteors?: readonly { head: readonly [number, number, number]; tail: readonly [number, number, number]; mag: number; speedKmS: number; point?: { flux: number; front: boolean; dist: number; radius: number; sunRad: number } }[];
    },
  ): void {
    const p = o.params;
    // 自転軸の傾き（ADR 0027 V4）：惑星の座標系（自転軸 +y）へカメラ・光源を移し、背景の天球は逆に回して元の向きに保つ
    this.tilt.setFromUnitVectors(Y_AXIS, this.axis.set(p.spinAxis[0], p.spinAxis[1], p.spinAxis[2]));
    const toBody = this.tiltInv.copy(this.tilt).invert();
    const camRel = this.tmp.set(o.camRel[0], o.camRel[1], o.camRel[2]).applyQuaternion(toBody);
    const sunV = this.tmpSun.set(o.sunDir[0], o.sunDir[1], o.sunDir[2]).applyQuaternion(toBody);
    const sunDir: [number, number, number] = [sunV.x, sunV.y, sunV.z];
    let scene: THREE.Scene;
    let shared: { uTime: THREE.IUniform; uBand: THREE.IUniform; uBandTheta: THREE.IUniform };
    let sky: { uSkyCube: THREE.IUniform; uSkyCubeLdr: THREE.IUniform };
    let pixelAngle: { value: number };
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
      });
      sun.setWalkHead(so.walkHead);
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
      r.skyDome.quaternion.copy(toBody);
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
        site: o.rocky?.site,
        radiusKm: o.rocky?.radiusKm,
        landscape: o.rocky?.landscape,
        earth: k.earth,
        auroraKp: o.rocky?.auroraKp,
        moon: k.moon,
        nucleus: k.nucleus,
        map: p.map,
        occluders: (o.occluders ?? []).map((c) => {
          const v = this.tmpOcc.set(c.pos[0], c.pos[1], c.pos[2]).applyQuaternion(toBody);
          return { pos: [v.x, v.y, v.z] as const, radius: c.radius };
        }),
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
            sunDir: sd ? ([sd.x, sd.y, sd.z] as const) : undefined,
          };
        }),
      });
      r.shared.uFrame.value = o.frame ?? 0;
      ({ scene, shared, sky, pixelAngle } = { scene: r.scene, shared: r.shared, sky: r.sky, pixelAngle: r.pixelAngle });
      // 大気の殻（金星で 1.01）の内側まで寄れるように
      cam.near = 0.002;
    } else {
      const c = this.compact;
      c.setView(p.view === 'sun' || p.view === 'rocky' ? 'white_dwarf' : p.view);
      c.setOptions({ earthCompare: o.earthCompare, ringParticles: true });
      c.skyDome.quaternion.copy(toBody);
      c.setBody({ tempK: p.tempK, earthScale: p.earthScale, oblate: p.oblate, spinRate: p.spinRate, ringOmega1: p.ringOmega1, ring: p.ring, sunDir, map: p.map });
      ({ scene, shared, sky, pixelAngle } = { scene: c.scene, shared: c.shared, sky: c.sky, pixelAngle: c.pixelAngle });
      cam.near = 0.05;
    }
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
    renderer.clear(true, true, false);
    // 撮影（o.blocking）は待って描く（決定的な映像のため）
    this.shaderPending = !o.blocking && !this.shadersReady(renderer, scene, cam);
    if (!this.shaderPending) renderer.render(scene, cam);
    target.scissorTest = false;
    if (o.jitter) cam.clearViewOffset();
  }

  /**
   * 岩石惑星の地表の空・宇宙から見た面のシェーダーを、近づく前から裏でコンパイルする（ADR 0053）。
   * 描く先（target）は本番と同じもの（出力の色空間でプログラムが分かれる）。1 回だけ
   */
  prewarm(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, regimes: readonly PlanetRegime[]): void {
    if (this.prewarmed || regimes.length === 0) return;
    this.prewarmed = true;
    if (!this.rocky) this.rocky = new RockyScene(this.noise, this.blackbody, new THREE.CubeTexture(), this.encodeLdr, this.encodeLdr);
    for (const g of regimes) this.rocky.prepare(g);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    const cam = new THREE.PerspectiveCamera();
    this.compileAll(renderer, this.rocky.scene, cam);
    renderer.setRenderTarget(prev);
  }
  private prewarmed = false;
  get prewarmDone(): boolean {
    return this.prewarmed;
  }

  private compileAll(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, cam: THREE.Camera): void {
    if (this.compiling.has(scene)) return;
    this.compiling.add(scene);
    const mats: THREE.Material[] = [];
    scene.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (m && !Array.isArray(m)) mats.push(m);
    });
    void renderer
      .compileAsync(scene, cam)
      .then(() => {
        for (const m of mats) this.compiled.add(m);
      })
      .finally(() => this.compiling.delete(scene));
  }

  /** 見えている材質がすべてコンパイル済みか。まだなら裏のコンパイルを始める（描く先を設定した後に呼ぶ：出力の色空間でプログラムが分かれる） */
  private shadersReady(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, cam: THREE.Camera): boolean {
    let ok = true;
    scene.traverseVisible((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (m && !Array.isArray(m) && !this.compiled.has(m)) ok = false;
    });
    if (ok) return true;
    this.compileAll(renderer, scene, cam);
    return false;
  }

  dispose(): void {
    this.compact.dispose();
    this.sun?.dispose();
    this.sun = null;
    this.rocky?.dispose();
    this.rocky = null;
  }
}
