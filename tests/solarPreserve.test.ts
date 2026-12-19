import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { clampSpec } from '../src/world/bodies';
import { parseScene } from '../src/world/scene';
import { mergeCustomEditsIntoSolarDoc, type SolarCustomEdits } from '../src/world/solarPreserve';
import { solarSystemScene } from '../src/world/solarSystem';
import { AU, EARTH_MASS, EARTH_RADIUS, KM } from '../src/world/units';

describe('太陽系の日時再構築での配置編集保持（solarPreserve）', () => {
  it('移動した惑星・rail 天体・追加天体・置換天体・削除天体が日時変更後も保持される', () => {
    const t1 = new Date('2026-06-15T12:00:00Z');
    const doc1 = parseScene(solarSystemScene(t1));
    const t2 = new Date('2026-09-20T00:00:00Z');
    const doc2 = parseScene(solarSystemScene(t2));

    const sun1 = doc1.bodies.find((b) => b.spec.name === 'Sun')!;
    const earth1 = doc1.bodies.find((b) => b.spec.name === 'Earth')!;
    const earth2 = doc2.bodies.find((b) => b.spec.name === 'Earth')!;
    const mars1 = doc1.bodies.find((b) => b.spec.name === 'Mars')!;
    const titan1 = doc1.bodies.find((b) => b.spec.name === 'Titan')!;
    const moon1 = doc1.bodies.find((b) => b.spec.name === 'Moon')!;

    // Mars と Titan を地球のすぐ近く（< 0.25 au）へドラッグした想定
    const marsOffset: [number, number, number] = [0.5, 0.1, -0.3];
    const titanOffset: [number, number, number] = [-0.4, 0.0, 0.6];
    const bhAddedPos: [number, number, number] = [earth1.position[0] + 0.8, earth1.position[1], earth1.position[2]];

    const edits: SolarCustomEdits = {
      anchor: {
        name: 'Earth',
        position: [...earth1.position],
        velocity: [...earth1.velocity],
        wasMoved: false,
      },
      sun: {
        position: [...sun1.position],
        velocity: [...sun1.velocity],
      },
      removedNames: new Set(['Venus']),
      bodies: [
        {
          id: mars1.spec.id,
          spec: { ...mars1.spec },
          position: [earth1.position[0] + marsOffset[0], earth1.position[1] + marsOffset[1], earth1.position[2] + marsOffset[2]],
          velocity: [...mars1.velocity],
          kind: 'moved',
        },
        {
          id: titan1.spec.id,
          spec: { ...titan1.spec },
          position: [earth1.position[0] + titanOffset[0], earth1.position[1] + titanOffset[1], earth1.position[2] + titanOffset[2]],
          velocity: [...titan1.velocity],
          kind: 'moved',
        },
        {
          id: moon1.spec.id,
          spec: clampSpec({ class: 'neutron_star', id: moon1.spec.id, name: '', mass: 1.5, radiusKm: 12, spinHz: 1, magneticTiltDeg: 45 }),
          position: [earth1.position[0] + 0.3, earth1.position[1], earth1.position[2]],
          velocity: [...moon1.velocity],
          kind: 'replaced',
          originalName: 'Moon',
        },
        {
          id: 9999,
          spec: clampSpec({ class: 'black_hole', id: 9999, name: 'Nearby BH', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }),
          position: bhAddedPos,
          velocity: [...earth1.velocity],
          kind: 'added',
        },
      ],
    };

    const { doc: merged, idMap } = mergeCustomEditsIntoSolarDoc(doc2, edits);

    // Venus は削除されたまま
    expect(merged.bodies.some((b) => b.spec.name === 'Venus')).toBe(false);

    // 地球の新しい公転位置に対して Mars / Titan の相対位置が保たれる
    const mars2 = merged.bodies.find((b) => b.spec.name === 'Mars')!;
    expect(mars2.position[0] - earth2.position[0]).toBeCloseTo(marsOffset[0], 9);
    expect(mars2.position[1] - earth2.position[1]).toBeCloseTo(marsOffset[1], 9);
    expect(mars2.position[2] - earth2.position[2]).toBeCloseTo(marsOffset[2], 9);

    const titan2 = merged.bodies.find((b) => b.spec.name === 'Titan')!;
    expect(titan2.position[0] - earth2.position[0]).toBeCloseTo(titanOffset[0], 9);
    // Titan は移動後に rails から外れている（日時で天体暦に引き戻されない）
    expect((merged.rails ?? []).some((r) => r.id === titan2.spec.id)).toBe(false);

    // Moon → Neutron Star 置換が保たれ、rails からも外れている
    const replacedId = idMap.get(moon1.spec.id)!;
    const replaced = merged.bodies.find((b) => b.spec.id === replacedId)!;
    expect(replaced.spec.class).toBe('neutron_star');
    expect((merged.rails ?? []).some((r) => r.id === replacedId)).toBe(false);

    // 追加した BH も重複しない ID で地球の近くに残る
    const addedId = idMap.get(9999)!;
    const added = merged.bodies.find((b) => b.spec.id === addedId)!;
    expect(added.spec.class).toBe('black_hole');
    expect(added.position[0] - earth2.position[0]).toBeCloseTo(0.8, 9);
  });

  it('World.shiftPlanetSpins は位置・速度を一切変えずに惑星の自転位相だけを進める', () => {
    const w = new World();
    const doc = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      gravity: { onePN: true },
      bodies: [
        {
          id: 1,
          name: 'Earth',
          class: 'planet',
          mass: EARTH_MASS,
          radius: EARTH_RADIUS,
          flattening: 0,
          rotationHours: 24,
          ring: 0,
          obliquityDeg: 23.44,
          poleLonDeg: 90,
          spinPhaseDeg: 10,
          position: [AU, 0, 0],
          velocity: [0, 0, 0.1],
        },
        {
          id: 2,
          name: 'Jupiter',
          class: 'planet',
          mass: 317.8 * EARTH_MASS,
          radius: 71492 * KM,
          flattening: 0,
          rotationHours: 10,
          ring: 0,
          obliquityDeg: 3,
          poleLonDeg: 90,
          spinPhaseDeg: 350,
          position: [1.05 * AU, 2, -1],
          velocity: [0.02, 0, -0.05],
        },
      ],
    });
    w.load(doc);
    // +1 時間進める → 24 時間周期の地球は +15°（10° → 25°）、位置と速度は不変
    w.shiftPlanetSpins(3600);
    const e = w.body(1)!;
    const j = w.body(2)!;
    expect(e.spec.class === 'planet' ? e.spec.spinPhaseDeg : -1).toBeCloseTo(25, 9);
    expect(j.spec.class === 'planet' ? j.spec.spinPhaseDeg : -1).toBeCloseTo(26, 9);
    expect(w.position(1)).toEqual([AU, 0, 0]);
    expect(w.velocity(1)).toEqual([0, 0, 0.1]);
    expect(w.position(2)).toEqual([1.05 * AU, 2, -1]);
  });
});
