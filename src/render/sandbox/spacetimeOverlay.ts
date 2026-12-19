import * as THREE from 'three';
import type { Float64Vec3 } from '../../core/floatingOrigin';
import {
  computeLightRayBundle,
  flammDepression,
  prepareMultiWellField,
  type LightRayPath,
  type MultiWellBody,
  type SpacetimeSheetMode,
} from '../../physics/spacetimeSheet';
import { HEADER } from './sandboxShaders';

/**
 * 3D 時空の歪みシート（フラム放物面＋多体重力井戸）と 3D 光線軌跡の重ね描き（ADR 0080）。
 * 浮動原点・注視距離 S で割った座標（SandboxScene と同一）で描き、PostProcess 前の HDR ターゲットへ合成する。
 */

export const MAX_WELL_BODIES = 16;

export interface SpacetimeOverlayInput {
  mode: SpacetimeSheetMode;
  camPos: Float64Vec3;
  scale: number;
  band: number;
  visualTime: number;
  /** 注目している天体・グリッドの中心（ワールド座標 R☉） */
  center: Float64Vec3;
  /** exact / close モードのとき、シートと光線を奥で隠す天体の中心と物理半径（R☉） */
  occlude: { pos: Float64Vec3; radius: number } | null;
  /** exact_flamm モード（または主導コンパクト天体の光線バンドル）用パラメータ */
  exactBody: {
    pos: Float64Vec3;
    rs: number;
    starRadiusRs: number;
    rMaxRs: number;
  } | null;
  /** multi_potential モード用：重力の大きい順（最大 MAX_WELL_BODIES 個） */
  wellBodies: readonly MultiWellBody[];
  /** multi_potential モードのシート半径 [R☉] */
  wellRadius: number;
  /** 3D 光線軌跡を描くか */
  showRays: boolean;
}

const FLAMM_ANGULAR_SEGMENTS = 128;
const FLAMM_RADIAL_SEGMENTS = 96;
const WELL_GRID_SEGMENTS = 140;
const COLLAR_SPOKES = 12;
const RING_SEGMENTS = 96;

/** dτ/dt の遅れに応じた共通カラーランプ（GLSL） */
const GLSL_TIME_COLOR = /* glsl */ `
vec3 stColorRamp(float slowT) {
  // slowT = 0: 無限遠（dτ/dt = 1, 淡いシアン） → 1: 極限の重力井戸（dτ/dt → 0, 深紅）
  float x = clamp(slowT, 0.0, 1.0);
  vec3 c0 = vec3(0.16, 0.58, 0.98);
  vec3 c1 = vec3(0.14, 0.90, 0.80);
  vec3 c2 = vec3(1.00, 0.72, 0.20);
  vec3 c3 = vec3(1.00, 0.22, 0.14);
  if (x < 0.32) return mix(c0, c1, x / 0.32);
  if (x < 0.68) return mix(c1, c2, (x - 0.32) / 0.36);
  return mix(c2, c3, (x - 0.68) / 0.32);
}
`;

const flammVertex = /* glsl */ `
in vec2 aPolar; // (angle [rad], radial parameter t in [0, 1])
uniform vec3 uCenter;
uniform float uRsView;
uniform float uRMinRs;
uniform float uRMaxRs;
uniform float uStarRadiusRs;
out vec3 vData; // (angle, rRs, slowT)
out float vFade;

float flammZ(float r, float rs) {
  return 2.0 * sqrt(rs * max(r - rs, 0.0));
}

void main() {
  float ang = aPolar.x;
  float t = aPolar.y;
  float rRs = mix(uRMinRs, uRMaxRs, t * t);
  float rRim = max(uRMaxRs, 1.01);
  float zRim = flammZ(rRim, 1.0);
  float dyRs;
  float lapse;
  if (uStarRadiusRs > 1.0 && rRs < uStarRadiusRs) {
    float R = uStarRadiusRs;
    float zSurf = flammZ(R, 1.0) - zRim;
    float a2 = R * R * R;
    float capR = sqrt(max(a2 - R * R, 0.0));
    float capNow = sqrt(max(a2 - rRs * rRs, 0.0));
    dyRs = zSurf - (capNow - capR);
    float lapseSurf = sqrt(max(1.0 - 1.0 / R, 0.0));
    float lapseC = sqrt(max(1.0 - (rRs * rRs) / a2, 0.0));
    lapse = max(0.0, 1.5 * lapseSurf - 0.5 * lapseC);
  } else {
    float rClamped = max(rRs, 1.0);
    dyRs = flammZ(rClamped, 1.0) - zRim;
    lapse = sqrt(max(1.0 - 1.0 / rClamped, 0.0));
  }
  vec3 worldView = uCenter + vec3(rRs * cos(ang), dyRs, rRs * sin(ang)) * uRsView;
  vData = vec3(ang, rRs, clamp(1.0 - lapse, 0.0, 1.0));
  vFade = 1.0 - smoothstep(0.76, 1.0, t);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldView, 1.0);
}
`;

