import { describe, expect, it } from 'vitest';
import { clampSpec, planetRingParams, type BodySpec } from '../src/world/bodies';
import { parseScene } from '../src/world/scene';
import { decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { solarSystemScene } from '../src/world/solarSystem';
import { RING_TAU } from '../src/render/compact/compactShaders';
import { JUPITER_RINGS, NEPTUNE_RINGS, URANUS_RINGS, packRingShaderParams, ringDefaults, ringExtent, ringParticles, ringTauFiltered } from '../src/physics/ringSystems';

describe('環の種類の表（ADR 0095）', () => {
  it('木星の主環は 1.71〜1.80 R_J で τ ≈ 5.9×10⁻⁶、ゴサマー環は 3.16 R_J まで', () => {
    expect(ringTauFiltered(JUPITER_RINGS, 1.75, 1e-5)).toBeCloseTo(5.9e-6, 8);
    expect(ringTauFiltered(JUPITER_RINGS, 1.6, 1e-5)).toBeCloseTo(1e-6, 9);
    expect(ringExtent(2).outer).toBeCloseTo(226000 / 71492, 6);
    expect(ringTauFiltered(JUPITER_RINGS, 3.3, 1e-5)).toBe(0);
  });

  it('天王星の ε 環（51,149 km、幅 58 km）は中心で τ = 1.5、環のあいだは 0', () => {
    expect(ringTauFiltered(URANUS_RINGS, 51149 / 25559, 1e-7)).toBeCloseTo(1.5, 4);
    expect(ringTauFiltered(URANUS_RINGS, 49000 / 25559, 1e-7)).toBe(0);
  });

  it('画素より細い環も光の量（等価幅）を保つ：広い画素では 幅/画素 × (1 − e^(−τ)) の不透明度', () => {
    const r = 51149 / 25559;
    const w = 58 / 25559;
    const dr = 20 * w; // 隣の λ 環（1,126 km 内側）にかからない幅
    const o = 1 - Math.exp(-ringTauFiltered(URANUS_RINGS, r, dr));
    expect(o).toBeCloseTo((w / dr) * (1 - Math.exp(-1.5)), 6);
  });

  it('海王星のアダムズ環は 62,932 km で τ = 0.011', () => {
    expect(ringTauFiltered(NEPTUNE_RINGS, 62932 / 24764, 1e-7)).toBeCloseTo(0.011, 5);
    expect(ringExtent(4).outer).toBeCloseTo((62932 + 17.5) / 24764, 6);
  });

  it('既定値：土星型は今までの値、ほかは実際の広がりで氷なし', () => {
    expect(ringDefaults(1)).toEqual({ inner: 1.235, outer: 2.27, opacity: 1, ice: 1 });
    expect(ringDefaults(3).inner).toBeCloseTo(37850 / 25559, 3);
    expect(ringDefaults(3).outer).toBeCloseTo(103000 / 25559, 3);
    expect(ringDefaults(2).ice).toBe(0);
  });

  it('木星型は塵が多く前方散乱、天王星型の細い環は暗い大きな粒', () => {
    expect(ringParticles(2).dustThick).toBeGreaterThan(0.5);
    expect(ringParticles(3).bigAlbedo).toBeLessThan(0.1);
    expect(ringParticles(1).bigAlbedo).toBe(0.55);
  });

  it('シェーダーへ渡す 4 つ目の値に氷の割合と種類を詰め、戻せる', () => {
    for (const kind of [1, 2, 3, 4]) {
      for (const ice of [0, 0.3, 1]) {
        const w = packRingShaderParams(kind, 1.2, 2, 1, ice)[3];
        const k = Math.floor(w * 0.5);
        expect(k).toBe(kind - 1);
        expect(w - 2 * k).toBeCloseTo(ice, 9);
      }
    }
  });
});

describe('環の種類のデータ（ADR 0095）', () => {
  const planet = (extra: Record<string, number>) =>
    clampSpec({ id: 1, name: 'P', class: 'planet', mass: 1e-3, radius: 7e7, flattening: 0, rotationHours: 10, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90, ...extra } as unknown as BodySpec);

  it('ring は 0〜4 の種類（前の版の 0/1 はなし/土星型）、既定値と同じ環の値は持たない', () => {
    const p = planet({ ring: 3, ringInner: ringDefaults(3).inner, ringOuter: ringDefaults(3).outer, ringIce: 0 }) as Extract<BodySpec, { class: 'planet' }>;
    expect(p.ring).toBe(3);
    expect(p.ringInner).toBeUndefined();
    expect(p.ringOuter).toBeUndefined();
    expect(p.ringIce).toBeUndefined();
    expect((planet({ ring: 9 }) as Extract<BodySpec, { class: 'planet' }>).ring).toBe(4);
    expect((planet({ ring: 0.7 }) as Extract<BodySpec, { class: 'planet' }>).ring).toBe(1);
  });

  it('シェーダーへ渡す値は種類の既定値で埋め、種類を詰める', () => {
    const rp = planetRingParams(planet({ ring: 2 }));
    expect(rp[0]).toBeCloseTo(ringDefaults(2).inner, 6);
    expect(rp[1]).toBeCloseTo(ringDefaults(2).outer, 6);
    expect(Math.floor(rp[3] * 0.5)).toBe(1);
    expect(planetRingParams(planet({ ring: 1 }))).toEqual([1.235, 2.27, 1, 1]);
  });

  it('場面のコードで種類と既定値が往復する', () => {
    const doc = parseScene({ format: 'astrosandbox-scene', version: 1, gravity: { onePN: false }, bodies: [{ ...planet({ ring: 4 }), position: [1, 0, 0], velocity: [0, 0, 0] }] });
    const back = decodeSceneCode(encodeSceneCode(doc))!;
    const p = back.bodies[0].spec as Extract<BodySpec, { class: 'planet' }>;
    expect(p.ring).toBe(4);
    expect(p.ringInner).toBeUndefined();
  });

  it('太陽系の場面：木星は木星型、天王星は天王星型、海王星は海王星型、土星は土星型', () => {
    const sc = solarSystemScene(new Date('2026-01-01T00:00:00Z')) as { bodies: { name: string; ring: number }[] };
    const ring = (n: string) => sc.bodies.find((b) => b.name === n)!.ring;
    expect([ring('Jupiter'), ring('Saturn'), ring('Uranus'), ring('Neptune'), ring('Earth')]).toEqual([2, 1, 3, 4, 0]);
  });

  it('GLSL：環の帯の表とすべての種類の分岐がある', () => {
    expect(RING_TAU).toContain('const vec3 RING_BANDS[22]');
    expect(RING_TAU).toContain('ringTauBands(kind');
    expect(RING_TAU).toContain('float ringAlbedoPhase(float tau, float cosTh, vec4 rp)');
  });
});
