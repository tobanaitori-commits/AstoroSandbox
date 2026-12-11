/**
 * プリセット bh-tde（ADR 0044 §4、nbody-lab の tde-swift-j1644 の載せ替え）の初期値を作る：npx tsx scripts/genTdePreset.ts
 *
 * nbody-lab と同じ条件：BH 10⁶ M☉（スピンなし）、太陽型の恒星（1 M☉・4.6 Gyr の MIST、半径 約 1.00 R☉）が放物線軌道で
 * 近点 r_p = r_t / 1.5（penetration 1.5）へ。nbody-lab の TDE は解析的なニュートン軌道なので 1PN は切る。
 * 恒星は 3 r_t の入ってくる側から。カメラは nbody-lab と同じ 16 r_t・仰角 52°。軌道は xz 面、近点は +x。
 */
import { writeFileSync } from 'node:fs';
import { parseScene, serializeScene } from '../src/world/scene';
import { tidalRadius } from '../src/world/tdeStream';
import { World } from '../src/world/world';

const M = 1e6;
const OUT = 'src/data/scenes/bh-tde.json';
const w = new World({ onePN: false });
const bh = w.add({ class: 'black_hole', mass: M, spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [0, 0, 0], normal: [0, 1, 0] }, 'rest');
if (!bh.ok) throw new Error(bh.issue);
// 恒星の半径（MIST）を測るために一度置く
const probe = w.add({ class: 'star', initialMass: 1, ageYr: 4.6e9 }, { point: [1e5, 0, 0], normal: [0, 1, 0] }, 'rest');
if (!probe.ok) throw new Error(probe.issue);
const R = w.body(probe.id)!.derived.radius;
const m = w.body(probe.id)!.derived.mass;
const rt = tidalRadius(m, R, M);
const rp = rt / 1.5;
const r = 3 * rt;
const mu = M + m;
const nu = -Math.acos((2 * rp) / r - 1);
const h = Math.sqrt(2 * mu * rp);
const vr = (mu / h) * Math.sin(nu);
const vt = (mu / h) * (1 + Math.cos(nu));
w.setMotion(probe.id, [r * Math.cos(nu), 0, r * Math.sin(nu)], [vr * Math.cos(nu) - vt * Math.sin(nu), 0, vr * Math.sin(nu) + vt * Math.cos(nu)]);
const doc = w.toScene();
doc.view = { focus: bh.id, distance: 16 * rt, yawDeg: 0, elevationDeg: 52 };
const json = JSON.stringify(serializeScene(doc), null, 2) + '\n';
if (parseScene(JSON.parse(json)).bodies.length !== 2) throw new Error('parse');
writeFileSync(OUT, json);
console.log(OUT, 'R =', R, 'r_t =', rt, 'R☉, r_p =', rp);
