/**
 * 流星群（ADR 0030）。three.js 非依存。
 *
 * 座標系：この中は黄道 J2000 の標準の向き（X → 春分点、Z → 黄道の北極、Y = Z × X）。sandbox の座標（x → 春分点、y → 黄道の北極、
 * z = −Y）へは `toSandbox` で移す。単位は km・km/s・秒（軌道は au を km にして扱う）。
 *
 * - 放射点と地心速度 v_g：母天体の軌道のうち地球にいちばん近い点の速度を流星体の速度とし、地球の公転速度を引いた向きの逆が放射点
 *   （「理論放射点」。軌道を地球まで平行に寄せる補正はしない）[APPROXIMATION]。
 * - 出現数：地球が流星体の帯（母天体の軌道のまわり）の中心にどれだけ近いかで決める。帯の濃さは中心からの距離 d に対して
 *   ZHR = ZHR_max · 10^(−B x)、x = (d − d₀)/(d₁ − d₀)。d₀ は実際の地球（円軌道）が暦の極大の太陽黄経にいるときの距離、d₁ は ±1° ずれたときの距離の平均
 *   （帯の幅を暦の出現数の傾き B に合わせる。Jenniskens 1994, A&A 287, 990 の形）[APPROXIMATION]。地球を別の軌道へ動かせば帯から離れて流星群は出ない。
 * - 個々の流星：明るさの分布は母集団指数 r（N(< M) ∝ r^M）、地表の各点で放射点の高さ h に sin h 倍の流量、
 *   見える数は「放射点が天頂・限界等級 6.5 等で 1 時間に ZHR 個」に合わせる（IMO の ZHR の定義）[ESTABLISHED：定義]。
 *   発光の始まりの高さは速さで 85 + 0.5 v_∞ km（遅い流星は低い所から光る。ペルセウス座 約 115 km・ふたご座 約 100 km）、
 *   発光の長さは明るいほど深く [APPROXIMATION]。
 */

export const AU_KM = 1.495978707e8;
/** 太陽の重力定数 GM☉ [km³/s²]（IAU 2015 の公称値） */
export const GM_SUN_KM3_S2 = 1.32712440018e11;

export type Vec3 = readonly [number, number, number];

/** 軌道要素（a は km、角度は度、黄道 J2000） */
export interface OrbitElements {
  a: number;
  e: number;
  i: number;
  node: number;
  peri: number;
}

export interface MeteorStream {
  id: string;
  /** 母天体の軌道（a は au） */
  parent: { a: number; e: number; i: number; node: number; peri: number };
  /** 極大の太陽黄経 [deg]（IMO の流星群の暦） */
  peakSolarLongitude: number;
  zhrMax: number;
  /** ZHR の傾き B [1/deg] */
  slope: number;
  /** 母集団指数 r */
  populationIndex: number;
}

/**
 * ペルセウス座流星群：母天体 109P/スイフト・タットル彗星（JPL SBDB、q = 0.9595 au・e = 0.9632・i = 113.45°・Ω = 139.38°・ω = 152.98°）。
 * 極大 λ☉ = 140.0°、ZHR 100、r = 2.2（IMO）。B = 0.2（Jenniskens 1994）
 */
export const PERSEIDS: MeteorStream = {
  id: 'perseids',
  parent: { a: 0.9595 / (1 - 0.9632), e: 0.9632, i: 113.45, node: 139.38, peri: 152.98 },
  peakSolarLongitude: 140.0,
  zhrMax: 100,
  slope: 0.2,
  populationIndex: 2.2,
};

/**
 * ふたご座流星群：母天体 (3200) ファエトン（JPL SBDB、a = 1.271 au・e = 0.8898・i = 22.26°・Ω = 265.2°・ω = 322.2°）。
 * 極大 λ☉ = 262.2°、ZHR 150、r = 2.6（IMO）。B = 0.39（Jenniskens 1994 の立ち上がり）
 */
export const GEMINIDS: MeteorStream = {
  id: 'geminids',
  parent: { a: 1.271, e: 0.8898, i: 22.26, node: 265.2, peri: 322.2 },
  peakSolarLongitude: 262.2,
  zhrMax: 150,
  slope: 0.39,
  populationIndex: 2.6,
};

