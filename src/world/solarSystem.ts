/**
 * 日時を指定した太陽系（ADR 0040）。three.js 非依存。
 *
 * - 位置・速度：Astronomy Engine（Don Cross、MIT。惑星は VSOP87、月は ELP 系の簡約、冥王星は数値積分、ガリレオ衛星は L1.2）の
 *   太陽系の重心に対する値（BaryState。ガリレオ衛星は JupiterMoons の木星中心の値に木星を足す）[ESTABLISHED：天体暦、角度で約 1′]。
 *   赤道 J2000（EQJ）→ 黄道 J2000（Rotation_EQJ_ECL）→ sandbox の座標 (X, Z, −Y)、単位は R☉ と R☉/t₀。
 * - 質量：GM [km³/s²] の太陽との比（JPL DE440 の値。土星・天王星・海王星・冥王星は衛星を含む系の値。木星はガリレオ衛星を別に置くので本体だけ）。
 * - 半径・扁平率：IAU WGCCRE 2015（岩石の天体は平均半径、扁平率 0。ガス惑星は赤道半径と扁平率）。地球はほかのプリセットと同じ 6,371 km。
 * - 自転：周期は恒星時の自転周期。自転軸と自転角は IAU WGCCRE 2015（Astronomy Engine の RotationAxis）。
 *   地球だけは日付の天の北極（歳差・章動、Rotation_EQD_EQJ）とグリニッジの向き（ObserverVector：グリニッジ恒星時、ΔT を含む）から決める。
 *   逆行の自転（金星・天王星・冥王星）は、右ねじの向きの北極（IAU の北極の反対）を自転軸にして正の向きに回す。
 *   ガリレオ衛星は木星の自転軸、経度 0 が木星を向く（潮汐固定）[APPROXIMATION]。
 *   自転軸は時刻 0 の向きに固定（歳差は日付を選び直せば入る）[APPROXIMATION]。
 * - 土星の環あり。太陽は 1 M☉・46 億年の恒星（MIST）。
 * - ほかの衛星（groups.satellites、ADR 0042）：火星・土星・天王星・海王星・冥王星の衛星 19 個を、軌道のデータで動く天体（rails）として
 *   親の惑星に付ける（JPL の平均要素を Horizons に合わせたもの、ephem.ts）。重力を及ぼさない。自転は公転と同期、経度 0 が親を向く
 *   [APPROXIMATION]（ヒペリオンの不規則な自転・フェーベの速い自転は入れない）。
 * - 準惑星・小惑星（groups.small）・彗星（groups.comets）：Horizons の元期の状態から 2 体問題で日時へ進めた位置・速度（smallBodies.ts）に置き、
 *   N 体で動かす。準惑星・小惑星は planet の種類（GM がなければ密度 2 g/cm³ の質量、自転軸は黄道の北 [ILLUSTRATIVE]）、
 *   彗星は comet の種類（核の半径、全光度 M1・K1 → absMag・n）。
 * - 探査機（groups.probes）：Horizons の軌跡の表（rails の track、太陽に対して）の範囲の日時だけ、probe の種類で入れる。
 * - 人工衛星（groups.artificial）：地球のまわりの kepler（ISS・ハッブル・天宮は作った日の前後 45 日、ひまわり 9 号は運用の期間）だけ、probe の種類で入れる。
 */
import * as A from 'astronomy-engine';
import { siteFromDirection } from '../render/sandbox/closeRouting';
import { ARTIFICIAL, PROBES, SATELLITES, artificialRailKey, probeRail, probeRailKey, satelliteRailKey } from './ephem';
import { railInRange, railState } from './rails';
import { SMALL_BODIES, smallBodyHelioState } from './smallBodies';
import type { SceneView } from './scene';
import { AU, KM, T0_SECONDS } from './units';

/** 天体の並び（ID = 添え字 + 1） */
export const SOLAR_SYSTEM_IDS = ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'io', 'europa', 'ganymede', 'callisto', 'saturn', 'uranus', 'neptune', 'pluto'] as const;
export type SolarBodyKey = (typeof SOLAR_SYSTEM_IDS)[number];

