/**
 * ADR 0017 §2.5：シーンのパーマリンク（短い形の JSON → UTF-8 → base64url）。実装：src/world/sceneCode.ts。
 * 単位系：太陽単位（位置 R☉、速度 R☉/t₀、質量 M☉）。
 */
import { describe, expect, it } from 'vitest';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import { ATMO_DEFAULTS, RING_DEFAULTS, clampSpec } from '../src/world/bodies';
import { SCENE_CODE_MAX_LENGTH, decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import { parseScene, serializeScene, type SceneDoc } from '../src/world/scene';

const doc: SceneDoc = {
  format: 'astrosandbox-scene',
  version: 1,
  bodies: [
    { spec: { class: 'star', id: 1, name: '太陽', initialMass: 1, ageYr: 4.6e9 }, position: [0, 0, 0], velocity: [0, 0, 1e-7] },
    {
      spec: { class: 'planet', id: 2, name: 'Earth', mass: 3.003489e-6, radius: 0.00915768, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90 },
      position: [215.032, 0, 0],
      velocity: [0, 0, -0.0693],
    },
    { spec: { class: 'black_hole', id: 4, name: '', mass: 21.2, spin: 0.95, disk: 0, diskTiltDeg: 0, jet: 0 }, position: [-1e4, 3.5, 2], velocity: [0.01, 0, 0] },
    { spec: { class: 'neutron_star', id: 5, name: '', mass: 1.44, radiusKm: 12, spinHz: 0, magneticTiltDeg: 80 }, position: [1, 2, 3], velocity: [4, 5, 6] },
    { spec: { class: 'white_dwarf', id: 7, name: '', mass: 0.6, radiusKm: 0, teffK: 15000 }, position: [7, 8, 9], velocity: [0, 0, 0] },
    { spec: { class: 'probe', id: 9, name: '時計 A' }, position: [64.5, 0, 0], velocity: [0, 0, 0.1245] },
  ],
  gravity: { onePN: false },
  view: { focus: 4, distance: 645.1 },
};

describe('シーンの符号', () => {
  it('往復で変わらない（6 種・日本語の名前・1PN・注視）', () => {
    const code = encodeSceneCode(doc);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSceneCode(code)).toEqual(doc);
  });

  it('数は有効数字 10 桁に丸める', () => {
    const d: SceneDoc = { ...doc, bodies: [{ ...doc.bodies[3], position: [1.23456789012345, 0, 0] }], view: undefined };
    const back = decodeSceneCode(encodeSceneCode(d))!;
    expect(back.bodies[0].position[0]).toBe(1.23456789);
    expect(back.view).toBeUndefined();
  });

  it('壊れた符号・長すぎる符号は null、知らない種類の天体は捨てる', () => {
    expect(decodeSceneCode('')).toBeNull();
    expect(decodeSceneCode('!!!')).toBeNull();
    expect(decodeSceneCode(btoa('not json'))).toBeNull();
    expect(decodeSceneCode('A'.repeat(SCENE_CODE_MAX_LENGTH + 1))).toBeNull();
    const raw = JSON.stringify({
      v: 1,
      p: 1,
      b: [
        [1, 'zz', '', 0, 0, 0, 0, 0, 0],
        [2, 'wd', '', 0.6, 1, 0, 0, 0, 0, 0],
      ],
    });
    const code = btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const d = decodeSceneCode(code)!;
    expect(d.bodies.map((b) => b.spec.class)).toEqual(['white_dwarf']);
  });

  it('範囲外のパラメータは収める（parseScene と同じ）', () => {
    const d: SceneDoc = { ...doc, bodies: [{ ...doc.bodies[3], spec: { class: 'neutron_star', id: 5, name: '', mass: 9, radiusKm: 12, spinHz: 0, magneticTiltDeg: 80 } }] };
    const back = decodeSceneCode(encodeSceneCode(d))!;
    expect(back.bodies[0].spec).toMatchObject({ mass: 2.2 });
  });

  it('天体 32 個でも上限の長さに収まる', () => {
    const many: SceneDoc = {
      ...doc,
      bodies: Array.from({ length: 32 }, (_, i) => ({
        spec: { class: 'planet' as const, id: i + 1, name: 'x'.repeat(40), mass: 3.003489e-6, radius: 0.00915768291, flattening: 0.003352810665, rotationHours: 23.93447, ring: 1, obliquityDeg: 0, spinPhaseDeg: 0, poleLonDeg: 90 },
        position: [211.440484 + i, -0.000635059167, 64.5096467] as [number, number, number],
        velocity: [0.124505251, 2.08270175e-7, -0.069342746] as [number, number, number],
      })),
    };
    expect(encodeSceneCode(many).length).toBeLessThan(SCENE_CODE_MAX_LENGTH);
  });
});

