/**
 * 準惑星・小惑星・彗星のデータ（ADR 0042）を作る：npx tsx scripts/buildSmallBodies.ts
 *
 * - 位置・速度：JPL Horizons の太陽中心の状態ベクトル（黄道 J2000、au・au/day）を、決まった間隔の日付（元期）で持つ。
 *   使うときは指定の日時にいちばん近い元期から 2 体問題（普遍変数のケプラー）で進め、そこから N 体で動かす（smallBodies.ts）。
 * - 物理量：JPL SBDB API（https://ssd-api.jpl.nasa.gov/doc/sbdb.html）の直径・GM・自転周期・アルベド、彗星の全光度の M1・K1。
 *   ない値は下の表の値（出典をコメントに書く）。
 * 出力：src/data/ephem/smallBodies.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { horizonsVectors } from './horizons';

type Kind = 'dwarf' | 'asteroid' | 'comet';

interface Want {
  key: string;
  name: string;
  kind: Kind;
  /** Horizons の COMMAND と SBDB の sstr */
  hz: string;
  sb: string;
  /** 元期の間隔 [年]・範囲 */
  stepYr?: number;
  start?: string;
  stop?: string;
  /** SBDB にないときの値 */
  radiusKm?: number;
  /** GM [km³/s²] */
  gm?: number;
  rotationHours?: number;
  /** 全光度 m = M1 + 5 log Δ + K1 log r（K1 = 2.5 n）。名の知れた彗星は観測の明るさの頂点に合わせた値 [APPROXIMATION]：
   * SBDB の M1・K1 は軌道決定の暗い時期の測光の当てはめで、明るさの頂点を外す（エンケ彗星で約 6 等暗い）。 */
  m1?: number;
  k1?: number;
  /** 塵の多さ（0〜1、sandbox の comet の dust） */
  dust?: number;
}

const ASTEROID_SPAN = { start: '1600-01-01', stop: '2400-01-01', stepYr: 10 };
const COMET_SPAN = { start: '1600-01-01', stop: '2400-01-01', stepYr: 4 };

