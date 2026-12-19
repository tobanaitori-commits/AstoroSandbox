/**
 * シーンのパーマリンク用の符号（ADR 0017 §2.5）。three.js 非依存。
 *
 * 短い形の JSON：{"v":3,"p":onePN(0|1),"f":focus,"d":distance,"y":yawDeg,"e":elevationDeg,"o":fovDeg,"t":log10Rate,"ob":[mode,body,radiusRs,yawDeg,elevationDeg,split(0|1),phaseDeg,surface(0|1)],"ds":{band,toneMapping,grid},"ck":[[kind,body,radiusRs,yawDeg,elevationDeg],…],"so":standOn,"si":[lat,lon,alt,landscape?],"b":[[id,"略号",name,…パラメータ,x,y,z,vx,vy,vz],…]}
 * v2（6C、ADR 0021 §5）で BH に disk・diskTiltDeg・jet、中性子星に spinHz・magneticTiltDeg を足した。
 * v3（6C、ADR 0024 §2.1）で白色矮星に radiusKm・teffK、褐色矮星（bd）、惑星に flattening・rotationHours・ring を足した。
 * v4（ADR 0027 V4）で惑星に obliquityDeg（自転軸の傾き）を足した。
 * v5（ADR 0032）で惑星に spinPhaseDeg（時刻 0 の自転角）、彗星（cm）を足した。
 * v6（ADR 0040）で惑星に poleLonDeg（自転軸の黄経）を足した。日時は "ep"（ISO 8601）。
 * 古い版の符号も読める（足した値は既定）。
 * を UTF-8 にして base64url（=なし）にする。数は有効数字 10 桁。単位系は scene.ts と同じ太陽単位（位置 R☉、速度 R☉/t₀、質量 M☉）。
 * 読み取りは parseScene を通す（範囲に収め、知らない種類・壊れた要素は捨てる）。壊れた符号は null。例外は投げない。
 */
import { COMET_SPLIT_KEYS, PLANET_ATMO_KEYS, PLANET_MAG_KEYS, PLANET_RING_KEYS, type BodyClass } from './bodies';
import { ringDefaults } from '../physics/ringSystems';
import { parseScene, serializeScene, type SceneDoc } from './scene';

/** これより長い符号は読まない（URL の長さの目安。天体 32 個でも約 6,000 文字） */
export const SCENE_CODE_MAX_LENGTH = 64000;

const ABBR: Record<BodyClass, string> = {
  black_hole: 'bh',
  star: 'st',
  neutron_star: 'ns',
  white_dwarf: 'wd',
  brown_dwarf: 'bd',
  planet: 'pl',
  comet: 'cm',
  probe: 'pr',
};
const CLASS_OF: Record<string, BodyClass> = Object.fromEntries(Object.entries(ABBR).map(([k, v]) => [v, k as BodyClass]));

/** 種類ごとのパラメータの並び（v1。褐色矮星はない） */
const PARAMS_V1: Record<BodyClass, readonly string[]> = {
  black_hole: ['mass', 'spin'],
  star: ['initialMass', 'ageYr'],
  neutron_star: ['mass', 'radiusKm'],
  white_dwarf: ['mass'],
  brown_dwarf: [],
  planet: ['mass', 'radius'],
  // 彗星は v5 から（古い版の符号には出てこない）
  comet: ['radiusKm', 'absMag', 'activityN', 'dust'],
  probe: [],
};

/** 種類ごとのパラメータの並び（v2） */
const PARAMS_V2: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V1,
  black_hole: ['mass', 'spin', 'disk', 'diskTiltDeg', 'jet'],
  neutron_star: ['mass', 'radiusKm', 'spinHz', 'magneticTiltDeg'],
};

/** 種類ごとのパラメータの並び（v3、ADR 0024 §2.1） */
const PARAMS_V3: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V2,
  white_dwarf: ['mass', 'radiusKm', 'teffK'],
  brown_dwarf: ['mass', 'radius', 'teffK'],
  planet: ['mass', 'radius', 'flattening', 'rotationHours', 'ring'],
};

/** 種類ごとのパラメータの並び（v4、ADR 0027 V4） */
const PARAMS_V4: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V3,
  planet: ['mass', 'radius', 'flattening', 'rotationHours', 'ring', 'obliquityDeg'],
};

