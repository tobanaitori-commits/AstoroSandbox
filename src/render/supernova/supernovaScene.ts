import * as THREE from 'three';
import { mulberry32 } from '../../core/timeController';
import type { SupernovaSim } from '../../experiments/supernova-lab/scenario';
import {
  DAY_S,
  KAMIOKANDE_II_EVENTS,
  SHOCK_BREAKOUT_S,
  SN1987A,
  TYPE_IA,
  YEAR_S,
  sn1987aLuminosityW,
  typeIaLuminosityW,
  typeIaWhiteDwarfMassSolar,
  whiteDwarfRadiusSolar,
} from '../../physics/supernova';
import { billboardVertex, glowFragment } from '../comet/cometShaders';
import { ECHO_BODY_COUNT, echoBodyFrame } from './supernovaLayout';
import { SN1987A_RING_LINES, lineChroma } from '../../physics/emissionLines';
import {
  NEUTRINO_SHELLS,
  bodyFragment,
  bodyVertex,
  ejectaFragment,
  ejectaVertex,
  gasFragment,
  gasVertex,
  neutrinoFragment,
  ringFragment,
  sheetFragment,
  shellFragment,
  skyFragment,
  skyVertex,
  starFragment,
  surfaceVertex,
} from './supernovaShaders';
import { skyCatalogUniforms } from '../raytracer/skyCatalogGpu';

/** リングの表示の輝度（以前の手で選んだ色 (1.0, 0.42, 0.5) の輝度） */
const RING_LUMINANCE = 0.55;

/**
 * supernova-lab のラスタ描画（HdrPostPipeline.sceneTarget へ描く）。座標系・単位系は supernovaShaders.ts のとおり。
 * 表示は update() に渡すシミュレーションの状態だけで決まるので、撮影モードで再現できる。
 */

export interface SupernovaSceneState {
  sim: SupernovaSim;
  /** 見た目の流れに使う表示時間 [s] */
  visualTime: number;
  sheetDistanceLy: number;
  /** 閃光の強さの倍率（prefers-reduced-motion で弱める） */
  flashGain: number;
}

export const EJECTA_COUNT = 2500;
const GAS_COUNT = 900;
/** ダスト層の距離（最初の層に対する比） */
export const ECHO_SHEET_FACTORS = [1, 2, 3.2] as const;
const ECHO_SHEET_HALF = 14;
/** 閃光の光が層を通り過ぎる幅（表示用）[年] */
const ECHO_PULSE_YR = 0.35;
/** ニュートリノの球殻の表示上の速さ [単位長/s]（実際の大きさは星の中に収まる）[ILLUSTRATIVE] */
const SHELL_SPEED = 0.11;
const IA_DWARF = new THREE.Vector3(-1, 0, 0);
const IA_DONOR_X = 2.2;

interface Glow {
  mesh: THREE.Mesh;
  u: {
    uCenter: { value: THREE.Vector3 };
    uSize: { value: number };
    uColor: { value: THREE.Color };
    uIntensity: { value: number };
    uCore: { value: number };
    uGains: { value: THREE.Vector4 };
  };
}

interface Star {
  mesh: THREE.Mesh;
  u: {
    uTempK: { value: number };
    uIntensity: { value: number };
    uMottle: { value: number };
    uHeatDir: { value: THREE.Vector3 };
    uHeat: { value: number };
    uGains: { value: THREE.Vector4 };
  };
}

interface Ejecta {
  mesh: THREE.InstancedMesh;
  u: {
    uCenter: { value: THREE.Vector3 };
    uRadius: { value: number };
    uClump: { value: number };
    uTempK: { value: number };
    uIntensity: { value: number };
  };
}

interface Shell {
  mesh: THREE.Mesh;
  u: { uColor: { value: THREE.Color }; uIntensity: { value: number } };
}

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

export class SupernovaScene {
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
  /** 直近の update で閃光に照らされて見える小天体の数 */
  echoBodiesLit = 0;