const flammFragment = /* glsl */ `
${HEADER}
${GLSL_TIME_COLOR}
uniform float uRMaxRs;
uniform float uStarRadiusRs;
in vec3 vData;
in float vFade;

float gridDist(float coord) {
  float f = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), 1e-4);
  return 1.0 - smoothstep(0.0, 1.35, f);
}

void main() {
  float ang = vData.x;
  float rRs = vData.y;
  float slowT = vData.z;
  vec3 baseCol = stColorRamp(slowT);

  // 対数動径リング（中心付近が密で見やすい）＋ 24 本の方位線
  float ringPhase = log(max(rRs, 0.05)) * 5.0;
  float spokePhase = (ang / 6.283185307) * 24.0;
  float gRing = gridDist(ringPhase);
  float gSpoke = gridDist(spokePhase);
  float grid = max(gRing, gSpoke * 0.75);

  vec3 lineCol = baseCol * 1.45;
  float lineMask = grid;
  float fwR = max(fwidth(rRs), 1e-4);

  // 特徴的な臨界円の強調（地平面 / 光子球 / ISCO / 中性子星表面）
  if (uStarRadiusRs <= 1.01) {
    float horizonLine = 1.0 - smoothstep(0.0, 2.2 * fwR + 0.03, abs(rRs - 1.0));
    float iscoLine = 1.0 - smoothstep(0.0, 2.0 * fwR + 0.03, abs(rRs - 3.0));
    lineCol = mix(lineCol, vec3(1.4, 0.25, 0.18), horizonLine);
    lineMask = max(lineMask, horizonLine);
    lineCol = mix(lineCol, vec3(0.35, 1.05, 0.90), iscoLine * 0.85);
    lineMask = max(lineMask, iscoLine * 0.85);
  } else {
    float surfLine = 1.0 - smoothstep(0.0, 2.2 * fwR + 0.03, abs(rRs - uStarRadiusRs));
    lineCol = mix(lineCol, vec3(0.55, 0.95, 1.4), surfLine);
    lineMask = max(lineMask, surfLine);
  }

  if (uStarRadiusRs <= 1.52) {
    float phLine = 1.0 - smoothstep(0.0, 2.0 * fwR + 0.025, abs(rRs - 1.5));
    lineCol = mix(lineCol, vec3(1.35, 1.05, 0.30), phLine * 0.9);
    lineMask = max(lineMask, phLine * 0.9);
  }

  vec3 col = mix(baseCol * 0.28, lineCol, lineMask);
  float alpha = mix(0.16, 0.88, lineMask) * vFade;
  if (alpha < 0.005) discard;
  fragColor = sbOutput(col * alpha, alpha);
}
`;