describe('sandbox のパーマリンク（scene・plane・ex）', () => {
  it('scene・置く面・見やすくを往復する', () => {
    const code = encodeSceneCode(doc);
    const s = decodePermalink(`?exp=sandbox&scene=${code}&plane=view&ex=0`);
    expect(s).toEqual({ exp: 'sandbox', scene: code, plane: 'view', exaggerate: false });
    expect(decodePermalink(encodePermalink(s))).toEqual(s);
    expect(permalinkToPresetConfig(s)).toEqual({ preset: 'sun-earth', scene: code, plane: 'view', exaggerate: false });
  });

  it('壊れた scene・不正な plane は捨てる', () => {
    expect(decodePermalink('?exp=sandbox&scene=!!!&plane=zz')).toEqual({ exp: 'sandbox' });
  });

  it('状態から：プリセットのままなら preset だけ、編集したら scene', () => {
    expect(permalinkFromState('sandbox', { preset: 'figure-eight', sceneCode: 'abc', plane: 'xz', exaggerate: true })).toEqual({
      exp: 'sandbox',
      preset: 'figure-eight',
      plane: 'xz',
      exaggerate: true,
    });
    const code = encodeSceneCode(doc);
    expect(permalinkFromState('sandbox', { preset: '', sceneCode: code })).toEqual({ exp: 'sandbox', scene: code });
  });
});

describe('6C（ADR 0021 §5）：BH の円盤・ジェット、中性子星の自転', () => {
  const doc6c = (): SceneDoc => ({
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { spec: { class: 'black_hole', id: 1, name: '', mass: 1e8, spin: 0.95, disk: 1, diskTiltDeg: 15, jet: 1 }, position: [0, 0, 0], velocity: [0, 0, 0] },
      { spec: { class: 'neutron_star', id: 2, name: '', mass: 1.4, radiusKm: 12, spinHz: 30, magneticTiltDeg: 80 }, position: [1, 0, 0], velocity: [0, 0, 0] },
    ],
    gravity: { onePN: true },
  });

  it('符号（v2）で往復しても円盤・傾き・ジェット・自転・磁軸が変わらない', () => {
    const back = decodeSceneCode(encodeSceneCode(doc6c()))!;
    expect(back.bodies[0].spec).toMatchObject({ disk: 1, diskTiltDeg: 15, jet: 1 });
    expect(back.bodies[1].spec).toMatchObject({ spinHz: 30, magneticTiltDeg: 80 });
  });

  it('v1 の符号（6B までのパーマリンク）も読める：足した値は既定（円盤なし・自転なし）', () => {
    const v1 = { v: 1, p: 1, b: [[1, 'bh', '', 10, 0.5, 0, 0, 0, 0, 0, 0], [2, 'ns', '', 1.4, 12, 1, 0, 0, 0, 0, 0]] };
    const code = btoa(JSON.stringify(v1)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const back = decodeSceneCode(code)!;
    expect(back.bodies[0].spec).toMatchObject({ class: 'black_hole', mass: 10, spin: 0.5, disk: 0, diskTiltDeg: 0, jet: 0 });
    expect(back.bodies[1].spec).toMatchObject({ class: 'neutron_star', spinHz: 0, magneticTiltDeg: 80 });
  });

  it('JSON では true／false も受け付け、範囲の外は収める', () => {
    const doc = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 10, spin: 0.5, disk: true, diskTiltDeg: 80, jet: false, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
    });
    expect(doc.bodies[0].spec).toMatchObject({ disk: 1, diskTiltDeg: 25, jet: 0 });
  });
});

