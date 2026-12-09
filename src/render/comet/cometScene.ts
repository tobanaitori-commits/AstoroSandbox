import * as THREE from 'three';
import type { CometViewId } from '../../experiments/comet-showcase/params';
import {
  JUPITER,
  SL9,
  SL9_ROCHE_RJ,
  sampleEntry,
  sl9BreakupTimeSec,
  sl9FragmentPosition,
  sl9ImpactTimeSec,
  sl9ParentState,
  type EntryTrajectory,
  type Sl9Act,
} from '../../physics/cometImpact';
import { skyFragment, skyVertex } from '../sun/sunShaders';
import {
  EARTH_RADIUS_UNITS,
  KM_PER_UNIT,
  entryScenePosition,
  peakDownrangeKm,
  seededAttributes,
  sl9ApproachDistanceRj,
  type SyndyneGrid,
} from './cometLayout';
import {
  SL9_COUNT,
  airglowFragment,
  atmosphereFragment,
  billboardVertex,
  debrisVertex,
  domeVertex,
  dustParticleVertex,
  dustRibbonFragment,
  dustRibbonVertex,
  earthFragment,
  fragmentVertex,
  glowFragment,
  horizonFragment,
  ionParticleVertex,
  ionRibbonFragment,
  ionRibbonVertex,
  jupiterFragment,
  limbFragment,
  lineFragment,
  lineVertex,
  meshVertex,
  particleGlowFragment,
  trailFragment,
  trailVertex,
  winterGroundFragment,
} from './cometShaders';

/**
 * comet-showcase のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。座標系・単位系は cometShaders.ts のとおり。
 * 表示は update() に渡す状態だけで決まる（時間の関数）ので、撮影モードで再現できる。
 */

export interface CometSceneState {
  view: CometViewId;
  /** 見た目の流れ・模様に使う表示時間 [s] */
  visualTime: number;
  /** 再生時計 [s]（sl9：近木点／最初の衝突から。chelyabinsk：高度 100 km から） */
  simTime: number;
  act: Sl9Act;
  syndyne: SyndyneGrid;
  activity: number;
  sl9StrengthPa: number;
  rocheGuide: boolean;
  trajectory: EntryTrajectory;
  /** 閃光の強さの倍率（prefers-reduced-motion で弱める） */
  flashGain: number;
}

const DUST_PARTICLES = 4000;
const ION_PARTICLES = 1200;
const FRAGMENT_DUST = 60;
const TRAIL_POINTS = 320;
const DEBRIS_COUNT = 2500;

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const EARTH_SUN = v3(-0.9, 0.22, 0.05).normalize();
const SURFACE_SUN = v3(-0.3, -0.27, -0.91).normalize();
const JUPITER_SUN = v3(-0.45, 0.15, 0.88).normalize();
const WINTER_SUN = v3(0.55, 0.22, 0.6).normalize();

/** SL9 の軌道面：+x（近木点方向）と +y（近木点での進行方向）の世界座標 */
const SL9_EP = v3(0.1, -0.9, 0.42).normalize();
const SL9_EQ = v3(1, 0, 0).addScaledVector(SL9_EP, -SL9_EP.x).normalize();

const LAT = THREE.MathUtils.degToRad(SL9.impactLatitudeDeg);
const IMPACT_LON = THREE.MathUtils.degToRad(35);
/** 衝突点（扁平化前の単位球の向き） */
const IMPACT_DIR = v3(Math.cos(LAT) * Math.sin(IMPACT_LON), Math.sin(LAT), Math.cos(LAT) * Math.cos(IMPACT_LON));
const OBLATE = 1 - JUPITER.flattening;
const IMPACT_POINT = v3(IMPACT_DIR.x, IMPACT_DIR.y * OBLATE, IMPACT_DIR.z);
const APPROACH_DIR = v3(1, -0.8, 0.2).normalize();

