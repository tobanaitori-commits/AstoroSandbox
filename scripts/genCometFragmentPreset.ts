/**
 * 架空の大彗星と、前の回帰で割れたかけら（ADR 0075）のプリセットを作る：npx tsx scripts/genCometFragmentPreset.ts
 *
 * 物理（Sekanina 1997, Boehnhardt 2004 の分裂した彗星の観測）：
 * - 割れた破片は秒速 0.1〜数 m で離れるので、親とほぼ同じ軌道を進む。
 * - 長周期の彗星では、その小さな速度の差が公転周期の差になり、次の回帰では時間にして数時間〜数日の前後のずれになる
 *   （73P/シュワスマン・ワハマン第 3 彗星の破片 B・C は、1995 年の分裂から 2006 年の回帰で約 1 週間ずれていた）。
 * - だから「同じ軌道を、時間 L だけずれて進む 2 つの核」として置く。分裂の瞬間は場面に入れない。
 *
 * 作り方（太陽中心、sandbox の座標と単位、G = M☉ = 1、太陽は原点に固定した 2 体の近似で解き、最後に地球の重力を入れて直す）：
 * 1) かけらが当たる点 X = impactDays 後の地球の中心。かけらの X での速度は放物線の速さ √(2/r) で、向きを角 (α, β) で決める。
 * 2) かけら：X から impactDays 戻した状態。親：同じ軌道で L 時間先を進む（X から impactDays − L 戻した状態）。
 *    親は地球より L 早く X を通るので、地球の速さ × L ほど離れて通り過ぎ、その L 後にかけらが落ちる。
 * 3) 観測地（北緯 35°）で、場面の始まりの夕方に親が方位・高度（azFromSunDeg・elDeg）に見えるように (α, β) を解く。
 *    2 つは同じ向きから近づくので、空に並んで見える。
 * 4) かけらの速度を、地球の重力も入れた試験粒子で当たるように直す（aimAtPlanet）。直した量を表示する。
 * 地球の位置・速度はネオワイズ彗星のプリセットと同じ JPL Horizons の値（2020-07-15 20:00 TDB）。
 */