/** 種類ごとのパラメータの並び（v5、ADR 0032：惑星の自転の位相、彗星） */
const PARAMS_V5: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V4,
  planet: ['mass', 'radius', 'flattening', 'rotationHours', 'ring', 'obliquityDeg', 'spinPhaseDeg'],
};

/** 種類ごとのパラメータの並び（v6、ADR 0040：自転軸の黄経） */
const PARAMS_V6: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V5,
  planet: ['mass', 'radius', 'flattening', 'rotationHours', 'ring', 'obliquityDeg', 'spinPhaseDeg', 'poleLonDeg'],
};

/** 種類ごとのパラメータの並び（v7、ADR 0075：彗星の分裂。書いていない値は 0） */
const PARAMS_V7: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V6,
  comet: ['radiusKm', 'absMag', 'activityN', 'dust', ...COMET_SPLIT_KEYS],
};

/** 種類ごとのパラメータの並び（v8、ADR 0076 追記 4：恒星が質量移動で失った質量。書いていない値は 0） */
const PARAMS_V8: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V7,
  star: ['initialMass', 'ageYr', 'massLost'],
};

/** 種類ごとのパラメータの並び（v9：惑星の環の一般化パラメータ。書いていない値は環の種類の既定値、ADR 0095） */
const PARAMS_V9: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V8,
  planet: [...PARAMS_V8.planet, ...PLANET_RING_KEYS],
};

/** 種類ごとのパラメータの並び（v10：惑星の大気・磁場パラメータ。未指定は -1、成分は 0） */
const PARAMS_V10: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V9,
  planet: [...PARAMS_V9.planet, ...PLANET_ATMO_KEYS, 'magField', 'magTiltDeg'],
};