const WANT: Want[] = [
  // 準惑星（冥王星は惑星の組で入れる）
  { key: 'ceres', name: 'Ceres', kind: 'dwarf', hz: '1;', sb: '1' },
  // 半径・質量・自転：エリス（Sicardy+ 2011 の掩蔽 1163 km、Holler+ 2021 の質量 1.6466e22 kg・自転 15.8 日）、
  // ハウメア（Ortiz+ 2017 の 3 軸 1161×852×513 km の体積の等しい球、質量 4.006e21 kg、自転 3.9155 h）、
  // マケマケ（Ortiz+ 2012 の 715 km、Parker+ 2018 の質量 3.1e21 kg、自転 22.83 h）、
  // 共工（Kiss+ 2019 の 615 km・1.75e21 kg・22.4 h）、クワオアー（Braga-Ribas+ 2013 の 555 km、1.2e21 kg、17.68 h）、
  // オルクス（Fornasier+ 2013 の 458 km、6.32e20 kg、10.47 h）、セドナ（Pál+ 2012 の 500 km、質量は密度 1.5 g/cm³ の仮定、10.27 h）
  { key: 'eris', name: 'Eris', kind: 'dwarf', hz: '136199;', sb: '136199', radiusKm: 1163, gm: 1098.9, rotationHours: 379.2 },
  { key: 'haumea', name: 'Haumea', kind: 'dwarf', hz: '136108;', sb: '136108', radiusKm: 798, gm: 267.4, rotationHours: 3.9155 },
  { key: 'makemake', name: 'Makemake', kind: 'dwarf', hz: '136472;', sb: '136472', radiusKm: 715, gm: 206.9, rotationHours: 22.83 },
  { key: 'gonggong', name: 'Gonggong', kind: 'dwarf', hz: '225088;', sb: '225088', radiusKm: 615, gm: 116.8, rotationHours: 22.4 },
  { key: 'quaoar', name: 'Quaoar', kind: 'dwarf', hz: '50000;', sb: '50000', radiusKm: 555, gm: 80.1, rotationHours: 17.68 },
  { key: 'orcus', name: 'Orcus', kind: 'dwarf', hz: '90482;', sb: '90482', radiusKm: 458, gm: 42.2, rotationHours: 10.47 },
  { key: 'sedna', name: 'Sedna', kind: 'dwarf', hz: '90377;', sb: '90377', radiusKm: 500, gm: 52.4, rotationHours: 10.27 },
  // 小惑星（大きいもの・探査機が訪れたもの・地球に近いもの）
  { key: 'vesta', name: 'Vesta', kind: 'asteroid', hz: '4;', sb: '4' },
  { key: 'pallas', name: 'Pallas', kind: 'asteroid', hz: '2;', sb: '2' },
  { key: 'hygiea', name: 'Hygiea', kind: 'asteroid', hz: '10;', sb: '10' },
  { key: 'juno', name: 'Juno', kind: 'asteroid', hz: '3;', sb: '3' },
  { key: 'psyche', name: 'Psyche', kind: 'asteroid', hz: '16;', sb: '16' },
  { key: 'lutetia', name: 'Lutetia', kind: 'asteroid', hz: '21;', sb: '21' },
  { key: 'ida', name: 'Ida', kind: 'asteroid', hz: '243;', sb: '243' },
  { key: 'mathilde', name: 'Mathilde', kind: 'asteroid', hz: '253;', sb: '253' },
  { key: 'gaspra', name: 'Gaspra', kind: 'asteroid', hz: '951;', sb: '951' },
  { key: 'eros', name: 'Eros', kind: 'asteroid', hz: '433;', sb: '433' },
  { key: 'toutatis', name: 'Toutatis', kind: 'asteroid', hz: '4179;', sb: '4179' },
  { key: 'itokawa', name: 'Itokawa', kind: 'asteroid', hz: '25143;', sb: '25143' },
  { key: 'ryugu', name: 'Ryugu', kind: 'asteroid', hz: '162173;', sb: '162173' },
  { key: 'bennu', name: 'Bennu', kind: 'asteroid', hz: '101955;', sb: '101955', start: '1900-01-03', stop: '2135-09-01' },
  { key: 'apophis', name: 'Apophis', kind: 'asteroid', hz: '99942;', sb: '99942' },
  { key: 'didymos', name: 'Didymos', kind: 'asteroid', hz: '65803;', sb: '65803' },
  { key: 'phaethon', name: 'Phaethon', kind: 'asteroid', hz: '3200;', sb: '3200' },
  { key: 'arrokoth', name: 'Arrokoth', kind: 'asteroid', hz: '486958;', sb: '486958', radiusKm: 9.0 },
  { key: 'oumuamua', name: "1I/'Oumuamua", kind: 'asteroid', hz: 'A/2017 U1;', sb: '1I', start: '2000-01-01', stop: '2040-01-01', stepYr: 0.5, radiusKm: 0.1, rotationHours: 7.3 },
  // 彗星（周期彗星は DES=…;CAP は最新の出現の解。NOFRAG は分裂片を除く）
  { key: 'halley', name: '1P/Halley', kind: 'comet', hz: 'DES=1P;CAP;NOFRAG', sb: '1P', m1: 5.5, k1: 8.0, dust: 0.5 },
  { key: 'encke', name: '2P/Encke', kind: 'comet', hz: 'DES=2P;CAP;NOFRAG', sb: '2P', radiusKm: 2.4, m1: 11.5, k1: 10.0, dust: 0.2 },
  { key: 'swift-tuttle', name: '109P/Swift–Tuttle', kind: 'comet', hz: 'DES=109P;CAP;NOFRAG', sb: '109P', radiusKm: 13, m1: 4.5, k1: 10.0, dust: 0.5 },
  { key: 'tempel-tuttle', name: '55P/Tempel–Tuttle', kind: 'comet', hz: 'DES=55P;CAP;NOFRAG', sb: '55P', radiusKm: 1.8, m1: 10, k1: 10.0, dust: 0.4 },
  { key: 'pons-brooks', name: '12P/Pons–Brooks', kind: 'comet', hz: 'DES=12P;CAP;NOFRAG', sb: '12P', radiusKm: 17, m1: 5, k1: 10.0, dust: 0.4 },
  { key: 'giacobini-zinner', name: '21P/Giacobini–Zinner', kind: 'comet', hz: 'DES=21P;CAP;NOFRAG', sb: '21P', radiusKm: 1.0 },
  { key: 'tempel1', name: '9P/Tempel 1', kind: 'comet', hz: 'DES=9P;CAP;NOFRAG', sb: '9P', radiusKm: 2.8 },
  { key: 'wild2', name: '81P/Wild 2', kind: 'comet', hz: 'DES=81P;CAP;NOFRAG', sb: '81P', radiusKm: 2.0 },
  { key: 'borrelly', name: '19P/Borrelly', kind: 'comet', hz: 'DES=19P;CAP;NOFRAG', sb: '19P', radiusKm: 2.4 },
  { key: 'hartley2', name: '103P/Hartley 2', kind: 'comet', hz: 'DES=103P;CAP;NOFRAG', sb: '103P', radiusKm: 0.58 },
  { key: 'churyumov', name: '67P/Churyumov–Gerasimenko', kind: 'comet', hz: 'DES=67P;CAP;NOFRAG', sb: '67P', radiusKm: 2.0 },
  // 長周期・非周期の彗星（1 回の出現の解。範囲は出現の前後）
  { key: 'hale-bopp', name: 'C/1995 O1 (Hale–Bopp)', kind: 'comet', hz: 'DES=C/1995 O1;', sb: 'C/1995 O1', radiusKm: 30, start: '1900-01-01', stop: '2100-01-01', m1: -0.8, k1: 10.0, dust: 0.7 },
  { key: 'hyakutake', name: 'C/1996 B2 (Hyakutake)', kind: 'comet', hz: 'DES=C/1996 B2;', sb: 'C/1996 B2', radiusKm: 2.1, start: '1900-01-01', stop: '2100-01-01', m1: 4.8, k1: 10.0, dust: 0.3 },
  { key: 'neowise', name: 'C/2020 F3 (NEOWISE)', kind: 'comet', hz: 'DES=C/2020 F3;', sb: 'C/2020 F3', radiusKm: 2.5, start: '1950-01-01', stop: '2100-01-01', m1: 6, k1: 10.0, dust: 0.65 },
  { key: 'ikeya-seki', name: 'C/1965 S1 (Ikeya–Seki)', kind: 'comet', hz: 'DES=C/1965 S1-A;', sb: 'C/1965 S1-A', radiusKm: 2.5, start: '1900-01-01', stop: '2050-01-01', m1: 6, k1: 10.0, dust: 0.6 },
  { key: 'mcnaught', name: 'C/2006 P1 (McNaught)', kind: 'comet', hz: 'DES=C/2006 P1;', sb: 'C/2006 P1', radiusKm: 12, start: '1950-01-01', stop: '2100-01-01', m1: 2.6, k1: 10.0, dust: 0.9 },
  { key: 'kohoutek', name: 'C/1973 E1 (Kohoutek)', kind: 'comet', hz: 'DES=C/1973 E1;', sb: 'C/1973 E1', radiusKm: 2.0, start: '1900-01-01', stop: '2050-01-01', m1: 5.5, k1: 7.5, dust: 0.5 },
  { key: 'tsuchinshan-atlas', name: 'C/2023 A3 (Tsuchinshan–ATLAS)', kind: 'comet', hz: 'DES=C/2023 A3;', sb: 'C/2023 A3', radiusKm: 2.5, start: '1950-01-01', stop: '2100-01-01', m1: 4.5, k1: 10.0, dust: 0.6 },
  { key: 'borisov', name: '2I/Borisov', kind: 'comet', hz: 'DES=2I;', sb: '2I', radiusKm: 0.5, start: '2000-01-01', stop: '2040-01-01', stepYr: 0.5 },
  { key: 'atlas3i', name: '3I/ATLAS', kind: 'comet', hz: 'DES=3I;', sb: '3I', radiusKm: 2.0, start: '2015-01-01', stop: '2040-01-01', stepYr: 0.5 },
];

