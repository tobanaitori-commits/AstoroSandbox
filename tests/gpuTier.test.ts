import { describe, expect, it } from 'vitest';
import { classifyGpu, initialQuality, qualityForGpu } from '../src/core/gpuTier';

describe('classifyGpu（WebGL の RENDERER 文字列から GPU の種類を推定）', () => {
  const cases: [string, ReturnType<typeof classifyGpu>][] = [
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (NVIDIA, Quadro P2000 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (AMD, AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)', 'discrete'],
    ['ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max, Unspecified Version)', 'discrete'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 'integrated'],
    ['Mali-G78', 'mobile'],
    ['Adreno (TM) 650', 'mobile'],
    ['Apple GPU', 'unknown'],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'software'],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', 'software'],
    ['', 'unknown'],
  ];
  for (const [s, want] of cases) {
    it(`${s || '(空)'} → ${want}`, () => expect(classifyGpu(s)).toBe(want));
  }
});

describe('qualityForGpu・initialQuality', () => {
  it('単体 GPU は High、内蔵と不明は Medium、携帯とソフトウェアは Low', () => {
    expect(qualityForGpu('discrete')).toBe('high');
    expect(qualityForGpu('integrated')).toBe('medium');
    expect(qualityForGpu('unknown')).toBe('medium');
    expect(qualityForGpu('mobile')).toBe('low');
    expect(qualityForGpu('software')).toBe('low');
  });
  it('保存した選択が正しければそれを優先、壊れていれば GPU から', () => {
    expect(initialQuality('ultra', 'integrated')).toEqual({ quality: 'ultra', source: 'saved' });
    expect(initialQuality('bogus', 'discrete')).toEqual({ quality: 'high', source: 'gpu' });
    expect(initialQuality(null, 'unknown')).toEqual({ quality: 'medium', source: 'gpu' });
  });
});
