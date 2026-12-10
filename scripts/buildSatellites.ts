/**
 * 惑星の衛星のデータ（ADR 0042）を作る：npx tsx scripts/buildSatellites.ts
 *
 * - 軌道：JPL SSD の Planetary Satellite Mean Elements（https://ssd.jpl.nasa.gov/sats/elem/）。歳差する楕円で、
 *   基準面（Laplace 面は表の極、equatorial は惑星の赤道 = IAU の極）の ICRF の赤道との昇交点から測った角。
 * - 質量・半径：JPL SSD の Planetary Satellite Physical Parameters（https://ssd.jpl.nasa.gov/sats/phys_par/）。
 * 平均要素だけでは位相が合わない（土星・天王星・海王星の衛星で数十〜百数十°。共鳴の秤動・太陽の摂動・表の位相）ので、
 * JPL Horizons の衛星の位置（1850〜2150 年、等間隔）に合わせた平均近点角の補正 δM を点で持つ（rails.ts の phase）。
 * 表の向きの決まり（equatorial の極の向き、Ω・ω の回る向き）も、点の間の日付での Horizons との角度のずれで選ぶ。
 * 出力：src/data/ephem/satellites.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { J2000_MS, keplerStateEq, type KeplerRail } from '../src/world/rails';
import { horizonsVectors } from './horizons';

/** 入れる衛星（名前・親の NAIF ID） */
const WANT: { name: string; parent: string; parentId: string }[] = [
  { name: 'Phobos', parent: 'mars', parentId: '499' },
  { name: 'Deimos', parent: 'mars', parentId: '499' },
  { name: 'Mimas', parent: 'saturn', parentId: '699' },
  { name: 'Enceladus', parent: 'saturn', parentId: '699' },
  { name: 'Tethys', parent: 'saturn', parentId: '699' },
  { name: 'Dione', parent: 'saturn', parentId: '699' },
  { name: 'Rhea', parent: 'saturn', parentId: '699' },
  { name: 'Titan', parent: 'saturn', parentId: '699' },
  { name: 'Hyperion', parent: 'saturn', parentId: '699' },
  { name: 'Iapetus', parent: 'saturn', parentId: '699' },
  { name: 'Phoebe', parent: 'saturn', parentId: '699' },
  { name: 'Miranda', parent: 'uranus', parentId: '799' },
  { name: 'Ariel', parent: 'uranus', parentId: '799' },
  { name: 'Umbriel', parent: 'uranus', parentId: '799' },
  { name: 'Titania', parent: 'uranus', parentId: '799' },
  { name: 'Oberon', parent: 'uranus', parentId: '799' },
  { name: 'Triton', parent: 'neptune', parentId: '899' },
  { name: 'Nereid', parent: 'neptune', parentId: '899' },
  { name: 'Charon', parent: 'pluto', parentId: '999' },
];

/** 惑星の IAU の北極（J2000、WGCCRE 2015 の定数項） */
const PLANET_POLE: Record<string, [number, number]> = {
  mars: [317.68143, 52.8865],
  saturn: [40.589, 83.537],
  uranus: [257.311, -15.175],
  neptune: [299.36, 43.46],
  pluto: [132.993, -6.163],
};

async function page(url: string): Promise<string[]> {
  const html = await (await fetch(url)).text();
  const t = html
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  return t
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 黄道 J2000 の極（赤道 J2000 の赤経・赤緯） */
const ECLIPTIC_POLE: [number, number] = [270, 66.560709];
const SPAN_START = '1850-01-01';
const SPAN_STOP = '2150-01-01';
/** 補正の点の間隔の候補 [day]（ずれが許せる範囲で長い方を選ぶ） */
const BASE_STEP_DAYS = 10;
const STEP_FACTORS = [12, 6, 3, 2, 1];
/** 許すずれ [deg]：基準の間隔のずれの 1.5 倍か、これのどちらか大きい方 */
const ERR_ALLOW_DEG = 0.5;

type V3 = [number, number, number];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const angleDeg = (a: readonly number[], b: readonly number[]) =>
  (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]))))) * 180) / Math.PI;

/** 時刻 ms で、モデルの軌道面の中で観測の位置に合う δM [deg]（前の値から始めて連続にする） */
function solvePhase(rail: KeplerRail, ms: number, obs: readonly number[], start: number): number {
  let d = start;
  const sq = Math.sqrt(1 - rail.e * rail.e);
  for (let it = 0; it < 30; it++) {
    const s = keplerStateEq({ ...rail, phase: undefined, meanAnomalyDeg: rail.meanAnomalyDeg + d }, ms);
    const h = cross(s.pos, s.vel);
    const hl = Math.hypot(...h);
    const hn = [h[0] / hl, h[1] / hl, h[2] / hl];
    const po = obs.map((x, c) => x - dot(obs, hn) * hn[c]);
    const ang = Math.atan2(dot(cross(s.pos, po), hn), dot(s.pos, po));
    const r = Math.hypot(...s.pos);
    const dMdf = (r * r) / (rail.aKm * rail.aKm * sq);
    const step = Math.max(-0.5, Math.min(0.5, ang * dMdf));
    d += (step * 180) / Math.PI;
    if (Math.abs(ang) < 1e-9) break;
  }
  return d;
}

