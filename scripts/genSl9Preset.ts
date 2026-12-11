/**
 * プリセット sl9-tidal-breakup（ADR 0044 §5、comet-showcase の sl9-tidal-breakup の載せ替え）の初期値を作る：
 * npx tsx scripts/genSl9Preset.ts
 *
 * comet-showcase と同じ条件（cometImpact.ts の JUPITER・SL9）：木星（1.898×10²⁷ kg、赤道半径 71 492 km・扁平率 0.0649・自転 9.925 h）、
 * SL9 の核（半径 0.9 km・密度 500 kg/m³）が放物線軌道で近木点 1.35 R_J（R_J = 69 911 km、cometImpact の単位）へ。
 * comet-showcase は解析的なニュートンの放物線なので 1PN は切る。太陽は置かない（1992 年 7 月の数時間、太陽の潮汐は木星の 10⁻⁴ 以下）。
 * 核は近木点の 3 時間前から。軌道は xz 面、近木点は +x。カメラは comet-showcase と同じ 9 R_J・仰角 14°。
 */
import { writeFileSync } from 'node:fs';
import { JUPITER, SL9 } from '../src/physics/cometImpact';
import { parseScene, serializeScene } from '../src/world/scene';
import { GM_SUN_SI, JUPITER_RADIUS, KM, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

const OUT = 'src/data/scenes/sl9-tidal-breakup.json';
const MJ = JUPITER.massKg / (GM_SUN_SI / 6.6743e-11);
const RJ = JUPITER.radiusKm * KM;
const START_SEC = -3 * 3600;

const w = new World({ onePN: false });
const j = w.add(
  { class: 'planet', name: 'Jupiter', mass: MJ, radius: JUPITER_RADIUS, flattening: JUPITER.flattening, rotationHours: JUPITER.rotationPeriodS / 3600, ring: 0, obliquityDeg: 3.1, spinPhaseDeg: 0, poleLonDeg: 90 },
  { point: [0, 0, 0], normal: [0, 1, 0] },
  'rest',
);
if (!j.ok) throw new Error(j.issue);
// 放物線（Barker）：D = tan(ν/2)、D³ + 3D = 3W、W = t / √(2q³/μ)
const q = SL9.perijoveRj * RJ;
const unit = Math.sqrt((2 * q ** 3) / MJ);
const wv = START_SEC / T0_SECONDS / unit;
const a = 1.5 * Math.abs(wv);
const b = Math.cbrt(a + Math.sqrt(a * a + 1));
const d = Math.sign(wv) * (b - 1 / b);
const dd = 1 / ((1 + d * d) * unit);
// 軌道面の (x, y) → サンドボックスの (x, 0, −y)（y 軸が上）
const pos: [number, number, number] = [q * (1 - d * d), 0, -2 * q * d];
const vel: [number, number, number] = [-2 * q * d * dd, 0, -2 * q * dd];
const c = w.add({ class: 'comet', name: 'Shoemaker–Levy 9', radiusKm: SL9.nucleusRadiusM / 1000, absMag: 11, activityN: 4, dust: 0.9 }, { point: pos, normal: [0, 1, 0] }, 'rest');
if (!c.ok) throw new Error(c.issue);
w.setMotion(c.id, pos, vel);
const doc = w.toScene();
doc.view = { focus: j.id, distance: 9 * RJ, yawDeg: 0, elevationDeg: 14 };
// 1 実秒で 10 分（3 時間の接近が 18 秒）
doc.time = { log10Rate: Math.log10(600) };
const json = JSON.stringify(serializeScene(doc), null, 2) + '\n';
if (parseScene(JSON.parse(json)).bodies.length !== 2) throw new Error('parse');
writeFileSync(OUT, json);
console.log(OUT, 'r0 =', Math.hypot(...pos) / RJ, 'R_J');
