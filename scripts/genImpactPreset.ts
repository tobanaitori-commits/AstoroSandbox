/**
 * プリセット asteroid-airburst（ADR 0039）の初期値を作る：npx tsx scripts/genImpactPreset.ts
 *
 * チェリャビンスク（2013-02-15）の値（直径 19.5 m・19.16 km/s・突入角 18.3°・3300 kg/m³・強度 1.5 MPa、cometImpact.CHELYABINSK）の小惑星が、
 * 北緯 55.16° の観測者の南 40 km の上空で最も明るくなり、方位 283.5° へ飛ぶ（Popova et al. 2013 の進入の方位 103.5° の逆）。
 * 太陽と地球（1 au の円軌道）、地球は 2 月 15 日ごろ（λ☉ = 326.5°）。観測地の経度は太陽の時角 −40°（地方時 9 時 20 分ごろ）になるように選ぶ。
 * 15 秒後に高さ 100 km へ入る。観測の日付・地点の再現ではない。
 */
import { writeFileSync } from 'node:fs';
import { CHELYABINSK } from '../src/physics/cometImpact';
import { AU_KM, GM_SUN_KM3_S2, toSandbox } from '../src/physics/meteorShower';
import { closeViewParams, rockyStandPose, siteFromDirection } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, KM_PER_S_PER_UNIT } from '../src/world/units';
import { World } from '../src/world/world';

const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const LAT = 55.16;
const SUN_HOUR_ANGLE_DEG = -40;
const LAMBDA_SUN = 326.5;
const OUT = 'src/data/scenes/asteroid-airburst.json';
const D = Math.PI / 180;

const L = (LAMBDA_SUN + 180) * D;
const vKms = Math.sqrt(GM_SUN_KM3_S2 / AU_KM);
const earthPos = toSandbox([AU * Math.cos(L), AU * Math.sin(L), 0]);
const earthVel = toSandbox([-vKms * Math.sin(L), vKms * Math.cos(L), 0].map((x) => x / KM_PER_S_PER_UNIT));
const impact = {
  body: 2,
  t0S: 15,
  azimuthDeg: 180,
  distanceKm: 40,
  headingDeg: 283.5,
  diameterM: CHELYABINSK.diameterM,
  speedKmS: CHELYABINSK.speedKmS,
  entryAngleDeg: CHELYABINSK.entryAngleDeg,
  densityKgM3: CHELYABINSK.densityKgM3,
  strengthPa: CHELYABINSK.tensileStrengthPa,
};

function doc(extra: object) {
  return {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      { id: 2, name: 'Earth', class: 'planet', mass: EARTH_MASS, radius: EARTH_RADIUS, flattening: 0, rotationHours: ROT_H, ring: 0, obliquityDeg: OBLIQUITY, position: earthPos, velocity: earthVel },
    ],
    gravity: { onePN: true },
    time: { log10Rate: 0 },
    display: { cloudAmount: 0 },
    standOn: 2,
    impact,
    ...extra,
  };
}

const w = new World();
w.load(parseScene(doc({ view: { focus: 2, distance: 1 } })));
const eb = w.body(2)!;
const spin0 = closeViewParams(eb.spec, eb.derived, 0).rocky!.spin;
const sunDir = [-earthPos[0] / AU, -earthPos[1] / AU, -earthPos[2] / AU];
const sub = siteFromDirection(OBLIQUITY, spin0, sunDir);
const lon = ((sub.lonDeg + SUN_HOUR_ANGLE_DEG + 540) % 360) - 180;
const site = { latDeg: LAT, lonDeg: +lon.toFixed(2), altitudeM: 50, landscape: 'town' };
const pose = rockyStandPose(OBLIQUITY, spin0, LAT, EARTH_RADIUS, 50 / 6371000, site.lonDeg);
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sunAz = Math.atan2(dot(sunDir, pose.east), dot(sunDir, pose.north)) / D;
const sunEl = Math.asin(dot(sunDir, pose.up)) / D;
const view = { focus: 2, distance: 0.05, yawDeg: 160, elevationDeg: 12, fovDeg: 100 };
console.log(`site ${JSON.stringify(site)}, sun az ${sunAz.toFixed(1)} el ${sunEl.toFixed(1)}`);
writeFileSync(OUT, JSON.stringify(doc({ view, site }), null, 2) + '\n');
