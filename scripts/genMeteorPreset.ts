/**
 * プリセット meteor-geminids（ADR 0030）の初期値を作る：npx tsx scripts/genMeteorPreset.ts
 *
 * 太陽（1 M☉・4.6 Gyr）と地球（1 au の円軌道、赤道傾斜 23.44°・1 恒星日 23.9345 h）。地球はふたご座流星群の極大
 * （太陽黄経 λ☉ = 262.2°、12 月 14 日ごろ）の位置。観測地は北緯 35°、放射点が東の空の高さ 約 55°（南中の約 2 時間 20 分前）に見える経度。
 * 放射点は meteorShower.streamEncounter でファエトンの軌道から計算した値。観測の日付ではない。
 */
import { writeFileSync } from 'node:fs';
import { AU_KM, GEMINIDS, GM_SUN_KM3_S2, streamEncounter, toSandbox } from '../src/physics/meteorShower';
import { closeViewParams, rockyStandPose, siteFromDirection } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, KM_PER_S_PER_UNIT } from '../src/world/units';
import { World } from '../src/world/world';

const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const LAT = 35;
const HOUR_ANGLE_DEG = -35;
const OUT = 'src/data/scenes/meteor-geminids.json';
const D = Math.PI / 180;

const L = (GEMINIDS.peakSolarLongitude + 180) * D;
const vKms = Math.sqrt(GM_SUN_KM3_S2 / AU_KM);
const posKm = [AU_KM * Math.cos(L), AU_KM * Math.sin(L), 0];
const velKms = [-vKms * Math.sin(L), vKms * Math.cos(L), 0];
const enc = streamEncounter(GEMINIDS, GM_SUN_KM3_S2, posKm, velKms);
const radiant = toSandbox(enc.radiant);

const earthPos = toSandbox([AU * Math.cos(L), AU * Math.sin(L), 0]);
const earthVel = toSandbox(velKms.map((x) => x / KM_PER_S_PER_UNIT));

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
    // 晴れた夜、流星の数は 10 倍（×1 が実際の数）
    display: { cloudAmount: 0, meteorBoost: 10 },
    standOn: 2,
    ...extra,
  };
}

const w = new World();
w.load(parseScene(doc({ view: { focus: 2, distance: 1 } })));
const eb = w.body(2)!;
const spin0 = closeViewParams(eb.spec, eb.derived, 0).rocky!.spin;
const sub = siteFromDirection(OBLIQUITY, spin0, radiant);
const lon = ((sub.lonDeg + HOUR_ANGLE_DEG + 540) % 360) - 180;
const site = { latDeg: LAT, lonDeg: +lon.toFixed(2), altitudeM: 50 };
const pose = rockyStandPose(OBLIQUITY, spin0, LAT, EARTH_RADIUS, 50 / 6371000, site.lonDeg);
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const az = Math.atan2(dot(radiant, pose.east), dot(radiant, pose.north));
const el = Math.asin(dot(radiant, pose.up));
const sunDir = [-earthPos[0], -earthPos[1], -earthPos[2]].map((x) => x / AU);
const sunEl = Math.asin(dot(sunDir, pose.up));
const view = { focus: 2, distance: 0.05, yawDeg: +((az * 180) / Math.PI).toFixed(2), elevationDeg: 35, fovDeg: 100 };
console.log(`radiant dec ${(sub.latDeg).toFixed(1)}, site ${JSON.stringify(site)}, radiant az ${(az / D).toFixed(1)} el ${(el / D).toFixed(1)}, sun el ${(sunEl / D).toFixed(1)}, vg ${enc.vg.toFixed(1)}`);
writeFileSync(OUT, JSON.stringify(doc({ view, site }), null, 2) + '\n');
