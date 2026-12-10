/**
 * 彗星のプリセット（ADR 0032）を作る：npx tsx scripts/genCometPresets.ts
 *
 * 位置・速度は JPL Horizons のベクトル（太陽中心、黄道 J2000、au・au/day、VEC_TABLE 2）を 2026-12-10 に取得した値：
 *   - 百武彗星 C/1996 B2：1996-03-25 00:00 TDB（地心距離 0.102 au の最接近の頃）
 *   - ネオワイズ彗星 C/2020 F3：2020-07-15 20:00 TDB（北半球の夕方の空）
 * 地球（399）も同じ時刻。sandbox の座標 = (X, Z, −Y)。太陽は原点に静止（太陽の反動は入れない）[APPROXIMATION]。
 * 地表の観測地（北緯 35°・経度 0、ROCKY_STAND_LAT_DEG）の地方恒星時を、地球の自転の位相 spinPhaseDeg で合わせる
 * （観測の日付の実際の地方時ではなく、見やすい時刻を選ぶ。百武は彗星が南中する頃、ネオワイズは日没の約 1 時間後）。
 * 視線（方位・仰角）は彗星の頭へ向ける。
 */
import { writeFileSync } from 'node:fs';
import { ROCKY_STAND_LAT_DEG, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { equatorialFromSandbox, mat3MulVec } from '../src/physics/starCatalog';
import { AU, EARTH_MASS, EARTH_RADIUS, KM_PER_S_PER_UNIT, T0_SECONDS } from '../src/world/units';

type V = [number, number, number];
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const EQ = equatorialFromSandbox();

const toSandbox = (e: V): V => [e[0] * AU, e[2] * AU, -e[1] * AU];
const velSandbox = (e: V): V => {
  const k = (AU * T0_SECONDS) / 86400;
  return [e[0] * k, e[2] * k, -e[1] * k];
};
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = (a: V): V => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 観測地の天頂の赤経 [h]（地方恒星時）が lstH になる自転角 [deg] */
function spinForLst(lstH: number): number {
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < 360000; i++) {
    const s = (i / 1000) * (Math.PI / 180);
    const up = rockyStandPose(OBLIQUITY, s, ROCKY_STAND_LAT_DEG, 1, 0).up;
    const e = mat3MulVec(EQ, up);
    const ra = ((Math.atan2(e[1], e[0]) * 12) / Math.PI + 24) % 24;
    const err = Math.abs(((ra - lstH + 36) % 24) - 12);
    if (err < bestErr) {
      bestErr = err;
      best = i / 1000;
    }
  }
  return best;
}

interface CometPreset {
  id: string;
  earth: { p: V; v: V };
  /** 実在の彗星：JPL のベクトル。架空の彗星は design から作る */
  comet?: { p: V; v: V };
  /**
   * 架空の彗星の置き方：観測地から見た方位 azFromSunDeg（太陽の方位からの差、北回りが正）・高度 elDeg・地心距離 deltaAu の所に置き、
   * 近日点距離 qAu の放物線軌道で近日点を過ぎて遠ざかる向き（軌道面は動径と黄道の北極を含む面から tiltDeg 回す）
   */
  design?: { azFromSunDeg: number; elDeg: number; deltaAu: number; qAu: number; tiltDeg: number };
  /** 観測地の太陽の高度 [deg] で時刻を選ぶ（夕方）。lstH の代わり */
  sunElDeg?: number;
  /** 彗星：核の半径 [km]・H・n・塵の割合 */
  spec: { radiusKm: number; absMag: number; activityN: number; dust: number; name: string };
  lstH?: number;
  fovDeg: number;
  rate: number;
}

const PRESETS: CometPreset[] = [
  {
    id: 'comet-hyakutake-1996',
    earth: { p: [-9.940198173870982e-1, -8.146348677147891e-2, -4.36188518541973e-7], v: [1.130330668883998e-3, -1.721370473046707e-2, 2.423997240244346e-7] },
    comet: { p: [-1.040929560347148, -8.311286434170148e-2, 9.078693861626e-2], v: [2.111989709078385e-2, 8.10568889203944e-3, 7.261576898456163e-3] },
    // 核の半径 約 2 km（レーダー、Harmon et al. 1997, Science 278, 1921）。3 月 25 日の全光度 約 0 等から H ≈ 4.8（n = 4）。
    // ガスの多い彗星（青いイオン尾が 100° 近くまで伸びた）なので塵の割合は小さめ
    spec: { radiusKm: 2.1, absMag: 4.8, activityN: 4, dust: 0.3, name: 'C/1996 B2 Hyakutake' },
    // 彗星の頭（赤経 約 14.6 h）が南中する頃
    lstH: 14.6,
    fovDeg: 100,
    rate: 1,
  },
  {
    id: 'comet-neowise-2020',
    earth: { p: [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5], v: [1.550383941401024e-2, 6.790556513303445e-3, -8.947714761739627e-7] },
    comet: { p: [1.511172818842103e-1, -2.898819070507209e-1, 3.374773563019492e-1], v: [-1.153744829634913e-2, -3.27759244859781e-2, 7.16967076928475e-3] },
    // 核の直径 約 5 km（NEOWISE の赤外線、Bauer et al.）。7 月 15 日に約 2 等から H = 6・n = 4。塵の尾が目立った彗星
    spec: { radiusKm: 2.5, absMag: 6, activityN: 4, dust: 0.65, name: 'C/2020 F3 NEOWISE' },
    // 日没の約 1 時間後（太陽の高度 −12°、航海薄明の終わり）。彗星は北西の低い空（高度 約 9°）
    lstH: 15.9,
    fovDeg: 50,
    rate: 1,
  },
  {
    // 架空の大彗星（大きめの核の彗星が地球の近くを通ったら）。地球はネオワイズのときと同じ 7 月の位置、
    // 時刻は日没後に空が暗くなった頃（太陽の高度 −20°、天文薄明の後）。彗星は北西の空の高度 20°、地心距離 0.12 au。
    // 核の半径 12 km、H = 2（百武の約 13 倍の明るさ。ヘール・ボップ級の H ≈ −1 だと見えるコマの半径が約 150 万 km になり、
    // 0.12 au からは半径 5° の白い光の玉が空を覆った）、塵の多い彗星
    id: 'comet-great-fictional',
    earth: { p: [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5], v: [1.550383941401024e-2, 6.790556513303445e-3, -8.947714761739627e-7] },
    design: { azFromSunDeg: 25, elDeg: 20, deltaAu: 0.12, qAu: 0.45, tiltDeg: 30 },
    spec: { radiusKm: 12, absMag: 2, activityN: 4, dust: 0.6, name: 'Great Comet (fictional)' },
    sunElDeg: -20,
    fovDeg: 100,
    rate: 1,
  },
];

