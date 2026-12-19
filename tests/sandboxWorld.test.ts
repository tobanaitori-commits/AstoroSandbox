/**
 * ADR 0016（Phase 6 / 6B）：ワールドモデル・シーン JSON・重力計算。実装：src/world/。
 * 単位系：太陽単位（質量 M☉、長さ R☉、時間 t₀ = √(R☉³/GM☉)、G = 1、c ≈ 686.4）。座標系：慣性系のデカルト座標（y が上）。
 */
import { describe, expect, it } from 'vitest';
import { stellarStateAt, trackByMass } from '../src/physics/stellarEvolution';
import { BODY_RANGES, deriveBody, whiteDwarfRadiusSolar } from '../src/world/bodies';
import { parseScene, serializeScene, type SceneDoc } from '../src/world/scene';
import { AU, C, KM, T0_SECONDS, YEAR, schwarzschildRadius } from '../src/world/units';
import { SANDBOX_PRESET_IDS, sandboxPresetScene } from '../src/experiments/sandbox/params';
import { World } from '../src/world/world';

const Y_UP: [number, number, number] = [0, 1, 0];

describe('単位系（太陽単位、G = 1）', () => {
  it('t₀・c・au・km', () => {
    expect(T0_SECONDS).toBeGreaterThan(1592.5);
    expect(T0_SECONDS).toBeLessThan(1593.2);
    expect(Math.abs(C - 686.4)).toBeLessThan(0.2);
    expect(AU).toBeCloseTo(215.032, 2);
    expect(KM).toBeCloseTo(1 / 6.957e5, 12);
  });

  it('1 M☉ のシュワルツシルト半径は約 2.953 km', () => {
    expect(schwarzschildRadius(1) / KM).toBeCloseTo(2.953, 2);
  });
});

describe('天体の導出量', () => {
  it('白色矮星の半径（Nauenberg 1972）：0.6 M☉ で約 0.0124 R☉、チャンドラセカール質量に近づくと小さくなる', () => {
    expect(whiteDwarfRadiusSolar(0.6)).toBeCloseTo(0.01245, 4);
    expect(whiteDwarfRadiusSolar(1.38)).toBeLessThan(0.004);
    expect(whiteDwarfRadiusSolar(1.0)).toBeLessThan(whiteDwarfRadiusSolar(0.6));
  });

  it('恒星は MIST のトラックの値をそのまま使う', () => {
    const age = 4.6e9;
    const d = deriveBody({ class: 'star', id: 1, name: '', initialMass: 1, ageYr: age });
    const s = stellarStateAt(trackByMass(1)!, age);
    expect(d.radius).toBeCloseTo(s.radiusSolar, 12);
    expect(d.mass).toBeCloseTo(s.massSolar, 12);
    expect(d.teffK).toBeCloseTo(s.teffK, 9);
  });

  it('BH の半径は地平面、中性子星は km から換算、時計は半径 0・質量 0', () => {
    expect(deriveBody({ class: 'black_hole', id: 1, name: '', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }).radius).toBeCloseTo(schwarzschildRadius(10), 15);
    expect(deriveBody({ class: 'neutron_star', id: 2, name: '', mass: 1.4, radiusKm: 12, spinHz: 0, magneticTiltDeg: 80 }).radius).toBeCloseTo(12 * KM, 15);
    const p = deriveBody({ class: 'probe', id: 3, name: '' });
    expect(p.radius).toBe(0);
    expect(p.mass).toBe(0);
  });
});