/** 太陽の GM [km³/s²]（DE440） */
const GM_SUN = 132712440041.279;

type JovianMoon = 'io' | 'europa' | 'ganymede' | 'callisto';

interface PlanetDef {
  name: string;
  /** Astronomy Engine の天体（ガリレオ衛星は undefined） */
  body?: A.Body;
  gm: number;
  radiusKm: number;
  flattening: number;
  /** 恒星時の自転周期 [h]（逆行も正の値） */
  rotationHours: number;
  /** 環の種類（ADR 0095）：0 なし・1 土星型・2 木星型・3 天王星型・4 海王星型 */
  ring: 0 | 1 | 2 | 3 | 4;
  retrograde?: boolean;
}

/** 惑星・衛星の諸元（GM：DE440、半径：IAU WGCCRE 2015、自転周期：同、ガリレオ衛星は公転周期と同じ） */
const PLANETS: Record<Exclude<SolarBodyKey, 'sun'>, PlanetDef> = {
  mercury: { name: 'Mercury', body: A.Body.Mercury, gm: 22031.868551, radiusKm: 2439.4, flattening: 0, rotationHours: 1407.509, ring: 0 },
  venus: { name: 'Venus', body: A.Body.Venus, gm: 324858.592, radiusKm: 6051.8, flattening: 0, rotationHours: 5832.444, ring: 0, retrograde: true },
  earth: { name: 'Earth', body: A.Body.Earth, gm: 398600.435507, radiusKm: 6371, flattening: 0, rotationHours: 23.9345, ring: 0 },
  moon: { name: 'Moon', body: A.Body.Moon, gm: 4902.800118, radiusKm: 1737.4, flattening: 0, rotationHours: 655.72, ring: 0 },
  mars: { name: 'Mars', body: A.Body.Mars, gm: 42828.375214, radiusKm: 3389.5, flattening: 0, rotationHours: 24.6229, ring: 0 },
  jupiter: { name: 'Jupiter', body: A.Body.Jupiter, gm: 126686531.9, radiusKm: 71492, flattening: 0.06487, rotationHours: 9.925, ring: 2 },
  io: { name: 'Io', gm: 5959.9155, radiusKm: 1821.5, flattening: 0, rotationHours: 42.4561, ring: 0 },
  europa: { name: 'Europa', gm: 3202.7121, radiusKm: 1560.8, flattening: 0, rotationHours: 85.2288, ring: 0 },
  ganymede: { name: 'Ganymede', gm: 9887.8328, radiusKm: 2631.2, flattening: 0, rotationHours: 171.7092, ring: 0 },
  callisto: { name: 'Callisto', gm: 7179.2834, radiusKm: 2410.3, flattening: 0, rotationHours: 400.5364, ring: 0 },
  saturn: { name: 'Saturn', body: A.Body.Saturn, gm: 37940584.8418, radiusKm: 60268, flattening: 0.09796, rotationHours: 10.6562, ring: 1 },
  uranus: { name: 'Uranus', body: A.Body.Uranus, gm: 5794556.4, radiusKm: 25559, flattening: 0.02293, rotationHours: 17.24, ring: 3, retrograde: true },
  neptune: { name: 'Neptune', body: A.Body.Neptune, gm: 6836527.10058, radiusKm: 24764, flattening: 0.01708, rotationHours: 16.11, ring: 4 },
  pluto: { name: 'Pluto', body: A.Body.Pluto, gm: 975.5, radiusKm: 1188.3, flattening: 0, rotationHours: 153.2928, ring: 0, retrograde: true },
};

type V = [number, number, number];

const ECL = A.Rotation_EQJ_ECL();
/** 赤道 J2000 → 黄道 J2000（標準の向き） */
const eqjToEcl = (x: number, y: number, z: number, t: A.AstroTime): V => {
  const v = A.RotateVector(ECL, new A.Vector(x, y, z, t));
  return [v.x, v.y, v.z];
};
/** 黄道 J2000（標準）→ sandbox の座標 */
const toSandbox = (v: V, k = 1): V => [v[0] * k, v[2] * k, -v[1] * k];
const POS_K = AU;
const VEL_K = (AU * T0_SECONDS) / 86400;