interface SbdbPhys {
  diameter?: number;
  GM?: number;
  rot_per?: number;
  albedo?: number;
  H?: number;
  M1?: number;
  K1?: number;
}

async function sbdb(sstr: string): Promise<SbdbPhys> {
  const r = await fetch(`https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=${encodeURIComponent(sstr)}&phys-par=1`);
  const j = (await r.json()) as { phys_par?: { name: string; value: string }[] };
  const out: Record<string, number> = {};
  for (const p of j.phys_par ?? []) {
    const v = Number.parseFloat(p.value);
    if (Number.isFinite(v)) out[p.name] = v;
  }
  return out as SbdbPhys;
}

const r9 = (x: number) => Number(x.toPrecision(9));

async function main(): Promise<void> {
  const out: Record<string, unknown>[] = [];
  for (const w of WANT) {
    const span = w.kind === 'comet' ? COMET_SPAN : ASTEROID_SPAN;
    const start = w.start ?? span.start;
    const stop = w.stop ?? span.stop;
    const stepYr = w.stepYr ?? span.stepYr;
    const step = stepYr >= 1 ? `${stepYr * 12} mo` : `${Math.round(stepYr * 365.25)} d`;
    let vecs;
    try {
      vecs = await horizonsVectors(w.hz, '500@10', start, stop, step, 'ecliptic');
    } catch (e) {
      console.error(`${w.name}: ${(e as Error).message.slice(0, 400)}`);
      continue;
    }
    const ph = await sbdb(w.sb);
    const radiusKm = w.radiusKm ?? (ph.diameter ? ph.diameter / 2 : Number.NaN);
    if (!Number.isFinite(radiusKm)) {
      console.error(`${w.name}: no radius`);
      continue;
    }
    // km・km/s → au・au/day（Horizons の AU = 149597870.7 km）
    const AU_KM = 149597870.7;
    const states = vecs.map((v) => [r9(v.ms / 86400000), ...v.pos.map((x) => r9(x / AU_KM)), ...v.vel.map((x) => r9((x * 86400) / AU_KM))]);
    const entry: Record<string, unknown> = {
      key: w.key,
      name: w.name,
      kind: w.kind,
      radiusKm,
      gm: w.gm ?? ph.GM ?? null,
      rotationHours: w.rotationHours ?? ph.rot_per ?? null,
      albedo: ph.albedo ?? null,
      H: ph.H ?? null,
      m1: w.m1 ?? ph.M1 ?? null,
      k1: w.k1 ?? ph.K1 ?? null,
      dust: w.dust ?? null,
      /** [日（1970-01-01 UT からの日数）, x, y, z [au], vx, vy, vz [au/day]]（太陽中心、黄道 J2000） */
      states,
    };
    out.push(entry);
    console.log(`${w.name.padEnd(32)} ${w.kind.padEnd(8)} R ${radiusKm} km, GM ${ph.GM ?? '-'}, rot ${entry.rotationHours ?? '-'} h, M1/K1 ${entry.m1 ?? '-'}/${entry.k1 ?? '-'}, ${states.length} epochs ${start}…${stop}`);
  }
  mkdirSync('src/data/ephem', { recursive: true });
  writeFileSync('src/data/ephem/smallBodies.json', `${JSON.stringify(out)}\n`);
}

void main();