const wellVertex = /* glsl */ `
uniform vec3 uCenter;
uniform float uExtent;
uniform int uWellCount;
uniform vec4 uWellBodies[${MAX_WELL_BODIES}]; // xyz = center relative to uCenter (view units), w = normalized weight
uniform float uWellEps[${MAX_WELL_BODIES}];
uniform float uPhiRef;
uniform float uPhiRim;
uniform float uStrongField;
uniform float uPhysScale;
out vec3 vInfo; // (gx, gz, colorT)
out float vFade;
out float vDepthNorm;

void main() {
  // PlaneGeometry(2, 2) は xy 平面なので (position.x, 0, position.y) を XZ 平面に使う
  vec2 uv = position.xy;
  vec3 rel = vec3(uv.x * uExtent, 0.0, uv.y * uExtent);
  float phiView = 0.0;
  for (int i = 0; i < ${MAX_WELL_BODIES}; i++) {
    if (i >= uWellCount) break;
    vec4 wb = uWellBodies[i];
    vec3 d = vec3(rel.x - wb.x, wb.y, rel.z - wb.z);
    float eps = uWellEps[i];
    phiView += 0.5 * wb.w / sqrt(dot(d, d) + eps * eps);
  }
  float alpha = 18.0;
  float rawU = (log(1.0 + alpha * (phiView / uPhiRef)) - log(1.0 + alpha * (uPhiRim / uPhiRef))) / log(1.0 + alpha);
  float u = clamp(rawU, 0.0, 1.0);
  float dy = -0.36 * uExtent * u;
  float phiPhys = phiView * uPhysScale;
  float timeRate = sqrt(max(0.0, 1.0 - min(1.0, 2.0 * phiPhys)));
  float colorT = uStrongField > 0.5 ? (1.0 - timeRate) : 0.78 * u;
  float rNorm = length(uv);

  vInfo = vec3(uv.x * 16.0, uv.y * 16.0, colorT);
  vDepthNorm = u;
  vFade = 1.0 - smoothstep(0.72, 0.99, rNorm);
  gl_Position = projectionMatrix * viewMatrix * vec4(uCenter + vec3(rel.x, dy, rel.z), 1.0);
}
`;

const wellFragment = /* glsl */ `
${HEADER}
${GLSL_TIME_COLOR}
in vec3 vInfo;
in float vFade;
in float vDepthNorm;

float gridDist(float coord) {
  float f = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), 1e-4);
  return 1.0 - smoothstep(0.0, 1.35, f);
}

void main() {
  if (vFade < 0.005) discard;
  vec3 baseCol = stColorRamp(vInfo.z);
  float gx = gridDist(vInfo.x);
  float gz = gridDist(vInfo.y);
  float contours = gridDist(vDepthNorm * 8.0) * 0.72;
  float grid = max(max(gx, gz), contours);
  vec3 col = mix(baseCol * 0.25, baseCol * 1.4, grid);
  float alpha = mix(0.14, 0.86, grid) * vFade;
  fragColor = sbOutput(col * alpha, alpha);
}
`;

const collarVertex = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const collarFragment = /* glsl */ `
${HEADER}
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  fragColor = sbOutput(uColor * uAlpha, uAlpha);
}
`;

const rayVertex = /* glsl */ `
in float aArc;
in float aFate; // 0 = escaped, 1 = grazing, 2 = captured
uniform vec3 uRayCenter;
uniform float uRayRsView;
out float vArc;
out float vFate;
void main() {
  vArc = aArc;
  vFate = aFate;
  vec3 worldView = uRayCenter + position * uRayRsView;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldView, 1.0);
}
`;

const rayFragment = /* glsl */ `
${HEADER}
uniform float uTime;
uniform float uAlphaScale;
uniform float uPulseFreq;
in float vArc;
in float vFate;
void main() {
  vec3 col;
  if (vFate > 1.5) {
    // 地平線・中性子星に捕獲される光線（赤橙）
    col = vec3(1.15, 0.36, 0.22);
  } else if (vFate > 0.5) {
    // 光子球すれすれの強屈曲光線（黄金）
    col = vec3(1.35, 1.02, 0.35);
  } else {
    // 曲げられて脱出する光線（白〜シアン）
    col = vec3(0.55, 0.92, 1.25);
  }
  // 光子の進行パルスを控えめに走らせ、向きを直感的に伝える
  float pulse = pow(max(0.0, sin(vArc * uPulseFreq - uTime * 2.6)), 14.0);
  vec3 hdr = col * (1.0 + 1.25 * pulse);
  float alpha = clamp((0.72 + 0.28 * pulse) * uAlphaScale, 0.0, 1.0);
  fragColor = sbOutput(hdr * alpha, alpha);
}
`;