/** 自転軸（黄道 J2000 の標準の向きの単位ベクトル）→ 傾き [deg] と黄経 [deg] */
function axisAngles(n: V): { obliquityDeg: number; poleLonDeg: number } {
  const l = Math.hypot(n[0], n[1], n[2]);
  return {
    obliquityDeg: (Math.acos(Math.max(-1, Math.min(1, n[2] / l))) * 180) / Math.PI,
    poleLonDeg: (((Math.atan2(n[1], n[0]) * 180) / Math.PI) % 360 + 360) % 360,
  };
}

/** 赤道 J2000 の北極 N と自転角 W [deg] から本初子午線の向き（IAU：N の赤道と ICRF の赤道の昇交点 Q から W） */
function primeMeridian(n: A.Vector, wDeg: number): V {
  let qx = -n.y;
  let qy = n.x;
  const ql = Math.hypot(qx, qy) || 1;
  qx /= ql;
  qy /= ql;
  // N × Q（Q の z は 0）
  const px = -n.z * qy;
  const py = n.z * qx;
  const pz = n.x * qy - n.y * qx;
  const w = (wDeg * Math.PI) / 180;
  return [Math.cos(w) * qx + Math.sin(w) * px, Math.cos(w) * qy + Math.sin(w) * py, Math.sin(w) * pz];
}

export interface SolarSystemExtra {
  view?: SceneView;
  standOn?: number;
  site?: { latDeg: number; lonDeg: number; altitudeM: number; landscape?: string };
  display?: Record<string, unknown>;
  time?: { log10Rate: number };
  /** 入れる天体の組（既定はすべて） */
  groups?: SolarGroups;
}

/** 日時を指定した太陽系に足す天体の組（ADR 0042） */
export interface SolarGroups {
  satellites?: boolean;
  small?: boolean;
  comets?: boolean;
  probes?: boolean;
  artificial?: boolean;
}

export const SOLAR_GROUP_KEYS = ['satellites', 'small', 'comets', 'probes', 'artificial'] as const;

/** GM がない小天体の質量の仮定の密度 [kg/m³] */
const SMALL_BODY_DENSITY = 2000;
const G_KM = 6.6743e-20;