const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scl = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** 観測地の太陽の高度が sunElDeg になる夕方（太陽が西にある）の自転角 [deg] */
function spinForSunEl(eP: V, sunElDeg: number): number {
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < 360000; i++) {
    const s = (i / 1000) * (Math.PI / 180);
    const pose = rockyStandPose(OBLIQUITY, s, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
    const su = nrm(sub([0, 0, 0], eP));
    const el = (Math.asin(dot(su, pose.up)) * 180) / Math.PI;
    if (dot(su, pose.east) > 0) continue; // 西（夕方）だけ
    const err = Math.abs(el - sunElDeg);
    if (err < bestErr) {
      bestErr = err;
      best = i / 1000;
    }
  }
  return best;
}

for (const pr of PRESETS) {
  const eP = toSandbox(pr.earth.p);
  const spinPhaseDeg = pr.sunElDeg !== undefined ? spinForSunEl(eP, pr.sunElDeg) : spinForLst(pr.lstH!);
  const pose = rockyStandPose(OBLIQUITY, (spinPhaseDeg * Math.PI) / 180, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
  const obs: V = [eP[0] + pose.pos[0], eP[1] + pose.pos[1], eP[2] + pose.pos[2]];
  let cP: V;
  let cV: V;
  if (pr.design) {
    const d = pr.design;
    const su = nrm(sub([0, 0, 0], obs));
    const sunAz = Math.atan2(dot(su, pose.east), dot(su, pose.north));
    const az = sunAz + (d.azFromSunDeg * Math.PI) / 180;
    const el = (d.elDeg * Math.PI) / 180;
    const u = add(add(scl(pose.north, Math.cos(el) * Math.cos(az)), scl(pose.east, Math.cos(el) * Math.sin(az))), scl(pose.up, Math.sin(el)));
    cP = add(obs, scl(u, d.deltaAu * AU));
    // 放物線軌道（G = M☉ = 1）：v = √(2/r)、角運動量 h = √(2q)、近日点を過ぎて遠ざかる（動径の速度が正）
    const r = Math.hypot(...cP);
    const rh = nrm(cP);
    const v = Math.sqrt(2 / r);
    const vt = Math.sqrt(2 * d.qAu * AU) / r;
    const vr = Math.sqrt(Math.max(v * v - vt * vt, 0));
    const t0 = nrm(sub([0, 1, 0], scl(rh, rh[1])));
    const b0 = cross(rh, t0);
    const tl = (d.tiltDeg * Math.PI) / 180;
    const th = add(scl(t0, Math.cos(tl)), scl(b0, Math.sin(tl)));
    cV = add(scl(rh, vr), scl(th, vt));
  } else {
    cP = toSandbox(pr.comet!.p);
    cV = velSandbox(pr.comet!.v);
  }
  const u = nrm(sub(cP, obs));
  const az = (Math.atan2(dot(u, pose.east), dot(u, pose.north)) * 180) / Math.PI;
  const el = (Math.asin(dot(u, pose.up)) * 180) / Math.PI;
  const sunU = nrm(sub([0, 0, 0], obs));
  const sunEl = (Math.asin(dot(sunU, pose.up)) * 180) / Math.PI;
  const eq = mat3MulVec(EQ, u);
  const ra = ((Math.atan2(eq[1], eq[0]) * 12) / Math.PI + 24) % 24;
  const dec = (Math.asin(eq[2]) * 180) / Math.PI;
  const doc = {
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
        spinPhaseDeg: +spinPhaseDeg.toFixed(3),
        position: eP,
        velocity: velSandbox(pr.earth.v),
      },
      { id: 3, class: 'comet', ...pr.spec, position: cP, velocity: cV },
    ],
    gravity: { onePN: true },
    view: { focus: 2, distance: 0.05, yawDeg: +az.toFixed(2), elevationDeg: +el.toFixed(2), fovDeg: pr.fovDeg },
    time: { log10Rate: pr.rate },
    // 彗星を見るための晴れた夜空（雲の量 0）
    display: { cloudAmount: 0 },
    standOn: 2,
  };
  writeFileSync(`src/data/scenes/${pr.id}.json`, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`${pr.id}: spin ${spinPhaseDeg.toFixed(3)}°, comet RA ${ra.toFixed(3)} h Dec ${dec.toFixed(2)}° az ${az.toFixed(1)} el ${el.toFixed(1)}, sun el ${sunEl.toFixed(1)}, Δ ${(Math.hypot(...sub(cP, eP)) / AU).toFixed(4)} au, r ${(Math.hypot(...cP) / AU).toFixed(3)} au, v ${(Math.hypot(...cV) * KM_PER_S_PER_UNIT).toFixed(1)} km/s`);
}
