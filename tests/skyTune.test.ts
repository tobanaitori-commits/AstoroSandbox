import { describe, expect, it } from 'vitest';
import { SKY_TUNE_DEFAULT, SKY_TUNE_PHOTO, SKY_TUNE_RANGES, clampSkyTune, milkyWayTuneFactor, skyTuneVector, SKY_TUNE_CONTRAST_REF } from '../src/render/raytracer/skyTune';
import { skyCatalogUniforms } from '../src/render/raytracer/skyCatalogGpu';
import { GLSL_SKYFIELD } from '../src/render/raytracer/skyfield';
import { rockySurfaceFragment } from '../src/render/rocky/rockyShaders';

describe('星空の見え方の調整（ユーザーの要望 2026-12-12）', () => {
  it('既定はシェーダーの値が 0（設定しない実験は今までと同じ絵）', () => {
    expect(skyTuneVector(SKY_TUNE_DEFAULT)).toEqual([0, 0, 0, 0]);
    expect(skyCatalogUniforms.uSkyTune.value.toArray()).toEqual([0, 0, 0, 0]);
  });
  it('範囲に収め、数でない値は元の値のまま', () => {
    const t = clampSkyTune({ starMag: 10, starSize: 0.1, milkyWay: Number.NaN, contrast: -1 });
    expect(t).toEqual({ starMag: SKY_TUNE_RANGES.starMag[1], starSize: SKY_TUNE_RANGES.starSize[0], milkyWay: 1, contrast: 0 });
    expect(clampSkyTune(SKY_TUNE_PHOTO)).toEqual(SKY_TUNE_PHOTO);
  });
  it('天の川の倍率：コントラスト 0 なら一様、正なら明るい所ほど強く（上限 8 倍）', () => {
    const flat = { ...SKY_TUNE_DEFAULT, milkyWay: 2 };
    expect(milkyWayTuneFactor(0.001, flat)).toBe(2);
    expect(milkyWayTuneFactor(1, flat)).toBe(2);
    const c = { ...SKY_TUNE_DEFAULT, contrast: 1 };
    expect(milkyWayTuneFactor(SKY_TUNE_CONTRAST_REF, c)).toBeCloseTo(1, 9);
    expect(milkyWayTuneFactor(SKY_TUNE_CONTRAST_REF / 4, c)).toBeCloseTo(0.25, 9);
    expect(milkyWayTuneFactor(100, c)).toBe(8);
  });
  it('シェーダーは uSkyTune を星表の星・天の川・点の惑星に使う', () => {
    expect(GLSL_SKYFIELD).toContain('uniform vec4 uSkyTune;');
    expect(GLSL_SKYFIELD).toMatch(/uSkyTune\.z/);
    expect(GLSL_SKYFIELD).toMatch(/uSkyTune\.x/);
    const src = rockySurfaceFragment('temperate', 'sky');
    const fn = src.slice(src.indexOf('vec3 sf_pointBodies'), src.indexOf('vec3 sf_fireball'));
    expect(fn).toContain('uSkyTune');
  });
});
