/**
 * 連星の質量移動のプリセット（ADR 0076）の初期値を作る：npx tsx scripts/genMassTransferPresets.ts
 *
 * どちらも円軌道（xz 面、重心が原点、公転は +y まわり）。あふれる側の半径がロッシュ・ローブ（Eggleton 1983）の 1.02 倍になる間隔に置く（あふれ始めた所。20 秒で 2 公転）。
 * - binary-transfer-disk：赤色巨星（MIST の 1 M☉ の線、赤色巨星枝で半径 20 R☉）が BH 12.4 M☉ へ。GRS 1915+105（BH 12.4 M☉、周期 33.85 日、
 *   Reid et al. 2014, ApJ 796, 2；伴星は K 型巨星 約 0.5 M☉、Steeghs et al. 2013）に似た組で、q ≈ 0.08 は安定（ADR 0076 追記 2。初版の白色矮星 1.3 M☉ は
 *   q ≈ 0.75 > q_crit ≈ 0.65 で実際には暴走する組だった）。流れは BH にぶつからず、降着円盤ができる。伴星の質量は MIST の線に合わせた値で、観測された組の再現ではない
 * - binary-transfer-direct：アルゴル型。準巨星（1 M☉ の線、半径 2.6 R☉）が主系列の 5 M☉ の恒星へ。受け取る側が大きく、流れは表面に直接当たる。
 *   アルゴル（B8 V 3.2 M☉ + K2 IV 0.7 M☉、a ≈ 14.7 R☉）に似た組で、質量は MIST の線に合わせた値
 * 1PN は切る（ニュートン重力の円軌道のまま回す）。
 */
import { writeFileSync } from 'node:fs';
import { rocheLobeRadius } from '../src/physics/rocheLobe';
import { STELLAR_TRACKS, stellarStateAt, trackByMass } from '../src/physics/stellarEvolution';
import { starAgeRange, type NewBodySpec } from '../src/world/bodies';
import { cachedStream, findTransfers } from '../src/world/massTransfer';
import { parseScene, serializeScene } from '../src/world/scene';
import { T0_SECONDS as T0 } from '../src/world/units';
import { World } from '../src/world/world';

const DAY = 86400;

/** 1 M☉ の線で、初めて半径が R になる年齢（範囲の中、二分法） */
function ageForRadius(initialMass: number, R: number): number {
  const tr = trackByMass(initialMass) ?? STELLAR_TRACKS[0];
  const rng = starAgeRange(initialMass);
  // 半径が R を超える最初の点を探してから、その手前の区間で二分法
  const pts = tr.points.filter((p) => p.ageYr <= rng.max);
  let hi = pts.findIndex((p) => stellarStateAt(tr, p.ageYr).radiusSolar >= R);
  if (hi <= 0) throw new Error(`no age for R=${R}`);
  let a = pts[hi - 1].ageYr;
  let b = pts[hi].ageYr;
  for (let i = 0; i < 80; i++) {
    const m = (a + b) / 2;
    if (stellarStateAt(tr, m).radiusSolar < R) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

function make(out: string, accretor: NewBodySpec, donorMass: number, donorR: number, fill: number, orbitsPer20s: number, viewK: number, disk: boolean): void {
  const w = new World({ onePN: false });
  const age = ageForRadius(donorMass, donorR);
  const pa = w.add(accretor, { point: [0, 0, 0], normal: [0, 1, 0] }, 'rest');
  const pd = w.add({ class: 'star', initialMass: donorMass, ageYr: age }, { point: [1e4, 0, 0], normal: [0, 1, 0] }, 'rest');
  if (!pa.ok || !pd.ok) throw new Error('place');
  const ma = w.body(pa.id)!.derived.mass;
  const md = w.body(pd.id)!.derived.mass;
  const R = w.body(pd.id)!.derived.radius;
  const q = md / ma;
  const a = R / (fill * rocheLobeRadius(q));
  const M = ma + md;
  const v = Math.sqrt(M / a);
  // 公転は +y まわり：x 軸上の位置、速度は −z（あふれる側）／+z（受け取る側）で角運動量が +y
  w.setMotion(pa.id, [(-md / M) * a, 0, 0], [0, 0, (md / M) * v]);
  w.setMotion(pd.id, [(ma / M) * a, 0, 0], [0, 0, (-ma / M) * v]);
  const P = 2 * Math.PI * Math.sqrt(a ** 3 / M) * T0;
  const doc = w.toScene();
  doc.view = { focus: null, distance: viewK * a, yawDeg: 20, elevationDeg: 40 };
  doc.time = { log10Rate: Math.round(Math.log10((P * orbitsPer20s) / 20) * 100) / 100 };
  const json = JSON.stringify(serializeScene(doc), null, 2) + '\n';
  const back = parseScene(JSON.parse(json));
  if (back.bodies.length !== 2) throw new Error('parse');
  const check = new World({ onePN: false });
  check.load(back);
  const t = findTransfers(
    check.bodies.map((b) => ({ id: b.spec.id, cls: b.spec.class, mass: b.derived.mass, radius: b.derived.radius, pos: check.position(b.spec.id), vel: check.velocity(b.spec.id) })),
  );
  if (t.length !== 1) throw new Error('no transfer');
  if (cachedStream(t[0].q, t[0].accretorR).disk !== disk) throw new Error('disk');
  writeFileSync(out, json);
  console.log(out, { age, R, md, ma, q, a, fill: t[0].fill, periodDays: P / DAY, log10Rate: doc.time.log10Rate });
}

make('src/data/scenes/binary-transfer-disk.json', { class: 'black_hole', mass: 12.4, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, 1, 20, 1.02, 2, 3, true);
make('src/data/scenes/binary-transfer-direct.json', { class: 'star', initialMass: 5, ageYr: 3e7 }, 1, 2.6, 1.02, 2, 3, false);
