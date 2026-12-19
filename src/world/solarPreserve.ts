import type { BodySpec } from './bodies';
import type { SceneBody, SceneDoc, SceneRail, Vec3 } from './scene';

export interface CustomBodySnapshot {
  id: number;
  spec: BodySpec;
  position: Vec3;
  velocity: Vec3;
  /** 編集種別 */
  kind: 'moved' | 'added' | 'replaced';
  /** 置換前の元の天体名（replace で名前が変わった場合に元天体を照合するため） */
  originalName?: string;
}

export interface SolarCustomEdits {
  /** 移動・追加・置換された天体のスナップショット */
  bodies: readonly CustomBodySnapshot[];
  /** 削除された元天体の名前 */
  removedNames: ReadonlySet<string>;
  /** 基準となる天体（立っている天体や注視天体）の旧位置・旧速度と名前（相対配置の保持用） */
  anchor?: { name: string; position: Vec3; velocity: Vec3; wasMoved: boolean };
  /** 旧太陽の位置・速度（太陽中心オフセット用） */
  sun?: { position: Vec3; velocity: Vec3 };
}

function sub3(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
}

function add3(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];
}

function dist3(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
}

/**
 * 太陽系の日時再構築時（solarDate / solarGroup）に、ユーザーが移動・追加・置換・削除した天体を新しいドキュメントへ引き継ぐ。
 * 移動・置換した天体は rails（軌道データ固定）から外して位置が戻らないようにする。
 */
export function mergeCustomEditsIntoSolarDoc(
  doc: SceneDoc,
  edits: SolarCustomEdits,
): { doc: SceneDoc; idMap: Map<number, number> } {
  const bodies: SceneBody[] = doc.bodies.map((b) => ({
    spec: { ...b.spec },
    position: [...b.position],
    velocity: [...b.velocity],
  }));
  let rails: SceneRail[] = doc.rails ? doc.rails.map((r) => ({ ...r })) : [];
  const idMap = new Map<number, number>();
  const detachedFromRails = new Set<number>();

  const newSun = bodies.find((b) => b.spec.name === 'Sun');
  const newAnchor = edits.anchor ? bodies.find((b) => b.spec.name === edits.anchor!.name) : undefined;
  const oldSunPos: Vec3 = edits.sun ? edits.sun.position : [0, 0, 0];
  const oldSunVel: Vec3 = edits.sun ? edits.sun.velocity : [0, 0, 0];
  const newSunPos: Vec3 = newSun ? newSun.position : [0, 0, 0];
  const newSunVel: Vec3 = newSun ? newSun.velocity : [0, 0, 0];

  const relocate = (oldPos: Vec3, oldVel: Vec3, isAnchorSelf: boolean): { position: Vec3; velocity: Vec3 } => {
    if (!isAnchorSelf && edits.anchor && !edits.anchor.wasMoved && newAnchor) {
      const dAnchor = dist3(oldPos, edits.anchor.position);
      const dAnchorSun = edits.sun ? dist3(edits.anchor.position, edits.sun.position) : Infinity;
      if (dAnchor < 0.25 * dAnchorSun) {
        return {
          position: add3(newAnchor.position, sub3(oldPos, edits.anchor.position)),
          velocity: add3(newAnchor.velocity, sub3(oldVel, edits.anchor.velocity)),
        };
      }
    }
    return {
      position: add3(newSunPos, sub3(oldPos, oldSunPos)),
      velocity: add3(newSunVel, sub3(oldVel, oldSunVel)),
    };
  };

  // A. 削除された天体を除く
  if (edits.removedNames.size > 0) {
    for (let i = bodies.length - 1; i >= 0; i--) {
      if (edits.removedNames.has(bodies[i]!.spec.name)) {
        detachedFromRails.add(bodies[i]!.spec.id);
        bodies.splice(i, 1);
      }
    }
  }

  let nextId = bodies.reduce((m, b) => Math.max(m, b.spec.id), 0) + 1;

  // B. 移動・置換した天体を反映（元の天体が見つかればその場で差し替え、rails から外す）
  for (const entry of edits.bodies) {
    if (entry.kind === 'added') continue;
    const lookupName = entry.originalName ?? entry.spec.name;
    const isAnchorSelf = !!edits.anchor && lookupName === edits.anchor.name;
    const { position, velocity } = relocate(entry.position, entry.velocity, isAnchorSelf);
    const existing = lookupName ? bodies.find((b) => b.spec.name === lookupName) : undefined;
    if (existing) {
      existing.spec = { ...entry.spec, id: existing.spec.id } as BodySpec;
      existing.position = position;
      existing.velocity = velocity;
      detachedFromRails.add(existing.spec.id);
      idMap.set(entry.id, existing.spec.id);
    } else {
      const assignedId = nextId++;
      bodies.push({
        spec: { ...entry.spec, id: assignedId } as BodySpec,
        position,
        velocity,
      });
      idMap.set(entry.id, assignedId);
    }
  }

  // C. 追加した天体を末尾に足す
  for (const entry of edits.bodies) {
    if (entry.kind !== 'added') continue;
    const isAnchorSelf = !!edits.anchor && entry.spec.name === edits.anchor.name;
    const { position, velocity } = relocate(entry.position, entry.velocity, isAnchorSelf);
    const assignedId = nextId++;
    bodies.push({
      spec: { ...entry.spec, id: assignedId } as BodySpec,
      position,
      velocity,
    });
    idMap.set(entry.id, assignedId);
  }

  const survivingIds = new Set(bodies.map((b) => b.spec.id));
  if (rails.length > 0) {
    rails = rails.filter((r) => !detachedFromRails.has(r.id) && survivingIds.has(r.id) && survivingIds.has(r.parent));
  }

  const merged: SceneDoc = {
    ...doc,
    bodies,
  };
  if (rails.length > 0) {
    merged.rails = rails;
  } else {
    delete merged.rails;
  }
  return { doc: merged, idMap };
}
