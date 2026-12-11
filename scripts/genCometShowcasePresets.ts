/**
 * comet-showcase の earth-orbit-comet・surface-comet-tail を sandbox に載せ替えたプリセット（ADR 0044 §5、6D-4）を作る：
 * npx tsx scripts/genCometShowcasePresets.ts
 *
 * comet-showcase と同じ条件：彗星は近日点距離 q = 0.5 au の放物線軌道で近日点を過ぎた所（cometImpact.ts の cometStateAtDistance）、
 * 日心距離 r は earth-orbit-comet が 1 au、surface-comet-tail が 0.8 au（プリセットの sunDistanceAu）。
 * comet-showcase は軌道面だけの 2 次元なので、彗星と地球の位置関係・時刻は見やすいように選んだ [ILLUSTRATIVE]：
 * - 地球は genCometPresets.ts のネオワイズのときと同じ位置・速度（2020-07-15 20:00 TDB、JPL Horizons）
 * - 彗星は観測地（北緯 35°）から見て、太陽の方位から azFromSunDeg・高度 elDeg の向きで、日心距離が r になる所
 * - 軌道面は動径と黄道の北極を含む面から tiltDeg 回す
 * 塵の β は sandbox では固定の扇（cometTail.ts の COMET_DUST_BETAS）。核は comet-showcase の絵に合わせた中くらいの彗星。
 */