describe('6C（ADR 0021 §6）：シーンの視点（方位角・仰角・視野角）', () => {
  const withView = (view: Record<string, unknown>) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 10, spin: 0, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      view,
    });

  it('方位角・仰角・視野角を読み、範囲の外は収める（仰角 ±89°、視野角 20〜120°）', () => {
    expect(withView({ focus: 1, distance: 5, yawDeg: 20, elevationDeg: 12, fovDeg: 48 }).view).toEqual({
      focus: 1,
      distance: 5,
      yawDeg: 20,
      elevationDeg: 12,
      fovDeg: 48,
    });
    expect(withView({ focus: 1, distance: 5, elevationDeg: 120, fovDeg: 0.5 }).view).toMatchObject({ elevationDeg: 89, fovDeg: 1 });
  });

  it('書いていなければ持たない（6B までのシーンはそのまま）', () => {
    expect(withView({ focus: 1, distance: 5 }).view).toEqual({ focus: 1, distance: 5 });
    expect(withView({ focus: 1, distance: 5, yawDeg: 'x' }).view).toEqual({ focus: 1, distance: 5 });
  });

  it('符号で往復しても視点が変わらない', () => {
    const doc = withView({ focus: 1, distance: 5, yawDeg: -30, elevationDeg: 8, fovDeg: 100 });
    expect(decodeSceneCode(encodeSceneCode(doc))!.view).toEqual(doc.view);
    expect(decodeSceneCode(encodeSceneCode(withView({ focus: 1, distance: 5 })))!.view).toEqual({ focus: 1, distance: 5 });
  });
});

describe('6C（ADR 0021 §6）：シーンの時間の速さ（手動）', () => {
  const withTime = (time: unknown) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 10, spin: 0, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      time,
    });

  it('log10Rate を読み、手動の速さの範囲に収める。書いていなければ持たない', () => {
    expect(withTime({ log10Rate: -1.5 }).time).toEqual({ log10Rate: -1.5 });
    expect(withTime({ log10Rate: 99 }).time).toEqual({ log10Rate: 9 });
    expect(withTime({ log10Rate: 'x' }).time).toBeUndefined();
    expect(withTime(undefined).time).toBeUndefined();
  });

  it('符号で往復しても変わらない', () => {
    const doc = withTime({ log10Rate: 3.25 });
    expect(decodeSceneCode(encodeSceneCode(doc))!.time).toEqual({ log10Rate: 3.25 });
  });
});

describe('ADR 0022：シーンの観測者', () => {
  const withObs = (observer: unknown) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 10, spin: 0, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      observer,
    });
  it('読み、符号で往復しても変わらない', () => {
    const doc = withObs({ mode: 'fall', body: 1, radiusRs: 2.2, yawDeg: 34.4, elevationDeg: 25, split: true });
    expect(doc.observer).toEqual({ mode: 'fall', body: 1, radiusRs: 2.2, yawDeg: 34.4, elevationDeg: 25, split: true });
    expect(decodeSceneCode(encodeSceneCode(doc))!.observer).toEqual(doc.observer);
    const orbit = withObs({ mode: 'orbit', body: 1, radiusRs: 10 });
    expect(decodeSceneCode(encodeSceneCode(orbit))!.observer).toEqual({ mode: 'orbit', body: 1, radiusRs: 10, yawDeg: 0, elevationDeg: 0 });
  });
  it('ない天体の観測者は捨てる', () => {
    expect(withObs({ mode: 'fall', body: 7, radiusRs: 5 }).observer).toBeUndefined();
  });
});

describe('6C（ADR 0021 §7）：シーンの表示（波長・トーンマップ・格子）', () => {
  const withDisplay = (display: unknown) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 10, spin: 0, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      display,
    });
  it('知っている値だけを読み、符号で往復しても変わらない', () => {
    const doc = withDisplay({ band: 'ir', toneMapping: 'scientific', grid: true });
    expect(doc.display).toEqual({ band: 'ir', toneMapping: 'scientific', grid: true });
    expect(decodeSceneCode(encodeSceneCode(doc))!.display).toEqual(doc.display);
    expect(withDisplay({ band: 'gamma', toneMapping: 'x', grid: 'yes' }).display).toBeUndefined();
    expect(withDisplay({ grid: false }).display).toEqual({ grid: false });
  });
});