/**
 * しし座流星群：母天体 55P/テンペル・タットル彗星（JPL SBDB、q = 0.976 au・e = 0.9055・i = 162.49°・Ω = 235.27°・ω = 172.5°）。
 * 極大 λ☉ = 235.27°、ZHR 15、r = 2.5（IMO。1966 年・1999〜2002 年のような大出現は母彗星の回帰の直後のダストトレイル）。B = 0.5 [APPROXIMATION]
 */
export const LEONIDS: MeteorStream = {
  id: 'leonids',
  parent: { a: 0.976 / (1 - 0.9055), e: 0.9055, i: 162.49, node: 235.27, peri: 172.5 },
  peakSolarLongitude: 235.27,
  zhrMax: 15,
  slope: 0.5,
  populationIndex: 2.5,
};

export const METEOR_STREAMS: readonly MeteorStream[] = [PERSEIDS, GEMINIDS, LEONIDS];

const D = Math.PI / 180;
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: readonly number[]): Vec3 => {
  const n = norm(a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 軌道要素と真近点角 ν [rad] → 位置 [km]・速度 [km/s]（黄道 J2000） */
export function orbitState(el: OrbitElements, mu: number, nu: number): { pos: Vec3; vel: Vec3 } {
  const p = el.a * (1 - el.e * el.e);
  const r = p / (1 + el.e * Math.cos(nu));
  const px = r * Math.cos(nu);
  const py = r * Math.sin(nu);
  const k = Math.sqrt(mu / p);
  const vx = -k * Math.sin(nu);
  const vy = k * (el.e + Math.cos(nu));
  const cO = Math.cos(el.node * D), sO = Math.sin(el.node * D);
  const ci = Math.cos(el.i * D), si = Math.sin(el.i * D);
  const cw = Math.cos(el.peri * D), sw = Math.sin(el.peri * D);
  // 近点の座標系 → 黄道：Rz(Ω) Rx(i) Rz(ω)
  const P = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si];
  const Q = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si];
  return {
    pos: [px * P[0] + py * Q[0], px * P[1] + py * Q[1], px * P[2] + py * Q[2]],
    vel: [vx * P[0] + vy * Q[0], vx * P[1] + vy * Q[1], vx * P[2] + vy * Q[2]],
  };
}

/** 地球の位置から太陽黄経 λ☉ [deg]（地球から見た太陽の黄経） */
export function solarLongitudeDeg(earthPos: readonly number[]): number {
  return ((Math.atan2(-earthPos[1], -earthPos[0]) / D) % 360 + 360) % 360;
}

export interface StreamEncounter {
  /** 放射点の向き（地球から、黄道 J2000 の単位ベクトル） */
  radiant: Vec3;
  /** 地心速度 v_g [km/s]（地球の重力で速くなる前） */
  vg: number;
  /** 地球と母天体の軌道のいちばん近い距離 [km] */
  distance: number;
  /** その時の ZHR */
  zhr: number;
}

/** 地球（太陽中心の位置 [km]・速度 [km/s]、黄道 J2000）がこの流星群に会うときの放射点・速さ・出現数 */
/** 母天体の軌道のうち点 pos にいちばん近い点の真近点角 [rad] と距離 [km] */
function closestOnOrbit(el: OrbitElements, mu: number, pos: readonly number[]): { nu: number; dist: number } {
  const dist = (nu: number) => {
    const p = orbitState(el, mu, nu).pos;
    return Math.hypot(p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]);
  };
  // 粗く探してから黄金分割で詰める
  const N = 720;
  let best = 0;
  let bestD = Infinity;
  for (let k = 0; k < N; k++) {
    const nu = -Math.PI + ((k + 0.5) * 2 * Math.PI) / N;
    const d = dist(nu);
    if (d < bestD) {
      bestD = d;
      best = nu;
    }
  }
  let lo = best - (2 * Math.PI) / N;
  let hi = best + (2 * Math.PI) / N;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let k = 0; k < 60; k++) {
    const m1 = hi - g * (hi - lo);
    const m2 = lo + g * (hi - lo);
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  const nu = (lo + hi) / 2;
  return { nu, dist: dist(nu) };
}

/** 円軌道の地球（1 au）の太陽黄経 λ☉ [deg] での位置 [km] */
function earthOnCircle(lambdaSunDeg: number): Vec3 {
  const L = (lambdaSunDeg + 180) * D;
  return [AU_KM * Math.cos(L), AU_KM * Math.sin(L), 0];
}