  private readonly sn = new THREE.Group();
  private readonly ia = new THREE.Group();
  private readonly echo = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];

  // SN 1987A
  private readonly progenitor: Star;
  private readonly shells = Array.from({ length: NEUTRINO_SHELLS }, () => new THREE.Vector2());
  private readonly neutrino: THREE.Mesh;
  private readonly snEjecta: Ejecta;
  private readonly snShell: Shell;
  private readonly snFlash: Glow;
  private readonly remnant: Glow;
  private readonly ringU = {
    uFlashDays: { value: -1 },
    uUnitDays: { value: SN1987A.ringRadiusLy * 365.25 },
  };

  // Ia 型
  private readonly dwarf: Star;
  private readonly donor: Star;
  private readonly dwarfGlow: Glow;
  private readonly iaEjecta: Ejecta;
  private readonly iaShell: Shell;
  private readonly iaFlash: Glow;
  private readonly accretion: THREE.InstancedMesh;
  private readonly stripped: THREE.InstancedMesh;
  private readonly donorPosition = new THREE.Vector3(IA_DONOR_X, 0, 0);
  private readonly strip = { value: 0 };

  // 光エコー
  private readonly sheets: THREE.Mesh[] = [];
  private readonly sheetU = {
    uTimeYr: { value: -1 },
    uPulseYr: { value: ECHO_PULSE_YR },
    uRefDistance: { value: 1.5 },
    uHalfSize: { value: ECHO_SHEET_HALF },
  };
  private readonly source: Glow;
  private readonly bodyPosition = new THREE.InstancedBufferAttribute(new Float32Array(3 * ECHO_BODY_COUNT), 3);
  private readonly bodyGhost = new THREE.InstancedBufferAttribute(new Float32Array(3 * ECHO_BODY_COUNT), 3);
  private readonly bodyLight = new THREE.InstancedBufferAttribute(new Float32Array(ECHO_BODY_COUNT), 1);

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
      new THREE.SphereGeometry(200, 64, 48),
      this.material(
        skyVertex,
        skyFragment,
        {
          uSkyCube: { value: skyCube },
          // 実在の星表（ADR 0028）
          ...skyCatalogUniforms,
          uSkyCubeLdr: { value: skyCubeLdr ? 1 : 0 },
          uPixelAngle: this.pixelAngle,
          uBandTheta: this.bandTheta,
          uSkyGain: { value: 0.6 },
        },
        { side: THREE.BackSide, depthTest: false, depthWrite: false },
      ),
      this.scene,
      -10,
    );

    // ── SN 1987A ──
    this.progenitor = this.star(0.11, SN1987A.teffK, 0.18, this.sn);
    const neutrinoU = { uCenter: { value: new THREE.Vector3() }, uSize: { value: 2.6 }, uShells: { value: this.shells } };
    this.neutrino = this.mesh(new THREE.PlaneGeometry(1, 1), this.additive(billboardVertex, neutrinoFragment, neutrinoU), this.sn, 4);
    this.snEjecta = this.ejecta(EJECTA_COUNT, 87, this.sn);
    this.snShell = this.shockShell(new THREE.Color(0.55, 0.7, 1.0), this.sn);
    this.snFlash = this.glow(0xdfeaff, 3, this.sn);
    this.remnant = this.glow(0xa8c8ff, 6, this.sn);
    const i = THREE.MathUtils.degToRad(SN1987A.ringInclinationDeg);
    const axis = new THREE.Vector3(0, Math.sin(i), Math.cos(i));
    const outer = SN1987A.outerRingRadiusLy / SN1987A.ringRadiusLy;
    const offset = SN1987A.outerRingOffsetLy / SN1987A.ringRadiusLy;
    // リングの色は輝線の比から（CIE 等色関数 → リニア sRGB、ADR 0027 V4）。輝度は以前の色（0.55）に合わせる。
    // 外側のリングも同じ組成とみなす [APPROXIMATION]
    const lineRgb = lineChroma(SN1987A_RING_LINES).map((x) => x * RING_LUMINANCE) as [number, number, number];
    const ringColor = () => new THREE.Color(...lineRgb);
    const rings = [
      { radius: 1, tube: 0.034, shift: 0, color: ringColor(), intensity: 1.5 },
      { radius: outer, tube: 0.022, shift: offset, color: ringColor(), intensity: 0.55 },
      { radius: outer, tube: 0.022, shift: -offset, color: ringColor(), intensity: 0.55 },
    ];
    for (const r of rings) {
      const ring = this.mesh(
        new THREE.TorusGeometry(r.radius, r.tube, 12, 320),
        this.additive(surfaceVertex, ringFragment, { ...this.ringU, uColor: { value: r.color }, uIntensity: { value: r.intensity } }),
        this.sn,
        2,
      );
      ring.rotation.x = -i;
      ring.position.copy(axis).multiplyScalar(r.shift);
    }

    // ── Ia 型 ──
    this.dwarf = this.star(1, 24000, 0.12, this.ia);
    this.dwarf.mesh.position.copy(IA_DWARF);
    this.donor = this.star(0.85, 3600, 0.55, this.ia);
    this.donor.u.uHeatDir.value.set(-1, 0, 0);
    this.dwarfGlow = this.glow(0xcfe0ff, 0, this.ia);
    this.dwarfGlow.u.uCenter.value.copy(IA_DWARF);
    this.accretion = this.gas(0, 0.07, 0.35, 1644, this.ia);
    this.stripped = this.gas(1, 0.06, 0.28, 1972, this.ia);
    this.iaEjecta = this.ejecta(EJECTA_COUNT, 138, this.ia);
    this.iaEjecta.u.uCenter.value.copy(IA_DWARF);
    this.iaShell = this.shockShell(new THREE.Color(0.7, 0.78, 1.0), this.ia);
    this.iaShell.mesh.position.copy(IA_DWARF);
    this.iaFlash = this.glow(0xe8f0ff, 3, this.ia);
    this.iaFlash.u.uCenter.value.copy(IA_DWARF);

    // ── 光エコー ──
    for (let k = 0; k < ECHO_SHEET_FACTORS.length; k++) {
      this.sheets.push(
        this.mesh(
          new THREE.PlaneGeometry(2 * ECHO_SHEET_HALF, 2 * ECHO_SHEET_HALF),
          this.additive(surfaceVertex, sheetFragment, this.sheetU, { side: THREE.DoubleSide }),
          this.echo,
          1,
        ),
      );
    }
    this.source = this.glow(0xe6efff, 4, this.echo);
    this.bodies(this.bodyGhost, 1, 0.16);
    this.bodies(this.bodyPosition, 0, 0.24);

    this.scene.add(this.sn, this.ia, this.echo);
  }

  update(s: SupernovaSceneState): void {
    this.shared.uTime.value = s.visualTime;
    const view = s.sim.view;
    this.sn.visible = view === 'sn1987a';
    this.ia.visible = view === 'type_ia';
    this.echo.visible = view === 'light_echo';
    if (view === 'sn1987a') this.updateSn(s.sim, s.flashGain);
    else if (view === 'type_ia') this.updateIa(s.sim, s.flashGain);
    else this.updateEcho(s.sim, s.sheetDistanceLy, s.flashGain);
  }

  /** 1 回だけの閃光（WCAG 2.3.1）。age は閃光からの画面の秒、flashGain < 1 のときは立ち上がりも緩やかにする */
  private flashEnvelope(age: number, flashGain: number): number {
    if (age < 0) return 0;
    const rise = flashGain < 1 ? 1.2 : 0.35;
    return flashGain * Math.min(1, age / rise) * Math.exp(-age / 1.4);
  }

  private updateSn(sim: SupernovaSim, flashGain: number): void {
    const t = sim.timeSec;
    const since = t - SHOCK_BREAKOUT_S;
    const days = since / DAY_S;
    this.progenitor.mesh.visible = since < 0;

    // 各事象の球殻（明るさはエネルギー順）と、バースト全体の先頭
    let any = false;
    for (let k = 0; k < NEUTRINO_SHELLS; k++) {
      const event = KAMIOKANDE_II_EVENTS[k];
      const age = t - (event?.timeS ?? 0);
      const radius = age > 0 ? age * SHELL_SPEED : 0;
      const strength = event ? 0.25 + event.energyMeV / 40 : 0.5;
      const w = radius > 0 ? strength * (1 - smooth(1.2, 2.2, radius)) : 0;
      this.shells[k].set(radius, w);
      any ||= w > 0;
    }
    this.neutrino.visible = any;

    const expanding = since > 0;
    this.snEjecta.mesh.visible = expanding;
    this.snShell.mesh.visible = expanding;
    if (expanding) {
      // 大きさは大幅な誇張（実際の 1 年後はリングの数 %）[ILLUSTRATIVE]
      const radius = 0.12 + 0.5 * Math.sqrt(days / (days + 200));
      const level = THREE.MathUtils.clamp((Math.log10(sn1987aLuminosityW(t)) - 32.5) / 3, 0.2, 1);
      this.snEjecta.u.uRadius.value = radius;
      this.snEjecta.u.uTempK.value = Math.max(4200, 14000 * Math.pow(1 + days, -0.25));
      this.snEjecta.u.uIntensity.value = 0.2 * level;
      this.snShell.mesh.scale.setScalar(radius * 1.12);
      this.snShell.u.uIntensity.value = 0.2 + 1.1 * Math.exp(-days / 150);
    }

    const flash = this.flashEnvelope(sim.eventAgeS, flashGain);
    this.setGlow(this.snFlash, 3 * flash, 1.6);
    this.setGlow(this.remnant, expanding ? 0.7 * smooth(150, 700, days) : 0, 0.14);
    this.ringU.uFlashDays.value = days;
  }

  private updateIa(sim: SupernovaSim, flashGain: number): void {
    const t = sim.timeSec;
    const exploded = t >= 0;
    // 大きさは対数時間で広げる（表示用）[ILLUSTRATIVE]
    const radius = exploded ? (9 * Math.log10(1 + t)) / Math.log10(1 + 300 * DAY_S) : 0;
    const strip = smooth(2.0, 4.5, radius);
    this.strip.value = strip;
    this.donorPosition.set(IA_DONOR_X + 0.9 * strip, 0, 0);
    this.donor.mesh.position.copy(this.donorPosition);
    this.donor.u.uHeat.value = strip * (0.35 + 0.65 * Math.exp(-Math.max(t, 0) / (30 * DAY_S)));

    this.dwarf.mesh.visible = !exploded;
    this.accretion.visible = !exploded;
    this.stripped.visible = strip > 0;
    if (!exploded) {
      const mass = typeIaWhiteDwarfMassSolar(t);
      // 質量が増えるほど小さくなる（質量–半径関係。表示上の大きさは誇張）
      const shrink = whiteDwarfRadiusSolar(mass) / whiteDwarfRadiusSolar(TYPE_IA.startMassSolar);
      this.dwarf.mesh.scale.setScalar(0.24 * shrink);
      const near = smooth(1.25, TYPE_IA.ignitionMassSolar, mass);
      this.dwarf.u.uIntensity.value = 1.6 + 1.5 * near;
      this.setGlow(this.dwarfGlow, 0.25 + 0.6 * near, 0.6);
    } else {
      // 爆発後、中心には何も残らない
      this.setGlow(this.dwarfGlow, 0, 0.6);
    }

    this.iaEjecta.mesh.visible = exploded && radius > 0;
    this.iaShell.mesh.visible = exploded && radius > 0;
    if (exploded) {
      const days = t / DAY_S;
      const l = typeIaLuminosityW(t);
      const level = Math.max(Math.exp(-t / 3600), l > 0 ? THREE.MathUtils.clamp((Math.log10(l) - 33) / 3, 0.15, 1) : 0);
      this.iaEjecta.u.uRadius.value = radius;
      this.iaEjecta.u.uTempK.value = Math.max(4800, 20000 * Math.pow(1 + days, -0.3));
      this.iaEjecta.u.uIntensity.value = 0.24 * level;
      this.iaShell.mesh.scale.setScalar(Math.max(radius * 1.1, 1e-3));
      this.iaShell.u.uIntensity.value = 0.25 + 0.9 * Math.exp(-days / 40);
    }
    this.setGlow(this.iaFlash, 3.2 * this.flashEnvelope(sim.eventAgeS, flashGain), 4);
  }

  private updateEcho(sim: SupernovaSim, sheetDistanceLy: number, flashGain: number): void {
    const years = sim.timeSec / YEAR_S;
    this.sheetU.uTimeYr.value = years;
    this.sheetU.uRefDistance.value = sheetDistanceLy;
    this.sheets.forEach((m, k) => (m.position.z = sheetDistanceLy * ECHO_SHEET_FACTORS[k]));
    const flash = this.flashEnvelope(sim.eventAgeS, flashGain);
    this.setGlow(this.source, 0.35 + 2.8 * flash, 0.8 + 1.4 * flash);
    this.echoBodiesLit = echoBodyFrame(
      years,
      this.bodyPosition.array as Float32Array,
      this.bodyGhost.array as Float32Array,
      this.bodyLight.array as Float32Array,
    );
    this.bodyPosition.needsUpdate = true;
    this.bodyGhost.needsUpdate = true;
    this.bodyLight.needsUpdate = true;
  }

  dispose(): void {
    for (const m of this.instanced) m.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  // ───────────────────────────── 部品 ─────────────────────────────

  private setGlow(glow: Glow, intensity: number, size: number): void {
    glow.u.uIntensity.value = intensity;
    glow.u.uSize.value = size;
    glow.mesh.visible = intensity > 0;
  }

  private glow(color: number, core: number, parent: THREE.Object3D): Glow {
    const u = {
      uCenter: { value: new THREE.Vector3() },
      uSize: { value: 0.1 },
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0 },
      uCore: { value: core },
      uGains: { value: new THREE.Vector4(0.7, 0.9, 0.9, 0.7) },
    };
    return { u, mesh: this.mesh(new THREE.PlaneGeometry(1, 1), this.additive(billboardVertex, glowFragment, u), parent, 5) };
  }

  private star(radius: number, tempK: number, mottle: number, parent: THREE.Object3D): Star {
    const u = {
      uTempK: { value: tempK },
      uIntensity: { value: 1.4 },
      uMottle: { value: mottle },
      uHeatDir: { value: new THREE.Vector3(1, 0, 0) },
      uHeat: { value: 0 },
      uGains: { value: new THREE.Vector4(0.8, 1.0, 0.1, 0.8) },
    };
    return { u, mesh: this.mesh(new THREE.SphereGeometry(radius, 64, 48), this.material(surfaceVertex, starFragment, u), parent) };
  }

  private shockShell(color: THREE.Color, parent: THREE.Object3D): Shell {
    const u = { uColor: { value: color }, uIntensity: { value: 0 } };
    return {
      u,
      mesh: this.mesh(
        new THREE.SphereGeometry(1, 96, 64),
        this.additive(surfaceVertex, shellFragment, u, { side: THREE.DoubleSide }),
        parent,
        3,
      ),
    };
  }

  /** 固定シードの塊の配置（向き × 相対速度）。少数の「指」を伸ばして非球対称にする [ILLUSTRATIVE] */
  private ejecta(count: number, seed: number, parent: THREE.Object3D): Ejecta {
    const rng = mulberry32(seed);
    const randomDirection = () => {
      const z = 2 * rng() - 1;
      const a = 2 * Math.PI * rng();
      const s = Math.sqrt(1 - z * z);
      return new THREE.Vector3(s * Math.cos(a), s * Math.sin(a), z);
    };
    const plumes = Array.from({ length: 24 }, randomDirection);
    const dir = new Float32Array(3 * count);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const d = randomDirection();
      let speed = 0.25 + 0.75 * Math.cbrt(rng());
      if (i % 4 === 0) {
        d.addScaledVector(plumes[i % plumes.length], 3.5).normalize();
        speed *= 1.2;
      }
      d.multiplyScalar(speed).toArray(dir, 3 * i);
      seeds[i] = rng();
    }
    const u = {
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: 0 },
      uClump: { value: 0.085 },
      uTempK: { value: 10000 },
      uIntensity: { value: 0 },
    };
    const mesh = this.quads(
      { aDir: new THREE.InstancedBufferAttribute(dir, 3), aSeed: new THREE.InstancedBufferAttribute(seeds, 1) },
      this.additive(ejectaVertex, ejectaFragment, u),
      count,
      parent,
      3,
    );
    return { u, mesh };
  }

  private gas(stripMode: number, size: number, intensity: number, seed: number, parent: THREE.Object3D): THREE.InstancedMesh {
    const rng = mulberry32(seed);
    const dir = new Float32Array(3 * GAS_COUNT);
    const seeds = new Float32Array(GAS_COUNT);
    for (let i = 0; i < GAS_COUNT; i++) {
      for (let k = 0; k < 3; k++) dir[3 * i + k] = 2 * rng() - 1;
      seeds[i] = rng();
    }
    const material = this.additive(gasVertex, gasFragment, {
      uStripMode: { value: stripMode },
      uStrip: this.strip,
      uDonor: { value: this.donorPosition },
      uAccretor: { value: IA_DWARF },
      uSize: { value: size },
      uIntensity: { value: intensity },
    });
    return this.quads(
      { aDir: new THREE.InstancedBufferAttribute(dir, 3), aSeed: new THREE.InstancedBufferAttribute(seeds, 1) },
      material,
      GAS_COUNT,
      parent,
      2,
    );
  }

  private bodies(position: THREE.InstancedBufferAttribute, ghost: number, size: number): void {
    position.setUsage(THREE.DynamicDrawUsage);
    this.bodyLight.setUsage(THREE.DynamicDrawUsage);
    this.quads(
      { aPos: position, aLight: this.bodyLight },
      this.additive(bodyVertex, bodyFragment, { uSize: { value: size }, uGhost: { value: ghost } }),
      ECHO_BODY_COUNT,
      this.echo,
      3,
    );
  }

  private quads(
    attributes: Record<string, THREE.InstancedBufferAttribute>,
    material: THREE.ShaderMaterial,
    count: number,
    parent: THREE.Object3D,
    order: number,
  ): THREE.InstancedMesh {
    const quad = new THREE.PlaneGeometry(1, 1);
    for (const [name, attribute] of Object.entries(attributes)) quad.setAttribute(name, attribute);
    this.geometries.push(quad);
    const mesh = new THREE.InstancedMesh(quad, material, count);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.instanced.push(mesh);
    parent.add(mesh);
    return mesh;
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
}
