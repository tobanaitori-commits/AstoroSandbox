/**
 * 人工衛星（ADR 0042）を作る：npx tsx scripts/buildArtificial.ts [中心の日時 ISO]
 *
 * - 低い軌道（ISS・ハッブル・天宮）：JPL Horizons の地球中心の位置・速度（ICRF の赤道、5 分ごと、中心の日時の前後 5 日）から、
 *   昇交点 Ω・傾斜 i・緯度引数 u を時刻の 1 次式で当てはめた円軌道（J2 の歳差は Ω の傾きに入る）。使える範囲は中心の前後 45 日
 *   （再ブースト・大気の抵抗で外れる）[APPROXIMATION]。日時を変えたら作り直す。
 * - 静止衛星（ひまわり 9 号、東経 140.7°、2022-12-13 から運用）：赤道の円軌道、恒星日で 1 周、時刻 0 の赤経 = グリニッジ恒星時 + 140.7°
 *   （Astronomy Engine）[APPROXIMATION：赤道 J2000 の面、歳差・軌道の保持の揺れは入れない]。
 * 出力：src/data/ephem/artificial.json（rails の kepler、親は地球）
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as A from 'astronomy-engine';
import type { KeplerRail } from '../src/world/rails';
import { horizonsVectors } from './horizons';

const MU_EARTH = 398600.4418;
const DAY = 86400000;
const D = Math.PI / 180;

const LEO = [
  { key: 'iss', name: 'ISS', hz: '-125544', radiusKm: 0.055 },
  { key: 'hubble', name: 'Hubble', hz: '-48', radiusKm: 0.007 },
  { key: 'tiangong', name: 'Tiangong', hz: '-148274', radiusKm: 0.03 },
];

const linfit = (x: number[], y: number[]) => {
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let k = 0; k < n; k++) {
    sxx += (x[k] - mx) ** 2;
    sxy += (x[k] - mx) * (y[k] - my);
  }
  const slope = sxy / sxx;
  return { at0: my - slope * mx, slope };
};
const unwrap = (xs: number[]) => {
  const o: number[] = [];
  for (let k = 0; k < xs.length; k++) {
    let v = xs[k];
    if (k > 0) v += 2 * Math.PI * Math.round((o[k - 1] - v) / (2 * Math.PI));
    o.push(v);
  }
  return o;
};

async function main(): Promise<void> {
  const center = new Date(process.argv[2] ?? new Date().toISOString().slice(0, 10));
  const c = center.getTime();
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  const out: Record<string, unknown>[] = [];
  for (const s of LEO) {
    const v = await horizonsVectors(s.hz, '500@399', iso(c - 5 * DAY), iso(c + 5 * DAY), '5 m', 'frame');
    const days = v.map((x) => (x.ms - c) / DAY);
    const nodes: number[] = [];
    const incs: number[] = [];
    const us: number[] = [];
    const rs: number[] = [];
    for (const x of v) {
      const [px, py, pz] = x.pos;
      const [vx, vy, vz] = x.vel;
      const h = [py * vz - pz * vy, pz * vx - px * vz, px * vy - py * vx];
      const hl = Math.hypot(h[0], h[1], h[2]);
      const om = Math.atan2(h[0], -h[1]);
      incs.push(Math.acos(h[2] / hl));
      nodes.push(om);
      const nx = Math.cos(om);
      const ny = Math.sin(om);
      // 緯度引数：昇交点の向き n と、軌道面の中で n に垂直な向き m = ĥ × n
      const hn = [h[0] / hl, h[1] / hl, h[2] / hl];
      const m = [hn[1] * 0 - hn[2] * ny, hn[2] * nx - hn[0] * 0, hn[0] * ny - hn[1] * nx];
      us.push(Math.atan2(px * m[0] + py * m[1] + pz * m[2], px * nx + py * ny));
      rs.push(Math.hypot(px, py, pz));
    }
    const nf = linfit(days, unwrap(nodes));
    const uf = linfit(days, unwrap(us));
    const inc = incs.reduce((a, b) => a + b, 0) / incs.length;
    const nRad = uf.slope / 86400;
    const aKm = (MU_EARTH / nRad ** 2) ** (1 / 3);
    const rail: KeplerRail = {
      kind: 'kepler',
      poleRaDeg: 0,
      poleDecDeg: 90,
      aKm: rs.reduce((a, b) => a + b, 0) / rs.length,
      e: 0,
      iDeg: inc / D,
      nodeDeg: (((nf.at0 / D) % 360) + 360) % 360,
      periDeg: 0,
      meanAnomalyDeg: (((uf.at0 / D) % 360) + 360) % 360,
      epochMs: c,
      nDegPerDay: uf.slope / D,
      nodeRateDegPerDay: nf.slope / D,
      periRateDegPerDay: 0,
      validFromMs: c - 45 * DAY,
      validToMs: c + 45 * DAY,
    };
    // 当てはめのずれ（角度の最大）
    let worst = 0;
    for (let k = 0; k < v.length; k += 12) {
      const uu = uf.at0 + uf.slope * days[k];
      const om = nf.at0 + nf.slope * days[k];
      const p = [Math.cos(om) * Math.cos(uu) - Math.sin(om) * Math.sin(uu) * Math.cos(inc), Math.sin(om) * Math.cos(uu) + Math.cos(om) * Math.sin(uu) * Math.cos(inc), Math.sin(uu) * Math.sin(inc)];
      const q = v[k].pos;
      const cs = (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / Math.hypot(q[0], q[1], q[2]);
      worst = Math.max(worst, Math.acos(Math.min(1, cs)) / D);
    }
    console.log(`${s.name.padEnd(10)} a ${rail.aKm.toFixed(1)} km (from n ${aKm.toFixed(1)}), i ${rail.iDeg.toFixed(3)}°, Ω' ${rail.nodeRateDegPerDay.toFixed(3)}°/d, P ${(1440 / (rail.nDegPerDay / 360)).toFixed(2)} min, worst ${worst.toFixed(2)}°`);
    out.push({ key: s.key, name: s.name, radiusKm: s.radiusKm, rail });
  }
  // 静止衛星：ひまわり 9 号
  const t = A.MakeTime(center);
  const gst = A.SiderealTime(t) * 15;
  const sidDay = 0.99726958;
  const geo: KeplerRail = {
    kind: 'kepler',
    poleRaDeg: 0,
    poleDecDeg: 90,
    aKm: 42164.17,
    e: 0,
    iDeg: 0,
    nodeDeg: 0,
    periDeg: 0,
    meanAnomalyDeg: (((gst + 140.7) % 360) + 360) % 360,
    epochMs: c,
    nDegPerDay: 360 / sidDay,
    nodeRateDegPerDay: 0,
    periRateDegPerDay: 0,
    validFromMs: Date.UTC(2022, 11, 13),
    validToMs: Date.UTC(2030, 0, 1),
  };
  out.push({ key: 'himawari9', name: 'Himawari-9', radiusKm: 0.004, rail: geo });
  mkdirSync('src/data/ephem', { recursive: true });
  writeFileSync('src/data/ephem/artificial.json', `${JSON.stringify(out, null, 1)}\n`);
}

void main();