/** 帯の幅の校正（流星群ごと）：d₀ と d₁ [km] */
const streamWidthCache = new Map<string, { d0: number; d1: number }>();
export function streamWidth(s: MeteorStream, mu: number): { d0: number; d1: number } {
  const key = `${s.id}|${mu}`;
  let w = streamWidthCache.get(key);
  if (!w) {
    const el: OrbitElements = { ...s.parent, a: s.parent.a * AU_KM };
    const at = (dl: number) => closestOnOrbit(el, mu, earthOnCircle(s.peakSolarLongitude + dl)).dist;
    const d0 = at(0);
    const d1 = Math.max(0.5 * (at(1) + at(-1)), d0 * (1 + 1e-6) + 1);
    w = { d0, d1 };
    streamWidthCache.set(key, w);
  }
  return w;
}

export function streamEncounter(s: MeteorStream, mu: number, earthPos: readonly number[], earthVel: readonly number[]): StreamEncounter {
  const el: OrbitElements = { ...s.parent, a: s.parent.a * AU_KM };
  const { nu, dist } = closestOnOrbit(el, mu, earthPos);
  const st = orbitState(el, mu, nu);
  const rel = [st.vel[0] - earthVel[0], st.vel[1] - earthVel[1], st.vel[2] - earthVel[2]];
  const vg = norm(rel);
  const w = streamWidth(s, mu);
  const x = Math.max(0, (dist - w.d0) / (w.d1 - w.d0));
  return {
    radiant: unit([-rel[0], -rel[1], -rel[2]]),
    vg,
    distance: dist,
    zhr: s.zhrMax * 10 ** (-s.slope * x),
  };
}

/** 大気への突入の速さ v_∞ = √(v_g² + v_esc²) [km/s] */
export function entrySpeed(vg: number, vEscKmS: number): number {
  return Math.sqrt(vg * vg + vEscKmS * vEscKmS);
}

/**
 * 天頂引力（Schiaparelli）：地球の重力で流星の向きが曲がり、見かけの放射点が天頂へ寄る量 Δz [rad]。
 * tan(Δz/2) = (v_∞ − v_g)/(v_∞ + v_g) · tan(z/2)、z は真の放射点の天頂距離 [rad] [ESTABLISHED]
 */
export function zenithAttraction(z: number, vg: number, vEscKmS: number): number {
  const v = entrySpeed(vg, vEscKmS);
  return 2 * Math.atan(((v - vg) / (v + vg)) * Math.tan(z / 2));
}

// ── 個々の流星 ────────────────────────────────────────────

/** ZHR の基準の高さ [km]（等級は 100 km の距離の絶対等級） */
const REF_KM = 100;
/** 見える限界の等級と、ZHR の数え方の仰角の下限 */
const LIMIT_MAG = 6.5;
const ZHR_MIN_EL = 20 * D;
/** 流星を置く円の半径 [km]（観測者のまわり。これより遠い流星は地平線のすぐ上） */
export const METEOR_FIELD_KM = 900;
/** 作る流星のいちばん明るい絶対等級（火球） */
const BRIGHTEST_MAG = -10;

export interface MeteorBinParams {
  planetRadiusKm: number;
  /** 観測者の上向き（惑星の中心から、単位ベクトル） */
  observerUp: Vec3;
  /** 放射点の向き（単位ベクトル、観測者の座標と同じ向き） */
  radiant: Vec3;
  zhr: number;
  populationIndex: number;
  /** 突入の速さ [km/s] */
  entrySpeedKmS: number;
  seed: number;
}

export interface Meteor {
  /** 発光の始まりと終わり（惑星の中心から [km]） */
  begin: Vec3;
  end: Vec3;
  /** 始まりの時刻 [s] と継続時間 [s] */
  t0: number;
  duration: number;
  /** いちばん明るい時の絶対等級（距離 100 km） */
  peakMag: number;
  speedKmS: number;
}

