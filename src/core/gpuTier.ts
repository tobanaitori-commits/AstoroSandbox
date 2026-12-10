/**
 * GPU の種類から品質の既定を選ぶ（ADR 0027 §2.1、映像品質トラック V0）。
 * WebGL の RENDERER 文字列（WEBGL_debug_renderer_info が使えればマスクされない名前）からの推定で、確実ではない。
 * ユーザーが選んだ品質は localStorage に保存し、次からはそれを優先する。
 */
import type { QualityPreset } from './types';

export type GpuClass = 'discrete' | 'integrated' | 'mobile' | 'software' | 'unknown';

const QUALITIES: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
export const QUALITY_STORAGE_KEY = 'astrosandbox.quality';

export function classifyGpu(renderer: string): GpuClass {
  const s = renderer.toLowerCase();
  if (!s.trim()) return 'unknown';
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(s)) return 'software';
  if (/mali|adreno|powervr|apple a\d/.test(s)) return 'mobile';
  // Apple M（Pro・Max・Ultra は単体並み、無印は内蔵）
  const m = /apple m\d+( (pro|max|ultra))?/.exec(s);
  if (m) return m[1] ? 'discrete' : 'integrated';
  if (/geforce|rtx|gtx|quadro|tesla|nvidia/.test(s)) return 'discrete';
  if (/intel.*\barc\b|\barc\(tm\)/.test(s)) return 'discrete';
  if (/radeon(\(tm\))? (rx|pro|r9|vii)/.test(s)) return 'discrete';
  if (/intel|iris|uhd|hd graphics|radeon(\(tm\))?( vega \d+)? graphics|vega \d+ graphics/.test(s)) return 'integrated';
  return 'unknown';
}

export function qualityForGpu(c: GpuClass): QualityPreset {
  switch (c) {
    case 'discrete':
      return 'high';
    case 'mobile':
    case 'software':
      return 'low';
    default:
      return 'medium';
  }
}

export function initialQuality(saved: string | null, gpu: GpuClass): { quality: QualityPreset; source: 'saved' | 'gpu' } {
  if (saved && (QUALITIES as readonly string[]).includes(saved)) return { quality: saved as QualityPreset, source: 'saved' };
  return { quality: qualityForGpu(gpu), source: 'gpu' };
}

/** WebGL の RENDERER 文字列（取れなければ空） */
export function rendererString(gl: WebGL2RenderingContext | WebGLRenderingContext): string {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const v = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

export function loadSavedQuality(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(QUALITY_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

export function saveQuality(q: QualityPreset): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(QUALITY_STORAGE_KEY, q);
  } catch {
    // 保存できない環境（プライベートモードなど）は無視
  }
}
