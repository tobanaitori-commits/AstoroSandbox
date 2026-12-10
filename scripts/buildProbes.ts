/**
 * 探査機の軌跡（ADR 0042）を作る：npx tsx scripts/buildProbes.ts
 *
 * JPL Horizons の探査機の太陽中心の位置・速度（黄道 J2000、km・km/s）を、間隔の揃わない表（rails.ts の track）にする。
 * 1. 1 日ごとの値を取る。2 日離れた点の 3 次エルミート補間が間の点を許容誤差で再現できない所（惑星の近くの通過・近日点）は
 *    1 時間ごと、それでも足りない所は 10 分ごとの値を取って足す。
 * 2. 補間が許容誤差 max(300 km, 2×10⁻⁶ r) に収まる範囲で点を間引く。
 * 惑星・小惑星を回る時期（カッシーニの土星・ジュノーの木星・ドーンのベスタ／セレスなど）は入れない（太陽中心の表では細かい点が多すぎる。TODO）。
 * 出力：src/data/ephem/probes.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { horizonsVectors, type HzVec } from './horizons';

interface Want {
  key: string;
  name: string;
  hz: string;
  start: string;
  stop: string;
}

/** 打ち上げの翌日〜（巡航の終わり・運用の終わり・データの終わり） */
const WANT: Want[] = [
  { key: 'pioneer10', name: 'Pioneer 10', hz: '-23', start: '1972-03-04', stop: '2030-01-01' },
  { key: 'pioneer11', name: 'Pioneer 11', hz: '-24', start: '1973-04-07', stop: '2030-01-01' },
  { key: 'voyager1', name: 'Voyager 1', hz: '-31', start: '1977-09-07', stop: '2030-01-01' },
  { key: 'voyager2', name: 'Voyager 2', hz: '-32', start: '1977-08-22', stop: '2030-01-01' },
  { key: 'galileo', name: 'Galileo', hz: '-77', start: '1989-10-20', stop: '1995-12-06' },
  { key: 'ulysses', name: 'Ulysses', hz: '-55', start: '1990-10-08', stop: '2009-06-30' },
  { key: 'cassini', name: 'Cassini', hz: '-82', start: '1997-10-17', stop: '2004-06-30' },
  { key: 'hayabusa', name: 'Hayabusa', hz: '-130', start: '2003-05-11', stop: '2010-06-13' },
  { key: 'rosetta', name: 'Rosetta', hz: '-226', start: '2004-03-04', stop: '2016-09-30' },
  { key: 'messenger', name: 'MESSENGER', hz: '-236', start: '2004-08-05', stop: '2011-03-17' },
  { key: 'newhorizons', name: 'New Horizons', hz: '-98', start: '2006-01-21', stop: '2030-01-01' },
  { key: 'dawn', name: 'Dawn', hz: '-203', start: '2007-09-29', stop: '2011-07-15' },
  { key: 'juno', name: 'Juno', hz: '-61', start: '2011-08-07', stop: '2016-07-04' },
  { key: 'hayabusa2', name: 'Hayabusa2', hz: '-37', start: '2014-12-05', stop: '2030-01-01' },
  { key: 'osirisrex', name: 'OSIRIS-REx', hz: '-64', start: '2016-09-10', stop: '2030-01-01' },
  { key: 'parker', name: 'Parker Solar Probe', hz: '-96', start: '2018-08-14', stop: '2030-01-01' },
  { key: 'bepicolombo', name: 'BepiColombo', hz: '-121', start: '2018-10-21', stop: '2026-11-01' },
  { key: 'lucy', name: 'Lucy', hz: '-49', start: '2021-10-18', stop: '2034-01-01' },
  { key: 'dart', name: 'DART', hz: '-135', start: '2021-11-25', stop: '2022-09-26' },
  { key: 'jwst', name: 'JWST', hz: '-170', start: '2021-12-26', stop: '2030-01-01' },
  { key: 'psyche-probe', name: 'Psyche (probe)', hz: '-255', start: '2023-10-14', stop: '2030-01-01' },
  { key: 'europaclipper', name: 'Europa Clipper', hz: '-159', start: '2024-10-15', stop: '2030-04-01' },
];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

/** Horizons の範囲外の知らせ（"prior to A.D. 1977-SEP-05 14:10" など）から使える範囲に詰めて取り直す */
async function fetchClamped(cmd: string, start: string, stop: string, step: string): Promise<HzVec[]> {
  let a = start;
  let b = stop;
  for (let k = 0; k < 4; k++) {
    try {
      return await horizonsVectors(cmd, '500@10', a, b, step, 'ecliptic');
    } catch (e) {
      const msg = (e as Error).message;
      const m = /(prior to|after) A\.D\. (\d{4})-([A-Z]{3})-(\d{2}) (\d{2}):(\d{2})/.exec(msg);
      if (!m) throw e;
      const ms = Date.UTC(+m[2], MONTHS.indexOf(m[3]), +m[4], +m[5], +m[6]);
      if (m[1] === 'prior to') a = iso(ms + 3600000);
      else b = iso(ms - 3600000);
    }
  }
  throw new Error(`range: ${cmd}`);
}

