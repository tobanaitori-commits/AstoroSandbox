import { describe, expect, it } from 'vitest';
import type { TelemetryValue } from '../src/core/types';
import { MAX_BODIES } from '../src/world/bodies';
import { readSandboxBodies } from '../src/ui/sandboxState';

describe('sandbox の状態の読み取り', () => {
  it('天体の上限（MAX_BODIES）まで読む（前は 64 個で切れ、今の太陽系の探査機・人工衛星が一覧から落ちていた）', () => {
    const n = 100;
    const s: Record<string, TelemetryValue> = { bodiesCount: n };
    for (let i = 0; i < n; i++) {
      s[`b${i}Id`] = i + 1;
      s[`b${i}Spec`] = JSON.stringify({ id: i + 1, name: `P${i}`, class: i < 70 ? 'planet' : 'probe', mass: 1e-9 });
      s[`b${i}Mass`] = 1e-9;
    }
    const rows = readSandboxBodies(s);
    expect(rows).toHaveLength(n);
    expect(rows.filter((r) => r.spec.class === 'probe')).toHaveLength(30);
    expect(MAX_BODIES).toBeGreaterThanOrEqual(n);
  });
});
