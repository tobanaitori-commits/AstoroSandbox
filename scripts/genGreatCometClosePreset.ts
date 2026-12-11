/**
 * 目標シーン comet-great-close（ADR 0044 §6、6D-5）の初期値を作る：npx tsx scripts/genGreatCometClosePreset.ts
 *
 * 架空の大彗星が地球から 0.015 au（約 220 万 km、月の距離の約 6 倍）を通る。最接近の距離は、記録の上で最も地球に近づいた
 * レクセル彗星（D/1770 L1、1770-07-01、0.0151 au）に合わせた [OBSERVED の距離・ほかは ILLUSTRATIVE]。
 * - 太陽・地球はネオワイズのときの位置・速度（genCometPresets.ts と同じ JPL Horizons の値）、月は新月の向き（夜空を明るくしない）に
 *   平均距離 384 400 km・地球に対する円軌道の速さ
 * - 彗星は近日点距離 0.7 au の放物線で近日点の後。最接近の時刻 T_ca に、北緯 35° の観測地から見て太陽の方位から AZ_FROM_SUN・
 *   高度 EL の向き、地心距離 0.015 au に置き、軌道面の傾きは地球に対する相対速度が視線に垂直（そこで最も近い）になるように選ぶ
 * - その状態から sandbox の N 体（1PN）で START_BEFORE_H 時間戻した所を時刻 0 にする。地球の自転の位相は時刻 0 で太陽の高度が SUN_EL_START
 * 核の半径 10 km・H = 3・塵の割合 0.6（大きめの彗星）。
 */