describe('ADR 0023：シーンの時計', () => {
  const withClocks = (clocks: unknown) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'black_hole', mass: 4e6, spin: 0, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      clocks,
    });
  it('読み、JSON・符号で往復しても変わらない', () => {
    const doc = withClocks([
      { kind: 'static', body: 1, radiusRs: 2, yawDeg: 23.3775, elevationDeg: 25 },
      { kind: 'raindrop', body: 1, radiusRs: 6, yawDeg: 45.3775, elevationDeg: 25 },
    ]);
    expect(doc.clocks).toHaveLength(2);
    expect(parseScene(serializeScene(doc)).clocks).toEqual(doc.clocks);
    expect(decodeSceneCode(encodeSceneCode(doc))!.clocks).toEqual(doc.clocks);
    expect(withClocks([{ kind: 'static', body: 5, radiusRs: 2 }]).clocks).toBeUndefined();
  });
});

describe('ADR 0024：白色矮星の半径・温度、褐色矮星、惑星の扁平・自転・環（符号 v3）', () => {
  const one = (b: Record<string, unknown>) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, position: [0, 0, 0], velocity: [0, 0, 0], ...b }],
      gravity: { onePN: true },
    }).bodies[0]?.spec;
  it('読み、範囲に収め、符号で往復しても変わらない', () => {
    const wd = one({ class: 'white_dwarf', mass: 1.02, radiusKm: 5840, teffK: 25200 })!;
    expect(wd).toMatchObject({ radiusKm: 5840, teffK: 25200 });
    const bd = one({ class: 'brown_dwarf', mass: 0.0449, radius: 0.0976, teffK: 1300 })!;
    expect(bd).toMatchObject({ class: 'brown_dwarf', mass: 0.0449, radius: 0.0976, teffK: 1300 });
    const pl = one({ class: 'planet', mass: 2.86e-4, radius: 0.0866, flattening: 0.098, rotationHours: 10.66, ring: true })!;
    expect(pl).toMatchObject({ flattening: 0.098, rotationHours: 10.66, ring: 1 });
    for (const spec of [wd, bd, pl]) {
      const doc = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [{ ...spec, position: [0, 0, 0], velocity: [0, 0, 0] }], gravity: { onePN: true } });
      expect(decodeSceneCode(encodeSceneCode(doc))!.bodies[0].spec).toEqual(spec);
    }
    // 範囲：褐色矮星は 13〜80 木星質量、白色矮星の半径 0 は質量から
    expect(one({ class: 'brown_dwarf', mass: 1, radius: 0.1, teffK: 1300 })!).toMatchObject({ mass: 80 * 9.547919e-4 });
    expect(one({ class: 'white_dwarf', mass: 0.6, radiusKm: 100 })!).toMatchObject({ radiusKm: 3000, teffK: 15000 });
  });
  it('書いていなければ既定（v2 までのシーン）：質量から決める半径・15,000 K、球・24 時間・環なし', () => {
    expect(one({ class: 'white_dwarf', mass: 0.6 })!).toMatchObject({ radiusKm: 0, teffK: 15000 });
    expect(one({ class: 'planet', mass: 3e-6, radius: 0.009 })!).toMatchObject({ flattening: 0, rotationHours: 24, ring: 0 });
  });
});

describe('ADR 0027 V4：惑星の自転軸の傾き（符号 v4）', () => {
  const one = (b: Record<string, unknown>) =>
    parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, position: [0, 0, 0], velocity: [0, 0, 0], ...b }],
      gravity: { onePN: true },
    }).bodies[0]?.spec;
  it('読み、0〜180° に収め、符号で往復しても変わらない', () => {
    const pl = one({ class: 'planet', mass: 2.86e-4, radius: 0.0866, flattening: 0.098, rotationHours: 10.66, ring: 1, obliquityDeg: 26.73, spinPhaseDeg: 0 })!;
    expect(pl).toMatchObject({ obliquityDeg: 26.73, spinPhaseDeg: 0 });
    const doc = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [{ ...pl, position: [0, 0, 0], velocity: [0, 0, 0] }], gravity: { onePN: true } });
    expect(decodeSceneCode(encodeSceneCode(doc))!.bodies[0].spec).toEqual(pl);
    expect(one({ class: 'planet', mass: 3e-6, radius: 0.009, obliquityDeg: 200, spinPhaseDeg: 0 })!).toMatchObject({ obliquityDeg: 180, spinPhaseDeg: 0 });
    expect(one({ class: 'planet', mass: 3e-6, radius: 0.009, obliquityDeg: -5, spinPhaseDeg: 0 })!).toMatchObject({ obliquityDeg: 0, spinPhaseDeg: 0 });
  });
  it('書いていなければ 0（v3 までのシーン・符号）', () => {
    expect(one({ class: 'planet', mass: 3e-6, radius: 0.009 })!).toMatchObject({ obliquityDeg: 0, spinPhaseDeg: 0 });
    // v3 の符号：惑星のパラメータは 5 個
    const v3 = btoa(JSON.stringify({ v: 3, p: 1, b: [[1, 'pl', 'x', 3e-6, 0.009, 0, 24, 0, 0, 0, 0, 0, 0, 0]] }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeSceneCode(v3)!.bodies[0].spec).toMatchObject({ class: 'planet', rotationHours: 24, obliquityDeg: 0, spinPhaseDeg: 0 });
  });
});