/** 種類ごとのパラメータの並び（v11：オーロラの発生形態 magMode を追加。未指定・自動は 0） */
const PARAMS: Record<BodyClass, readonly string[]> = {
  ...PARAMS_V10,
  planet: [...PARAMS_V9.planet, ...PLANET_ATMO_KEYS, ...PLANET_MAG_KEYS],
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
      ...PARAMS[spec.class].map((k, i) => {
        if (spec.class === 'planet') {
          if (i >= PARAMS_V9.planet.length) {
            return r10(rec[k] ?? (k === 'atmoComp' || k === 'magMode' ? 0 : -1));
          }
          if (i >= PARAMS_V8.planet.length) {
            // 書いていない環の値は環の種類の既定値（ADR 0095。読むときに clampSpec が既定値と同じ値を落とす）
            const d = ringDefaults(spec.ring > 0 ? spec.ring : 1);
            return r10(rec[k] ?? [d.inner, d.outer, d.opacity, d.ice][i - PARAMS_V8.planet.length]);
          }
        }
        return r10(rec[k] ?? 0);
      }),
      ...position.map(r10),
      ...velocity.map(r10),
    ];
  });
  const short: Record<string, unknown> = { v: 11, p: doc.gravity.onePN ? 1 : 0, b };
  // 2.5PN の放射反作用（ADR 0044 §3）
  if (doc.gravity.radiationReaction) short.rr = 1;
  if (doc.view) {
    short.f = doc.view.focus;
    short.d = r10(doc.view.distance);
    // 視点の向き・視野角（任意、ADR 0021 §6）。v2 のまま足す（読まない古い版は無視するだけ）
    if (doc.view.yawDeg !== undefined) short.y = r10(doc.view.yawDeg);
    if (doc.view.elevationDeg !== undefined) short.e = r10(doc.view.elevationDeg);
    if (doc.view.fovDeg !== undefined) short.o = r10(doc.view.fovDeg);
  }
  if (doc.time) short.t = r10(doc.time.log10Rate);
  if (doc.display) short.ds = { ...doc.display };
  if (doc.clocks) short.ck = doc.clocks.map((c) => [c.kind, c.body, r10(c.radiusRs), r10(c.yawDeg), r10(c.elevationDeg)]);
  if (doc.standOn !== undefined) short.so = doc.standOn;
  // 立つ地点（ADR 0033）：[緯度, 経度, 高度 m]
  if (doc.site) {
    const si: (number | string)[] = [r10(doc.site.latDeg), r10(doc.site.lonDeg), r10(doc.site.altitudeM)];
    if (doc.site.landscape) si.push(doc.site.landscape);
    short.si = si;
  }
  // 小惑星の大気突入（ADR 0039）：オブジェクトのまま
  if (doc.impact) short.im = { ...doc.impact };
  if (doc.cme) short.cm = { ...doc.cme };
  if (doc.epoch) short.ep = doc.epoch;
  // 軌道のデータで動く天体（ADR 0042）：[id, キー, 親]
  if (doc.rails) short.rl = doc.rails.map((r) => [r.id, r.key, r.parent]);
  if (doc.observer) {
    const o = doc.observer;
    short.ob = [o.mode, o.body, r10(o.radiusRs), r10(o.yawDeg), r10(o.elevationDeg), o.split ? 1 : 0, r10(o.phaseDeg ?? 0), o.surface ? 1 : 0];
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
  if (
    (r.v !== 1 && r.v !== 2 && r.v !== 3 && r.v !== 4 && r.v !== 5 && r.v !== 6 && r.v !== 7 && r.v !== 8 && r.v !== 9 && r.v !== 10 && r.v !== 11) ||
    !Array.isArray(r.b)
  ) {
    return null;
  }
  const params =
    r.v === 1 ? PARAMS_V1
      : r.v === 2 ? PARAMS_V2
        : r.v === 3 ? PARAMS_V3
          : r.v === 4 ? PARAMS_V4
            : r.v === 5 ? PARAMS_V5
              : r.v === 6 ? PARAMS_V6
                : r.v === 7 ? PARAMS_V7
                  : r.v === 8 ? PARAMS_V8
                    : r.v === 9 ? PARAMS_V9
                      : r.v === 10 ? PARAMS_V10
                        : PARAMS;
  const bodies: Record<string, unknown>[] = [];
  for (const e of r.b) {
    if (!Array.isArray(e) || e.length < 9) continue;
    const cls = CLASS_OF[String(e[1])];
    if (!cls) continue;
    const keys = params[cls];
    if (e.length !== 3 + keys.length + 6) continue;
    const body: Record<string, unknown> = { id: e[0], class: cls, name: e[2] };
    keys.forEach((k, i) => {
      const val = e[3 + i];
      if (cls === 'planet' && i >= PARAMS_V9.planet.length) {
        if (typeof val === 'number' && (k === 'atmoComp' || k === 'magMode' ? val > 0 : val >= 0)) body[k] = val;
      } else {
        body[k] = val;
      }
    });
    const o = 3 + keys.length;
    body.position = e.slice(o, o + 3);
    body.velocity = e.slice(o + 3, o + 6);
    bodies.push(body);
  }
  const full: Record<string, unknown> = { format: 'astrosandbox-scene', version: 1, bodies, gravity: { onePN: r.p !== 0, ...(r.rr === 1 ? { radiationReaction: true } : {}) } };
  if (typeof r.d === 'number') full.view = { focus: r.f ?? null, distance: r.d, yawDeg: r.y, elevationDeg: r.e, fovDeg: r.o };
  if (typeof r.t === 'number') full.time = { log10Rate: r.t };
  if (typeof r.ds === 'object' && r.ds !== null) full.display = r.ds;
  if (typeof r.so === 'number') full.standOn = r.so;
  if (typeof r.im === 'object' && r.im !== null) full.impact = r.im;
  if (typeof r.cm === 'object' && r.cm !== null) full.cme = r.cm;
  if (typeof r.ep === 'string') full.epoch = r.ep;
  if (Array.isArray(r.rl)) full.rails = r.rl.map((x: unknown) => (Array.isArray(x) ? { id: x[0], key: x[1], parent: x[2] } : null));
  if (Array.isArray(r.si)) {
    const [latDeg, lonDeg, altitudeM, landscape] = r.si as unknown[];
    full.site = { latDeg, lonDeg, altitudeM, landscape };
  }
  if (Array.isArray(r.ck)) {
    full.clocks = r.ck.map((c: unknown) => {
      const [kind, body, radiusRs, yawDeg, elevationDeg] = Array.isArray(c) ? c : [];
      return { kind, body, radiusRs, yawDeg, elevationDeg };
    });
  }
  if (Array.isArray(r.ob)) {
    const [mode, body, radiusRs, yawDeg, elevationDeg, split, phaseDeg, surface] = r.ob as unknown[];
    full.observer = { mode, body, radiusRs, yawDeg, elevationDeg, split: split === 1, phaseDeg, surface: surface === 1 };
  }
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