import { writeFileSync } from 'node:fs';
import { ROCKY_STAND_LAT_DEG, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { AU, EARTH_MASS, EARTH_RADIUS, T0_SECONDS } from '../src/world/units';

type V = [number, number, number];
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const Q_AU = 0.5;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nrm = (a: V): V => scl(a, 1 / Math.hypot(...a));
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const EARTH_P: V = [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5];
const EARTH_V: V = [1.550383941401024e-2, 6.790556513303445e-3, -8.947714761739627e-7];
const toSandbox = (e: V): V => [e[0] * AU, e[2] * AU, -e[1] * AU];
const velSandbox = (e: V): V => scl([e[0], e[2], -e[1]], (AU * T0_SECONDS) / 86400);

interface Design {
  id: string;
  rAu: number;
  azFromSunDeg: number;
  elDeg: number;
  tiltDeg: number;
  sunElDeg: number;
  /** true：地表に立つ（視野角 fovDeg、視線は彗星の頭から上へ lookUpDeg）。false：地球のまわりのカメラ */
  stand: boolean;
  fovDeg: number;
  lookUpDeg?: number;
  /** 地球のまわりのカメラの距離 [地球半径]・仰角 */
  camEarthRadii?: number;
  camElevationDeg?: number;
  camYawDeg?: number;
  spec: { radiusKm: number; absMag: number; activityN: number; dust: number; name: string };
}

const DESIGNS: Design[] = [
  {
    // comet-showcase earth-orbit-comet：地球の 8 地球半径の所から、地球の横の彗星と尾を見る（彗星の向きから横へ 13° ずらす：地球の見かけの半径は 7.2°）
    id: 'comet-earth-orbit',
    rAu: 1,
    azFromSunDeg: 40,
    elDeg: 15,
    tiltDeg: 25,
    sunElDeg: -20,
    stand: false,
    fovDeg: 50,
    camEarthRadii: 8,
    camElevationDeg: 0,
    camYawDeg: 13,
    // 地心距離 0.03 au と近いので、中くらいの明るさの彗星
    spec: { radiusKm: 3, absMag: 6, activityN: 4, dust: 0.5, name: 'Comet (showcase)' },
  },
  {
    // comet-showcase surface-comet-tail：地表から日没後の西の空の彗星の尾を見る（視野角 75°、視線の仰角 24°）
    id: 'comet-surface-tail',
    rAu: 0.8,
    azFromSunDeg: 30,
    elDeg: 12,
    tiltDeg: 30,
    sunElDeg: -18,
    stand: true,
    fovDeg: 75,
    lookUpDeg: 12,
    spec: { radiusKm: 5, absMag: 4, activityN: 4, dust: 0.55, name: 'Comet (showcase)' },
  },
];

/** 観測地の太陽の高度が sunElDeg になる夕方の自転角 [deg] */
function spinForSunEl(eP: V, sunElDeg: number): number {
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < 360000; i++) {
    const s = (i / 1000) * (Math.PI / 180);
    const pose = rockyStandPose(OBLIQUITY, s, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
    const su = nrm(sub([0, 0, 0], eP));
    if (dot(su, pose.east) > 0) continue;
    const err = Math.abs((Math.asin(dot(su, pose.up)) * 180) / Math.PI - sunElDeg);
    if (err < bestErr) {
      bestErr = err;
      best = i / 1000;
    }
  }
  return best;
}

for (const d of DESIGNS) {
  const eP = toSandbox(EARTH_P);
  const spin = spinForSunEl(eP, d.sunElDeg);
  const pose = rockyStandPose(OBLIQUITY, (spin * Math.PI) / 180, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
  const obs = add(eP, pose.pos);
  const su = nrm(sub([0, 0, 0], obs));
  const az = Math.atan2(dot(su, pose.east), dot(su, pose.north)) + (d.azFromSunDeg * Math.PI) / 180;
  const el = (d.elDeg * Math.PI) / 180;
  const u = add(add(scl(pose.north, Math.cos(el) * Math.cos(az)), scl(pose.east, Math.cos(el) * Math.sin(az))), scl(pose.up, Math.sin(el)));
  // |obs + Δ u| = r の正の根（2 つあれば近い方）
  const r = d.rAu * AU;
  const b = dot(obs, u);
  const disc = b * b - (dot(obs, obs) - r * r);
  if (disc < 0) throw new Error(`${d.id}: no solution`);
  const delta = -b - Math.sqrt(disc) > 0 ? -b - Math.sqrt(disc) : -b + Math.sqrt(disc);
  const cP = add(obs, scl(u, delta));
  // 放物線（G = M☉ = 1）：近日点を過ぎて遠ざかる。|v| = √(2/r)、h = √(2q)
  const rh = nrm(cP);
  const v = Math.sqrt(2 / r);
  const vt = Math.sqrt(2 * Q_AU * AU) / r;
  const vr = Math.sqrt(Math.max(v * v - vt * vt, 0));
  const t0 = nrm(sub([0, 1, 0], scl(rh, rh[1])));
  const b0 = cross(rh, t0);
  const tl = (d.tiltDeg * Math.PI) / 180;
  const cV = add(scl(rh, vr), scl(add(scl(t0, Math.cos(tl)), scl(b0, Math.sin(tl))), vt));
  const doc: Record<string, unknown> = {
    format: 'astrosandbox-scene',
    version: 1,
    bodies: [
      { id: 1, name: 'Sun', class: 'star', initialMass: 1, ageYr: 4.6e9, position: [0, 0, 0], velocity: [0, 0, 0] },
      {
        id: 2,
        name: 'Earth',
        class: 'planet',
        mass: EARTH_MASS,
        radius: EARTH_RADIUS,
        flattening: 0,
        rotationHours: ROT_H,
        ring: 0,
        obliquityDeg: OBLIQUITY,
        spinPhaseDeg: +spin.toFixed(3),
        position: eP,
        velocity: velSandbox(EARTH_V),
      },
      { id: 3, class: 'comet', ...d.spec, position: cP, velocity: cV },
    ],
    gravity: { onePN: true },
    time: { log10Rate: 1 },
    display: { cloudAmount: 0 },
  };
  if (d.stand) {
    const look = ((d.elDeg + (d.lookUpDeg ?? 0)) * Math.PI) / 180;
    const azDeg = (Math.atan2(dot(u, pose.east), dot(u, pose.north)) * 180) / Math.PI;
    doc.view = { focus: 2, distance: 0.05, yawDeg: +azDeg.toFixed(2), elevationDeg: +((look * 180) / Math.PI).toFixed(2), fovDeg: d.fovDeg };
    doc.standOn = 2;
  } else {
    // 地球の中心から見た彗星の向き w の反対側にカメラ（rig：offset = (cos p sin yaw, sin p, cos p cos yaw)）
    const w = nrm(sub(cP, eP));
    const yaw = (Math.atan2(-w[0], -w[2]) * 180) / Math.PI + (d.camYawDeg ?? 0);
    const pitch = (Math.asin(-w[1]) * 180) / Math.PI + (d.camElevationDeg ?? 0);
    doc.view = { focus: 2, distance: (d.camEarthRadii ?? 5) * EARTH_RADIUS, yawDeg: +yaw.toFixed(2), elevationDeg: +pitch.toFixed(2), fovDeg: d.fovDeg };
  }
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  if (parseScene(JSON.parse(json)).bodies.length !== 3) throw new Error('parse');
  writeFileSync(`src/data/scenes/${d.id}.json`, json);
  const elong = (Math.acos(dot(nrm(sub(cP, obs)), su)) * 180) / Math.PI;
  console.log(`${d.id}: spin ${spin.toFixed(3)}°, r ${(Math.hypot(...cP) / AU).toFixed(4)} au, Δ ${(delta / AU).toFixed(4)} au, elongation ${elong.toFixed(1)}°`);
}