const tol = (p: readonly number[]) => Math.max(300, 2e-6 * Math.hypot(p[0], p[1], p[2]));

/** 点 i と j のエルミート補間の時刻 t での位置 */
function hermitePos(a: HzVec, b: HzVec, t: number): number[] {
  const h = (b.ms - a.ms) / 1000;
  const s = (t - a.ms) / (b.ms - a.ms);
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
  const h10 = s ** 3 - 2 * s ** 2 + s;
  const h01 = -2 * s ** 3 + 3 * s ** 2;
  const h11 = s ** 3 - s ** 2;
  return [0, 1, 2].map((c) => h00 * a.pos[c] + h10 * h * a.vel[c] + h01 * b.pos[c] + h11 * h * b.vel[c]);
}

const errAt = (a: HzVec, b: HzVec, m: HzVec) => {
  const p = hermitePos(a, b, m.ms);
  return Math.hypot(p[0] - m.pos[0], p[1] - m.pos[1], p[2] - m.pos[2]) / tol(m.pos);
};

/** 1 つおきの補間で再現できない時間の窓（ms） */
function badWindows(v: HzVec[], pad: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k + 2 < v.length; k++) {
    if (errAt(v[k], v[k + 2], v[k + 1]) > 1) {
      const a = v[Math.max(0, k - pad)].ms;
      const b = v[Math.min(v.length - 1, k + 2 + pad)].ms;
      const last = out[out.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
  }
  return out;
}

function merge(base: HzVec[], add: HzVec[]): HzVec[] {
  const m = new Map<number, HzVec>();
  for (const v of [...base, ...add]) m.set(Math.round(v.ms / 1000), v);
  return [...m.values()].sort((x, y) => x.ms - y.ms);
}

async function refine(cmd: string, v: HzVec[], step: string, pad: number): Promise<HzVec[]> {
  const wins = badWindows(v, pad);
  let out = v;
  const ok = (x: HzVec) => Math.hypot(...x.pos) > 1e5 && [...x.pos, ...x.vel].every(Number.isFinite);
  for (const [a, b] of wins) out = merge(out, (await fetchClamped(cmd, iso(a), iso(b), step)).filter(ok));
  return out;
}

/** 補間が許容誤差に収まる範囲で間引く */
function decimate(v: HzVec[]): HzVec[] {
  const kept = [v[0]];
  let i = 0;
  while (i < v.length - 1) {
    let j = i + 1;
    while (j + 1 < v.length && j + 1 - i <= 400) {
      let ok = true;
      for (let m = i + 1; m <= j; m++) {
        if (errAt(v[i], v[j + 1], v[m]) > 1) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      j++;
    }
    kept.push(v[j]);
    i = j;
  }
  return kept;
}

const sig = (x: number, n: number) => Number(x.toPrecision(n));

async function main(): Promise<void> {
  const out: Record<string, unknown>[] = [];
  for (const w of WANT) {
    try {
      let v = await fetchClamped(w.hz, w.start, w.stop, '1 d');
      // 予測の終わりの後などで 0・NaN の点が返ることがある：最初の不正な点で打ち切る
      const bad = v.findIndex((x) => !(Math.hypot(...x.pos) > 1e5) || ![...x.pos, ...x.vel].every(Number.isFinite));
      if (bad >= 0) v = v.slice(0, bad);
      v = await refine(w.hz, v, '1 h', 1);
      v = await refine(w.hz, v, '10 m', 1);
      const k = decimate(v);
      out.push({
        key: w.key,
        name: w.name,
        naif: Number(w.hz),
        t: k.map((x) => Math.round(x.ms / 1000) * 1000),
        data: k.flatMap((x) => [...x.pos.map((c) => sig(c, 9)), ...x.vel.map((c) => sig(c, 7))]),
      });
      console.log(`${w.name.padEnd(20)} ${iso(v[0].ms)} … ${iso(v[v.length - 1].ms)}  ${v.length} → ${k.length} points`);
    } catch (e) {
      console.error(`${w.name}: ${(e as Error).message.slice(0, 300)}`);
    }
  }
  mkdirSync('src/data/ephem', { recursive: true });
  writeFileSync('src/data/ephem/probes.json', `${JSON.stringify(out)}\n`);
}

void main();
