/**
 * プリセット total-solar-eclipse（ADR 0029）の初期値を作る：npx tsx scripts/genEclipsePreset.ts
 *
 * 太陽（1 M☉・4.6 Gyr）を原点、地球を −z に 1 au（円軌道、赤道傾斜 23.44°・1 恒星日 23.9345 h）。
 * 月は近地点（地球の中心から 363,300 km、相対速度 1.082 km/s、順行）。
 * 時刻 T_MID [s] に、地表に立つ観測者（緯度 35°・目の高さ 50 m、rockyStandPose）から見て月の中心が太陽の中心に重なるように置き、
 * 速度 + 加速度の 2 次で時刻 0 へ戻す。最後に World で前へ進めて最も深い時刻を確かめ、ずれを月の位置で 2 回直す。
 */
import { writeFileSync } from 'node:fs';
import { eclipseVisibility } from '../src/physics/eclipse';
import { ROCKY_STAND_LAT_DEG, closeViewParams, rockyEyeHeight, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, KM, KM_PER_S_PER_UNIT, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

// 確認用に環境変数 T_MID・RATE・OUT で変えられる（既定がプリセット）
const T_MID = Number(process.env.T_MID ?? 600); // [s]
const RATE = Number(process.env.RATE ?? 1);
const OUT = process.env.OUT ?? 'src/data/scenes/total-solar-eclipse.json';
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const MOON_MASS = 0.0123000371 * EARTH_MASS;
const MOON_R = 1737.4 * KM;
const MOON_D = 363300 * KM;
const MOON_V = 1.082 / KM_PER_S_PER_UNIT;

type V = [number, number, number];
const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V) => Math.hypot(...a);
const nrm = (a: V): V => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function doc(sunMass: number, earth: { p: V; v: V }, moon: { p: V; v: V }, view: object) {
  return {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { id: 1, name: '', class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      { id: 2, name: '', class: 'planet', mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: ROT_H, ring: 0, obliquityDeg: OBLIQUITY, position: earth.p, velocity: earth.v },
      { id: 3, name: '', class: 'planet', mass: MOON_MASS, radius: MOON_R, flattening: 0, rotationHours: 655.72, ring: 0, obliquityDeg: 0, position: moon.p, velocity: moon.v },
    ],
    gravity: { onePN: true },
    view,
    time: { log10Rate: RATE },
    standOn: 2,
    _sunMass: sunMass,
  };
}

const w0 = new World();
w0.load(parseScene(doc(1, { p: [0, 0, -AU], v: [0, 0, 0] }, { p: [0, 0, -AU + MOON_D], v: [0, 0, 0] }, { focus: 2, distance: 1 })));
const sunMass = w0.bodies[0].derived.mass;
const sunR = w0.bodies[0].derived.radius;
const tMid = T_MID / T0_SECONDS;

// 時刻 T_MID の地球と観測者
const vE = Math.sqrt((sunMass + EARTH_MASS + MOON_MASS) / AU);
const eMid: V = [0, 0, -AU];
const eVel: V = [-vE, 0, 0];
const spinMid = (2 * Math.PI * T_MID) / (ROT_H * 3600);
const pose = rockyStandPose(OBLIQUITY, spinMid, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 50 / 6371000);
const obsMid = add(eMid, pose.pos as V);
const u = nrm(sub([0, 0, 0], obsMid));
// |obs + u d − E| = MOON_D を d について解く
const o = pose.pos as V;
const b = o[0] * u[0] + o[1] * u[1] + o[2] * u[2];
const d = -b + Math.sqrt(b * b - (len(o) ** 2 - MOON_D ** 2));
let mMid = add(obsMid, u, d);
const mRel = sub(mMid, eMid);
const mVel = add(eVel, nrm(cross([0, 1, 0], mRel)), MOON_V);

