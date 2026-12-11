import type { BodyClass } from '../world/bodies';

/**
 * 天体の一覧を木にする（ユーザーの要望 2026-12-12）：親は影響圏の入れ子（physics/orbitPath.ts の choosePrimaries、
 * 実験が b{i}ParentId で出す）。子は種類の組（惑星・衛星・準惑星と小惑星・彗星・探査機と人工衛星・恒星など）に分ける。
 * 惑星と準惑星の境は質量 1×10⁻⁷ M☉（≈ 0.033 M⊕。水星 0.055 M⊕ と冥王星 0.0022 M⊕ のあいだ）[ILLUSTRATIVE]。
 */
export interface TreeInput {
  id: number;
  cls: BodyClass;
  mass: number;
  parentId: number | null;
}

export type TreeGroupKey = 'stars' | 'planets' | 'moons' | 'dwarfs' | 'small' | 'comets' | 'probes' | 'artificial';

export interface TreeNode {
  id: number;
  groups: { key: TreeGroupKey; nodes: TreeNode[] }[];
}

export const PLANET_MIN_MASS = 1e-7;
/**
 * 準惑星と小惑星の境 3×10⁻¹⁰ M☉（≈ 6×10²⁰ kg）：静水圧平衡の目安で、IAU の準惑星（ケレス 4.7×10⁻¹⁰ 以上、冥王星・エリスなど）と
 * いちばん重い小惑星（ベスタ 1.3×10⁻¹⁰・パラス 1.0×10⁻¹⁰）のあいだ [ILLUSTRATIVE]（ユーザーの指摘 2026-12-12）
 */
export const DWARF_MIN_MASS = 3e-10;
const ORDER: TreeGroupKey[] = ['stars', 'planets', 'moons', 'dwarfs', 'small', 'comets', 'probes', 'artificial'];

function groupOf(child: TreeInput, parent: TreeInput): TreeGroupKey {
  // 惑星・衛星を回る探査機は人工衛星、恒星などを回るものは探査機（ADR 0055 追記 5、ユーザーの要望 2026-12-12）
  if (child.cls === 'probe') return parent.cls === 'planet' ? 'artificial' : 'probes';
  if (child.cls === 'comet') return 'comets';
  if (child.cls === 'planet') {
    if (parent.cls === 'planet') return 'moons';
    return child.mass >= PLANET_MIN_MASS ? 'planets' : child.mass >= DWARF_MIN_MASS ? 'dwarfs' : 'small';
  }
  return 'stars';
}

export function buildBodyTree(rows: readonly TreeInput[]): TreeNode[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  // 親をたどって根に着かない（輪になる）ものは根として扱う
  const reachesRoot = (r: TreeInput): boolean => {
    const seen = new Set<number>();
    let cur: TreeInput | undefined = r;
    while (cur && cur.parentId !== null) {
      if (seen.has(cur.id)) return false;
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
    return true;
  };
  const parentOf = (r: TreeInput): TreeInput | null => {
    if (r.parentId === null || !reachesRoot(r)) return null;
    return byId.get(r.parentId) ?? null;
  };
  const build = (r: TreeInput): TreeNode => {
    const kids = rows.filter((c) => c.id !== r.id && parentOf(c)?.id === r.id);
    const groups = ORDER.map((key) => ({ key, nodes: kids.filter((c) => groupOf(c, r) === key).map(build) })).filter((g) => g.nodes.length > 0);
    return { id: r.id, groups };
  };
  return rows.filter((r) => parentOf(r) === null).map(build);
}
