/**
 * シーンのパーマリンク用の符号（ADR 0017 §2.5）。three.js 非依存。
 *
 * 短い形の JSON：{"v":1,"p":onePN(0|1),"f":focus,"d":distance,"b":[[id,"略号",name,…パラメータ,x,y,z,vx,vy,vz],…]}
 * を UTF-8 にして base64url（=なし）にする。数は有効数字 10 桁。単位系は scene.ts と同じ太陽単位（位置 R☉、速度 R☉/t₀、質量 M☉）。
 * 読み取りは parseScene を通す（範囲に収め、知らない種類・壊れた要素は捨てる）。壊れた符号は null。例外は投げない。
 */
import type { BodyClass } from './bodies';
import { parseScene, serializeScene, type SceneDoc } from './scene';

/** これより長い符号は読まない（URL の長さの目安。天体 32 個でも約 6,000 文字） */
export const SCENE_CODE_MAX_LENGTH = 12000;

const ABBR: Record<BodyClass, string> = {
  black_hole: 'bh',
  star: 'st',
  neutron_star: 'ns',
  white_dwarf: 'wd',
  planet: 'pl',
  probe: 'pr',
};
const CLASS_OF: Record<string, BodyClass> = Object.fromEntries(Object.entries(ABBR).map(([k, v]) => [v, k as BodyClass]));

/** 種類ごとのパラメータの並び */
const PARAMS: Record<BodyClass, readonly string[]> = {
  black_hole: ['mass', 'spin'],
  star: ['initialMass', 'ageYr'],
  neutron_star: ['mass', 'radiusKm'],
  white_dwarf: ['mass'],
  planet: ['mass', 'radius'],
  probe: [],
};

const r10 = (x: number) => Number(x.toPrecision(10));

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function encodeSceneCode(doc: SceneDoc): string {
  const b = doc.bodies.map(({ spec, position, velocity }) => {
    const rec = spec as unknown as Record<string, number>;
    return [
      spec.id,
      ABBR[spec.class],
      spec.name,
      ...PARAMS[spec.class].map((k) => r10(rec[k])),
      ...position.map(r10),
      ...velocity.map(r10),
    ];
  });
  const short: Record<string, unknown> = { v: 1, p: doc.gravity.onePN ? 1 : 0, b };
  if (doc.view) {
    short.f = doc.view.focus;
    short.d = r10(doc.view.distance);
  }
  return toBase64Url(JSON.stringify(short));
}

export function decodeSceneCode(code: string): SceneDoc | null {
  if (typeof code !== 'string' || code.length === 0 || code.length > SCENE_CODE_MAX_LENGTH) return null;
  const text = fromBase64Url(code);
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.b)) return null;
  const bodies: Record<string, unknown>[] = [];
  for (const e of r.b) {
    if (!Array.isArray(e) || e.length < 9) continue;
    const cls = CLASS_OF[String(e[1])];
    if (!cls) continue;
    const keys = PARAMS[cls];
    if (e.length !== 3 + keys.length + 6) continue;
    const body: Record<string, unknown> = { id: e[0], class: cls, name: e[2] };
    keys.forEach((k, i) => (body[k] = e[3 + i]));
    const o = 3 + keys.length;
    body.position = e.slice(o, o + 3);
    body.velocity = e.slice(o + 3, o + 6);
    bodies.push(body);
  }
  const full: Record<string, unknown> = { format: 'astrosandbox-scene', version: 1, bodies, gravity: { onePN: r.p !== 0 } };
  if (typeof r.d === 'number') full.view = { focus: r.f ?? null, distance: r.d };
  return parseScene(full);
}

/** シーン JSON の文字列（ファイルの読み込み）→ SceneDoc。形式が違えば null */
export function parseSceneText(text: string): SceneDoc | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || (raw as Record<string, unknown>).format !== 'astrosandbox-scene') return null;
  return parseScene(raw);
}

/** シーン JSON の文字列（ファイルの書き出し） */
export function sceneToText(doc: SceneDoc): string {
  return `${JSON.stringify(serializeScene(doc), null, 2)}\n`;
}
