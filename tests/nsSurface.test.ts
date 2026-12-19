import { describe, expect, it } from 'vitest';
import {
  compactness,
  surfaceApparentHorizonElevationRad,
  surfaceEscapeConeHalfAngleRad,
  surfaceProperGravityG,
  surfaceSkyFraction,
} from '../src/physics/neutronStar';
import { nsStandingBodyId, standKind } from '../src/ui/SandboxControls';
import type { SandboxBodyRow } from '../src/ui/sandboxState';
import { BODY_RANGES, clampSpec, neutronStarMinRadiusKm } from '../src/world/bodies';
import {
  clampObserverRadius,
  nsSurfaceLookBasis,
  parseObserver,
} from '../src/world/observer';
import { decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { KM, schwarzschildRadius } from '../src/world/units';

const deg = (r: number) => (r * 180) / Math.PI;
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('中性子星表面の脱出円錐・見かけの地平線（MTW §25.6, Nemiroff 1993）', () => {
  it('脱出円錐の半頂角 α_crit：r ≥ 1.5 R_s は 90°、光子球の内側では r → 1⁺ で単調減少', () => {
    expect(deg(surfaceEscapeConeHalfAngleRad(3))).toBeCloseTo(90, 9);
    expect(deg(surfaceEscapeConeHalfAngleRad(1.5))).toBeCloseTo(90, 9);
    const a125 = surfaceEscapeConeHalfAngleRad(1.25);
    const expected125 = Math.asin((1.5 * Math.sqrt(3) * Math.sqrt(1 - 1 / 1.25)) / 1.25);
    expect(a125).toBeCloseTo(expected125, 12);
    expect(deg(a125)).toBeCloseTo(68.36, 1);
    const a110 = surfaceEscapeConeHalfAngleRad(1.1);
    expect(deg(a110)).toBeCloseTo(45.4, 1);
    expect(a110).toBeLessThan(a125);
    expect(Number.isNaN(surfaceEscapeConeHalfAngleRad(1.0))).toBe(true);
  });

  it('見かけの地平線の仰角 θ_h と空の割合：R < 1.5 R_s で地平線が水平より上にせり上がる（すり鉢状）', () => {
    // R = 1.5 R_s 付近はちょうど水平（θ_h ≈ 0°, 空 ≈ 50%）
    expect(Math.abs(deg(surfaceApparentHorizonElevationRad(1.5, 1.5001)))).toBeLessThan(0.5);
    expect(surfaceSkyFraction(1.5, 1.5001)).toBeCloseTo(0.5, 2);

    // R = 1.25 R_s：すり鉢状（θ_h ≈ +21.5°, 空 < 35%）
    const th125 = deg(surfaceApparentHorizonElevationRad(1.25, 1.251));
    expect(th125).toBeGreaterThan(20);
    expect(th125).toBeLessThan(23);
    expect(surfaceSkyFraction(1.25, 1.251)).toBeLessThan(0.35);

    // R = 1.10 R_s：さらに頭上の狭い円へ（θ_h ≈ +44.5°, 空 ≈ 15%）
    const th110 = deg(surfaceApparentHorizonElevationRad(1.1, 1.101));
    expect(th110).toBeGreaterThan(43);
    expect(th110).toBeLessThan(46);
    expect(surfaceSkyFraction(1.1, 1.101)).toBeCloseTo(0.15, 1);

    // 通常の中性子星 R = 2.9 R_s：水平よりわずかに下に丸く沈み、空は 50% より少し広い
    const th29 = surfaceApparentHorizonElevationRad(2.9, 2.9 * 1.001);
    expect(th29).toBeLessThan(0);
    expect(surfaceSkyFraction(2.9, 2.9 * 1.001)).toBeGreaterThan(0.5);
  });

  it('弱重力極限 R = 1000 R_s, r = 1001 R_s では平坦空間の地平線の俯角 −arccos(R/r) に一致する', () => {
    const th = surfaceApparentHorizonElevationRad(1000, 1001);
    expect(th).toBeCloseTo(-Math.acos(1000 / 1001), 3);
  });

  it('表面固有重力 g_proper（1.4 M☉, 12 km）：≈ 1.6 × 10¹¹ g', () => {
    const g = surfaceProperGravityG(1.4, 12);
    const u = compactness(1.4, 12);
    const expected = (1.32712440018e20 * 1.4) / (12000 ** 2 * Math.sqrt(1 - u)) / 9.80665;
    expect(g).toBeCloseTo(expected, 6);
    expect(g).toBeGreaterThan(1.5e11);
    expect(g).toBeLessThan(1.7e11);
  });
});

describe('中性子星の半径下限と表面観測者（clampSpec, observer）', () => {
  it('BODY_RANGES.neutron_star.radiusKm は最小 3.1 km、質量に応じた最小値で常に R > 1.03 R_s', () => {
    expect(BODY_RANGES.neutron_star.radiusKm.min).toBe(3.1);
    for (const m of [1.0, 1.4, 1.8, 2.2]) {
      const minKm = neutronStarMinRadiusKm(m);
      const rsKm = schwarzschildRadius(m) / KM;
      expect(minKm).toBeGreaterThanOrEqual(1.03 * rsKm - 1e-9);
      const clamped = clampSpec({ class: 'neutron_star', id: 1, name: '', mass: m, radiusKm: 1.0, spinHz: 0, magneticTiltDeg: 80 });
      if (clamped.class === 'neutron_star') expect(clamped.radiusKm).toBe(minKm);
    }
  });

  it('hover + surface: true は parseObserver と sceneCode 往復を通り、clampObserverRadius が星半径に追随する', () => {
    const obs = parseObserver(
      { mode: 'hover', body: 1, radiusRs: 2.0, yawDeg: 15, elevationDeg: 35, surface: true },
      new Set([1]),
    )!;
    expect(obs).toMatchObject({ mode: 'hover', body: 1, surface: true });
    expect(clampObserverRadius(obs, 'neutron_star', 0, 1.25)).toBeCloseTo(1.25 * 1.001, 12);

    const encoded = encodeSceneCode({
      format: 'astrosandbox-scene',
      version: 1,
      gravity: { onePN: true },
      bodies: [{ spec: { class: 'neutron_star', id: 1, name: 'NS', mass: 1.8, radiusKm: 10.5, spinHz: 1, magneticTiltDeg: 60 }, position: [0, 0, 0], velocity: [0, 0, 0] }],
      observer: obs,
    });
    const decoded = decodeSceneCode(encoded)!;
    expect(decoded.observer).toMatchObject({ mode: 'hover', body: 1, surface: true });
  });

  it('nsSurfaceLookBasis は正規直交基底で、pitch = 0 が水平面・pitch → +π/2 が天頂を向く', () => {
    for (const dir of [
      [0, 0, 1],
      [0.6, 0.5, -0.6244998],
      [0, 1, 0],
    ] as const) {
      const len = Math.hypot(dir[0], dir[1], dir[2]);
      const up: [number, number, number] = [dir[0] / len, dir[1] / len, dir[2] / len];
      const h = nsSurfaceLookBasis(up, 0.4, 0);
      expect(dot(h.fwd, h.right)).toBeCloseTo(0, 12);
      expect(dot(h.fwd, h.up)).toBeCloseTo(0, 12);
      expect(dot(h.right, h.up)).toBeCloseTo(0, 12);
      expect(dot(h.fwd, up)).toBeCloseTo(0, 12);

      const z = nsSurfaceLookBasis(up, 0.4, Math.PI / 2 - 1e-4);
      expect(dot(z.fwd, up)).toBeGreaterThan(0.9999);
    }
  });

  it('UI ヘルパー standKind / nsStandingBodyId が中性子星の地上・宇宙切り替えを正しく判定する', () => {
    const row: SandboxBodyRow = {
      id: 7,
      spec: { class: 'neutron_star', id: 7, name: 'Pulsar', mass: 1.8, radiusKm: 10.5, spinHz: 1, magneticTiltDeg: 60 },
      mass: 1.8,
      radius: 10.5 * KM,
      teffK: 1e6,
      luminosity: null,
      phase: '',
      speedKmS: 0,
      refId: null,
      refDist: null,
      tauS: 0,
      rateMinus1: -0.3,
      parentId: null,
      hidden: false,
      shader: '',
      shaderStand: '',
          shaderLayers: [],
          shaderStandLayers: [],
    };
    expect(standKind(row)).toBe('neutron_star');
    expect(nsStandingBodyId({ observerMode: 'hover', observerSurface: true, observerBody: 7 }, [row])).toBe(7);
    expect(nsStandingBodyId({ observerMode: 'hover', observerSurface: false, observerBody: 7 }, [row])).toBe(-1);
    expect(nsStandingBodyId({ observerMode: 'orbit', observerSurface: true, observerBody: 7 }, [row])).toBe(-1);
  });
});