describe('シーン JSON', () => {
  const doc: SceneDoc = {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { spec: { class: 'star', id: 1, name: 'Sun', initialMass: 1, ageYr: 4.6e9 }, position: [0, 0, 0], velocity: [0, 0, 0] },
      { spec: { class: 'planet', id: 2, name: 'Earth', mass: 3.003e-6, radius: 0.009158, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, position: [AU, 0, 0], velocity: [0, 0, -0.06] },
      { spec: { class: 'probe', id: 5, name: '' }, position: [10, 0, 0], velocity: [0, 0, 0.3] },
    ],
    gravity: { onePN: true },
  };

  it('書き出して読み込むと同じ', () => {
    expect(parseScene(JSON.parse(JSON.stringify(serializeScene(doc))))).toEqual(doc);
  });

  it('範囲外の値は収め、知らない種類と壊れた要素は捨てる', () => {
    const raw = {
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [
        { class: 'neutron_star', id: 1, mass: 3, radiusKm: 30, position: [0, 0, 0], velocity: [0, 0, 0] },
        { class: 'quasar', id: 2, position: [0, 0, 0], velocity: [0, 0, 0] },
        { class: 'planet', id: 3, mass: 1e-6, radius: 0.01, position: [0, 'x', 0], velocity: [0, 0, 0] },
        { class: 'black_hole', id: 4, mass: 10, spin: 5, position: [1, 2, 3], velocity: [0, 0, 0] },
      ],
      gravity: { onePN: 'yes' },
    };
    const s = parseScene(raw);
    expect(s.bodies).toHaveLength(2);
    const ns = s.bodies[0].spec;
    expect(ns.class).toBe('neutron_star');
    if (ns.class === 'neutron_star') {
      expect(ns.mass).toBe(BODY_RANGES.neutron_star.mass.max);
      expect(ns.radiusKm).toBe(BODY_RANGES.neutron_star.radiusKm.max);
    }
    const bh = s.bodies[1].spec;
    if (bh.class === 'black_hole') expect(bh.spin).toBe(BODY_RANGES.black_hole.spin.max);
    expect(s.gravity.onePN).toBe(true);
  });

  it('形式が違うものは空のシーン', () => {
    expect(parseScene({ format: 'other' }).bodies).toHaveLength(0);
    expect(parseScene(null).bodies).toHaveLength(0);
  });
});

describe('World：置く・重力・時計', () => {
  it('円軌道の初速：太陽の周りの地球は 1 公転で元の位置（太陽に対して）に戻る', () => {
    const w = new World();
    const sun = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    expect(sun.ok).toBe(true);
    const earth = w.add({ class: 'planet', mass: 3.003e-6, radius: 0.009158, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [AU, 0, 0], normal: Y_UP }, 'circular');
    expect(earth.ok).toBe(true);
    if (!sun.ok || !earth.ok) return;
    const ms = w.body(sun.id)!.derived.mass;
    const P = 2 * Math.PI * Math.sqrt(AU ** 3 / (ms + 3.003e-6));
    const r0 = w.relative(earth.id, sun.id);
    w.advance(P);
    const r1 = w.relative(earth.id, sun.id);
    const d = Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]);
    expect(d / AU).toBeLessThan(1e-3);
    // 置く面（y = 0）の中を回る
    expect(Math.abs(r1[1])).toBeLessThan(1e-9);
    expect(w.contact).toBeNull();
  });

  it('時計の固有時間（1PN）：円軌道で dτ/dt = 1 − (3/2)GM/(rc²)', () => {
    const w = new World();
    // BH の質量の下限は 3 M☉（BODY_RANGES）。10 M☉ の周り r = 100 R☉
    const m = w.add({ class: 'black_hole', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const p = w.add({ class: 'probe' }, { point: [100, 0, 0], normal: Y_UP }, 'circular');
    if (!m.ok || !p.ok) throw new Error('place failed');
    const t = 2000;
    w.advance(t);
    const rate = w.properTime(p.id) / t;
    expect(rate - 1).toBeCloseTo((-1.5 * 10) / (C * C * 100), 10);
    expect(Math.hypot(...w.position(p.id))).toBeCloseTo(100, 4);
    // 静止させた質量のある天体の時計は 1 − U/c²（U は他の天体から）。孤立した BH は 1
    expect(w.properTime(m.id) / t).toBeCloseTo(1, 9);
  });

  it('接触は未計算：ぶつかった時刻で止まり、元に戻すで続けられる', () => {
    const w = new World({ onePN: false });
    w.add({ class: 'planet', mass: 1e-3, radius: 0.1, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [-1, 0, 0], normal: Y_UP }, 'rest');
    const b = w.add({ class: 'planet', mass: 1e-3, radius: 0.1, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [1, 0, 0], normal: Y_UP }, 'rest');
    if (!b.ok) throw new Error('place failed');
    const info = w.advance(1e6);
    expect(info.contact).not.toBeNull();
    expect(w.contact).not.toBeNull();
    const [a0, b0] = [w.bodies[0], w.bodies[1]];
    const sep = Math.hypot(...w.relative(a0.spec.id, b0.spec.id));
    expect(sep).toBeLessThanOrEqual(0.2 + 1e-9);
    expect(sep).toBeGreaterThan(0.15);
    const tStop = w.time;
    expect(tStop).toBeLessThan(1e6);
    // 止まっている間は進まない
    w.advance(10);
    expect(w.time).toBe(tStop);
    // 元に戻す（2 個目を置いたことを取り消す）と接触が消え、続けられる
    expect(w.undo()).toBe(true);
    expect(w.contact).toBeNull();
    w.advance(10);
    expect(w.time).toBeCloseTo(tStop + 10, 9);
  });

  it('置けない場所：天体の中', () => {
    const w = new World();
    w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const r = w.add({ class: 'probe' }, { point: [0.5, 0, 0], normal: Y_UP }, 'rest');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issue).toBe('insideBody');
  });
});

