import { describe, expect, it } from 'vitest';
import { LAYER_FADE_MS, LayerFader, combineLayerStatus, compileTagOf, decodeCompileWhat, encodeCompileWhat, isOptionalLayer, splitPending } from '../src/render/progressiveLayers';

describe('できたものから描く層（ADR 0093）', () => {
  it('必須の層と任意の層の未コンパイルを分ける', () => {
    const mats = ['ground', 'sky', 'stars', 'clouds'];
    const done = new Set(['ground', 'stars']);
    const optional = new Set(['stars', 'clouds']);
    const r = splitPending(
      mats,
      (m) => done.has(m),
      (m) => optional.has(m),
    );
    expect(r.requiredMissing).toEqual(['sky']);
    expect(r.optionalMissing).toEqual(['clouds']);
  });

  it('層ごとの状態をまとめる：必須が済めば一部、全部済めば準備済み', () => {
    expect(combineLayerStatus([])).toBe('none');
    expect(
      combineLayerStatus([
        { optional: false, status: 'ready' },
        { optional: true, status: 'ready' },
      ]),
    ).toBe('ready');
    expect(
      combineLayerStatus([
        { optional: false, status: 'ready' },
        { optional: true, status: 'compiling' },
      ]),
    ).toBe('partial');
    expect(
      combineLayerStatus([
        { optional: false, status: 'compiling' },
        { optional: true, status: 'ready' },
      ]),
    ).toBe('compiling');
    expect(
      combineLayerStatus([
        { optional: false, status: 'none' },
        { optional: true, status: 'none' },
      ]),
    ).toBe('none');
    // 任意の層だけ未着手でも、必須が済んでいれば描ける
    expect(
      combineLayerStatus([
        { optional: false, status: 'ready' },
        { optional: true, status: 'none' },
      ]),
    ).toBe('partial');
  });

  it('隠していた層は済んでから LAYER_FADE_MS かけて現れる', () => {
    const f = new LayerFader<string>();
    // 一度も隠さなかった層（先にコンパイルが済んでいた）はすぐ 1
    expect(f.fade('a', 0)).toBe(1);
    f.markHidden('b');
    expect(f.fade('b', 1000)).toBe(0);
    expect(f.fade('b', 1000 + LAYER_FADE_MS / 2)).toBeCloseTo(0.5, 6);
    expect(f.fade('b', 1000 + LAYER_FADE_MS)).toBe(1);
    // 溶け込みが済んだら 1 のまま
    expect(f.fade('b', 1000 + LAYER_FADE_MS * 5)).toBe(1);
  });

  it('溶け込みの途中で再び隠れたら、また 0 から', () => {
    const f = new LayerFader<string>();
    f.markHidden('c');
    expect(f.fade('c', 0)).toBe(0);
    f.markHidden('c');
    expect(f.fade('c', 10_000)).toBe(0);
  });
});

describe('進捗バーの「どの天体の何を」（ADR 0093）', () => {
  it('任意の層は大気の縁・雲・星', () => {
    expect(isOptionalLayer('atmo')).toBe(true);
    expect(isOptionalLayer('clouds')).toBe(true);
    expect(isOptionalLayer('stars')).toBe(true);
    expect(isOptionalLayer('ground')).toBe(false);
    expect(isOptionalLayer('sky')).toBe(false);
    expect(isOptionalLayer('water')).toBe(false);
  });

  it('札を読む：札のない材質は null', () => {
    expect(compileTagOf({ userData: {} })).toBeNull();
    expect(compileTagOf({ userData: { compileTag: { scene: 'rocky', layer: 'clouds', optional: true } } })?.layer).toBe('clouds');
  });

  it('テレメトリの文字列を行き来する', () => {
    const list = [
      { ids: [3, 1], scene: 'rocky', surface: true, layer: 'clouds' },
      { ids: [], scene: 'sun', surface: false, layer: 'body' },
    ];
    expect(decodeCompileWhat(encodeCompileWhat(list))).toEqual(list);
    expect(decodeCompileWhat('')).toEqual([]);
  });
});

describe('進捗バーの文言（ADR 0093）', () => {
  it('天体の名前・宇宙から／地上から・層を並べる。区分の天体がなければ「ほかの区分」、背景の空は別の文言', async () => {
    const { compileWhatLines } = await import('../src/ui/ShaderCompileWhat');
    const t = ((k: string, p?: Record<string, unknown>) => (p ? `${k}${JSON.stringify(p)}` : k)) as never;
    const state = {
      sbBodies: 1,
      b0Id: 3,
      b0Class: 'planet',
      b0Name: 'Earth',
      shaderCompileWhat: encodeCompileWhat([
        { ids: [3], scene: 'rocky', surface: true, layer: 'clouds' },
        { ids: [], scene: 'rocky', surface: false, layer: 'ground' },
        { ids: [], scene: 'rocky', surface: false, layer: 'background' },
      ]),
    };
    const lines = compileWhatLines(state, t);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('app.shaderWhat.item');
    expect(lines[0]).toContain('app.shaderWhat.view.stand');
    expect(lines[0]).toContain('sandbox.shaderMark.layers.clouds');
    expect(lines[1]).toContain('app.shaderWhat.others');
    expect(lines[2]).toBe('app.shaderWhat.background');
  });
});