function back(p: V, v: V, acc: V): { p: V; v: V } {
  // 時刻 tMid から 0 へ：p0 = p − v t + a t²/2、v0 = v − a t
  return { p: add(add(p, v, -tMid), acc, 0.5 * tMid * tMid), v: add(v, acc, -tMid) };
}
const accSun = (p: V): V => { const r = len(p); return [(-sunMass * p[0]) / r ** 3, (-sunMass * p[1]) / r ** 3, (-sunMass * p[2]) / r ** 3]; };
const accMoonOnEarth = (e: V, m: V): V => { const dd = sub(m, e); const r = len(dd); return [(MOON_MASS * dd[0]) / r ** 3, (MOON_MASS * dd[1]) / r ** 3, (MOON_MASS * dd[2]) / r ** 3]; };

// 視線は T_MID / 2 の太陽（始めから皆既まで、太陽が視野の中に収まるように）
const poseV = rockyStandPose(OBLIQUITY, spinMid / 2, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 50 / 6371000);
const uv = nrm(sub([0, 0, 0], add(eMid, poseV.pos as V)));
const dotv = (a: V, b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const az = Math.atan2(dotv(uv, poseV.east), dotv(uv, poseV.north));
const el = Math.asin(dotv(uv, poseV.up));
const view = { focus: 2, distance: 0.05, yawDeg: +((az * 180) / Math.PI).toFixed(3), elevationDeg: +((el * 180) / Math.PI).toFixed(3), fovDeg: 8 };

function build(moonMid: V) {
  const e0 = back(eMid, eVel, add(accSun(eMid), accMoonOnEarth(eMid, moonMid)));
  const dm = sub(eMid, moonMid);
  const r = len(dm);
  const m0 = back(moonMid, mVel, add(accSun(moonMid), [(EARTH_MASS * dm[0]) / r ** 3, (EARTH_MASS * dm[1]) / r ** 3, (EARTH_MASS * dm[2]) / r ** 3]));
  return doc(sunMass, e0, m0, view);
}

// World で進めて、T_MID での観測者から見た月の中心と太陽の中心のずれを測り、月の位置を直す
function miss(raw: ReturnType<typeof build>): { off: V; vis: number[] } {
  const w = new World();
  w.load(parseScene(raw));
  const vis: number[] = [];
  const steps = 900;
  let off: V = [0, 0, 0];
  for (let i = 0; i <= steps; i++) {
    const t = (i * 2) / T0_SECONDS;
    if (i > 0) w.advance(2 / T0_SECONDS);
    void t;
    const eb = w.body(2)!;
    const ep = w.position(2) as V;
    const spin = closeViewParams(eb.spec, eb.derived, w.time * T0_SECONDS).rocky!.spin;
    const ps = rockyStandPose(OBLIQUITY, spin, ROCKY_STAND_LAT_DEG, eb.derived.radius, rockyEyeHeight(eb.derived));
    const obs = add(ep, ps.pos as V);
    const sp = w.position(1) as V;
    const mp = w.position(3) as V;
    vis.push(eclipseVisibility(obs, sp, sunR, mp, MOON_R));
    if (i * 2 === Math.max(T_MID, 0)) {
      // 観測者から太陽への線に対する月の中心の垂直なずれ
      const us = nrm(sub(sp, obs));
      const dm = sub(mp, obs);
      const along = dm[0] * us[0] + dm[1] * us[1] + dm[2] * us[2];
      off = sub(dm, [us[0] * along, us[1] * along, us[2] * along]);
    }
  }
  return { off, vis };
}

let raw = build(mMid);
for (let k = 0; k < 3; k++) {
  const { off } = miss(raw);
  console.log(`iter ${k}: miss ${(len(off) / KM).toFixed(3)} km`);
  mMid = sub(mMid, off);
  raw = build(mMid);
}
const { vis } = miss(raw);
const total = vis.filter((v) => v === 0).length * 2;
const first = vis.findIndex((v) => v === 0) * 2;
console.log(`sunR ${sunR}, vis(0) ${vis[0].toFixed(4)}, totality starts ${first} s, lasts ${total} s, az ${view.yawDeg} el ${(el * 180) / Math.PI}`);
const { _sunMass, ...rest } = raw;
void _sunMass;
// 晴れた空（日食を見る日の想定）。既定の雲の量 0.5 では太陽が雲に隠れやすい
const out = { ...rest, display: { cloudAmount: 0 } };
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