function buildPolarFlammGeometry(): THREE.BufferGeometry {
  const cols = FLAMM_ANGULAR_SEGMENTS + 1;
  const rows = FLAMM_RADIAL_SEGMENTS + 1;
  const polar = new Float32Array(cols * rows * 2);
  const pos = new Float32Array(cols * rows * 3);
  let p = 0;
  for (let ir = 0; ir < rows; ir++) {
    const t = ir / FLAMM_RADIAL_SEGMENTS;
    for (let ia = 0; ia < cols; ia++) {
      const ang = (ia / FLAMM_ANGULAR_SEGMENTS) * Math.PI * 2;
      polar[2 * p] = ang;
      polar[2 * p + 1] = t;
      p++;
    }
  }
  const idx: number[] = [];
  for (let ir = 0; ir < FLAMM_RADIAL_SEGMENTS; ir++) {
    for (let ia = 0; ia < FLAMM_ANGULAR_SEGMENTS; ia++) {
      const a = ir * cols + ia;
      const b = a + 1;
      const c = (ir + 1) * cols + ia;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPolar', new THREE.BufferAttribute(polar, 2));
  g.setIndex(idx);
  return g;
}

function fateCode(fate: LightRayPath['fate']): number {
  if (fate === 'captured') return 2;
  if (fate === 'grazing') return 1;
  return 0;
}

export class SpacetimeOverlay {
  private readonly scene = new THREE.Scene();
  private readonly encodeLdr: number;
  private readonly uBand = { value: 0 };
  private readonly uEncodeLdr: { value: number };

  private readonly occluder: THREE.Mesh;
  private readonly flammMesh: THREE.Mesh;
  private readonly flammU: {
    uBand: { value: number };
    uEncodeLdr: { value: number };
    uCenter: { value: THREE.Vector3 };
    uRsView: { value: number };
    uRMinRs: { value: number };
    uRMaxRs: { value: number };
    uStarRadiusRs: { value: number };
  };

  private readonly collarLines: THREE.LineSegments;
  private readonly collarAttr: THREE.BufferAttribute;
  private readonly collarU: {
    uBand: { value: number };
    uEncodeLdr: { value: number };
    uColor: { value: THREE.Color };
    uAlpha: { value: number };
  };

  private readonly wellMesh: THREE.Mesh;
  private readonly wellU: {
    uBand: { value: number };
    uEncodeLdr: { value: number };
    uCenter: { value: THREE.Vector3 };
    uExtent: { value: number };
    uWellCount: { value: number };
    uWellBodies: { value: THREE.Vector4[] };
    uWellEps: { value: number[] };
    uPhiRef: { value: number };
    uPhiRim: { value: number };
    uStrongField: { value: number };
    uPhysScale: { value: number };
  };

  private readonly rayEqLines: THREE.LineSegments;
  private readonly rayWellLines: THREE.LineSegments;
  private readonly rayEqU: {
    uBand: { value: number };
    uEncodeLdr: { value: number };
    uRayCenter: { value: THREE.Vector3 };
    uRayRsView: { value: number };
    uTime: { value: number };
    uAlphaScale: { value: number };
    uPulseFreq: { value: number };
  };
  private readonly rayWellU: {
    uBand: { value: number };
    uEncodeLdr: { value: number };
    uRayCenter: { value: THREE.Vector3 };
    uRayRsView: { value: number };
    uTime: { value: number };
    uAlphaScale: { value: number };
    uPulseFreq: { value: number };
  };

  private cachedRayKey = '';
  private cachedRayCount = 0;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(encodeLdr: boolean) {
    this.encodeLdr = encodeLdr ? 1 : 0;
    this.uEncodeLdr = { value: this.encodeLdr };

    // 1. 厳密描画時の深度マスク球（天体の奥側のシート・光線だけを隠す）
    const occGeo = new THREE.SphereGeometry(1, 32, 24);
    const occMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, depthTest: true });
    this.geometries.push(occGeo);
    this.materials.push(occMat);
    this.occluder = new THREE.Mesh(occGeo, occMat);
    this.occluder.renderOrder = 0;
    this.occluder.visible = false;
    this.scene.add(this.occluder);

    // 2. フラム放物面メッシュ
    const flammGeo = buildPolarFlammGeometry();
    this.flammU = {
      uBand: this.uBand,
      uEncodeLdr: this.uEncodeLdr,
      uCenter: { value: new THREE.Vector3() },
      uRsView: { value: 1 },
      uRMinRs: { value: 1 },
      uRMaxRs: { value: 25 },
      uStarRadiusRs: { value: 0 },
    };
    const flammMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: flammVertex,
      fragmentShader: flammFragment,
      uniforms: this.flammU,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.geometries.push(flammGeo);
    this.materials.push(flammMat);
    this.flammMesh = new THREE.Mesh(flammGeo, flammMat);
    this.flammMesh.frustumCulled = false;
    this.flammMesh.renderOrder = 1;
    this.flammMesh.visible = false;
    this.scene.add(this.flammMesh);

    // 2b. 天体の赤道とフラム放物面の喉をつなぐ垂直のガイド線＋赤道基準リング
    const collarVertCount = (COLLAR_SPOKES + RING_SEGMENTS) * 2;
    const collarGeo = new THREE.BufferGeometry();
    this.collarAttr = new THREE.BufferAttribute(new Float32Array(collarVertCount * 3), 3);
    collarGeo.setAttribute('position', this.collarAttr);
    this.collarU = {
      uBand: this.uBand,
      uEncodeLdr: this.uEncodeLdr,
      uColor: { value: new THREE.Color(0.35, 0.85, 1.0) },
      uAlpha: { value: 0.42 },
    };
    const collarMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: collarVertex,
      fragmentShader: collarFragment,
      uniforms: this.collarU,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    this.geometries.push(collarGeo);
    this.materials.push(collarMat);
    this.collarLines = new THREE.LineSegments(collarGeo, collarMat);
    this.collarLines.frustumCulled = false;
    this.collarLines.renderOrder = 1;
    this.collarLines.visible = false;
    this.scene.add(this.collarLines);

    // 3. 多体重力井戸メッシュ
    const wellGeo = new THREE.PlaneGeometry(2, 2, WELL_GRID_SEGMENTS, WELL_GRID_SEGMENTS);
    this.wellU = {
      uBand: this.uBand,
      uEncodeLdr: this.uEncodeLdr,
      uCenter: { value: new THREE.Vector3() },
      uExtent: { value: 1 },
      uWellCount: { value: 0 },
      uWellBodies: { value: Array.from({ length: MAX_WELL_BODIES }, () => new THREE.Vector4()) },
      uWellEps: { value: new Array<number>(MAX_WELL_BODIES).fill(0.1) },
      uPhiRef: { value: 1 },
      uPhiRim: { value: 0 },
      uStrongField: { value: 0 },
      uPhysScale: { value: 0 },
    };
    const wellMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: wellVertex,
      fragmentShader: wellFragment,
      uniforms: this.wellU,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.geometries.push(wellGeo);
    this.materials.push(wellMat);
    this.wellMesh = new THREE.Mesh(wellGeo, wellMat);
    this.wellMesh.frustumCulled = false;
    this.wellMesh.renderOrder = 1;
    this.wellMesh.visible = false;
    this.scene.add(this.wellMesh);

    // 4. 3D 光線軌跡（赤道面 y = 0 と、フラム放物面への射影）
    const rayCenter = { value: new THREE.Vector3() };
    const rayRsView = { value: 1 };
    const makeRayLines = (alphaScale: number) => {
      const geo = new THREE.BufferGeometry();
      const uniforms = {
        uBand: this.uBand,
        uEncodeLdr: this.uEncodeLdr,
        uRayCenter: rayCenter,
        uRayRsView: rayRsView,
        uTime: { value: 0 },
        uAlphaScale: { value: alphaScale },
        uPulseFreq: { value: 0.7 },
      };
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: rayVertex,
        fragmentShader: rayFragment,
        uniforms,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      this.geometries.push(geo);
      this.materials.push(mat);
      const lines = new THREE.LineSegments(geo, mat);
      lines.frustumCulled = false;
      lines.renderOrder = 2;
      lines.visible = false;
      this.scene.add(lines);
      return { lines, uniforms };
    };
    const eq = makeRayLines(0.95);
    this.rayEqLines = eq.lines;
    this.rayEqU = eq.uniforms;
    const well = makeRayLines(0.32);
    this.rayWellLines = well.lines;
    this.rayWellU = well.uniforms;
  }

  /** フレームごとの頂点・uniform を更新する */
  update(input: SpacetimeOverlayInput): void {
    const s = Math.max(input.scale, 1e-30);
    this.uBand.value = input.band;

    if (input.occlude && input.occlude.radius > 0) {
      this.occluder.visible = true;
      this.occluder.position.set(
        (input.occlude.pos[0] - input.camPos[0]) / s,
        (input.occlude.pos[1] - input.camPos[1]) / s,
        (input.occlude.pos[2] - input.camPos[2]) / s,
      );
      this.occluder.scale.setScalar((input.occlude.radius * 0.96) / s);
    } else {
      this.occluder.visible = false;
    }

    if (input.mode === 'exact_flamm' && input.exactBody && input.exactBody.rs > 0) {
      this.wellMesh.visible = false;
      this.flammMesh.visible = true;
      this.collarLines.visible = true;
      const eb = input.exactBody;
      const cx = (eb.pos[0] - input.camPos[0]) / s;
      const cy = (eb.pos[1] - input.camPos[1]) / s;
      const cz = (eb.pos[2] - input.camPos[2]) / s;
      const rsView = eb.rs / s;
      const rMinRs = eb.starRadiusRs > 1 ? 0.02 : 1.002;
      const rMaxRs = Math.max(12, Math.round(Math.max(eb.rMaxRs, eb.starRadiusRs * 4) / 2) * 2);
      this.flammU.uCenter.value.set(cx, cy, cz);
      this.flammU.uRsView.value = rsView;
      this.flammU.uRMinRs.value = rMinRs;
      this.flammU.uRMaxRs.value = rMaxRs;
      this.flammU.uStarRadiusRs.value = eb.starRadiusRs;
      this.updateCollar(cx, cy, cz, eb.rs, eb.starRadiusRs, rMaxRs, s);
      this.updateLightRays(input.showRays ? { ...eb, rMaxRs } : null, cx, cy, cz, s, input.visualTime);
      return;
    }

    // 多体重力井戸モード
    this.flammMesh.visible = false;
    this.collarLines.visible = false;
    this.wellMesh.visible = input.wellBodies.length > 0 && input.wellRadius > 0;
    if (this.wellMesh.visible) {
      const extent = input.wellRadius / s;
      const cx = (input.center[0] - input.camPos[0]) / s;
      const cy = (input.center[1] - input.camPos[1]) / s;
      const cz = (input.center[2] - input.camPos[2]) / s;
      this.wellU.uCenter.value.set(cx, cy, cz);
      this.wellU.uExtent.value = extent;

      // シート中心基準での正規化ポテンシャルを float64 で準備（視界外の巨大天体や微小浮動小数点のアンダーフローを防止）
      const localBodies: MultiWellBody[] = input.wellBodies.map((b) => ({
        x: b.x - input.center[0],
        y: b.y - input.center[1],
        z: b.z - input.center[2],
        rs: b.rs,
        radius: b.radius,
      }));
      const field = prepareMultiWellField(localBodies, input.wellRadius, MAX_WELL_BODIES);
      this.wellMesh.visible = field.bodies.length > 0 && input.wellRadius > 0;
      if (this.wellMesh.visible) {
        this.wellU.uWellCount.value = field.bodies.length;
        this.wellU.uPhiRef.value = field.phiRef * s;
        this.wellU.uPhiRim.value = field.phiRim * s;
        this.wellU.uStrongField.value = field.strongField ? 1 : 0;
        this.wellU.uPhysScale.value = field.strongField ? field.rsMax / s : 0;
        for (let i = 0; i < field.bodies.length; i++) {
          const b = field.bodies[i]!;
          this.wellU.uWellBodies.value[i]!.set(b.x / s, b.y / s, b.z / s, b.weight);
          this.wellU.uWellEps.value[i] = b.eps / s;
        }
      }
    }

    if (input.showRays && input.exactBody && input.exactBody.rs > 0) {
      const eb = input.exactBody;
      this.updateLightRays(
        eb,
        (eb.pos[0] - input.camPos[0]) / s,
        (eb.pos[1] - input.camPos[1]) / s,
        (eb.pos[2] - input.camPos[2]) / s,
        s,
        input.visualTime,
      );
    } else {
      this.rayEqLines.visible = false;
      this.rayWellLines.visible = false;
    }
  }

  private updateCollar(
    cx: number,
    cy: number,
    cz: number,
    rs: number,
    starRadiusRs: number,
    rMaxRs: number,
    scale: number,
  ): void {
    const arr = this.collarAttr.array as Float32Array;
    const anchorRs = starRadiusRs > 1 ? starRadiusRs : 1.005;
    const rAnchor = anchorRs * rs;
    const rAnchorView = rAnchor / scale;
    const dyView = flammDepression(rAnchor, rs, rMaxRs * rs, starRadiusRs) / scale;
    let ptr = 0;
    for (let i = 0; i < COLLAR_SPOKES; i++) {
      const a = (i / COLLAR_SPOKES) * Math.PI * 2;
      const x = cx + rAnchorView * Math.cos(a);
      const z = cz + rAnchorView * Math.sin(a);
      arr[ptr++] = x;
      arr[ptr++] = cy;
      arr[ptr++] = z;
      arr[ptr++] = x;
      arr[ptr++] = cy + dyView;
      arr[ptr++] = z;
    }
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const a0 = (i / RING_SEGMENTS) * Math.PI * 2;
      const a1 = ((i + 1) / RING_SEGMENTS) * Math.PI * 2;
      arr[ptr++] = cx + rAnchorView * Math.cos(a0);
      arr[ptr++] = cy;
      arr[ptr++] = cz + rAnchorView * Math.sin(a0);
      arr[ptr++] = cx + rAnchorView * Math.cos(a1);
      arr[ptr++] = cy;
      arr[ptr++] = cz + rAnchorView * Math.sin(a1);
    }
    this.collarAttr.needsUpdate = true;
    if (starRadiusRs > 1) {
      this.collarU.uColor.value.setRGB(0.45, 0.90, 1.25);
    } else {
      this.collarU.uColor.value.setRGB(1.15, 0.42, 0.22);
    }
  }

  private updateLightRays(
    eb: NonNullable<SpacetimeOverlayInput['exactBody']> | null,
    cx: number,
    cy: number,
    cz: number,
    scale: number,
    visualTime: number,
  ): void {
    if (!eb) {
      this.rayEqLines.visible = false;
      this.rayWellLines.visible = false;
      return;
    }
    const rMaxCache = Math.max(12, Math.round(eb.rMaxRs / 2) * 2);
    const key = `${eb.starRadiusRs.toFixed(4)}|${rMaxCache}`;
    if (key !== this.cachedRayKey) {
      this.cachedRayKey = key;
      const rays = computeLightRayBundle({
        starRadiusRs: eb.starRadiusRs,
        rMaxRs: rMaxCache,
      });
      let totalSegs = 0;
      for (const ray of rays) totalSegs += Math.max(0, ray.count - 1);
      this.cachedRayCount = totalSegs;
      if (totalSegs > 0) {
        const eqPos = new Float32Array(totalSegs * 6);
        const wellPos = new Float32Array(totalSegs * 6);
        const arc = new Float32Array(totalSegs * 2);
        const fate = new Float32Array(totalSegs * 2);
        let vp = 0;
        let ap = 0;
        for (const ray of rays) {
          const fCode = fateCode(ray.fate);
          for (let i = 0; i < ray.count - 1; i++) {
            const x0 = ray.points[3 * i]!;
            const z0 = ray.points[3 * i + 1]!;
            const a0 = ray.points[3 * i + 2]!;
            const x1 = ray.points[3 * (i + 1)]!;
            const z1 = ray.points[3 * (i + 1) + 1]!;
            const a1 = ray.points[3 * (i + 1) + 2]!;
            const dy0 = flammDepression(Math.hypot(x0, z0), 1, rMaxCache, eb.starRadiusRs);
            const dy1 = flammDepression(Math.hypot(x1, z1), 1, rMaxCache, eb.starRadiusRs);

            eqPos[vp] = x0;
            eqPos[vp + 1] = 0;
            eqPos[vp + 2] = z0;
            eqPos[vp + 3] = x1;
            eqPos[vp + 4] = 0;
            eqPos[vp + 5] = z1;

            wellPos[vp] = x0;
            wellPos[vp + 1] = dy0;
            wellPos[vp + 2] = z0;
            wellPos[vp + 3] = x1;
            wellPos[vp + 4] = dy1;
            wellPos[vp + 5] = z1;
            vp += 6;

            arc[ap] = a0;
            arc[ap + 1] = a1;
            fate[ap] = fCode;
            fate[ap + 1] = fCode;
            ap += 2;
          }
        }
        const eqGeo = this.rayEqLines.geometry;
        eqGeo.setAttribute('position', new THREE.BufferAttribute(eqPos, 3));
        eqGeo.setAttribute('aArc', new THREE.BufferAttribute(arc, 1));
        eqGeo.setAttribute('aFate', new THREE.BufferAttribute(fate, 1));
        const wellGeo = this.rayWellLines.geometry;
        wellGeo.setAttribute('position', new THREE.BufferAttribute(wellPos, 3));
        wellGeo.setAttribute('aArc', new THREE.BufferAttribute(arc, 1));
        wellGeo.setAttribute('aFate', new THREE.BufferAttribute(fate, 1));
      }
    }
    if (this.cachedRayCount === 0) {
      this.rayEqLines.visible = false;
      this.rayWellLines.visible = false;
      return;
    }
    this.rayEqLines.visible = true;
    this.rayWellLines.visible = this.flammMesh.visible;
    const rsView = eb.rs / scale;
    const pulseFreq = 2.6 / Math.max(rMaxCache * 0.18, 1.2);
    this.rayEqU.uRayCenter.value.set(cx, cy, cz);
    this.rayEqU.uRayRsView.value = rsView;
    this.rayEqU.uTime.value = visualTime;
    this.rayEqU.uPulseFreq.value = pulseFreq;
    this.rayWellU.uTime.value = visualTime;
    this.rayWellU.uPulseFreq.value = pulseFreq;
  }

  /** 既存の HDR sceneTarget 上に時空の歪みシートを重ね描きする */
  renderOverlay(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    target: THREE.WebGLRenderTarget,
    opts: {
      clearDepth: boolean;
      w: number;
      h: number;
      jitterX: number;
      jitterY: number;
      scissor?: { y: number; height: number };
    },
  ): void {
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = target.scissorTest;
    const prevScissor = target.scissor.clone();

    camera.setViewOffset(opts.w, opts.h, (opts.jitterX * opts.w) / 2, (opts.jitterY * opts.h) / 2, opts.w, opts.h);
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    if (opts.scissor) {
      target.scissor.set(0, opts.scissor.y, opts.w, opts.scissor.height);
      target.scissorTest = true;
    } else {
      target.scissorTest = false;
    }
    if (opts.clearDepth) {
      renderer.clearDepth();
    }
    renderer.render(this.scene, camera);

    camera.clearViewOffset();
    renderer.autoClear = prevAutoClear;
    target.scissor.copy(prevScissor);
    target.scissorTest = prevScissorTest;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
