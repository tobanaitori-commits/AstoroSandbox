/**
 * プリセット bh-gw-chirp（ADR 0044 §3、nbody-lab の binary-bh-gw-chirp の載せ替え）の初期値を作る：npx tsx scripts/genGwChirpPreset.ts
 *
 * nbody-lab と同じ条件：質量比 q = 0.82、全質量 10⁶ M☉、間隔 14 GM/c²、1PN の円軌道（調和座標の ω²）に Peters の動径速度、2.5PN の放射反作用。
 * nbody-lab の xy 面を sandbox の xz 面に（x → x、y → −z）。速さは nbody-lab の 110 GM/c³ 毎秒 × min(2, √(0.25/η))。
 * カメラは nbody-lab と同じ 55 GM/c²・仰角 34°。
 */
import { writeFileSync } from 'node:fs';
import { circularBinaryState } from '../src/physics/postNewtonian';
import { parseScene, serializeScene } from '../src/world/scene';
import { C, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

const M = 1e6;
const Q = 0.82;
const OUT = 'src/data/scenes/bh-gw-chirp.json';
const m1 = M / (1 + Q);
const m2 = M - m1;
const GM_C2 = M / (C * C);
const st = circularBinaryState({ G: 1, c: C, m1, m2, separation: 14 * GM_C2, onePN: true, radiationReaction: true });
const w = new World({ onePN: true, radiationReaction: true });
for (let i = 0; i < 2; i++) {
  const r = w.add({ class: 'black_hole', mass: st.mass[i], spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 }, { point: [st.x[i], 0, -st.y[i]], normal: [0, 1, 0] }, 'rest');
  if (!r.ok) throw new Error(r.issue);
  w.setMotion(r.id, null, [st.vx[i], 0, -st.vy[i]]);
}
const doc = w.toScene();
const eta = (m1 * m2) / (M * M);
const rateGM = 110 * Math.min(2, Math.sqrt(0.25 / eta));
const gmc3S = (M / (C * C * C)) * T0_SECONDS;
doc.view = { focus: null, distance: 55 * GM_C2, yawDeg: 0, elevationDeg: 34 };
doc.time = { log10Rate: Math.log10(rateGM * gmc3S) };
const json = JSON.stringify(serializeScene(doc), null, 2) + '\n';
if (parseScene(JSON.parse(json)).bodies.length !== 2) throw new Error('parse');
parseScene(JSON.parse(json));
writeFileSync(OUT, json);
console.log(OUT, 'GM/c² =', GM_C2, 'R☉, GM/c³ =', gmc3S, 's, rate', rateGM * gmc3S, 's/s');
