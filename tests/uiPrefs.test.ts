import { describe, expect, it } from 'vitest';
import { parseDetail } from '../src/ui/uiPrefs';

describe('かんたん／くわしく（ADR 0057 §13）', () => {
  it('既定は「かんたん」、覚えた値があればそれ', () => {
    expect(parseDetail(null)).toBe('simple');
    expect(parseDetail('detailed')).toBe('detailed');
    expect(parseDetail('simple')).toBe('simple');
    expect(parseDetail('garbage')).toBe('simple');
  });
});
