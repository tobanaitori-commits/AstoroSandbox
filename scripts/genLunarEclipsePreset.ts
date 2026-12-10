/**
 * プリセット total-lunar-eclipse（ADR 0038）の初期値を作る：npx tsx scripts/genLunarEclipsePreset.ts
 *
 * total-solar-eclipse と同じ太陽・地球（−z に 1 au、円軌道）。月（平均距離 384,400 km、相対速度 1.022 km/s、順行）を、
 * 時刻 T_MID [s] に地球の影の軸から北へ OFF_KM ずれた所に置き、速度 + 加速度の 2 次で時刻 0 へ戻す。
 * World で進めて影の軸にいちばん近づく時刻を測り、ずれを月の軌道に沿って 2 回直す。
 * 観測者は T_MID に月が南の空の高い所に見える地点（月の真下から北へ 25°）。
 */
import { writeFileSync } from 'node:fs';
import { closeViewParams, rockyStandPose, siteFromDirection } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, KM, KM_PER_S_PER_UNIT, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

const T_MID = 4000; // [s]
const OFF_KM = 1500;
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const MOON_MASS = 0.0123000371 * EARTH_MASS;
const MOON_R = 1737.4 * KM;
const MOON_D = 384400 * KM;
const MOON_V = 1.022 / KM_PER_S_PER_UNIT;
const OUT = 'src/data/scenes/total-lunar-eclipse.json';

type V = [number, number, number];
const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V) => Math.hypot(...a);
const nrm = (a: V): V => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function doc(earth: { p: V; v: V }, moon: { p: V; v: V }, extra: object) {
  return {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      { id: 2, name: 'Earth', class: 'planet', mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: ROT_H, ring: 0, obliquityDeg: OBLIQUITY, position: earth.p, velocity: earth.v },
      { id: 3, name: 'Moon', class: 'planet', mass: MOON_MASS, radius: MOON_R, flattening: 0, rotationHours: 655.72, ring: 0, obliquityDeg: 0, position: moon.p, velocity: moon.v },
    ],
    gravity: { onePN: true },
    time: { log10Rate: 1 },
    // 晴れた夜（雲は夜は暗い影になり、月と星を隠す）
    display: { cloudAmount: 0 },
    standOn: 2,
    ...extra,
  };
}

const w0 = new World();
w0.load(parseScene(doc({ p: [0, 0, -AU], v: [0, 0, 0] }, { p: [0, 0, -AU - MOON_D], v: [0, 0, 0] }, { view: { focus: 2, distance: 1 } })));
const sunMass = w0.bodies[0].derived.mass;
const tMid = T_MID / T0_SECONDS;
const vE = Math.sqrt((sunMass + EARTH_MASS + MOON_MASS) / AU);
const eMid: V = [0, 0, -AU];
const eVel: V = [-vE, 0, 0];

const back = (p: V, v: V, acc: V) => ({ p: add(add(p, v, -tMid), acc, 0.5 * tMid * tMid), v: add(v, acc, -tMid) });
const accSun = (p: V): V => { const r = len(p); return [(-sunMass * p[0]) / r ** 3, (-sunMass * p[1]) / r ** 3, (-sunMass * p[2]) / r ** 3]; };
const pull = (from: V, to: V, m: number): V => { const d = sub(to, from); const r = len(d); return [(m * d[0]) / r ** 3, (m * d[1]) / r ** 3, (m * d[2]) / r ** 3]; };

function build(moonMid: V, extra: object) {
  const mRel = sub(moonMid, eMid);
  const mVel = add(eVel, nrm(cross([0, 1, 0], mRel)), MOON_V);
  const e0 = back(eMid, eVel, add(accSun(eMid), pull(eMid, moonMid, MOON_MASS)));
  const m0 = back(moonMid, mVel, add(accSun(moonMid), pull(moonMid, eMid, EARTH_MASS)));
  return doc(e0, m0, extra);
}

/** 月の中心と地球の影の軸の距離 [km] の時刻ごとの値 */
function track(raw: object): { t: number; d: number; along: number }[] {
  const w = new World();
  w.load(parseScene(raw));
  const out: { t: number; d: number; along: number }[] = [];
  for (let i = 0; i <= 2 * T_MID; i += 20) {
    if (i > 0) w.advance(20 / T0_SECONDS);
    const s = w.position(1) as V, e = w.position(2) as V, m = w.position(3) as V;
    const ax = nrm(sub(e, s));
    const dm = sub(m, e);
    const al = dot(dm, ax);
    out.push({ t: i, d: len(sub(dm, [ax[0] * al, ax[1] * al, ax[2] * al])) / KM, along: al });
  }
  return out;
}

let mMid: V = add(eMid, [0, OFF_KM * KM, -MOON_D]);
let raw = build(mMid, {});
for (let k = 0; k < 3; k++) {
  const tr = track(raw);
  const best = tr.reduce((a, b) => (b.d < a.d ? b : a));
  console.log(`iter ${k}: closest ${best.d.toFixed(0)} km at ${best.t} s`);
  // 影の軸にいちばん近づく時刻が遅れた分だけ、月を軌道に沿って先へ（影の動きは無視）
  const vdir = nrm(cross([0, 1, 0], sub(mMid, eMid)));
  mMid = add(mMid, vdir, ((best.t - T_MID) / T0_SECONDS) * MOON_V);
  raw = build(mMid, {});
}

// 観測者：T_MID に月の真下の地点から北へ 25°
const w = new World();
w.load(parseScene(raw));
const eb = w.body(2)!;
const spinMid = closeViewParams(eb.spec, eb.derived, T_MID).rocky!.spin;
const sub0 = siteFromDirection(OBLIQUITY, spinMid, nrm(sub(mMid, eMid)));
const site = { latDeg: +Math.min(80, sub0.latDeg + 25).toFixed(2), lonDeg: +sub0.lonDeg.toFixed(2), altitudeM: 50 };
// 視線：時刻 0 の月
const spin0 = closeViewParams(eb.spec, eb.derived, 0).rocky!.spin;
const pose = rockyStandPose(OBLIQUITY, spin0, site.latDeg, EARTH_RADIUS, 50 / 6371000, site.lonDeg);
const obs = add(w.position(2) as V, pose.pos as V);
const um = nrm(sub(w.position(3) as V, obs));
const az = Math.atan2(dot(um, pose.east), dot(um, pose.north));
const el = Math.asin(dot(um, pose.up));
const view = { focus: 2, distance: 0.05, yawDeg: +((az * 180) / Math.PI).toFixed(3), elevationDeg: +((el * 180) / Math.PI).toFixed(3), fovDeg: 6 };
raw = build(mMid, { view, site });
const tr = track(raw);
const umbraKm = 4696;
const total = tr.filter((p) => p.d + MOON_R / KM < umbraKm).map((p) => p.t);
console.log(`site ${JSON.stringify(site)}, az ${view.yawDeg} el ${view.elevationDeg}; totality ${total[0]}–${total[total.length - 1]} s; d(0) ${tr[0].d.toFixed(0)} km`);
writeFileSync(OUT, JSON.stringify(raw, null, 2) + '\n');