/** 元期の文字（2000-01-01.5 の形）→ ms UTC（TT と UTC の差は無視できる大きさ） */
function epochMsOf(tok: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(\.\d+)?$/.exec(tok);
  if (!m) throw new Error(`epoch ${tok}`);
  const frac = Number(m[4] ?? 0);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + frac * 86400000 - (tok === '2000-01-01.5' ? 64184 : 0);
}

const num = (s: string) => (s === '-' || s === 'n/a' ? Number.NaN : Number(s));

async function main(): Promise<void> {
  const el = await page('https://ssd.jpl.nasa.gov/sats/elem/');
  const ph = await page('https://ssd.jpl.nasa.gov/sats/phys_par/');
  const out: Record<string, unknown>[] = [];
  for (const w of WANT) {
    // 軌道の行：… 惑星 名前 ID 暦 枠 元期 a e ω M i Ω P Pw Pnode [RA Dec 傾き]
    const i = el.findIndex((s, k) => s === w.name && /^\d{3}$/.test(el[k + 1] ?? '') && /^(Laplace|equatorial|ecliptic)/.test(el[k + 3] ?? ''));
    if (i < 0) throw new Error(`elements: ${w.name}`);
    const id = el[i + 1];
    const frame = el[i + 3];
    const epochMs = epochMsOf(el[i + 4]);
    const [a, e, peri, M, , node, P] = el.slice(i + 5, i + 14).map(num);
    const laplace = frame.startsWith('Laplace');
    const ecliptic = frame.startsWith('ecliptic');
    const pole: [number, number] = laplace ? [num(el[i + 14]), num(el[i + 15])] : ecliptic ? ECLIPTIC_POLE : PLANET_POLE[w.parent];
    // 物理：… 惑星 名前 ID GM σ 暦 半径 σ …
    const j = ph.findIndex((s, k) => s === w.name && ph[k + 1] === id);
    if (j < 0) throw new Error(`phys: ${w.name}`);
    const gm = num(ph[j + 2]);
    const radiusKm = num(ph[j + 5]);
    // Horizons の位置：補正の点（基準の間隔）と、確かめる点（間の日付）
    const ref = await horizonsVectors(id, `500@${w.parentId}`, SPAN_START, SPAN_STOP, `${BASE_STEP_DAYS} d`, 'frame');
    const chk = await horizonsVectors(id, `500@${w.parentId}`, '1850-01-06 07:00', SPAN_STOP, `${BASE_STEP_DAYS * 4} d`, 'frame');
    const fit = (rail: KeplerRail, factor: number) => {
      const pts = ref.filter((_, k) => k % factor === 0);
      const deg: number[] = [];
      let d = 0;
      for (const r of pts) {
        d = solvePhase(rail, r.ms, r.pos, d);
        deg.push(Math.round(d * 100) / 100);
      }
      const fitted: KeplerRail = { ...rail, phase: { t0Ms: Math.round(pts[0].ms), stepMs: BASE_STEP_DAYS * factor * 86400000, deg } };
      let err = 0;
      for (const r of chk) err = Math.max(err, angleDeg(keplerStateEq(fitted, r.ms).pos, r.pos));
      return { err, rail: fitted };
    };
    // 基準面の座標（x = 基準面の ICRF の赤道との昇交点、z = 極）での Horizons の向き：Ω・i（角運動量）と ω（離心率ベクトル）を
    // 時刻の 1 次式で当てはめる（表の歳差の周期・向きの決まりには頼らない）
    const D = Math.PI / 180;
    const N: V3 = [Math.cos(pole[1] * D) * Math.cos(pole[0] * D), Math.cos(pole[1] * D) * Math.sin(pole[0] * D), Math.sin(pole[1] * D)];
    const qn = Math.hypot(N[0], N[1]);
    const X: V3 = [-N[1] / qn, N[0] / qn, 0];
    const Y = cross(N, X);
    const toRef = (v: readonly number[]): V3 => [dot(v, X), dot(v, Y), dot(v, N)];
    const mu = ((((2 * Math.PI) / (P * 86400)) ** 2) * a ** 3);
    const days = ref.map((r) => (r.ms - epochMs) / 86400000);
    const nodes: number[] = [];
    const incs: number[] = [];
    const args: number[] = [];
    for (const r of ref) {
      const rp = toRef(r.pos);
      const rv = toRef(r.vel);
      const h = cross(rp, rv);
      const hl = Math.hypot(...h);
      incs.push(Math.acos(h[2] / hl) / D);
      const om = Math.atan2(h[0], -h[1]);
      nodes.push(om);
      // 離心率ベクトル → 昇交点から測った近点の角
      const vh = cross(rv, h);
      const rl = Math.hypot(...rp);
      const ev = [vh[0] / mu - rp[0] / rl, vh[1] / mu - rp[1] / rl, vh[2] / mu - rp[2] / rl];
      const nv = [Math.cos(om), Math.sin(om), 0];
      const ci = h[2] / hl;
      const mv = cross([h[0] / hl, h[1] / hl, ci], nv);
      args.push(Math.atan2(dot(ev, mv), dot(ev, nv)));
    }
    const unwrap = (xs: number[]) => {
      const o: number[] = [];
      let off = 0;
      for (let k = 0; k < xs.length; k++) {
        if (k > 0) {
          const d = xs[k] + off - o[k - 1];
          off -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        }
        o.push(xs[k] + off);
      }
      return o.map((x) => x / D);
    };
    const linfit = (ys: number[]) => {
      const n = ys.length;
      const mx = days.reduce((s2, x) => s2 + x, 0) / n;
      const my = ys.reduce((s2, y) => s2 + y, 0) / n;
      let sxx = 0;
      let sxy = 0;
      for (let k = 0; k < n; k++) {
        sxx += (days[k] - mx) ** 2;
        sxy += (days[k] - mx) * (ys[k] - my);
      }
      const slope = sxy / sxx;
      return { at0: my - slope * mx, slope };
    };
    const iMean = incs.reduce((s2, x) => s2 + x, 0) / incs.length;
    const planeOk = iMean > 0.05 && iMean < 179.95;
    const nodeFit = planeOk ? linfit(unwrap(nodes)) : { at0: node, slope: 0 };
    const periOk = e >= 0.004;
    const periFit = periOk ? linfit(unwrap(args)) : { at0: peri, slope: 0 };
    let rail: KeplerRail = {
      kind: 'kepler',
      poleRaDeg: pole[0],
      poleDecDeg: pole[1],
      aKm: a,
      e,
      iDeg: iMean,
      nodeDeg: ((nodeFit.at0 % 360) + 360) % 360,
      periDeg: ((periFit.at0 % 360) + 360) % 360,
      meanAnomalyDeg: M,
      epochMs,
      nDegPerDay: 360 / P,
      nodeRateDegPerDay: nodeFit.slope,
      periRateDegPerDay: periFit.slope,
    };
    // 平均運動と元期の位相も δM の 1 次式で直す（表の周期の丸め・位相のずれ）
    {
      let d = 0;
      const dm = ref.map((r) => (d = solvePhase(rail, r.ms, r.pos, d)));
      const f = linfit(dm);
      rail = { ...rail, meanAnomalyDeg: (((M + f.at0) % 360) + 360) % 360, nDegPerDay: rail.nDegPerDay + f.slope };
    }
    const base = fit(rail, 1);
    let chosen = { ...base, factor: 1 };
    for (const factor of STEP_FACTORS) {
      const f = fit({ ...base.rail, phase: undefined }, factor);
      if (f.err <= Math.max(base.err * 1.5, ERR_ALLOW_DEG)) {
        chosen = { ...f, factor };
        break;
      }
    }
    const lo = Math.min(...chosen.rail.phase!.deg);
    const hi = Math.max(...chosen.rail.phase!.deg);
    console.log(
      `${w.name.padEnd(10)} ${frame.padEnd(10)} i ${rail.iDeg.toFixed(2)} Ω' ${(rail.nodeRateDegPerDay * 365.25).toFixed(3)}°/yr ω' ${(rail.periRateDegPerDay * 365.25).toFixed(3)}°/yr a ${a} km, R ${radiusKm} km, step ${BASE_STEP_DAYS * chosen.factor} d, δM ${lo.toFixed(1)}…${hi.toFixed(1)}°, worst angle vs Horizons ${chosen.err.toFixed(3)}° (base ${base.err.toFixed(3)}°)`,
    );
    out.push({ key: w.name.toLowerCase(), name: w.name, naif: Number(id), parent: w.parent, gm, radiusKm, maxErrDeg: +chosen.err.toFixed(3), rail: chosen.rail });
  }
  mkdirSync('src/data/ephem', { recursive: true });
  writeFileSync('src/data/ephem/satellites.json', `${JSON.stringify(out)}\n`);
}

void main();