/** 見える流星の数の規格化：1 km² あたり・1 時間あたりの（絶対等級 6.5 等より明るい）流星の数で、見える数が ZHR になる値 */
function visibleIntegral(r: number, H: number): number {
  // ∫ f(d) 2πρ dρ、f(d) = (d/100)^(−5 log10 r)（距離で暗くなって 6.5 等を超える割合）、仰角 20° より上
  const k = 5 * Math.log10(r);
  const rhoMax = H / Math.tan(ZHR_MIN_EL);
  const n = 400;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const rho = ((i + 0.5) * rhoMax) / n;
    const d = Math.hypot(rho, H);
    s += (d / REF_KM) ** -k * 2 * Math.PI * rho * (rhoMax / n);
  }
  return s;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(mean: number, rnd: () => number): number {
  if (mean <= 0) return 0;
  if (mean > 60) {
    // 正規分布の近似（Box–Muller）
    const u = Math.max(rnd(), 1e-12);
    const v = rnd();
    return Math.max(0, Math.round(mean + Math.sqrt(mean) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)));
  }
  const L = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

/** 発光の始まりの高さ [km]（速い流星ほど高い）[APPROXIMATION] */
export function beginHeightKm(vKmS: number): number {
  return 85 + 0.5 * vKmS;
}

/**
 * 時刻の区間 [bin·binSeconds, (bin+1)·binSeconds) に光り始める流星。同じ区間・同じ値からは同じ流星（巻き戻しても変わらない）。
 * 観測者のまわり METEOR_FIELD_KM の円の上空に置く。
 */
export function meteorsInBin(p: MeteorBinParams, bin: number, binSeconds: number): Meteor[] {
  const R = p.planetRadiusKm;
  const up = unit(p.observerUp);
  const rad = unit(p.radiant);
  if (dot(rad, up) <= -0.2 || p.zhr <= 0) return [];
  const hb0 = beginHeightKm(p.entrySpeedKmS);
  const ratePerKm2H = p.zhr / visibleIntegral(p.populationIndex, hb0 - 10);
  const area = Math.PI * METEOR_FIELD_KM * METEOR_FIELD_KM;
  const rnd = mulberry32((Math.imul(p.seed | 0, 0x9e3779b1) ^ Math.imul(bin | 0, 0x85ebca6b)) >>> 0);
  const n = poisson((ratePerKm2H * area * binSeconds) / 3600, rnd);
  const ax = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = unit(cross(ax, up));
  const e2 = cross(up, e1);
  const lnr = Math.log(p.populationIndex);
  const out: Meteor[] = [];
  for (let k = 0; k < n; k++) {
    const t0 = (bin + rnd()) * binSeconds;
    const rho = METEOR_FIELD_KM * Math.sqrt(rnd());
    const phi = 2 * Math.PI * rnd();
    const mag = Math.max(BRIGHTEST_MAG, LIMIT_MAG + Math.log(Math.max(rnd(), 1e-12)) / lnr);
    const accept = rnd();
    // 地表の点（球の上）とその上向き
    const x = rho * Math.cos(phi);
    const y = rho * Math.sin(phi);
    const g = unit([up[0] * R + e1[0] * x + e2[0] * y, up[1] * R + e1[1] * x + e2[1] * y, up[2] * R + e1[2] * x + e2[2] * y]);
    const sinH = dot(rad, g);
    // 流量は放射点の高さの sin 倍（水平な面を通る流星の数）
    if (sinH <= 0 || accept > sinH) continue;
    // 明るい（重い）流星ほど深く入る：光る高さの幅 12〜40 km [APPROXIMATION]
    const dh = Math.min(40, 12 + 3 * (LIMIT_MAG - mag));
    const hb = hb0 + 4 * (rnd() - 0.5);
    const he = hb - dh;
    const end: Vec3 = [g[0] * (R + he), g[1] * (R + he), g[2] * (R + he)];
    const len = dh / Math.max(sinH, 0.05);
    const begin: Vec3 = [end[0] + rad[0] * len, end[1] + rad[1] * len, end[2] + rad[2] * len];
    out.push({ begin, end, t0, duration: len / p.entrySpeedKmS, peakMag: mag, speedKmS: p.entrySpeedKmS });
  }
  return out;
}

/** 標準の黄道 J2000 の向き → sandbox の座標（x → 春分点、y → 黄道の北極、z = −Y） */
export function toSandbox(v: readonly number[]): Vec3 {
  return [v[0], v[2], -v[1]];
}
/** sandbox の座標 → 標準の黄道 J2000 */
export function fromSandbox(v: readonly number[]): Vec3 {
  return [v[0], -v[2], v[1]];
}
