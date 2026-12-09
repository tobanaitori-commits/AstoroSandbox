/**
 * ADR 0017 §2.5：シーンのパーマリンク（短い形の JSON → UTF-8 → base64url）。実装：src/world/sceneCode.ts。
 * 単位系：太陽単位（位置 R☉、速度 R☉/t₀、質量 M☉）。
 */
import { describe, expect, it } from 'vitest';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import { SCENE_CODE_MAX_LENGTH, decodeSceneCode, encodeSceneCode } from '../src/world/sceneCode';
import type { SceneDoc } from '../src/world/scene';

const doc: SceneDoc = {
  format: 'astrosandbox-scene',
  version: 1,
  bodies: [
    { spec: { class: 'star', id: 1, name: '太陽', initialMass: 1, ageYr: 4.6e9 }, position: [0, 0, 0], velocity: [0, 0, 1e-7] },
    {
      spec: { class: 'planet', id: 2, name: 'Earth', mass: 3.003489e-6, radius: 0.00915768 },
      position: [215.032, 0, 0],
      velocity: [0, 0, -0.0693],
    },
    { spec: { class: 'black_hole', id: 4, name: '', mass: 21.2, spin: 0.95 }, position: [-1e4, 3.5, 2], velocity: [0.01, 0, 0] },
    { spec: { class: 'neutron_star', id: 5, name: '', mass: 1.44, radiusKm: 12 }, position: [1, 2, 3], velocity: [4, 5, 6] },
    { spec: { class: 'white_dwarf', id: 7, name: '', mass: 0.6 }, position: [7, 8, 9], velocity: [0, 0, 0] },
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
    const d: SceneDoc = { ...doc, bodies: [{ ...doc.bodies[3], spec: { class: 'neutron_star', id: 5, name: '', mass: 9, radiusKm: 12 } }] };
    const back = decodeSceneCode(encodeSceneCode(d))!;
    expect(back.bodies[0].spec).toMatchObject({ mass: 2.2 });
  });

  it('天体 32 個でも上限の長さに収まる', () => {
    const many: SceneDoc = {
      ...doc,
      bodies: Array.from({ length: 32 }, (_, i) => ({
        spec: { class: 'planet' as const, id: i + 1, name: 'x'.repeat(40), mass: 3.003489e-6, radius: 0.00915768291 },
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