import { writeFileSync } from 'node:fs';
import { ROCKY_STAND_LAT_DEG, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { aimAtPlanet } from '../src/physics/cometSplitting';
import { AU, EARTH_MASS, EARTH_RADIUS, KM, KM_PER_S_PER_UNIT, T0_SECONDS } from '../src/world/units';

type V = [number, number, number];
const OBLIQUITY = 23.44;
const ROT_H = 23.9345;
const DAY = 86400 / T0_SECONDS;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.hypot(...a);
const nrm = (a: V): V => scl(a, 1 / len(a));
const toSandbox = (e: V): V => [e[0] * AU, e[2] * AU, -e[1] * AU];
const velSandbox = (e: V): V => {
  const k = (AU * T0_SECONDS) / 86400;
  return [e[0] * k, e[2] * k, -e[1] * k];
};

/** 場面の設計 */
const P = {
  id: 'comet-fragment-impact',
  earth: { p: [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5] as V, v: [1.550383941401024e-2, 6.790556513303445e-3, -8.947714761739627e-7] as V },
  /** 始まりの夕方の太陽の高度 [deg] */
  sunElDeg: -20,
  /** 始まりに親が見える方位（太陽の方位からの差、北回りが正）・高度 [deg] */
  azFromSunDeg: 70,
  elDeg: 30,
  /** かけらが落ちるまで [日]・親が先を進む時間 [時間] */
  impactDays: 2.5,
  leadHours: 6,
  parent: { radiusKm: 12, absMag: 2, activityN: 4, dust: 0.6, name: 'Great Comet (fictional)' },
  fragment: { radiusKm: 0.25, name: 'Great Comet (fictional) B' },
};

/** 太陽だけの重力（太陽は原点に固定）で t [t₀] 進める。RK4、刻み ≤ 0.25 t₀。rec(t, p) で途中を記録 */
function kepler(p0: V, v0: V, t: number, rec?: (t: number, p: V) => void): [V, V] {
  const n = Math.max(1, Math.ceil(Math.abs(t) / 0.25));
  const h = t / n;
  const acc = (p: V): V => scl(p, -1 / len(p) ** 3);
  let p = p0;
  let v = v0;
  for (let k = 0; k < n; k++) {
    const a1 = acc(p);
    const p2 = add(p, scl(v, h / 2));
    const v2 = add(v, scl(a1, h / 2));
    const a2 = acc(p2);
    const p3 = add(p, scl(v2, h / 2));
    const v3 = add(v, scl(a2, h / 2));
    const a3 = acc(p3);
    const p4 = add(p, scl(v3, h));
    const v4 = add(v, scl(a3, h));
    const a4 = acc(p4);
    p = add(p, scl(add(add(v, scl(add(v2, v3), 2)), v4), h / 6));
    v = add(v, scl(add(add(a1, scl(add(a2, a3), 2)), a4), h / 6));
    rec?.((k + 1) * h, p);
  }
  return [p, v];
}

/** ネルダー＝ミード法（最小化） */
function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], iters: number): { x: number[]; f: number } {
  const n = x0.length;
  let sx = [x0, ...x0.map((_, k) => x0.map((v, j) => (j === k ? v + step[k] : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    sx.sort((a, b) => a.f - b.f);
    const w = sx[n];
    const c = x0.map((_, j) => sx.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const at = (k: number) => c.map((cj, j) => cj + k * (w.x[j] - cj));
    const r = { x: at(-1), f: f(at(-1)) };
    if (r.f < sx[0].f) {
      const e = { x: at(-2), f: f(at(-2)) };
      sx[n] = e.f < r.f ? e : r;
    } else if (r.f < sx[n - 1].f) sx[n] = r;
    else {
      const k = { x: at(0.5), f: f(at(0.5)) };
      if (k.f < w.f) sx[n] = k;
      else sx = sx.map((p, i) => (i === 0 ? p : { x: p.x.map((v, j) => sx[0].x[j] + (v - sx[0].x[j]) / 2), f: 0 })).map((p, i) => (i === 0 ? p : { x: p.x, f: f(p.x) }));
    }
  }
  sx.sort((a, b) => a.f - b.f);
  return sx[0];
}

/** 観測地の太陽の高度が sunElDeg になる夕方の自転角 [deg]（genCometPresets と同じ） */
function spinForSunEl(eP: V, sunElDeg: number): number {
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < 360000; i++) {
    const s = (i / 1000) * (Math.PI / 180);
    const pose = rockyStandPose(OBLIQUITY, s, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
    const su = nrm(sub([0, 0, 0], eP));
    const el = (Math.asin(dot(su, pose.up)) * 180) / Math.PI;
    if (dot(su, pose.east) > 0) continue;
    const err = Math.abs(el - sunElDeg);
    if (err < bestErr) {
      bestErr = err;
      best = i / 1000;
    }
  }
  return best;
}

const eP = toSandbox(P.earth.p);
const eV = velSandbox(P.earth.v);
const spinPhaseDeg = spinForSunEl(eP, P.sunElDeg);
const pose = rockyStandPose(OBLIQUITY, (spinPhaseDeg * Math.PI) / 180, ROCKY_STAND_LAT_DEG, EARTH_RADIUS, 0);
const obs = add(eP, pose.pos as V);
const azEl = (u: V) => [(Math.atan2(dot(u, pose.east), dot(u, pose.north)) * 180) / Math.PI, (Math.asin(dot(u, pose.up)) * 180) / Math.PI];
const sunU = nrm(sub([0, 0, 0], obs));
const sunAz = azEl(sunU)[0];
const tgtAz = ((sunAz + P.azFromSunDeg) * Math.PI) / 180;
const tgtEl = (P.elDeg * Math.PI) / 180;
const target = nrm(add(add(scl(pose.north as V, Math.cos(tgtEl) * Math.cos(tgtAz)), scl(pose.east as V, Math.cos(tgtEl) * Math.sin(tgtAz))), scl(pose.up as V, Math.sin(tgtEl))));

const T = P.impactDays * DAY;
const L = (P.leadHours / 24) * DAY;
const [X, eVX] = kepler(eP, eV, T);
const rh = nrm(X);
const e1 = nrm(sub(eVX, scl(rh, dot(eVX, rh))));
const e2 = cross(rh, e1);
const vPar = Math.sqrt(2 / len(X));
/** 角 (α, β) から：かけら・親の始まりの状態 */
const states = (x: number[]) => {
  const [a, b] = x;
  const dir = add(scl(rh, Math.cos(a)), scl(add(scl(e1, Math.cos(b)), scl(e2, Math.sin(b))), Math.sin(a)));
  const vX = scl(dir, vPar);
  const frag = kepler(X, vX, -T);
  const parent = kepler(X, vX, -(T - L));
  return { vX, frag, parent };
};
const cost = (x: number[]) => {
  const { parent } = states(x);
  const u = nrm(sub(parent[0], obs));
  return Math.acos(Math.min(1, dot(u, target)));
};
let best = { x: [0, 0], f: Infinity };
for (let a = 0.3; a < Math.PI; a += 0.4) {
  for (let b = 0; b < 2 * Math.PI; b += 0.5) {
    const r = nelderMead(cost, [a, b], [0.1, 0.1], 200);
    if (r.f < best.f) best = r;
  }
}
const { vX, frag, parent } = states(best.x);
const attractors = [
  { pos: [0, 0, 0] as V, vel: [0, 0, 0] as V, mass: 1 },
  { pos: eP, vel: eV, mass: EARTH_MASS },
];
const aim = aimAtPlanet(frag[0], attractors, 1, T, 4000);
const dvMs = len(sub(aim.vel as V, frag[1])) * KM_PER_S_PER_UNIT * 1000;

// 確かめ：親の地球への最接近（2 体）と、始まりの空の位置・明るさ
let ca = { t: 0, d: Infinity };
{
  const pa: V[] = [];
  const pe: V[] = [];
  kepler(parent[0], parent[1], T + DAY, (_, p) => pa.push(p));
  kepler(eP, eV, T + DAY, (_, p) => pe.push(p));
  const n = Math.min(pa.length, pe.length);
  for (let k = 0; k < n; k++) {
    const d = len(sub(pa[k], pe[k]));
    if (d < ca.d) ca = { t: ((k + 1) * (T + DAY)) / pa.length, d };
  }
}
const sky = (p: V, H: number) => {
  const u = nrm(sub(p, obs));
  const [az, el] = azEl(u);
  const d = len(sub(p, eP)) / AU;
  const r = len(p) / AU;
  const elong = (Math.acos(dot(u, sunU)) * 180) / Math.PI;
  return { u, az, el, d, r, elong, m: H + 5 * Math.log10(d) + 2.5 * P.parent.activityN * Math.log10(r) };
};
const Hf = P.parent.absMag + 5 * Math.log10(P.parent.radiusKm / P.fragment.radiusKm);
const sp = sky(parent[0], P.parent.absMag);
const sf = sky(frag[0], Hf);
const vRel = len(sub(vX, eVX)) * KM_PER_S_PER_UNIT;
// 軌道：近日点距離 q = h²/2（放物線、G M☉ = 1）
const hVec = cross(X, vX);
const q = dot(hVec, hVec) / 2 / AU;
const incl = (Math.acos(hVec[1] / len(hVec)) * 180) / Math.PI;
console.log(`orbit: q ${q.toFixed(3)} au, i ${incl.toFixed(1)}° (sandbox +Y = ecliptic north), entry speed ≈ ${Math.sqrt(vRel ** 2 + 11.19 ** 2).toFixed(1)} km/s (v∞ ${vRel.toFixed(1)})`);
console.log(`look error ${((best.f * 180) / Math.PI).toFixed(3)}°`);
console.log(`parent: az ${sp.az.toFixed(1)} el ${sp.el.toFixed(1)}, Δ ${sp.d.toFixed(4)} au, r ${sp.r.toFixed(3)}, elong ${sp.elong.toFixed(1)}°, m ≈ ${sp.m.toFixed(1)}`);
console.log(`parent closest approach (2-body): ${(ca.d / KM / 1e4).toFixed(1)}万 km at ${((ca.t / DAY) * 24).toFixed(1)} h`);
console.log(
  `fragment: az ${sf.az.toFixed(1)} el ${sf.el.toFixed(1)}, ${((Math.acos(dot(sf.u, sp.u)) * 180) / Math.PI).toFixed(2)}° from parent, Δ ${sf.d.toFixed(4)} au, H ${Hf.toFixed(2)}, m ≈ ${sf.m.toFixed(1)}; Earth-gravity correction ${dvMs.toFixed(1)} m/s, aim miss ${(aim.miss / KM).toFixed(2)} km`,
);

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
      velocity: eV,
    },
    { id: 3, class: 'comet', ...P.parent, position: parent[0], velocity: parent[1] },
    {
      id: 4,
      class: 'comet',
      radiusKm: P.fragment.radiusKm,
      // 明るさは表面積に比例（cometBreakup と同じ）：H_f = H + 5 log₁₀(R / R_f)
      absMag: +Hf.toFixed(2),
      activityN: P.parent.activityN,
      dust: P.parent.dust,
      name: P.fragment.name,
      position: frag[0],
      velocity: aim.vel,
    },
  ],
  gravity: { onePN: true },
  view: { focus: 2, distance: 0.05, yawDeg: +sp.az.toFixed(2), elevationDeg: +sp.el.toFixed(2), fovDeg: 100 },
  time: { log10Rate: 1 },
  display: { cloudAmount: 0 },
  standOn: 2,
};
if (!process.env.DRY) writeFileSync(`src/data/scenes/${P.id}.json`, `${JSON.stringify(doc, null, 2)}\n`);
