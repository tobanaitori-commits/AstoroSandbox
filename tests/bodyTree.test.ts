import { describe, expect, it } from 'vitest';
import { buildBodyTree, defaultHiddenIds, type TreeInput } from '../src/ui/bodyTree';

const row = (id: number, cls: TreeInput['cls'], mass: number, parentId: number | null): TreeInput => ({ id, cls, mass, parentId });

describe('天体の一覧の木（ユーザーの要望 2026-12-12）', () => {
  const rows: TreeInput[] = [
    row(1, 'star', 1, null),
    row(2, 'planet', 3e-6, 1), // 地球
    row(3, 'planet', 3.7e-8, 2), // 月
    row(4, 'planet', 9.5e-4, 1), // 木星
    row(5, 'planet', 4.5e-8, 4), // イオ
    row(6, 'planet', 7.35e-9, 1), // 冥王星（準惑星）
    row(10, 'planet', 1.3e-10, 1), // ベスタ（小惑星）
    row(7, 'comet', 1e-16, 1),
    row(8, 'probe', 0, 1),
    row(9, 'probe', 0, 2), // ISS
  ];
  const tree = buildBodyTree(rows);
  it('親のない天体が根、子は種類の組に分かれる', () => {
    expect(tree.map((n) => n.id)).toEqual([1]);
    expect(tree[0]!.groups.map((g) => g.key)).toEqual(['planets', 'dwarfs', 'small', 'comets', 'probes']);
    expect(tree[0]!.groups[0]!.nodes.map((n) => n.id)).toEqual([2, 4]);
  });
  it('惑星の子は衛星・人工衛星の順に並ぶ（惑星を回る探査機は人工衛星、ADR 0055 追記 5）', () => {
    const earth = tree[0]!.groups[0]!.nodes[0]!;
    expect(earth.groups.map((g) => g.key)).toEqual(['moons', 'artificial']);
    expect(earth.groups.flatMap((g) => g.nodes.map((n) => n.id))).toEqual([3, 9]);
  });
  it('恒星を回る探査機は探査機の組', () => {
    expect(tree[0]!.groups.find((g) => g.key === 'probes')!.nodes.map((n) => n.id)).toEqual([8]);
    expect(tree[0]!.groups.some((g) => g.key === 'artificial')).toBe(false);
  });
  it('衛星（月）を回る探査機も人工衛星', () => {
    const t = buildBodyTree([row(1, 'star', 1, null), row(2, 'planet', 3e-6, 1), row(3, 'planet', 3.7e-8, 2), row(4, 'probe', 0, 3)]);
    const moon = t[0]!.groups[0]!.nodes[0]!.groups[0]!.nodes[0]!;
    expect(moon.groups.map((g) => g.key)).toEqual(['artificial']);
  });
  it('親が見つからない（輪になる）ときも落ちずに根に出す', () => {
    const t = buildBodyTree([row(1, 'planet', 1e-6, 2), row(2, 'planet', 1e-6, 1)]);
    expect(t.map((n) => n.id).sort()).toEqual([1, 2]);
  });
});

describe('既定で隠す組（ユーザーの要望 2026-12-12、ADR 0055 追記 6）', () => {
  it('小惑星・彗星・探査機・人工衛星を隠し、惑星・衛星・準惑星は出す', () => {
    const rows: TreeInput[] = [
      row(1, 'star', 1, null),
      row(2, 'planet', 3e-6, 1), // 地球
      row(3, 'planet', 3.7e-8, 2), // 月
      row(6, 'planet', 7.35e-9, 1), // 冥王星（準惑星）
      row(11, 'planet', 5.4e-18, 6), // 冥王星の小さな衛星（衛星なので出す）
      row(10, 'planet', 1.3e-10, 1), // ベスタ（小惑星）
      row(7, 'comet', 1e-16, 1),
      row(8, 'probe', 0, 1),
      row(9, 'probe', 0, 2), // ISS
    ];
    expect([...defaultHiddenIds(rows)].sort((a, b) => a - b)).toEqual([7, 8, 9, 10]);
  });
});
