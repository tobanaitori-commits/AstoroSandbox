/**
 * シーン JSON（ADR 0016 §2.5）。単位系は太陽単位（units.ts）：位置 R☉、速度 R☉/t₀、質量 M☉。
 * 読み込み（parseScene）は形式を確かめ、範囲外の値は収め、知らない種類・壊れた要素は捨てる。
 */
import { BODY_CLASSES, clampSpec, type BodyClass, type BodySpec } from './bodies';

export type Vec3 = [number, number, number];

export interface SceneBody {
  spec: BodySpec;
  position: Vec3;
  velocity: Vec3;
}

export interface SceneDoc {
  format: 'astrosandbox-scene';
  version: 1;
  bodies: SceneBody[];
  gravity: { onePN: boolean };
  /** 開いたときのカメラ（任意） */
  view?: { focus: number | null; distance: number };
}

export function emptyScene(): SceneDoc {
  return { format: 'astrosandbox-scene', version: 1, bodies: [], gravity: { onePN: true } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function vec(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null;
}

const num = (v: unknown) => (finite(v) ? v : Number.NaN);
/** 0／1 の印（JSON では true／false も受け付ける） */
const flagOf = (v: unknown) => (v === true ? 1 : v === false ? 0 : num(v));

function parseSpec(r: Record<string, unknown>, id: number): BodySpec | null {
  const cls = r.class;
  if (typeof cls !== 'string' || !(BODY_CLASSES as readonly string[]).includes(cls)) return null;
  const name = typeof r.name === 'string' ? r.name.slice(0, 40) : '';
  const base = { id, name };
  let s: BodySpec;
  switch (cls as BodyClass) {
    case 'black_hole':
      // disk・diskTiltDeg・jet は 6C で足した（なければ既定：円盤なし・ジェットなし）
      s = { ...base, class: 'black_hole', mass: num(r.mass), spin: num(r.spin), disk: flagOf(r.disk), diskTiltDeg: num(r.diskTiltDeg), jet: flagOf(r.jet) };
      break;
    case 'star':
      s = { ...base, class: 'star', initialMass: num(r.initialMass), ageYr: num(r.ageYr) };
      break;
    case 'neutron_star':
      s = { ...base, class: 'neutron_star', mass: num(r.mass), radiusKm: num(r.radiusKm), spinHz: num(r.spinHz), magneticTiltDeg: num(r.magneticTiltDeg) };
      break;
    case 'white_dwarf':
      s = { ...base, class: 'white_dwarf', mass: num(r.mass) };
      break;
    case 'planet':
      s = { ...base, class: 'planet', mass: num(r.mass), radius: num(r.radius) };
      break;
    case 'probe':
      s = { ...base, class: 'probe' };
      break;
  }
  return clampSpec(s);
}

export function parseScene(raw: unknown): SceneDoc {
  const doc = emptyScene();
  if (!isRecord(raw) || raw.format !== 'astrosandbox-scene' || raw.version !== 1) return doc;
  const seen = new Set<number>();
  if (Array.isArray(raw.bodies)) {
    for (const b of raw.bodies) {
      if (!isRecord(b)) continue;
      const id = b.id;
      if (!finite(id) || !Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      const position = vec(b.position);
      const velocity = vec(b.velocity);
      const spec = parseSpec(b, id);
      if (!spec || !position || !velocity) continue;
      seen.add(id);
      doc.bodies.push({ spec, position, velocity });
    }
  }
  if (isRecord(raw.gravity) && typeof raw.gravity.onePN === 'boolean') doc.gravity.onePN = raw.gravity.onePN;
  if (isRecord(raw.view) && finite(raw.view.distance) && raw.view.distance > 0) {
    const f = raw.view.focus;
    doc.view = { focus: finite(f) && seen.has(f) ? f : null, distance: raw.view.distance };
  }
  return doc;
}

/** JSON に書き出す形（天体はパラメータを平らに並べる） */
export function serializeScene(doc: SceneDoc): Record<string, unknown> {
  return {
    format: doc.format,
    version: doc.version,
    bodies: doc.bodies.map((b) => ({ ...b.spec, position: [...b.position], velocity: [...b.velocity] })),
    gravity: { ...doc.gravity },
    ...(doc.view ? { view: { ...doc.view } } : {}),
  };
}