/** 日時 date（UTC）の太陽系のシーン（parseScene に渡す生の JSON） */
export function solarSystemScene(date: Date, extra: SolarSystemExtra = {}): Record<string, unknown> {
  const t = A.MakeTime(date);
  const state = new Map<SolarBodyKey, { p: V; v: V }>();
  const bary = (k: SolarBodyKey, b: A.Body) => {
    const s = A.BaryState(b, t);
    state.set(k, { p: eqjToEcl(s.x, s.y, s.z, t), v: eqjToEcl(s.vx, s.vy, s.vz, t) });
  };
  bary('sun', A.Body.Sun);
  for (const k of SOLAR_SYSTEM_IDS) {
    if (k === 'sun') continue;
    const b = PLANETS[k].body;
    if (b !== undefined) bary(k, b);
  }
  const jm = A.JupiterMoons(t);
  const jup = state.get('jupiter')!;
  for (const k of ['io', 'europa', 'ganymede', 'callisto'] as JovianMoon[]) {
    const s = jm[k];
    const p = eqjToEcl(s.x, s.y, s.z, t);
    const v = eqjToEcl(s.vx, s.vy, s.vz, t);
    state.set(k, { p: [jup.p[0] + p[0], jup.p[1] + p[1], jup.p[2] + p[2]], v: [jup.v[0] + v[0], jup.v[1] + v[1], jup.v[2] + v[2]] });
  }

  const jupAxis = A.RotationAxis(A.Body.Jupiter, t).north;
  const bodies: Record<string, unknown>[] = [];
  SOLAR_SYSTEM_IDS.forEach((k, i) => {
    const st = state.get(k)!;
    const position = toSandbox(st.p, POS_K);
    const velocity = toSandbox(st.v, VEL_K);
    if (k === 'sun') {
      bodies.push({ id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9, position, velocity });
      return;
    }
    const d = PLANETS[k];
    // 自転軸（右ねじの北）と本初子午線（どちらも赤道 J2000）
    let north: V;
    let pm: V;
    if (k === 'earth') {
      const n = A.RotateVector(A.Rotation_EQD_EQJ(t), new A.Vector(0, 0, 1, t));
      north = [n.x, n.y, n.z];
      const g = A.ObserverVector(t, new A.Observer(0, 0, 0), false);
      pm = [g.x, g.y, g.z];
    } else if (d.body !== undefined) {
      const ax = A.RotationAxis(d.body, t);
      north = [ax.north.x, ax.north.y, ax.north.z];
      pm = primeMeridian(ax.north, ax.spin);
      if (d.retrograde) north = [-north[0], -north[1], -north[2]];
    } else {
      // ガリレオ衛星：木星の自転軸、経度 0 が木星を向く
      north = [jupAxis.x, jupAxis.y, jupAxis.z];
      const rel = A.JupiterMoons(t)[k as JovianMoon];
      pm = [-rel.x, -rel.y, -rel.z];
    }
    const nEcl = eqjToEcl(north[0], north[1], north[2], t);
    const { obliquityDeg, poleLonDeg } = axisAngles(nEcl);
    const pmEcl = eqjToEcl(pm[0], pm[1], pm[2], t);
    // 時刻 0 に経度 0 の地点が本初子午線の向きにある自転角
    const spin0 = siteFromDirection(obliquityDeg, 0, toSandbox(pmEcl), poleLonDeg).lonDeg;
    bodies.push({
      id: i + 1,
      name: d.name,
      class: 'planet',
      mass: d.gm / GM_SUN,
      radius: d.radiusKm * KM,
      flattening: d.flattening,
      rotationHours: d.rotationHours,
      ring: d.ring,
      obliquityDeg: +obliquityDeg.toFixed(6),
      poleLonDeg: +poleLonDeg.toFixed(6),
      spinPhaseDeg: +(((spin0 % 360) + 360) % 360).toFixed(6),
      position,
      velocity,
    });
  });
  const rails: { id: number; key: string; parent: number }[] = [];
  const groups = extra.groups ?? {};
  let nextId = SOLAR_SYSTEM_IDS.length + 1;
  if (groups.satellites !== false) {
    const ms = date.getTime();
    for (const sat of SATELLITES) {
      const parentKey = sat.parent as SolarBodyKey;
      const pd = PLANETS[parentKey as Exclude<SolarBodyKey, 'sun'>];
      const parent = state.get(parentKey);
      const rel = railState(sat.rail, ms);
      if (!pd?.body || !parent || !rel) continue;
      const id = nextId++;
      const pPos = toSandbox(parent.p, POS_K);
      const pVel = toSandbox(parent.v, VEL_K);
      // 自転軸は親の惑星の向き（右ねじの北）、経度 0 が親を向く。自転周期 = 公転周期
      const ax = A.RotationAxis(pd.body, t).north;
      let north: V = [ax.x, ax.y, ax.z];
      if (pd.retrograde) north = [-north[0], -north[1], -north[2]];
      const { obliquityDeg, poleLonDeg } = axisAngles(eqjToEcl(north[0], north[1], north[2], t));
      const spin0 = siteFromDirection(obliquityDeg, 0, [-rel.pos[0], -rel.pos[1], -rel.pos[2]], poleLonDeg).lonDeg;
      bodies.push({
        id,
        name: sat.name,
        class: 'planet',
        mass: sat.gm / GM_SUN,
        radius: sat.radiusKm * KM,
        flattening: 0,
        rotationHours: (360 / sat.rail.nDegPerDay) * 24,
        ring: 0,
        obliquityDeg: +obliquityDeg.toFixed(6),
        poleLonDeg: +poleLonDeg.toFixed(6),
        spinPhaseDeg: +(((spin0 % 360) + 360) % 360).toFixed(6),
        position: [pPos[0] + rel.pos[0], pPos[1] + rel.pos[1], pPos[2] + rel.pos[2]],
        velocity: [pVel[0] + rel.vel[0], pVel[1] + rel.vel[1], pVel[2] + rel.vel[2]],
      });
      rails.push({ id, key: satelliteRailKey(sat), parent: solarBodyId(parentKey) });
    }
  }
  const sun = state.get('sun')!;
  for (const sb of SMALL_BODIES) {
    const isComet = sb.kind === 'comet';
    if (isComet ? groups.comets === false : groups.small === false) continue;
    const h = smallBodyHelioState(sb, date.getTime());
    if (!h) continue;
    const id = nextId++;
    const position = toSandbox([sun.p[0] + h.pos[0], sun.p[1] + h.pos[1], sun.p[2] + h.pos[2]], POS_K);
    const velocity = toSandbox([sun.v[0] + h.vel[0], sun.v[1] + h.vel[1], sun.v[2] + h.vel[2]], VEL_K);
    if (isComet) {
      const n = sb.k1 !== null ? sb.k1 / 2.5 : 4;
      bodies.push({
        id,
        name: sb.name,
        class: 'comet',
        radiusKm: sb.radiusKm,
        absMag: sb.m1 ?? 10,
        activityN: Math.max(2, Math.min(6, n)),
        dust: sb.dust ?? 0.5,
        position,
        velocity,
      });
    } else {
      const gm = sb.gm ?? G_KM * (4 / 3) * Math.PI * sb.radiusKm ** 3 * 1e9 * SMALL_BODY_DENSITY;
      bodies.push({
        id,
        name: sb.name,
        class: 'planet',
        mass: gm / GM_SUN,
        radius: sb.radiusKm * KM,
        flattening: 0,
        rotationHours: sb.rotationHours ?? 12,
        ring: 0,
        obliquityDeg: 0,
        poleLonDeg: 90,
        spinPhaseDeg: 0,
        position,
        velocity,
      });
    }
  }
  if (groups.probes !== false) {
    const ms = date.getTime();
    const sPos = toSandbox(sun.p, POS_K);
    const sVel = toSandbox(sun.v, VEL_K);
    for (const pr of PROBES) {
      const rel = railState(probeRail(pr), ms);
      if (!rel) continue;
      const id = nextId++;
      bodies.push({
        id,
        name: pr.name,
        class: 'probe',
        position: [sPos[0] + rel.pos[0], sPos[1] + rel.pos[1], sPos[2] + rel.pos[2]],
        velocity: [sVel[0] + rel.vel[0], sVel[1] + rel.vel[1], sVel[2] + rel.vel[2]],
      });
      rails.push({ id, key: probeRailKey(pr), parent: 1 });
    }
  }
  if (groups.artificial !== false) {
    const ms = date.getTime();
    const earth = state.get('earth')!;
    const ePos = toSandbox(earth.p, POS_K);
    const eVel = toSandbox(earth.v, VEL_K);
    for (const a of ARTIFICIAL) {
      if (!railInRange(a.rail, ms)) continue;
      const rel = railState(a.rail, ms)!;
      const id = nextId++;
      bodies.push({
        id,
        name: a.name,
        class: 'probe',
        position: [ePos[0] + rel.pos[0], ePos[1] + rel.pos[1], ePos[2] + rel.pos[2]],
        velocity: [eVel[0] + rel.vel[0], eVel[1] + rel.vel[1], eVel[2] + rel.vel[2]],
      });
      rails.push({ id, key: artificialRailKey(a), parent: solarBodyId('earth') });
    }
  }
  const { groups: _g, ...rest } = extra;
  return {
    format: 'astrosandbox-scene',
    version: 1,
    bodies,
    gravity: { onePN: true },
    epoch: date.toISOString(),
    ...(rails.length > 0 ? { rails } : {}),
    ...rest,
  };
}

/** シーンの ID（地球・月など） */
export const solarBodyId = (k: SolarBodyKey): number => SOLAR_SYSTEM_IDS.indexOf(k) + 1;