describe('ADR 0025：太陽の近接描画の表示・光球に立つ', () => {
  it('読み、範囲に収め、符号で往復しても変わらない', () => {
    const doc = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      display: { spots: false, corona: false, starInterior: true, probeRadius: 1.4, cloudAmount: -0.2 },
      standOn: 1,
    });
    expect(doc.display).toEqual({ spots: false, corona: false, starInterior: true, probeRadius: 1, cloudAmount: 0 });
    expect(doc.standOn).toBe(1);
    const back = decodeSceneCode(encodeSceneCode(doc))!;
    expect(back.display).toEqual(doc.display);
    expect(back.standOn).toBe(1);
    expect(parseScene({ ...serializeScene(doc), standOn: 9 }).standOn).toBeUndefined();
  });
});

describe('ADR 0033 追記：空の重ね書きの設定をシーンに保存', () => {
  it('真偽値だけ読み、符号で往復しても変わらない', () => {
    const doc = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ id: 1, class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
      display: { overlay: { compass: false, gridEq: true, constellationNames: true, bodyNames: 'x', bogus: true } },
    });
    expect(doc.display).toEqual({ overlay: { compass: false, gridEq: true, constellationNames: true } });
    expect(decodeSceneCode(encodeSceneCode(doc))!.display).toEqual(doc.display);
  });
  it('真偽値がひとつもなければ書かない', () => {
    const doc = parseScene({ format: 'astrosandbox-scene', version: 1, bodies: [], gravity: { onePN: true }, display: { overlay: { a: 1 } } });
    expect(doc.display).toBeUndefined();
  });
});

describe('ADR 0039：小惑星の大気突入の場面', () => {
  const impact = { body: 2, t0S: 10, azimuthDeg: -180, distanceKm: 900, headingDeg: 279, diameterM: 19.5, speedKmS: 19.16, entryAngleDeg: 18.3, densityKgM3: 3300, strengthPa: 1.5e6 };
  const base = {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { id: 1, class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      { id: 2, class: 'planet', mass: 3e-6, radius: 0.00916, flattening: 0, rotationHours: 24, ring: 0, obliquityDeg: 0, spinPhaseDeg: 0, position: [215, 0, 0], velocity: [0, 0.07, 0] },
    ],
    gravity: { onePN: true },
  };
  it('読み、範囲に収め、符号で往復しても変わらない', () => {
    const doc = parseScene({ ...base, impact });
    expect(doc.impact).toEqual({ ...impact, azimuthDeg: 180, distanceKm: 500 });
    expect(decodeSceneCode(encodeSceneCode(doc))!.impact).toEqual(doc.impact);
    expect(parseScene(serializeScene(doc)).impact).toEqual(doc.impact);
  });
  it('天体がない・数でない項目があれば読まない', () => {
    expect(parseScene({ ...base, impact: { ...impact, body: 9 } }).impact).toBeUndefined();
    expect(parseScene({ ...base, impact: { ...impact, speedKmS: 'x' } }).impact).toBeUndefined();
  });
});