describe('World：編集と元に戻す', () => {
  it('置く・外す・パラメータ・元に戻す／やり直し、ID は使い回さない', () => {
    const w = new World();
    const a = w.add({ class: 'black_hole', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const b = w.add({ class: 'probe' }, { point: [100, 0, 0], normal: Y_UP }, 'circular');
    if (!a.ok || !b.ok) throw new Error('place failed');
    expect(w.bodies).toHaveLength(2);
    expect(w.update(a.id, { mass: 20 })).toBe(true);
    expect(w.body(a.id)!.derived.mass).toBe(20);
    expect(w.undo()).toBe(true);
    expect(w.body(a.id)!.derived.mass).toBe(10);
    expect(w.redo()).toBe(true);
    expect(w.body(a.id)!.derived.mass).toBe(20);

    w.advance(50);
    const pos = w.position(b.id);
    expect(w.remove(b.id)).toBe(true);
    expect(w.bodies).toHaveLength(1);
    // 外したことを元に戻すと、外した時点の位置に戻る（時刻は戻らない）
    expect(w.undo()).toBe(true);
    expect(w.position(b.id)).toEqual(pos);
    expect(w.time).toBeCloseTo(50, 9);

    w.remove(b.id);
    const c = w.add({ class: 'probe' }, { point: [200, 0, 0], normal: Y_UP }, 'rest');
    if (!c.ok) throw new Error('place failed');
    expect(c.id).not.toBe(b.id);
    expect(c.id).not.toBe(a.id);
  });

  it('巻き戻し用の状態の保存と復元（配置は変えない）', () => {
    const w = new World();
    w.add({ class: 'black_hole', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    const p = w.add({ class: 'probe' }, { point: [100, 0, 0], normal: Y_UP }, 'circular');
    if (!p.ok) throw new Error('place failed');
    const snap = w.snapshot();
    const pos0 = w.position(p.id);
    w.advance(100);
    expect(w.position(p.id)).not.toEqual(pos0);
    w.restore(snap);
    expect(w.time).toBe(0);
    expect(w.position(p.id)).toEqual(pos0);
    expect(w.properTime(p.id)).toBe(0);
  });

  it('シーン JSON との往復', () => {
    const w = new World();
    w.add({ class: 'white_dwarf', mass: 0.6, radiusKm: 0, teffK: 15000 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    w.add({ class: 'planet', mass: 1e-3, radius: 0.1, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [5, 0, 0], normal: Y_UP }, 'circular');
    const doc = w.toScene();
    const w2 = new World();
    w2.load(parseScene(JSON.parse(JSON.stringify(serializeScene(doc)))));
    expect(w2.bodies.map((b) => b.spec)).toEqual(w.bodies.map((b) => b.spec));
    expect(w2.position(w2.bodies[1].spec.id)).toEqual(w.position(w.bodies[1].spec.id));
    expect(w2.canUndo).toBe(false);
  });
});

describe('World：力学的な時間と自動の速さ', () => {
  it('いちばん短い 2 体の公転周期 2π√(r³/(G(m₁+m₂)))。重力のある組がなければ Infinity', () => {
    const w = new World();
    expect(w.shortestDynamicalTime()).toBe(Infinity);
    w.add({ class: 'probe' }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    w.add({ class: 'probe' }, { point: [5, 0, 0], normal: Y_UP }, 'rest');
    expect(w.shortestDynamicalTime()).toBe(Infinity);
    w.add({ class: 'black_hole', mass: 10, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [100, 0, 0], normal: Y_UP }, 'rest');
    // 近いのは (5,0,0) の時計：r = 95
    expect(w.shortestDynamicalTime()).toBeCloseTo(2 * Math.PI * Math.sqrt(95 ** 3 / 10), 6);
  });
});

describe('sandbox のシーンのプリセット', () => {
  it.each(SANDBOX_PRESET_IDS)('%s：読み込めて、重なりがなく、1 力学時間のあいだぶつからない', (id) => {
    const doc = sandboxPresetScene(id);
    const w = new World();
    w.load(doc);
    expect(w.bodies.length).toBe(doc.bodies.length);
    expect(w.overlapping()).toBeNull();
    const T = w.shortestDynamicalTime();
    if (Number.isFinite(T)) {
      const r = w.advance(T);
      expect(r.contact).toBeNull();
    }
  });

  it('sun-earth：地球は 1 年で太陽に対してほぼ元の位置に戻る（離心率 0.0167 の近日点から）', () => {
    const w = new World();
    w.load(sandboxPresetScene('sun-earth'));
    const rel0 = w.relative(2, 1);
    w.advance(2 * Math.PI * Math.sqrt(AU ** 3 / (1 + 3.003489e-6)));
    const rel1 = w.relative(2, 1);
    expect(Math.hypot(rel1[0] - rel0[0], rel1[1] - rel0[1], rel1[2] - rel0[2]) / AU).toBeLessThan(2e-3);
  });
});

describe('ADR 0017：プリセットの追加（既存の実験の三体・太陽系の内側）', () => {
  it('8 の字解（Chenciner & Montgomery 2000）：1 周期（6.32591398 √(L³/GM)）で元の位置に戻る', () => {
    const w = new World();
    w.load(sandboxPresetScene('figure-eight'));
    w.setOnePN(false);
    const p0 = [1, 2, 3].map((id) => w.position(id));
    w.advance(6.32591398 * Math.sqrt(AU ** 3));
    expect(w.contact).toBeNull();
    for (const [k, id] of [1, 2, 3].entries()) {
      const p = w.position(id);
      expect(Math.hypot(p[0] - p0[k][0], p[1] - p0[k][1], p[2] - p0[k][2]) / AU).toBeLessThan(1e-3);
    }
  });

  it('ピタゴラスの三体：質量 3・4・5 が静止、重心は原点', () => {
    const doc = sandboxPresetScene('pythagorean');
    expect(doc.bodies.map((b) => (b.spec.class === 'black_hole' ? b.spec.mass : 0))).toEqual([3, 4, 5]);
    const m = [3, 4, 5];
    for (const k of [0, 1, 2]) {
      expect(doc.bodies.reduce((s, b, i) => s + m[i] * b.position[k], 0)).toBeCloseTo(0, 6);
      for (const b of doc.bodies) expect(b.velocity[k]).toBe(0);
    }
  });

  it('太陽系の内側：1 年のあいだ、どの惑星も太陽からの距離が 1% 以内で変わらない（円軌道の近似）', () => {
    const w = new World();
    w.load(sandboxPresetScene('inner-solar-system'));
    const ids = [2, 3, 4, 5, 6];
    const d0 = ids.map((id) => Math.hypot(...w.relative(id, 1)));
    for (let k = 0; k < 4; k++) {
      w.advance(YEAR / 4);
      ids.forEach((id, i) => expect(Math.abs(Math.hypot(...w.relative(id, 1)) / d0[i] - 1)).toBeLessThan(0.01));
    }
    expect(w.contact).toBeNull();
  });
});

describe('ADR 0017：ドラッグの移動と名前', () => {
  const sunPlanet = () => {
    const w = new World({ onePN: false });
    w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: Y_UP }, 'rest');
    w.add({ class: 'planet', mass: 3e-6, radius: 0.01, flattening: 0, rotationHours: 24, ring: 0 , obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: [100, 0, 0], normal: Y_UP }, 'circular');
    return w;
  };

  it('1 回のドラッグ（同じ key・つかんだ時刻）は 1 回の「元に戻す」にまとまり、速度は変えない', () => {
    const w = sunPlanet();
    const v0 = w.velocity(2);
    expect(w.move(2, [110, 0, 0], 'drag:1', 1000)).toBeNull();
    expect(w.move(2, [120, 0, 5], 'drag:1', 1000)).toBeNull();
    expect(w.move(2, [130, 0, 10], 'drag:1', 1000)).toBeNull();
    expect(w.position(2)).toEqual([130, 0, 10]);
    expect(w.velocity(2)).toEqual(v0);
    w.undo();
    expect(w.position(2)).toEqual([100, 0, 0]);
    w.undo();
    expect(w.bodies.length).toBe(1);
  });

  it('天体の中へは動かせない（理由を返し、位置は変わらない）。天体が上限の数でも動かせる', () => {
    const w = sunPlanet();
    expect(w.move(2, [0.5, 0, 0], 'drag:2', 0)).toBe('insideBody');
    expect(w.position(2)).toEqual([100, 0, 0]);
    expect(w.canUndo).toBe(true);
    const n0 = w.bodies.length;
    for (let i = 0; w.bodies.length < 32; i++) w.add({ class: 'probe' }, { point: [200 + i, 0, 0], normal: Y_UP }, 'rest');
    expect(w.bodies.length).toBeGreaterThan(n0);
    expect(w.move(2, [150, 0, 0], 'drag:3', 0)).toBeNull();
  });

  it('名前の変更：40 文字まで、元に戻せる', () => {
    const w = sunPlanet();
    expect(w.update(1, { name: '太陽' })).toBe(true);
    expect(w.body(1)!.spec.name).toBe('太陽');
    w.update(2, { name: 'x'.repeat(60) });
    expect(w.body(2)!.spec.name.length).toBe(40);
    w.undo();
    w.undo();
    expect(w.body(1)!.spec.name).toBe('');
  });
});

describe('プリセットの分類（ドロップダウン）', () => {
  it('分類と互換プリセットはすべてのプリセットを重複なくちょうど 1 回ずつ含み、分類の名前は日英にある', async () => {
    const { LEGACY_SANDBOX_PRESET_IDS, SANDBOX_PRESET_GROUPS, SANDBOX_PRESET_IDS: ids } = await import('../src/experiments/sandbox/params');
    const shown = SANDBOX_PRESET_GROUPS.flatMap((g) => g.ids);
    const all = [...shown, ...LEGACY_SANDBOX_PRESET_IDS];
    expect([...all].sort()).toEqual([...ids].sort());
    expect(new Set(all).size).toBe(all.length);
    const ja = (await import('../src/i18n/ja.json')).default as unknown as { sandbox: { presetGroups: Record<string, string> } };
    const en = (await import('../src/i18n/en.json')).default as unknown as { sandbox: { presetGroups: Record<string, string> } };
    for (const g of SANDBOX_PRESET_GROUPS) {
      expect(typeof ja.sandbox.presetGroups[g.id], g.id).toBe('string');
      expect(typeof en.sandbox.presetGroups[g.id], g.id).toBe('string');
    }
  });
});