import { writeFileSync } from 'node:fs';
import { ROCKY_STAND_LAT_DEG, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { parseScene, serializeScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, KM, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

type V = [number, number, number];
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const DELTA_AU = 0.0151;
const Q_AU = 0.7;
const AZ_FROM_SUN = 60;
const EL = 45;
const START_BEFORE_H = 1.5;
const SUN_EL_START = -18;
const MOON_MASS = 0.0123000371 * EARTH_MASS;
const MOON_DIST = 384_400 * KM;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nrm = (a: V): V => scl(a, 1 / Math.hypot(...a));
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const EARTH_P: V = [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5];
const EARTH_V: V = [1.550383941401024e-2, 6.790556513303445e-3, -8.947714761739627e-7];
const eP: V = [EARTH_P[0] * AU, EARTH_P[2] * AU, -EARTH_P[1] * AU];
const eV: V = scl([EARTH_V[0], EARTH_V[2], -EARTH_V[1]], (AU * T0_SECONDS) / 86400);

const poseAt = (spinDeg: number) => rockyStandPose(OBLIQUITY, (spinDeg * Math.PI) / 180, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
const sunEl = (spinDeg: number, earth: V) => {
  const pose = poseAt(spinDeg);
  const su = nrm(sub([0, 0, 0], add(earth, pose.pos)));
  return { el: (Math.asin(dot(su, pose.up)) * 180) / Math.PI, west: dot(su, pose.east) < 0 };
};

// 時刻 0 の自転角：夕方（太陽が西）で太陽の高度が SUN_EL_START
let spin0 = 0;
let err = Infinity;
for (let i = 0; i < 360000; i++) {
  const sd = i / 1000;
  const s = sunEl(sd, eP);
  if (!s.west) continue;
  if (Math.abs(s.el - SUN_EL_START) < err) {
    err = Math.abs(s.el - SUN_EL_START);
    spin0 = sd;
  }
}
const spinCa = spin0 + (360 * START_BEFORE_H) / ROT_H;

// 最接近の時の彗星の向き（地球の位置は時刻 0 とほぼ同じ：1.5 時間で 16 万 km、向きの差 0.01°）
const pose = poseAt(spinCa);
const obs = add(eP, pose.pos);
const su = nrm(sub([0, 0, 0], obs));
const az = Math.atan2(dot(su, pose.east), dot(su, pose.north)) + (AZ_FROM_SUN * Math.PI) / 180;
const el = (EL * Math.PI) / 180;
const u = add(add(scl(pose.north, Math.cos(el) * Math.cos(az)), scl(pose.east, Math.cos(el) * Math.sin(az))), scl(pose.up, Math.sin(el)));
const cP = add(obs, scl(u, DELTA_AU * AU));
// 放物線の速度（G = M☉ = 1）：軌道面の傾き tl を、(v_c − v_E)·u = 0 になるように選ぶ（近日点の後、遠ざかる）
const r = Math.hypot(...cP);
const rh = nrm(cP);
const vmag = Math.sqrt(2 / r);
const vt = Math.sqrt(2 * Q_AU * AU) / r;
const vr = Math.sqrt(vmag * vmag - vt * vt);
const t0 = nrm(sub([0, 1, 0], scl(rh, rh[1])));
const b0 = cross(rh, t0);
const vAt = (tl: number): V => add(scl(rh, vr), scl(add(scl(t0, Math.cos(tl)), scl(b0, Math.sin(tl))), vt));
const f = (tl: number) => dot(sub(vAt(tl), eV), u);
let tl = NaN;
// 根は 2 つ。地球に対する速さが小さい方（空をゆっくり横切る）を選ぶ
for (let k = 0; k < 3600; k++) {
  const a = (k / 3600) * 2 * Math.PI;
  const b = ((k + 1) / 3600) * 2 * Math.PI;
  if (f(a) * f(b) <= 0) {
    let lo = a;
    let hi = b;
    for (let it = 0; it < 60; it++) {
      const m = (lo + hi) / 2;
      if (f(lo) * f(m) <= 0) hi = m;
      else lo = m;
    }
    const cand = (lo + hi) / 2;
    if (!Number.isFinite(tl) || Math.hypot(...sub(vAt(cand), eV)) < Math.hypot(...sub(vAt(tl), eV))) tl = cand;
  }
}
if (!Number.isFinite(tl)) throw new Error('no tilt makes the relative velocity perpendicular');
const cV = vAt(tl);

const w = new World({ onePN: true });
const sun = w.add({ class: 'star', name: 'Sun', initialMass: 1, ageYr: 4.6e9 }, { point: [0, 0, 0], normal: [0, 1, 0] }, 'rest');
const earth = w.add(
  { class: 'planet', name: 'Earth', mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: ROT_H, ring: 0, obliquityDeg: OBLIQUITY, spinPhaseDeg: 0, poleLonDeg: 90 },
  { point: eP, normal: [0, 1, 0] },
  'rest',
);
// 月：新月の向き（地球から太陽の方へ）、黄道面の円軌道（順行）
const toSun = nrm(sub([0, 0, 0], eP));
const mP = add(eP, scl(toSun, MOON_DIST));
const mDir = nrm(cross([0, 1, 0], toSun));
const mV = add(eV, scl(mDir, -Math.sqrt((EARTH_MASS + MOON_MASS) / MOON_DIST)));
const moon = w.add({ class: 'planet', name: 'Moon', mass: MOON_MASS, radius: 1737.4 * KM, flattening: 0, rotationHours: 655.72, ring: 0, obliquityDeg: 1.54, spinPhaseDeg: 0, poleLonDeg: 90 }, { point: mP, normal: [0, 1, 0] }, 'rest');
const comet = w.add({ class: 'comet', name: 'Great Comet (fictional)', radiusKm: 10, absMag: 3, activityN: 4, dust: 0.6 }, { point: cP, normal: [0, 1, 0] }, 'rest');
if (!sun.ok || !earth.ok || !moon.ok || !comet.ok) throw new Error('place failed');
w.setMotion(earth.id, eP, eV);
w.setMotion(moon.id, mP, mV);
w.setMotion(comet.id, cP, cV);
w.advance(-(START_BEFORE_H * 3600) / T0_SECONDS);
if (w.events.length > 0) throw new Error('unexpected event');
const doc = w.toScene();
const eb = doc.bodies.find((b) => b.spec.id === earth.id)!;
if (eb.spec.class === 'planet') eb.spec.spinPhaseDeg = +(spin0 % 360).toFixed(3);
// 時刻 0 の観測地から見た彗星の向きへ視線
const e0 = eb.position as V;
const c0 = doc.bodies.find((b) => b.spec.id === comet.id)!.position as V;
const p0 = poseAt(spin0);
const uc = nrm(sub(c0, add(e0, p0.pos)));
const azC = (Math.atan2(dot(uc, p0.east), dot(uc, p0.north)) * 180) / Math.PI;
const elC = (Math.asin(dot(uc, p0.up)) * 180) / Math.PI;
doc.view = { focus: earth.id, distance: 0.05, yawDeg: +azC.toFixed(2), elevationDeg: +Math.max(elC, 15).toFixed(2), fovDeg: 100 };
doc.standOn = earth.id;
doc.display = { ...(doc.display ?? {}), cloudAmount: 0 } as typeof doc.display;
// 1 実秒で 2 分（1.5 時間後の最接近まで 45 秒）
doc.time = { log10Rate: Math.log10(120) };
const json = JSON.stringify(serializeScene(doc), null, 2) + '\n';
if (parseScene(JSON.parse(json)).bodies.length !== 4) throw new Error('parse');
writeFileSync('src/data/scenes/comet-great-close.json', json);
const rel = sub(cV, eV);
console.log(
  `spin0 ${spin0.toFixed(3)}°, tilt ${((tl * 180) / Math.PI).toFixed(1)}°, r ${(r / AU).toFixed(4)} au, v_rel ${(Math.hypot(...rel) * 436.7).toFixed(1)} km/s, ` +
    `start: comet az ${azC.toFixed(1)} el ${elC.toFixed(1)}, Δ0 ${(Math.hypot(...sub(c0, e0)) / AU).toFixed(4)} au`,
);