const smooth = (a: number, b: number, x: number) => {
  const u = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

export class CometScene {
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
  private readonly skyGain = { value: 0.5 };

  private readonly earth = new THREE.Group();
  private readonly surface = new THREE.Group();
  private readonly comet = new THREE.Group();
  private readonly jupiter = new THREE.Group();
  private readonly entry = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];

  private readonly cometU = {
    uSyn: { value: [] as THREE.Vector2[] },
    uHead: { value: new THREE.Vector3() },
    uAnti: { value: v3(1, 0, 0) },
    uForward: { value: v3(0, 1, 0) },
    uDustLength: { value: 1 },
  };
  private readonly coma = this.glowUniforms(0x9fe8d0, 6, [0.8, 0.9, 0.5, 0.6]);
  private readonly halo = this.glowUniforms(0xfff0d0, 0, [0.5, 0.4, 0.2, 0.8]);
  private readonly ionU = { uLength: { value: 1 }, uWidth: { value: 0.1 }, uIntensity: { value: 1 } };
  private readonly dustU = { uIntensity: { value: 1 } };
  private readonly dustPointU = { uSize: { value: 0.02 }, uIntensity: { value: 1 } };

  private readonly earthSpin = { value: 0 };
  private readonly jupiterSpin = { value: 0 };
  private readonly scars = Array.from({ length: SL9_COUNT }, () => new THREE.Vector4());
  private readonly fragments = Array.from({ length: SL9_COUNT }, () => new THREE.Vector4());
  private readonly impactFlash = this.glowUniforms(0xffd9a0, 8, [0.8, 0.7, 0.3, 1.5]);
  private readonly impactPlume = this.glowUniforms(0xff8850, 0, [0.6, 0.3, 0.05, 1.5]);
  private readonly roche = new THREE.Group();
  private readonly orbitPath: THREE.Line;

  private readonly groundU = {
    uSunDir: { value: WINTER_SUN },
    uFlashPos: { value: new THREE.Vector3() },
    uFlash: { value: 0 },
    uShockRadius: { value: 0 },
    uShockStrength: { value: 0 },
  };
  private readonly head = this.glowUniforms(0xffd8a8, 5, [0.8, 0.7, 0.1, 1.0]);
  private readonly burst = this.glowUniforms(0xfff2dc, 4, [0.9, 0.9, 0.2, 1.2]);
  private readonly trailGeometry: THREE.BufferGeometry;
  private readonly debrisBirth: THREE.InstancedBufferAttribute;
  private trajectory: EntryTrajectory | null = null;
  private syndyne: SyndyneGrid | null = null;
  private peakDownrange = 0;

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
    this.cometU.uSyn.value = Array.from({ length: 6 * 24 }, () => new THREE.Vector2());

    const quad = () => new THREE.PlaneGeometry(1, 1);
    const dome = () => new THREE.SphereGeometry(50, 64, 48);
    const sunDir = (d: THREE.Vector3) => ({ uSunDir: { value: d } });

    // 全天背景
    this.mesh(
      dome(),
      this.material(
        skyVertex,
        skyFragment,
        {
          uSkyCube: { value: skyCube },
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uBandTheta: this.bandTheta,
          uSkyGain: this.skyGain,
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    // ── 地球 ──
    const sphere = () => new THREE.SphereGeometry(1, 192, 128);
    this.mesh(sphere(), this.material(meshVertex, earthFragment, { ...sunDir(EARTH_SUN), uSpin: this.earthSpin }), this.earth);
    this.mesh(
      new THREE.SphereGeometry(1.05, 128, 96),
      this.additive(meshVertex, atmosphereFragment, sunDir(EARTH_SUN)),
      this.earth,
      1,
    );

    // ── 地表の風景 ──
    this.mesh(dome(), this.additive(domeVertex, airglowFragment, sunDir(SURFACE_SUN), { side: THREE.BackSide, depthTest: false }), this.surface, 10);
    // 彗星より後（透明パスの最後）に描いて手前を隠す
    this.mesh(
      dome(),
      this.material(domeVertex, horizonFragment, {}, { side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false }),
      this.surface,
      20,
    );

    // ── 彗星 ──
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.coma), this.comet, 4);
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.halo), this.comet, 4);
    this.mesh(
      new THREE.PlaneGeometry(1, 1, 2, 96),
      this.additive(ionRibbonVertex, ionRibbonFragment, { uHead: this.cometU.uHead, uAnti: this.cometU.uAnti, ...this.ionU }, { side: THREE.DoubleSide }),
      this.comet,
      3,
    );
    this.mesh(
      new THREE.PlaneGeometry(1, 1, 24, 64),
      this.additive(dustRibbonVertex, dustRibbonFragment, { ...this.cometU, ...this.dustU }, { side: THREE.DoubleSide }),
      this.comet,
      2,
    );
    this.particles(
      DUST_PARTICLES,
      { aSeed: new THREE.InstancedBufferAttribute(seededAttributes(DUST_PARTICLES, 101), 4) },
      this.additive(dustParticleVertex, particleGlowFragment, {
        ...this.cometU,
        ...this.dustPointU,
        uColor: { value: new THREE.Color(1.0, 0.84, 0.55) },
        uGains: { value: new THREE.Vector4(0.5, 0.3, 0.02, 0.9) },
      }),
      this.comet,
      3,
    );
    this.particles(
      ION_PARTICLES,
      { aSeed: new THREE.InstancedBufferAttribute(seededAttributes(ION_PARTICLES, 202), 4) },
      this.additive(ionParticleVertex, particleGlowFragment, {
        uHead: this.cometU.uHead,
        uAnti: this.cometU.uAnti,
        uLength: this.ionU.uLength,
        uWidth: this.ionU.uWidth,
        uSize: this.dustPointU.uSize,
        uIntensity: this.ionU.uIntensity,
        uColor: { value: new THREE.Color(0.45, 0.72, 1.0) },
        uGains: { value: new THREE.Vector4(0.2, 1.1, 0.04, 0.15) },
      }),
      this.comet,
      3,
    );

    // ── 木星と SL9 ──
    const planet = this.mesh(
      sphere(),
      this.material(meshVertex, jupiterFragment, { ...sunDir(JUPITER_SUN), uSpin: this.jupiterSpin, uScars: { value: this.scars } }),
      this.jupiter,
    );
    planet.scale.y = OBLATE;

    const perFragment = FRAGMENT_DUST + 1;
    const count = SL9_COUNT * perFragment;
    const index = new Float32Array(count);
    const seeds = seededAttributes(count, 303);
    for (let i = 0; i < count; i++) {
      index[i] = Math.floor(i / perFragment);
      // 各砕片の先頭の 1 粒は核（aSeed.w = 0）
      if (i % perFragment === 0) seeds[4 * i + 3] = 0;
      else seeds[4 * i + 3] = 0.05 + 0.95 * seeds[4 * i + 3];
    }
    this.particles(
      count,
      { aIndex: new THREE.InstancedBufferAttribute(index, 1), aSeed: new THREE.InstancedBufferAttribute(seeds, 4) },
      this.additive(fragmentVertex, particleGlowFragment, {
        uFrag: { value: this.fragments },
        ...sunDir(JUPITER_SUN),
        uSize: { value: 0.016 },
        uColor: { value: new THREE.Color(0.9, 0.95, 1.0) },
        uIntensity: { value: 1.6 },
        uGains: { value: new THREE.Vector4(0.7, 0.7, 0.05, 0.8) },
      }),
      this.jupiter,
      3,
    );
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.impactPlume), this.jupiter, 4);
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.impactFlash), this.jupiter, 5);

    const normal = new THREE.Vector3().crossVectors(SL9_EP, SL9_EQ);
    const ring = (a: THREE.Vector3, b: THREE.Vector3, gain: number) => {
      const points = Array.from({ length: 256 }, (_, i) => {
        const t = (2 * Math.PI * i) / 256;
        return a.clone().multiplyScalar(SL9_ROCHE_RJ * Math.cos(t)).addScaledVector(b, SL9_ROCHE_RJ * Math.sin(t));
      });
      this.line(points, new THREE.Color(0.9, 0.55, 0.15).multiplyScalar(gain), this.roche, true);
    };
    ring(SL9_EP, SL9_EQ, 0.5);
    ring(SL9_EP, normal, 0.14);
    ring(SL9_EQ, normal, 0.14);
    this.jupiter.add(this.roche);
    this.orbitPath = this.line(
      Array.from({ length: 400 }, (_, i) => this.orbitPoint(sl9ParentState(-6 * 3600 + (i / 399) * 12 * 3600))),
      new THREE.Color(0.10, 0.20, 0.32),
      this.jupiter,
      false,
    );

    // ── 大気突入 ──
    this.mesh(
      new THREE.SphereGeometry(EARTH_RADIUS_UNITS, 384, 192, 0, 2 * Math.PI, 0, 0.7),
      this.material(meshVertex, winterGroundFragment, this.groundU),
      this.entry,
    ).position.y = -EARTH_RADIUS_UNITS;
    this.mesh(dome(), this.additive(domeVertex, limbFragment, {}, { side: THREE.BackSide, depthTest: false }), this.entry, 1);

    this.trailGeometry = new THREE.BufferGeometry();
    this.trailGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3));
    this.trailGeometry.setAttribute('aTangent', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3));
    this.trailGeometry.setAttribute('aInfo', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3));
    const tris: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = 2 * i;
      tris.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.trailGeometry.setIndex(tris);
    this.mesh(this.trailGeometry, this.additive(trailVertex, trailFragment, {}, { side: THREE.DoubleSide }), this.entry, 2);

    this.debrisBirth = new THREE.InstancedBufferAttribute(new Float32Array(DEBRIS_COUNT * 4), 4);
    this.particles(
      DEBRIS_COUNT,
      { aBirth: this.debrisBirth, aSeed: new THREE.InstancedBufferAttribute(seededAttributes(DEBRIS_COUNT, 404), 4) },
      this.additive(debrisVertex, particleGlowFragment, {
        uSize: { value: 0.045 },
        uColor: { value: new THREE.Color(1.0, 0.55, 0.22) },
        uIntensity: { value: 0.8 },
        uGains: { value: new THREE.Vector4(0.8, 0.6, 0.05, 1.1) },
      }),
      this.entry,
      3,
    );
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.head, { depthTest: false }), this.entry, 4);
    this.mesh(quad(), this.additive(billboardVertex, glowFragment, this.burst, { depthTest: false }), this.entry, 5);

    this.scene.add(this.earth, this.surface, this.comet, this.jupiter, this.entry);
  }

  update(s: CometSceneState): void {
    this.shared.uTime.value = s.view === 'chelyabinsk' ? s.simTime : s.visualTime;
    this.earth.visible = s.view === 'earth_comet';
    this.surface.visible = s.view === 'surface_comet';
    this.comet.visible = s.view === 'earth_comet' || s.view === 'surface_comet';
    this.jupiter.visible = s.view === 'sl9';
    this.entry.visible = s.view === 'chelyabinsk';
    this.skyGain.value = s.view === 'surface_comet' ? 0.9 : s.view === 'chelyabinsk' ? 0.12 : 0.45;
    if (this.comet.visible) this.updateComet(s);
    if (s.view === 'earth_comet') this.earthSpin.value = ((2 * Math.PI * s.simTime) / 86164) % (2 * Math.PI);
    if (s.view === 'sl9') this.updateSl9(s);
    if (s.view === 'chelyabinsk') this.updateEntry(s);
  }

  private updateComet(s: CometSceneState): void {
    const onGround = s.view === 'surface_comet';
    const u = this.cometU;
    if (s.syndyne !== this.syndyne) {
      this.syndyne = s.syndyne;
      u.uSyn.value.forEach((v, i) => v.set(s.syndyne.points[2 * i], s.syndyne.points[2 * i + 1]));
    }
    const anti = (onGround ? SURFACE_SUN : EARTH_SUN).clone().negate();
    // 画面内で見やすい向きに軌道面を置く（進行方向は反太陽方向に直交）
    const hint = onGround ? v3(-1, 0, 0) : v3(0, -1, 0);
    u.uForward.value.copy(hint).addScaledVector(anti, -hint.dot(anti)).normalize();
    u.uAnti.value.copy(anti);
    if (onGround) {
      const az = THREE.MathUtils.degToRad(-14);
      const el = THREE.MathUtils.degToRad(13);
      u.uHead.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).multiplyScalar(20);
    } else {
      u.uHead.value.set(-1.5, 1.15, 0.5);
    }
    // 活動度 ∝ r⁻² を長さと明るさに反映（画面に収まるよう圧縮）[ILLUSTRATIVE]
    const length = (onGround ? 15 : 2.9) * THREE.MathUtils.clamp(s.activity ** 0.3, 0.6, 1.5);
    const gain = THREE.MathUtils.clamp(Math.sqrt(s.activity), 0.35, 2);
    const unit = onGround ? 5.5 : 1;
    u.uDustLength.value = length * 0.85;
    this.ionU.uLength.value = length * 1.15;
    this.ionU.uWidth.value = 0.09 * unit;
    this.ionU.uIntensity.value = 0.75 * gain;
    this.dustU.uIntensity.value = 0.5 * gain;
    this.dustPointU.uSize.value = 0.012 * unit;
    this.dustPointU.uIntensity.value = 0.35 * gain;
    this.coma.uCenter.value.copy(u.uHead.value);
    this.coma.uSize.value = 0.28 * unit * Math.sqrt(gain);
    this.coma.uIntensity.value = 1.6 * gain;
    this.halo.uCenter.value.copy(u.uHead.value);
    this.halo.uSize.value = 0.7 * unit * Math.sqrt(gain);
    this.halo.uIntensity.value = 0.35 * gain;
  }

  private orbitPoint(p: { x: number; y: number }): THREE.Vector3 {
    return SL9_EP.clone().multiplyScalar(p.x).addScaledVector(SL9_EQ, p.y);
  }

  private updateSl9(s: CometSceneState): void {
    const t = s.simTime;
    this.jupiterSpin.value = ((2 * Math.PI * t) / JUPITER.rotationPeriodS) % (2 * Math.PI);
    this.roche.visible = s.rocheGuide;
    this.orbitPath.visible = s.act === 'passage';
    this.impactFlash.uIntensity.value = 0;
    this.impactPlume.uIntensity.value = 0;
    this.scars.forEach((v) => v.set(0, 0, 0, 0));
    const brightness = (i: number) => 0.6 + 0.5 * (0.5 + 0.5 * Math.sin(i * 2.4 + 1.1));

    if (s.act === 'passage') {
      const tb = sl9BreakupTimeSec(s.sl9StrengthPa);
      const broken = tb === null ? 0 : smooth(0, 900, t - tb);
      for (let i = 0; i < SL9_COUNT; i++) {
        const p = this.orbitPoint(sl9FragmentPosition(i, t, s.sl9StrengthPa));
        const nucleus = i === 10 ? 1.8 : 0;
        this.fragments[i].set(p.x, p.y, p.z, THREE.MathUtils.lerp(nucleus, brightness(i), broken));
      }
      return;
    }

    let last = -Infinity;
    for (let i = 0; i < SL9_COUNT; i++) {
      const impact = sl9ImpactTimeSec(i);
      const age = t - impact;
      const d = sl9ApproachDistanceRj(-age);
      const p = IMPACT_POINT.clone().addScaledVector(APPROACH_DIR, d);
      this.fragments[i].set(p.x, p.y, p.z, age < 0 ? brightness(i) : 0);
      if (age >= 0) {
        // 衝突の瞬間に木星の自転する系でどこだったか
        const spin = (2 * Math.PI * impact) / JUPITER.rotationPeriodS;
        const dir = IMPACT_DIR.clone().applyAxisAngle(v3(0, 1, 0), -spin);
        this.scars[i].set(dir.x, dir.y, dir.z, Math.min(1, age / 1800));
        last = Math.max(last, impact);
      }
    }
    if (last === -Infinity) return;
    const age = t - last;
    const out = IMPACT_DIR;
    const rise = smooth(0, 900, age);
    this.impactFlash.uCenter.value.copy(IMPACT_POINT).addScaledVector(out, 0.08);
    this.impactFlash.uSize.value = 0.45;
    this.impactFlash.uIntensity.value = 5 * s.flashGain * rise * Math.exp(-age / 6000);
    this.impactPlume.uCenter.value.copy(IMPACT_POINT).addScaledVector(out, 0.08 + 0.22 * (1 - Math.exp(-age / 3000)));
    this.impactPlume.uSize.value = 0.2 + 0.4 * (1 - Math.exp(-age / 5000));
    this.impactPlume.uIntensity.value = 1.2 * s.flashGain * rise * Math.exp(-age / 12000);
  }

  /** 突入の軌跡と破片の放出位置を作り直す（突入角・強度を変えたとき） */
  private buildEntry(traj: EntryTrajectory): void {
    this.trajectory = traj;
    this.peakDownrange = peakDownrangeKm(traj);
    const end = traj.samples[traj.samples.length - 1].t;
    const at = (t: number) => {
      const s = sampleEntry(traj, t);
      return { s, p: v3(...entryScenePosition(s.altitudeKm, s.downrangeKm - this.peakDownrange)) };
    };
    const position = this.trailGeometry.getAttribute('position') as THREE.BufferAttribute;
    const tangent = this.trailGeometry.getAttribute('aTangent') as THREE.BufferAttribute;
    const info = this.trailGeometry.getAttribute('aInfo') as THREE.BufferAttribute;
    const dt = end / (TRAIL_POINTS - 1);
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const t = i * dt;
      const { s, p } = at(t);
      const dir = at(t + 0.05).p.sub(at(Math.max(t - 0.05, 0)).p);
      if (dir.lengthSq() < 1e-12) dir.set(1, 0, 0);
      dir.normalize();
      const power = traj.maxPowerKtS > 0 ? Math.min(1, s.powerKtS / traj.maxPowerKtS) : 0;
      for (let k = 0; k < 2; k++) {
        const j = 2 * i + k;
        position.setXYZ(j, p.x, p.y, p.z);
        tangent.setXYZ(j, dir.x, dir.y, dir.z);
        info.setXYZ(j, k === 0 ? -1 : 1, t, power);
      }
    }
    position.needsUpdate = true;
    tangent.needsUpdate = true;
    info.needsUpdate = true;

    // 解放エネルギーに比例した密度で破片を放出する
    const total = traj.samples[traj.samples.length - 1].energyDepositedKt;
    let k = 0;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const target = ((i + 0.5) / DEBRIS_COUNT) * total;
      while (k < traj.samples.length - 1 && traj.samples[k].energyDepositedKt < target) k++;
      const s = traj.samples[k];
      const p = entryScenePosition(s.altitudeKm, s.downrangeKm - this.peakDownrange);
      this.debrisBirth.setXYZW(i, p[0], p[1], p[2], s.t);
    }
    this.debrisBirth.needsUpdate = true;
  }

  private updateEntry(s: CometSceneState): void {
    const traj = s.trajectory;
    if (traj !== this.trajectory) this.buildEntry(traj);
    const t = s.simTime;
    const now = sampleEntry(traj, t);
    const pos = v3(...entryScenePosition(now.altitudeKm, now.downrangeKm - this.peakDownrange));
    const end = traj.samples[traj.samples.length - 1].t;
    const p = traj.maxPowerKtS > 0 ? THREE.MathUtils.clamp(now.powerKtS / traj.maxPowerKtS, 0, 1) : 0;
    // 浅い角度でかすめるだけの場合は、ピークが弱いので閃光も弱くする
    const strength = Math.min(1, traj.maxPowerKtS / 50);

    this.head.uCenter.value.copy(pos);
    this.head.uSize.value = 0.25 + 0.1 * now.radiusFactor;
    this.head.uIntensity.value = t >= end ? 0 : t < 0 ? 0.2 : 0.2 + 5 * Math.sqrt(p) * strength;
    this.burst.uCenter.value.copy(pos);
    this.burst.uSize.value = 0.8 + 4.5 * p;
    this.burst.uIntensity.value = 16 * s.flashGain * strength * p * p * p;
    this.groundU.uFlashPos.value.copy(pos);
    this.groundU.uFlash.value = s.flashGain * strength * p * p;

    // 爆風が雲に作る輪（広がる速さは誇張：実際の音は地表まで 1 分以上かかる）
    const age = t - traj.peakTimeSec;
    this.groundU.uShockRadius.value = Math.max(age, 0) * (3 / KM_PER_UNIT);
    this.groundU.uShockStrength.value = age > 0 ? 0.35 * strength * smooth(0, 0.8, age) * Math.exp(-age / 10) : 0;
  }

  dispose(): void {
    for (const m of this.instanced) m.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private glowUniforms(color: number, core: number, gains: [number, number, number, number]) {
    return {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0 },
      uCore: { value: core },
      uGains: { value: new THREE.Vector4(...gains) },
    };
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

  private mesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, parent: THREE.Object3D, order = 0): THREE.Mesh {
    this.geometries.push(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    parent.add(m);
    return m;
  }

  private particles(
    count: number,
    attributes: Record<string, THREE.InstancedBufferAttribute>,
    material: THREE.ShaderMaterial,
    parent: THREE.Object3D,
    order: number,
  ): void {
    const geometry = new THREE.PlaneGeometry(1, 1);
    for (const [name, attr] of Object.entries(attributes)) geometry.setAttribute(name, attr);
    this.geometries.push(geometry);
    const m = new THREE.InstancedMesh(geometry, material, count);
    m.frustumCulled = false;
    m.renderOrder = order;
    this.instanced.push(m);
    parent.add(m);
  }

  private line(points: THREE.Vector3[], color: THREE.Color, parent: THREE.Object3D, closed: boolean): THREE.Line {
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.geometries.push(geometry);
    const material = this.material(lineVertex, lineFragment, { uColor: { value: color } });
    const line = closed ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
    line.frustumCulled = false;
    parent.add(line);
    return line;
  }
}