describe('一般化された惑星の環パラメータ', () => {
  it('クランプで外径 >= 内径 + 0.08 を保ち、環なし・既定値一致時は省略し、変更値は符号と往復する', () => {
    const tight = clampSpec({
      id: 3, name: '環惑星', class: 'planet',
      mass: 2.86e-4, radius: 0.0866, flattening: 0.098, rotationHours: 10.66,
      ring: 1, obliquityDeg: 26.73, spinPhaseDeg: 0, poleLonDeg: 317.6,
      ringInner: 2.5, ringOuter: 2.4, ringOpacity: 1.6, ringIce: 0.3,
    });
    if (tight.class !== 'planet') throw new Error('expected planet');
    expect(tight.ringInner).toBeCloseTo(2.5);
    expect(tight.ringOuter).toBeCloseTo(2.58);

    const noRing = clampSpec({ ...tight, ring: 0 });
    expect('ringInner' in noRing).toBe(false);
    expect('ringOuter' in noRing).toBe(false);

    const defRing = clampSpec({
      ...tight,
      ringInner: RING_DEFAULTS.inner,
      ringOuter: RING_DEFAULTS.outer,
      ringOpacity: RING_DEFAULTS.opacity,
      ringIce: RING_DEFAULTS.ice,
    });
    expect('ringInner' in defRing).toBe(false);
    expect('ringIce' in defRing).toBe(false);

    const scene = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [{ ...tight, position: [0, 0, 0], velocity: [0, 0, 0] }],
      gravity: { onePN: true },
    });
    const decoded = decodeSceneCode(encodeSceneCode(scene))!;
    expect(decoded.bodies[0].spec).toEqual(tight);
    expect(parseScene(serializeScene(scene)).bodies[0].spec).toEqual(tight);
  });
});

describe('一般化された惑星の大気・磁場オーロラパラメータ', () => {
  it('空気なし・磁場 0 を undefined（自動）と区別して保持し、既定値は省略、変更値は符号と往復する', () => {
    const airless = clampSpec({
      id: 4, name: 'カスタム惑星', class: 'planet',
      mass: 3.003489e-6, radius: 0.00915768, flattening: 0, rotationHours: 24,
      ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90,
      atmoPressure: 0, atmoComp: 0, atmoHaze: ATMO_DEFAULTS.haze,
      magField: 0, magTiltDeg: 0,
    });
    if (airless.class !== 'planet') throw new Error('expected planet');
    expect(airless.atmoPressure).toBe(0);
    expect('atmoComp' in airless).toBe(false);
    expect('atmoHaze' in airless).toBe(false);
    expect(airless.magField).toBe(0);
    expect(airless.magTiltDeg).toBe(0);

    const autoSpec = clampSpec({
      id: 5, name: '自動惑星', class: 'planet',
      mass: 3.003489e-6, radius: 0.00915768, flattening: 0, rotationHours: 24,
      ring: 0, obliquityDeg: 23.44, spinPhaseDeg: 0, poleLonDeg: 90,
      atmoPressure: ATMO_DEFAULTS.pressure, atmoComp: ATMO_DEFAULTS.comp, atmoHaze: ATMO_DEFAULTS.haze,
    });
    if (autoSpec.class !== 'planet') throw new Error('expected planet');
    expect('atmoPressure' in autoSpec).toBe(false);
    expect('magField' in autoSpec).toBe(false);

    const custom = clampSpec({
      ...autoSpec,
      id: 6,
      atmoPressure: 14, atmoComp: 5, atmoHaze: 9,
      magField: 12, magTiltDeg: 110, magMode: 9,
    });
    if (custom.class !== 'planet') throw new Error('expected planet');
    expect(custom.atmoPressure).toBe(10);
    expect(custom.atmoComp).toBe(5);
    expect(custom.atmoHaze).toBe(5);
    expect(custom.magField).toBe(10);
    expect(custom.magTiltDeg).toBe(90);
    expect(custom.magMode).toBe(4);

    const modified = clampSpec({
      ...autoSpec,
      id: 7,
      atmoPressure: 2.5, atmoComp: 5, atmoHaze: 3,
      magField: 6, magTiltDeg: 59, magMode: 3,
    });
    const scene = parseScene({
      format: 'astrosandbox-scene',
      version: 1,
      bodies: [
        { ...airless, position: [0, 0, 0], velocity: [0, 0, 0] },
        { ...autoSpec, position: [10, 0, 0], velocity: [0, 0, 0] },
        { ...modified, position: [20, 0, 0], velocity: [0, 0, 0] },
      ],
      gravity: { onePN: true },
    });
    const decoded = decodeSceneCode(encodeSceneCode(scene))!;
    expect(decoded.bodies[0].spec).toEqual(airless);
    expect(decoded.bodies[1].spec).toEqual(autoSpec);
    expect(decoded.bodies[2].spec).toEqual(modified);
    const reParsed = parseScene(serializeScene(scene));
    expect(reParsed.bodies[0].spec).toEqual(airless);
    expect(reParsed.bodies[2].spec).toEqual(modified);
  });
});
